import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
	parseUxWeek,
	UX_TESTS,
	UX_WINDOW_MS,
	weekBoundary,
	weekPhase,
} from "@645/lotto-core";
import { weekControl } from "./ux-week-control";
import { type UxEventRow, weeklyUxReport } from "./ux-weekly-report";

const sql = (path: string) =>
	readFileSync(
		new URL(`../../services/trailbase/${path}`, import.meta.url),
		"utf8",
	);
function fixture() {
	const db = new Database(":memory:");
	db.exec(
		"CREATE TABLE lotto_draw_results (round INTEGER PRIMARY KEY);INSERT INTO lotto_draw_results VALUES (1256)",
	);
	db.exec(sql("traildepot/migrations/U1798309000__miniapp_ux_week.sql"));
	return db;
}
test("initial configuration is dormant, rollout starts once, emergency stop and after-week adoption are selective", () => {
	const db = fixture();
	const read = () =>
		db.query("SELECT * FROM ait_lotto_ux_week").get() as {
			revision: number;
			starts_at: number | null;
			active: string;
			shipped: string;
			stopped: string;
		};
	expect(read().starts_at).toBeNull();
	expect(JSON.parse(read().active)).toEqual([...UX_TESTS, "web_entry"]);
	db.exec(weekControl("start", 1));
	const start = read().starts_at;
	if (!start) throw Error("missing start");
	db.exec(weekControl("aa", 1));
	expect(read().starts_at).toBe(start);
	db.exec(weekControl("finish", 1, ["first_save"]));
	expect(read().shipped).toBe("[]");
	db.exec(weekControl("stop", 1, ["result_share"]));
	expect(JSON.parse(read().active)).not.toContain("result_share");
	expect(JSON.parse(read().stopped)).toEqual(["result_share"]);
	db.exec(
		"UPDATE ait_lotto_ux_week SET starts_at=CAST(unixepoch('subsec')*1000 AS INTEGER)-604800001",
	);
	db.exec(weekControl("finish", 1, ["result_share"]));
	expect(read().shipped).toBe("[]");
	db.exec(weekControl("finish", 1, ["first_save", "compact_home"]));
	expect(JSON.parse(read().shipped)).toContain("first_save");
	db.exec(weekControl("prepare", 1, ["first_save"]));
	expect(read().revision).toBe(1);
	db.exec(weekControl("prepare", 1, ["return_ad"]));
	expect(read().revision).toBe(2);
	expect(JSON.parse(read().stopped)).toEqual([]);
	db.exec(weekControl("stop", 1, ["first_save"]));
	expect(JSON.parse(read().shipped)).toContain("first_save");
	expect(() => weekControl("finish", 2, ["bad'"])).toThrow();
	db.close();
});
test("public settings reject invalid, overlapping or unknown switches", () => {
	const w = {
		active: ["return_ad"],
		shipped: [],
		mode: "split",
		revision: 1,
		startsAt: 100,
	};
	const parsed = parseUxWeek(w);
	expect(weekPhase(parsed, 99)).toBe("before");
	expect(weekBoundary(parsed, 99)).toBe(100);
	expect(weekPhase(parsed, 100)).toBe("live");
	expect(weekPhase(parsed, 100 + UX_WINDOW_MS)).toBe("ended");
	expect(
		weekPhase({ ...w, mode: "split", active: [], startsAt: null }, 100),
	).toBe("idle");
	for (const raw of [
		null,
		{},
		{ ...w, active: ["invalid"] },
		{ ...w, revision: 0 },
		{ ...w, shipped: w.active },
	])
		expect(parseUxWeek(raw)).toBeNull();
});
test("private week export supplies a local pseudonym, publication, deduplication and a working report", () => {
	const db = fixture();
	const from = Date.parse("2026-11-01T00:00:00Z");
	db.exec(
		`UPDATE ait_lotto_ux_week SET starts_at=${from};INSERT INTO lotto_draw_results VALUES (1257); UPDATE ait_lotto_ux_draw_publications SET published_at=${from + 3600000}; INSERT OR REPLACE INTO lotto_draw_results VALUES (1257);`,
	);
	expect(
		db.query("SELECT count(*) AS n FROM ait_lotto_ux_draw_publications").get(),
	).toEqual({ n: 1 });
	db.exec(
		`ATTACH ':memory:' AS analytics;${sql("traildepot/migrations/analytics/U1793318400__generation_metrics.sql").replaceAll(" events (", " analytics.events (").replaceAll(" idx_events_", " analytics.idx_events_")}`,
	);
	const add = (id: string, name: string, source: string, at: number) => {
		const props = {
			ux_start: from,
			ux_revision: 1,
			app_version: "v",
			source,
			ux_cadence: "short",
			ux_arm: "control",
			ux_experiment: "first_save_split_v1",
			elapsed_ms: at,
			draw_round: name === "ux_exposed" ? 1257 : null,
		};
		db.run(
			"INSERT OR IGNORE INTO analytics.events(name,props_json,user_id,client_at,server_at,request_id) VALUES (?,?,x'ABCD',?,?,?)",
			[name, JSON.stringify(props), from + at, from + at, id],
		);
	};
	add("a", "ux_exposed", "eligible", 0);
	add("b", "ux_outcome", "first_saved", 10000);
	add("b", "ux_outcome", "first_saved", 10000);
	const events = db
		.query(sql("sql/15-ux-week-export.sql"))
		.all()
		.map((s) => JSON.parse((s as { event: string }).event) as UxEventRow);
	expect(events.length).toBe(2);
	expect(events[0].resultPublishedAtMs).toBe(from + 3600000);
	expect(JSON.stringify(events)).not.toContain("draw_round");
	expect(events[0].visitor).toBe("1");
	expect(
		weeklyUxReport(events, "*", "first_save_split_v1", from + UX_WINDOW_MS)
			.arms[0].converted,
	).toBe(1);
	db.exec(weekControl("stop", 1, ["first_save"]));
	const stopped = db
		.query(sql("sql/15-ux-week-export.sql"))
		.all()
		.map((s) => JSON.parse((s as { event: string }).event) as UxEventRow);
	expect(stopped[0].stopped).toBe(1);
	expect(
		weeklyUxReport(stopped, "*", "first_save_split_v1", from + UX_WINDOW_MS)
			.warnings,
	).toContain("stopped");
	db.close();
});

