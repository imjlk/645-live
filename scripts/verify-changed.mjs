#!/usr/bin/env node
// Run the checks that cover the files changed since the base branch
// (committed, staged, unstaged and untracked). Mirrors the CI steps so a
// change can be validated locally with one command:
//
//   bun run verify:changed            # against origin/main
//   bun run verify:changed -- --base main --dry-run
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name) => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const base = option("--base") ?? "origin/main";
const dryRun = args.includes("--dry-run");

const git = (...command) =>
	spawnSync("git", command, { encoding: "utf8" }).stdout.trim();
const mergeBase = git("merge-base", base, "HEAD") || base;
const changed = [
	...new Set(
		[
			git("diff", "--name-only", mergeBase),
			git("ls-files", "--others", "--exclude-standard"),
		]
			.join("\n")
			.split("\n")
			.filter(Boolean),
	),
];

const www = [
	"bun run www check",
	"bun test pages/www/src/lib/generator pages/www/adapter/worker.test.ts pages/www/src/lib/server/request-policy.test.ts pages/www/src/routes/qr-scan/scan-service.test.ts pages/www/src/lib/utils/qr-scan-identity.test.ts pages/www/src/lib/utils/lotto-round.test.ts",
	"node --test pages/www/src/lib/trailbase/read-retry.test.mjs",
];
const og = [
	"bun run og check",
	"bun --cwd packages/og-image-core check",
	"bun test packages/og-image-core/src workers/og-645-live/src pages/www/src/lib/seo/og.test.ts pages/www/src/lib/server/og-proxy.test.ts",
];
const miniapp = ["bun run miniapp:check", "bun run miniapp:test"];
const worker = (dir, ...scripts) =>
	scripts.map((script) => `bun run --cwd workers/${dir} ${script}`);

// First matching prefix wins for each file; every matched group runs once.
const rules = [
	["pages/www/", www],
	[
		"packages/shared/",
		[
			"bun run --cwd packages/shared check",
			"bun test packages/shared/src",
			...www,
		],
	],
	["packages/api/", ["bun run --cwd packages/api check", "bun run www check"]],
	["packages/sdk/", ["bun run sdk check"]],
	["packages/cli/", ["bun run cli check"]],
	["packages/og-image-core/", og],
	["workers/og-645-live/", og],
	[
		"packages/trailbase-adapter/",
		[
			"bun --cwd packages/trailbase-adapter -- type-check",
			"bun --cwd packages/trailbase-adapter -- test --run",
		],
	],
	["packages/lotto-core/", miniapp],
	["apps/toss/", miniapp],
	["scripts/miniapp/", miniapp],
	[
		"workers/indexnow-645-live/",
		worker("indexnow-645-live", "check", "test", "deploy:dry-run"),
	],
	[
		"workers/news-scheduler-645-live/",
		worker("news-scheduler-645-live", "check", "test", "deploy:dry-run"),
	],
	["workers/auth-hasher-645-live/", worker("auth-hasher-645-live", "check")],
	[
		"services/trailbase/miniapp-guest/",
		[
			"cargo fmt --manifest-path services/trailbase/miniapp-guest/Cargo.toml -- --check",
			"cargo test --manifest-path services/trailbase/miniapp-guest/Cargo.toml --locked",
		],
	],
	[
		"scripts/news/",
		["node --test scripts/news/generate-news-content.test.mjs"],
	],
	[
		"scripts/ssg/",
		[
			"node --test scripts/ssg/public-data.test.mjs",
			"bun test scripts/ssg/activity-preview.test.ts",
		],
	],
];

const commands = new Set();
for (const file of changed) {
	const rule = rules.find(([prefix]) => file.startsWith(prefix));
	for (const command of rule?.[1] ?? []) commands.add(command);
}
// Always: repository invariants and Biome on the changed files that still
// exist (Biome skips paths its configuration ignores).
commands.add("bun test scripts/repo-checks");
const present = changed.filter((file) => existsSync(file));
if (present.length)
	commands.add(
		`bunx biome ci --no-errors-on-unmatched --files-ignore-unknown=true ${present
			.map((file) => JSON.stringify(file))
			.join(" ")}`,
	);

console.log(`${changed.length} changed file(s) since ${base}`);
const failed = [];
for (const command of commands) {
	console.log(`\n$ ${command}`);
	if (dryRun) continue;
	const result = spawnSync(command, { stdio: "inherit", shell: true });
	if (result.status !== 0) failed.push(command);
}
if (failed.length) {
	console.error(`\nFailed:\n${failed.map((c) => `  ${c}`).join("\n")}`);
	process.exit(1);
}
