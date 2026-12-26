import {
	parseUxWeek,
	type RoundContext,
	type UxWeek,
	weekBoundary,
	weekPhase,
} from "@645/lotto-core";
import { createBufferedAnalyticsSink } from "@trailbase-apps-in-toss-kit/ait-web/analytics";
import { useEffect, useMemo, useReducer, useRef } from "react";
import { version } from "../package.json";
import { type Api, LOCAL_PREVIEW, newRequestId } from "./api";
import { trackProduct } from "./telemetry";
import {
	createUxTrial,
	UX_ROLLOUT,
	type UxMetric,
	type UxPreview,
	uxAssignment,
} from "./ux-experiment";

// Optional measurements use a separate sink so a failed batch cannot delay an app action.
function metricQueue(api: Api, revision: number) {
	type Row = UxMetric & { id: string };
	let closed = false;
	const sink = createBufferedAnalyticsSink<"ux", Row>({
		maxBatchSize: 20,
		maxQueueSize: 100,
		flushIntervalMs: 1500,
		enqueueBatch: async (batch) => {
			if (closed) return;
			const body = {
				revision,
				version,
				events: batch.map((e) => e.eventPayload),
			};
			try {
				await api.request("/api/app/v1/metrics/ux", body);
			} catch {
				// Retry at most once with the same event IDs. Do not queue across sessions.
				await new Promise((resolve) => setTimeout(resolve, 1800));
				if (!closed)
					await api.request("/api/app/v1/metrics/ux", body).catch(() => {});
			}
		},
	});
	return {
		record(metric: UxMetric) {
			if (closed) return;
			void Promise.resolve(
				sink.enqueueBatch(
					[
						{
							eventName: "ux",
							clientCreatedAt: metric.at,
							eventPayload: { ...metric, id: newRequestId() },
						},
					],
					{ sink: "detail" },
				),
			).catch(() => {});
		},
		flush: () => sink.flush().catch(() => {}),
		dispose() {
			closed = true;
			sink.clear();
		},
	};
}

export function useUxWeek(
	api: Api,
	principal: string | undefined,
	context: RoundContext | null,
	foreground: boolean,
	preview: UxPreview,
) {
	const stamp = context?.serverTime;
	const offset = useMemo(
		() => (stamp === undefined ? 0 : stamp - Date.now()),
		[stamp],
	);
	const offsetRef = useRef(offset);
	offsetRef.current = offset;
	const serialized = JSON.stringify(context?.uxWeek ?? null);
	const week = useMemo(() => parseUxWeek(JSON.parse(serialized)), [serialized]);
	const now = Date.now() + offset;
	const phase = weekPhase(week, now);
	const boundary = weekBoundary(week, now);
	const [, update] = useReducer((tick: number) => tick + 1, 0);
	useEffect(() => {
		if (boundary === null || !foreground) return;
		let timer: ReturnType<typeof setTimeout>;
		function schedule(end: number) {
			const remaining = end - (Date.now() + offset);
			if (remaining <= 0) {
				update();
				return;
			}
			timer = setTimeout(() => schedule(end), Math.min(86400000, remaining));
		}
		schedule(boundary);
		return () => clearTimeout(timer);
	}, [boundary, offset, foreground]);
	const plan = useMemo<UxWeek>(
		() =>
			LOCAL_PREVIEW
				? UX_ROLLOUT
				: week && phase === "live"
					? week
					: { ...(week ?? UX_ROLLOUT), active: [] },
		[week, phase],
	);
	const queue = useMemo(
		() =>
			!LOCAL_PREVIEW && principal && plan.active.length
				? metricQueue(api, plan.revision)
				: null,
		[api, principal, plan],
	);
	const ux = useMemo(
		() =>
			principal
				? createUxTrial(
						uxAssignment(principal, LOCAL_PREVIEW ? preview : null, plan),
						api.uxProgress(principal),
						(event, source, labels) =>
							trackProduct(event, source, undefined, labels),
						() => Date.now() + offsetRef.current,
						queue?.record,
					)
				: null,
		[api, principal, plan, preview, queue],
	);
	useEffect(() => {
		ux?.foreground(foreground);
		if (!foreground) void ux?.flush().then(() => queue?.flush());
	}, [ux, queue, foreground]);
	useEffect(() => () => queue?.dispose(), [queue]);
	return ux;
}
