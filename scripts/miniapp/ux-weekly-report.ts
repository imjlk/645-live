import { readFileSync } from "node:fs";
import {
	primaryEnd,
	UX_PRIMARY,
	UX_TESTS,
	UX_WINDOW_MS,
	type UxLabels,
} from "../../apps/toss/src/ux-experiment";

const HOUR = 3_600_000;
type Settlement = {
	exposed: number;
	adRevenue: number;
	pointsCost: number;
	otherVariableCost: number;
};
type WeekSettlements = {
	experiment: string;
	version: string;
	through: string;
	hours: 168;
	currency: "KRW";
	control: Settlement;
	treatment: Settlement;
};
function contribution(row: Settlement, n: number) {
	if (
		!row ||
		row.exposed !== n ||
		![row.adRevenue, row.pointsCost, row.otherVariableCost].every(
			(v) => Number.isFinite(v) && v >= 0,
		)
	)
		throw Error("Expected matched settled amounts for all exposed users");
	return n
		? (row.adRevenue - row.pointsCost - row.otherVariableCost) / n
		: null;
}
export type UxEventRow = {
	visitor: string;
	timestampMs: number;
	log_name: string;
	params: Omit<UxLabels, "ux_arm" | "ux_cohort"> & {
		app_version: string;
		source: string;
		ux_arm: UxLabels["ux_arm"] | "all";
		ux_cohort?: string;
		ux_start?: number;
		ux_revision?: number;
	};
	resultPublishedAtMs?: number;
	stopped?: 1;
};
const ratio = (n: number, d: number) => (d ? n / d : null);
function interval(n: number, d: number, z: number) {
	const p = n / d,
		center = p + (z * z) / (2 * d),
		radius = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * d)) / d),
		scale = 1 + (z * z) / d;
	return [(center - radius) / scale, (center + radius) / scale];
}
class NoExposuresError extends Error {}
type Group = {
	exposures: number;
	start: UxEventRow;
	results: Map<string, number>;
	counts: Map<string, number>;
};
const KST = 9 * HOUR;
const day = (t: number) => Math.floor((t + KST) / (24 * HOUR));

