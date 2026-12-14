import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
	analyzeRound,
	buildPreviousRoundContext,
	extractNewsLead,
	fallbackPayload,
	newsReference,
	renderMdx,
	sanitizeAiPayload,
} from "./generate-news-content.mjs";

const run = promisify(execFile);
const draw = {
	round: 1241,
	draw_date: "2026-09-12",
	bonus_number: 9,
	draw_number_1: 7,
	draw_number_2: 13,
	draw_number_3: 16,
	draw_number_4: 23,
	draw_number_5: 24,
	draw_number_6: 43,
	first_prize_winner_count: 18,
	first_prize_amount: 1_628_391_980,
	first_prize_accumulated_amount: 29_311_055_640,
	total_sell_amount: 60_959_044_746,
};
const previous = {
	...draw,
	round: 1240,
	draw_date: "2026-09-05",
	bonus_number: 27,
	draw_number_1: 11,
	draw_number_2: 13,
	draw_number_3: 19,
	draw_number_4: 20,
	draw_number_5: 31,
	draw_number_6: 44,
	first_prize_winner_count: 16,
	first_prize_amount: 1_791_817_758,
	total_sell_amount: 59_082_661_914,
};

test("1241 facts distinguish consecutive pairs, number bands, and previous-round overlap", () => {
	const analysis = analyzeRound(draw, []);
	assert.deepEqual(analysis.consecutiveNumbers, [[23, 24]]);
	assert.deepEqual(
		analysis.numberBands.map((band) => band.numbers.length),
		[1, 2, 2, 0, 1],
	);
	assert.equal(analysis.oddCount, 4);
	assert.equal(analysis.evenCount, 2);
	assert.equal(analysis.numberSum, 126);
	const context = buildPreviousRoundContext(analysis, previous);
	assert.deepEqual(context.repeatedNumbers, [13]);
	assert.equal(context.winnerDelta, 2);
	assert.equal(context.amountDelta, -163_425_778);
});

test("adjacent pairs use explicit 10/11 and 40/41 boundaries; bonus is excluded", () => {
	const result = analyzeRound(
		{
			...draw,
			draw_number_1: 10,
			draw_number_2: 11,
			draw_number_3: 12,
			draw_number_4: 30,
			draw_number_5: 40,
			draw_number_6: 41,
		},
		[],
	);
	assert.deepEqual(result.consecutiveNumbers, [
		[10, 11],
		[11, 12],
		[40, 41],
	]);
	assert.deepEqual(
		result.numberBands.map((band) => band.numbers.length),
		[1, 2, 1, 1, 1],
	);
});

for (const [angle, numbers, expected] of [
	[
		"range",
		[2, 8, 14, 20, 26, 30],
		"1~10번 2개, 11~20번 2개, 21~30번 2개, 31~40번 0개, 41~45번 0개",
	],
	[
		"band",
		[1, 12, 14, 18, 33, 45],
		"1~10번 1개, 11~20번 3개, 21~30번 0개, 31~40번 1개, 41~45번 1개",
	],
]) {
	test(`a ${angle} lead preserves all five band counts in the article`, () => {
		const row = { ...draw };
		numbers.forEach((number, index) => {
			row[`draw_number_${index + 1}`] = number;
		});
		const analysis = analyzeRound(row, []);
		const payload = fallbackPayload(row, analysis, null);
		assert.equal(payload.angle, angle);
		const mdx = renderMdx(row, analysis, payload);
		assert.ok(mdx.includes(expected), `Missing distribution: ${expected}`);
	});
}

test("missing comparison values are not interpreted as zero, and older draws are not adjacent", () => {
	const analysis = analyzeRound(draw, []);
	for (const invalid of [
		null,
		{ ...previous, round: 1239 },
		{ ...previous, first_prize_amount: null },
		{ ...previous, draw_number_6: null },
	]) {
		assert.equal(buildPreviousRoundContext(analysis, invalid), null);
	}
	assert.throws(
		() => analyzeRound({ ...draw, first_prize_amount: null }, []),
		/Incomplete draw/,
	);
	assert.throws(
		() => analyzeRound({ ...draw, draw_number_1: 13 }, []),
		/Incomplete draw/,
	);
});

