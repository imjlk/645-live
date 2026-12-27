import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { reconcileLottoStats } from "../lotto-stats-reconcile.ts";

async function main() {
	const file = join(import.meta.dir, "../data/main.db");
	const force = process.argv.includes("--force");
	// This runs before TrailBase applies migrations on the first boot.
	if (!force && !existsSync(file)) {
		console.log("[reconcile] skipped: waiting for first database initialization");
		return;
	}

	const db = new Database(file, { readwrite: true, create: false });
	try {
		db.exec("PRAGMA busy_timeout=5000");
		if (!force && !db.query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='lotto_draw_results'").get()) {
			console.log("[reconcile] skipped: waiting for initial draw migration");
			return;
		}
		const query = (sql: string) => db.query(sql).values();
		const result = await reconcileLottoStats({
			query,
			async transaction(run) {
				// Bun's db.transaction wrapper is synchronous. Keep the transaction
				// open across every await, including the final consistency check.
				db.exec("BEGIN IMMEDIATE");
				try {
					await run({ query, execute: (sql) => db.run(sql) });
					db.exec("COMMIT");
				} catch (error) {
					if (db.inTransaction) db.exec("ROLLBACK");
					throw error;
				}
			},
		}, force);
		console.log(
			`[reconcile] rebuilt=${result.rebuilt} latest_round=${result.latestDrawRound} draw_count=${result.drawCount}`,
		);
		if (result.staleSources.length > 0)
			console.log(`[reconcile] stale_sources=${result.staleSources.join(", ")}`);
	} finally {
		db.close();
	}
}

main().catch((error) => {
	console.error("[reconcile] failed", error);
	process.exitCode = 1;
});
