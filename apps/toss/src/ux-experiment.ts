import {
	experimentName,
	UX_TESTS,
	UX_WINDOW_MS,
	type UxTest,
	type UxWeek,
} from "@645/lotto-core";
import { splitBucket } from "./generation-ad-experiment";

export { UX_TESTS, UX_WINDOW_MS, type UxTest };
export type UxPreview = "all" | "baseline" | null;
// Used by local previews only. Production receives a validated plan from round-context.
export const UX_ROLLOUT: UxWeek = {
	active: UX_TESTS,
	revision: 1,
	mode: "split",
	shipped: [],
	startsAt: null,
};
export function uxAssignment(
	principal: string,
	preview: UxPreview,
	plan: UxWeek = UX_ROLLOUT,
) {
	const active = UX_TESTS.filter(
		(key) =>
			principal &&
			!preview &&
			plan.active.includes(key) &&
			!plan.shipped.includes(key),
	);
	const experiment = (key: UxTest) => experimentName(key, plan);
	const arm = (key: UxTest) =>
		splitBucket(experiment(key), principal) === 0
			? ("control" as const)
			: ("treatment" as const);
	return {
		active,
		experiment,
		arm,
		revision: plan.revision,
		startsAt: plan.startsAt,
		enabled: (key: UxTest) =>
			preview === "all" ||
			(preview !== "baseline" &&
				(plan.shipped.includes(key) ||
					(active.includes(key) &&
						plan.mode === "split" &&
						arm(key) === "treatment"))),
	};
}

type Cadence = "control" | "short" | "none" | "unknown";
export const UX_SIGNALS = [
	"generated",
	"generated_d1",
	"first_saved",
	"next_saved",
	"removed",
	"watch_registered",
	"notification_declined",
	"notification_disabled",
	"notification_error",
	"result_opened",
	"result_viewed",
	"result_revisited",
	"next_opened",
	"checked_in",
	"report_used",
	"ad_continued",
	"ticket_used",
	"custom_opened",
	"insights_opened",
	"share_requested",
	"share_failed",
	"ad_impression",
	"banner_impression",
	"ad_failed",
	"generation_error",
	"share_landed",
	"share_generated",
] as const;
export type UxOutcome = (typeof UX_SIGNALS)[number];
export type UxLabels = {
	ux_experiment: string;
	ux_arm: "control" | "treatment";
	ux_cadence: Cadence;
	elapsed_ms: number;
	ux_cohort: string;
	ux_primary?: 0 | 1;
};
type Row = {
	experiment: string;
	round: number;
	at: number;
	cadence: Cadence;
	sent: UxOutcome[];
	hasSave: boolean;
};
export type UxProgress = { rows: Partial<Record<UxTest, Row>> };
export function normalizeUxProgress(raw: unknown): UxProgress | null {
	const rows = (raw as UxProgress | null)?.rows;
	if (!rows || typeof rows !== "object" || Array.isArray(rows)) return null;
	const result: UxProgress = { rows: {} };
	for (const key of UX_TESTS) {
		const r = rows[key];
		if (
			!r ||
			typeof r.experiment !== "string" ||
			!Number.isSafeInteger(r.round) ||
			r.round < 1 ||
			!Number.isSafeInteger(r.at) ||
			r.at < 0 ||
			typeof r.hasSave !== "boolean" ||
			!["control", "short", "none", "unknown"].includes(r.cadence) ||
			!Array.isArray(r.sent) ||
			r.sent.length > UX_SIGNALS.length ||
			!r.sent.every((s) => UX_SIGNALS.includes(s))
		)
			continue;
		result.rows[key] = {
			experiment: r.experiment,
			at: r.at,
			round: r.round,
			cadence: r.cadence,
			sent: r.sent,
			hasSave: r.hasSave,
		};
	}
	return result;
}
type ProgressStore = {
	read(): Promise<UxProgress | null>;
	write(progress: UxProgress): Promise<void>;
	clear(): Promise<void>;
};
const DAY = 86_400_000;
export const UX_PRIMARY: Record<UxTest, readonly [UxOutcome, number]> = {
	first_save: ["first_saved", 300_000],
	compact_home: ["first_saved", 300_000],
	inline_notification: ["watch_registered", DAY],
	unread_first: ["result_viewed", 60_000],
	summary_first: ["result_viewed", 60_000],
	next_round: ["first_saved", DAY],
	attendance_progress: ["generated_d1", UX_WINDOW_MS],
	short_report: ["report_used", 300_000],
	result_share: ["share_requested", 300_000],
	return_ad: ["generated", 300_000],
};
const kstDay = (time: number) => Math.floor((time + 32_400_000) / DAY);
export const primaryEnd = (key: UxTest, at: number) =>
	key === "attendance_progress"
		? (kstDay(at) + 2) * DAY - 32_400_000
		: at + UX_PRIMARY[key][1];
