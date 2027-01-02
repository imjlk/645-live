import {
	type CombinationReport,
	compareDraw,
	createLiveBatch,
	type Draw,
	EMPTY_OPTIONS,
	type Feed,
	type Generation,
	type GenerationOptions,
	type RoundContext,
	resultFingerprint,
	type SavedCombination,
} from "@645/lotto-core";
import type {
	AdSkipControllerSnapshot,
	AdSkipRedemptionReceipt,
} from "@trailbase-apps-in-toss-kit/ait-web/ad-skip";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { launchSource } from "./acquisition";
import {
	type AdUnlockResult,
	createAdController,
	setResultNotification,
	type WatchStatus,
	watchResult,
} from "./ad-bridge";
import { withoutPurchasedAds } from "./ad-free";
import {
	AD_SKIP_UNKNOWN,
	adSkipChoice,
	adSkipNotice,
	adSkipRejection,
	attendanceTicketNotice,
} from "./ad-skip";
import {
	type AdFlow,
	adPolicyLabel,
	bindAdMetrics,
	bindMetricsPageLifecycle,
	createAdFlow,
} from "./ad-telemetry";
import {
	type AdConfig,
	type AdPlacement,
	type AdSkipPlacement,
	API_BASE,
	type Attendance,
	apiErrorCode,
	createApi,
	LOCAL_PREVIEW,
	type LocalAttendanceAction,
	newRequestId,
	type Promotion,
	type User,
} from "./api";
import { mergeAttendanceProgress } from "./attendance-progress";
import { createFeedHistory, deletedGenerationId } from "./feed-history";
import {
	dailyGenerationAdRequired,
	requiresAttendanceForGeneration,
} from "./generation-ad-experiment";
import { createGenerationAdWait } from "./generation-ad-wait";
import { createGenerationCooldown } from "./generation-cooldown";
import { createGenerationRequest } from "./generation-request";
import type { ShareSource } from "./insights-route";
import { createJourneyFlow, journeyErrorCode } from "./journey-telemetry";
import { finishPageStartup } from "./page-startup";
import { createPerformanceTracker } from "./performance";
import { createPrivateRefresh } from "./private-refresh";
import { promotionFeedback } from "./promotion-feedback";
import type { ReportState } from "./ReportHistory";
import { type ConnectionState, subscribeRealtime } from "./realtime";
import { missingResultWatches } from "./result-return";
import { loadLottoStartup } from "./startup";
import { adTelemetry, bindUxTrial, trackProduct } from "./telemetry";
import { useAdFree } from "./use-ad-free";
import { useUxWeek } from "./use-ux-week";
import type { UxPreview } from "./ux-experiment";
import { actionArea, rememberGeneration } from "./ux-state";
import { AccessibilityInfo, AppState } from "./web/primitives";

const NO_AD_SKIPS: AdSkipControllerSnapshot = {
	balance: null,
	inFlight: [],
	pending: [],
	ready: false,
};
const noSubscription = () => () => {};
class PendingGenerationError extends Error {}
const message = (value: unknown) =>
	value instanceof Error
		? value.message
		: "처리하지 못했어요. 다시 시도해 주세요.";

