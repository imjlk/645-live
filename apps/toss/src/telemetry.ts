import { Analytics } from "@apps-in-toss/web-framework";
import { version } from "../package.json";
import { createAdTelemetry } from "./ad-telemetry";
import { LOCAL_PREVIEW } from "./api";
import { createProductTelemetry } from "./product-telemetry";
import { createShoppingTelemetry } from "./shopping-telemetry";
import type { UxTrial } from "./ux-experiment";

// Annotate only the SDK copy. The private generation metrics have a strict wire schema.
let trial: UxTrial | null = null;
export function bindUxTrial(current: UxTrial | null) {
	trial = current;
	return () => {
		if (trial === current) trial = null;
	};
}

// One random ID per document, shared across product and journey events. Never persisted.
const sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
// Local previews never contaminate production conversion events. The kit
// isolates missing/rejected native bridge calls from generation and ads.
export const adTelemetry = createAdTelemetry(
	(event) => {
		if (event.log_name === "lotto_ad_viewable") trial?.record("ad_impression");
		if (event.log_name === "lotto_ad_banner_impression")
			trial?.record("banner_impression");
		if (
			event.log_name === "lotto_ad_failed" ||
			event.log_name === "lotto_ad_banner_failed"
		)
			trial?.record("ad_failed");
		if (LOCAL_PREVIEW) {
			console.info("[lotto analytics]", event.log_name, event.params);
			return;
		}
		return Analytics.log({
			...event,
			params: { ...event.params, ...trial?.labels() },
		});
	},
	version,
	sessionId,
);

export const trackShopping = createShoppingTelemetry((event) => {
	if (LOCAL_PREVIEW) {
		console.info("[lotto analytics]", event.log_name, event.params);
		return;
	}
	return Analytics.log(event);
}, version);

export const trackProduct = createProductTelemetry(
	(event) => {
		if (LOCAL_PREVIEW) {
			console.info("[lotto analytics]", event.log_name, event.params);
			return;
		}
		return Analytics.log(event);
	},
	version,
	sessionId,
);
