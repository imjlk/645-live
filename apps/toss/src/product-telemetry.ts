import type { Timing } from "./performance";
import type { UxLabels } from "./ux-experiment";
export type ProductEvent =
	| "app_opened"
	| "entry_opened"
	| "share_saved"
	| "generator_viewed"
	| "generation_cta_viewed"
	| "generation_cta_clicked"
	| "save_cta_viewed"
	| "save_cta_clicked"
	| "ux_exposed"
	| "ux_outcome"
	| "share_landed"
	| "share_generated"
	| "share_requested"
	| "share_failed"
	| "round_first_saved"
	| "notification_agreement_result"
	| "notification_watch_result"
	| "generation_started"
	| "generation_succeeded"
	| "generation_failed"
	| "combination_saved"
	| "saved_results_viewed"
	| "notification_prompt_viewed"
	| "notification_prompt_accepted"
	| "notification_prompt_dismissed"
	| "notification_enabled"
	| "notification_disabled"
	| "attendance_completed"
	| "ad_skip_redeemed"
	| "insights_viewed"
	| "insights_detail_viewed"
	| "insights_patterns_viewed"
	| "results_return_opened"
	| "saved_confirmation_opened"
	| "notification_result_opened"
	| "saved_comparison_viewed"
	| "review_requested"
	| "performance";
export function createProductTelemetry(
	send: (event: {
		log_name: string;
		log_type: "event";
		params: {
			source: string;
			app_version: string;
			session_id?: string;
		} & Partial<Timing> &
			Partial<UxLabels>;
	}) => unknown,
	appVersion = "unknown",
	sessionId?: string,
) {
	return (
		event: ProductEvent,
		source = "app",
		timing?: Timing,
		ux?: UxLabels,
	) => {
		try {
			void Promise.resolve(
				send({
					log_name: `lotto_${event}`,
					log_type: "event",
					params: {
						source: source.slice(0, 48),
						app_version: appVersion.slice(0, 24),
						...(sessionId ? { session_id: sessionId.slice(0, 64) } : {}),
						...((event === "ux_exposed" || event === "ux_outcome") && ux
							? {
									ux_experiment: ux.ux_experiment.slice(0, 48),
									ux_arm: ux.ux_arm,
									ux_cadence: ux.ux_cadence,
									ux_cohort: ux.ux_cohort.slice(0, 10),
									ux_primary: ux.ux_primary === 1 ? 1 : 0,
									elapsed_ms: ux.elapsed_ms,
								}
							: {}),
						...(event === "performance" && timing
							? {
									stage: timing.stage,
									duration_ms: timing.duration_ms,
									outcome: timing.outcome,
								}
							: {}),
					},
				}),
			).catch(() => {});
		} catch {
			/* Metrics must never interrupt the user action. */
		}
	};
}
