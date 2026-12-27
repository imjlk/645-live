import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reconcileLottoStats } from "../../services/trailbase/traildepot/lotto-stats-reconcile";

const source = join(import.meta.dir, "../../services/trailbase/traildepot");
function seed(db: Database) {
	for (const migration of [
		"U1750770000__create_lotto_draw_results.sql",
		"U1750771000__create_lotto_number_stats.sql",
		"U1774670400__create_lotto_bonus_stats.sql",
	])
		db.exec(readFileSync(join(source, "migrations", migration), "utf8"));
	db.exec(`INSERT INTO lotto_draw_results
		(round,draw_date,draw_number_1,draw_number_2,draw_number_3,draw_number_4,draw_number_5,draw_number_6,bonus_number)
		VALUES (12,'2003-02-22',1,2,3,4,5,6,7),(14,'2003-03-08',1,2,13,24,35,42,43)`);
}

test("WASM positional integers use the correct count, sum and round columns", async () => {
	const db = new Database(":memory:");
	try {
		seed(db);
		const query = (sql: string) =>
			db
				.query(sql)
				.values()
				.map((row) => row.map((v) => (typeof v === "number" ? BigInt(v) : v)));
		let rebuilds = 0;
		const store: Parameters<typeof reconcileLottoStats>[0] = {
			query,
			async transaction(run) {
				rebuilds++;
				await run({ query, execute: (sql) => db.run(sql) });
			},
		};
		await reconcileLottoStats(store, true);
		expect(await reconcileLottoStats(store)).toMatchObject({
			rebuilt: false,
			drawCount: 2,
			latestDrawRound: 14,
			staleSources: [],
		});
		db.run("UPDATE lotto_number_stats SET draw_count=0 WHERE number=1");
		expect((await reconcileLottoStats(store)).staleSources).toEqual([
			"번호별 통계",
		]);
		expect(
			query("SELECT draw_count FROM lotto_number_stats WHERE number=1"),
		).toEqual([[2n]]);
		expect(rebuilds).toBe(2);
	} finally {
		db.close();
	}
});

test("Bun startup skips a fresh depot and rolls back partial and inconsistent rebuilds", () => {
	const dir = mkdtempSync(join(tmpdir(), "645-stats-"));
	const file = join(dir, "data/main.db");
	const script = "scripts/reconcile-lotto-stats.ts";
	mkdirSync(join(dir, "data"));
	mkdirSync(join(dir, "scripts"));
	const run = (...args: string[]) =>
		Bun.spawnSync([process.execPath, join(dir, script), ...args], { cwd: dir });
	try {
		for (const f of [script, "lotto-stats-reconcile.ts"])
			copyFileSync(join(source, f), join(dir, f));
		expect(run().exitCode).toBe(0);
		expect(existsSync(file)).toBe(false);
		const db = new Database(file);
		try {
			expect(run().exitCode).toBe(0);
			seed(db);
			expect(run("--force").exitCode).toBe(0);
			const snapshot = () =>
				db.query("SELECT * FROM lotto_draw_ac_stats ORDER BY round").values();
			const before = snapshot();
			expect(before).toHaveLength(2);
			db.exec(`CREATE TRIGGER fixture_failure BEFORE INSERT ON lotto_number_stats
				BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
			expect(run().exitCode).toBe(0);
			expect(run("--force").exitCode).not.toBe(0);
			expect(snapshot()).toEqual(before);
			db.exec(
				"DROP TRIGGER fixture_failure; DELETE FROM lotto_number_details WHERE number=45",
			);
			const mismatch = run("--force");
			expect(mismatch.exitCode).not.toBe(0);
			expect(mismatch.stderr.toString()).toContain(
				"Incomplete lotto statistics",
			);
			expect(
				db.query("SELECT COUNT(*) FROM lotto_number_stats").values(),
			).toEqual([[45]]);
			expect(snapshot()).toEqual(before);
		} finally {
			db.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
