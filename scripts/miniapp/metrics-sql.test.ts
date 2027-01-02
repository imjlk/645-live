import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
test("saved metrics SQL separates mature conversion windows and counts each paid ledger row once", () => {
	const db = new Database(":memory:");
	db.exec("ATTACH DATABASE ':memory:' AS analytics");
	db.exec(
		readFileSync(
			join(
				root,
				"services/trailbase/traildepot/migrations/analytics/U1793318400__generation_metrics.sql",
			),
			"utf8",
		)
			.replaceAll("IF NOT EXISTS events", "IF NOT EXISTS analytics.events")
			.replaceAll(
				"INDEX IF NOT EXISTS idx_",
				"INDEX IF NOT EXISTS analytics.idx_",
			),
	);
	db.exec(
		"CREATE TABLE promotion_reward_ledger(user_id BLOB,status TEXT,reward_amount INTEGER,requested_at INTEGER,granted_at INTEGER)",
	);
	const at = Date.now() - 600000;
	const insert = db.prepare(
		"INSERT INTO analytics.events(name,source,user_id,client_at,server_at,props_json) VALUES(?,'short',x'01',?,?,?)",
	);
	const props = JSON.stringify({
		policy: "generation-cadence-v2/short:device:1-3:2-8",
		session_id: "s",
		flow_id: "f",
		app_version: "1.6.0",
	});
	for (const name of [
		"experiment_exposed",
		"cta_viewed",
		"requested",
		"shown",
		"completed",
		"generation_completed",
	])
		insert.run(name, at, at, props);
	db.exec(
		`INSERT INTO promotion_reward_ledger VALUES(x'01','success',3,${at + 1000},${at + 1000}),(x'01','success',1,${at + 2000},NULL),(x'01','success',50,${at - 1000},${at + 1000}),(x'01','pending',99,${at + 1000},NULL)`,
	);
	const query = (name: string) =>
		db
			.query(readFileSync(join(root, "services/trailbase/sql", name), "utf8"))
			.all() as Record<string, unknown>[];
	const funnel = query("11-generation-ab-funnel.sql")[0];
	expect(funnel.평가가능_CTA수).toBe(1);
	expect(funnel.오분내_생성미완료율).toBe(0);
	expect(funnel.표시대비_완료율).toBe(100);
	expect(query("12-generation-ab-retention.sql")[0].D1_재방문율).toBeNull();
	// Successful three-step payouts may have no provider-supplied granted_at.
	// A request made before enrollment stays outside this cohort even if paid later.
	const cost = query("13-generation-ab-cost.sql")[0];
	expect(cost.지급성공금액).toBe(4);
	expect(cost.지급성공건수).toBe(2);

	// A quick tap can occur before the viewport's one-second impression fires.
	db.exec("DELETE FROM analytics.events WHERE name='cta_viewed'");
	const immediate = query("11-generation-ab-funnel.sql")[0];
	expect(immediate.평가가능_CTA수).toBe(1);
	expect(immediate.광고완료수).toBe(1);
	expect(immediate.오분내_생성미완료율).toBe(0);
	db.exec("UPDATE analytics.events SET client_at=unixepoch('now')*1000");
	expect(query("11-generation-ab-funnel.sql")[0].평가가능_CTA수).toBe(0);
	// Preserve legacy cohorts, but stop cost attribution at the next phase.
	db.exec(`UPDATE analytics.events SET client_at=${at}`);
	const nextProps = JSON.stringify({
		...JSON.parse(props),
		policy: "generation-cadence-v3/short:device:1-3:2-8",
		app_version: "1.7.0",
	});
	insert.run("experiment_exposed", at + 3000, at + 3000, nextProps);
	db.exec(
		`INSERT INTO promotion_reward_ledger VALUES(x'01','success',2,${at + 4000},NULL)`,
	);
	const phased = query("13-generation-ab-cost.sql");
	expect(phased.map((row) => [row.실험, row.지급성공금액])).toEqual([
		["generation-cadence-v2", 4],
		["generation-cadence-v3", 2],
	]);
	expect(
		query("11-generation-ab-funnel.sql").find(
			(row) => row.실험 === "generation-cadence-v3",
		)?.평가가능_CTA수,
	).toBe(0);
	db.exec(
		"CREATE TABLE ait_lotto_attendance(user_id BLOB,day INTEGER,created_at INTEGER)",
	);
	const day = Math.floor((at + 3000 + 32400000) / 86400000);
	db.exec(`INSERT INTO ait_lotto_attendance VALUES(x'01',${day},${at + 4000})`);
	expect(query("14-attendance-ab-conversion.sql")[0].관측_출석완료율).toBe(100);
	db.exec(`UPDATE ait_lotto_attendance SET created_at=${at + 1000}`);
	const preexisting = query("14-attendance-ab-conversion.sql")[0];
	expect(preexisting.참여전_출석완료자).toBe(1);
	expect(preexisting.평가가능_이용자).toBe(0);
	expect(preexisting.관측_출석완료율).toBeNull();
	db.close();
});

