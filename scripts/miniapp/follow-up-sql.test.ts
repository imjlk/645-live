import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("follow-up metrics isolate attempts and count same-user returns only once", () => {
	const db = new Database(":memory:");
	try {
		db.exec(
			"ATTACH DATABASE ':memory:' AS analytics; CREATE TABLE analytics.events(user_id INTEGER,name TEXT,props_json TEXT,server_at INTEGER,client_at INTEGER)",
		);
		const insert = db.prepare("INSERT INTO analytics.events VALUES(?,?,?,?,?)");
		const now = Date.now() - 86400000;
		const add = (
			name: string,
			flow: string,
			entry = "attendance_choice",
			outcome = "",
			session = "s",
			time = now,
		) => {
			insert.run(
				1,
				name,
				JSON.stringify({
					placement: "app_journey",
					policy: "journey-v1",
					session_id: session,
					app_version: "test",
					entry_point: entry,
					outcome,
					flow_id: flow,
				}),
				time,
				time,
			);
		};
		add("after_attendance_viewed", "view");
		add("after_attendance_clicked", "attempt");
		add("journey_generation_started", "attempt", undefined, "ticket");
		add("journey_generation_finished", "attempt", undefined, "ticket");
		add("journey_generation_finished", "attempt", undefined, "ad", "another");
		add("journey_generation_finished", "view", undefined, "ad");
		add("after_attendance_clicked", "waiting", "attendance_return");
		add(
			"journey_generation_failed",
			"waiting",
			"attendance_return",
			"ad_in_progress",
		);
		add("results_prompt_viewed", "a", "saved", "live");
		add("results_prompt_clicked", "a", "saved", "live");
		add(
			"after_attendance_viewed",
			"incomplete",
			"attendance_free",
			"",
			"s",
			Date.now(),
		);
		const query = readFileSync(
			join(
				import.meta.dir,
				"../../services/trailbase/sql/34-follow-up-actions.sql",
			),
			"utf8",
		);
		const rows = db.query(query).all();
		expect(rows).toHaveLength(3);
		expect(rows[0]).toMatchObject({
			경로: "attendance_choice",
			노출자: 1,
			클릭자: 1,
			생성시도자: 1,
			생성완료자: 1,
			광고경유: 0,
			스킵권경유: 1,
		});
		expect(rows[1]).toMatchObject({
			경로: "attendance_return",
			클릭자: 1,
			생성완료자: 0,
			광고진행중_거절: 1,
		});
		expect(rows[2]).toMatchObject({
			경로: "results_live",
			클릭자: 1,
			생성완료자: null,
		});
	} finally {
		db.close();
	}
});