export function useLotto() {
	const api = useMemo(createApi, []);
	useEffect(() => {
		if (LOCAL_PREVIEW) return;
		const metrics = bindAdMetrics((events) =>
			api.request("/api/app/v1/metrics", {
				events: events.map((e) => ({
					eventName: e.eventName,
					eventPayload: e.eventPayload,
					clientCreatedAt: e.clientCreatedAt,
				})),
			}),
		);
		const stopMetricsLifecycle = bindMetricsPageLifecycle(metrics.flush);
		return () => {
			stopMetricsLifecycle();
			metrics.dispose();
		};
	}, [api]);
	const performance = useMemo(() => createPerformanceTracker(trackProduct), []);
	const generatorTime = useRef<ReturnType<typeof performance.start> | null>(
		null,
	);
	const initialReady = useRef(false);
	const startupHidden = useRef(false);
	const generationCooldown = useMemo(() => createGenerationCooldown(), []);
	const generationCooling = useSyncExternalStore(
		generationCooldown.subscribe,
		generationCooldown.getSnapshot,
	);
	const adsController = useMemo(() => createAdController(api), [api]);
	const requestGeneration = useMemo(
		() =>
			createGenerationRequest({
				...api,
				errorCode: apiErrorCode,
				newRequestId,
			}),
		[api],
	);
	const featureAds = useSyncExternalStore(
		api.featureAds.subscribe,
		api.featureAds.getSnapshot,
	);
	useEffect(() => {
		void api.featureAds.load();
	}, [api]);
	const generationAds = useSyncExternalStore(
		api.generationAds.subscribe,
		api.generationAds.getSnapshot,
	);
	const [user, setUser] = useState<User | null>(null);
	const [uxPreview, setUxPreview] = useState<UxPreview>(() =>
		LOCAL_PREVIEW
			? new URLSearchParams(globalThis.location?.search).get("uxPreview") ===
				"all"
				? "all"
				: "baseline"
			: null,
	);
	const [context, setContext] = useState<RoundContext | null>(null);
	const [feed, setFeed] = useState<Feed | null>(null);
	const feedHistory = useMemo(
		() =>
			createFeedHistory((round, signal, cursor) =>
				api.feed(round, signal, cursor),
			),
		[api],
	);
	const history = useSyncExternalStore(
		feedHistory.subscribe,
		feedHistory.getSnapshot,
	);
	const receiveFeed = useCallback(
		(next: Feed) => {
			setFeed((current) =>
				current &&
				(current.round > next.round ||
					(current.round === next.round &&
						current.serverTime > next.serverTime))
					? current
					: next,
			);
			feedHistory.receive(next);
		},
		[feedHistory],
	);
	const [recent, setRecent] = useState<Generation[]>([]);
	const [notificationPrompt, setNotificationPrompt] = useState(false);
	const [promptGenerationId, setPromptGenerationId] = useState<number | null>(
		null,
	);
	const promptChecked = useRef(false);
	const [pendingPromptRound, setPendingPromptRound] = useState<number | null>(
		null,
	);
	const [actionError, setActionError] = useState<{
		area: string;
		source?: "saved-results";
		message: string;
	} | null>(null);
	const [current, setCurrent] = useState<Generation | null>(null);
	const [publishedGenerationId, setPublishedGenerationId] = useState<
		number | null
	>(null);
	const [saved, setSaved] = useState<SavedCombination[]>([]);
	const [savedReady, setSavedReady] = useState(false);
	const [reports, setReports] = useState<Record<string, ReportState>>({});
	const [results, setResults] = useState<Record<number, Draw>>({});
	const [resultsLoading, setResultsLoading] = useState(false);
	const [rawAdConfig, setAdConfig] = useState<AdConfig | null>(null);
	// A late status response from a previous principal must not block a new one.
	// biome-ignore lint/correctness/useExhaustiveDependencies: Each principal owns a new timer and in-flight read.
	const adWait = useMemo(
		() => createGenerationAdWait(api.pendingGenerationDelay),
		[api, user?.id],
	);
	const pendingGeneration = useSyncExternalStore(
		adWait.subscribe,
		adWait.getSnapshot,
	);
	useEffect(() => () => adWait.dispose(), [adWait]);
	const [attendance, setAttendance] = useState<Attendance | null>(null);
	const adSkips = useMemo(() => (user ? api.adSkips(user) : null), [api, user]);
	const adSkipState = useSyncExternalStore(
		adSkips?.subscribe ?? noSubscription,
		adSkips?.getSnapshot ?? (() => NO_AD_SKIPS),
	);
	const serverAdSkipBalance = attendance?.adSkips?.balance;
	useEffect(() => {
		if (adSkips && serverAdSkipBalance !== undefined)
			adSkips.setBalance(serverAdSkipBalance);
	}, [adSkips, serverAdSkipBalance]);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [connection, setConnection] = useState<ConnectionState>("connecting");
	const [foreground, setForeground] = useState(
		AppState.currentState !== "background" &&
			AppState.currentState !== "inactive",
	);
	const adFree = useAdFree(api, user?.id, rawAdConfig?.adFreeSku, foreground);
	const [seededWait, setSeededWait] = useState<typeof adWait | null>(null);
	useEffect(() => {
		if (!rawAdConfig || !user || seededWait === adWait) return;
		adWait.seed(rawAdConfig.pendingGenerationAdMs);
		setSeededWait(adWait);
	}, [adWait, user, rawAdConfig, seededWait]);
	useEffect(() => {
		if (foreground) void adWait.check();
	}, [foreground, adWait]);
	const checkingPurchase = adFree.enabled && !adFree.checked;
	const suppressAds = adFree.owned || checkingPurchase;
	const adConfig = useMemo(
		() => (suppressAds ? withoutPurchasedAds(rawAdConfig) : rawAdConfig),
		[rawAdConfig, suppressAds],
	);
	const [reducedMotion, setReducedMotion] = useState(true);
	const uxCadence: "control" | "short" | "none" | "unknown" = adConfig
		? (adConfig.generationAdPolicy?.variant ?? "none")
		: "unknown";
	const ux = useUxWeek(api, user?.id, context, foreground, uxPreview);
	useEffect(() => bindUxTrial(ux), [ux]);
	const [celebration, setCelebration] = useState<string | null>(null);
	const [revision, setRevision] = useState(0);
	const [refreshing, setRefreshing] = useState(false);
	const refreshLive = useRef<(() => void) | null>(null);
	const attendanceRefresh = useRef<Promise<void> | null>(null);
	const lastGenerated = useRef<Generation | null>(null);
	const shareEntry = useRef<{
		source: ShareSource;
		at: number;
		generation?: number;
	} | null>(null);
	const startShareVisit = useCallback((source: ShareSource) => {
		shareEntry.current = { source, at: Date.now() };
		trackProduct("share_landed", source);
	}, []);
	const active = useRef(true);
	const actionLock = useRef(false);
	const attendanceRefreshDay = useRef<number | null>(null);
	const seenWins = useRef(new Set<string>());
	const store = useMemo(() => (user ? api.saved(user) : null), [api, user]);
	const clearNotice = useCallback(() => setNotice(null), []);
	const clearError = useCallback(() => {
		setError(null);
		setActionError(null);
	}, []);
	const retry = useCallback(() => {
		if (!actionLock.current) {
			api.reconnect();
			setRevision((v) => v + 1);
		}
	}, [api]);

	const run = useCallback(async (name: string, task: () => Promise<void>) => {
		if (actionLock.current) return false;
		actionLock.current = true;
		setBusy(name);
		setActionError((previous) =>
			previous?.source === "saved-results" ? previous : null,
		);
		try {
			await task();
			return true;
		} catch (e) {
			if (name.startsWith("generate")) trackProduct("generation_failed");
			if (e instanceof PendingGenerationError) return false;
			if (active.current)
				setActionError({ area: actionArea(name), message: message(e) });
			return false;
		} finally {
			actionLock.current = false;
			if (active.current) setBusy(null);
		}
	}, []);

	const loadReport = useCallback(
		(item: SavedCombination) =>
			run("report", async () => {
				try {
					const data = await api.request<CombinationReport>(
						"/api/app/v1/lotto/report",
						{ numbers: item.numbers },
					);
					if (active.current)
						setReports((prev) => ({ ...prev, [item.id]: { data } }));
				} catch (error) {
					if (active.current)
						setReports((prev) => ({
							...prev,
							[item.id]: { error: message(error) },
						}));
				}
			}),
		[api, run],
	);

	const receiveAttendance = useCallback((next: Attendance) => {
		if (!active.current) return;
		setAttendance((previous) => {
			if (previous && previous.serverTime > next.serverTime) return previous;
			const generated = lastGenerated.current;
			return generated &&
				Math.floor((generated.createdAt + 32_400_000) / 86_400_000) === next.day
				? {
						...next,
						generatedToday: true,
						canRestore:
							!next.checkedIn &&
							(next.canRestore || next.restoreAfterGeneration),
						restoreAfterGeneration: false,
					}
				: next;
		});
	}, []);

	const refreshPrivate = useMemo(
		() =>
			createPrivateRefresh(async () => {
				const reads = await Promise.allSettled([
					api.ads().then(async (ads) => {
						if (ads.generationAdPolicy?.counter === "device")
							await api.generationAds.load(ads.generationAdPolicy);
						if (active.current)
							setAdConfig((previous) =>
								previous && previous.serverTime > ads.serverTime
									? previous
									: ads,
							);
					}),
					api.attendance().then(receiveAttendance),
				]);
				const failed = reads.find((read) => read.status === "rejected");
				if (failed?.status === "rejected") throw failed.reason;
			}),
		[api, receiveAttendance],
	);

	const refreshPromotionClaims = useCallback(
		async (claimIds: string[]) => {
			await Promise.allSettled(
				claimIds
					.slice(0, 5)
					.map((claimId) =>
						api.request("/api/app/v1/attendance/promotion/claim", { claimId }),
					),
			);
			receiveAttendance(await api.attendance());
		},
		[api, receiveAttendance],
	);

	useEffect(() => {
		active.current = true;
		void AccessibilityInfo.isReduceMotionEnabled().then(setReducedMotion);
		const motion = AccessibilityInfo.addEventListener(
			"reduceMotionChanged",
			setReducedMotion,
		);
		const subscription = AppState.addEventListener("change", (state) => {
			if (state !== "active") {
				startupHidden.current = true;
				generatorTime.current?.end("canceled");
				generatorTime.current = null;
			}
			setForeground(state === "active");
		});
		return () => {
			active.current = false;
			motion.remove();
			subscription.remove();
			api.dispose();
			adsController.dispose();
			feedHistory.cancel();
			generationCooldown.stop();
		};
	}, [api, adsController, feedHistory, generationCooldown]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: Revision represents an explicit user retry.
	useEffect(() => {
		let cancelled = false;
		startupHidden.current =
			AppState.currentState === "background" ||
			AppState.currentState === "inactive";
		setRefreshing(true);
		setError(null);
		const controller = new AbortController();
		if (
			!startupHidden.current &&
			!initialReady.current &&
			!generatorTime.current
		)
			generatorTime.current = performance.start("generator_ready", "startup");
		void loadLottoStartup(
			api,
			{
				active: () => !cancelled,
				context: setContext,
				user: setUser,
				saved: (items) => {
					setSaved(items);
					setSavedReady(true);
				},
				private: refreshPrivate,
				track: (event, source, timing) =>
					trackProduct(
						event,
						source,
						timing && startupHidden.current
							? { ...timing, outcome: "canceled" }
							: timing,
					),
			},
			controller.signal,
		)
			.catch((error) => {
				if (!cancelled) {
					setError(message(error));
					generatorTime.current?.end("failed");
					generatorTime.current = null;
				}
			})
			.finally(() => {
				if (!cancelled) setRefreshing(false);
			});
		return () => {
			cancelled = true;
			controller.abort();
			generatorTime.current?.end("canceled");
			generatorTime.current = null;
		};
	}, [api, revision, refreshPrivate, performance]);

	const exposedPolicies = useRef(new Set<string>());
	const journeyDays = useRef(new Set<string>());
	const generationPolicyLabel = adPolicyLabel(adConfig?.generationAdPolicy);
	const exposureKey = `${generationPolicyLabel}:${attendance?.day ?? "unknown"}`;
	const dailyGenerationAd = dailyGenerationAdRequired(
		adConfig?.generationAdPolicy,
		attendance,
		generationAds.continuedDay,
	);
	// Layout effects can see the server's initial delay before adWait.seed runs.
	const initialAdPending =
		seededWait !== adWait && (rawAdConfig?.pendingGenerationAdMs ?? 0) > 0;
	const returnAdEligible =
		!suppressAds &&
		!initialAdPending &&
		!pendingGeneration &&
		dailyGenerationAd &&
		generationAds.ready &&
		generationAds.remaining > 0 &&
		!generationAds.prompt &&
		!!adConfig?.placements.some(
			(p) => p.placement === "generation_continue" && p.enabled,
		);
	const deferDaily = returnAdEligible && ux?.enabled("return_ad");
	const counterDay = useRef<number | undefined>(undefined);
	counterDay.current = dailyGenerationAd ? attendance?.day : undefined;
	const adCounter = useCallback(
		(placement: AdPlacement) =>
			placement === "generation_continue" ? api.generationAds : api.featureAds,
		[api],
	);
	// A receipt advances only the prompt the counter still holds, at most once, so a
	// retried response or restart never draws another ad interval.
	const applyAdSkip = useCallback(
		async (receipt: AdSkipRedemptionReceipt) => {
			const placement = receipt.placement as AdSkipPlacement;
			if (
				!adSkips ||
				adCounter(placement).getSnapshot().prompt !== receipt.opportunityKey
			)
				return;
			await adSkips.applyEffectOnce(receipt, () => {
				if (placement === "generation_continue")
					api.generationAds.continued(counterDay.current);
				else api.featureAds.continued();
			});
		},
		[adSkips, adCounter, api],
	);
	useEffect(() => {
		if (!adSkips) return;
		let closed = false;
		// Recover requests whose result was unknown when the app last closed.
		void adSkips
			.load()
			.then(() => adSkips.retryPending())
			.then(async (outcomes) => {
				for (const outcome of outcomes)
					if (!closed && outcome.status === "resolved")
						await applyAdSkip(outcome.receipt);
			})
			.catch(() => {});
		return () => {
			closed = true;
		};
	}, [adSkips, applyAdSkip]);
	const redeemAdSkip = async (placement: AdSkipPlacement) => {
		if (!adSkips) throw new Error("연결을 먼저 확인해 주세요.");
		await adSkips.load();
		const opportunityKey = adCounter(placement).opportunityKey();
		if (!opportunityKey) throw new Error("잠시 후 다시 시도해 주세요.");
		const outcome = await adSkips.redeem({ placement, opportunityKey });
		if (outcome.status === "unknown") throw new Error(AD_SKIP_UNKNOWN);
		if (
			outcome.status === "rejected" &&
			placement === "generation_continue" &&
			outcome.code === "AD_IN_PROGRESS"
		)
			throw new PendingGenerationError();
		if (outcome.status === "rejected")
			throw new Error(adSkipRejection(outcome.code, outcome.error));
		await applyAdSkip(outcome.receipt);
		if (outcome.receipt.consumed === 1) {
			trackProduct("ad_skip_redeemed", placement);
			ux?.record("ticket_used");
		}
		const balance = outcome.receipt.balance;
		setAttendance((previous) =>
			previous?.adSkips
				? { ...previous, adSkips: { ...previous.adSkips, balance } }
				: previous,
		);
		return outcome.receipt;
	};
	const experimentReady =
		!!user &&
		!!context &&
		!!adConfig &&
		(adConfig.generationAdPolicy?.counter !== "device" || generationAds.ready);
	const generationReady =
		experimentReady &&
		!checkingPurchase &&
		(!requiresAttendanceForGeneration(adConfig?.generationAdPolicy) ||
			!!attendance);
	useEffect(() => {
		if (generationReady && foreground && !refreshing && !error)
			finishPageStartup("ready");
		else if (error && !refreshing) finishPageStartup("failed");
	}, [generationReady, foreground, error, refreshing]);
	useEffect(() => {
		if (
			experimentReady &&
			!suppressAds &&
			foreground &&
			adConfig?.generationAdPolicy?.experiment &&
			!exposedPolicies.current.has(exposureKey)
		) {
			exposedPolicies.current.add(exposureKey);
			adTelemetry.track("experiment_exposed", {
				placement: "generation_continue",
				policy: generationPolicyLabel,
			});
		}
	}, [
		experimentReady,
		suppressAds,
		foreground,
		adConfig?.generationAdPolicy?.experiment,
		generationPolicyLabel,
		exposureKey,
	]);
	useEffect(() => {
		if (!generationReady || !foreground || !user || !attendance) return;
		const key = `${user.id}:${attendance.day}`;
		if (journeyDays.current.has(key)) return;
		const first = journeyDays.current.size === 0;
		journeyDays.current.add(key);
		createJourneyFlow("generator").track(
			"journey_entered",
			first ? `ready.${launchSource()}` : "ready",
		);
	}, [generationReady, foreground, user, attendance]);
	useEffect(() => {
		if (generationReady && foreground && !initialReady.current) {
			initialReady.current = true;
			generatorTime.current?.end();
			generatorTime.current = null;
		}
	}, [generationReady, foreground]);

	useEffect(() => {
		const round = context?.targetRound;
		if (!round || !foreground) return;
		let closed = false;
		let refreshing = false;
		let dirty = false;
		let reconnectTime: ReturnType<typeof performance.start> | null = null;
		const refresh = async () => {
			if (closed) return;
			if (refreshing) {
				dirty = true;
				return;
			}
			refreshing = true;
			try {
				const next = await api.feed(round);
				if (!closed) receiveFeed(next);
			} catch {
				if (!closed) setConnection("reconnecting");
			} finally {
				refreshing = false;
				if (dirty && !closed) {
					dirty = false;
					changed();
				}
			}
		};
		// Both streams share one fixed window. Sustained traffic cannot postpone
		// the refresh indefinitely or restart 45 count animations on every event.
		const batch = createLiveBatch<void>(() => void refresh());
		const changed = () => {
			if (!closed) batch.push();
		};
		refreshLive.current = changed;
		const cleanup = [
			subscribeRealtime({
				url: `${API_BASE}/api/records/v1/lotto_public_generations/subscribe/*`,
				onChange: (event) => {
					const id = event ? deletedGenerationId(event.data) : null;
					if (id !== null) feedHistory.remove(id);
					changed();
				},
				onState: (state) => {
					if (!closed) {
						if (state === "reconnecting" && !reconnectTime)
							reconnectTime = performance.start("live_reconnect", "live");
						if (state === "live") {
							reconnectTime?.end();
							reconnectTime = null;
						}
						setConnection(state);
					}
				},
			}),
			subscribeRealtime({
				url: `${API_BASE}/api/records/v1/lotto_draw_generation_counts/subscribe/${round}`,
				onChange: changed,
				onState: () => {},
			}),
		];
		void refresh();
		const poll = setInterval(changed, 30_000);
		const roundPoll = setInterval(
			() =>
				void api
					.context()
					.then((next) => {
						if (!closed) setContext(next);
					})
					.catch(() => {}),
			30_000,
		);
		return () => {
			closed = true;
			reconnectTime?.end("canceled");
			if (refreshLive.current === changed) refreshLive.current = null;
			for (const close of cleanup) close();
			batch.cancel();
			clearInterval(poll);
			clearInterval(roundPoll);
		};
	}, [
		api,
		context?.targetRound,
		foreground,
		receiveFeed,
		feedHistory,
		performance,
	]);

	useEffect(() => {
		if (!user) return;
		if (!foreground) {
			void api.heartbeat(false).catch(() => {});
			return;
		}
		void api.heartbeat().catch(() => {});
		void refreshPrivate().catch(() => {});
		const timer = setInterval(
			() => void api.heartbeat().catch(() => {}),
			30_000,
		);
		return () => {
			clearInterval(timer);
		};
	}, [api, user, foreground, refreshPrivate]);

	useEffect(() => {
		if (!user || !foreground) return;
		const timer = setInterval(
			() => void refreshPrivate().catch(() => {}),
			60_000,
		);
		return () => clearInterval(timer);
	}, [user, foreground, refreshPrivate]);

	const roundsKey = [...new Set(saved.map((s) => s.round))]
		.sort((a, b) => b - a)
		.join(",");
	useEffect(() => {
		if (reducedMotion) setCelebration(null);
	}, [reducedMotion]);
	const resultTime = context?.latestDraw
		? resultFingerprint(context.latestDraw)
		: "";
	// biome-ignore lint/correctness/useExhaustiveDependencies: Re-fetch saved results after an imported result correction or explicit retry.
	useEffect(() => {
		if (!foreground || !roundsKey) {
			setResultsLoading(false);
			return;
		}
		let closed = false;
		setResultsLoading(true);
		// Bound concurrency even for a large local collection spanning many rounds.
		void (async () => {
			const rounds = roundsKey.split(",").map(Number);
			const collected: Record<number, Draw> = {};
			let failed = false;
			for (let start = 0; start < rounds.length; start += 4) {
				const values = await Promise.allSettled(
					rounds.slice(start, start + 4).map((round) => api.draw(round)),
				);
				if (closed) return;
				for (const value of values) {
					if (value.status === "fulfilled" && value.value)
						collected[value.value.round] = value.value;
					if (value.status === "rejected") failed = true;
				}
			}
			if (!closed) {
				setResults((prev) => ({ ...prev, ...collected }));
				if (failed)
					setActionError((previous) =>
						previous && previous.source !== "saved-results"
							? previous
							: {
									area: "saved",
									source: "saved-results",
									message:
										"일부 결과를 불러오지 못했어요. 아래로 당겨 다시 확인해 주세요.",
								},
					);
				else
					setActionError((previous) =>
						previous?.source === "saved-results" ? null : previous,
					);
				setResultsLoading(false);
			}
		})();
		return () => {
			closed = true;
		};
	}, [api, roundsKey, resultTime, foreground, revision]);

	useEffect(() => {
		if (!foreground || !store || !savedReady) return;
		const winning = saved.find((item) => {
			const draw = results[item.round];
			if (!draw) return false;
			const fingerprint = resultFingerprint(draw);
			return (
				compareDraw(item.numbers, draw).rank !== null &&
				item.celebratedResult !== fingerprint &&
				!seenWins.current.has(`${item.id}:${fingerprint}`)
			);
		});
		if (!winning) return;
		const fingerprint = resultFingerprint(results[winning.round]);
		seenWins.current.add(`${winning.id}:${fingerprint}`);
		void store
			.celebrate([winning.id], fingerprint)
			.then((items) => {
				if (!active.current) return;
				setSaved(items);
				const rank = compareDraw(winning.numbers, results[winning.round]).rank;
				setNotice(
					`${winning.round}회에 ${rank}등 번호가 있어요! 보관함에서 확인해 보세요.`,
				);
				if (!reducedMotion) setCelebration(`${winning.id}:${fingerprint}`);
			})
			.catch((e) => setActionError({ area: "saved", message: message(e) }));
	}, [foreground, store, savedReady, saved, results, reducedMotion]);

	useEffect(() => {
		if (
			pendingPromptRound !== null &&
			savedReady &&
			(!saved.some((item) => item.round === pendingPromptRound) ||
				pendingPromptRound <= (context?.latestDraw?.round ?? 0) ||
				!!results[pendingPromptRound] ||
				attendance?.notificationsEnabled)
		) {
			setPendingPromptRound(null);
			setPromptGenerationId(null);
			setNotificationPrompt(false);
			promptChecked.current = false;
			return;
		}
		if (
			!foreground ||
			!savedReady ||
			pendingPromptRound === null ||
			!context ||
			pendingPromptRound < context.targetRound - 1 ||
			pendingPromptRound <= (context.latestDraw?.round ?? 0) ||
			!user ||
			!attendance?.notificationTemplateCode ||
			attendance.notificationsEnabled ||
			promptChecked.current
		)
			return;
		let closed = false;
		let settled = false;
		promptChecked.current = true;
		void api
			.notificationPrompt(user)
			.read()
			.then((alreadyShown) => {
				if (closed) return;
				settled = true;
				if (!alreadyShown) setNotificationPrompt(true);
			})
			.catch(() => {
				if (!closed) promptChecked.current = false;
			});
		return () => {
			closed = true;
			if (!settled) promptChecked.current = false;
		};
	}, [
		api,
		user,
		attendance,
		foreground,
		savedReady,
		pendingPromptRound,
		saved,
		context,
		results,
	]);

	const markResultsViewed = useCallback(
		async (round: number) => {
			const draw = results[round];
			if (!store || !savedReady || !draw) return;
			const fingerprint = resultFingerprint(draw);
			const ids = saved
				.filter(
					(item) => item.round === round && item.viewedResult !== fingerprint,
				)
				.map((item) => item.id);
			if (!ids.length) return;
			try {
				const items = await store.viewResults(ids, fingerprint);
				if (active.current) setSaved(items);
			} catch {
				// Optional read markers must never prevent viewing the actual result.
			}
		},
		[store, savedReady, results, saved],
	);

	const [watchFailures, setWatchFailures] = useState<number[]>([]);
	const observeWatch = useCallback(
		(status: WatchStatus, round: number) => {
			trackProduct("notification_watch_result", status);
			setWatchFailures((previous) =>
				status === "error"
					? [...new Set([...previous, round])]
					: previous.filter((r) => r !== round),
			);
			if (status === "registered")
				setAttendance((previous) =>
					previous?.notificationsEnabled
						? {
								...previous,
								watchedResultRounds: [
									...new Set([...(previous.watchedResultRounds ?? []), round]),
								],
							}
						: previous,
				);
			if (status === "registered") ux?.record("watch_registered", round);
			if (status === "error") ux?.record("notification_error", round);
		},
		[ux],
	);
	const latestRound = context?.latestDraw?.round ?? 0;
	const currentRound = context?.targetRound;
	const canRegister = useCallback(
		(round: number) =>
			!!currentRound &&
			round <= currentRound &&
			round >= currentRound - 1 &&
			round > latestRound &&
			!results[round] &&
			saved.some((item) => item.round === round),
		[currentRound, latestRound, results, saved],
	);
	const retryWatch = useCallback(
		(round: number) =>
			run("notifications", async () => {
				if (!attendance?.notificationsEnabled || !canRegister(round)) return;
				await watchResult(api, round, observeWatch);
				await refreshPrivate(true);
			}),
		[
			run,
			attendance?.notificationsEnabled,
			canRegister,
			api,
			observeWatch,
			refreshPrivate,
		],
	);
	// Share concurrent saves and repairs until a fresh server snapshot can confirm the watch.
	const watchSnapshot =
		user && attendance?.notificationsEnabled
			? `${user.id}:${attendance.serverTime}`
			: null;
	const registerWatch = useMemo(() => {
		const registered = new Map<number, Promise<unknown>>();
		return (round: number) => {
			if (!watchSnapshot) return Promise.resolve();
			const existing = registered.get(round);
			if (existing) return existing;
			const request = watchResult(api, round, observeWatch).catch((error) => {
				registered.delete(round);
				throw error;
			});
			registered.set(round, request);
			return request;
		};
	}, [api, watchSnapshot, observeWatch]);
	// Rebuild from the device's actual saved numbers, including saves from older bundles.
	const watchKey =
		savedReady &&
		user &&
		attendance?.notificationsEnabled &&
		attendance.watchedResultRounds
			? missingResultWatches(
					saved,
					context,
					attendance.watchedResultRounds,
					results,
				).join(",")
			: "";
	useEffect(() => {
		if (!foreground || refreshing || !watchKey) return;
		const sync = () => {
			for (const round of watchKey.split(",").map(Number))
				void registerWatch(round).catch(() => {});
		};
		sync();
		globalThis.window?.addEventListener("online", sync);
		return () => globalThis.window?.removeEventListener("online", sync);
	}, [foreground, refreshing, watchKey, registerWatch]);

	async function save(generation: Generation, source: "generator" | "recent") {
		if (!store || !savedReady)
			throw new Error("보관함 연결을 먼저 확인해 주세요.");
		const items = await store.add({
			version: 1,
			id: `generation-${generation.id}`,
			generationId: generation.id,
			round: generation.round,
			numbers: generation.numbers,
			savedAt: Date.now(),
		});
		setSaved(items);
		const visit = shareEntry.current;
		if (visit?.generation === generation.id) {
			shareEntry.current = null;
			const elapsed = Date.now() - visit.at;
			if (elapsed >= 0 && elapsed < 300_000)
				trackProduct("share_saved", visit.source);
		}
		setPromptGenerationId(generation.id);
		setPendingPromptRound(generation.round);
		if (attendance?.engagementStudy)
			createJourneyFlow("saved").track(
				"round_combination_saved",
				String(generation.round),
			);
		trackProduct(
			"combination_saved",
			saved.length === 0 ? "first_save" : "save",
		);
		if (!saved.some((item) => item.round === generation.round)) {
			trackProduct("round_first_saved", source);
			ux?.record("first_saved", generation.round);
		}

		if (
			attendance?.notificationsEnabled &&
			!attendance.watchedResultRounds?.includes(generation.round) &&
			generation.round >= (context?.targetRound ?? 1) - 1 &&
			!results[generation.round] &&
			generation.round > (context?.latestDraw?.round ?? 0)
		)
			await registerWatch(generation.round).catch(() =>
				setNotice(
					attendance.watchedResultRounds
						? "번호는 저장했어요. 다음 연결 때 결과 알림을 다시 등록해요."
						: "번호는 저장했어요. 결과 알림은 설정에서 다시 신청해 주세요.",
				),
			);
	}
	async function generateOne(
		options: GenerationOptions,
		cached: RoundContext | null,
		deviceCounter: boolean,
		adFlow?: AdFlow,
	) {
		try {
			const { response, context: round } = await requestGeneration(
				options,
				cached,
				deviceCounter,
			);
			adFlow?.track("generation_completed");
			if (!active.current) return round;
			setContext((previous) =>
				previous && previous.serverTime > round.serverTime ? previous : round,
			);
			setCurrent(response.generation);
			// A delayed onboarding read must not follow a different generation.
			setPendingPromptRound(null);
			setPromptGenerationId(null);
			setNotificationPrompt(false);
			// The successful POST confirms the public record was committed. Feed
			// pagination must not hide this receipt when other users generate quickly.
			setPublishedGenerationId(response.generation.id);
			setRecent((items) => rememberGeneration(items, response.generation));
			trackProduct("generation_succeeded");
			const visit = shareEntry.current;
			if (visit && visit.generation === undefined) {
				const elapsed = Date.now() - visit.at;
				if (elapsed >= 0 && elapsed < 300_000) {
					visit.generation = response.generation.id;
					trackProduct("share_generated", visit.source);
				} else shareEntry.current = null;
			}
			ux?.record("generated", response.generation.round);
			if (!suppressAds)
				adTelemetry.track("generation_succeeded", {
					placement: "generation_continue",
					policy: generationPolicyLabel,
				});
			if (deviceCounter && !suppressAds)
				api.generationAds.generated(
					response.generation.id,
					!!deferDaily && !adFlow,
				);
			setAdConfig((previous) =>
				previous
					? {
							...previous,
							generationAdRequired: response.generationAdRequired === true,
						}
					: previous,
			);
			lastGenerated.current = response.generation;
			const generatedDay = Math.floor(
				(response.generation.createdAt + 32_400_000) / 86_400_000,
			);
			if (response.attendanceProgress) {
				const progress = response.attendanceProgress;
				setAttendance((previous) =>
					mergeAttendanceProgress(previous, progress),
				);
				if (!attendance || attendance.day !== progress.day) {
					void refreshPrivate(true).catch(() => {});
				}
			} else if (attendance) receiveAttendance(attendance);
			// Older servers omit progress; refresh once for their first-generation restore state.
			if (
				!response.attendanceProgress &&
				(!attendance?.generatedToday || attendance.day !== generatedDay) &&
				!attendanceRefresh.current &&
				attendanceRefreshDay.current !== generatedDay
			) {
				attendanceRefreshDay.current = generatedDay;
				attendanceRefresh.current = api
					.attendance()
					.then(receiveAttendance)
					.catch(() => {
						attendanceRefreshDay.current = null;
					})
					.finally(() => {
						attendanceRefresh.current = null;
					});
			}
			// Share the subscription's one-second batch, including when SSE reconnects.
			refreshLive.current?.();
			return round;
		} catch (e) {
			if (apiErrorCode(e) === "GENERATION_AD_REQUIRED") {
				await api
					.ads()
					.then((ads) => {
						if (active.current) setAdConfig(ads);
					})
					.catch(() => {});
			}
			throw e;
		}
	}

	return {
		user,
		ux,
		uxCadence,
		startShareVisit,
		uxPreview,
		setUxPreview,
		preferences: api.preferences,
		recent,
		actionError,
		notificationPrompt,
		retryWatch,
		missingWatches: attendance?.notificationsEnabled
			? [...new Set(saved.map((item) => item.round))].filter(
					(round) =>
						canRegister(round) &&
						(attendance.watchedResultRounds
							? !attendance.watchedResultRounds.includes(round)
							: watchFailures.includes(round)),
				)
			: [],
		orphanWatches:
			attendance?.notificationsEnabled && savedReady
				? (attendance.watchedResultRounds ?? []).filter(
						(round) =>
							!saved.some((item) => item.round === round) &&
							round > latestRound &&
							!results[round],
					)
				: [],
		cancelWatch: (round: number) =>
			run("notifications", async () => {
				if (
					!attendance?.notificationsEnabled ||
					!attendance.watchedResultRounds?.includes(round)
				)
					return;
				await api.request("/api/app/v1/notifications/cancel-watch", { round });
				await refreshPrivate(true);
				setNotice(`${round}회 결과 알림을 취소했어요.`);
			}),
		promptGenerationId,
		pendingPromptRound,
		dismissNotificationPrompt: () => {
			setNotificationPrompt(false);
			// Persist only after a response, never before the dialog can be seen.
			if (user)
				void api
					.notificationPrompt(user)
					.write(true)
					.catch(() => {});
		},
		clearActionError: () => setActionError(null),
		reports,
		loadReport,
		context,
		generationReady,
		returnAdEligible,
		foreground,
		feed,
		history,
		feedHistory,
		current,
		publishedGenerationId,
		saved,
		savedReady,
		markResultsViewed,
		results,
		resultsLoading,
		adFree,
		adConfig,
		generationCooling,
		pendingGeneration,
		checkPendingGeneration: () => adWait.check(),
		generationAdRequired:
			adConfig?.generationAdPolicy?.counter === "device"
				? generationAds.ready &&
					(generationAds.remaining === 0 ||
						(dailyGenerationAd && !deferDaily)) &&
					adConfig.placements.some(
						(p) => p.placement === "generation_continue" && p.enabled,
					)
				: adConfig?.generationAdRequired === true,
		featureAdRequired: featureAds.ready && featureAds.remaining === 0,
		featureUsed: api.featureAds.used,
		adSkipBalance: adSkipState.balance ?? attendance?.adSkips?.balance ?? null,
		adSkipChoice: (placement: AdPlacement) => {
			const key = adCounter(placement).getSnapshot().prompt;
			return adSkipChoice({
				status: attendance?.adSkips,
				balance: adSkipState.balance,
				blocked: !!key && !!adSkips?.isBlocked(placement, key),
				busy: !!busy,
				placement,
			});
		},
		continueFeatureWithTicket: (feature: "custom" | "report") =>
			run("feature-ad", async () => {
				setNotice(adSkipNotice(await redeemAdSkip(feature)));
			}),
		continueFeature: (feature: "custom" | "report", flow?: AdFlow) =>
			run("feature-ad", async () => {
				const outcome = await adsController.unlock(
					feature,
					false,
					flow,
					undefined,
					api.featureAds.opportunityKey(),
				);
				if (outcome.continuedWithoutAd && active.current)
					setNotice("지금은 광고를 이용할 수 없어 바로 이어서 이용해요.");
				api.featureAds.continued();
			}),
		adUnavailableReason: adsController.unavailableReason(),
		attendance,
		refreshPromotionClaims,
		busy,
		refreshing,
		error,
		notice,
		connection,
		reducedMotion,
		celebration,
		clearNotice,
		clearError,
		finishCelebration: () => setCelebration(null),
		retry,
		prepareGenerationAd: () =>
			run("generationAd", async () => {
				if (!LOCAL_PREVIEW) return;
				if (adConfig?.generationAdPolicy?.counter === "device") {
					await api.generationAds.load(adConfig.generationAdPolicy);
					api.generationAds.prepare();
					return;
				}
				await api.request("/api/app/v1/dev/entitlements", {
					action: "generation_ad",
				});
				await refreshPrivate(true);
			}),
		generate: async (
			options: GenerationOptions = EMPTY_OPTIONS,
			watchAd = false,
			impressionFlow?: AdFlow,
			canShow?: () => boolean,
			// A ticket chosen first never calls the ad SDK or preloads an ad.
			useTicket = false,
			attendanceFlow?: AdFlow,
		) => {
			if (
				!generationReady ||
				actionLock.current ||
				((watchAd || useTicket) && adWait.blocked()) ||
				generationCooldown.blocked()
			)
				return false;
			// Enforce one second from the tap; actionLock covers slow requests and ads.
			generationCooldown.start();
			trackProduct("generation_started");
			if (!suppressAds)
				adTelemetry.track("generation_attempted", {
					placement: "generation_continue",
					policy: generationPolicyLabel,
				});
			const adFlow =
				!suppressAds && watchAd && !useTicket
					? (impressionFlow ??
						createAdFlow(adTelemetry, {
							placement: "generation_continue",
							policy: adPolicyLabel(adConfig?.generationAdPolicy),
						}))
					: undefined;
			const journey = attendanceFlow ?? createJourneyFlow("generator");
			let route = adFree.owned
				? "ad_free"
				: useTicket
					? "ticket"
					: watchAd
						? "ad"
						: "free";
			journey.track("journey_generation_started", route);
			const generatedOk = await run("generate", async () => {
				try {
					const deviceCounter =
						adConfig?.generationAdPolicy?.counter === "device";
					if (deviceCounter)
						await api.generationAds.load(adConfig.generationAdPolicy);
					if (!suppressAds && useTicket) {
						if (!deviceCounter)
							throw new Error("앱을 업데이트한 뒤 스킵권을 사용할 수 있어요.");
						// The prompt is settled before generating; a failed generation is
						// retried without charging again.
						journey.track("journey_ticket_selected", "ticket");
						const receipt = await redeemAdSkip("generation_continue");
						route = receipt.consumed === 1 ? "ticket" : "ticket_replay";
						journey.track("journey_ticket_redeemed", route);
						setNotice(adSkipNotice(receipt));
					} else if (!suppressAds && watchAd) {
						// Only the explicitly labelled ad CTA may open a full-screen ad.
						const result = await adsController.unlock(
							"generation_continue",
							deviceCounter,
							adFlow,
							canShow,
							deviceCounter ? api.generationAds.opportunityKey() : null,
						);
						if (deviceCounter)
							api.generationAds.continued(
								dailyGenerationAd ? attendance?.day : undefined,
							);
						if (result?.continuedWithoutAd) {
							route = "free";
							setNotice("광고를 불러오지 못해 바로 이어서 만들어요.");
						} else if (
							result.resolution === "completion_retry" ||
							result.resolution === "already_granted"
						)
							route = "ad_recovered";
					}
					await generateOne(
						options,
						context,
						deviceCounter || adFree.owned,
						adFlow,
					);
					if (route === "ad") ux?.record("ad_continued");
					journey.track("journey_generation_finished", route);
				} catch (error) {
					if (
						error instanceof PendingGenerationError ||
						apiErrorCode(error) === "AD_IN_PROGRESS"
					) {
						journey.track("journey_generation_failed", "ad_in_progress");
						void adWait.check(true);
						throw new PendingGenerationError();
					}
					journey.track("journey_generation_failed", journeyErrorCode(error));
					throw error;
				}
			});
			if (!generatedOk) ux?.record("generation_error");
			return generatedOk;
		},
		save: (
			generation: Generation,
			source: "generator" | "recent" = "generator",
		) => run("save", () => save(generation, source)),
		remove: (item: SavedCombination) =>
			run("remove", async () => {
				if (store) {
					setSaved(await store.remove(item.id));
					ux?.record("removed", item.round);
				}
			}),
		removePublic: (item: SavedCombination) =>
			run("removePublic", async () => {
				const result = await api.removePublic(item.generationId);
				if (result.deleted) {
					setRecent((items) => items.filter((g) => g.id !== item.generationId));
					setCurrent((g) => (g?.id === item.generationId ? null : g));
					setPublishedGenerationId((id) =>
						id === item.generationId ? null : id,
					);
				}
				if (store) {
					setSaved(await store.remove(item.id));
					ux?.record("removed", item.round);
				}
				setNotice(
					result.deleted
						? "내 공개 생성 내역과 기기 보관 번호를 삭제했어요."
						: "기기 보관 번호를 삭제했어요. 다른 사람이 만든 공개 내역은 유지돼요.",
				);
			}),
		checkIn: () =>
			run("checkIn", async () => {
				const journey = createJourneyFlow("attendance");
				journey.track("journey_attendance_started");
				let result: Awaited<ReturnType<typeof api.checkIn>>;
				try {
					result = await api.checkIn(attendance?.day);
				} catch (error) {
					journey.track("journey_attendance_failed", journeyErrorCode(error));
					throw error;
				}
				journey.track("journey_attendance_succeeded", result.recovery);
				trackProduct("attendance_completed");
				ux?.record("checked_in");
				const state = result.attendance ?? (await api.attendance());
				receiveAttendance(state);
				const daily = state.promotions.find(
					(p) => p.kind === "daily" && p.eligible,
				);
				const tickets = attendanceTicketNotice(state);
				if (!daily) {
					setNotice(tickets ?? "오늘 출석했어요. 내일도 만나요!");
					return;
				}
				try {
					const result = await api.request<{ status: string; amount: number }>(
						"/api/app/v1/attendance/promotion/claim",
						{
							kind: daily.kind,
							periodDay: daily.periodDay,
							campaignId: daily.campaignId,
						},
					);
					const points = promotionFeedback(result, !tickets);
					setNotice(tickets ? `${tickets} ${points}` : points);
				} catch {
					setNotice(
						tickets
							? `${tickets} 포인트 혜택은 아래에서 다시 확인해 주세요.`
							: "출석은 완료했어요. 아래에서 일일 혜택을 다시 확인해 주세요.",
					);
				} finally {
					await refreshPrivate(true);
				}
			}),
		prepareFeatureAd: () => {
			if (LOCAL_PREVIEW) api.featureAds.prepare();
		},
		localAttendance: (action: LocalAttendanceAction) =>
			run("local-attendance", async () => {
				if (!LOCAL_PREVIEW)
					throw new Error("로컬 테스트에서만 사용할 수 있어요.");
				await api.request("/api/app/v1/dev/attendance", action);
				await refreshPrivate(true);
				setNotice(
					action.action === "restore"
						? "테스트 출석을 복구했어요."
						: "로컬 출석 시나리오를 준비했어요.",
				);
			}),
		unlock: (feature: AdPlacement) =>
			run(`unlock-${feature}`, async () => {
				if (feature === "generation_continue" && suppressAds) return;
				let outcome: AdUnlockResult;
				let refreshed = true;
				try {
					outcome = await adsController.unlock(feature);
				} finally {
					await refreshPrivate(true).catch(() => {
						refreshed = false;
					});
				}
				if (!refreshed) {
					setNotice(
						"광고 처리는 완료했어요. 새로고침하면 출석·이용권 현황을 확인할 수 있어요.",
					);
					return;
				}
				if (outcome.resolution === "already_granted") {
					setNotice(
						feature === "attendance_restore"
							? "이미 복구된 출석이에요. 최신 출석 현황을 확인해 주세요."
							: "이미 이용 중인 혜택이에요.",
					);
					return;
				}
				if (
					feature === "attendance_restore" &&
					outcome.resolution === "completion_retry"
				) {
					setNotice("이전에 본 광고의 출석 복구 처리를 완료했어요.");
					return;
				}
				setNotice(
					feature === "attendance_restore"
						? "놓친 출석을 복구했어요. 연속 출석을 이어가세요!"
						: "계속 이용할 수 있어요.",
				);
			}),
		notifications: (enabled: boolean) =>
			run("notifications", async () => {
				setWatchFailures([]);
				const template = attendance?.notificationTemplateCode;
				if (!template) throw new Error("결과 알림을 준비 중이에요.");
				// A deliberate choice also completes onboarding for existing users.
				promptChecked.current = true;
				setNotificationPrompt(false);
				if (user) {
					try {
						await api.notificationPrompt(user).write(true);
					} catch {
						/* Optional onboarding storage must not block consent. */
					}
				}
				const rounds = saved
					.map((v) => v.round)
					.filter(
						(r) =>
							r >= (context?.targetRound ?? 1) - 1 &&
							!results[r] &&
							r > (context?.latestDraw?.round ?? 0),
					);
				let opted: boolean;
				try {
					opted = await setResultNotification(api, template, enabled, rounds, {
						agreement: (outcome) => {
							trackProduct("notification_agreement_result", outcome);
							if (outcome === "agreementRejected")
								ux?.record("notification_declined");
							if (outcome === "disabled") ux?.record("notification_disabled");
							if (outcome === "error") ux?.record("notification_error");
						},
						watch: observeWatch,
					});
				} finally {
					// Agreement may succeed before a round watch fails. Keep the switch
					// consistent with the saved consent even on that partial failure.
					await refreshPrivate(true);
				}
				if (enabled && !opted) {
					setNotice("보관함에서 언제든 결과 알림을 켤 수 있어요.");
					return;
				}
				trackProduct(opted ? "notification_enabled" : "notification_disabled");
				setNotice(
					opted
						? "보관한 번호의 결과가 나오면 알려드릴게요."
						: "결과 알림을 껐어요.",
				);
			}),
		testPromotion: (kind: "daily" | "weekly") =>
			run("promotion-test", async () => {
				const result = await api.request<{ testOnly: true; status: string }>(
					"/api/app/v1/attendance/promotion/test",
					{ kind },
				);
				if (result.status === "success" || result.status === "recorded") {
					setNotice("테스트 호출이 완료됐어요. 토스 콘솔에서 확인해 주세요.");
					return;
				}
				setNotice(
					result.status === "pending"
						? "테스트 처리 중이에요. 같은 버튼을 누르면 기존 요청의 상태를 확인해요."
						: "테스트가 완료되지 않았어요. 서버 설정과 토스 콘솔을 확인해 주세요.",
				);
			}),
		promotion: (promotion: Promotion) =>
			run("promotion", async () => {
				const result = await api.request<{ status: string; amount: number }>(
					"/api/app/v1/attendance/promotion/claim",
					{
						campaignId: promotion.campaignId,
						kind: promotion.kind === "legacy" ? undefined : promotion.kind,
						periodDay: promotion.periodDay,
						claimId: promotion.claimId,
					},
				);
				await refreshPrivate(true);
				setNotice(promotionFeedback(result));
			}),
		withdraw: () =>
			run("withdraw", async () => {
				if (!store) throw new Error("보관함 연결을 먼저 확인해 주세요.");
				// Clear the explicitly selected device data before revoking its server identity;
				// a storage failure remains retryable under the same identity.
				setSaved(await store.clear());
				if (user) await api.notificationPrompt(user).clear();
				const result = await api.withdraw();
				await ux?.clear();
				lastGenerated.current = null;
				shareEntry.current = null;
				attendanceRefreshDay.current = null;
				setUser(null);
				setSaved([]);
				setResults({});

				setWatchFailures([]);
				setReports({});
				seenWins.current.clear();
				setRecent([]);
				setCurrent(null);
				setPublishedGenerationId(null);
				setNotificationPrompt(false);
				setPendingPromptRound(null);
				setPromptGenerationId(null);
				promptChecked.current = false;
				setSavedReady(false);
				setAdConfig(null);
				setAttendance(null);
				setNotice("미니앱 이용 데이터와 기기 보관함을 삭제했어요.");
				if (!result.credentialsCleared)
					setError(
						"데이터 삭제는 완료했어요. 기기의 연결 정보를 정리하려면 토스 앱을 다시 열어 주세요.",
					);
			}),
	};
}

export type LottoModel = ReturnType<typeof useLotto>;
