import { expect, test } from "bun:test";
import {
	fitsMyScanUpsertLimits,
	MY_SCAN_UPSERT_LIMITS,
	type MyScanUpsertInput,
} from "./types";

const item: MyScanUpsertInput = {
	ticketHash: "a".repeat(64),
	qrData: "https://m.dhlottery.co.kr/?v=1240q010203040506",
	scannedAt: "2026-12-05T11:00:00.000Z",
	resultStatus: "unreleased",
	summary: "1240회 1게임",
};

test("ordinary scans fit the sync bounds", () => {
	expect(fitsMyScanUpsertLimits(item)).toBe(true);
	expect(
		fitsMyScanUpsertLimits({
			...item,
			qrData: "q".repeat(MY_SCAN_UPSERT_LIMITS.qrData),
		}),
	).toBe(true);
});

test("an item past any bound is kept out of the sync payload", () => {
	expect(
		fitsMyScanUpsertLimits({
			...item,
			qrData: "q".repeat(MY_SCAN_UPSERT_LIMITS.qrData + 1),
		}),
	).toBe(false);
	expect(
		fitsMyScanUpsertLimits({
			...item,
			summary: "s".repeat(MY_SCAN_UPSERT_LIMITS.summary + 1),
		}),
	).toBe(false);
});
