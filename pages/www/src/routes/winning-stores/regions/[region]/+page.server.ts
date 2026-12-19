import { error } from "@sveltejs/kit";
import { building } from "$app/environment";
import { regions, type StoreRow, summarize } from "$lib/stores/regions";
import { statsClient } from "$lib/trailbase/stats";
import type { PageServerLoad } from "./$types";

export const prerender = true;
const slugs = ["all", ...regions];
export const entries = () => slugs.map((region) => ({ region }));

async function collect() {
	const api = statsClient.records("lotto_winning_stores");
	const last = await api.list({ order: ["-round"], pagination: { limit: 1 } });
	const through = Number(last.records[0]?.round);
	if (!Number.isSafeInteger(through) || through < 1)
		throw Error("Missing store round");
	const records = new Map<number, StoreRow>();
	let cursor: string | undefined;
	// Keep one stable order across pages. Never publish a partial page as a complete distribution.
	for (let page = 0; page < 20; page++) {
		const result = await api.list({
			filters: [
				{ column: "round", op: "greaterThan", value: String(through - 50) },
				{ column: "round", op: "lessThanEqual", value: String(through) },
			],
			pagination: { limit: 1024, cursor },
			order: ["-id"],
			count: true,
		});
		for (const raw of result.records) {
			const row = raw as unknown as StoreRow & { id: number };
			if (
				!Number.isSafeInteger(row.id) ||
				row.round <= through - 50 ||
				row.round > through ||
				!["1등", "2등"].includes(row.win_type)
			)
				throw Error("Invalid store summary row");
			records.set(row.id, row);
		}
		if (records.size === result.total_count && records.size > 0)
			return { through, areas: summarize([...records.values()], through) };
		if (!result.cursor || result.cursor === cursor || !result.records.length)
			break;
		cursor = result.cursor;
	}
	throw Error("Incomplete store summary");
}

let snapshot: ReturnType<typeof collect> | undefined;
export const load: PageServerLoad = async ({ params }) => {
	if (!slugs.includes(params.region)) error(404, "지역을 확인해 주세요.");
	if (building) snapshot ??= collect();
	const { through, areas } = await (snapshot ?? collect());
	const selected = areas.find((a) => a.slug === params.region);
	if (!selected) error(404, "지역을 확인해 주세요.");
	return {
		through,
		selected,
		comparison: areas
			.filter((a) => a.slug !== "all" && a.fifty.first + a.fifty.second > 0)
			.map(({ name, slug, ten, fifty }) => ({ name, slug, ten, fifty })),
	};
};
