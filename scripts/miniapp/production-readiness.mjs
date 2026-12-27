import { readFileSync } from "node:fs";
import path from "node:path";

const FEATURES = [
	"custom",
	"report",
	"attendance_restore",
	"generation_continue",
];
// Keep the reviewed amounts in sync with promotion_test.rs. The server
// charges the campaign's own budget and enforces a count cap only if set.
const REWARDS = { daily: 1, weekly: 10 };
const PENDING_REVIEW_MS = 10 * 60_000;
const PROMOTION_CAPABILITIES = [
	"promotion.prepare.v2",
	"promotion.execute.v2",
	"promotion.status.v2",
	"promotion.anonymous-recipient",
];
const WEEK = 7 * 86_400_000;
const split = (value = "") =>
	value
		.split(",")
		.map((v) => v.trim())
		.filter(Boolean);
const liveCode = (value) =>
	typeof value === "string" && /^[A-Z0-9]{26}$/.test(value);
const liveAd = (value) =>
	typeof value === "string" && /^ait\.(?:v2\.)?live\.[a-zA-Z0-9]+$/.test(value);

// This report deliberately contains no credentials, identities, or provider payloads.
export function inspectProduction(snapshot, now = Date.now(), phase = "live") {
	if (!["test", "live"].includes(phase)) throw new Error("Invalid phase");
	const checks = [];
	const check = (code, ok, scope = phase) => {
		if (scope === phase) checks.push({ code, ok: Boolean(ok) });
		return Boolean(ok);
	};
	const test = (code, ok) => check(code, ok, "test");
	const live = (code, ok) => check(code, ok, "live");
	const runtimeReady = [
		check("miniapp_enabled", snapshot.enabled),
		check("development_bypasses_disabled", !snapshot.developmentEnabled),
		check("identity_keys_configured", snapshot.keysReady),
		check("private_proxy_forward_health", snapshot.proxyReady),
	].every(Boolean);
	const placementIds = FEATURES.flatMap((feature) => {
		const p = snapshot.placements.find((p) => p.placement === feature);
		return feature === "attendance_restore"
			? [p?.rewarded_group_id]
			: [p?.rewarded_group_id, p?.interstitial_group_id];
	});
	const restore = snapshot.placements.find(
		(p) => p.placement === "attendance_restore",
	);
	const adIds = [
		snapshot.card,
		snapshot.inline,
		...snapshot.feed,
		...placementIds,
	];
	const configuredAdIds = adIds.filter(
		(id) => typeof id === "string" && id.trim(),
	);
	const adsConfigured = [
		live(
			"all_live_ad_groups_configured",
			snapshot.feed.length >= 3 && adIds.every(liveAd),
		),
		live(
			"ad_groups_are_distinct",
			new Set(configuredAdIds).size === configuredAdIds.length,
		),
		live(
			"ad_placements_enabled",
			FEATURES.every((feature) =>
				snapshot.placements.some(
					(p) => p.placement === feature && p.enabled === 1,
				),
			),
		),
		live(
			"attendance_restore_rewarded_only",
			liveAd(restore?.rewarded_group_id) &&
				restore?.interstitial_group_id === null &&
				restore?.rewarded_weight === 100,
		),
	].every(Boolean);
	const proxySupportsPromotions = check(
		"promotion_proxy_capabilities",
		snapshot.promotionProxyReady,
	);
	const until = snapshot.test.until;
	const testAccessValid = [
		test("verified_test_account_available", snapshot.test.allowedProfiles > 0),
		test(
			"test_window_valid",
			Number.isSafeInteger(until) && until > now && until - now <= WEEK,
		),
	].every(Boolean);
	const promotions = {};
	let campaignsConfigured = true;
	let promotionsVerified = proxySupportsPromotions;
	let testCodesValid = true;
	for (const [kind, amount] of Object.entries(REWARDS)) {
		const candidates = snapshot.campaigns.filter(
			(c) =>
				c.feature_key === `ait_lotto_attendance_${kind}` &&
				Number.isSafeInteger(c.starts_at) &&
				Number.isSafeInteger(c.ends_at) &&
				c.starts_at <= now &&
				now < c.ends_at,
		);
		// Same active-window and ordering as engagement::active_campaign.
		// A replacement draft may be under test while the current campaign runs.
		const campaign = candidates.find((c) => c.status === "ACTIVE");
		const target = candidates.find(
			(c) =>
				["DRAFT", "ACTIVE"].includes(c.status) &&
				snapshot.test.codes[kind] === `TEST_${c.provider_promotion_code}`,
		);
		const valid = (c) =>
			c?.provider === "TOSS" &&
			liveCode(c.provider_promotion_code) &&
			c.reward_amount === amount &&
			Number.isSafeInteger(c.budget_limit_amount) &&
			c.budget_limit_amount >= amount &&
			(c.max_grant_count === null ||
				(Number.isSafeInteger(c.max_grant_count) && c.max_grant_count > 0));
		const testConfigured = test(
			`${kind}_test_code_matches_campaign`,
			valid(target),
		);
		testCodesValid = testConfigured && testCodesValid;
		const configured = live(`${kind}_campaign_configured`, valid(campaign));
		campaignsConfigured =
			(phase === "test" ? testConfigured : configured) && campaignsConfigured;
		const active = live(
			`${kind}_campaign_active_with_budget`,
			configured &&
				Number.isSafeInteger(campaign.reserved_amount) &&
				campaign.reserved_amount >= 0 &&
				Number.isSafeInteger(campaign.grant_count) &&
				campaign.grant_count >= 0 &&
				campaign.reserved_amount + amount <= campaign.budget_limit_amount &&
				(campaign.max_grant_count === null ||
					campaign.grant_count < campaign.max_grant_count),
		);
		const receiptFor = (c) =>
			c &&
			snapshot.receipts.find(
				(r) =>
					r.code === `TEST_${c.provider_promotion_code}` && r.amount === amount,
			);
		// A verified test can establish initial readiness. Once live, confirmed
		// grants for this exact campaign are independent evidence of payment.
		const tested = receiptFor(campaign)?.successes > 0;
		const proven = live(
			`${kind}_grant_confirmed`,
			configured && (tested || campaign.confirmed > 0),
		);
		const healthy = live(
			`${kind}_live_ledger_healthy`,
			configured &&
				campaign.failed === 0 &&
				// Reservations can outlive account deletion. Only check the lower bound.
				campaign.grant_count >= campaign.confirmed &&
				campaign.reserved_amount >= campaign.confirmed * amount &&
				campaign.records === campaign.confirmed + campaign.pending &&
				(campaign.pending === 0 ||
					(Number.isSafeInteger(campaign.oldest_pending_at) &&
						now - campaign.oldest_pending_at <= PENDING_REVIEW_MS)),
		);
		promotionsVerified = active && proven && healthy && promotionsVerified;
		const selected = phase === "test" ? target : campaign;
		if (selected) {
			const receipt = receiptFor(selected);
			promotions[kind] = {
				amount: selected.reward_amount,
				remainingLocalBudget: Math.max(
					0,
					selected.budget_limit_amount - selected.reserved_amount,
				),
				confirmed: selected.confirmed,
				pending: selected.pending,
				failed: selected.failed,
				unverified:
					selected.records -
					selected.confirmed -
					selected.pending -
					selected.failed,
				testLedger: {
					confirmed: receipt?.successes ?? 0,
					pending: receipt?.pending ?? 0,
				},
			};
		}
	}
	const testAccessRemoved = live(
		"temporary_test_access_removed",
		!snapshot.test.configured && !snapshot.test.until,
	);
	const promotionsEnabled = live(
		"live_promotions_enabled",
		snapshot.promotionsEnabled,
	);
	return {
		phase,
		runtimeReady,
		adsConfigured,
		campaignsConfigured,
		readyForPromotionTest:
			runtimeReady &&
			proxySupportsPromotions &&
			testAccessValid &&
			testCodesValid,
		readyForLiveServer:
			runtimeReady &&
			adsConfigured &&
			promotionsVerified &&
			promotionsEnabled &&
			testAccessRemoved,
		verifiedProfiles: snapshot.profiles,
		promotions,
		checks,
		consoleChecksRequired: [
			"ad_group_serving_status",
			phase === "test" ? "promotion_test_status" : "promotion_serving_status",
			"app_review",
		],
	};
}