const roundSignals = new Set<UxOutcome>([
	"first_saved",
	"removed",
	"watch_registered",
	"result_opened",
	"result_viewed",
	"result_revisited",
	"share_requested",
	"share_failed",
]);
const repeated = new Set<UxOutcome>([
	"generated",
	"ad_continued",
	"ticket_used",
	"ad_impression",
	"banner_impression",
	"ad_failed",
	"generation_error",
]);
export type UxMetric = {
	test: UxTest | "activity";
	round?: number;
	source: UxOutcome | "eligible" | "already_saved";
	at: number;
	elapsed: number;
	cadence: Cadence;
};
export function createUxTrial(
	assignment: ReturnType<typeof uxAssignment>,
	store: ProgressStore,
	send: (
		event: "ux_exposed" | "ux_outcome",
		source: string,
		labels: UxLabels,
	) => void,
	now = Date.now,
	detail?: (metric: UxMetric) => void,
) {
	const { active, startsAt } = assignment;
	let rows: UxProgress["rows"] | undefined;
	let queue = Promise.resolve();
	let closed = false;
	let visitStarted = now();
	let backgroundAt: number | null = null;
	const inWeek = (at: number) =>
		startsAt === null || (at >= startsAt && at < startsAt + UX_WINDOW_MS);
	function enqueue(action: (rows: UxProgress["rows"]) => boolean) {
		if (!active.length || closed) return;
		queue = queue
			.then(async () => {
				if (!rows) {
					const saved = await store.read().catch(() => null);
					rows = {};
					for (const key of active) {
						const r = saved?.rows[key];
						if (
							r &&
							r.experiment === assignment.experiment(key) &&
							inWeek(r.at)
						)
							rows[key] = { ...r, sent: [...r.sent] };
					}
				}
				if (!closed && action(rows)) await store.write({ rows });
			})
			.catch(() => {});
	}
	function emit(key: UxTest, row: Row, source: UxMetric["source"], at: number) {
		const exposure = source === "eligible" || source === "already_saved";
		if (!exposure) {
			if (row.sent.includes(source)) return false;
			row.sent.push(source);
		}
		try {
			detail?.({
				test: key,
				source,
				at,
				elapsed: at - row.at,
				cadence: row.cadence,
				...(exposure ? { round: row.round } : {}),
			});
		} catch {
			/* independent of the SDK */
		}
		try {
			send(exposure ? "ux_exposed" : "ux_outcome", source, {
				ux_experiment: row.experiment,
				ux_arm: assignment.arm(key),
				ux_cadence: row.cadence,
				ux_cohort: new Date(kstDay(row.at) * DAY).toISOString().slice(0, 10),
				elapsed_ms: at - row.at,
				ux_primary:
					!row.hasSave &&
					source === UX_PRIMARY[key][0] &&
					at < primaryEnd(key, row.at)
						? 1
						: 0,
			});
		} catch {
			/* optional telemetry */
		}
		return true;
	}
	return {
		...assignment,
		labels() {
			if (!rows || closed || !inWeek(now()) || !Object.keys(rows).length)
				return undefined;
			return {
				ux_revision: assignment.revision,
				ux_flags: UX_TESTS.map((k) =>
					rows?.[k] ? (assignment.arm(k) === "control" ? "C" : "T") : "-",
				).join(""),
			};
		},
		expose(
			test: UxTest,
			round: number | undefined,
			cadence: Cadence = "unknown",
			hasSave = false,
		) {
			const at = now();
			if (
				!active.includes(test) ||
				!round ||
				!Number.isSafeInteger(round) ||
				round < 1 ||
				rows?.[test] ||
				!inWeek(at)
			)
				return;
			enqueue((rows) => {
				if (rows[test]) return false;
				const row: Row = {
					experiment: assignment.experiment(test),
					round,
					at,
					cadence,
					sent: [],
					hasSave: test === "compact_home" && hasSave,
				};
				rows[test] = row;
				return emit(test, row, row.hasSave ? "already_saved" : "eligible", at);
			});
		},
		foreground(visible: boolean) {
			if (visible && !rows) enqueue(() => false);
			if (!visible) backgroundAt ??= now();
			else if (backgroundAt !== null) {
				if (now() - backgroundAt >= 30 * 60_000) visitStarted = now();
				backgroundAt = null;
			}
		},
		record(signal: UxOutcome, round?: number) {
			const at = now(),
				visit = visitStarted;
			if (!inWeek(at)) return;
			enqueue((rows) => {
				let changed = false,
					counted = false;
				for (const key of active) {
					const row = rows[key];
					if (!row || at < row.at || at - row.at >= UX_WINDOW_MS) continue;
					const report = (source: UxOutcome) => {
						changed = emit(key, row, source, at) || changed;
					};
					// Count each occurrence once, including after a round rollover. Join to
					// eligible experiments by time in the private report, not by multiplying SDK calls.
					if (repeated.has(signal)) {
						if (!counted) {
							counted = true;
							try {
								detail?.({
									test: "activity",
									source: signal,
									at,
									elapsed: 0,
									cadence: row.cadence,
								});
							} catch {}
						}
						if (
							signal === "generated" &&
							key === "attendance_progress" &&
							kstDay(at) === kstDay(row.at) + 1
						)
							report("generated_d1");
						if (signal === UX_PRIMARY[key][0]) report(signal);
						continue;
					}
					if (signal === "first_saved" && round === row.round + 1) {
						if (
							key === "first_save" ||
							key === "compact_home" ||
							key === "inline_notification"
						)
							report("next_saved");
						continue;
					}
					if (roundSignals.has(signal) && round !== row.round) continue;
					if (
						signal === "result_viewed" &&
						visit > row.at &&
						(key === "inline_notification" || row.sent.includes("first_saved"))
					)
						report("result_revisited");
					if (
						UX_PRIMARY[key][0] === signal ||
						(["first_save", "compact_home", "inline_notification"].includes(
							key,
						) &&
							[
								"removed",
								"watch_registered",
								"notification_declined",
								"notification_disabled",
								"notification_error",
								"result_viewed",
							].includes(signal)) ||
						(key === "result_share" && signal === "share_failed") ||
						(key === "unread_first" && signal === "result_opened") ||
						(key === "next_round" && signal === "next_opened") ||
						(key === "attendance_progress" && signal === "checked_in") ||
						(key === "compact_home" &&
							["custom_opened", "insights_opened"].includes(signal))
					)
						report(signal);
				}
				return changed;
			});
		},
		flush: () => queue,
		async clear() {
			closed = true;
			await queue;
			await store.clear();
		},
	};
}
export type UxTrial = ReturnType<typeof createUxTrial>;