/** One immutable observation interval. The exclusive cutoff must be the scheduled end. */
export function weeklyUxReport(
	rows: UxEventRow[],
	version: string,
	experiment: string,
	through: number,
	settled?: WeekSettlements,
) {
	const test = UX_TESTS.find((k) => experiment?.startsWith(`${k}_`));
	if (
		!test ||
		!version ||
		!Number.isSafeInteger(through) ||
		!/^_(aa|split)_v[1-9][0-9]*$/.test(experiment.slice(test.length))
	)
		throw Error("Expected first-exposure version, experiment and cutoff");
	const [metric, limit] = UX_PRIMARY[test];
	const from = through - UX_WINDOW_MS;
	if (
		settled &&
		(settled.experiment !== experiment ||
			settled.version !== version ||
			settled.hours !== 168 ||
			settled.currency !== "KRW" ||
			Date.parse(settled.through) !== through)
	)
		throw Error(
			"Settlement scope must match the experiment and the fixed 168-hour period",
		);
	const activity = `activity${experiment.slice(test.length)}`;
	const groups = new Map<string, Group>();
	const sample = rows.filter(
		(e) =>
			e.params &&
			((e.params.ux_experiment === experiment &&
				(e.log_name === "lotto_ux_exposed" ||
					e.log_name === "lotto_ux_outcome")) ||
				(e.params.ux_experiment === activity &&
					e.log_name === "lotto_ux_activity")),
	);
	let invalidOutcomes = 0,
		orphanOutcomes = 0;
	for (const row of sample) {
		if (
			!row.visitor?.trim() ||
			!Number.isSafeInteger(row.timestampMs) ||
			!row.params.app_version ||
			(row.log_name === "lotto_ux_activity"
				? row.params.ux_arm !== "all"
				: !["control", "treatment"].includes(row.params.ux_arm))
		)
			throw Error("Invalid assignment or missing export-local pseudonym");
		if (row.params.ux_start !== undefined && row.params.ux_start !== from)
			throw Error("Scheduled experiment start does not match this report");
		if (
			row.timestampMs < from ||
			row.timestampMs >= through ||
			row.log_name !== "lotto_ux_exposed"
		)
			continue;
		const g = groups.get(row.visitor);
		if (g && g.start.params.ux_arm !== row.params.ux_arm)
			throw Error("Conflicting UX assignments");
		if (g) g.exposures++;
		if (!g || row.timestampMs < g.start.timestampMs)
			groups.set(row.visitor, {
				start: row,
				exposures: g?.exposures ?? 1,
				results: new Map(),
				counts: new Map(),
			});
	}
	// Keep outcomes across a patch upgrade. Use only the version of first exposure for filtering.
	for (const row of sample) {
		if (
			row.timestampMs < from ||
			row.timestampMs >= through ||
			row.log_name === "lotto_ux_exposed"
		)
			continue;
		const g = groups.get(row.visitor);
		if (!g) {
			if (
				row.log_name === "lotto_ux_outcome" &&
				(version === "*" || row.params.app_version === version)
			)
				orphanOutcomes++;
			continue;
		}
		if (version !== "*" && g.start.params.app_version !== version) continue;
		const elapsed = row.timestampMs - g.start.timestampMs;
		const key = row.params.source;
		if (row.log_name === "lotto_ux_activity") {
			if (elapsed < 0) continue;
			g.counts.set(key, (g.counts.get(key) ?? 0) + 1);
		} else {
			if (g.start.params.ux_arm !== row.params.ux_arm)
				throw Error("Inconsistent experiment arm");
			if (
				elapsed < 0 ||
				!Number.isSafeInteger(row.params.elapsed_ms) ||
				row.params.elapsed_ms < 0 ||
				Math.abs(row.params.elapsed_ms - elapsed) > 1000 ||
				(key === "generated_d1" &&
					day(row.timestampMs) !== day(g.start.timestampMs) + 1)
			) {
				invalidOutcomes++;
				continue;
			}
		}
		g.results.set(key, Math.min(g.results.get(key) ?? Infinity, elapsed));
	}
	const selected = [...groups.values()].filter(
		(g) => version === "*" || g.start.params.app_version === version,
	);
	if (!selected.length)
		throw new NoExposuresError("No matching exposures within this week");
	const duplicateExposures = selected.reduce((n, g) => n + g.exposures - 1, 0);
	const arms = (["control", "treatment"] as const).map((arm) => {
		const assigned = selected.filter((g) => g.start.params.ux_arm === arm);
		const target = assigned.filter(
			(g) => g.start.params.source !== "already_saved",
		);
		const complete = target.filter(
			(g) => primaryEnd(test, g.start.timestampMs) <= through,
		);
		const converted = (g: Group) =>
			(g.results.get(metric) ?? Infinity) <
			primaryEnd(test, g.start.timestampMs) - g.start.timestampMs;
		const users = (key: string) =>
			assigned.filter((g) => g.results.has(key)).length;
		const total = (key: string) =>
			assigned.reduce((n, g) => n + (g.counts.get(key) ?? 0), 0);
		const exposures = assigned.length;
		const impressions = total("ad_impression") + total("banner_impression");
		const returnAfterDraw = (hours: 6 | 48) => {
			let full = 0,
				partial = 0,
				returned = 0,
				shortest = Infinity;
			for (const { start, results } of target) {
				const published = start.resultPublishedAtMs;
				if (published === undefined) continue;
				if (!Number.isSafeInteger(published))
					throw Error("Invalid publication timestamp");
				if (published < start.timestampMs) continue;
				const available = Math.max(0, through - published);
				shortest = Math.min(shortest, available);
				if (available < hours * HOUR) {
					partial++;
					continue;
				}
				full++;
				const read = results.get("result_revisited");
				if (
					read !== undefined &&
					read >= published - start.timestampMs &&
					read < published - start.timestampMs + hours * HOUR
				)
					returned++;
			}
			return {
				full,
				partial,
				unavailable: target.length - full - partial,
				minObservableHours: Number.isFinite(shortest) ? shortest / HOUR : null,
				returned,
				rate: ratio(returned, full),
			};
		};
		const matured = (ms: number) =>
			assigned.filter((g) => g.start.timestampMs + ms <= through);
		const within = (source: string, ms: number) =>
			matured(ms).filter((g) => (g.results.get(source) ?? Infinity) < ms)
				.length;
		const successes = complete.filter(converted).length;
		return {
			arm,
			exposed: exposures,
			eligible: complete.length,
			pending: target.length - complete.length,
			alreadySaved: assigned.length - target.length,
			converted: successes,
			rate: ratio(successes, complete.length),
			netPerUserKrw: settled ? contribution(settled[arm], exposures) : null,
			byCadence: Object.fromEntries(
				["control", "short", "none", "unknown"].map((c) => {
					const members = complete.filter(
						(g) => g.start.params.ux_cadence === c,
					);
					return [
						c,
						{
							users: members.length,
							converted: members.filter(converted).length,
						},
					];
				}),
			),
			observed5m: matured(300000).length,
			generated5m: within("generated", 300000),
			observed60s: matured(60000).length,
			generated60s: within("generated", 60000),
			removed5m: within("removed", 300000),
			observed24h: matured(24 * HOUR).length,
			registered24h: within("watch_registered", 24 * HOUR),
			disabled: users("notification_disabled"),
			notificationErrors: users("notification_error"),
			nextRoundSaves: users("next_saved"),
			adContinued: users("ad_continued"),
			skipUsed: users("ticket_used"),
			generations: total("generated"),
			repeaters: assigned.filter((g) => (g.counts.get("generated") ?? 0) >= 2)
				.length,
			adContinuations: total("ad_continued"),
			tickets: total("ticket_used"),
			generationErrors: total("generation_error"),
			shareFailures: users("share_failed"),
			adViewers: assigned.filter(
				(g) =>
					g.counts.has("ad_impression") || g.counts.has("banner_impression"),
			).length,
			fullscreenImpressions: total("ad_impression"),
			bannerImpressions: total("banner_impression"),
			adFailures: total("ad_failed"),
			impressionsPerUser: ratio(impressions, exposures),
			returnAfterDraw: returnAfterDraw(48),
			returnAfterDraw6h: returnAfterDraw(6),
		};
	});
	const [a, b] = arms;
	let comparison = null;
	if (a.rate !== null && b.rate !== null) {
		const difference = b.rate - a.rate;
		const bounds = (z: number) => {
			const [al, ah] = interval(a.converted, a.eligible, z),
				[bl, bh] = interval(b.converted, b.eligible, z);
			return [
				difference - Math.hypot(Number(b.rate) - bl, ah - Number(a.rate)),
				difference + Math.hypot(bh - Number(b.rate), Number(a.rate) - al),
			];
		};
		comparison = {
			difference,
			ci95: bounds(1.96),
			// Bonferroni for ten concurrent primary tests (two-sided alpha 0.005 per test).
			ci995: bounds(2.807033768),
			netPerUserDifferenceKrw:
				a.netPerUserKrw !== null && b.netPerUserKrw !== null
					? b.netPerUserKrw - a.netPerUserKrw
					: null,
		};
	}
	const warnings: string[] = [];
	if (through > Date.now()) warnings.push("week_in_progress");
	if (sample.some((r) => r.stopped === 1)) warnings.push("stopped");
	if (!comparison) warnings.push("insufficient_follow_up");
	if (duplicateExposures || orphanOutcomes || invalidOutcomes)
		warnings.push("check_attribution");
	if (experiment.includes("_aa_")) warnings.push("aa_only");
	if ((a.exposed - b.exposed) ** 2 / (a.exposed + b.exposed) > 10.83)
		warnings.push("check_allocation");
	// A behavior change is useful for triage while settlement is pending.
	// Suppress its direction entirely if the test or its attribution is invalid.
	const behavior =
		warnings.length || !comparison
			? "unavailable"
			: comparison.ci995[0] > 0
				? "higher"
				: comparison.ci995[1] < 0
					? "lower"
					: "inconclusive";
	if (!settled) warnings.push("unverified_revenue");
	if (
		comparison?.netPerUserDifferenceKrw != null &&
		comparison.netPerUserDifferenceKrw < 0
	)
		warnings.push("lower_contribution");
	if (comparison && comparison.ci995[0] <= 0)
		warnings.push("inconclusive_or_lower");
	return {
		test,
		version,
		experiment,
		from: new Date(from).toISOString(),
		through: new Date(through).toISOString(),
		hours: 168,
		metric,
		withinMs: test === "attendance_progress" ? null : limit,
		duplicateExposures,
		invalidOutcomes,
		orphanOutcomes,
		arms,
		comparison,
		behavior,
		warnings,
		decision: warnings.length ? "hold" : "review",
	};
}

