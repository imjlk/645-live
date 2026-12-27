import { experimentName, type UxWeek, weekPhase } from "@645/lotto-core";
import * as publicEnv from "$env/static/public";
import { trackEvent } from "$lib/utils/analytics";
import { observeEntry } from "./observe-entry";

export const MINIAPP_NAME = "645 번호 생성기";
const defaultShareLink = "https://minion.toss.im/haA4J9Hj";
export type MiniappPlacement =
	| "home"
	| "generator"
	| "footer"
	| "winning_stores";
export function entryVariant(plan: UxWeek | null, time: number) {
	if (plan?.shipped.includes("web_entry")) return "shipped";
	if (
		!plan ||
		weekPhase(plan, time) !== "live" ||
		!plan.active.includes("web_entry")
	)
		return "";
	const experiment = experimentName("web_entry", plan);
	const key = "645.miniapp.entry";
	try {
		let variant = localStorage.getItem(key);
		if (
			variant !== `${experiment}.control` &&
			variant !== `${experiment}.treatment`
		) {
			variant = experiment + (Math.random() < 0.5 ? ".control" : ".treatment");
			localStorage.setItem(key, variant);
		}
		return variant;
	} catch {
		// Don't re-randomize or attribute a visitor without durable storage.
		return "";
	}
}

// SDK-issued share links include the native app route and app-store fallback.
export const MINIAPP_SHARE_URL = (() => {
	const value = Object.entries(publicEnv).find(
		([key]) => key === "PUBLIC_TOSS_MINIAPP_SHARE_URL",
	)?.[1];
	if (!value) return defaultShareLink;
	try {
		const url = new URL(value);
		return url.protocol === "https:" && !url.username && !url.password
			? url.href
			: defaultShareLink;
	} catch {
		return defaultShareLink;
	}
})();

export function recordMiniappEntry(
	event: "miniapp_banner_viewed" | "miniapp_entry_clicked",
	placement: MiniappPlacement,
	action = "",
	variant = "",
) {
	try {
		trackEvent(event, {
			placement,
			miniapp: "645-live",
			action,
			...(variant.includes(".")
				? {
						ux_experiment: variant.split(".")[0],
						ux_arm: variant.split(".")[1],
					}
				: {}),
		});
	} catch {
		// Optional analytics must never prevent the app link from opening.
	}
}

/** One impression per mounted placement after 50% is visible for one second. */
export function observeMiniappEntry(
	element: HTMLElement,
	placement: MiniappPlacement,
	variant = "",
) {
	return observeEntry(element, () =>
		recordMiniappEntry("miniapp_banner_viewed", placement, "", variant),
	);
}