test("purchase methods only count first-prize records, not second-prize rows or unique locations", () => {
	const sameShop = { address: "서울 중구 테스트길", store_name: "테스트점" };
	const analysis = analyzeRound(draw, [
		{ ...sameShop, win_type: "1등", selection_type: "자동" },
		{ ...sameShop, win_type: "1등", selection_type: "수동" },
		{ ...sameShop, win_type: "2등", selection_type: "자동" },
	]);
	assert.equal(analysis.storesCount, 3);
	assert.equal(analysis.firstStoreCount, 2);
	assert.equal(analysis.autoCount, 1);
	assert.equal(analysis.manualCount, 1);
});

test("AI output cannot replace computed number facts with unsupported analysis", () => {
	const analysis = analyzeRound(draw, []);
	const fallback = fallbackPayload(draw, analysis, previous);
	const payload = sanitizeAiPayload(
		{ bullet_points: ["20번대에 번호가 몰린 이례적인 회차다."] },
		draw.round,
		fallback,
	);
	assert.deepEqual(payload.bullet_points, fallback.bullet_points);
	assert.match(payload.bullet_points[3], /13번으로 1개/);
	assert.match(payload.insight, /163,425,778원 줄었다/);
});

test("a draw with no first prize does not compare a zero payout with a paid-out draw", () => {
	const noWinner = {
		...draw,
		first_prize_winner_count: 0,
		first_prize_amount: 0,
	};
	const payload = fallbackPayload(
		noWinner,
		analyzeRound(noWinner, []),
		previous,
	);
	assert.doesNotMatch(payload.insight, /당첨금은.*줄었다/);
	assert.match(payload.lead, /1등 당첨 게임은 나오지 않았다/);
});

test("reference lead extraction works with DrawSummary and the legacy Card layout", () => {
	assert.equal(
		extractNewsLead(
			"<DrawSummary round={1241} />\n\n새 기사 도입문.\n\n## 번호 구성과 비교\n- 번호",
		),
		"새 기사 도입문.",
	);
	assert.equal(
		extractNewsLead("<Card>결과</Card>\n\n이전 도입문.\n\n## 당첨번호\n1, 2"),
		"이전 도입문.",
	);
});

test("a repeated angle is demoted in a batch and after reading the article back", () => {
	const analysis = analyzeRound(draw, []);
	const first = fallbackPayload(draw, analysis, previous);
	assert.equal(first.angle, "pairs");
	assert.match(first.title, /23·24/);
	const mdx = renderMdx(draw, analysis, first);
	const reference = newsReference(mdx, draw.round);
	assert.equal(reference.lead, first.lead);
	assert.equal(reference.insight, first.insight);
	assert.equal(reference.angle, "pairs");
	const next = { ...draw, round: 1242 };
	const alternate = fallbackPayload(next, analyzeRound(next, []), draw, [
		reference,
	]);
	assert.notEqual(alternate.angle, "pairs");
	assert.doesNotMatch(alternate.title, /나란히/);
	const alternateMdx = renderMdx(next, analyzeRound(next, []), alternate);
	assert.ok(mdx.indexOf("## 번호 구성") < mdx.indexOf(`## ${first.heading}`));
	assert.ok(
		alternateMdx.indexOf("## 번호 구성") >
			alternateMdx.indexOf(`## ${alternate.heading}`),
	);
	assert.equal(
		newsReference(alternateMdx, next.round).insight,
		alternate.insight,
	);
});

test("stale openings and malformed amounts fall back without discarding a fresh second section", () => {
	const base = fallbackPayload(draw, analyzeRound(draw, []), previous);
	const insight = "한 게임에 돌아가는 당첨금은 1,628,391,980원이다.";
	const oldLead = "제1240회 추첨에서 1등 16게임이 나왔다.";
	const nextLead = "제1241회 추첨에서 1등 18게임이 나왔다.";
	const result = sanitizeAiPayload(
		{ lead: nextLead, summary: base.title, insight },
		1241,
		base,
		[{ lead: oldLead }],
	);
	assert.equal(result.lead, base.lead);
	assert.equal(result.summary, base.summary);
	assert.equal(result.insight, insight);
	for (const bad of [
		"1등은 2,814,559,6128원이다.",
		"총액은 1원이 아니라 1,628,391,980원이다.",
		"제1255회 결과다.",
		"한 게임에 999,999원이다.",
		"이번 회차 본 번호는 7, 13, 16, 23, 24, 43번이다.",
		"21~30번 구간에 두 개가 몰렸다.",
	]) {
		assert.equal(
			sanitizeAiPayload({ lead: bad, insight }, 1241, base).lead,
			base.lead,
		);
	}
});

