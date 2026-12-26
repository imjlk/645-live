import type {
	Draw,
	Feed,
	GenerationOptions,
	RoundContext,
} from "@645/lotto-core";
import { parseNumbers } from "@645/lotto-core";
import {
	type AdSkipRedemptionRequest,
	createAdSkipRedemptionController,
	normalizeAdSkipRedemptionReceipt,
} from "@trailbase-apps-in-toss-kit/ait-web/ad-skip";
import { createPersistentJsonAtom } from "@trailbase-apps-in-toss-kit/ait-web/storage";
import {
	createAppsInTossSessionManager,
	createTrailBaseTokenRefresher,
	normalizeTrailBaseAuthTokens,
	type TrailBaseAuthTokens,
	TrailBaseHttpError,
	toTrailBaseSdkTokens,
} from "@trailbase-apps-in-toss-kit/trailbase-client";
import { initClient } from "trailbase";
import { normalizeAdCompletion } from "./ad-completion";
import {
	type AttendanceProgress,
	attendanceReady,
} from "./attendance-progress";
import { connectionStep, connectionSync } from "./connection-error";
import { createFeatureAdCounter } from "./feature-ad-counter";
import {
	createGenerationAdCounter,
	type GenerationAdPolicy,
} from "./generation-ad-counter";
import {
	GENERATION_AD_EXPERIMENT,
	generationExperimentPolicy,
} from "./generation-ad-experiment";
import type { GenerationResponse } from "./generation-request";
import { RequestTimeoutError, recoverableCheckInError } from "./request-error";
import { resolveLottoRuntime } from "./runtime-config";
import { createSavedStore } from "./saved-store";
import { normalizeUxProgress, type UxProgress } from "./ux-experiment";
import { createPreferencesStore } from "./ux-state";
import { createSessionStorage } from "./web/session";

const runtime = resolveLottoRuntime(
	import.meta.env.LOTTO_APP_ENV,
	import.meta.env.LOTTO_API_BASE_URL,
);
export const API_BASE = runtime.apiBase;
export const LOCAL_PREVIEW = runtime.local;
export type User = { id: string; displayName: string };
export type AdPlacement =
	| "custom"
	| "report"
	| "attendance_restore"
	| "generation_continue";
export type LocalAttendanceAction =
	| {
			action: "prepare";
			scenario: "fresh" | "day_seven" | "missed_yesterday" | "new_cycle";
	  }
	| { action: "restore" };
export type AdConfig = {
	pendingGenerationAdMs?: number;
	followUpMetrics?: boolean;
	adFreeSku?: string | null;
	purchaseLinkMetrics?: boolean;
	placements: {
		placement: AdPlacement;
		enabled: boolean;
		rewardedGroupId: string | null;
		interstitialGroupId: string | null;
		passDurationMs: number;
		rewardedWeight: number;
	}[];
	passes: Partial<Record<"custom" | "report", number>>;
	testMode: boolean;
	bannerGroupId: string | null;
	bannerGroups?: { card: string | null; inline: string | null };
	feedInlineGroupIds?: string[];
	generationAdRequired?: boolean;
	generationAdPolicy?: GenerationAdPolicy;
	serverTime: number;
};
export type Promotion = {
	kind: "daily" | "weekly" | "legacy";
	periodDay: number | null;
	campaignId: string | null;
	claimId: string | null;
	/** The campaign's own amount; null when no campaign is running. */
	amount: number | null;
	eligible: boolean;
	available: boolean;
	status: string | null;
	/** Exclusive end of the first claim for a stored eligibility. */
	claimDeadlineAt?: number | null;
	/** Why the campaign cannot pay now. Omitted by older servers. */
	unavailableReason?: "budget_exhausted" | "ended" | "paused" | null;
};
/** Placements where a ticket can replace one full-screen ad. */
export type AdSkipPlacement = "generation_continue" | "custom" | "report";
export type AdSkipStatus = {
	balance: number;
	active: boolean;
	startsAt: number | null;
	dailyTickets: number;
	streakBonusTickets: number;
	todayGranted: number;
	lastStreakBonusEndDay: number | null;
	placements: AdSkipPlacement[];
};
export type PointWindow =
	| {
			status: "LEGACY_GRACE" | "WELCOME" | "ENDED";
			cohort: "LEGACY" | "WELCOME";
			endsAt: number;
	  }
	/** A check-in program before the subject's first own check-in. */
	| { status: "NOT_STARTED"; cohort: "WELCOME"; endsAt: null };
