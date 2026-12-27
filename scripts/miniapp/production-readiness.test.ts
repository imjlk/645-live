import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	collectProduction,
	inspectProduction,
} from "./production-readiness.mjs";

const now = 1_800_000_000_000;
const daily = "1".padStart(26, "0");
const weekly = "2".padStart(26, "0");
const ad = (id: number) => `ait.v2.live.${id.toString(16).padStart(16, "0")}`;
function row<T>(rows: T[], index: number) {
	const item = rows[index];
	if (item === undefined) throw new Error("Missing fixture row");
	return item;
}

function campaign(kind: string, code: string, amount: number) {
	return {
		feature_key: `ait_lotto_attendance_${kind}`,
		provider: "TOSS",
		provider_promotion_code: code,
		reward_amount: amount,
		status: "ACTIVE",
		starts_at: now - 1000,
		ends_at: now + 1000,
		budget_limit_amount: 5000,
		max_grant_count: (5000 / amount) as number | null,
		reserved_amount: 0,
		grant_count: 0,
		records: 0,
		confirmed: 0,
		failed: 0,
		pending: 0,
		oldest_pending_at: null as number | null,
	};
}

function ready() {
	return {
		enabled: true,
		developmentEnabled: false,
		keysReady: true,
		proxyReady: true,
		promotionProxyReady: true,
		promotionsEnabled: true,
		profiles: 1,
		card: ad(1),
		inline: ad(2),
		feed: [ad(3), ad(4), ad(5)],
		placements: [
			"custom",
			"report",
			"attendance_restore",
			"generation_continue",
		].map((placement, i) => ({
			placement,
			enabled: 1,
			rewarded_group_id: ad(6 + i * 2),
			interstitial_group_id:
				placement === "attendance_restore" ? null : ad(7 + i * 2),
			rewarded_weight: placement === "attendance_restore" ? 100 : 50,
		})),
		test: {
			configured: false,
			until: 0,
			allowedProfiles: 0,
			codes: { daily: `TEST_${daily}`, weekly: `TEST_${weekly}` },
		},
		campaigns: [campaign("daily", daily, 1), campaign("weekly", weekly, 10)],
		receipts: [
			{ code: `TEST_${daily}`, amount: 1, successes: 1, pending: 0 },
			{ code: `TEST_${weekly}`, amount: 10, successes: 1, pending: 0 },
		],
	};
}

test("before any live grants, both tests, available budget and test cleanup are required", () => {
	expect(inspectProduction(ready(), now).readyForLiveServer).toBe(true);
	for (const mutate of [
		(s: ReturnType<typeof ready>) => {
			row(s.receipts, 1).code = "TEST_OLD_CAMPAIGN";
		},
		(s: ReturnType<typeof ready>) => {
			row(s.receipts, 1).amount = 1;
		},
		(s: ReturnType<typeof ready>) => {
			row(s.campaigns, 1).reserved_amount = 4991;
		},
		(s: ReturnType<typeof ready>) => {
			row(s.campaigns, 1).grant_count = 500;
		},
		(s: ReturnType<typeof ready>) => {
			row(s.campaigns, 1).ends_at = now;
		},
		(s: ReturnType<typeof ready>) => {
			s.test.configured = true;
		},
		(s: ReturnType<typeof ready>) => {
			s.developmentEnabled = true;
		},
		(s: ReturnType<typeof ready>) => {
			s.proxyReady = false;
		},
		(s: ReturnType<typeof ready>) => {
			s.promotionProxyReady = false;
		},
		(s: ReturnType<typeof ready>) => {
			const restore = s.placements.find(
				(p) => p.placement === "attendance_restore",
			);
			if (!restore) throw new Error("restore placement missing from fixture");
			restore.interstitial_group_id = ad(20);
		},
		(s: ReturnType<typeof ready>) => {
			const restore = s.placements.find(
				(p) => p.placement === "attendance_restore",
			);
			if (!restore) throw new Error("restore placement missing from fixture");
			restore.rewarded_weight = 50;
		},
	]) {
		const snapshot = ready();
		mutate(snapshot);
		expect(inspectProduction(snapshot, now).readyForLiveServer).toBe(false);
	}
	const lastGrant = ready();
	row(lastGrant.campaigns, 1).reserved_amount = 4990;
	expect(inspectProduction(lastGrant, now).readyForLiveServer).toBe(true);
});

