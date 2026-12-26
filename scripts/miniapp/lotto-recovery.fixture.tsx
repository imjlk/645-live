import { expect, mock } from "bun:test";
import type { Generation, SavedCombination } from "@645/lotto-core";
import { createAdSkipRedemptionController } from "@trailbase-apps-in-toss-kit/ait-web/ad-skip";
import * as React from "react";
import type { ReactTestRenderer } from "react-test-renderer";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
mock.module(
	Bun.resolveSync("react", `${import.meta.dir}/../../apps/toss`),
	() => React,
);
mock.module(
	Bun.resolveSync(
		"react",
		Bun.resolveSync(
			"react-test-renderer/package.json",
			import.meta.dir,
		).replace(/\/package.json$/, ""),
	),
	() => React,
);
const { act, create } = await import("react-test-renderer");

mock.module("../../apps/toss/src/web/primitives", () => ({
	AccessibilityInfo: {
		isReduceMotionEnabled: async () => true,
		addEventListener: () => ({ remove() {} }),
	},
	AppState: {
		currentState: "active",
		addEventListener: () => ({ remove() {} }),
	},
}));
mock.module("../../apps/toss/src/telemetry", () => ({
	bindUxTrial: () => () => {},
	trackProduct() {},
	adTelemetry: { track() {} },
}));