test("journey reporting distinguishes enrollment cohorts and ticket/free purchases from ad success", () => {
	const db = new Database(":memory:");
	try {
		db.exec(
			"ATTACH DATABASE ':memory:' AS analytics; CREATE TABLE analytics.events(name TEXT,user_id BLOB,source TEXT,props_json TEXT,server_at INTEGER); CREATE TABLE ait_lotto_generation_experiment_enrollments(user_id BLOB,experiment TEXT,enrolled_at INTEGER)",
		);
		const at = Date.parse("2026-11-08T10:00:00+09:00");
		db.query(
			"INSERT INTO ait_lotto_generation_experiment_enrollments VALUES(x'01','generation-cadence-v4',?)",
		).run(at);
		const insert = db.query(
			"INSERT INTO analytics.events VALUES(?,x'01','control',?,?)",
		);
		const add = (name: string, flow: string, outcome = "", time = at) =>
			insert.run(
				name,
				JSON.stringify({
					policy: "journey-v1",
					placement: "app_journey",
					flow_id: flow,
					outcome,
				}),
				time,
			);
		add("journey_entered", "entry");
		add("journey_generation_started", "ticket", "ticket");
		add("journey_generation_finished", "ticket", "ticket");
		add("journey_generation_finished", "ticket", "ticket");
		add("journey_generation_started", "owned", "ad_free");
		add("journey_generation_finished", "owned", "ad_free");
		add("journey_attendance_succeeded", "check");
		add("journey_entered", "next", "", at + 86400000);
		const query = readFileSync(
			join(root, "services/trailbase/sql/27-generation-attendance-journey.sql"),
			"utf8",
		).replaceAll("'now'", "'2026-11-11 01:00:00'");
		const rows = db.query(query).all() as Record<string, unknown>[];
		expect(rows.find((r) => r.한국시간_날짜 === "2026-11-08")).toMatchObject({
			배정구분: "v4신규배정",
			관측이용자: 1,
			생성성공수: 2,
			광고경로_생성: 0,
			스킵경로_생성: 1,
			광고제거구매자_생성: 1,
			출석성공자: 1,
			D1_재방문자: 1,
			D1_pct: 100,
		});
		expect(rows.find((r) => r.한국시간_날짜 === "2026-11-09")?.배정구분).toBe(
			"이전배정",
		);
	} finally {
		db.close();
	}
});

