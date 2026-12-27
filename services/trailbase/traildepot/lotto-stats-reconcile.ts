// Shared by the scheduled WASM job and the pre-boot Bun process. Both
// adapters return positional rows. All statements here are static.
type Query = (sql: string, params: []) => Promise<unknown[][]> | unknown[][];
type StatsTx = { query: Query; execute: (sql: string, params: []) => unknown };
type StatsDb = {
	query: Query;
	transaction: (run: (tx: StatsTx) => Promise<void>) => Promise<unknown>;
};

type LottoStatsHealth = {
	latestDrawRound: number;
	drawCount: number;
	staleSources: string[];
	latestDrawUpdatedAt: string | null;
};

type LottoStatsReconcileResult = {
	rebuilt: boolean;
	latestDrawRound: number;
	drawCount: number;
	staleSources: string[];
	lastUpdatedAt: string | null;
};

const PER_DRAW_TABLES = [
	{ table: "lotto_draw_odd_even_stats", label: "홀짝 통계" },
	{ table: "lotto_draw_color_stats", label: "색상 통계" },
	{ table: "lotto_draw_section_stats", label: "구간 통계" },
	{ table: "lotto_draw_consecutive_stats", label: "연속번호 통계" },
	{ table: "lotto_draw_high_low_stats", label: "고저 통계" },
	{ table: "lotto_draw_repeat_stats", label: "반복번호 통계" },
	{ table: "lotto_draw_unit_digit_stats", label: "끝수 통계" },
	{ table: "lotto_draw_ac_stats", label: "AC 통계" },
	{ table: "lotto_draw_bonus_stats", label: "보너스 통계" },
] as const;

function count(value: unknown): number {
	// The WASM transaction API returns SQLite integers as bigint.
	if (typeof value !== "bigint" && typeof value !== "number")
		throw new Error("Expected integer in lottery statistics");
	const n = Number(value);
	if (!Number.isSafeInteger(n) || n < 0)
		throw new Error("Invalid count in lottery statistics");
	return n;
}

async function getLottoStatsHealth(query: Query): Promise<LottoStatsHealth> {
	const [[round, draws, updatedAt]] = await query(
		"SELECT COALESCE(MAX(round), 0), COUNT(*), MAX(updated_at) FROM lotto_draw_results",
		[],
	);
	const latestDrawRound = count(round);
	const drawCount = count(draws);
	const staleSources: string[] = [];
	const health = {
		latestDrawRound,
		drawCount,
		staleSources,
		latestDrawUpdatedAt: typeof updatedAt === "string" ? updatedAt : null,
	};
	if (drawCount === 0) return health;

	for (const { table, label } of PER_DRAW_TABLES) {
		const [[latest, rows]] = await query(
			`SELECT COALESCE(MAX(round), 0), COUNT(*) FROM ${table}`,
			[],
		);
		if (count(latest) !== latestDrawRound || count(rows) !== drawCount)
			staleSources.push(label);
	}

	const [[lastDraw, numbers, drawn, bonuses]] = await query(
		`SELECT COALESCE(MAX(last_draw_round), 0), COUNT(*),
			COALESCE(SUM(draw_count), 0), COALESCE(SUM(bonus_count), 0)
		FROM lotto_number_stats`,
		[],
	);
	if (
		count(lastDraw) !== latestDrawRound ||
		count(numbers) !== 45 ||
		count(drawn) !== drawCount * 6 ||
		count(bonuses) !== drawCount
	) staleSources.push("번호별 통계");

	const [[pairs]] = await query(
		"SELECT COALESCE(SUM(pair_count), 0) FROM lotto_number_pair_stats",
		[],
	);
	if (count(pairs) !== drawCount * 15) staleSources.push("번호쌍 통계");

	const [[rows, main, bonus, combined, latestBonus]] = await query(
		`SELECT COUNT(*), COALESCE(SUM(main_count), 0), COALESCE(SUM(bonus_count), 0),
			COALESCE(SUM(combined_count), 0), COALESCE(MAX(last_bonus_round), 0)
		FROM lotto_bonus_number_stats`,
		[],
	);
	if (
		count(rows) !== 45 ||
		count(main) !== drawCount * 6 ||
		count(bonus) !== drawCount ||
		count(combined) !== drawCount * 7 ||
		count(latestBonus) !== latestDrawRound
	) staleSources.push("보너스 번호 통계");
	return health;
}