function running() {
	const snapshot = ready();
	snapshot.test.codes = { daily: "", weekly: "" };
	snapshot.receipts = [];
	for (const c of snapshot.campaigns) {
		c.max_grant_count = null;
		c.reserved_amount = c.reward_amount;
		c.grant_count = c.records = c.confirmed = 1;
	}
	return snapshot;
}

test("running campaigns use their own live grants with no test credentials or count cap", () => {
	const s = running();
	const live = inspectProduction(s, now);
	expect(live.readyForLiveServer).toBe(true);
	expect(live.readyForPromotionTest).toBe(false);
	expect(live.checks.filter((c) => !c.ok)).toEqual([]);
	expect(live.promotions).toMatchObject({
		weekly: {
			amount: 10,
			confirmed: 1,
			remainingLocalBudget: 4990,
			testLedger: { confirmed: 0, pending: 0 },
		},
	});
	const disabled = inspectProduction(s, now, "test");
	expect(disabled.checks.filter((c) => !c.ok).map((c) => c.code)).toEqual([
		"verified_test_account_available",
		"test_window_valid",
		"daily_test_code_matches_campaign",
		"weekly_test_code_matches_campaign",
	]);
	const w = row(s.campaigns, 1);
	w.budget_limit_amount = 20;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(true);
	w.budget_limit_amount = 19;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
	w.budget_limit_amount = 20;
	w.max_grant_count = 1;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
});

test("a confirmed grant never hides failed, unverified or overdue live requests", () => {
	const s = running();
	const c = row(s.campaigns, 0);
	c.records++;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
	c.failed = 1;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
	c.failed = 0;
	c.pending = 1;
	c.oldest_pending_at = now - 600000;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(true);
	c.oldest_pending_at--;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
	c.oldest_pending_at = now;
	c.records = c.pending;
	c.confirmed = 0;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
});

test("live proof requires matching usage and keeps test-only pending receipts separate", () => {
	const s = running();
	const dailyCampaign = row(s.campaigns, 0);
	dailyCampaign.reserved_amount = 0;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
	dailyCampaign.reserved_amount = 2;
	dailyCampaign.grant_count = 2;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(true);
	dailyCampaign.records = dailyCampaign.confirmed = 0;
	s.receipts = [{ code: `TEST_${daily}`, amount: 1, successes: 0, pending: 1 }];
	const report = inspectProduction(s, now);
	expect(report.promotions).toMatchObject({
		daily: { testLedger: { pending: 1 } },
	});
	expect(report.readyForLiveServer).toBe(false);
});

test("only the current campaign counts, including when testing its replacement", () => {
	const s = running();
	const current = row(s.campaigns, 1);
	const replacement = "3".padStart(26, "0");
	const draft = {
		...current,
		provider_promotion_code: replacement,
		status: "DRAFT",
		confirmed: 0,
		records: 0,
	};
	s.campaigns.unshift(draft);
	s.campaigns.unshift({
		...current,
		status: "ENDED",
		failed: 1,
		records: 2,
		reward_amount: 50,
	});
	expect(inspectProduction(s, now).readyForLiveServer).toBe(true);
	s.test = {
		allowedProfiles: 1,
		configured: true,
		until: now + 1000,
		codes: { daily: `TEST_${daily}`, weekly: `TEST_${replacement}` },
	};
	const report = inspectProduction(s, now, "test");
	expect(report.readyForPromotionTest).toBe(true);
	expect(report.readyForLiveServer).toBe(false);
	expect(report.checks.filter((c) => !c.ok)).toEqual([]);
	expect(report.promotions).toMatchObject({ weekly: { confirmed: 0 } });
	s.test.configured = false;
	s.test.until = 0;
	draft.status = "ACTIVE";
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
	draft.status = "PAUSED";
	current.reward_amount = 50;
	expect(inspectProduction(s, now).readyForLiveServer).toBe(false);
});

test("test readiness is bounded to the matching campaigns and a verified account", () => {
	const snapshot = ready();
	snapshot.promotionsEnabled = false;
	snapshot.campaigns.forEach((c) => {
		c.status = "DRAFT";
	});
	snapshot.test = {
		...snapshot.test,
		configured: true,
		allowedProfiles: 1,
		until: now + 7 * 86_400_000,
	};
	expect(inspectProduction(snapshot, now).readyForPromotionTest).toBe(true);
	expect(inspectProduction(snapshot, now).readyForLiveServer).toBe(false);
	for (const until of [now, now + 7 * 86_400_000 + 1, Number.NaN]) {
		expect(
			inspectProduction({ ...snapshot, test: { ...snapshot.test, until } }, now)
				.readyForPromotionTest,
		).toBe(false);
	}
	snapshot.test.codes.weekly = `TEST_${daily}`;
	expect(inspectProduction(snapshot, now).readyForPromotionTest).toBe(false);
});

