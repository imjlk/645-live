import { afterEach, expect, mock, spyOn, test } from "bun:test";
import {
	type AdMetricSink,
	createAdFlow,
	createAdTelemetry,
} from "./ad-telemetry";

const originalFetch = globalThis.fetch;
const kit = await import("@trailbase-apps-in-toss-kit/trailbase-client");

let fetchPath: (path: string, options?: RequestInit) => Promise<Response>;
let bootstrapCount = 0;
let adEnvironment = "toss";
let adLoadFails = false;
let adShowCount = 0;
let showGate: ((callbacks: AdCallbacks) => void) | null = null;
const adLoads: string[] = [];
let loadGate: (() => void) | null = null;
let sessionFailure: Error | null = null;
const clearedAdReceipts: string[] = [];
let storedAdReceipt: string | null = null;
let notificationResult = "newAgreement";
const adEvents = [
	"requested",
	"show",
	"impression",
	"userEarnedReward",
	"dismissed",
];
type AdCallbacks = {
	onEvent: (event: { type: string }) => void;
	onError: (error: unknown) => void;
};
const json = (value: unknown, status = 200) =>
	new Response(JSON.stringify(value), { status });

mock.module("@apps-in-toss/web-framework", () => ({
	Storage: {},
	Analytics: { log: async () => {} },
	getAnonymousKey: async () => "fixture",
	getOperationalEnvironment: () => adEnvironment,
	loadFullScreenAd: Object.assign(
		({
			onEvent,
			onError,
			options,
		}: AdCallbacks & { options: { adGroupId: string } }) => {
			adLoads.push(options.adGroupId);
			const loaded = () =>
				adLoadFails
					? onError(new Error("no fill"))
					: onEvent({ type: "loaded" });
			if (loadGate) loadGate = loaded;
			else queueMicrotask(loaded);
			return () => {};
		},
		{ isSupported: () => true },
	),
	showFullScreenAd: Object.assign(
		(callbacks: AdCallbacks) => {
			const { onEvent } = callbacks;
			adShowCount += 1;
			if (showGate) {
				showGate(callbacks);
				return () => {};
			}
			queueMicrotask(() => {
				for (const type of adEvents) onEvent({ type });
			});
			return () => {};
		},
		{ isSupported: () => true },
	),
	Notification: {
		requestAgreement: ({
			onEvent,
			onError,
		}: {
			onEvent: (event: { type: string }) => void;
			onError: (error: Error) => void;
		}) => {
			queueMicrotask(() =>
				notificationResult === "cancelled"
					? onError(new Error("cancelled"))
					: onEvent({ type: notificationResult }),
			);
			return () => {};
		},
	},
}));
mock.module("./web/session", () => ({
	createSessionStorage: () => ({
		storage: {
			getItem: async (key: string) =>
				key.includes(".adCompletion.") ? storedAdReceipt : null,
			setItem: async (key: string, value: string) => {
				if (key.includes(".adCompletion.") && value === "null")
					clearedAdReceipts.push(key);
			},
		},
		adapter: {
			createAnonymousKeyAuthCode: async () => ({ code: "test-code" }),
			anonymousHash: async () => "ait:fixture-identity",
		},
	}),
}));
mock.module("@trailbase-apps-in-toss-kit/trailbase-client", () => ({
	...kit,
	createAppsInTossSessionManager: (options: {
		bootstrap: (key: string) => Promise<unknown>;
	}) => ({
		getOrCreateAppSession: () => {
			if (sessionFailure) throw sessionFailure;
			return options.bootstrap("ait:fixture-identity");
		},
		renewAppSession: () => options.bootstrap("ait:fixture-identity"),
		clearSessions: async () => {},
		cancelPendingOperations: () => {},
	}),
}));
mock.module("trailbase", () => ({
	initClient: () => ({
		fetch: (path: string, options: RequestInit) => fetchPath(path, options),
	}),
}));
const { createApi } = await import("./api");
const { createAdController: buildAdController, setResultNotification } =
	await import("./ad-bridge");
type AdApi = Pick<
	Parameters<typeof buildAdController>[0],
	"startAd" | "completeAd"
>;
function createAdController(api: AdApi, data = new Map<string, string>()) {
	return buildAdController({
		...api,
		adCompletionScope: async () => ({
			key: "fixture-account",
			storage: {
				getItem: (key: string) => data.get(key) ?? null,
				setItem: (key: string, value: string) => {
					data.set(key, value);
				},
			},
		}),
	});
}
afterEach(() => {
	globalThis.fetch = originalFetch;
	adEnvironment = "toss";
	adLoadFails = false;
	adShowCount = 0;
	showGate = null;
	adLoads.length = 0;
	loadGate = null;
	sessionFailure = null;
	clearedAdReceipts.length = 0;
	storedAdReceipt = null;
	adEvents.splice(
		0,
		adEvents.length,
		"requested",
		"show",
		"impression",
		"userEarnedReward",
		"dismissed",
	);
});