mock.module("../../apps/toss/src/ad-bridge", () => ({
	createAdController: () => ({
		preload() {},
		dispose() {},
		unavailableReason: () => null,
	}),
	setResultNotification: async () => true,
	watchResult: async (
		_api: unknown,
		round: number,
		observe: (status: string, round: number) => void,
	) => {
		attempts++;
		if (watchOffline) {
			observe("error", round);
			throw Error("watch offline");
		}
		observe("registered", round);
		watches.add(round);
	},
}));
mock.module("../../apps/toss/src/realtime", () => ({
	subscribeRealtime: () => () => {},
}));
const generation: Generation = {
	id: 1,
	round: 100,
	numbers: [10, 11, 12, 13, 14, 15],
	displayName: "test",
	createdAt: 1,
};
const item: SavedCombination = {
	version: 1,
	id: "generation-1",
	generationId: 1,
	round: 100,
	numbers: generation.numbers,
	savedAt: 1,
};
let items = [item];
let consent = false;
let attendanceTime = 1;
const watches = new Set<number>();
let attempts = 0;
let watchOffline = true;
let promptShown = true;
let failDraw = true;
let failRemove = false;
let attendanceGate: Promise<void> | null = null;
const order: string[] = [];
const progress = { ready: true, remaining: 10 };
const api = {
	preferences: {},
	featureAds: {
		getSnapshot: () => progress,
		subscribe: () => () => {},
		load: async () => {},
	},
	generationAds: { getSnapshot: () => progress, subscribe: () => () => {} },
	adSkips: () =>
		createAdSkipRedemptionController({
			redeem: async () => {
				throw new Error("not used");
			},
			storage: { getItem: async () => null, setItem: async () => {} },
			storageKey: "fixture.adSkips",
		}),
	context: async () => ({
		targetRound: 101,
		serverTime: Date.now(),
		drawsAt: Date.now() + 86400000,
		latestDraw: null,
	}),
	feed: async () => ({
		round: 101,
		serverTime: 1,
		generations: [],
		totalGenerations: 0,
		numberCounts: Array(45).fill(0),
		activeUsers: 0,
		nextCursor: null,
	}),
	ensure: async () => ({ id: "same-user", displayName: "test" }),
	saved: () => ({
		read: async () => items,
		clear: async () => {
			order.push("saved");
			items = [];
			return items;
		},
		add: async (next: SavedCombination) => {
			items = [next];
			return items;
		},
		remove: async () => {
			if (failRemove) throw new Error("cannot delete");
			items = [];
			return items;
		},
	}),
	uxProgress: () => ({
		read: async () => null,
		write: async () => {},
		clear: async () => {},
	}),
	notificationPrompt: () => ({
		read: async () => promptShown,
		write: async (value: boolean) => {
			promptShown = value;
		},
		clear: async () => {
			order.push("prompt");
			promptShown = false;
		},
	}),
	ads: async () => ({ placements: [] }),

	request: async (path: string, body: { round: number }) => {
		expect(path).toBe("/api/app/v1/notifications/cancel-watch");
		watches.delete(body.round);
	},
	attendance: async () => {
		if (attendanceGate) await attendanceGate;
		return {
			serverTime: attendanceTime,
			notificationTemplateCode: "result",
			notificationsEnabled: consent,
			watchedResultRounds: consent ? [...watches] : undefined,
		};
	},
	draw: async () => {
		if (failDraw) throw new Error("offline");
		return {
			round: 100,
			numbers: [1, 2, 3, 4, 5, 6],
			bonus: 7,
			drawDate: "2026-01-01",
		};
	},
	heartbeat: async () => {},
	reconnect() {},
	dispose() {},
	withdraw: async () => {
		order.push("withdraw");
		return { credentialsCleared: true };
	},
};
mock.module("../../apps/toss/src/api", () => ({
	createApi: () => api,
	API_BASE: "http://test",
	LOCAL_PREVIEW: false,
	apiErrorCode: () => null,
	newRequestId: () => "",
}));
const { useLotto } = await import("../../apps/toss/src/use-lotto");
let model: ReturnType<typeof useLotto>;
function Probe() {
	model = useLotto();
	return null;
}
let root: ReactTestRenderer;
await act(async () => {
	root = create(<Probe />);
});
expect(model.actionError?.source).toBe("saved-results");
await act(async () => {
	await model.save(generation);
});
expect(model.actionError?.source).toBe("saved-results");
failDraw = false;
await act(async () => {
	model.retry();
});
expect(model.results[100]).toBeDefined();
expect(model.actionError).toBeNull();
failRemove = true;
await act(async () => {
	await model.remove(item);
});
expect(model.actionError?.message).toBe("cannot delete");
await act(async () => {
	model.retry();
});
expect(model.actionError?.message).toBe("cannot delete");
failDraw = true;
await act(async () => {
	model.retry();
});
expect(model.actionError?.message).toBe("cannot delete");
promptShown = false;
await act(async () => {
	await model.notifications(false);
});
expect(promptShown).toBe(true);
await act(async () => {
	await model.save(generation);
});
expect(model.notificationPrompt).toBe(false);
await act(async () => {
	await model.withdraw();
});
expect(order).toEqual(["saved", "prompt", "withdraw"]);
expect(promptShown).toBe(false);
expect(model.user).toBeNull();
await act(async () => {
	model.retry();
});
await act(async () => {
	await model.save(generation);
});
expect(model.notificationPrompt).toBe(true);
expect(promptShown).toBe(false);
await act(async () => {
	model.dismissNotificationPrompt();
});
expect(promptShown).toBe(true);
await act(async () => {
	root.unmount();
});
promptShown = false;
let releaseAttendance: () => void = () => {};
attendanceGate = new Promise<void>((resolve) => {
	releaseAttendance = resolve;
});
await act(async () => {
	root = create(<Probe />);
});
expect(model.notificationPrompt).toBe(false);
await act(async () => {
	await model.save(generation);
});
expect(model.notificationPrompt).toBe(false);
await act(async () => {
	releaseAttendance();
});
expect(model.notificationPrompt).toBe(true);
expect(promptShown).toBe(false);
await act(async () => {
	root.unmount();
});
attendanceGate = null;
await act(async () => {
	root = create(<Probe />);
});
expect(model.notificationPrompt).toBe(false);
expect(promptShown).toBe(false);
await act(async () => {
	root.unmount();
});
promptShown = false;
failRemove = false;
attendanceGate = new Promise<void>((resolve) => {
	releaseAttendance = resolve;
});
await act(async () => {
	root = create(<Probe />);
});
await act(async () => {
	await model.save(generation);
});
await act(async () => {
	await model.remove(item);
});
await act(async () => {
	releaseAttendance();
});
expect(model.saved).toHaveLength(0);
expect(model.notificationPrompt).toBe(false);
await act(async () => {
	root.unmount();
});
// An existing agreement may arrive after saving. Registration may fail on its own.
consent = true;
watchOffline = true;
attendanceGate = new Promise<void>((resolve) => {
	releaseAttendance = resolve;
});
await act(async () => {
	root = create(<Probe />);
});
await act(async () => {
	await model.save({ ...generation, round: 101 });
});
expect(attempts).toBe(0);
await act(async () => {
	releaseAttendance();
});
expect(attempts).toBe(1);
expect(model.attendance?.notificationsEnabled).toBe(true);
expect(model.missingWatches).toEqual([101]);
expect(model.saved).toHaveLength(1);
expect(model.notificationPrompt).toBe(false);
watchOffline = false;
await act(async () => {
	await model.retryWatch(101);
});
expect(attempts).toBe(2);
expect(model.missingWatches).toEqual([]);
await act(async () => {
	await model.remove(model.saved[0]);
});
expect(model.orphanWatches).toEqual([101]);
await act(async () => {
	await model.cancelWatch(101);
});
expect(model.orphanWatches).toEqual([]);
expect(model.attendance?.notificationsEnabled).toBe(true);
await act(async () => {
	await model.retryWatch(101);
});
expect(attempts).toBe(2);
await act(async () => {
	root.unmount();
});
console.log("saved-result retry and notification onboarding reset passed");

attempts = 0;
watchOffline = true;
watches.clear();
// A saved number survives a failed watch, including when saved by an older client.
attendanceGate = null;
items = [
	{ ...item, round: 101 },
	{ ...item, id: "another", round: 101 },
];
expect(attempts).toBe(0);
consent = true;
await act(async () => {
	root = create(<Probe />);
});
expect(attempts).toBe(1);
expect(watches.size).toBe(0);
await act(async () => root.unmount());
await act(async () => {
	root = create(<Probe />);
});
expect(attempts).toBe(2);
// The network stayed online and the same missing rounds and timestamp come back.
watchOffline = false;
await act(async () => {
	model.retry();
});
expect(attempts).toBe(3);
expect([...watches]).toEqual([101]);
// Another device may have revoked and renewed consent since the last snapshot.
watches.clear();
attendanceTime++;
await act(async () => {
	model.retry();
});
expect(attempts).toBe(4);
expect([...watches]).toEqual([101]);
await act(async () => root.unmount());
await act(async () => {
	root = create(<Probe />);
});
expect(attempts).toBe(4);
await act(async () => root.unmount());
