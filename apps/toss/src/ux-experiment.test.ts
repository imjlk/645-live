import { expect, test } from "bun:test";
import { generationAdVariant } from "./generation-ad-experiment";
import {
	createUxTrial,
	normalizeUxProgress,
	UX_ROLLOUT,
	UX_TESTS,
	UX_WINDOW_MS,
	type UxLabels,
	type UxProgress,
	uxAssignment,
} from "./ux-experiment";

test("each independently salted factor supports selective rollback and isolated previews", () => {
	for (const active of UX_TESTS) {
		const plan = {
			...UX_ROLLOUT,
			active: [active],
			mode: "split" as const,
			shipped: [],
		};
		const counts = { control: 0, short: 0 };
		for (let n = 0; n < 1000; n++) {
			const id = `user-${n}`;
			const a = uxAssignment(id, null, plan);
			if (a.arm(active) === "treatment") counts[generationAdVariant(id)]++;
			expect(UX_TESTS.filter(a.enabled)).toEqual(
				a.arm(active) === "treatment" ? [active] : [],
			);
		}
		expect(Object.values(counts).every((n) => n > 190 && n < 315)).toBe(true);
		expect(uxAssignment("id", "all", plan).active).toEqual([]);
		expect(UX_TESTS.every(uxAssignment("id", "all", plan).enabled)).toBe(true);
		expect(
			UX_TESTS.filter(uxAssignment("id", "baseline", plan).enabled),
		).toEqual([]);
		expect(uxAssignment("", null, plan).active).toEqual([]);
		expect(
			uxAssignment("id", null, { ...plan, mode: "aa" }).enabled(active),
		).toBe(false);
		expect(
			uxAssignment("id", null, {
				...plan,
				active: [],
				shipped: [active],
			}).enabled(active),
		).toBe(true);
	}
});
function fixture() {
	const start = Date.parse("2026-12-19T14:55:00Z");
	let now = start;
	let stored: UxProgress | null = null;
	const events: { event: string; source: string; labels: UxLabels }[] = [];
	const store = {
		read: async () => stored,
		write: async (p: UxProgress) => {
			stored = structuredClone(p);
		},
		clear: async () => {
			stored = null;
		},
	};
	const create = () =>
		createUxTrial(
			uxAssignment("private-user", null, {
				...UX_ROLLOUT,
				shipped: [],
				mode: "split",
				active: ["first_save"],
				startsAt: start,
			}),
			store,
			(event, source, labels) => events.push({ event, source, labels }),
			() => now,
		);
	return {
		create,
		events,
		store,
		at: (ms: number) => {
			now = start + ms;
		},
	};
}
test("first eligible exposure survives relaunch and repeated saves, and ends at exactly 168 hours", async () => {
	const { create, events, store, at } = fixture();
	const ux = create();
	ux.record("generated", 100);
	ux.expose("compact_home", 100);
	ux.expose("first_save", 100, "short");
	ux.expose("first_save", 101, "control");
	ux.record("first_saved", 99);
	ux.record("first_saved", 100);
	ux.record("first_saved", 100);
	ux.record("result_viewed", 99);
	await ux.flush();
	expect(events.map((e) => e.source)).toEqual(["eligible", "first_saved"]);
	expect(events.map((e) => e.labels.ux_primary)).toEqual([0, 1]);
	expect(events[1].labels.ux_cohort).toBe("2026-12-19");
	expect(JSON.stringify(events)).not.toContain("private-user");
	at(10 * 60_000);
	const reopened = create();
	reopened.expose("first_save", 101, "control");
	reopened.record("result_viewed", 100);
	reopened.record("generated", 101);
	at(168 * 3600_000 - 1);
	reopened.record("first_saved", 101);
	expect(UX_WINDOW_MS).toBe(168 * 3600_000);
	await reopened.flush();
	expect(reopened.labels()?.ux_flags).toMatch(/^[CT]-+$/);
	at(UX_WINDOW_MS);
	expect(reopened.labels()).toBeUndefined();
	reopened.record("removed", 100);
	await reopened.flush();
	expect(events.map((e) => e.source)).toEqual([
		"eligible",
		"first_saved",
		"result_revisited",
		"result_viewed",
		"next_saved",
	]);
	expect(events.every((e) => e.labels.ux_cadence === "short")).toBe(true);
	await reopened.clear();
	expect(await store.read()).toBeNull();
});
test("invalid progress and analytics errors never block saving or leak unexpected fields", async () => {
	expect(normalizeUxProgress({ sent: ["raw"] })).toBeNull();
	const { create, store, events } = fixture();
	store.read = async () => {
		throw Error("unavailable");
	};
	store.write = async () => {
		throw Error("offline");
	};
	const ux = create();
	ux.expose("first_save", 57);
	ux.record("first_saved", 57);
	ux.foreground(false);
	ux.foreground(true);
	ux.record("result_viewed", 57);
	await ux.flush();
	expect(events.map((e) => e.source)).toEqual([
		"eligible",
		"first_saved",
		"result_viewed",
	]);
});

test("ten factors run together, with independent assignment and deduplicated impressions", async () => {
	const from = Date.parse("2026-12-22T00:00:00Z");
	let time = from - 1;
	const details: import("./ux-experiment").UxMetric[] = [];
	const seen: string[] = [];
	const ux = createUxTrial(
		uxAssignment("id", null, { ...UX_ROLLOUT, startsAt: from }),
		fixture().store,
		(event, source, p) => seen.push([event, source, p.ux_experiment].join(".")),
		() => time,
		(m) => details.push(m),
	);
	ux.expose("first_save", 1256);
	time = from;
	for (const key of UX_TESTS) {
		ux.expose(key, key === "next_round" ? 1257 : 1256, "short");
		ux.expose(key, 1257, "control");
	}
	ux.record("first_saved", 1256);
	ux.record("watch_registered", 1256);
	ux.record("result_viewed", 1256);
	ux.record("first_saved", 1257);
	ux.record("generated", 1257);
	ux.record("ad_impression");
	ux.record("ad_impression");
	ux.record("report_used");
	ux.record("share_requested", 1256);
	time += 86400000;
	ux.record("generated", 1257);
	time = from + UX_WINDOW_MS;
	ux.record("generated", 1257);
	await ux.flush();
	expect(seen.filter((s) => s.startsWith("ux_exposed."))).toHaveLength(10);
	expect(seen).toContain("ux_outcome.first_saved.next_round_split_v1");
	expect(seen).toContain(
		"ux_outcome.generated_d1.attendance_progress_split_v1",
	);
	expect(seen).toContain("ux_outcome.result_viewed.summary_first_split_v1");
	expect(seen).toContain("ux_outcome.share_requested.result_share_split_v1");
	expect(
		details.filter(
			(m) => m.test === "activity" && m.source === "ad_impression",
		),
	).toHaveLength(2);
	expect(
		details.filter((m) => m.test === "activity" && m.source === "generated"),
	).toHaveLength(2);
	expect(ux.labels()).toBeUndefined();
	const combos = new Set(
		Array.from({ length: 200 }, (_, i) => {
			const a = uxAssignment(`visitor${i}`, null);
			return a.arm("compact_home") + a.arm("first_save");
		}),
	);
	expect(combos.size).toBe(4);
});