test("four-day purchase reach deduplicates placements and includes only ready users in completed KST days", () => {
	const db = new Database(":memory:");
	try {
		db.exec(
			"ATTACH DATABASE ':memory:' AS analytics; CREATE TABLE analytics.events(name TEXT,user_id INTEGER,server_at INTEGER,props_json TEXT)",
		);
		const put = db.prepare(
			"INSERT INTO analytics.events VALUES(?,?,unixepoch('now','+9 hours','start of day','-9 hours')*1000 + ?,?)",
		);
		const day = 86_400_000;
		for (const [name, user, offset] of [
			["journey_entered", 1, -4 * day],
			["journey_entered", 2, -day],
			["journey_entered", 1, -day],
			["purchase_cta_viewed", 1, -3 * day],
			["purchase_cta_viewed", 1, -day],
			["purchase_cta_viewed", 3, -day],
			["purchase_entered", 1, 0],
			["purchase_entered", 2, -4 * day - 1],
		] as const) {
			const ready = name === "journey_entered";
			put.run(
				name,
				user,
				offset,
				JSON.stringify({
					policy: ready ? "journey-v1" : "purchase-v1",
					placement: ready ? "app_journey" : "ad_free_purchase",
					app_version: "fixture",
				}),
			);
		}
		const sql = readFileSync(
			join(root, "services/trailbase/sql/31-purchase-reach.sql"),
			"utf8",
		);
		const row = db.query(sql).get();
		expect(row).toMatchObject({
			앱준비_관측이용자: 2,
			상품링크_노출이용자: null,
			상품링크_클릭이용자: null,
			가격버튼_관측이용자: 1,
			준비대비_가격노출_pct: 50,
			구매진입_이용자: 0,
		});
		put.run(
			"purchase_link_viewed",
			2,
			-day,
			JSON.stringify({
				placement: "ad_free_purchase",
				policy: "purchase-v1",
				app_version: "fixture",
			}),
		);
		expect(db.query(sql).get()).toMatchObject({
			상품링크_노출이용자: 1,
			상품링크_클릭이용자: 0,
		});
		const through = db
			.query("SELECT date('now','+9 hours','-1 day') AS day")
			.get() as { day: string };
		expect(
			db.query(sql.replace("VALUES (NULL)", `VALUES ('${through.day}')`)).all(),
		).toEqual(db.query(sql).all());
	} finally {
		db.close();
	}
});

test("purchase funnel keeps presentation-only visitors out of unresolved checkouts and splits entry paths", () => {
	const db = new Database(":memory:");
	db.exec(
		"ATTACH DATABASE ':memory:' AS analytics; CREATE TABLE analytics.events(name TEXT,source TEXT,user_id BLOB,server_at INTEGER,props_json TEXT)",
	);
	const put = (name: string, flow: string, entry = "attendance") =>
		db.query("INSERT INTO analytics.events VALUES(?,'short',x'01',?,?)").run(
			name,
			Date.now(),
			JSON.stringify({
				placement: "ad_free_purchase",
				policy: "purchase-v1",
				flow_id: flow,
				entry_point: entry,
				app_version: "fixture",
			}),
		);
	put("purchase_link_viewed", "generator", "generator_ad");
	put("purchase_link_viewed", "generator", "generator_ad");
	put("purchase_link_clicked", "generator", "generator_ad");
	put("purchase_info_viewed", "view");
	put("purchase_cta_viewed", "view");
	put("purchase_button_clicked", "click");
	put("purchase_button_clicked", "click");
	put("purchase_entered", "cancel");
	put("purchase_opened", "cancel");
	put("purchase_canceled", "cancel");
	put("purchase_entered", "success");
	put("purchase_succeeded", "success");
	put("purchase_info_viewed", "settings-only", "settings");
	const rows = db
		.query(
			readFileSync(
				join(root, "services/trailbase/sql/25-purchase-funnel.sql"),
				"utf8",
			),
		)
		.all() as Record<string, unknown>[];
	expect(rows.find((r) => r.진입경로 === "generator_ad")).toMatchObject({
		상품링크_노출이용자: 1,
		상품링크_클릭이용자: 1,
		가격버튼_관측이용자: 0,
		구매진입_시도: 0,
		결과미관측: 0,
	});
	const attendance = rows.find((r) => r.진입경로 === "attendance");
	expect(attendance).toMatchObject({
		상품안내_관측이용자: 1,
		가격버튼_관측이용자: 1,
		구매버튼_클릭수: 1,
		구매진입_시도: 2,
		명시적_취소: 1,
		검증후_SDK완료: 1,
		결과미관측: 0,
		진입누락_시도: 0,
		진입대비_성공_pct: 50,
	});
	expect(rows.find((r) => r.진입경로 === "settings")).toMatchObject({
		구매진입_시도: 0,
		결과미관측: 0,
		진입누락_시도: 0,
		진입대비_성공_pct: null,
	});
	db.close();
});

