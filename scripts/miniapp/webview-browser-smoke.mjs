// Run the JavaScript from the uploadable artifact, with all non-local requests
// blocked. Unit tests cannot detect bundler interoperability failures on boot.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { AITReader } from "@apps-in-toss/ait-format";
import { chromium } from "playwright";

const reader = AITReader.fromBuffer(
	await readFile(new URL("../../apps/toss/645-live.ait", import.meta.url)),
);
const entries = new Set(reader.listEntries());
const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	async fetch(request) {
		const path = new URL(request.url).pathname;
		const asset = "sources" + path;
		const entry = entries.has(asset) ? asset : "sources/index.html";
		const type = entry.endsWith(".js")
			? "text/javascript"
			: entry.endsWith(".css")
				? "text/css"
				: entry.endsWith(".html")
					? "text/html"
					: "application/octet-stream";
		return new Response(await reader.readEntry(entry), {
			headers: { "Content-Type": type },
		});
	},
});
let browser;
try {
	browser = await chromium.launch({
		channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL,
	});
	const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.route("**/*", (route) =>
		new URL(route.request().url()).origin === server.url.origin
			? route.continue()
			: route.abort(),
	);
	await page.goto(server.url.href);
	const tab = (name) => page.getByRole("tab", { name, exact: true });
	await tab("번호 만들기").waitFor();
	await tab("실시간").click();
	await page.waitForURL("**/live");
	await page.goBack();
	await page.waitForURL(server.url.href);
	await tab("번호 만들기").waitFor();
	await page.goto(new URL("/ad-free", server.url).href);
	await page
		.getByRole("heading", { name: "배너·번호 생성 광고 제거" })
		.waitFor();
	await page.getByText("맞춤 설정 · 상세 분석 · 출석 복구").waitFor();
	assert.equal(
		await page.getByRole("button", { name: /에 구매하기/ }).count(),
		0,
	);
	await page.goto(new URL("/unknown-route", server.url).href);
	await page.getByRole("button", { name: "번호 생성기로 돌아가기" }).click();
	await tab("번호 만들기").waitFor();
	// A recipient with no saved combinations or authenticated bridge can read
	// a public result and reach the generator even if the round is unavailable.
	await page.route("**/api/app/v1/lotto/generation-results*", (route) =>
		route.fulfill({
			headers: { "access-control-allow-origin": "*" },
			json: {
				currentRound: 1257,
				nextBeforeRound: null,
				serverTime: 1798360000000,
				rounds: [
					{
						round: 1256,
						totalGenerations: 0,
						comparedGenerations: 0,
						status: "ready",
						rankCounts: [0, 0, 0, 0, 0, 0],
						closesAt: 1798282800000,
						updatedAt: 1798287000000,
						draw: {
							round: 1256,
							numbers: [9, 10, 15, 21, 23, 40],
							bonus: 28,
							drawDate: "2026-12-26",
						},
					},
				],
			},
		}),
	);
	const make = page.getByRole("button", { name: "이번 회차 번호 만들러 가기" });
	for (const path of [
		"/results?round=1256&entry=share_saved",
		"/results?referrer=search",
	]) {
		await page.goto(new URL(path, server.url).href);
		await page.getByText("2026.12.26 추첨").waitFor({ timeout: 8000 });
		await make.click({ timeout: 5000 });
		await page.waitForURL(server.url.href);
		await tab("번호 만들기").waitFor();
	}
	await page.route("**/api/app/v1/lotto/generation-results*", (route) =>
		route.abort(),
	);
	await page.goto(
		new URL("/results?round=1256&entry=share_public", server.url).href,
	);
	await page
		.getByRole("button", { name: "다시 불러오기" })
		.waitFor({ timeout: 8000 });
	await make.click({ timeout: 5000 });
	await tab("번호 만들기").waitFor();
	assert.deepEqual(errors, []);
	console.log(
		"Packaged WebView boot, tab navigation, browser back and direct entry passed",
	);
} finally {
	await browser?.close();
	server.stop(true);
}
