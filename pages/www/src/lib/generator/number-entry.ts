export type NumberEntry = "stats_include" | "stats_exclude";

// Links carry exactly one public number. Ignore repeated keys and partial values.
export function numberEntry(params: URLSearchParams) {
	const source = params.get("from");
	const raw = params.get("pick");
	if (
		(source !== "stats_include" && source !== "stats_exclude") ||
		params.getAll("from").length !== 1 ||
		params.getAll("pick").length !== 1 ||
		!raw ||
		!/^(?:[1-9]|[1-3][0-9]|4[0-5])$/.test(raw)
	)
		return null;
	return {
		source,
		number: Number(raw),
		include: source === "stats_include",
	} as const;
}

export function companions(selected: number, draws: { numbers: number[] }[]) {
	const counts = new Map<number, number>();
	let sample = 0;
	for (const draw of draws) {
		if (!draw.numbers.includes(selected)) continue;
		sample++;
		for (const number of new Set(draw.numbers)) {
			if (number !== selected)
				counts.set(number, (counts.get(number) ?? 0) + 1);
		}
	}
	const top = Array.from(counts, ([number, count]) => ({ number, count }))
		.sort((a, b) => b.count - a.count || a.number - b.number)
		.slice(0, 3);
	return { sample, top };
}
