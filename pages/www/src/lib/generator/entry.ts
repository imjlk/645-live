export type Entry = "home_result" | "history_result" | "news_article";

/** Local deduplication only. No result identifiers are sent to analytics. */
export function firstSaveForBatch(results: { id: number }[]) {
	const pending = new Set(results.map((game) => game.id));
	return (id: number) => pending.delete(id);
}

/** Never forward a raw query parameter or referrer to analytics. */
export function generatorEntry(value: string | null): Entry | "other" {
	switch (value) {
		case "home_result":
		case "history_result":
		case "news_article":
			return value;
		default:
			return "other";
	}
}
