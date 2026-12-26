import { expect, test } from "bun:test";
import {
	compareWeek,
	type UxEventRow,
	weeklyUxReport,
} from "./ux-weekly-report";

const hour = 3600000;
const start = Date.parse("2026-12-01T00:00:00Z");
const experiment = "first_save_split_v1";
function event(visitor: string, ms: number, source = "eligible"): UxEventRow {
	return {
		visitor,
		timestampMs: start + ms,
		log_name: source === "eligible" ? "lotto_ux_exposed" : "lotto_ux_outcome",
		params: {
			app_version: "test",
			source,
			ux_arm: visitor === "a" ? "control" : "treatment",
			ux_cadence: "control",
			ux_cohort: "2026-12-01",
			ux_experiment: experiment,
			elapsed_ms: ms,
		},
	};
}
function report(rows: UxEventRow[]) {
	return weeklyUxReport(rows, "test", experiment, start + 168 * hour);
}
test("weekly decision uses mature users, excludes late results from the 48h denominator and respects the cutoff", () => {
	const r = report([
		{ ...event("a", 0), resultPublishedAtMs: start + 140 * hour },
		event("a", 0),
		event("a", 300000, "first_saved"),
		event("a", 141 * hour, "result_revisited"),
		{ ...event("b", 0), resultPublishedAtMs: start + 120 * hour },
		event("b", 299999, "first_saved"),
		event("b", 1000, "first_saved"),
		event("b", 121 * hour, "result_revisited"),
		event("b", 168 * hour, "notification_disabled"),
		event("c", 168 * hour - 1),
	]);
	expect(r.hours).toBe(168);
	expect(r.arms[0]).toMatchObject({
		eligible: 1,
		converted: 0,
		returnAfterDraw: {
			minObservableHours: 28,
			partial: 1,
			full: 0,
			rate: null,
		},
	});
	expect(r.arms[1]).toMatchObject({
		eligible: 1,
		pending: 1,
		converted: 1,
		disabled: 0,
		returnAfterDraw: { full: 1, returned: 1, rate: 1 },
	});
	expect(r.comparison?.difference).toBe(1);
	expect(r.comparison?.netPerUserDifferenceKrw).toBeNull();
	expect(r.comparison?.ci95[0]).toBeLessThan(0);
});
test("six-hour readback requires a full window and never counts as a mature 48-hour return", () => {
	const r = report([
		{ ...event("a", 0), resultPublishedAtMs: start + 162 * hour },
		event("a", 168 * hour - 1, "result_revisited"),
		{ ...event("b", 0), resultPublishedAtMs: start + 162 * hour + 1 },
		event("b", 163 * hour, "result_revisited"),
		{ ...event("c", 0), resultPublishedAtMs: start + 159 * hour },
		event("c", 165 * hour, "result_revisited"),
		event("d", 0),
	]);
	expect(r.arms[0].returnAfterDraw6h).toMatchObject({
		full: 1,
		returned: 1,
		rate: 1,
	});
	expect(r.arms[1].returnAfterDraw6h).toMatchObject({
		full: 1,
		returned: 0,
		rate: 0,
		partial: 1,
		unavailable: 1,
	});
	for (const arm of r.arms)
		expect(arm.returnAfterDraw).toMatchObject({ full: 0, rate: null });
});
test("a higher conversion rate does not guarantee a better net contribution", () => {
	const rows = [event("a", 0), event("b", 0), event("b", 1000, "first_saved")];
	const through = start + 168 * hour;
	const control = {
		exposed: 1,
		adRevenue: 100,
		pointsCost: 10,
		otherVariableCost: 1,
	};
	const treatment = { ...control, adRevenue: 90, pointsCost: 20 };
	const totals = {
		version: "test",
		experiment,
		hours: 168,
		currency: "KRW",
		through: new Date(through).toISOString(),
		control,
		treatment,
	} as const;
	const r = weeklyUxReport(rows, "test", experiment, through, totals);
	expect(r.comparison?.difference).toBe(1);
	expect(r.comparison?.netPerUserDifferenceKrw).toBe(-20);
	expect(() =>
		weeklyUxReport(rows, "test", experiment, through, {
			...totals,
			control: { ...control, exposed: 2 },
		}),
	).toThrow();
	expect(() =>
		weeklyUxReport(rows, "test", experiment, through + 1, totals),
	).toThrow();
});
test("missing follow-up, unknown visitors and conflicting arms cannot turn into conversions", () => {
	expect(report([event("a", 1)]).comparison).toBeNull();
	expect(() => report([event("", 0)])).toThrow();
	expect(() =>
		report([event("a", 0), { ...event("b", 0), visitor: "a" }]),
	).toThrow();
	expect(() =>
		weeklyUxReport([event("a", 0)], "wrong", experiment, start + 170 * hour),
	).toThrow();
});

