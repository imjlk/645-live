import {
	type AnalyticsEvent,
	createAnalyticsRouter,
	createBufferedAnalyticsSink,
} from "@trailbase-apps-in-toss-kit/ait-web/analytics";
import { GENERATION_AD_EXPERIMENT } from "./generation-ad-experiment";
import { GENERATION_AD_SETTINGS } from "./generation-ad-settings";

export type AdMetric =
	| "experiment_exposed"
	| "generation_attempted"
	| "generation_succeeded"
	| "session_started"
	| "cta_viewed"
	| "requested"
	| "shown"
	| "viewable"
	| "completed"
	| "unavailable"
	| "failed"
	| "settled"
	| "feature_outcome"
	| "generation_completed"
	| "completion_retry"
	| "completion_recovered"
	| "completion_failed"
	| "completion_storage_failed"
	| "first_generation_copy_viewed"
	| "first_generation_copy_clicked"
	| "round_combination_saved"
	| "round_result_viewed"
	| "results_prompt_viewed"
	| "results_prompt_clicked"
	| "after_attendance_viewed"
	| "after_attendance_clicked"
	| "journey_entered"
	| "generation_cta_viewed"
	| "journey_generation_started"
	| "journey_generation_finished"
	| "journey_generation_failed"
	| "attendance_entry_viewed"
	| "attendance_entry_clicked"
	| "journey_attendance_started"
	| "journey_attendance_succeeded"
	| "journey_attendance_failed"
	| "journey_ticket_selected"
	| "journey_ticket_redeemed"
	| "purchase_link_viewed"
	| "purchase_link_clicked"
	| "purchase_info_viewed"
	| "purchase_cta_viewed"
	| "purchase_button_clicked"
	| "purchase_entered"
	| "purchase_opened"
	| "purchase_canceled"
	| "purchase_succeeded"
	| "purchase_failed"
	| "banner_slot_viewed"
	| "banner_requested"
	| "banner_impression"
	| "banner_rendered"
	| "banner_viewable"
	| "banner_clicked"
	| "banner_no_fill"
	| "banner_failed";
export type AdMetricContext = {
	placement: string;
	format?: string;
	policy?: string;
	flowId?: string;
	entryPoint?: string;
};
export type AdMetricPayload = {
	placement: string;
	format: string;
	policy: string;
	flow_id: string;
	outcome: string;
	entry_point: string;
	app_version: string;
	session_id: string;
	event_id: string;
};
export type AdMetricSink = (event: {
	log_name: string;
	log_type: "event" | "click" | "impression";
	params: AdMetricPayload;
}) => void | Promise<void>;

/** No identities, generated numbers, server tokens, or raw error payloads. */
export function createAdTelemetry(
	send: AdMetricSink,
	appVersion = "unknown",
	sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
) {
	let sequence = 0;
	const router = createAnalyticsRouter<AdMetric, AdMetricPayload>({
		detail: { enabled: true, enqueueBatch: (events) => detailSink?.(events) },
		appsInToss: {
			enabled: true,
			// AppsInToss.registerApp owns Analytics.init; never replace its logger.
			analyticsModule: null,
			mapEvent: (event) => ({
				name: `lotto_ad_${event.eventName}`,
				type: "custom",
			}),
			dispatch: (mapped, event) =>
				send({
					log_name: mapped.name,
					log_type: logType(event.eventName),
					params: event.eventPayload,
				}),
		},
	});
	return {
		track(event: AdMetric, context: AdMetricContext, outcome = "") {
			// An explicit projection prevents callers from leaking extra properties.
			router.track(event, {
				placement: context.placement.slice(0, 64),
				format: (context.format ?? "unknown").slice(0, 32),
				policy: (context.policy ?? "not_applicable").slice(0, 96),
				flow_id: (context.flowId ?? "").slice(0, 64),
				outcome: outcome.slice(0, 64),
				entry_point: (context.entryPoint ?? "continuation").slice(0, 32),
				app_version: appVersion.slice(0, 24),
				session_id: sessionId,
				event_id: `${sessionId}-${++sequence}`,
			});
		},
		flush: router.flush,
	};
}
export type AdTelemetry = ReturnType<typeof createAdTelemetry>;

