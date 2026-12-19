import type { NumberEntry } from "./number-entry";

export type Entry =
	| NumberEntry
	| "home_result"
	| "history_result"
	| "news_article";

/** Local deduplication only. No result identifiers are sent to analytics. */
export function firstSaveForBatch(results: { id: number }[]) {
	const pending = new Set(results.map((game) => game.id));
	return (id: number) => pending.delete(id);
}

/** Never forward a raw query parameter or referrer to analytics. */
export function generatorEntry(value: string | null): Entry | "other" {
	switch (value) {
		case "stats_include":
		case "stats_exclude":
		case "home_result":
		case "history_result":
		case "news_article":
			return value;
		default:
			return "other";
	}
}