async function rebuildDerivedStats(db: StatsDb): Promise<void> {
	await db.transaction(async (tx) => {
		await tx.execute("DELETE FROM lotto_draw_odd_even_stats", []);
		await tx.execute("DELETE FROM lotto_draw_color_stats", []);
		await tx.execute("DELETE FROM lotto_draw_section_stats", []);
		await tx.execute("DELETE FROM lotto_draw_consecutive_stats", []);
		await tx.execute("DELETE FROM lotto_draw_high_low_stats", []);
		await tx.execute("DELETE FROM lotto_draw_repeat_stats", []);
		await tx.execute("DELETE FROM lotto_draw_unit_digit_stats", []);
		await tx.execute("DELETE FROM lotto_draw_ac_stats", []);
		await tx.execute("DELETE FROM lotto_draw_bonus_stats", []);
		await tx.execute("DELETE FROM lotto_number_stats", []);
		await tx.execute("DELETE FROM lotto_number_pair_stats", []);
		await tx.execute("DELETE FROM lotto_bonus_number_stats", []);
		await tx.execute(
			"DELETE FROM sqlite_sequence WHERE name = 'lotto_number_pair_stats'",
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_odd_even_stats (round, odd_count, even_count, numbers_sum, updated_at)
			SELECT
				round,
				((draw_number_1 % 2) + (draw_number_2 % 2) + (draw_number_3 % 2) + (draw_number_4 % 2) + (draw_number_5 % 2) + (draw_number_6 % 2)),
				(6 - ((draw_number_1 % 2) + (draw_number_2 % 2) + (draw_number_3 % 2) + (draw_number_4 % 2) + (draw_number_5 % 2) + (draw_number_6 % 2))),
				(draw_number_1 + draw_number_2 + draw_number_3 + draw_number_4 + draw_number_5 + draw_number_6),
				CURRENT_TIMESTAMP
			FROM lotto_draw_results
			ORDER BY round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_color_stats (round, yellow_count, blue_count, red_count, grey_count, green_count, updated_at)
			SELECT
				r.round,
				SUM(CASE WHEN d.color = 'yellow' THEN 1 ELSE 0 END),
				SUM(CASE WHEN d.color = 'blue' THEN 1 ELSE 0 END),
				SUM(CASE WHEN d.color = 'red' THEN 1 ELSE 0 END),
				SUM(CASE WHEN d.color = 'grey' THEN 1 ELSE 0 END),
				SUM(CASE WHEN d.color = 'green' THEN 1 ELSE 0 END),
				CURRENT_TIMESTAMP
			FROM lotto_draw_results r
			JOIN lotto_number_details d
				ON d.number IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6)
			GROUP BY r.round
			ORDER BY r.round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_section_stats (round, section_1_10, section_11_20, section_21_30, section_31_40, section_41_45, updated_at)
			SELECT
				r.round,
				SUM(CASE WHEN d.section = 1 THEN 1 ELSE 0 END),
				SUM(CASE WHEN d.section = 2 THEN 1 ELSE 0 END),
				SUM(CASE WHEN d.section = 3 THEN 1 ELSE 0 END),
				SUM(CASE WHEN d.section = 4 THEN 1 ELSE 0 END),
				SUM(CASE WHEN d.section = 5 THEN 1 ELSE 0 END),
				CURRENT_TIMESTAMP
			FROM lotto_draw_results r
			JOIN lotto_number_details d
				ON d.number IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6)
			GROUP BY r.round
			ORDER BY r.round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_consecutive_stats (round, consecutive_pairs_count, updated_at)
			SELECT
				round,
				(CASE WHEN draw_number_2 = draw_number_1 + 1 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_3 = draw_number_2 + 1 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_4 = draw_number_3 + 1 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_5 = draw_number_4 + 1 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_6 = draw_number_5 + 1 THEN 1 ELSE 0 END),
				CURRENT_TIMESTAMP
			FROM lotto_draw_results
			ORDER BY round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_high_low_stats (round, low_count, high_count, updated_at)
			SELECT
				round,
				(CASE WHEN draw_number_1 BETWEEN 1 AND 22 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_2 BETWEEN 1 AND 22 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_3 BETWEEN 1 AND 22 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_4 BETWEEN 1 AND 22 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_5 BETWEEN 1 AND 22 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_6 BETWEEN 1 AND 22 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 BETWEEN 23 AND 45 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_2 BETWEEN 23 AND 45 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_3 BETWEEN 23 AND 45 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_4 BETWEEN 23 AND 45 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_5 BETWEEN 23 AND 45 THEN 1 ELSE 0 END +
				 CASE WHEN draw_number_6 BETWEEN 23 AND 45 THEN 1 ELSE 0 END),
				CURRENT_TIMESTAMP
			FROM lotto_draw_results
			ORDER BY round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_unit_digit_stats (round, digit_0_count, digit_1_count, digit_2_count, digit_3_count, digit_4_count, digit_5_count, digit_6_count, digit_7_count, digit_8_count, digit_9_count, updated_at)
			SELECT
				round,
				(CASE WHEN draw_number_1 % 10 = 0 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 0 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 0 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 0 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 0 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 0 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 1 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 1 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 1 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 1 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 1 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 1 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 2 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 2 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 2 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 2 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 2 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 2 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 3 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 3 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 3 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 3 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 3 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 3 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 4 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 4 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 4 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 4 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 4 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 4 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 5 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 5 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 5 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 5 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 5 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 5 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 6 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 6 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 6 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 6 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 6 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 6 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 7 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 7 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 7 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 7 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 7 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 7 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 8 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 8 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 8 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 8 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 8 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 8 THEN 1 ELSE 0 END),
				(CASE WHEN draw_number_1 % 10 = 9 THEN 1 ELSE 0 END + CASE WHEN draw_number_2 % 10 = 9 THEN 1 ELSE 0 END + CASE WHEN draw_number_3 % 10 = 9 THEN 1 ELSE 0 END + CASE WHEN draw_number_4 % 10 = 9 THEN 1 ELSE 0 END + CASE WHEN draw_number_5 % 10 = 9 THEN 1 ELSE 0 END + CASE WHEN draw_number_6 % 10 = 9 THEN 1 ELSE 0 END),
				CURRENT_TIMESTAMP
			FROM lotto_draw_results
			ORDER BY round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_repeat_stats (round, repeat_count, updated_at)
			SELECT
				r.round,
				COALESCE(
					CASE WHEN prev.draw_number_1 IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END +
					CASE WHEN prev.draw_number_2 IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END +
					CASE WHEN prev.draw_number_3 IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END +
					CASE WHEN prev.draw_number_4 IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END +
					CASE WHEN prev.draw_number_5 IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END +
					CASE WHEN prev.draw_number_6 IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END,
					0
				),
				CURRENT_TIMESTAMP
			FROM lotto_draw_results r
			LEFT JOIN lotto_draw_results prev ON prev.round = r.round - 1
			ORDER BY r.round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_ac_stats (round, ac_value, updated_at)
			SELECT
				r.round,
				(
					SELECT COUNT(DISTINCT diff_val) - 1
					FROM (
						SELECT ABS(r.draw_number_2 - r.draw_number_1) AS diff_val
						UNION SELECT ABS(r.draw_number_3 - r.draw_number_1)
						UNION SELECT ABS(r.draw_number_4 - r.draw_number_1)
						UNION SELECT ABS(r.draw_number_5 - r.draw_number_1)
						UNION SELECT ABS(r.draw_number_6 - r.draw_number_1)
						UNION SELECT ABS(r.draw_number_3 - r.draw_number_2)
						UNION SELECT ABS(r.draw_number_4 - r.draw_number_2)
						UNION SELECT ABS(r.draw_number_5 - r.draw_number_2)
						UNION SELECT ABS(r.draw_number_6 - r.draw_number_2)
						UNION SELECT ABS(r.draw_number_4 - r.draw_number_3)
						UNION SELECT ABS(r.draw_number_5 - r.draw_number_3)
						UNION SELECT ABS(r.draw_number_6 - r.draw_number_3)
						UNION SELECT ABS(r.draw_number_5 - r.draw_number_4)
						UNION SELECT ABS(r.draw_number_6 - r.draw_number_4)
						UNION SELECT ABS(r.draw_number_6 - r.draw_number_5)
					)
				),
				CURRENT_TIMESTAMP
			FROM lotto_draw_results r
			ORDER BY r.round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_draw_bonus_stats (round, bonus_number, color, section, is_odd, is_high, updated_at)
			SELECT
				r.round,
				r.bonus_number,
				d.color,
				d.section,
				CASE WHEN r.bonus_number % 2 = 1 THEN 1 ELSE 0 END,
				CASE WHEN r.bonus_number >= 23 THEN 1 ELSE 0 END,
				CURRENT_TIMESTAMP
			FROM lotto_draw_results r
			JOIN lotto_number_details d ON d.number = r.bonus_number
			ORDER BY r.round`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_number_stats (number, draw_count, bonus_count, last_draw_round, updated_at)
			SELECT
				d.number,
				COALESCE(SUM(CASE WHEN d.number IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END), 0),
				COALESCE(SUM(CASE WHEN d.number = r.bonus_number THEN 1 ELSE 0 END), 0),
				MAX(CASE WHEN d.number IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN r.round END),
				CURRENT_TIMESTAMP
			FROM lotto_number_details d
			LEFT JOIN lotto_draw_results r ON d.number IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6, r.bonus_number)
			GROUP BY d.number
			ORDER BY d.number`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_bonus_number_stats (number, bonus_count, main_count, combined_count, last_bonus_round, updated_at)
			SELECT
				d.number,
				COALESCE(SUM(CASE WHEN r.bonus_number = d.number THEN 1 ELSE 0 END), 0),
				COALESCE(SUM(CASE WHEN d.number IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END), 0),
				COALESCE(SUM(CASE WHEN d.number IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6) THEN 1 ELSE 0 END), 0) +
				COALESCE(SUM(CASE WHEN r.bonus_number = d.number THEN 1 ELSE 0 END), 0),
				MAX(CASE WHEN r.bonus_number = d.number THEN r.round END),
				CURRENT_TIMESTAMP
			FROM lotto_number_details d
			LEFT JOIN lotto_draw_results r ON d.number IN (r.draw_number_1, r.draw_number_2, r.draw_number_3, r.draw_number_4, r.draw_number_5, r.draw_number_6, r.bonus_number)
			GROUP BY d.number
			ORDER BY d.number`,
			[],
		);

		await tx.execute(
			`INSERT INTO lotto_number_pair_stats (number_a, number_b, pair_count, updated_at)
			SELECT
				number_a,
				number_b,
				COUNT(*) as pair_count,
				CURRENT_TIMESTAMP
			FROM (
				SELECT MIN(draw_number_1, draw_number_2) as number_a, MAX(draw_number_1, draw_number_2) as number_b FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_1, draw_number_3), MAX(draw_number_1, draw_number_3) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_1, draw_number_4), MAX(draw_number_1, draw_number_4) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_1, draw_number_5), MAX(draw_number_1, draw_number_5) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_1, draw_number_6), MAX(draw_number_1, draw_number_6) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_2, draw_number_3), MAX(draw_number_2, draw_number_3) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_2, draw_number_4), MAX(draw_number_2, draw_number_4) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_2, draw_number_5), MAX(draw_number_2, draw_number_5) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_2, draw_number_6), MAX(draw_number_2, draw_number_6) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_3, draw_number_4), MAX(draw_number_3, draw_number_4) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_3, draw_number_5), MAX(draw_number_3, draw_number_5) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_3, draw_number_6), MAX(draw_number_3, draw_number_6) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_4, draw_number_5), MAX(draw_number_4, draw_number_5) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_4, draw_number_6), MAX(draw_number_4, draw_number_6) FROM lotto_draw_results
				UNION ALL SELECT MIN(draw_number_5, draw_number_6), MAX(draw_number_5, draw_number_6) FROM lotto_draw_results
			) pairs
			GROUP BY number_a, number_b
			ORDER BY number_a, number_b`,
			[],
		);
		// Check all derived tables before committing so an incomplete rebuild
		// cannot replace the last usable statistics.
		const result = await getLottoStatsHealth((sql, params) => tx.query(sql, params));
		if (result.drawCount === 0 || result.staleSources.length)
			throw new Error(`Incomplete lotto statistics: ${result.staleSources.join(", ")}`);
	});
}

export async function reconcileLottoStats(
	db: StatsDb,
	force = false,
): Promise<LottoStatsReconcileResult> {
	const health = await getLottoStatsHealth(db.query);
	if (health.drawCount === 0) {
		return {
			rebuilt: false,
			latestDrawRound: 0,
			drawCount: 0,
			staleSources: [],
			lastUpdatedAt: null,
		};
	}

	if (!force && health.staleSources.length === 0) {
		console.info(
			`[${new Date().toISOString()}] ℹ️ lotto derived stats already in sync through round ${health.latestDrawRound}`,
		);
		return {
			rebuilt: false,
			latestDrawRound: health.latestDrawRound,
			drawCount: health.drawCount,
			staleSources: [],
			lastUpdatedAt: health.latestDrawUpdatedAt,
		};
	}

	console.info(
		`[${new Date().toISOString()}] 🔄 rebuilding lotto derived stats${force ? " (forced)" : ""}: ${health.staleSources.join(", ")}`,
	);

	await rebuildDerivedStats(db);

	return {
		rebuilt: true,
		latestDrawRound: health.latestDrawRound,
		drawCount: health.drawCount,
		staleSources: health.staleSources,
		lastUpdatedAt: new Date().toISOString(),
	};
}