test("the original reservation is withdrawn only while pending and preserves earlier decisions", () => {
	const hold = sql(
		"traildepot/migrations/U1798309200__hold_first_ux_week_for_release.sql",
	);
	const schedule = sql(
		"traildepot/migrations/U1798309100__schedule_first_ux_week.sql",
	);
	const start = Date.parse("2026-12-29T00:00:00+09:00");
	const before = schedule.replace("unixepoch('now')", String(start / 1000 - 1));
	const late = schedule.replace("unixepoch('now')", String(start / 1000 + 1));
	const db = fixture();
	const read = () =>
		(
			db.query("SELECT starts_at FROM ait_lotto_ux_week").get() as {
				starts_at: number | null;
			}
		).starts_at;
	db.exec(late);
	expect(read()).toBeNull();
	db.exec(before);
	expect(read()).toBe(start);
	db.exec(hold.replace("unixepoch('subsec')", String(start / 1000)));
	expect(read()).toBe(start);
	const withdraw = hold.replace(
		"unixepoch('subsec')",
		String(start / 1000 - 1),
	);
	db.exec(withdraw);
	expect(read()).toBeNull();
	db.exec(before);
	db.exec("UPDATE ait_lotto_ux_week SET starts_at=starts_at-1000");
	db.exec(withdraw);
	expect(read()).toBe(start - 1000);
	db.exec("UPDATE ait_lotto_ux_week SET starts_at=NULL");
	db.exec(weekControl("stop", 1, ["first_save"]));
	db.exec(before);
	db.exec(weekControl("start", 1));
	expect(read()).toBeNull();
	db.close();
});

test("published release starts all 11 tests at 06:00 KST or later publication, exactly once", () => {
	const floor = Date.parse("2026-12-27T06:00:00+09:00");
	for (const delta of [-3600, 0, 47, 3 * 86400]) {
		const db = fixture();
		const published = floor + delta * 1000;
		const apply = (at: number) =>
			db.exec(
				weekControl("start", 1).replace(
					"unixepoch('subsec')",
					String(at / 1000),
				),
			);
		apply(published);
		apply(published + UX_WINDOW_MS);
		const start = Math.max(floor, published);
		expect(
			db
				.query(
					"SELECT starts_at, starts_at+604800000 AS ends_at, json_array_length(active) AS n, mode FROM ait_lotto_ux_week",
				)
				.get(),
		).toEqual({
			starts_at: start,
			ends_at: start + UX_WINDOW_MS,
			n: 11,
			mode: "split",
		});
		db.close();
	}
});
