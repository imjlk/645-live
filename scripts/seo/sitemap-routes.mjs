import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OG_DESIGN_VERSION } from "../../config/og.mjs";

/**
 * @typedef {object} SitemapEntry
 * @property {string} path
 * @property {string} changefreq
 * @property {string} priority
 * @property {string} [source]
 * @property {string} [lastmod]
 * @property {string} [image]
 * @property {string} [imageTitle]
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const WEB_ROOT = path.join(REPO_ROOT, "pages", "www");
const NEWS_ROOT = path.join(WEB_ROOT, "src", "content", "news");
const NEWS_OG_CACHE_BUSTER = OG_DESIGN_VERSION;
const RECENT_ROUNDS = [10, 20, 50, 100];
const RECENT_SECTIONS = [
	"ac",
	"colors",
	"high-low",
	"odd-even",
	"repeat",
	"sections",
	"unit-digit",
];

function readNewsFiles() {
	return fs
		.readdirSync(NEWS_ROOT)
		.filter((fileName) => fileName.endsWith(".mdx"))
		.sort()
		.map((fileName) => {
			const filePath = path.join(NEWS_ROOT, fileName);
			const source = fs.readFileSync(filePath, "utf8");
			const slug = fileName.replace(/\.mdx$/, "");
			const title = source.match(/^title:\s*["']?([^"'\n]+)["']?/m)?.[1];
			const date = source.match(/^date:\s*["']?([^"'\n]+)["']?/m)?.[1];
			const publishedAt =
				source.match(/^publishedAt:\s*["']?([^"'\n]+)["']?/m)?.[1] || undefined;
			const updatedAt =
				source.match(/^updatedAt:\s*["']?([^"'\n]+)["']?/m)?.[1] || undefined;

			return {
				slug,
				title,
				date,
				publishedAt,
				updatedAt,
				filePath,
			};
		});
}

function buildNewsOgPath(slug, updatedAt, publishedAt, date) {
	const params = new URLSearchParams();
	params.set("rev", NEWS_OG_CACHE_BUSTER);
	const version = updatedAt || publishedAt || date;
	if (version) {
		params.set("v", version);
	}

	const query = params.toString();
	return query.length > 0 ? `/og/news/${slug}?${query}` : `/og/news/${slug}`;
}

function toYyyyMmDd(value) {
	if (!value) return undefined;
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return undefined;
	return date.toISOString().slice(0, 10);
}

function sourceFileLastMod(filePath) {
	try {
		return toYyyyMmDd(
			execFileSync(
				"git",
				["log", "-1", "--format=%cI", "--", path.relative(REPO_ROOT, filePath)],
				{ cwd: REPO_ROOT, encoding: "utf8" },
			).trim(),
		);
	} catch {
		return undefined;
	}
}

export function buildSitemapEntries() {
	const newsFiles = readNewsFiles();
	const staticEntries = [
		{
			path: "/",
			changefreq: "hourly",
			priority: "1.0",
			source: "src/routes/+page.svelte",
		},
		{
			path: "/news",
			changefreq: "daily",
			priority: "0.85",
			source: "src/routes/news/+page.svelte",
		},
		{
			path: "/stats",
			changefreq: "daily",
			priority: "0.85",
			source: "src/routes/stats/+page.svelte",
		},
		{
			path: "/guide",
			changefreq: "monthly",
			priority: "0.7",
			source: "src/routes/guide/+page.svelte",
		},
		{
			path: "/history",
			changefreq: "weekly",
			priority: "0.8",
			source: "src/routes/history/+page.svelte",
		},
		{
			path: "/qr-scan",
			changefreq: "monthly",
			priority: "0.5",
			source: "src/routes/qr-scan/+page.svelte",
		},
		{
			path: "/generator",
			changefreq: "weekly",
			priority: "0.8",
			source: "src/routes/generator/+page.svelte",
		},
		{
			path: "/generator/live",
			changefreq: "daily",
			priority: "0.7",
			source: "src/routes/generator/live/+page.svelte",
		},
		{
			path: "/winning-stores",
			changefreq: "weekly",
			priority: "0.7",
			source: "src/routes/winning-stores/+page.svelte",
		},
		{
			path: "/stats/bonus",
			changefreq: "daily",
			priority: "0.8",
			source: "src/routes/stats/bonus/+page.svelte",
		},
		{
			path: "/stats/ac",
			changefreq: "daily",
			priority: "0.75",
			source: "src/routes/stats/ac/+page.svelte",
		},
		{
			path: "/stats/odd-even",
			changefreq: "daily",
			priority: "0.75",
			source: "src/routes/stats/odd-even/+page.svelte",
		},
		{
			path: "/stats/high-low",
			changefreq: "daily",
			priority: "0.75",
			source: "src/routes/stats/high-low/+page.svelte",
		},
		{
			path: "/stats/colors",
			changefreq: "daily",
			priority: "0.75",
			source: "src/routes/stats/colors/+page.svelte",
		},
		{
			path: "/stats/sections",
			changefreq: "daily",
			priority: "0.75",
			source: "src/routes/stats/sections/+page.svelte",
		},
		{
			path: "/stats/pairs",
			changefreq: "daily",
			priority: "0.75",
			source: "src/routes/stats/pairs/+page.svelte",
		},
		{
			path: "/stats/repeat",
			changefreq: "daily",
			priority: "0.75",
			source: "src/routes/stats/repeat/+page.svelte",
		},
		{
			path: "/stats/unit-digit",
			changefreq: "daily",
			priority: "0.75",
			source: "src/routes/stats/unit-digit/+page.svelte",
		},
		{
			path: "/stats/numbers",
			changefreq: "daily",
			priority: "0.8",
			source: "src/routes/stats/numbers/+page.svelte",
		},
		{
			path: "/privacy",
			changefreq: "monthly",
			priority: "0.4",
			source: "src/routes/privacy/+page.svelte",
		},
		{
			path: "/terms-of-service",
			changefreq: "monthly",
			priority: "0.4",
			source: "src/routes/terms-of-service/+page.svelte",
		},
	];

	staticEntries.push(
		...[
			["/about", "about"],
			["/contact", "contact"],
			["/editorial-policy", "editorial-policy"],
			["/data-sources", "data-sources"],
			["/methodology", "methodology"],
			["/docs", "docs"],
			["/compare", "compare"],
			["/authors/645-live-auto-news", "authors/645-live-auto-news"],
		].map(([path, route]) => ({
			path,
			changefreq: "monthly",
			priority: "0.4",
			source: `src/routes/${route}/+page.svelte`,
		})),
	);

	const liveNumberEntries = Array.from({ length: 45 }, (_, index) => ({
		path: `/n/${index + 1}`,
		changefreq: "daily",
		priority: "0.8",
		source: "src/routes/n/[index]/+page.svelte",
	}));

	const storeRegions = JSON.parse(
		fs.readFileSync(path.join(WEB_ROOT, "src/lib/stores/regions.json"), "utf8"),
	);
	const regionalStoreEntries = ["all", ...Object.keys(storeRegions)].map(
		(region) => ({
			path: `/winning-stores/regions/${region}`,
			changefreq: "weekly",
			priority: "0.7",
		}),
	);

	const statsNumberEntries = Array.from({ length: 45 }, (_, index) => ({
		path: `/stats/numbers/${index + 1}`,
		changefreq: "daily",
		priority: "0.75",
		source: "src/routes/stats/numbers/[number]/+page.svelte",
	}));

	const statsRecentEntries = RECENT_SECTIONS.flatMap((section) =>
		RECENT_ROUNDS.map((rounds) => ({
			path: `/stats/${section}/recent/${rounds}`,
			changefreq: "daily",
			priority: "0.7",
			source: `src/routes/stats/${section}/recent/[rounds]/+page.svelte`,
		})),
	);

	const newsEntries = newsFiles.map((item) => ({
		path: `/news/posts/${item.slug}`,
		changefreq: "weekly",
		priority: "0.75",
		lastmod:
			toYyyyMmDd(item.updatedAt || item.publishedAt || item.date) ||
			sourceFileLastMod(item.filePath),
		image: buildNewsOgPath(
			item.slug,
			item.updatedAt,
			item.publishedAt,
			item.date,
		),
		imageTitle: item.title || undefined,
	}));

	/** @type {SitemapEntry[]} */
	const routeEntries = [
		...staticEntries,
		...liveNumberEntries,
		...statsNumberEntries,
		...regionalStoreEntries,
		...statsRecentEntries,
		...newsEntries,
	];
	const entries = routeEntries
		.map((entry) => {
			const sourcePath = entry.source
				? path.join(WEB_ROOT, entry.source)
				: undefined;

			return {
				path: entry.path,
				changefreq: entry.changefreq,
				priority: entry.priority,
				lastmod:
					entry.lastmod ||
					(/^\/(?:stats|n)(?:\/|$)|^\/(?:history|winning-stores)?$/.test(
						entry.path,
					)
						? undefined
						: sourcePath
							? sourceFileLastMod(sourcePath)
							: undefined),
				image: entry.image,
				imageTitle: entry.imageTitle,
			};
		})
		.filter(
			(entry, index, all) =>
				all.findIndex((candidate) => candidate.path === entry.path) === index,
		);

	return entries;
}
