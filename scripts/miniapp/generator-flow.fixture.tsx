// Exercise the real model with an empty feed and a lost POST response.

// Native mocks stay isolated from the bridge and navigation fixtures.
import { expect, mock } from "bun:test";
import {
	EMPTY_OPTIONS,
	type Generation,
	type GenerationOptions,
	type SavedCombination,
} from "@645/lotto-core";
import {
	type AdSkipRedemptionRequest,
	createAdSkipRedemptionController,
} from "@trailbase-apps-in-toss-kit/ait-web/ad-skip";
import * as React from "react";
import { GENERATION_AD_EXPERIMENT } from "../../apps/toss/src/generation-ad-experiment";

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

const { createGenerationCooldown } = await import(
	"../../apps/toss/src/generation-cooldown"
);
let clock = 0;
let timer: (() => void) | null = null;
mock.module("../../apps/toss/src/generation-cooldown", () => ({
	createGenerationCooldown: () =>
		createGenerationCooldown(
			() => clock,
			(callback) => {
				timer = callback;
				return () => {
					timer = null;
				};
			},
		),
}));
async function advance() {
	await act(async () => {
		clock += 1_000;
		const callback = timer;
		timer = null;
		callback?.();
	});
}
const appStates = new Set<(state: string) => void>();
const appState = {
	currentState: "active",
	addEventListener: (_event: string, listener: (state: string) => void) => {
		appStates.add(listener);
		return { remove: () => appStates.delete(listener) };
	},
};
mock.module("../../apps/toss/src/web/primitives", () => ({
	AccessibilityInfo: {
		isReduceMotionEnabled: async () => true,
		addEventListener: () => ({ remove() {} }),
	},
	AppState: appState,
}));
let ads = 0;
let failAd = false;
let failRequest = 0;
let requests = 0;
let feedReads = 0;
let attendanceReads = 0;
let failAttendance = true;
let releaseInitialFeed: (() => void) | null = null;
let holdInitialFeed = true;
let releaseAds: (() => void) | null = null;
const initialAds = new Promise<void>((resolve) => {
	releaseAds = resolve;
});
let holdInitialAds = true;
let returning = false;
const identities: string[] = [];
const records = new Map<string, Generation>();
mock.module("../../apps/toss/src/ad-bridge", () => ({
	createAdController: () => ({
		dispose() {},
		unavailableReason: () => null,
		unlock: async () => {
			ads++;
			if (failAd) throw new Error("unfinished ad");
			return { resolution: "ad_completed" };
		},
	}),
	setResultNotification: async () => true,
	watchResult: async () => {},
}));
const shareEvents: string[] = [];
const performanceEvents: { stage?: string; outcome?: string }[] = [];
const journeyEvents: { event: string; outcome?: string }[] = [];
mock.module("../../apps/toss/src/telemetry", () => ({
	bindUxTrial: () => () => {},
	trackProduct(
		event: string,
		_source: string,
		timing?: { stage?: string; outcome?: string },
	) {
		if (event.startsWith("share_")) shareEvents.push(`${event}.${_source}`);
		if (event === "performance" && timing) performanceEvents.push(timing);
	},
	adTelemetry: {
		track(event: string, _context: unknown, outcome?: string) {
			journeyEvents.push({ event, outcome });
		},
	},
}));
mock.module("../../apps/toss/src/realtime", () => ({
	subscribeRealtime: () => () => {},
}));
const listeners = new Set<() => void>();
let progress: { ready: boolean; remaining: number; prompt?: string } = {
	ready: true,
	remaining: 5,
};
const redemptions: {
	requestId: string;
	placement: string;
	opportunityKey: string;
}[] = [];
let loseRedeem = false;
const day = 100;
const at = day * 86_400_000;
let savedRead: Promise<SavedCombination[]> | null = null;
let checkedIn = false;
let reconcileCheckIn = false;
let resolvePrompt: (shown: boolean) => void;
const promptRead = new Promise<boolean>((resolve) => {
	resolvePrompt = resolve;
});
const api = {
	preferences: {},
	featureAds: {
		getSnapshot: () => progress,
		subscribe: () => () => {},
		load: async () => {},
	},
	generationAds: {
		getSnapshot: () => progress,
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		load: async () => {},
		continued() {
			progress = { ready: true, remaining: 15 };
			for (const listener of listeners) listener();
		},
		opportunityKey() {
			progress = { ...progress, prompt: progress.prompt ?? "g-fixture" };
			return progress.prompt;
		},
		generated() {
			progress = { ...progress, remaining: progress.remaining - 1 };
			for (const listener of listeners) listener();
		},
	},
	context: async () => ({
		targetRound: 1244,
		serverTime: at,
		latestDraw: null,
	}),
	feed: async () => {
		feedReads++;
		if (holdInitialFeed) {
			holdInitialFeed = false;
			await new Promise<void>((resolve) => {
				releaseInitialFeed = resolve;
			});
		}
		return {
			round: 1244,
			serverTime: at,
			generations: [],
			totalGenerations: 0,
			numberCounts: Array(45).fill(0),
			activeUsers: 0,
			nextCursor: null,
		};
	},
	ensure: async () => ({ id: "fixture", displayName: "fixture" }),
	draw: async () => null,
	saved: () => ({
		read: async () => savedRead ?? [],
		add: async (item: SavedCombination) => [item],
		clear: async () => [],
	}),
	notificationPrompt: () => ({ read: () => promptRead, clear: async () => {} }),
	uxProgress: () => ({
		read: async () => null,
		write: async () => {},
		clear: async () => {},
	}),
	withdraw: async () => {
		checkedIn = false;
		return { credentialsCleared: true };
	},
	checkIn: async (expectedDay: number) => {
		expect(expectedDay).toBe(day);
		checkedIn = true;
		if (reconcileCheckIn)
			return {
				streak: 1,
				replayed: true,
				recovery: "reconciled",
				attendance: {
					day,
					serverTime: at + records.size + 2,
					generatedToday: true,
					checkedIn: true,
					promotions: [],
				},
			};
		return { streak: 1, replayed: false, recovery: "retried" };
	},
	ads: async () => {
		if (holdInitialAds) {
			holdInitialAds = false;
			await initialAds;
		}
		return {
			pendingGenerationAdMs: returning ? 30_000 : 0,
			generationAdPolicy: {
				experiment: returning ? GENERATION_AD_EXPERIMENT : undefined,
				counter: "device",
				firstGenerations: 5,
				minGenerations: 10,
				maxGenerations: 50,
			},
			placements: [{ placement: "generation_continue", enabled: true }],
		};
	},
	pendingGenerationDelay: async () => 0,
	attendance: async () => {
		attendanceReads++;
		if (failAttendance) {
			failAttendance = false;
			throw new Error("attendance temporarily unavailable");
		}
		return {
			day,
			serverTime: checkedIn ? at + records.size + 1 : at,
			streak: returning ? 1 : 0,
			generatedToday: false,
			checkedIn,
			notificationTemplateCode: "result",
			notificationsEnabled: false,
			promotions: [],
		};
	},
	adSkips: () =>
		createAdSkipRedemptionController({
			redeem: async (request: AdSkipRedemptionRequest) => {
				redemptions.push({ ...request });
				if (loseRedeem) {
					loseRedeem = false;
					throw new Error("lost response");
				}
				return {
					...request,
					context: "",
					receiptId: "r".repeat(48),
					resolution: "TICKET" as const,
					consumed: 1 as const,
					balance: 1,
					replayed: redemptions.length > 1,
					opportunity: null,
					createdAt: at,
				};
			},
			retryDelayMs: 1,
			storage: { getItem: async () => null, setItem: async () => {} },
			storageKey: "fixture.adSkips",
		}),
	heartbeat: async () => {},
	reconnect() {},
	dispose() {},
	generate: async (
		id: string,
		round: number,
		_options: GenerationOptions,
		device: boolean,
	) => {
		requests++;
		identities.push(id);
		expect(device).toBe(true);
		const existing = records.get(id);
		const generation = existing ?? {
			id: records.size + 1,
			round,
			numbers: [7, 10, 25, 29, 30, 43],
			displayName: "fixture",
			createdAt: at,
		};
		records.set(id, generation);
		if (requests === failRequest) throw new Error("lost response");
		return {
			generation,
			replayed: !!existing,
			attendanceProgress: {
				day,
				serverTime: at + records.size,
				generatedToday: true,
				checkedIn: false,
				generatedCount: records.size,
				requiredGenerations: 4,
				canCheckIn: records.size >= 4,
				attendanceExperiment: "generation-cadence-v3",
				streak: 0,
				cycleLength: 7,
				canRestore: false,
				restoreAfterGeneration: false,
				restoreLimit: 1,
			},
		};
	},
};
let requestId = 0;
mock.module("../../apps/toss/src/api", () => ({
	createApi: () => api,
	API_BASE: "https://fixture.invalid",
	LOCAL_PREVIEW: false,
	apiErrorCode: () => null,
	newRequestId: () => `fixture-${++requestId}`,
}));
const { createPageStartupTracker } = await import(
	"../../apps/toss/src/page-startup"
);
const pageOutcomes: string[] = [];
const newPageStartup = () =>
	createPageStartupTracker((_event, _source, timing) => {
		if (timing?.stage === "page_generator_ready")
			pageOutcomes.push(timing.outcome);
	});
