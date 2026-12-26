import { UX_TESTS, type WeekTest } from "@645/lotto-core";

// Emit reviewed SQL only. Never read credentials or apply it against a live database.
const all: WeekTest[] = [...UX_TESTS, "web_entry"];
export function weekControl(
	action: string,
	revision: number,
	items: string[] = [],
) {
	if (
		!Number.isSafeInteger(revision) ||
		revision < 1 ||
		revision > 999999 ||
		new Set(items).size !== items.length ||
		!items.every((s) => all.includes(s as WeekTest))
	)
		throw Error("Invalid revision or duplicate/unknown item");
	const state = `id=1 AND revision=${revision}`;
	const check =
		"SELECT changes() AS updated, revision, starts_at, starts_at+604800000 AS ends_at, active, shipped, stopped FROM ait_lotto_ux_week WHERE id=1;";
	const selected = JSON.stringify(items);
	switch (action) {
		case "start":
		case "aa": {
			if (items.length)
				throw Error("First-week start uses the configured factors");
			// Run once the operator has verified the live bundle in Apps in Toss.
			const now = "CAST(unixepoch('subsec')*1000 AS INTEGER)";
			const start =
				revision === 1
					? `max(unixepoch('2026-12-27T06:00:00+09:00')*1000,${now})`
					: now;
			const ready =
				revision === 1
					? `mode='split' AND json(active)='${JSON.stringify(all)}' AND json_array_length(stopped)=0 AND json_array_length(shipped)=0`
					: "json_array_length(active)>0";
			return `UPDATE ait_lotto_ux_week SET starts_at=${start},mode='${action === "aa" ? "aa" : "split"}' WHERE ${state} AND starts_at IS NULL AND ${ready};\n${check}`;
		}
		case "stop":
			if (!items.length) throw Error("Specify the switches to stop");
			return `UPDATE ait_lotto_ux_week SET
 stopped=(SELECT json_group_array(value) FROM (
   SELECT value FROM json_each(stopped)
   UNION SELECT value FROM json_each(active) WHERE value IN (SELECT value FROM json_each('${selected}'))
 )),
 active=(SELECT json_group_array(value) FROM json_each(active) WHERE value NOT IN (SELECT value FROM json_each('${selected}'))),
 shipped=(SELECT json_group_array(value) FROM json_each(shipped) WHERE value NOT IN (SELECT value FROM json_each('${selected}')))
WHERE ${state};\n${check}`;
		case "finish":
			// Only explicitly selected active treatments can be promoted. Preserve existing winners.
			return `UPDATE ait_lotto_ux_week SET active='[]',shipped=(SELECT json_group_array(value) FROM (SELECT value FROM json_each(shipped) UNION SELECT value FROM json_each('${selected}'))) WHERE ${state} AND starts_at+604800000<=CAST(unixepoch('subsec')*1000 AS INTEGER) AND (mode='split' OR '${selected}'='[]') AND NOT EXISTS (SELECT value FROM json_each('${selected}') EXCEPT SELECT value FROM json_each(active));\n${check}`;
		case "prepare":
			if (!items.length) throw Error("Specify the next factors");
			return `UPDATE ait_lotto_ux_week SET revision=revision+1,starts_at=NULL,mode='split',active='${selected}',stopped='[]' WHERE ${state} AND json_array_length(active)=0 AND NOT EXISTS (SELECT value FROM json_each('${selected}') INTERSECT SELECT value FROM json_each(shipped));\n${check}`;
		default:
			throw Error(
				"Usage: bun scripts/miniapp/ux-week-control.ts <start|aa|stop|finish|prepare> <revision> [items...]",
			);
	}
}
if (import.meta.main) {
	const [action, revision, ...keys] = process.argv.slice(2);
	console.log(weekControl(action, Number(revision), keys));
}