export type RewardPolicy = {
	version: string;
	noticeStartsAt: number | null;
	noticeActive: boolean;
	legacyPointsEndsAt: number;
	welcomePointDays: number;
	/** Absent on older servers, which always start windows at first use. */
	windowStart?: "first_seen" | "first_check_in";
	welcomeStreakLimit?: number;
	pointWindow: PointWindow;
	/** Display-only current offers, independent of a user's earned/claimed amounts. */
	program?: {
		startsAt: number;
		started: boolean;
		rewards: Array<{
			kind: "daily" | "weekly";
			amount: number | null;
			available: boolean;
			unavailableReason: Promotion["unavailableReason"];
		}>;
	};
};
export type Attendance = Partial<AttendanceProgress> & {
	day: number;
	/** Only servers enforcing expectedDay may receive an automatic check-in retry. */
	checkInDayGuard?: boolean;
	checkedIn: boolean;
	generatedToday: boolean;
	streak: number;
	cycleLength: number;
	canRestore: boolean;
	restoreAfterGeneration: boolean;
	restoreLimit: number;
	engagementStudy?: { firstGenerationCopy: "control" | "six_numbers" | null };
	watchedResultRounds?: number[];
	notificationTemplateCode: string | null;
	notificationsEnabled: boolean;
	serverTime: number;
	promotions: Promotion[];
	promotionHistory: Promotion[];
	promotionTestEnabled?: boolean;
	/** Omitted by older servers. */
	adSkips?: AdSkipStatus;
	/** Null until every operational instant of the point policy is configured. */
	rewardPolicy?: RewardPolicy | null;
};
export type AdSession =
	| { alreadyGranted: true }
	| {
			alreadyGranted: false;
			id: string;
			format: "rewarded" | "interstitial";
			groupId: string;
			expiresAt: number;
	  };

async function readResponse<T>(response: Response): Promise<T> {
	const parsed = (await response.json().catch(() => null)) as {
		error?: { message?: string };
	} | null;
	if (!response.ok)
		throw new TrailBaseHttpError(
			parsed?.error?.message || "연결을 확인하고 다시 시도해 주세요.",
			{
				status: response.status,
				statusText: response.statusText,
				payload: parsed,
			},
		);
	if (parsed === null || typeof parsed !== "object")
		throw new Error(
			"서버 응답을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.",
		);
	return parsed as T;
}
async function withTimeout<T>(
	operation: (signal: AbortSignal) => Promise<T>,
	parent?: AbortSignal,
): Promise<T> {
	const controller = new AbortController();
	const cancel = () => controller.abort();
	if (parent?.aborted) cancel();
	parent?.addEventListener("abort", cancel);
	const timer = setTimeout(cancel, 12_000);
	try {
		return await operation(controller.signal);
	} catch (error) {
		if (controller.signal.aborted && !parent?.aborted)
			throw new RequestTimeoutError();
		throw error;
	} finally {
		clearTimeout(timer);
		parent?.removeEventListener("abort", cancel);
	}
}
export function apiErrorCode(error: unknown): string | null {
	return error instanceof TrailBaseHttpError
		? ((error.payload as { error?: { code?: string } })?.error?.code ?? null)
		: null;
}
export function retryableApiError(error: unknown) {
	return (
		error instanceof TypeError ||
		(error instanceof TrailBaseHttpError && error.status >= 500) ||
		(error instanceof Error &&
			error.message === "연결이 오래 걸리고 있어요. 다시 시도해 주세요.")
	);
}
export async function publicGet<T>(
	path: string,
	signal?: AbortSignal,
): Promise<T> {
	return withTimeout(
		async (signal) =>
			readResponse<T>(
				await fetch(`${API_BASE}${path}`, {
					signal,
					headers: { Accept: "application/json" },
				}),
			),
		signal,
	);
}
export function newRequestId() {
	return `g-${Date.now().toString(36)}-${Array.from({ length: 4 }, () =>
		Math.floor(Math.random() * 0x100000000)
			.toString(16)
			.padStart(8, "0"),
	).join("")}`;
}

