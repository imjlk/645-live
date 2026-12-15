import { createAdFlow } from "./ad-telemetry";
import { requestErrorCode } from "./request-error";
import { adTelemetry } from "./telemetry";

/** Shared optional analytics transport; no counters or reward decisions depend on it. */
export function createJourneyFlow(
	entryPoint:
		| "generator"
		| "attendance"
		| "saved"
		| "attendance_free"
		| "attendance_choice"
		| "attendance_return",
) {
	return createAdFlow(adTelemetry, {
		placement: "app_journey",
		policy: "journey-v1",
		format: "product",
		entryPoint,
	});
}

export function journeyErrorCode(error: unknown) {
	return requestErrorCode(error);
}
