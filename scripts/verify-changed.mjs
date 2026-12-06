#!/usr/bin/env node
// Run the checks that cover the files changed since the base branch
// (committed, staged, unstaged and untracked). Mirrors the CI steps so a
// change can be validated locally with one command:
//
//   bun run verify:changed            # against origin/main
//   bun run verify:changed -- --base main --dry-run
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name) => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const base = option("--base") ?? "origin/main";
const dryRun = args.includes("--dry-run");

// Stop on a Git failure instead of treating it as "nothing changed".
const git = (...command) => {
	const result = spawnSync("git", command, { encoding: "utf8" });
	if (result.error || result.status !== 0) {
		console.error(
			`git ${command.join(" ")} failed: ${result.error?.message ?? result.stderr.trim()}`,
		);
		process.exit(2);
	}
	return result.stdout;
};
const mergeBase = git("merge-base", base, "HEAD").trim();
// NUL-delimited so spaces and non-ASCII paths stay intact.
const changed = [
	...new Set(
		[
			git("diff", "-z", "--name-only", mergeBase),
			git("ls-files", "-z", "--others", "--exclude-standard"),
		]
			.join("\0")
			.split("\0")
			.filter(Boolean),
	),
];

const www = [
	"bun run www check",
	"bun test pages/www/src/lib/generator pages/www/adapter/worker.test.ts pages/www/src/lib/server/request-policy.test.ts pages/www/src/routes/qr-scan/scan-service.test.ts pages/www/src/lib/utils/qr-scan-identity.test.ts pages/www/src/lib/utils/lotto-round.test.ts",
	"node --test pages/www/src/lib/trailbase/read-retry.test.mjs",
	"bun test pages/www/src/lib/seo/og.test.ts pages/www/src/lib/server/og-proxy.test.ts",
	// Same public TrailBase endpoint CI builds against (read-only data).
	"TRAILBASE_URL=${TRAILBASE_URL:-https://trail.645.live} PUBLIC_TRAILBASE_URL=${PUBLIC_TRAILBASE_URL:-https://trail.645.live} bun run www build",
];
const og = [
	"bun run og check",
	"bun --cwd packages/og-image-core check",
	"bun test packages/og-image-core/src workers/og-645-live/src pages/www/src/lib/seo/og.test.ts pages/www/src/lib/server/og-proxy.test.ts",
	"bun run og deploy --dry-run",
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
	// The Kit submodule feeds the web/miniapp packages and the Rust guest crates.
	[
		"vendor/trailbase-apps-in-toss-kit",
		[
			...miniapp,
			"bun run www check",
			"cargo fmt --manifest-path services/trailbase/miniapp-guest/Cargo.toml -- --check",
			"cargo test --manifest-path services/trailbase/miniapp-guest/Cargo.toml --locked",
		],
	],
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
// Always: repository invariants, then Biome on the changed files. Filenames go to Biome as arguments, never through a shell.
commands.add("bun test scripts/repo-checks");
// Regular files only: a submodule path is a directory Biome would walk.
const present = changed.filter(
	(file) => existsSync(file) && statSync(file).isFile(),
);

console.log(`${changed.length} changed file(s) since ${base}`);
const failed = [];
for (const command of commands) {
	console.log(`\n$ ${command}`);
	if (dryRun) continue;
	const result = spawnSync(command, { stdio: "inherit", shell: true });
	if (result.status !== 0) failed.push(command);
}
if (present.length) {
	const biome = [
		"biome",
		"ci",
		"--no-errors-on-unmatched",
		"--files-ignore-unknown=true",
		"--",
		...present,
	];
	console.log(`\n$ bunx biome ci <${present.length} changed file(s)>`);
	if (!dryRun) {
		const result = spawnSync("bunx", biome, { stdio: "inherit" });
		if (result.status !== 0) failed.push("biome ci (changed files)");
	}
}
if (failed.length) {
	console.error(`\nFailed:\n${failed.map((c) => `  ${c}`).join("\n")}`);
	process.exit(1);
}