test("first-copy and 48h cohorts deduplicate users, exclude immature days and respect draw boundaries", () => {
	const db = new Database(":memory:");
	db.exec(`ATTACH DATABASE ':memory:' AS analytics;
		CREATE TABLE analytics.events(name TEXT,user_id INTEGER,props_json TEXT,client_at INTEGER,server_at INTEGER);
		CREATE TABLE ait_lotto_profiles(user_id INTEGER PRIMARY KEY,created_at INTEGER);
		CREATE TABLE ait_lotto_generation_requests(user_id INTEGER,created_at INTEGER);`);
	const now = Date.now();
	const day = 86_400_000;
	const today = Math.floor((now + 32_400_000) / day) * day - 32_400_000;
	const before = today - day;
	const firstDraw = 1039258800000 + 2100000;
	const week = 7 * day;
	const matureRound = Math.floor((now - 2 * day - firstDraw) / week) + 1;
	const drawAt = firstDraw + (matureRound - 1) * week;
	const insert = db.prepare("INSERT INTO analytics.events VALUES(?,?,?,?,?)");
	const event = (
		name: string,
		user: number,
		outcome: string | number,
		at: number,
		entry_point: string,
	) =>
		insert.run(
			name,
			user,
			JSON.stringify({
				policy: "journey-v1",
				placement: "app_journey",
				entry_point,
				outcome: String(outcome),
			}),
			at,
			at,
		);
	const query = (file: string) =>
		db
			.query(readFileSync(join(root, "services/trailbase/sql", file), "utf8"))
			.all();
	// Existing signups from a completed day may already have lost receipts. A signup
	// today is still covered, including a receipt that preceded the migration.
	db.exec(`INSERT INTO ait_lotto_profiles VALUES (5,${before}),(6,${today}),(7,${today});
		INSERT INTO ait_lotto_generation_requests VALUES(6,${today});`);
	db.exec(
		readFileSync(
			join(
				root,
				"services/trailbase/traildepot/migrations/U1795824000__signup_day_generation.sql",
			),
			"utf8",
		),
	);
	const flag = (id: number) =>
		db
			.query(
				"SELECT signup_day_generated FROM ait_lotto_profiles WHERE user_id=?",
			)
			.values(id)[0][0];
	expect([flag(5), flag(6), flag(7)]).toEqual([null, 1, 0]);
	db.exec(`INSERT INTO ait_lotto_profiles(user_id,created_at) VALUES (1,${before}),(2,${before}),(3,${today}),(4,${before - day});
		INSERT INTO ait_lotto_generation_requests VALUES(1,${before + 1000}),(1,${before + 1001}),(2,${today}),(5,${before});`);
	db.exec("DELETE FROM ait_lotto_generation_requests");
	expect([flag(1), flag(2), flag(5)]).toEqual([1, 0, null]);
	db.exec(
		`BEGIN; INSERT INTO ait_lotto_generation_requests VALUES(2,${today - 1}); ROLLBACK;`,
	);
	expect(flag(2)).toBe(0);
	event(
		"first_generation_copy_clicked",
		1,
		"six_numbers",
		before + 100,
		"generator",
	);
	event(
		"first_generation_copy_viewed",
		1,
		"six_numbers",
		before + 500,
		"generator",
	);
	event("first_generation_copy_viewed", 2, "control", before, "generator");
	event("first_generation_copy_viewed", 3, "control", today, "generator");
	event("first_generation_copy_viewed", 4, "control", before, "generator");
	expect(query("29-first-generation-copy.sql")).toEqual([
		{
			실험군: "control",
			노출자: 1,
			클릭자: 0,
			측정가능_노출자: 1,
			첫날_생성완료자: 0,
			노출대비_생성완료율: 0,
			측정가능자_생성완료율: 0,
		},
		{
			실험군: "six_numbers",
			노출자: 1,
			클릭자: 1,
			측정가능_노출자: 1,
			첫날_생성완료자: 1,
			노출대비_생성완료율: 100,
			측정가능자_생성완료율: 100,
		},
	]);
	event(
		"first_generation_copy_viewed",
		5,
		"six_numbers",
		before + 10,
		"generator",
	);
	expect(query("29-first-generation-copy.sql")[1]).toMatchObject({
		노출자: 2,
		측정가능_노출자: 1,
		첫날_생성완료자: 1,
		노출대비_생성완료율: null,
		측정가능자_생성완료율: 100,
	});
	for (const user of [1, 1, 2])
		event("round_combination_saved", user, matureRound, drawAt - 500, "saved");
	event("round_combination_saved", 3, matureRound, drawAt, "saved");
	event("round_result_viewed", 1, matureRound, drawAt + 2 * day - 1, "saved");
	event("round_result_viewed", 1, matureRound, drawAt + 1, "saved");
	event("round_result_viewed", 2, matureRound, drawAt + 2 * day, "saved");
	event("round_result_viewed", 2, matureRound, drawAt - 1, "saved");
	event("round_result_viewed", 2, matureRound - 1, drawAt + 1, "saved");
	const next = Math.floor((now - firstDraw) / week) + 2;
	event("round_combination_saved", 4, next, now - 1, "saved");
	const [pending, complete] = query("30-saved-round-return.sql");
	expect(complete).toMatchObject({
		회차: matureRound,
		추첨전_보관자: 2,
		결과확인자_현재까지: 1,
		결과확인율_48h: 50,
	});
	expect(pending).toMatchObject({
		회차: next,
		추첨전_보관자: 1,
		결과확인율_48h: null,
	});
	db.close();
});