test("repeated and test advertisement groups cannot pass the rotation checks", () => {
	const snapshot = ready();
	snapshot.feed[1] = snapshot.inline;
	expect(inspectProduction(snapshot, now).adsConfigured).toBe(false);
	snapshot.feed[1] = "ait-ad-test-banner-id";
	expect(inspectProduction(snapshot, now).adsConfigured).toBe(false);
});

test("collector reads real SQLite without writes and omits secrets and identifiers", async () => {
	const depot = mkdtempSync(path.join(tmpdir(), "645-readiness-"));
	const secret = "secret-canary-never-output";
	const userId = Buffer.alloc(16, 7);
	try {
		mkdirSync(path.join(depot, "data"));
		mkdirSync(path.join(depot, "runtime"));
		const settings = {
			AIT_ENABLED: "true",
			AIT_IDENTITY_HMAC_SECRET: secret,
			AIT_IDENTITY_ENCRYPTION_KEY: secret,
			TRAILBASE_AUTH_PASSWORD_SECRET: secret,
			MTLS_PROXY_TOKEN: secret,
			MTLS_PROXY_URL: "http://645-live-toss-mtls:8787",
			AIT_PROMOTION_TEST_USER_IDS: userId.toString("base64url"),
		};
		const settingsFile = path.join(depot, "runtime/settings.json");
		writeFileSync(settingsFile, JSON.stringify(settings));
		await expect(collectProduction(depot)).rejects.toThrow();
		expect(existsSync(path.join(depot, "data/main.db"))).toBe(false);
		const db = new Database(path.join(depot, "data/main.db"));
		db.exec(
			"CREATE TABLE ait_lotto_profiles(user_id BLOB, disabled INTEGER, anonymous_key_sealed TEXT); CREATE TABLE ait_lotto_ad_placements(placement TEXT,enabled INTEGER,rewarded_group_id TEXT,interstitial_group_id TEXT,rewarded_weight INTEGER); CREATE TABLE promotion_campaigns(id TEXT,feature_key TEXT,provider TEXT,provider_promotion_code TEXT,reward_amount INTEGER,status TEXT,starts_at INTEGER,ends_at INTEGER,budget_limit_amount INTEGER,max_grant_count INTEGER); CREATE TABLE ait_lotto_promotion_usage(campaign_id TEXT,reserved_amount INTEGER,grant_count INTEGER); CREATE TABLE promotion_reward_ledger(id INTEGER PRIMARY KEY,user_id BLOB,campaign_id TEXT,source_type TEXT,source_id TEXT,reward_amount INTEGER,status TEXT,provider TEXT,provider_status TEXT,provider_transaction_key TEXT,created_at INTEGER,protocol TEXT,execution_started_at INTEGER); CREATE TABLE promotion_reward_eligibilities(id TEXT,claim_ledger_id INTEGER,campaign_id TEXT,provider_promotion_code TEXT,reward_amount INTEGER,user_id BLOB);",
		);
		db.query("INSERT INTO ait_lotto_profiles VALUES(?,0,?)").run(
			userId,
			secret,
		);
		for (const [status, providerStatus] of [
			["pending", "GRANTED"],
			["recorded", "GRANTED"],
			["success", "PENDING"],
			["success", "GRANTED"],
		] as const)
			db.query(
				"INSERT INTO promotion_reward_ledger(source_type,source_id,reward_amount,status,provider,provider_status,provider_transaction_key) VALUES('ait_lotto_promotion_test',?,1,?,'TOSS',?,?)",
			).run(`TEST_${daily}`, status, providerStatus, secret);
		db.query(
			"INSERT INTO promotion_reward_ledger(source_type,source_id,reward_amount,status,provider,provider_status,provider_transaction_key) VALUES('ait_lotto_promotion_test',?,1,'success','TOSS','GRANTED','')",
		).run(`TEST_${daily}`);
		db.query(`INSERT INTO promotion_campaigns VALUES
			('current','ait_lotto_attendance_daily','TOSS',?,1,'ACTIVE',?, ?,5000,NULL),
			('old','ait_lotto_attendance_daily','TOSS',?,1,'ENDED',0,1,5000,5000)`).run(
			daily,
			now - 1,
			now + 1,
			weekly,
		);
		db.exec(`INSERT INTO promotion_reward_ledger(id,user_id,campaign_id,source_type,reward_amount,status,provider,provider_status,provider_transaction_key,protocol,execution_started_at,created_at)
			VALUES
			(10,x'01','current','ait_lotto_attendance_daily',1,'success','TOSS','GRANTED','current-key','three-step',1,1),
			(11,x'01','current','ait_lotto_attendance_daily',1,'success','TOSS','GRANTED','current-key','three-step',1,1),
			(12,x'01','current','ait_lotto_attendance_daily',1,'success','TOSS','PENDING','bad-status','three-step',1,1),
			(13,x'01','current','ait_lotto_attendance_daily',1,'success','TOSS','GRANTED','  ','three-step',1,1),
			(14,x'01','current','ait_lotto_attendance_daily',2,'success','TOSS','GRANTED','bad-amount','three-step',1,1),
			(15,x'01','current','ait_lotto_attendance_daily',1,'success','TOSS','GRANTED','mismatch','three-step',1,1),
			(16,x'01','current','ait_lotto_attendance_daily',1,'success','TOSS','GRANTED','not-executed','three-step',NULL,1),
			(17,x'01','current','ait_lotto_attendance_daily',1,'pending','TOSS','PENDING','pending','three-step',1,10),
			(18,x'01','current','ait_lotto_attendance_daily',1,'failed','TOSS','FAILED','failed','three-step',1,3),
			(19,x'01','old','ait_lotto_attendance_daily',1,'success','TOSS','GRANTED','old-key',NULL,NULL,1),
			(20,x'01','current','ait_lotto_attendance_weekly',1,'success','TOSS','GRANTED','wrong-kind','three-step',1,1);
			INSERT INTO promotion_reward_eligibilities VALUES('e',15,'current','different-code',1,x'01');`);
		db.close();
		const before = readFileSync(path.join(depot, "data/main.db"));
		let calls = 0;
		const fetcher = async (_url: URL, options: RequestInit) => {
			calls++;
			expect(options.redirect).toBe("error");
			return Response.json({ ok: true, mode: "forward", privateValue: secret });
		};
		const snapshot = await collectProduction(depot, fetcher);
		expect(snapshot.test.allowedProfiles).toBe(1);
		expect(snapshot.proxyReady).toBe(true);
		expect(snapshot.promotionProxyReady).toBe(false);
		expect(snapshot.receipts).toEqual([
			{ code: `TEST_${daily}`, amount: 1, successes: 1, pending: 1 },
		]);
		expect(snapshot.campaigns[0]).toMatchObject({
			records: 9,
			confirmed: 1,
			pending: 1,
			failed: 1,
			oldest_pending_at: 10,
		});
		const report = inspectProduction(snapshot, now);
		expect(report.promotions).toMatchObject({
			daily: {
				confirmed: 1,
				unverified: 6,
				testLedger: { pending: 1, confirmed: 1 },
			},
		});
		expect(JSON.stringify(report)).not.toContain(daily);
		expect(JSON.stringify(report)).not.toContain("current-key");
		expect(JSON.stringify(snapshot)).not.toContain(secret);
		expect(JSON.stringify(snapshot)).not.toContain(
			userId.toString("base64url"),
		);
		const capable = await collectProduction(depot, async () =>
			Response.json({
				ok: true,
				mode: "forward",
				kit: {
					capabilities: [
						"promotion.prepare.v2",
						"promotion.execute.v2",
						"promotion.status.v2",
						"promotion.anonymous-recipient",
					],
				},
			}),
		);
		expect(capable.promotionProxyReady).toBe(true);
		expect(readFileSync(path.join(depot, "data/main.db"))).toEqual(before);
		writeFileSync(
			settingsFile,
			JSON.stringify({
				...settings,
				MTLS_PROXY_URL: "https://unexpected.example",
			}),
		);
		expect((await collectProduction(depot, fetcher)).proxyReady).toBe(false);
		expect(calls).toBe(1);
	} finally {
		rmSync(depot, { recursive: true, force: true });
	}
});
