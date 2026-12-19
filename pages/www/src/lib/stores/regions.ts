import names from "./regions.json";

export const regions = Object.keys(names) as (keyof typeof names)[];
export const labels = {
	...names,
	all: "전국",
	online: "인터넷",
	other: "기타",
};
export type Region = keyof typeof labels;
export type Rank = "all" | "1" | "2";
export function isRegion(value: string): value is Region {
	return Object.hasOwn(labels, value);
}
const aliases: Record<string, string> = {
	충청북도: "충북",
	충청남도: "충남",
	전라북도: "전북",
	전북특별자치도: "전북",
	전라남도: "전남",
	경상북도: "경북",
	경상남도: "경남",
};
export function storeArea(address: string): Exclude<Region, "all"> {
	const [province, district] = address.trim().split(/\s+/);
	if (province.startsWith("동행복권") || province === "인터넷") return "online";
	// Some older rows use a combined province label for two distinct regions.
	if (province === "전남광주") {
		if (["광산구", "동구", "서구", "남구", "북구"].includes(district))
			return "gwangju";
		return /[시군]$/.test(district ?? "") ? "jeonnam" : "other";
	}
	const label = Object.hasOwn(aliases, province)
		? aliases[province]
		: province.replace(/(특별자치도|특별자치시|특별시|광역시|도)$/, "");
	return regions.find((slug) => labels[slug] === label) ?? "other";
}

export function storeFilters(params: URLSearchParams) {
	const region = params.get("region") ?? "";
	const r = params.get("rank");
	const rank: Rank = r === "1" || r === "2" ? r : "all";
	return { region: isRegion(region) ? region : ("all" as Region), rank };
}
export function storeUrl(
	round: number,
	region: Region = "all",
	rank: Rank = "all",
) {
	const params = new URLSearchParams({ round: String(round) });
	if (region !== "all") params.set("region", region);
	if (rank !== "all") params.set("rank", rank);
	return `/winning-stores?${params}` as const;
}
export type StoreRow = {
	round: number;
	address: string;
	win_type: "1등" | "2등";
};
export function summarize(stores: StoreRow[], through: number) {
	const counts = new Map<number, Map<Region, [number, number]>>();
	for (const store of stores) {
		if (store.round > through || store.round <= through - 50) continue;
		const area = storeArea(store.address);
		const round =
			counts.get(store.round) ?? new Map<Region, [number, number]>();
		counts.set(store.round, round);
		for (const key of [area, "all"] as const) {
			const pair = round.get(key) ?? [0, 0];
			pair[store.win_type === "1등" ? 0 : 1]++;
			round.set(key, pair);
		}
	}
	const data = (Object.keys(labels) as Region[]).map((slug) => {
		const rounds = Array.from({ length: Math.min(50, through) }, (_, idx) => {
			const round = through - idx,
				all = counts.get(round);
			const [first, second] = all?.get(slug) ?? [0, 0];
			return { round, first, second, known: !!all };
		});
		const total = (size: number) =>
			rounds.slice(0, size).reduce(
				(a, r) => ({
					first: a.first + r.first,
					second: a.second + r.second,
					known: a.known + Number(r.known),
				}),
				{ first: 0, second: 0, known: 0 },
			);
		return {
			slug,
			name: labels[slug],
			ten: total(10),
			fifty: total(50),
			rounds: rounds.slice(0, 10),
		};
	});
	return data;
}
