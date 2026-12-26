import { expect, test } from "bun:test";
import { createAdTelemetry } from "./ad-telemetry";
import { createProductTelemetry } from "./product-telemetry";

test("product and journey events can be joined within one document without an account ID", () => {
	const sessions: Array<string | undefined> = [];
	createProductTelemetry(
		(event) => {
			sessions.push(event.params.session_id);
		},
		"test",
		"entry-session",
	)("app_opened");
	createAdTelemetry(
		(event) => {
			sessions.push(event.params.session_id);
		},
		"test",
		"entry-session",
	).track("journey_entered", { placement: "app_journey" });
	expect(sessions).toEqual(["entry-session", "entry-session"]);
});

test("UX attribution is limited to experiment events and whitelisted fields", () => {
	const events: unknown[] = [];
	const track = createProductTelemetry((event) => events.push(event), "1.8.0");
	const labels = {
		ux_cohort: "2026-12-27",
		ux_experiment: "first_save_split_v1",
		ux_arm: "treatment",
		ux_cadence: "short",
		elapsed_ms: 101,
		ux_primary: 1,
	} as const;
	const input = { ...labels, round: 99, principal: "private", numbers: [7] };
	track("ux_outcome", "first_saved", undefined, input);
	track("combination_saved", "first_save", undefined, input);
	expect(events).toEqual([
		{
			log_name: "lotto_ux_outcome",
			log_type: "event",
			params: { ...labels, app_version: "1.8.0", source: "first_saved" },
		},
		{
			log_name: "lotto_combination_saved",
			log_type: "event",
			params: { app_version: "1.8.0", source: "first_save" },
		},
	]);
});

test("funnel telemetry contains only event and bounded source, and cannot break actions", async () => {
	const events: unknown[] = [];
	const track = createProductTelemetry((event) => events.push(event));
	track("combination_saved", "first_save");
	expect(events).toEqual([
		{
			log_name: "lotto_combination_saved",
			log_type: "event",
			params: { source: "first_save", app_version: "unknown" },
		},
	]);
	expect(() =>
		createProductTelemetry(() => {
			throw new Error("native unavailable");
		})("generation_started"),
	).not.toThrow();
	createProductTelemetry(() => Promise.reject(new Error("offline")))(
		"generation_succeeded",
	);
	await Promise.resolve();
});

test("release comparisons retain only bounded version and source metadata", () => {
	const events: unknown[] = [];
	const track = createProductTelemetry((event) => events.push(event), "1.4.4");
	track("insights_detail_viewed", "ranking");
	expect(events).toEqual([
		{
			log_name: "lotto_insights_detail_viewed",
			log_type: "event",
			params: { source: "ranking", app_version: "1.4.4" },
		},
	]);
});