test("the first week includes late entrants as soon as their own primary window is complete", () => {
	const rows = Array.from({ length: 168 }, (_, i) =>
		event(`arrival${i}`, i * hour + 60000),
	);
	const r = report(rows);
	expect(r.arms[1]).toMatchObject({ exposed: 168, eligible: 168, pending: 0 });
	expect(r.decision).toBe("hold");
	const all = compareWeek(rows, "*", start + 168 * hour);
	expect(all).toHaveLength(10);
	expect(all.filter((r) => r.warnings.includes("no_exposures"))).toHaveLength(
		9,
	);
	expect(
		report([
			event("a", 168 * hour - 300000),
			event("b", 168 * hour - 299999),
		]).arms.map((a) => a.eligible),
	).toEqual([1, 0]);
});
test("do not turn a reinstall into a new conversion window, retain outcomes after a patch", () => {
	const late = event("a", 24 * hour + 60000, "first_saved");
	late.params.elapsed_ms = 60000;
	const patch = event("b", 60000, "first_saved");
	patch.params.app_version = "test-patch";
	const r = report([
		patch,
		event("b", 0),
		event("a", 24 * hour),
		event("a", 0),
		late,
	]);
	expect(r.arms.map((a) => a.converted)).toEqual([0, 1]);
	expect(r.invalidOutcomes).toBe(1);
	expect(r.warnings).toContain("check_attribution");
	expect(r.comparison?.ci995[0]).toBeLessThan(r.comparison?.ci95[0] ?? 0);
});
test("volume counters include repeated actions across draws once per relevant cohort", () => {
	const rows = [event("a", 0), event("b", 0)];
	for (let n = 0; n < 5; n++) {
		for (const source of ["ad_impression", "ad_continued", "generated"]) {
			const row = event("b", n * 1000 + 1, source);
			row.log_name = "lotto_ux_activity";
			row.params.ux_arm = "all";
			row.params.ux_experiment = "activity_split_v1";
			rows.push(row);
		}
	}
	const r = report(rows);
	expect(r.arms[1]).toMatchObject({
		generations: 5,
		repeaters: 1,
		generated5m: 1,
		adContinued: 1,
		adContinuations: 5,
		fullscreenImpressions: 5,
		impressionsPerUser: 5,
	});
});
test("all compact home exposures are counted but existing saves are outside first save conversion", () => {
	const rows = [event("a", 0), event("b", 0), event("c", 0)];
	for (const row of rows) row.params.ux_experiment = "compact_home_split_v1";
	rows[2].params.source = "already_saved";
	const r = weeklyUxReport(
		rows,
		"test",
		"compact_home_split_v1",
		start + 168 * hour,
	);
	expect(r.arms[1]).toMatchObject({ exposed: 2, eligible: 1, alreadySaved: 1 });
});
test("D1 uses the following KST day and must be fully observable before the common end", () => {
	const rows = [
		event("a", 120 * hour),
		event("b", 165 * hour),
		event("a", 136 * hour, "generated_d1"),
	];
	rows[2].params.elapsed_ms = 16 * hour;
	for (const row of rows)
		row.params.ux_experiment = "attendance_progress_split_v1";
	const r = weeklyUxReport(
		rows,
		"test",
		"attendance_progress_split_v1",
		start + 168 * hour,
	);
	expect(r.arms[0].converted).toBe(1);
	expect(r.arms[1].pending).toBe(1);
});

test("behavior changes guide triage without falsely declaring profit or promoting a stopped test", () => {
	const through = Date.parse("2025-01-08T00:00:00Z");
	const rows: UxEventRow[] = [];
	for (const arm of ["control", "treatment"] as const) {
		for (let i = 0; i < 100; i++) {
			const visitor = arm + i;
			const exposed = event(visitor, 0);
			exposed.timestampMs = through - 168 * hour;
			exposed.params.ux_arm = arm;
			rows.push(exposed);
			if (i < (arm === "control" ? 20 : 70)) {
				const saved = event(visitor, 1000, "first_saved");
				saved.timestampMs = exposed.timestampMs + 1000;
				saved.params.ux_arm = arm;
				rows.push(saved);
			}
		}
	}
	const totals = {
		exposed: 100,
		adRevenue: 500,
		pointsCost: 20,
		otherVariableCost: 0,
	};
	const settlement = {
		version: "*",
		experiment,
		through: new Date(through).toISOString(),
		hours: 168,
		currency: "KRW",
		control: totals,
		treatment: { ...totals, adRevenue: 550 },
	} as const;
	expect(weeklyUxReport(rows, "*", experiment, through)).toMatchObject({
		behavior: "higher",
		decision: "hold",
		warnings: ["unverified_revenue"],
	});
	expect(
		weeklyUxReport(rows, "*", experiment, through, settlement),
	).toMatchObject({ behavior: "higher", decision: "review" });
	rows[0].stopped = 1;
	expect(
		weeklyUxReport(rows, "*", experiment, through, settlement),
	).toMatchObject({
		behavior: "unavailable",
		decision: "hold",
		warnings: ["stopped"],
	});
});

test("version filters follow first exposure across patches and isolate unrelated diagnostics", () => {
	const rows = [event("a", 0), event("b", 0)];
	const patch = event("a", 1000, "first_saved");
	patch.params.app_version = "patch";
	const older = event("other", 10);
	older.params.app_version = "older";
	const duplicate = event("other", 30);
	const invalid = event("other", 15000, "first_saved");
	invalid.params.elapsed_ms = 1;
	const orphan = event("orphan", 20, "first_saved");
	orphan.params.app_version = "older";
	const separate = event("elsewhere", 100);
	separate.params.app_version = "older";
	separate.params.ux_experiment = "short_report_split_v1";
	const all = compareWeek(
		[...rows, patch, duplicate, older, invalid, orphan, separate],
		"test",
		start + 168 * hour,
	);
	const first = all.find((x) => x.test === "first_save");
	expect(first).toMatchObject({
		duplicateExposures: 0,
		invalidOutcomes: 0,
		orphanOutcomes: 0,
	});
	expect(first?.arms?.[0].converted).toBe(1);
	expect(all.find((x) => x.test === "short_report")?.warnings).toEqual([
		"no_exposures",
	]);
	expect(
		compareWeek([duplicate, older], "test", start + 168 * hour).every((r) =>
			r.warnings.includes("no_exposures"),
		),
	).toBe(true);
});