/** One in-memory attempt, never a persistent user/device identifier. */
export function createAdFlow(telemetry: AdTelemetry, context: AdMetricContext) {
	const identity = {
		...context,
		flowId:
			context.flowId ??
			`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
	};
	const seen = new Set<AdMetric>();
	return {
		track(event: AdMetric, outcome = "", format?: string) {
			if (seen.has(event)) return;
			seen.add(event);
			if (format) identity.format = format;
			telemetry.track(event, identity, outcome);
		},
	};
}
export type AdFlow = ReturnType<typeof createAdFlow>;

export function adPolicyLabel(policy?: {
	counter?: string;
	firstGenerations?: number;
	firstMaxGenerations?: number;
	experiment?: string;
	variant?: string;
	minGenerations?: number;
	maxGenerations?: number;
}) {
	return policy
		? `${policy.experiment ? `${policy.experiment}/${policy.variant}:` : ""}${policy.counter ?? "server"}:${policy.firstGenerations ?? "legacy"}${policy.firstMaxGenerations ? `-${policy.firstMaxGenerations}` : ""}:${policy.minGenerations ?? "?"}-${policy.maxGenerations ?? "?"}`
		: "server:legacy";
}

function logType(event: AdMetric): "click" | "impression" | "event" {
	if (event === "requested" || event.endsWith("_clicked")) return "click";
	if (
		event.endsWith("viewable") ||
		event.endsWith("_viewed") ||
		event === "banner_impression"
	)
		return "impression";
	return "event";
}

let detailSink:
	| ((
			events: Array<AnalyticsEvent<AdMetric, AdMetricPayload>>,
	  ) => void | Promise<void>)
	| undefined;
// Network failures, timeouts, auth refresh races, rate limits and server errors
// may succeed later; other 4xx responses mean the batch itself was declined.
// The daily metrics quota is reported as 400 METRIC_LIMIT and clears as the
// rolling window moves, so it stays queued like a rate limit.
export function isRetryableMetricsError(error: unknown): boolean {
	if (typeof error !== "object" || error === null) return true;
	const { status, payload } = error as { status?: unknown; payload?: unknown };
	if (typeof status !== "number") return true;
	if (status < 400 || status >= 500) return true;
	if (status === 401 || status === 408 || status === 429) return true;
	const code = (payload as { error?: { code?: unknown } } | null)?.error?.code;
	return code === "METRIC_LIMIT";
}

export function bindAdMetrics(
	send: (
		events: Array<AnalyticsEvent<AdMetric, AdMetricPayload>>,
	) => Promise<unknown>,
	enabled = GENERATION_AD_SETTINGS.collectServerMetrics,
) {
	if (!enabled) return { flush: async () => {}, dispose: () => {} };
	const sink = createBufferedAnalyticsSink<AdMetric, AdMetricPayload>({
		maxBatchSize: 20,
		maxQueueSize: 100,
		flushIntervalMs: 2000,
		enqueueBatch: async (events) => {
			try {
				await send(events);
			} catch (error) {
				// The sink re-queues failed batches at the front. A rejection that
				// will repeat unchanged would hold every later event behind it.
				if (isRetryableMetricsError(error)) throw error;
			}
		},
	});
	async function flushUrgent(pending: void | Promise<void>) {
		try {
			await (pending ?? sink.flush());
		} catch {
			// Failed batches remain queued. Allow only one immediate follow-up.
		}
		// A callback may join the gap between the drain ending and its promise
		// being cleared. Check again after that promise settles, including failure.
		if (sink.getQueueSize() > 0) await sink.flush();
	}
	const forward = (
		events: Array<AnalyticsEvent<AdMetric, AdMetricPayload>>,
	) => {
		const accepted = events.filter(
			(e) =>
				(e.eventPayload.placement === "app_journey" &&
					e.eventPayload.policy === "journey-v1") ||
				(e.eventPayload.placement === "ad_free_purchase" &&
					e.eventPayload.policy === "purchase-v1") ||
				(e.eventPayload.placement === "generation_continue" &&
					(e.eventPayload.policy.startsWith(`${GENERATION_AD_EXPERIMENT}/`) ||
						e.eventPayload.policy.startsWith("generation-cadence-v3/"))),
		);
		const pending = sink.enqueueBatch(accepted, { sink: "detail" });
		// Native checkout/ad callbacks can arrive just before this page closes.
		// Start delivery now; the router isolates network failures from the action.
		if (
			accepted.some(
				({ eventName }) =>
					eventName.startsWith("purchase_") ||
					eventName.startsWith("round_") ||
					eventName === "after_attendance_clicked" ||
					eventName === "results_prompt_clicked" ||
					eventName.startsWith("first_generation_copy_") ||
					eventName.startsWith("completion_") ||
					eventName === "completed" ||
					eventName === "settled" ||
					eventName === "generation_completed",
			)
		)
			return flushUrgent(pending);
		return pending;
	};
	detailSink = forward;
	return {
		flush: () => sink.flush().catch(() => {}),
		dispose: () => {
			if (detailSink === forward) detailSink = undefined;
			sink.clear();
		},
	};
}

export function bindMetricsPageLifecycle(
	flush: () => Promise<void>,
	page: EventTarget | undefined = globalThis.window,
	visibility: EventTarget | undefined = globalThis.document,
) {
	const send = () => {
		void flush().catch(() => {});
	};
	// Retry on return as well as departure. pagehide covers navigation/unload
	// where React Native Web's visibility-based AppState may not change.
	visibility?.addEventListener("visibilitychange", send);
	page?.addEventListener("pagehide", send);
	page?.addEventListener("pageshow", send);
	return () => {
		visibility?.removeEventListener("visibilitychange", send);
		page?.removeEventListener("pagehide", send);
		page?.removeEventListener("pageshow", send);
	};
}