/** @param {(url: URL, options: RequestInit) => Promise<Response>} [fetcher] */
export async function collectProduction(depot, fetcher = fetch) {
	const settings = JSON.parse(
		readFileSync(path.join(depot, "runtime/settings.json"), "utf8"),
	);
	const { Database } = await import("bun:sqlite");
	const db = new Database(path.join(depot, "data/main.db"), {
		readonly: true,
		create: false,
	});
	try {
		// Read campaign limits, reservations and outcomes from the same snapshot.
		db.exec("BEGIN");
		const testers = split(settings.AIT_PROMOTION_TEST_USER_IDS);
		let allowedProfiles = 0;
		const testerQuery = db.query(
			"SELECT count(*) AS count FROM ait_lotto_profiles WHERE user_id=? AND disabled=0 AND anonymous_key_sealed IS NOT NULL",
		);
		for (const id of new Set(testers)) {
			if (
				/^[A-Za-z0-9_-]{22}$/.test(id) &&
				Buffer.from(id, "base64url").toString("base64url") === id
			)
				allowedProfiles += testerQuery.get(Buffer.from(id, "base64url")).count;
		}
		const snapshot = {
			enabled: settings.AIT_ENABLED === "true",
			developmentEnabled: [
				"AIT_LOCAL_PREVIEW",
				"AIT_ALLOW_DEV_IDENTITY",
				"AIT_TEST_ADS",
			].some((k) => settings[k] === "true"),
			keysReady: [
				"AIT_IDENTITY_HMAC_SECRET",
				"AIT_IDENTITY_ENCRYPTION_KEY",
				"TRAILBASE_AUTH_PASSWORD_SECRET",
			].every((k) => Boolean(settings[k]?.trim())),
			promotionsEnabled: settings.AIT_PROMOTIONS_ENABLED === "true",
			proxyReady: false,
			promotionProxyReady: false,
			card: settings.AIT_BANNER_CARD_GROUP_ID,
			inline:
				settings.AIT_BANNER_INLINE_GROUP_ID || settings.AIT_BANNER_GROUP_ID,
			feed: split(settings.AIT_FEED_INLINE_GROUP_IDS).slice(0, 20),
			placements: db
				.query(
					"SELECT placement,enabled,rewarded_group_id,interstitial_group_id,rewarded_weight FROM ait_lotto_ad_placements",
				)
				.all(),
			profiles: db
				.query(
					"SELECT count(*) AS count FROM ait_lotto_profiles WHERE disabled=0 AND anonymous_key_sealed IS NOT NULL",
				)
				.get().count,
			test: {
				allowedProfiles,
				configured:
					testers.length > 0 ||
					Boolean(settings.AIT_PROMOTION_TEST_UNTIL?.trim()),
				until: Number(settings.AIT_PROMOTION_TEST_UNTIL || 0),
				codes: {
					daily: settings.AIT_PROMOTION_TEST_DAILY_CODE,
					weekly: settings.AIT_PROMOTION_TEST_WEEKLY_CODE,
				},
			},
			campaigns: db
				.query(
					`SELECT c.feature_key,c.provider,c.provider_promotion_code,c.reward_amount,c.status,
						c.starts_at,c.ends_at,c.budget_limit_amount,c.max_grant_count,
						coalesce(u.reserved_amount,0) AS reserved_amount,coalesce(u.grant_count,0) AS grant_count,
						count(l.id) AS records,
						count(DISTINCT trim(l.provider_transaction_key)) FILTER (
							WHERE l.status='success' AND l.provider='TOSS' AND l.provider_status='GRANTED'
								AND l.reward_amount=c.reward_amount AND length(trim(l.provider_transaction_key))>0
								AND (l.protocol IS NULL OR l.execution_started_at IS NOT NULL)
								AND (e.id IS NULL OR (e.campaign_id=c.id AND e.provider_promotion_code=c.provider_promotion_code
									AND e.reward_amount=c.reward_amount AND e.user_id=l.user_id))
						) AS confirmed,
						count(*) FILTER (WHERE l.status='pending') AS pending,
						min(l.created_at) FILTER (WHERE l.status='pending') AS oldest_pending_at,
						count(*) FILTER (WHERE l.status='failed') AS failed
					FROM promotion_campaigns c
					LEFT JOIN ait_lotto_promotion_usage u ON u.campaign_id=c.id
					LEFT JOIN promotion_reward_ledger l ON l.campaign_id=c.id AND l.source_type=c.feature_key
					LEFT JOIN promotion_reward_eligibilities e ON e.claim_ledger_id=l.id
					WHERE c.feature_key IN ('ait_lotto_attendance_daily','ait_lotto_attendance_weekly')
					GROUP BY c.id ORDER BY c.starts_at DESC,c.id DESC`,
				)
				.all(),
			receipts: db
				.query(
					`SELECT source_id AS code,reward_amount AS amount,
						count(*) FILTER (WHERE status='success' AND provider_status='GRANTED'
							AND length(trim(provider_transaction_key))>0) AS successes,
						count(*) FILTER (WHERE status='pending') AS pending
					FROM promotion_reward_ledger
					WHERE source_type='ait_lotto_promotion_test' AND provider='TOSS' AND campaign_id IS NULL
					GROUP BY source_id,reward_amount`,
				)
				.all(),
		};
		db.exec("ROLLBACK");
		if (settings.MTLS_PROXY_URL && settings.MTLS_PROXY_TOKEN) {
			try {
				const url = new URL(settings.MTLS_PROXY_URL);
				// Never send the private bearer token to an arbitrary configured host or redirect.
				if (
					url.origin === "http://645-live-toss-mtls:8787" &&
					!url.username &&
					!url.password &&
					url.pathname === "/" &&
					!url.search &&
					!url.hash
				) {
					const response = await fetcher(
						new URL("/internal/apps-in-toss/health", url),
						{
							headers: { authorization: `Bearer ${settings.MTLS_PROXY_TOKEN}` },
							redirect: "error",
							signal: AbortSignal.timeout(5000),
						},
					);
					const body = await response.json();
					snapshot.proxyReady =
						response.ok && body.ok === true && body.mode === "forward";
					snapshot.promotionProxyReady =
						snapshot.proxyReady &&
						Array.isArray(body.kit?.capabilities) &&
						PROMOTION_CAPABILITIES.every((capability) =>
							body.kit.capabilities.includes(capability),
						);
				}
			} catch {
				/* An unavailable proxy is reported without exposing error payloads. */
			}
		}
		return snapshot;
	} finally {
		db.close();
	}
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	if (args.includes("--help")) {
		console.log(
			"bun production-readiness.mjs [--depot /app/traildepot] [--require test|live]\nRead-only local ledger and proxy checks (live by default). --require test inspects temporary tester access. No grants, configuration changes, or credentials in output. Verify provider balances, serving status and app review separately.",
		);
	} else {
		try {
			const options = new Map();
			for (let i = 0; i < args.length; i += 2) {
				if (!["--depot", "--require"].includes(args[i]) || !args[i + 1])
					throw new Error("Invalid arguments");
				options.set(args[i], args[i + 1]);
			}
			const required = options.get("--require");
			if (required && !["test", "live"].includes(required))
				throw new Error("Invalid phase");
			const report = inspectProduction(
				await collectProduction(
					options.get("--depot") ||
						process.env.TRAILDEPOT_PATH ||
						"/app/traildepot",
				),
				Date.now(),
				required ?? "live",
			);
			console.log(JSON.stringify(report, null, 2));
			if (
				required &&
				!report[
					required === "test" ? "readyForPromotionTest" : "readyForLiveServer"
				]
			)
				process.exitCode = 2;
		} catch {
			console.error(
				JSON.stringify({
					error: "READINESS_CHECK_FAILED",
					hint: "Check arguments, depot access, and applied miniapp migrations. Use --help for usage.",
				}),
			);
			process.exitCode = 2;
		}
	}
}