test("a paraphrased list summary must add to the headline and lead", () => {
	const base = fallbackPayload(draw, analyzeRound(draw, []), previous);
	const lead = "1등은 18게임으로 게임당 1,628,391,980원이 돌아간다.";
	const summary =
		"한 게임에 1,628,391,980원씩 받는 당첨 게임은 모두 18게임이다.";
	assert.equal(
		sanitizeAiPayload({ lead, summary }, draw.round, base).summary,
		base.summary,
	);
	const fresh = "21~30번 구간에서는 23번과 24번이 함께 나왔다.";
	assert.equal(
		sanitizeAiPayload({ lead, summary: fresh }, draw.round, base).summary,
		fresh,
	);
});

test("the lone odd number in round 1253 comes from the draw, even when the model names an even number", () => {
	const row = {
		...draw,
		round: 1253,
		draw_number_1: 6,
		draw_number_2: 12,
		draw_number_3: 16,
		draw_number_4: 20,
		draw_number_5: 32,
		draw_number_6: 41,
		bonus_number: 18,
	};
	const base = fallbackPayload(row, analyzeRound(row, []), {
		...previous,
		round: 1252,
		first_prize_winner_count: row.first_prize_winner_count,
	});
	const payload = sanitizeAiPayload(
		{
			summary: "홀수는 6번 하나였다.",
			lead: "1등 당첨 게임 수는 두 회 연속 같았다.",
			insight: "6번만 홀수다.",
		},
		1253,
		base,
	);
	assert.match(payload.summary, /홀수는 41번 하나/);
	assert.match(payload.lead, /두 회 연속 같았다/);
	assert.equal(payload.insight, base.insight);
	const mdx = renderMdx(row, analyzeRound(row, []), payload);
	assert.doesNotMatch(mdx, /홀수는 6번|6번만 홀수/);
});

test("only measured facts are eligible for headings without a previous draw", () => {
	const row = {
		...draw,
		draw_number_1: 1,
		draw_number_2: 3,
		draw_number_3: 5,
		draw_number_4: 11,
		draw_number_5: 19,
		draw_number_6: 41,
	};
	const base = fallbackPayload(row, analyzeRound(row, []), null);
	assert.match(base.title, /홀수가 6개/);
	assert.doesNotMatch(
		[base.title, base.lead, base.heading, base.insight, base.summary].join(" "),
		/직전|제1240회|증가|줄었다/,
	);
});

test("purchase-method coverage counts known first-prize records and skips incomplete splits", () => {
	const stores = [
		{ address: "서울 중구", win_type: "1등", selection_type: "자동" },
		{ address: "서울 중구", win_type: "2등", selection_type: "수동" },
	];
	const story = (rows) =>
		fallbackPayload(draw, analyzeRound(draw, rows), previous, [
			{ angle: "pairs" },
		]);
	assert.match(
		story(stores).insight,
		/1등 판매점 기록 1건의 구매 방식은 자동 1건/,
	);
	assert.doesNotMatch(
		story([...stores, { address: "서울 중구", win_type: "1등" }]).heading,
		/구매 방식/,
	);
});

