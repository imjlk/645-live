import { expect, test } from "bun:test";
import {
	type Draw,
	normalizeSaved,
	resultFingerprint,
	type SavedCombination,
} from "@645/lotto-core";
import {
	missingResultWatches,
	savedDrawGuide,
	savedParams,
	unreadSavedRounds,
} from "./result-return";
import { createSavedStore } from "./saved-store";

const draw: Draw = {
	round: 1243,
	numbers: [1, 2, 3, 4, 5, 6],
	bonus: 7,
	drawDate: "2026-09-26",
};
const item = (id: number, round = 1243): SavedCombination => ({
	version: 1,
	id: String(id),
	generationId: id,
	round,
	numbers: [1, 2, 3, 4, 5, 6],
	savedAt: id,
});
test("saved deep links accept a positive round and ignore untrusted or malformed filters", () => {
	expect(
		savedParams({ round: "1243", entry: "notification", userId: "private" }),
	).toEqual({ round: 1243, entry: "notification" });
	for (const round of [
		0,
		-1,
		NaN,
		Infinity,
		true,
		null,
		[],
		"1.5",
		"1e3",
		"",
		"9007199254740992",
	])
		expect(savedParams({ round, entry: "unknown" })).toEqual({});
	expect(savedParams(undefined)).toEqual({});
});
test("read markers survive restart, retain saves, and reopen corrected or newly saved results", async () => {
	let raw = JSON.stringify([item(1), item(2), item(3, 1244)]);
	const storage = {
		getItem: () => raw,
		setItem: (_: string, value: string) => {
			raw = value;
		},
	};
	const store = createSavedStore(storage, "saved");
	expect(unreadSavedRounds(await store.read(), { 1243: draw })).toEqual([1243]);
	await Promise.all([
		store.viewResults(["1", "2"], resultFingerprint(draw)),
		store.add(item(4)),
	]);
	const restored = await createSavedStore(storage, "saved").read();
	expect(restored).toHaveLength(4);
	expect(restored.find((i) => i.id === "4")?.viewedResult).toBeUndefined();
	expect(unreadSavedRounds(restored, { 1243: draw })).toEqual([1243]);
	await store.viewResults(["4"], resultFingerprint(draw));
	expect(unreadSavedRounds(await store.read(), { 1243: draw })).toEqual([]);
	expect(
		unreadSavedRounds(await store.read(), { 1243: { ...draw, bonus: 8 } }),
	).toEqual([1243]);
	expect(normalizeSaved([item(1)])[0].viewedResult).toBeUndefined();
	expect(() => normalizeSaved([{ ...item(1), viewedResult: 99 }])).toThrow();
});

test("watch repair respects the short window after sales close and skips known results and existing watches", () => {
	const week = 7 * 86_400_000;
	const drawTime = Date.now();
	const context = {
		targetRound: 1244,
		drawsAt: drawTime + week,
		closesAt: drawTime + week - 2100000,
		serverTime: drawTime - 1,
		latestDraw: null,
	};
	const saved = [item(1), item(2), item(3, 1244), item(4, 1242), item(5, 1245)];
	expect(missingResultWatches(saved, context, [1244], {})).toEqual([1243]);
	expect(
		missingResultWatches(saved, { ...context, serverTime: drawTime }, [], {}),
	).toEqual([1244]);
	expect(missingResultWatches(saved, context, [], { 1243: draw })).toEqual([
		1244,
	]);
});

test("saved guide uses KST and the actual saved draw during the sales close window", () => {
	const at = Date.UTC(2026, 8, 26, 11, 35);
	const context = {
		targetRound: 1244,
		drawsAt: at + 7 * 86_400_000,
		closesAt: at + 7 * 86_400_000 - 2100000,
		serverTime: at - 1,
		latestDraw: null,
	};
	expect(savedDrawGuide(1243, context)).toContain("9월 26일 20:35");
	expect(savedDrawGuide(1244, context)).toContain("10월 3일 20:35");
	expect(savedDrawGuide(1243, { ...context, serverTime: at })).toContain(
		"결과가 등록되면",
	);
	expect(savedDrawGuide(1243, { ...context, latestDraw: draw })).toBeNull();
	for (const round of [undefined, 1242, 1245])
		expect(savedDrawGuide(round, context)).toBeNull();
	expect(savedDrawGuide(1243, null)).toBeNull();
	expect(savedDrawGuide(1244, { ...context, drawsAt: NaN })).toBeNull();
});
