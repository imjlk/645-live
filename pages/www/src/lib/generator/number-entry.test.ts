import { expect, test } from "bun:test";
import { companions, numberEntry } from "./number-entry";

test("statistics accepts one include or exclude condition in the 1-45 range", () => {
	for (const source of ["stats_include", "stats_exclude"] as const) {
		for (let i = 1; i <= 45; i++) {
			expect(
				numberEntry(new URLSearchParams({ from: source, pick: String(i) })),
			).toEqual({ source, number: i, include: source === "stats_include" });
		}
	}
	for (const input of [
		"",
		"0",
		"-2",
		"01",
		"46",
		"2e1",
		"3.0",
		"1,2",
		"32x",
		"1&pick=2",
		"32&from=stats_exclude",
		"%203",
		"5%0A",
	])
		expect(
			numberEntry(new URLSearchParams(`from=stats_include&pick=${input}`)),
		).toBeNull();
	expect(
		numberEntry(new URLSearchParams("from=news_article&pick=10")),
	).toBeNull();
});
test("only main-number draws contribute, ordered by frequency then number", () => {
	expect(
		companions(5, [
			{ numbers: [1, 2, 3, 4, 6, 7] },
			{ numbers: [5, 7, 4, 3, 9, 1] },
			{ numbers: [5, 7, 4, 10, 11, 8] },
		]),
	).toEqual({
		sample: 2,
		top: [
			{ number: 4, count: 2 },
			{ number: 7, count: 2 },
			{ number: 1, count: 1 },
		],
	});
	expect(companions(5, [])).toEqual({ sample: 0, top: [] });
});