test("a pending request is a distinct failed start and never opens an ad", async () => {
	const metrics: Parameters<AdMetricSink>[0][] = [];
	const controller = createAdController({
		startAd: async () => {
			throw new kit.TrailBaseHttpError("pending", {
				status: 409,
				statusText: "Conflict",
				payload: { error: { code: "AD_IN_PROGRESS" } },
			});
		},
		completeAd: async () => {
			throw new Error("unexpected completion");
		},
	});
	const flow = createAdFlow(
		createAdTelemetry((event) => {
			metrics.push(event);
		}),
		{ placement: "generation_continue" },
	);
	try {
		await expect(
			controller.unlock("generation_continue", true, flow),
		).rejects.toThrow("pending");
		expect(metrics.map((event) => event.params.outcome)).toEqual([
			"",
			"AD_IN_PROGRESS",
		]);
		expect(adLoads).toEqual([]);
		expect(adShowCount).toBe(0);
	} finally {
		controller.dispose();
	}
});

test("full-screen requests are lazy and load only the server-selected group after a choice", async () => {
	const controller = createAdController({
		startAd: async () => ({
			alreadyGranted: false,
			id: "chosen",
			format: "rewarded",
			groupId: "chosen-group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async () => ({ feature: "generation_continue" }),
	});
	try {
		expect(adLoads).toEqual([]);
		await controller.unlock("generation_continue", true);
		expect(adLoads).toEqual(["chosen-group"]);
		expect(adShowCount).toBe(1);
	} finally {
		controller.dispose();
	}
});

test("delayed ad completion survives the opening deadline without a failed event", async () => {
	const realSetTimeout = globalThis.setTimeout;
	const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
		handler,
		delay,
		...args
	) =>
		realSetTimeout(
			handler,
			delay === 120_000 ? 5 : delay,
			...args,
		)) as typeof setTimeout);
	let callbacks: AdCallbacks | null = null;
	let markShown!: () => void;
	const shown = new Promise<void>((resolve) => {
		markShown = resolve;
	});
	showGate = (value) => {
		callbacks = value;
		value.onEvent({ type: "show" });
		value.onEvent({ type: "impression" });
		markShown();
	};
	const completions: string[][] = [];
	const metrics: Parameters<AdMetricSink>[0][] = [];
	const telemetry = createAdTelemetry((events) => {
		metrics.push(events);
	});
	const controller = createAdController({
		startAd: async () => ({
			alreadyGranted: false,
			id: "long",
			format: "rewarded",
			groupId: "long-group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async (_id, events) => {
			completions.push(events);
			return { feature: "generation_continue" };
		},
	});
	try {
		const attempt = controller.unlock(
			"generation_continue",
			true,
			createAdFlow(telemetry, { placement: "generation_continue" }),
		);
		void attempt.catch(() => {});
		await shown;
		await new Promise((resolve) => realSetTimeout(resolve, 20));
		expect(completions).toEqual([]);
		const active = callbacks as AdCallbacks | null;
		expect(active).not.toBeNull();
		active?.onEvent({ type: "userEarnedReward" });
		active?.onEvent({ type: "dismissed" });
		await expect(attempt).resolves.toMatchObject({
			resolution: "ad_completed",
		});
		expect(completions).toEqual([
			["show", "impression", "userEarnedReward", "dismissed"],
		]);
		await telemetry.flush();
		expect(metrics.some((event) => event.log_name === "lotto_ad_failed")).toBe(
			false,
		);
		expect(
			metrics.some((event) => event.log_name === "lotto_ad_completed"),
		).toBe(true);
	} finally {
		timers.mockRestore();
		controller.dispose();
	}
});

test("an ad that never opens reports a readable message and cancels without a reward", async () => {
	const realSetTimeout = globalThis.setTimeout;
	const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
		handler,
		delay,
		...args
	) =>
		realSetTimeout(
			handler,
			delay === 120_000 ? 5 : delay,
			...args,
		)) as typeof setTimeout);
	showGate = ({ onEvent }) => onEvent({ type: "requested" });
	const completions: string[][] = [];
	const controller = createAdController({
		startAd: async () => ({
			alreadyGranted: false,
			id: "stuck",
			format: "rewarded",
			groupId: "stuck-group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async (_id, events) => {
			completions.push(events);
			return { feature: "generation_continue" };
		},
	});
	try {
		await expect(
			controller.unlock("generation_continue", true),
		).rejects.toThrow("광고 응답이 늦어지고 있어요");
		expect(completions).toEqual([["cancelled"]]);
	} finally {
		timers.mockRestore();
		controller.dispose();
	}
});

