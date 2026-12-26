// Both clients use the same server-controlled half-open interval.
export const UX_WINDOW_MS = 7 * 86_400_000;
export const UX_TESTS = [
	"first_save",
	"compact_home",
	"inline_notification",
	"unread_first",
	"summary_first",
	"next_round",
	"attendance_progress",
	"short_report",
	"result_share",
	"return_ad",
] as const;
export type UxTest = (typeof UX_TESTS)[number];
export type WeekTest = UxTest | "web_entry";
export type UxWeek = {
	startsAt: number | null;
	revision: number;
	active: readonly WeekTest[];
	shipped: readonly WeekTest[];
	mode: "split" | "aa";
};
const known = new Set<string>([...UX_TESTS, "web_entry"]);
export function parseUxWeek(raw: unknown): UxWeek | null {
	const row = raw as UxWeek;
	if (
		!row ||
		!Number.isSafeInteger(row.revision) ||
		row.revision < 1 ||
		(row.startsAt !== null &&
			(!Number.isSafeInteger(row.startsAt) || row.startsAt <= 0)) ||
		(row.mode !== "split" && row.mode !== "aa") ||
		!Array.isArray(row.active) ||
		!Array.isArray(row.shipped)
	)
		return null;
	const keys = [...row.active, ...row.shipped];
	if (keys.length !== new Set(keys).size || !keys.every((k) => known.has(k)))
		return null;
	return row;
}
export function weekPhase(week: UxWeek | null, time: number) {
	if (!week || week.startsAt === null || !Number.isFinite(time)) return "idle";
	if (time < week.startsAt) return "before";
	return time < week.startsAt + UX_WINDOW_MS ? "live" : "ended";
}
export function weekBoundary(week: UxWeek | null, time: number) {
	if (!week || week.startsAt === null) return null;
	const phase = weekPhase(week, time);
	return phase === "before"
		? week.startsAt
		: phase === "live"
			? week.startsAt + UX_WINDOW_MS
			: null;
}
export const experimentName = (
	key: WeekTest,
	plan: Pick<UxWeek, "mode" | "revision">,
) => `${key}_${plan.mode}_v${plan.revision}`;