test("weekly signup return assigns one version, includes next-version returns and excludes immature or unrelated days", () => {
	const db = new Database(":memory:");
	try {
		db.exec(`ATTACH DATABASE ':memory:' AS analytics;
			CREATE TABLE analytics.events(id INTEGER PRIMARY KEY,user_id INTEGER,name TEXT,server_at INTEGER,props_json TEXT);
			CREATE TABLE ait_lotto_profiles(user_id INTEGER PRIMARY KEY,created_at INTEGER);`);
		const day = 86400000;
		const end = Date.parse("2026-11-28T00:00:00+09:00");
		const profile = db.prepare("INSERT INTO ait_lotto_profiles VALUES(?,?)");
		const insert = db.prepare(
			"INSERT INTO analytics.events(user_id,name,server_at,props_json) VALUES(?,?,?,?)",
		);
		function event(user: number, offset: number, name: string, version = "v1") {
			insert.run(
				user,
				name,
				end + offset,
				JSON.stringify({
					placement: "app_journey",
					policy: "journey-v1",
					app_version: version,
				}),
			);
		}
		for (const [user, offset] of [
			[1, -8],
			[2, -2],
			[3, -1],
			[4, -15],
			[5, -16],
			[6, -3],
		]) {
			profile.run(user, end + offset * day);
			event(user, offset * day, "journey_entered");
		}
		event(1, -8 * day, "journey_entered", "v2");
		event(1, -8 * day + 1, "journey_generation_finished");
		event(1, -8 * day + 2, "journey_attendance_succeeded");
		event(1, -7 * day, "journey_entered", "v2");
		event(1, -7 * day + 2, "journey_entered", "v3");
		event(2, -day, "journey_generation_finished");
		event(2, 0, "journey_entered");
		event(6, -day, "journey_entered");
		const sql = readFileSync(
			join(root, "services/trailbase/sql/32-signup-weekly-return.sql"),
			"utf8",
		).replace("VALUES (NULL)", "VALUES ('2026-11-27')");
		expect(db.query(sql).all()).toEqual([
			{
				가입시작_KST: "2026-11-20",
				가입종료_KST: "2026-11-26",
				가입시점_앱버전: "v1",
				가입일_준비관측자: 3,
				첫날_생성관측자: 1,
				첫날_출석관측자: 1,
				D1_준비관측자: 1,
				D1_pct: 33.3,
			},
			{
				가입시작_KST: "2026-11-13",
				가입종료_KST: "2026-11-19",
				가입시점_앱버전: "v1",
				가입일_준비관측자: 1,
				첫날_생성관측자: 0,
				첫날_출석관측자: 0,
				D1_준비관측자: 0,
				D1_pct: 0,
			},
		]);
	} finally {
		db.close();
	}
});

