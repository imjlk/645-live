import { expect, test } from "bun:test";
import { firstSaveForBatch, generatorEntry } from "./entry";

test("only published generator entry points are attributed", () => {
	for (const origin of [
		"home_result",
		"history_result",
		"news_article",
		"stats_include",
		"stats_exclude",
	] as const) {
		expect(generatorEntry(origin)).toBe(origin);
	}
	for (const value of [
		null,
		"",
		"home",
		"home_result?extra",
		"__proto__",
		"12345",
	]) {
		expect(generatorEntry(value)).toBe("other");
	}
});

test("saves count once per newly generated result and exclude restored results", () => {
	const firstSave = firstSaveForBatch([{ id: 4 }, { id: 5 }]);
	expect(firstSave(3)).toBe(false);
	expect(firstSave(4)).toBe(true);
	expect(firstSave(4)).toBe(false);
	expect(firstSave(5)).toBe(true);
});