test("disposing during native loading prevents a late full-screen show", async () => {
	loadGate = () => {};
	const cancelled: string[][] = [];
	const controller = createAdController({
		startAd: async () => ({
			alreadyGranted: false,
			id: "late",
			format: "rewarded",
			groupId: "late-group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async (_id, events) => {
			cancelled.push(events);
			return { feature: "generation_continue" };
		},
	});
	const attempt = controller.unlock("generation_continue", true);
	for (let i = 0; i < 25 && !adLoads.length; i++) await Promise.resolve();
	expect(adLoads).toEqual(["late-group"]);
	controller.dispose();
	loadGate?.();
	await expect(attempt).rejects.toThrow("중단");
	expect(adShowCount).toBe(0);
	expect(cancelled).toEqual([["cancelled"]]);
	await expect(controller.unlock("generation_continue", true)).rejects.toThrow(
		"중단",
	);
	expect(adLoads).toHaveLength(1);
});

test("leaving the originating screen during loading cancels the session instead of opening an ad elsewhere", async () => {
	loadGate = () => {};
	let visible = true;
	const cancellations: string[][] = [];
	const controller = createAdController({
		startAd: async () => ({
			alreadyGranted: false,
			id: "left",
			format: "rewarded",
			groupId: "left-group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async (_id, events) => {
			cancellations.push(events);
			return { feature: "generation_continue" };
		},
	});
	try {
		const attempt = controller.unlock(
			"generation_continue",
			true,
			undefined,
			() => visible,
		);
		for (let i = 0; i < 25 && !adLoads.length; i++) await Promise.resolve();
		visible = false;
		loadGate?.();
		await expect(attempt).rejects.toThrow("중단");
		expect(adShowCount).toBe(0);
		expect(cancellations).toEqual([["cancelled"]]);
	} finally {
		controller.dispose();
	}
});

test("a synchronous session runtime failure can be diagnosed and retried", async () => {
	globalThis.fetch = (async () =>
		json({
			user: { id: "fixture-user", displayName: "노랑공" },
			authTokens: { authToken: "fixture", refreshToken: "refresh" },
		})) as typeof fetch;
	const api = createApi();
	sessionFailure = new TypeError("undefined is not a function");
	await expect(api.ensure()).rejects.toThrow("연결 코드 C30");
	sessionFailure = null;
	api.reconnect();
	await expect(api.ensure()).resolves.toEqual({
		id: "fixture-user",
		displayName: "노랑공",
	});
	api.dispose();
});

test("a lost ad completion response is retried without showing another ad", async () => {
	const metrics: Parameters<AdMetricSink>[0][] = [];
	const telemetry = createAdTelemetry((e) => {
		metrics.push(e);
	});
	const flow = createAdFlow(telemetry, {
		placement: "generation_continue",
		flowId: "first",
	});
	const retry = createAdFlow(telemetry, {
		placement: "generation_continue",
		flowId: "retry",
	});
	let starts = 0;
	let completions = 0;
	const api: AdApi = {
		startAd: async () => {
			starts += 1;
			return {
				alreadyGranted: false,
				id: "fixture-ad",
				format: "rewarded",
				groupId: "fixture-group",
				expiresAt: Date.now() + 300000,
			};
		},
		completeAd: async (_id, events) => {
			completions += 1;
			expect(events).toContain("userEarnedReward");
			if (completions === 1) throw new Error("response lost");
			return { feature: "generation_continue" };
		},
	};
	const controller = createAdController(api);
	try {
		await expect(
			controller.unlock("generation_continue", true, flow),
		).rejects.toThrow("response lost");
		await controller.unlock("generation_continue", true, retry);
		await telemetry.flush();
		const first = metrics
			.filter((e) => e.params.flow_id === "first")
			.map((e) => e.log_name);
		expect(first).toEqual([
			"lotto_ad_requested",
			"lotto_ad_session_started",
			"lotto_ad_shown",
			"lotto_ad_viewable",
			"lotto_ad_completed",
			"lotto_ad_completion_failed",
			"lotto_ad_failed",
		]);
		expect(
			metrics
				.filter((e) => e.params.flow_id === "retry")
				.map((e) => e.log_name),
		).toEqual([
			"lotto_ad_requested",
			"lotto_ad_completion_recovered",
			"lotto_ad_settled",
		]);
		expect(starts).toBe(1);
		expect(adShowCount).toBe(1);
		expect(completions).toBe(2);
	} finally {
		controller.dispose();
	}
});

test("no-fill and unsupported environments continue generation without a fabricated reward", async () => {
	for (const environment of ["toss", "sandbox"]) {
		adEnvironment = environment;
		adLoadFails = true;
		const events: string[][] = [];
		const metrics: Parameters<AdMetricSink>[0][] = [];
		const telemetry = createAdTelemetry((e) => {
			metrics.push(e);
		});
		const flow = createAdFlow(telemetry, { placement: "generation_continue" });
		const api: AdApi = {
			startAd: async () => ({
				alreadyGranted: false,
				id: "fixture-ad",
				format: "rewarded",
				groupId: "fixture-group",
				expiresAt: Date.now() + 300000,
			}),
			completeAd: async (_id, observed) => {
				events.push(observed);
				return { feature: "generation_continue", continuedWithoutAd: true };
			},
		};
		const controller = createAdController(api);
		try {
			expect(
				(await controller.unlock("generation_continue", true, flow))
					?.continuedWithoutAd,
			).toBe(true);
			expect(events).toEqual([["failedToShow"]]);
			expect(adShowCount).toBe(0);
			await telemetry.flush();
			expect(
				metrics.some(
					(e) =>
						e.log_name === "lotto_ad_shown" ||
						e.log_name === "lotto_ad_completed",
				),
			).toBe(false);
			expect(
				metrics.some(
					(e) =>
						e.log_name ===
						(environment === "sandbox"
							? "lotto_ad_unavailable"
							: "lotto_ad_failed"),
				),
			).toBe(true);
		} finally {
			controller.dispose();
		}
	}
});

test("unavailable feature continuation ads keep basic access without a fabricated reward", async () => {
	adLoadFails = true;
	const events: string[][] = [];
	const controller = createAdController({
		startAd: async () => ({
			alreadyGranted: false,
			id: "fixture-ad",
			format: "rewarded",
			groupId: "fixture-group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async (_id, observed) => {
			events.push(observed);
			return { feature: "custom", continuedWithoutAd: true };
		},
	});
	try {
		expect((await controller.unlock("custom"))?.continuedWithoutAd).toBe(true);
		expect(events).toEqual([["failedToShow"]]);
		expect(adShowCount).toBe(0);
	} finally {
		controller.dispose();
	}
});

test("attendance restoration never bypasses unavailable, unsupported, or unfinished ads", async () => {
	for (const scenario of ["no_fill", "sandbox", "unfinished"] as const) {
		adEnvironment = scenario === "sandbox" ? "sandbox" : "toss";
		adLoadFails = scenario === "no_fill";
		adEvents.splice(0, adEvents.length, "show", "impression", "dismissed");
		const completions: string[][] = [];
		const controller = createAdController({
			startAd: async () => ({
				alreadyGranted: false,
				id: "restore",
				format: "rewarded",
				groupId: "restore-group",
				expiresAt: Date.now() + 300000,
			}),
			completeAd: async (_id, events) => {
				completions.push(events);
				return { feature: "attendance_restore" };
			},
		});
		try {
			await expect(controller.unlock("attendance_restore")).rejects.toThrow();
			expect(completions).toEqual(
				scenario === "sandbox" ? [] : [["cancelled"]],
			);
		} finally {
			controller.dispose();
		}
	}
});
test("a legacy interstitial restore session is cancelled before showing an ad", async () => {
	const completions: string[][] = [];
	const controller = createAdController({
		startAd: async () => ({
			alreadyGranted: false,
			id: "legacy-restore",
			format: "interstitial",
			groupId: "legacy-group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async (_id, events) => {
			completions.push(events);
			return { feature: "attendance_restore" };
		},
	});
	try {
		await expect(controller.unlock("attendance_restore")).rejects.toThrow(
			"보상형 광고",
		);
		expect(completions).toEqual([["cancelled"]]);
		expect(adShowCount).toBe(0);
	} finally {
		controller.dispose();
	}
});
test("an already-restored day is distinct from a new restore and shows no second ad", async () => {
	const controller = createAdController({
		startAd: async () => ({ alreadyGranted: true }),
		completeAd: async () => {
			throw new Error("already restored must not grant again");
		},
	});
	try {
		expect(await controller.unlock("attendance_restore")).toEqual({
			feature: "attendance_restore",
			resolution: "already_granted",
			continuedWithoutAd: false,
		});
		expect(adShowCount).toBe(0);
	} finally {
		controller.dispose();
	}
});
test("a lost restore completion is retried without claiming that a new ad was watched", async () => {
	let calls = 0;
	const controller = createAdController({
		startAd: async () => ({
			alreadyGranted: false,
			id: "restore",
			format: "rewarded",
			groupId: "restore-group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async () => {
			if (++calls === 1) throw new Error("offline");
			return { feature: "attendance_restore" };
		},
	});
	try {
		await expect(controller.unlock("attendance_restore")).rejects.toThrow(
			"offline",
		);
		const result = await controller.unlock("attendance_restore");
		expect(result.resolution).toBe("completion_retry");
		expect(adShowCount).toBe(1);
	} finally {
		controller.dispose();
	}
});

test("a late heartbeat 401 cannot recreate a withdrawn identity", async () => {
	bootstrapCount = 0;
	globalThis.fetch = (async () => {
		bootstrapCount += 1;
		return json({
			user: { id: "fixture-user", displayName: "노랑공" },
			authTokens: {
				authToken: "fixture",
				refreshToken: "refresh",
				csrfToken: "csrf",
			},
		});
	}) as typeof fetch;
	let release!: (value: Response) => void;
	let started!: () => void;
	const entered = new Promise<void>((resolve) => {
		started = resolve;
	});
	fetchPath = async (path) => {
		if (path.endsWith("heartbeat")) {
			started();
			return new Promise<Response>((resolve) => {
				release = resolve;
			});
		}
		return json({ deleted: true });
	};
	const api = createApi();
	await api.ensure();
	const heartbeat = api.heartbeat().then(
		() => null,
		(error) => error,
	);
	await entered;
	await api.withdraw();
	expect(clearedAdReceipts).toHaveLength(1);
	expect(clearedAdReceipts[0]).toContain(".adCompletion.v1.");
	release(json({ error: { code: "AUTH_REQUIRED" } }, 401));
	expect(await heartbeat).toBeInstanceOf(Error);
	expect(bootstrapCount).toBe(1);
	await expect(api.ensure()).rejects.toThrow("연결 요청을 중단");
	api.reconnect();
	await api.ensure();
	expect(bootstrapCount).toBe(2);
	api.dispose();
});

test("lost cancellation is retried before opening another restoration ad", async () => {
	for (const code of ["AD_INCOMPLETE", "AD_EXPIRED", "AD_NOT_FOUND"]) {
		let starts = 0;
		let cancellations = 0;
		const observed: string[] = [];
		adEvents.splice(0, adEvents.length, "show", "impression", "dismissed");
		const controller = createAdController({
			startAd: async () => {
				observed.push(`start-${++starts}`);
				return {
					alreadyGranted: false,
					id: `restore-${starts}`,
					format: "rewarded",
					groupId: "restore",
					expiresAt: Date.now() + 300000,
				};
			},
			completeAd: async (id, events) => {
				if (events.includes("cancelled")) {
					observed.push(`cancel-${id}`);
					if (++cancellations < 3) throw new Error("offline cancellation");
					throw new kit.TrailBaseHttpError("closed", {
						status: 409,
						statusText: "Conflict",
						payload: { error: { code } },
					});
				}
				return { feature: "attendance_restore" };
			},
		});
		try {
			await expect(controller.unlock("attendance_restore")).rejects.toThrow(
				"광고를 끝까지",
			);
			await expect(controller.unlock("attendance_restore")).rejects.toThrow(
				"offline cancellation",
			);
			expect(starts).toBe(1);
			adEvents.splice(
				0,
				adEvents.length,
				"show",
				"impression",
				"userEarnedReward",
				"dismissed",
			);
			expect((await controller.unlock("attendance_restore")).resolution).toBe(
				"ad_completed",
			);
			expect(observed).toEqual([
				"start-1",
				"cancel-restore-1",
				"cancel-restore-1",
				"cancel-restore-1",
				"start-2",
			]);
		} finally {
			controller.dispose();
		}
	}
});

test("result notifications require native consent, deduplicate rounds, and never persist cancellation as rejection", async () => {
	const calls: { path: string; body: unknown }[] = [];
	const api = {
		request: async (path: string, body: unknown) => {
			calls.push({ path, body });
			return { watching: true, resultAvailable: false };
		},
	} as unknown as ReturnType<typeof createApi>;
	notificationResult = "newAgreement";
	expect(
		await setResultNotification(api, "result-template", true, [1243, 1243]),
	).toBe(true);
	expect(calls.map((c) => c.path)).toEqual([
		"/api/app/v1/notifications/agreement",
		"/api/app/v1/notifications/watch-result",
	]);
	calls.length = 0;
	notificationResult = "agreementRejected";
	expect(
		await setResultNotification(api, "result-template", true, [1243]),
	).toBe(false);
	expect(calls).toEqual([
		{
			path: "/api/app/v1/notifications/agreement",
			body: { templateCode: "result-template", result: "agreementRejected" },
		},
	]);
	calls.length = 0;
	notificationResult = "cancelled";
	await expect(
		setResultNotification(api, "result-template", true, [1243]),
	).rejects.toThrow();
	expect(calls).toHaveLength(0);
	expect(
		await setResultNotification(api, "result-template", false, [1243]),
	).toBe(false);
	expect(calls).toHaveLength(1);
});

test("checking pending generation is read-only and never delays a recoverable completion", async () => {
	globalThis.fetch = (async () =>
		json({
			user: { id: "fixture-user", displayName: "fixture" },
			authTokens: {
				authToken: "fixture",
				refreshToken: "refresh",
				csrfToken: "csrf",
			},
		})) as typeof fetch;
	const paths: string[] = [];
	fetchPath = async (path, options) => {
		paths.push(`${options?.method} ${path}`);
		return json({ pendingGenerationAdMs: 120000 });
	};
	const api = createApi();
	try {
		expect(await api.pendingGenerationDelay()).toBe(120000);
		storedAdReceipt = JSON.stringify({
			id: "pending",
			placement: "generation_continue",
			savedAt: Date.now(),
			events: ["show", "dismissed"],
			opportunityKey: "ticket-key",
		});
		expect(await api.pendingGenerationDelay()).toBe(0);
		expect(paths).toEqual([
			"GET /api/app/v1/ads/config",
			"GET /api/app/v1/ads/config",
		]);
	} finally {
		api.dispose();
	}
});

test("native agreement, explicit opt-out and round watch outcomes are distinct", async () => {
	const events: string[] = [];
	const observe = {
		agreement: (value: string) => events.push(value),
		watch: (value: string, round: number) => events.push(`${value}-${round}`),
	};
	const api = {
		request: async (path: string, body: { round?: number }) => {
			if (path.endsWith("/agreement")) return {};
			if (body.round === 8) throw new Error("watch unavailable");
			return { watching: body.round === 7, resultAvailable: body.round === 6 };
		},
	} as unknown as ReturnType<typeof createApi>;
	notificationResult = "alreadyAgreed";
	await setResultNotification(api, "results", true, [7, 7, 6], observe);
	await setResultNotification(api, "results", false, [7], observe);
	notificationResult = "agreementRejected";
	await setResultNotification(api, "results", true, [7], observe);
	notificationResult = "newAgreement";
	await expect(
		setResultNotification(api, "results", true, [8], observe),
	).rejects.toThrow("watch unavailable");
	expect(events).toEqual([
		"alreadyAgreed",
		"registered-7",
		"already_ready-6",
		"disabled",
		"agreementRejected",
		"newAgreement",
		"error-8",
	]);
});

test("attendance after check-in never reuses a pending pre-mutation snapshot", async () => {
	globalThis.fetch = (async () =>
		json({
			user: { id: "fixture-user", displayName: "fixture" },
			authTokens: {
				authToken: "fixture",
				refreshToken: "refresh",
				csrfToken: "csrf",
			},
		})) as typeof fetch;
	let reads = 0;
	let entered!: () => void;
	let release!: (response: Response) => void;
	const started = new Promise<void>((resolve) => {
		entered = resolve;
	});
	fetchPath = async (path) => {
		if (path.endsWith("/attendance/status")) {
			reads++;
			if (reads === 1) {
				entered();
				return new Promise<Response>((resolve) => {
					release = resolve;
				});
			}
			return json({
				checkedIn: true,
				promotions: [{ kind: "daily", eligible: true }],
			});
		}
		return json({ streak: 1, replayed: false });
	};
	const api = createApi();
	try {
		const before = api.attendance();
		await started;
		await api.checkIn();
		const after = api.attendance();
		for (let i = 0; i < 50 && reads < 2; i++) await Bun.sleep(1);
		release(
			json({
				checkedIn: false,
				promotions: [{ kind: "daily", eligible: false }],
			}),
		);
		expect((await after).checkedIn).toBe(true);
		expect((await before).checkedIn).toBe(false);
		expect(reads).toBe(2);
	} finally {
		api.dispose();
	}
});

test("attendance retries a lost request once after checking the same server day", async () => {
	globalThis.fetch = (async () =>
		json({
			user: { id: "fixture-user", displayName: "fixture" },
			authTokens: { authToken: "fixture", refreshToken: "refresh" },
		})) as typeof fetch;
	const paths: string[] = [];
	fetchPath = async (path) => {
		paths.push(path);
		if (paths.length === 1) throw new TypeError("Failed to fetch");
		if (path.endsWith("/attendance/status"))
			return json({
				day: 100,
				checkedIn: false,
				canCheckIn: true,
				checkInDayGuard: true,
			});
		return json({ streak: 1, replayed: false });
	};
	const api = createApi();
	try {
		expect(await api.checkIn(100)).toEqual({
			streak: 1,
			replayed: false,
			recovery: "retried",
		});
		expect(paths).toEqual([
			"/api/app/v1/attendance/check-in",
			"/api/app/v1/attendance/status",
			"/api/app/v1/attendance/check-in?expectedDay=100",
		]);
	} finally {
		api.dispose();
	}
});

function mockAttendanceRequests(handle: (path: string) => Promise<Response>) {
	globalThis.fetch = (async () =>
		json({
			user: { id: "fixture-user", displayName: "fixture" },
			authTokens: { authToken: "fixture", refreshToken: "refresh" },
		})) as typeof fetch;
	const paths: string[] = [];
	fetchPath = (path) => {
		paths.push(path);
		return handle(path);
	};
	return { api: createApi(), paths };
}

test("a check-in timeout reconciles a committed result without resending", async () => {
	const { api } = mockAttendanceRequests(async () => json({}));
	let sends = 0;
	fetchPath = async (path, options) => {
		if (path.endsWith("/status"))
			return json({ day: 100, checkedIn: true, streak: 1 });
		sends++;
		return new Promise<Response>((_resolve, reject) => {
			options?.signal?.addEventListener(
				"abort",
				() => reject(new DOMException("Aborted", "AbortError")),
				{ once: true },
			);
		});
	};
	const realSetTimeout = globalThis.setTimeout;
	const timers = spyOn(globalThis, "setTimeout").mockImplementation(((
		handler,
		delay,
		...args
	) =>
		realSetTimeout(
			handler,
			delay === 12_000 ? 1 : delay,
			...args,
		)) as typeof setTimeout);
	try {
		expect(await api.checkIn(100)).toMatchObject({
			recovery: "reconciled",
			streak: 1,
		});
		expect(sends).toBe(1);
	} finally {
		timers.mockRestore();
		api.dispose();
	}
});

test("an account change while checking recovery cannot send another attendance request", async () => {
	const { api, paths } = mockAttendanceRequests(async (path) => {
		if (path.endsWith("/check-in")) throw new TypeError("Failed to fetch");
		return json({ error: { code: "AUTH_REQUIRED" } }, 401);
	});
	try {
		await api.ensure();
		globalThis.fetch = (async () =>
			json({
				user: { id: "another-user", displayName: "another" },
				authTokens: { authToken: "another-token", refreshToken: "refresh" },
			})) as typeof fetch;
		await expect(api.checkIn(100)).rejects.toThrow("토스 계정이 바뀌었어요");
		expect(paths).toHaveLength(2);
		await expect(api.ensure()).rejects.toThrow("연결 요청을 중단");
	} finally {
		api.dispose();
	}
});

test("an unknown attendance day cannot enable recovery and a failed status read cannot authorize retry", async () => {
	for (const day of [undefined, 100]) {
		const { api, paths } = mockAttendanceRequests(async () => {
			throw new TypeError("Failed to fetch");
		});
		try {
			await expect(api.checkIn(day)).rejects.toThrow();
			expect(paths).toHaveLength(day === undefined ? 1 : 2);
		} finally {
			api.dispose();
		}
	}
});

test("a committed attendance with a lost response is reconciled without a second check-in", async () => {
	const { api, paths } = mockAttendanceRequests(async (path) => {
		if (path.endsWith("/check-in")) throw new TypeError("Failed to fetch");
		return json({
			day: 100,
			checkedIn: true,
			streak: 7,
			adSkips: { balance: 3 },
		});
	});
	try {
		expect(await api.checkIn(100)).toMatchObject({
			replayed: true,
			recovery: "reconciled",
			streak: 7,
			adSkips: { balance: 3 },
		});
		expect(paths).toEqual([
			"/api/app/v1/attendance/check-in",
			"/api/app/v1/attendance/status",
		]);
	} finally {
		api.dispose();
	}
});

test("attendance never retries on another day, an older server, or ineligible progress", async () => {
	for (const state of [
		{ day: 101, checkedIn: false, canCheckIn: true, checkInDayGuard: true },
		{ day: 101, checkedIn: true, canCheckIn: true, checkInDayGuard: true },
		{ day: 100, checkedIn: false, canCheckIn: true },
		{ day: 100, checkedIn: false, canCheckIn: false, checkInDayGuard: true },
	]) {
		const { api, paths } = mockAttendanceRequests(async (path) => {
			if (path.endsWith("/check-in")) throw new TypeError("Failed to fetch");
			return json(state);
		});
		try {
			await expect(api.checkIn(100)).rejects.toThrow();
			expect(paths).toHaveLength(2);
		} finally {
			api.dispose();
		}
	}
});

test("attendance preserves policy rejection and bounds repeated transport failures", async () => {
	for (const status of [403, 409, 429, 503]) {
		const { api, paths } = mockAttendanceRequests(async (path) => {
			if (path.endsWith("/status"))
				return json({
					day: 100,
					checkedIn: false,
					canCheckIn: true,
					checkInDayGuard: true,
				});
			return json({ error: { code: "FIXTURE_REJECTION" } }, status);
		});
		try {
			await expect(api.checkIn(100)).rejects.toMatchObject({ status });
			expect(paths).toHaveLength(status === 503 ? 3 : 1);
		} finally {
			api.dispose();
		}
	}
});

test("a disposed session cannot replay a pending attendance recovery", async () => {
	let entered!: () => void;
	let release!: (response: Response) => void;
	const reading = new Promise<void>((resolve) => {
		entered = resolve;
	});
	const { api, paths } = mockAttendanceRequests(async (path) => {
		if (path.endsWith("/check-in")) throw new TypeError("Failed to fetch");
		entered();
		return new Promise<Response>((resolve) => {
			release = resolve;
		});
	});
	const pending = api.checkIn(100).catch((error: unknown) => error);
	await reading;
	api.dispose();
	release(
		json({
			day: 100,
			checkedIn: false,
			canCheckIn: true,
			checkInDayGuard: true,
		}),
	);
	expect(await pending).toMatchObject({
		message: "연결 요청을 중단했어요. 다시 연결해 주세요.",
	});
	expect(paths).toHaveLength(2);
});

test("attendance recovery must read after failure instead of joining a stale snapshot", async () => {
	let reads = 0;
	let entered!: () => void;
	let release!: (response: Response) => void;
	const reading = new Promise<void>((resolve) => {
		entered = resolve;
	});
	const { api, paths } = mockAttendanceRequests(async (path) => {
		if (path.endsWith("/check-in")) throw new TypeError("Failed to fetch");
		if (++reads === 1) {
			entered();
			return new Promise<Response>((resolve) => {
				release = resolve;
			});
		}
		return json({ day: 100, checkedIn: true, streak: 2 });
	});
	try {
		const stale = api.attendance();
		await reading;
		expect(await api.checkIn(100)).toMatchObject({
			recovery: "reconciled",
			streak: 2,
		});
		release(json({ day: 100, checkedIn: false }));
		expect((await stale).checkedIn).toBe(false);
		expect(reads).toBe(2);
		expect(paths.filter((path) => path.includes("check-in"))).toHaveLength(1);
	} finally {
		api.dispose();
	}
});

test("restart recovers a stored completion for the same prompt without opening another ad", async () => {
	const data = new Map<string, string>();
	let calls = 0;
	const api: AdApi = {
		startAd: async () => ({
			alreadyGranted: false,
			id: "saved-session",
			format: "rewarded",
			groupId: "group",
			expiresAt: Date.now() + 300000,
		}),
		completeAd: async () => {
			if (++calls === 1) throw new Error("offline");
			return { feature: "generation_continue" };
		},
	};
	const first = createAdController(api, data);
	await expect(
		first.unlock(
			"generation_continue",
			true,
			undefined,
			() => true,
			"prompt-1",
		),
	).rejects.toThrow("offline");
	first.dispose();
	const restarted = createAdController(api, data);
	try {
		expect(
			(
				await restarted.unlock(
					"generation_continue",
					true,
					undefined,
					() => true,
					"prompt-1",
				)
			).resolution,
		).toBe("completion_retry");
		expect(adShowCount).toBe(1);
		expect(calls).toBe(2);
		expect(JSON.parse(data.get("fixture-account") ?? "{}")).toBeNull();
	} finally {
		restarted.dispose();
	}
});