export function compareWeek(
	rows: UxEventRow[],
	version: string,
	through: number,
	settlements: WeekSettlements[] = [],
) {
	const names = [
		...new Set(
			rows
				.filter(
					(r) =>
						r.log_name === "lotto_ux_exposed" &&
						r.timestampMs >= through - UX_WINDOW_MS &&
						r.timestampMs < through,
				)
				.map((r) => r.params.ux_experiment),
		),
	];
	if (!names.length) throw Error("No exposures for this week");
	if (
		new Set(names.map((name) => name.match(/_(aa|split)_v\d+$/)?.[0])).size > 1
	)
		throw Error("Do not pool different modes or revisions");
	if (
		!Array.isArray(settlements) ||
		new Set(settlements.map((s) => s.experiment)).size !== settlements.length ||
		settlements.some((s) => !names.includes(s.experiment))
	)
		throw Error("Unmatched or duplicate settlement");
	return UX_TESTS.map((key) => {
		const matches = names.filter((n) => n.startsWith(`${key}_`));
		const empty = {
			test: key,
			arms: null,
			comparison: null,
			behavior: "unavailable",
			decision: "hold",
			warnings: ["no_exposures"],
		};
		if (!matches.length) return empty;
		if (matches.length > 1) throw Error("Multiple revisions in a single week");
		const settlement = settlements.find((x) => x.experiment === matches[0]);
		try {
			return weeklyUxReport(rows, version, matches[0], through, settlement);
		} catch (error) {
			if (error instanceof NoExposuresError && !settlement) return empty;
			throw error;
		}
	});
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const [file, version, experiment, through, totals, extra] = args.filter(
		(arg) => arg !== "--summary",
	);
	if (!file || !through || extra)
		throw Error(
			"Usage: bun scripts/miniapp/ux-weekly-report.ts <export.jsonl> <version|*> <experiment|all> <exclusive-end-ISO> [settled.json] [--summary]",
		);
	const rows = readFileSync(file, "utf8")
		.split(/\r?\n/)
		.filter((x) => x.trim())
		.map((x) => JSON.parse(x));
	const amounts = totals ? JSON.parse(readFileSync(totals, "utf8")) : undefined;
	const end = Date.parse(through);
	if (!Number.isFinite(end) || end > Date.now())
		throw Error("Final decisions require the complete scheduled week");
	const output =
		experiment === "all"
			? compareWeek(rows, version, end, amounts)
			: weeklyUxReport(rows, version, experiment, end, amounts);
	if (args.includes("--summary")) {
		const reports = Array.isArray(output) ? output : [output];
		const behavior: Record<string, string> = {
			higher: "상승",
			lower: "하락",
			inconclusive: "불확실",
		};
		const reason: Record<string, string> = {
			no_exposures: "노출 없음",
			stopped: "중단",
			aa_only: "동일 화면 점검",
			insufficient_follow_up: "관찰 인원 부족",
			check_attribution: "중복·누락 점검",
			check_allocation: "배정 비율 점검",
			unverified_revenue: "정산 미확인",
			lower_contribution: "기여액 하락",
			inconclusive_or_lower: "상승 근거 부족",
		};
		const displayReturn = ({
			rate,
			partial,
		}: {
			rate: number | null;
			partial: number;
		}) =>
			rate == null
				? partial
					? "관찰 부족"
					: "–"
				: `${(100 * rate).toFixed(1)}%`;
		console.table(
			reports.map((r) => ({
				실험: r.test,
				"표본 A/B": r.arms?.map((a) => a.eligible).join("/") ?? "0/0",
				"전환율 A/B":
					r.arms
						?.map((a) =>
							a.rate === null ? "–" : `${(100 * a.rate).toFixed(1)}%`,
						)
						.join("/") ?? "–",
				"차이(%p)": r.comparison
					? (100 * r.comparison.difference).toFixed(1)
					: "–",
				"6시간 재방문 A/B":
					r.arms?.map((a) => displayReturn(a.returnAfterDraw6h)).join("/") ??
					"–",
				"48시간 재방문 A/B":
					r.arms?.map((a) => displayReturn(a.returnAfterDraw)).join("/") ?? "–",
				"주 행동": behavior[r.behavior] ?? "판정 불가",
				"기여액 차이(원/인)":
					r.comparison?.netPerUserDifferenceKrw?.toFixed(2) ?? "–",
				적용: r.decision === "review" ? "검토 후보" : "보류",
				사유: r.warnings.map((w) => reason[w] ?? w).join(", "),
			})),
		);
	} else console.log(JSON.stringify(output, null, 2));
}