let pageStartup = newPageStartup();
mock.module("../../apps/toss/src/page-startup", () => ({
	finishPageStartup: (outcome: "ready" | "failed") =>
		pageStartup.finish(outcome),
}));
const { useLotto } = await import("../../apps/toss/src/use-lotto");
let model!: ReturnType<typeof useLotto>;
function Probe() {
	model = useLotto();
	return null;
}
let root!: ReturnType<typeof create>;
await act(async () => {
	root = create(<Probe />);
});
// A slow feed cannot block authenticated generation, but pending ad policy must.
expect(model.user).not.toBeNull();
expect(model.generationReady).toBe(false);
await act(async () => {
	expect(await model.generate()).toBe(false);
});
expect(requests).toBe(0);
await act(async () => {
	releaseAds?.();
});
expect(model.generationReady).toBe(true);
expect(model.error).toBe("attendance temporarily unavailable");
expect(pageOutcomes).toEqual(["failed"]);
expect(model.feed).toBeNull();
expect(feedReads).toBe(1);
expect(attendanceReads).toBe(1);
await act(async () => {
	releaseInitialFeed?.();
});
expect(model.publishedGenerationId).toBeNull();
expect(ads).toBe(0);
expect(requests).toBe(0);
model.startShareVisit("share_saved");
const beforeAttendance = attendanceReads;
const beforeFeed = feedReads;
await act(async () => {
	expect(await model.generate()).toBe(true);
});
expect(requests).toBe(1);
expect(model.current?.id).toBe(1);
expect(model.publishedGenerationId).toBe(1);
expect(model.feed?.generations).toEqual([]);
expect(model.attendance?.generatedToday).toBe(true);
expect(attendanceReads - beforeAttendance).toBe(1);
await act(async () => {
	if (!model.current) throw Error("missing first generation");
	await model.save(model.current);
});
expect(shareEvents).toEqual([
	"share_landed.share_saved",
	"share_generated.share_saved",
	"share_saved.share_saved",
]);
expect(model.pendingPromptRound).toBe(1244);
await act(async () => {
	expect(await model.generate()).toBe(false);
});
expect(requests).toBe(1);