test("target-round generation fetches its predecessor without rewriting the previous article", async (t) => {
	const workdir = await fs.mkdtemp(path.join(os.tmpdir(), "645-news-test-"));
	const requestedRounds = [];
	const server = http.createServer((request, response) => {
		const url = new URL(request.url, "http://localhost");
		const round = Number(url.searchParams.get("filter[round][$eq]"));
		let records = [];
		if (url.pathname.endsWith("/lotto_draw_results")) {
			requestedRounds.push(round);
			records = round === 1241 ? [draw] : round === 1240 ? [previous] : [];
		} else if (url.pathname.endsWith("/lotto_winning_stores")) {
			records = [
				{
					win_type: "1등",
					selection_type: "자동",
					address: "서울 중구",
					store_name: "테스트점",
				},
			];
		}
		response.writeHead(200, { "content-type": "application/json" });
		response.end(JSON.stringify({ records }));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(async () => {
		await new Promise((resolve) => server.close(resolve));
		await fs.rm(workdir, { recursive: true, force: true });
	});
	const newsDir = path.join(workdir, "pages/www/src/content/news");
	await fs.mkdir(newsDir, { recursive: true });
	await fs.writeFile(path.join(newsDir, "lotto-1240.mdx"), "existing article");
	await run(
		process.execPath,
		[fileURLToPath(new URL("./generate-news-content.mjs", import.meta.url))],
		{
			cwd: workdir,
			timeout: 10_000,
			env: {
				...process.env,
				ROUND: "1241",
				FORCE: "true",
				USE_AI: "false",
				NEWS_PREVIEW: "false",
				MAX_GENERATE_ROUNDS: "0",
				TRAILBASE_URL: `http://127.0.0.1:${server.address().port}`,
			},
		},
	);
	assert.deepEqual(requestedRounds, [1241, 1240]);
	const article = await fs.readFile(
		path.join(newsDir, "lotto-1241.mdx"),
		"utf8",
	);
	assert.match(article, /직전 제1240회와 겹친 본 번호는 13번으로 1개/);
	assert.match(article, /## 번호 구성과 비교/);
	assert.doesNotMatch(article, /## 특이점 분석/);
	assert.equal(
		await fs.readFile(path.join(newsDir, "lotto-1240.mdx"), "utf8"),
		"existing article",
	);
});

test("preview uses GLM-5.4 with both response formats and never rewrites a published article", async (t) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "645-news-preview-"));
	const requests = [];
	const server = http.createServer(async (req, res) => {
		res.setHeader("content-type", "application/json");
		const url = new URL(req.url, "http://localhost");
		if (url.pathname === "/chat/completions") {
			let body = "";
			for await (const chunk of req) body += chunk;
			requests.push(JSON.parse(body));
			const payload = {
				lead: "23번과 24번이 나란히 나왔다.",
				insight: "직전보다 1등이 2게임 늘었다.",
			};
			res.end(
				JSON.stringify({
					choices: [
						{
							message:
								requests.length === 1
									? {}
									: { content: JSON.stringify(payload) },
						},
					],
				}),
			);
			return;
		}
		const round = Number(url.searchParams.get("filter[round][$eq]"));
		const records = url.pathname.endsWith("lotto_draw_results")
			? [round === 1241 ? draw : previous]
			: url.pathname.endsWith("lotto_winning_stores")
				? [{ win_type: "1등", address: "서울 중구" }]
				: [];
		res.end(JSON.stringify({ records }));
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(async () => {
		await new Promise((resolve) => server.close(resolve));
		await fs.rm(dir, { recursive: true, force: true });
	});
	const base = `http://127.0.0.1:${server.address().port}`;
	const newsDir = path.join(dir, "pages/www/src/content/news");
	await fs.mkdir(newsDir, { recursive: true });
	const existing = path.join(newsDir, "lotto-1241.mdx");
	await fs.writeFile(existing, "original");
	const { stdout } = await run(
		process.execPath,
		[fileURLToPath(new URL("./generate-news-content.mjs", import.meta.url))],
		{
			cwd: dir,
			timeout: 10000,
			env: {
				...process.env,
				ROUND: "1241",
				MAX_GENERATE_ROUNDS: "0",
				TRAILBASE_URL: base,
				ZAI_BASE_URL: base,
				ZAI_API_KEY: "test-only",
				ZAI_MODEL: "",
				USE_AI: "true",
				NEWS_PREVIEW: "true",
				FORCE: "true",
			},
		},
	);
	assert.equal(requests.length, 2);
	assert.ok(
		requests.every(
			(r) => r.model === "glm-5.4" && r.messages[1].content.includes("23·24"),
		),
	);
	assert.equal(requests[0].tools[0].function.name, "save_news_payload");
	assert.equal(requests[1].response_format.type, "json_object");
	assert.match(stdout, /23번과 24번이 나란히 나왔다/);
	assert.equal(await fs.readFile(existing, "utf8"), "original");
});
