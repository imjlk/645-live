import { expect, test } from "bun:test";
import { createGenerationAdWait } from "./generation-ad-wait";

test("a collision only checks status, ignores repeated taps and releases early", async () => {
	let now = 0;
	let reads = 0;
	const gate = createGenerationAdWait(
		async () => (++reads === 1 ? 240000 : 0),
		() => now,
	);
	try {
		await gate.check();
		expect(reads).toBe(0);
		await Promise.all([gate.check(true), gate.check(true)]);
		expect(gate.blocked()).toBe(true);
		expect(gate.getSnapshot()?.until).toBe(240000);
		await gate.check();
		expect(reads).toBe(1);
		now = 2100;
		await gate.check();
		expect(gate.getSnapshot()).toBeNull();
		expect(reads).toBe(2);
	} finally {
		gate.dispose();
	}
});
test("known pending intervals expire, errors do not extend them, and stale checks cannot revive them", async () => {
	let now = 100;
	const gate = createGenerationAdWait(
		async () => {
			throw Error("offline");
		},
		() => now,
	);
	gate.seed(600000);
	await gate.check();
	expect(gate.getSnapshot()).toEqual({
		until: 300100,
		offline: true,
		checking: false,
	});
	now = 300101;
	expect(gate.blocked()).toBe(false);
	gate.dispose();
	const slow = createGenerationAdWait(async () => 12000);
	const check = slow.check(true);
	slow.dispose();
	await check;
	expect(slow.getSnapshot()).toBeNull();
});
test("a legacy server gets bounded backoff and a timer re-enables the UI", async () => {
	const gate = createGenerationAdWait(
		async () => undefined,
		() => 0,
	);
	await gate.check(true);
	expect(gate.getSnapshot()?.until).toBe(5000);
	gate.dispose();
	const short = createGenerationAdWait(async () => 0);
	short.seed(8);
	expect(short.blocked()).toBe(true);
	await Bun.sleep(25);
	expect(short.getSnapshot()).toBeNull();
	short.dispose();
});