await advance();
failRequest = 2;
const conditions = { ...EMPTY_OPTIONS, fixed: [7] };
await act(async () => {
	expect(await model.generate(conditions)).toBe(false);
});
expect(model.current?.id).toBe(1);
expect(model.publishedGenerationId).toBe(1);
expect(model.promptGenerationId).toBe(1);
const pendingIdentity = identities.at(-1);
await advance();
await act(async () => {
	expect(await model.generate(conditions)).toBe(true);
});
expect(identities.at(-1)).toBe(pendingIdentity);
expect(model.publishedGenerationId).toBe(2);
await act(async () => {
	resolvePrompt(false);
});
expect(model.pendingPromptRound).toBeNull();
expect(model.promptGenerationId).toBeNull();
expect(model.notificationPrompt).toBe(false);
expect(model.saved[0]?.generationId).toBe(1);
expect(records.size).toBe(2);
expect(model.attendance?.generatedCount).toBe(2);
expect(model.attendance?.canCheckIn).toBe(false);
for (let i = 0; i < 3; i++) {
	await advance();
	await act(async () => {
		expect(await model.generate()).toBe(true);
	});
}
expect(ads).toBe(0);
expect(model.generationAdRequired).toBe(true);
expect(model.publishedGenerationId).toBe(5);
expect(model.attendance?.generatedCount).toBe(5);
expect(model.attendance?.canCheckIn).toBe(true);
expect(attendanceReads - beforeAttendance).toBe(1);
expect(feedReads).toBe(beforeFeed);

await advance();
failAd = true;
const before = requests;
await act(async () => {
	expect(await model.generate(EMPTY_OPTIONS, true)).toBe(false);
});
expect(requests).toBe(before);
expect(model.publishedGenerationId).toBe(5);
expect(progress.remaining).toBe(0);
await advance();
failAd = false;
await act(async () => {
	expect(await model.generate(EMPTY_OPTIONS, true)).toBe(true);
});
expect(ads).toBe(2);
expect(requests).toBe(before + 1);
expect(model.publishedGenerationId).toBe(6);
expect(progress.remaining).toBe(14);

// A ticket replaces the due ad: no ad SDK call, one counter advance, and a lost
// response is retried with the same request ID before generating once.
await act(async () => {
	progress = { ready: true, remaining: 0 };
	for (const listener of listeners) listener();
});
await advance();
loseRedeem = true;
const beforeTicket = requests;
await act(async () => {
	expect(
		await model.generate(EMPTY_OPTIONS, false, undefined, undefined, true),
	).toBe(true);
});
expect(ads).toBe(2);
expect(redemptions).toHaveLength(2);
expect(new Set(redemptions.map((r) => r.requestId)).size).toBe(1);
expect(redemptions[0]).toMatchObject({
	placement: "generation_continue",
	opportunityKey: "g-fixture",
});
expect(progress).toEqual({ ready: true, remaining: 14 });
expect(requests).toBe(beforeTicket + 1);