export function createApi() {
	// Bind progress to the principal whose config was loaded, not transient tokens.
	let generationPrincipal = "";
	const storage = createSessionStorage(runtime.storageKey, LOCAL_PREVIEW);
	let client: ReturnType<typeof initClient> | null = null;
	let currentUser: User | null = null;
	let pending: Promise<User> | null = null;
	let epoch = 0;
	let paused = false;
	const interrupted = () =>
		new Error("연결 요청을 중단했어요. 다시 연결해 주세요.");
	function initialize(tokens: unknown) {
		return connectionSync("C40", () => {
			const normalized = toTrailBaseSdkTokens(tokens);
			return initClient(
				API_BASE,
				normalized
					? {
							tokens: {
								auth_token: normalized.auth_token,
								refresh_token: normalized.refresh_token ?? null,
								csrf_token: normalized.csrf_token ?? null,
							},
						}
					: {},
			);
		});
	}
	async function requestWith<T>(
		instance: ReturnType<typeof initClient>,
		path: string,
		body?: unknown,
		parent?: AbortSignal,
	): Promise<T> {
		return withTimeout(async (signal) => {
			const response = await connectionStep("C41", () =>
				instance.fetch(path, {
					signal,
					// Finish a small analytics POST if checkout return closes the WebView.
					// Business operations keep the normal request lifecycle.
					keepalive: path === "/api/app/v1/metrics",
					method: body === undefined ? "GET" : "POST",
					headers: {
						"Content-Type": "application/json",
						Accept: "application/json",
					},
					body: body === undefined ? undefined : JSON.stringify(body),
					throwOnError: false,
				}),
			);
			return readResponse<T>(response);
		}, parent);
	}
	const refreshTokens = createTrailBaseTokenRefresher({ baseUrl: API_BASE });
	const manager = createAppsInTossSessionManager<User>({
		...storage,
		appLogin: async () => {
			throw new Error("별도의 로그인이 필요하지 않아요.");
		},
		completeTossLogin: async () => {
			throw new Error("계정 연동을 사용하지 않아요.");
		},
		refreshAuthTokens: (tokens, { signal }) =>
			withTimeout(
				(current) => refreshTokens(tokens, { signal: current }),
				signal,
			),
		bootstrap: async (anonymousHash, operation) => {
			const response = await withTimeout(async (signal) => {
				const body = LOCAL_PREVIEW
					? { anonymousHash }
					: await storage.adapter.createAnonymousKeyAuthCode();
				signal.throwIfAborted();
				const path = LOCAL_PREVIEW ? "bootstrap" : "bootstrap-code";
				return readResponse<{
					user: User;
					authTokens: TrailBaseAuthTokens;
				}>(
					await fetch(`${API_BASE}/api/app/v1/session/${path}`, {
						signal,
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify("code" in body ? { code: body.code } : body),
					}),
				);
			}, operation?.signal);
			if (
				!LOCAL_PREVIEW &&
				(await storage.adapter.anonymousHash()) !== anonymousHash
			)
				throw interrupted();
			return { user: response.user, tokens: response.authTokens };
		},
		loadSession: async (input, operation) => {
			const instance = initialize(input.authTokens);
			const response = await requestWith<{ user: User }>(
				instance,
				"/api/app/v1/session/me",
				undefined,
				operation?.signal,
			);
			return {
				...response,
				tokens:
					connectionSync("C42", () => instance.tokens()) ?? input.authTokens,
			};
		},
		isInvalidSessionError: (error) =>
			error instanceof TrailBaseHttpError && error.status === 401,
	});
	async function acquire(renew = false): Promise<User> {
		if (paused) throw interrupted();
		if (currentUser && !renew) return currentUser;
		if (pending) return pending;
		const attempt = epoch;
		const acquiring = connectionStep("C30", async () => {
			// Assign pending before invoking SDK code that can throw synchronously.
			await Promise.resolve();
			try {
				const session = await (renew
					? manager.renewAppSession()
					: manager.getOrCreateAppSession());
				if (attempt !== epoch || paused) throw interrupted();
				const tokens =
					normalizeTrailBaseAuthTokens(session) ?? session.authTokens;
				if (!tokens) throw new Error("연결 정보를 확인하지 못했어요.");
				client = initialize(tokens);
				currentUser = session.user;
				return session.user;
			} finally {
				if (pending === acquiring) pending = null;
			}
		});
		pending = acquiring;
		return acquiring;
	}
	const ensure = () => acquire();
	async function request<T>(path: string, body?: unknown): Promise<T> {
		const attempt = epoch;
		const principal = await ensure();
		if (attempt !== epoch || paused) throw interrupted();
		try {
			if (!client) throw new Error("세션을 다시 연결해 주세요.");
			const result = await requestWith<T>(client, path, body);
			if (attempt !== epoch || paused) throw interrupted();
			return result;
		} catch (error) {
			if (attempt !== epoch || paused) throw interrupted();
			if (error instanceof TrailBaseHttpError && error.status === 401) {
				currentUser = null;
				// Preserve credentials on outages. The kit refreshes once and only
				// bootstraps again after authoritative credential rejection.
				const restored = await acquire(true);
				if (attempt !== epoch || paused) throw interrupted();
				if (restored.id !== principal.id) {
					// A request from the previous account must never be replayed as
					// another principal. Reopen to bind all user stores together.
					epoch += 1;
					paused = true;
					currentUser = null;
					client = null;
					manager.cancelPendingOperations();
					throw new Error("토스 계정이 바뀌었어요. 앱을 다시 열어 주세요.");
				}
				if (!client) throw new Error("세션을 다시 연결해 주세요.");
				const result = await requestWith<T>(client, path, body);
				if (attempt !== epoch || paused) throw interrupted();
				return result;
			}
			throw error;
		}
	}
	let attendanceRead: Promise<Attendance> | null = null;
	function readAttendance(fresh = false) {
		const pending =
			(fresh ? null : attendanceRead) ??
			request<Attendance>("/api/app/v1/attendance/status", {
				experiment: GENERATION_AD_EXPERIMENT,
			});
		attendanceRead = pending;
		return pending.finally(() => {
			if (attendanceRead === pending) attendanceRead = null;
		});
	}
	async function pendingDelay(config: AdConfig, principalId: string) {
		if (!config.pendingGenerationAdMs) return config.pendingGenerationAdMs;
		// Do not hold a completed ad behind its own still-pending server session.
		// The ad controller will settle the private receipt before starting a new ad.
		try {
			const raw = await storage.storage.getItem(
				`${runtime.storageKey}.adCompletion.v1.${principalId}`,
			);
			if (
				normalizeAdCompletion(JSON.parse(raw ?? "null"))?.placement ===
				"generation_continue"
			)
				return 0;
		} catch {
			// Storage is optional. Never grant access based on a read failure.
		}
		return config.pendingGenerationAdMs;
	}
	return {
		purchase: storage.adapter.purchase,
		async pendingGenerationDelay() {
			const principal = await ensure();
			return pendingDelay(
				await request<AdConfig>("/api/app/v1/ads/config"),
				principal.id,
			);
		},
		adCompletionScope: async () => {
			const principal = await ensure();
			return {
				key: `${runtime.storageKey}.adCompletion.v1.${principal.id}`,
				storage: storage.storage,
			};
		},
		ensure,
		request,
		preferences: createPreferencesStore(
			storage.storage,
			`${runtime.storageKey}.preferences.v1`,
		),
		uxProgress: (userId: string) =>
			createPersistentJsonAtom<UxProgress | null>({
				storage: storage.storage,
				key: `${runtime.storageKey}.ux.v1.${userId}`,
				fallback: null,
				normalize: normalizeUxProgress,
			}),
		notificationPrompt: (user: User) =>
			createPersistentJsonAtom<boolean>({
				storage: storage.storage,
				key: `${runtime.storageKey}.notificationPrompt.v1.${user.id}`,
				fallback: false,
				normalize: (value) => (typeof value === "boolean" ? value : null),
			}),
		featureAds: createFeatureAdCounter(
			storage.storage,
			`${runtime.storageKey}.featureAds.v1`,
		),
		generationAds: createGenerationAdCounter(
			storage.storage,
			`${runtime.storageKey}.generationAds.v1`,
			Math.random,
			() => generationPrincipal,
		),
		// Pending redemptions belong to one principal and survive restarts.
		adSkips: (user: User) =>
			createAdSkipRedemptionController({
				redeem: async (body: AdSkipRedemptionRequest) =>
					normalizeAdSkipRedemptionReceipt(
						await request("/api/app/v1/ad-skips/redeem", body),
						body,
					),
				storage: storage.storage,
				storageKey: `${runtime.storageKey}.adSkips.v1.${user.id}`,
			}),
		saved: (user: User) =>
			createSavedStore(
				storage.storage,
				`${runtime.storageKey}.saved.v1.${user.id}`,
			),
		context: (signal?: AbortSignal) =>
			publicGet<RoundContext>("/api/app/v1/lotto/round-context", signal),
		feed: (round: number, signal?: AbortSignal, cursor?: string) =>
			publicGet<Feed>(
				`/api/app/v1/lotto/feed?round=${round}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
				signal,
			),
		generate: (
			requestId: string,
			round: number,
			options: GenerationOptions,
			clientManagedCounter = false,
		) =>
			request<GenerationResponse>("/api/app/v1/lotto/generations", {
				requestId,
				round,
				options,
				...(clientManagedCounter ? { clientManagedCounter: true } : {}),
			}),
		removePublic: (id: number) =>
			request<{ deleted: boolean }>("/api/app/v1/lotto/generations/delete", {
				id,
			}),
		ads: async () => {
			const principal = await ensure();
			const [config, attendance] = await Promise.all([
				request<AdConfig>("/api/app/v1/ads/config"),
				readAttendance(),
			]);
			if (
				attendance.attendanceExperiment !== GENERATION_AD_EXPERIMENT ||
				!Number.isInteger(attendance.requiredGenerations) ||
				!Number.isInteger(attendance.generatedCount)
			) {
				throw new Error(
					"출석 정보를 준비 중이에요. 잠시 후 다시 시도해 주세요.",
				);
			}
			generationPrincipal = principal.id;
			return {
				...config,
				pendingGenerationAdMs: await pendingDelay(config, principal.id),
				generationAdPolicy: generationExperimentPolicy(
					config.generationAdPolicy,
					principal.id,
				),
			};
		},
		startAd: (
			placement: AdPlacement,
			clientManagedCounter = false,
			opportunityKey?: string | null,
		) =>
			request<AdSession>("/api/app/v1/ads/start", {
				placement,
				...(placement === "generation_continue" && clientManagedCounter
					? { experiment: GENERATION_AD_EXPERIMENT }
					: {}),
				...(clientManagedCounter ? { clientManagedCounter: true } : {}),
				...(opportunityKey ? { opportunityKey } : {}),
			}),
		completeAd: (id: string, events: string[]) =>
			request<{
				feature: string;
				expiresAt?: number;
				continuedWithoutAd?: boolean;
			}>("/api/app/v1/ads/complete", { id, events }),
		// Follow-up reads after check-in, promotion, or restore must not reuse a pre-mutation snapshot.
		attendance: () => readAttendance(true),
		async checkIn(expectedDay?: number): Promise<{
			streak: number;
			replayed: boolean;
			adSkips?: AdSkipStatus;
			recovery?: "reconciled" | "retried";
			attendance?: Attendance;
		}> {
			const attempt = epoch;
			const principal = await ensure();
			const assertCurrent = () => {
				if (attempt !== epoch || paused || currentUser?.id !== principal.id)
					throw interrupted();
			};
			assertCurrent();
			const path = "/api/app/v1/attendance/check-in";
			try {
				return await request(path, {});
			} catch (error) {
				if (!recoverableCheckInError(error) || !Number.isInteger(expectedDay))
					throw error;
				assertCurrent();
				// A lost response may already have committed attendance and tickets.
				// Never reuse a status read that started before the user's request.
				const state = await readAttendance(true);
				assertCurrent();
				if (state.day !== expectedDay) throw error;
				if (state.checkedIn)
					return {
						streak: state.streak,
						adSkips: state.adSkips,
						replayed: true,
						recovery: "reconciled",
						attendance: state,
					};
				if (state.checkInDayGuard !== true || !attendanceReady(state))
					throw error;
				// One bounded retry. The server checks the day atomically with the
				// normal eligibility and grant transaction, including midnight races.
				const result = await request<{
					streak: number;
					replayed: boolean;
					adSkips?: AdSkipStatus;
				}>(`${path}?expectedDay=${expectedDay}`, {});
				return { ...result, recovery: "retried" };
			}
		},
		heartbeat: (active = true) =>
			request(
				`/api/app/v1/presence/${active ? "heartbeat" : "disconnect"}`,
				{},
			),
		async draw(round: number): Promise<Draw | null> {
			try {
				const row = await publicGet<Record<string, unknown>>(
					`/api/records/v1/lotto_draw_results/${round}`,
				);
				const numbers = parseNumbers(
					Array.from({ length: 6 }, (_, i) => row[`draw_number_${i + 1}`]),
				);
				if (!numbers || typeof row.bonus_number !== "number")
					throw new Error("결과를 확인하지 못했어요.");
				return {
					round,
					numbers,
					bonus: row.bonus_number,
					drawDate: String(row.draw_date),
				};
			} catch (error) {
				if (error instanceof TrailBaseHttpError && error.status === 404)
					return null;
				throw error;
			}
		},
		async withdraw() {
			paused = false;
			const principal = await ensure();
			// Remove the private completion receipt before revoking this identity.
			// A failed device write remains retryable without deleting the server account.
			await storage.storage.setItem(
				`${runtime.storageKey}.adCompletion.v1.${principal.id}`,
				"null",
			);
			if (!client) throw new Error("세션을 다시 연결해 주세요.");
			epoch += 1;
			paused = true;
			manager.cancelPendingOperations();
			// Old heartbeat/ad responses cannot re-bootstrap the account after deletion.
			await requestWith(client, "/api/app/v1/session/withdraw", {});
			currentUser = null;
			client = null;
			try {
				await manager.clearSessions();
				return { credentialsCleared: true };
			} catch {
				// The server has already revoked these credentials. Never bootstrap a new
				// identity as part of retrying a completed deletion.
				return { credentialsCleared: false };
			}
		},
		dispose() {
			epoch += 1;
			paused = true;
			pending = null;
			manager.cancelPendingOperations();
		},
		reconnect() {
			if (paused) {
				paused = false;
				currentUser = null;
				client = null;
			}
		},
	};
}
export type Api = ReturnType<typeof createApi>;