test("acquisition keeps the first ready session, missing data and mature same-round returns separate", () => {
	const db = new Database(":memory:");
	try {
		db.exec(`ATTACH DATABASE ':memory:' AS analytics;
			CREATE TABLE analytics.events(id INTEGER PRIMARY KEY, user_id INTEGER,name TEXT,server_at INTEGER,client_at INTEGER,props_json TEXT);
			CREATE TABLE ait_lotto_profiles(user_id INTEGER PRIMARY KEY,created_at INTEGER);
			CREATE TABLE ait_lotto_ux_draw_publications(round INTEGER PRIMARY KEY,published_at INTEGER);`);
		const day = 86400000;
		const at = Date.now() - 7 * day;
		for (let i = 1; i <= 6; i++)
			db.run("INSERT INTO ait_lotto_profiles VALUES(?,?)", [i, at]);
		db.run("INSERT INTO ait_lotto_ux_draw_publications VALUES(10,?),(11,?)", [
			at + day,
			Date.now() - day,
		]);
		const event = (
			id: number,
			name: string,
			ms: number,
			outcome: string,
			session = "a",
		) =>
			db.run(
				"INSERT INTO analytics.events(user_id,name,server_at,client_at,props_json) VALUES(?,?,?,?,?)",
				[
					id,
					name,
					at + ms,
					at + ms,
					JSON.stringify({
						placement: "app_journey",
						policy: "journey-v1",
						app_version: "next",
						session_id: session,
						outcome,
					}),
				],
			);
		for (const id of [1, 2, 3, 4, 5]) {
			event(
				id,
				"journey_entered",
				1,
				id === 5 ? "ready.untrusted-value" : "ready.benefit_tab",
			);
			event(id, "journey_entered", 2, "ready.search", "b");
			event(id, "journey_generation_finished", 5, "free", id === 3 ? "b" : "a");
			event(
				id,
				"round_combination_saved",
				9,
				id === 4 ? "11" : "10",
				id === 2 ? "b" : "a",
			);
		}
		event(1, "round_combination_saved", 10, "10");
		event(1, "round_result_viewed", day + 5, "10", "other");
		event(2, "round_combination_saved", 300001, "10");
		event(2, "round_combination_saved", 4, "10");
		event(4, "round_result_viewed", 7 * day - 1000, "11");
		event(5, "round_result_viewed", day + 2, "9");
		event(5, "round_result_viewed", 3 * day, "10");
		event(6, "journey_entered", 300000, "ready.search");
		const sql = readFileSync(
			join(root, "services/trailbase/sql/35-acquisition-first-save.sql"),
			"utf8",
		);
		const rows = db.query(sql).all();
		expect(rows).toEqual([
			{
				version: "next",
				channel: "benefit_tab",
				profiles: 4,
				ready: 4,
				generated_5m: 3,
				saved_5m: 2,
				published_48h: 1,
				viewed_48h: 1,
			},
			{
				version: "next",
				channel: "unknown",
				profiles: 1,
				ready: 1,
				generated_5m: 1,
				saved_5m: 1,
				published_48h: 1,
				viewed_48h: 0,
			},
			{
				version: "unknown",
				channel: "not_observed",
				profiles: 1,
				ready: 0,
				generated_5m: 0,
				saved_5m: 0,
				published_48h: 0,
				viewed_48h: 0,
			},
		]);
	} finally {
		db.close();
	}
});