// The existing check-in action consumes the recovered result once, without
// changing the attendance notice or inventing a promotion claim.
await act(async () => {
	expect(await model.checkIn()).toBe(true);
});
expect(model.attendance?.checkedIn).toBe(true);
expect(model.notice).toBe("오늘 출석했어요. 내일도 만나요!");
expect(
	journeyEvents.filter(({ event }) => event.startsWith("journey_attendance_")),
).toEqual([
	{ event: "journey_attendance_started", outcome: "" },
	{ event: "journey_attendance_succeeded", outcome: "retried" },
]);

// A fresh recovery snapshot must not be discarded for another network read.
const readsBeforeRecovery = attendanceReads;
reconcileCheckIn = true;
failAttendance = true;
await act(async () => {
	expect(await model.checkIn()).toBe(true);
});
expect(attendanceReads).toBe(readsBeforeRecovery);
expect(model.attendance?.checkedIn).toBe(true);
expect(model.notice).toBe("오늘 출석했어요. 내일도 만나요!");
expect(journeyEvents.at(-1)).toEqual({
	event: "journey_attendance_succeeded",
	outcome: "reconciled",
});
failAttendance = false;

await act(async () => {
	expect(await model.withdraw()).toBe(true);
});
expect(model.current).toBeNull();
expect(model.publishedGenerationId).toBeNull();
await act(async () => {
	model.retry();
});
expect(model.attendance?.generatedToday).toBe(false);
await act(async () => {
	root.unmount();
});
expect(timer).toBeNull();
expect(listeners.size).toBe(0);
const readyMeasurements = performanceEvents.filter(
	(event) => event.stage === "generator_ready",
).length;
appState.currentState = "background";
await act(async () => {
	root = create(<Probe />);
});
expect(model.foreground).toBe(false);
await act(async () => {
	appState.currentState = "active";
	for (const listener of appStates) listener("active");
});
expect(model.foreground).toBe(true);
expect(
	performanceEvents.filter((event) => event.stage === "generator_ready"),
).toHaveLength(readyMeasurements);
await act(async () => root.unmount());
expect(appStates.size).toBe(0);
// Generation can remain usable while initial saved storage is pending. The page
// startup metric must wait for the whole initial load and retain its first result.
for (const failSaved of [true, false]) {
	pageOutcomes.length = 0;
	pageStartup = newPageStartup();
	let resolveSaved!: (items: SavedCombination[]) => void;
	let rejectSaved!: (error: Error) => void;
	savedRead = new Promise((resolve, reject) => {
		resolveSaved = resolve;
		rejectSaved = reject;
	});
	await act(async () => {
		root = create(<Probe />);
	});
	expect(model.generationReady).toBe(true);
	expect(model.refreshing).toBe(true);
	expect(model.savedReady).toBe(false);
	expect(pageOutcomes).toEqual([]);
	await act(async () => {
		if (failSaved) rejectSaved(new Error("saved storage unavailable"));
		else resolveSaved([]);
	});
	expect(model.refreshing).toBe(false);
	expect(model.generationReady).toBe(true);
	expect(pageOutcomes).toEqual([failSaved ? "failed" : "ready"]);
	if (failSaved) {
		expect(model.error).toBe("saved storage unavailable");
		savedRead = null;
		await act(async () => {
			model.retry();
		});
		expect(model.error).toBeNull();
		expect(model.savedReady).toBe(true);
		expect(pageOutcomes).toEqual(["failed"]);
	}
	await act(async () => root.unmount());
	savedRead = null;
}
expect(appStates.size).toBe(0);
// The screen measures exposure in a layout effect, including the first render
// before the pending-ad timer is seeded. Only count the unlocked opportunity.
returning = true;
checkedIn = false;
progress = { ready: true, remaining: 2 };
const eligibleRenders: boolean[] = [];
function ReturningProbe() {
	model = useLotto();
	React.useLayoutEffect(() => {
		if (model.generationReady) eligibleRenders.push(model.returnAdEligible);
	});
	return null;
}
await act(async () => {
	root = create(<ReturningProbe />);
});
expect(model.pendingGeneration).not.toBeNull();
expect(eligibleRenders).not.toContain(true);
await act(async () => {
	await model.checkPendingGeneration();
});
expect(model.pendingGeneration).toBeNull();
expect(model.returnAdEligible).toBe(true);
await act(async () => root.unmount());
console.log("generator publication receipts and single-generation flow passed");
