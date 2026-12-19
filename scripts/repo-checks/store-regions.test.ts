import { expect, test } from "bun:test";
import {
	regions,
	storeArea,
	storeFilters,
	storeUrl,
	summarize,
} from "../../pages/www/src/lib/stores/regions";

test("areas normalize historic labels, online and unassigned sales", () => {
	expect(regions.length).toBe(17);
	for (const [text, want] of [
		["전남광주 광산구", "gwangju"],
		["전남광주 순천시", "jeonnam"],
		["전남광주", "other"],
		["경기 광주시", "gyeonggi"],
		["서울특별시 종로구", "seoul"],
		["전라북도 전주시", "jeonbuk"],
		["세종특별자치시", "sejong"],
		["동행복권(dhlottery.co.kr)", "online"],
		["", "other"],
	] as const)
		expect(storeArea(text)).toBe(want);
});
test("only known filters are shared", () => {
	expect(
		storeFilters(new URLSearchParams("region=constructor&rank=8")),
	).toEqual({ rank: "all", region: "all" });
	const url = new URL(storeUrl(1200, "seoul", "2"), "https://645.live");
	expect(url.searchParams.get("round")).toBe("1200");
	expect(storeFilters(url.searchParams)).toEqual({
		region: "seoul",
		rank: "2",
	});
});
test("10 / 50 draw windows count duplicate sales and distinguish missing rounds from no regional wins", () => {
	const rows = summarize(
		[100, 100, 91, 90, 51, 50, 101].map((round) => ({
			round,
			address: round === 91 ? "경기" : "서울",
			win_type: round === 51 ? "1등" : "2등",
		})),
		100,
	);
	const seoul = rows.find((a) => a.slug === "seoul");
	expect(seoul?.ten).toEqual({ known: 2, first: 0, second: 2 });
	expect(seoul?.fifty).toEqual({ known: 4, first: 1, second: 3 });
	expect(seoul?.rounds.at(-1)).toEqual({
		round: 91,
		known: true,
		first: 0,
		second: 0,
	});
	expect(seoul?.rounds[1].known).toBe(false);
	expect(rows.find((a) => a.slug === "all")?.ten.second).toBe(3);
});
