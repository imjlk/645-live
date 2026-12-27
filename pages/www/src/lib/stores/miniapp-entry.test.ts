import { expect, test } from "bun:test";
import {
	storesEntryAvailable,
	storesEntryMeasurement,
	storesShareLink,
} from "./miniapp-entry";

test("the stores link stays out of the first 168 hours", () => {
	const end = Date.parse("2026-12-27T06:00:00+09:00") + 168 * 3600000;
	expect(storesEntryAvailable(end - 1)).toBe(false);
	expect(storesEntryAvailable(end)).toBe(true);
	expect(storesEntryAvailable(NaN)).toBe(false);
});

test("stores never forward arbitrary parameters to the miniapp", () => {
	const official = "https://minion.toss.im/aB1cD2";
	for (const link of [
		undefined,
		"",
		"https://example.com/",
		`${official}?store=1`,
		"https://minion.toss.im.example.com/x",
		"intoss://645-live",
	]) {
		expect(storesShareLink(link, "default")).toBe("default");
	}
	expect(storesShareLink(official, "default")).toBe(official);
});

test("a fast launch counts one view without assigning a home or generator arm", () => {
	const events: string[][] = [];
	const entry = storesEntryMeasurement((...args) =>
		events.push(args as string[]),
	);
	entry.launch();
	entry.view();
	entry.view();
	expect(events).toEqual([
		["miniapp_banner_viewed", "winning_stores"],
		["miniapp_entry_clicked", "winning_stores", "launch"],
	]);
});
