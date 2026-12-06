// Repository rules that used to live as prose in AGENTS.md / CLAUDE.md.
// Each test replaces one written instruction with a check that fails CI.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const root = join(import.meta.dir, "../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const tracked = (...patterns: string[]) =>
	Bun.spawnSync(["git", "ls-files", "--", ...patterns], { cwd: root })
		.stdout.toString()
		.split("\n")
		.filter(Boolean);

type Manifest = { scripts?: Record<string, string> };
const manifest = (dir: string): Manifest =>
	JSON.parse(read(join(dir, "package.json")));

// Root aliases such as `"www": "bun --cwd pages/www --"`.
const rootScripts = manifest(".").scripts ?? {};
const aliases = new Map(
	Object.entries(rootScripts).flatMap(([name, command]) => {
		const match = command.match(/^bun --cwd (\S+) --$/);
		return match ? [[name, match[1]] as const] : [];
	}),
);

// A bare `bun run x` in a workspace README runs in that workspace.
function packageDirOf(doc: string): string {
	let dir = dirname(doc);
	while (dir !== "." && !existsSync(join(root, dir, "package.json")))
		dir = dirname(dir);
	return dir;
}

function resolveCommand(
	words: string[],
	baseDir: string,
): { dir: string; script: string } | null {
	const [first, second] = words;
	if (first === "--cwd")
		return words[2] ? { dir: second, script: words[2] } : null;
	const aliasDir = baseDir === "." ? aliases.get(first) : undefined;
	if (aliasDir) return second ? { dir: aliasDir, script: second } : null;
	return { dir: baseDir, script: first };
}

const hasScript = (dir: string, script: string) => {
	const names = Object.keys(manifest(dir).scripts ?? {});
	if (!script.includes("*")) return names.includes(script);
	const pattern = new RegExp(
		`^${script.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
	);
	return names.some((name) => pattern.test(name));
};

describe("documented commands", () => {
	const docs = tracked("*.md").filter(
		(path) =>
			!path.startsWith("vendor/") &&
			!path.includes("/content/") &&
			!path.includes("CHANGELOG") &&
			!path.startsWith(".sampo/changesets/") &&
			!path.startsWith("docs/reviews/"),
	);

	for (const doc of docs) {
		test(`${doc} only names scripts that exist`, () => {
			const missing: string[] = [];
			const text = read(doc);
			for (const [, args] of text.matchAll(/`bun run ([^`]+)`/g)) {
				const words = args.trim().split(/\s+/);
				// Workspace READMEs mix workspace-local and repo-root commands.
				const targets = [packageDirOf(doc), "."]
					.map((base) => resolveCommand(words, base))
					.filter((t): t is { dir: string; script: string } => t !== null);
				// `--cwd <dir> <script>` is resolved above; other options are skipped.
				if (
					targets.length === 0 ||
					(words[0].startsWith("-") && words[0] !== "--cwd")
				)
					continue;
				const found = targets.some(
					(t) =>
						existsSync(join(root, t.dir, "package.json")) &&
						hasScript(t.dir, t.script),
				);
				if (!found) missing.push(args);
			}
			for (const [, dir, script] of text.matchAll(
				/`npm --prefix (\S+) run (\S+)`/g,
			)) {
				if (!manifest(dir).scripts?.[script])
					missing.push(`npm ${dir} ${script}`);
			}
			expect(missing).toEqual([]);
		});
	}
});

describe("runtime data", () => {
	test("TrailBase runtime databases and secrets are never committed", () => {
		expect(
			tracked(
				"services/trailbase/traildepot/data",
				"services/trailbase/traildepot/secrets",
				"*.db",
				"*.db-wal",
				"*.db-shm",
			),
		).toEqual([]);
	});
});

describe("tooling", () => {
	test("Svelte components compile in runes mode", () => {
		expect(read("pages/www/svelte.config.js")).toMatch(/runes:\s*true/);
	});

	test("bun is the package manager (npm only for the wasm-guest build)", () => {
		expect(
			tracked(
				"**/package-lock.json",
				"**/yarn.lock",
				"**/pnpm-lock.yaml",
				"**/bun.lockb",
			).filter(
				(path) =>
					!path.startsWith("vendor/") &&
					path !== "services/trailbase/wasm-guest/package-lock.json",
			),
		).toEqual([]);
	});

	test("the miniapp guest keeps the Kit bootstrap timing module unchanged", () => {
		// Update both together by copying the Kit template when the submodule moves.
		expect(
			read("services/trailbase/miniapp-guest/src/bootstrap_timing.rs"),
		).toBe(
			read(
				"vendor/trailbase-apps-in-toss-kit/templates/trailbase/bootstrap_timing.rs",
			),
		);
	});

	test("Biome folder exclusions match (no trailing slash)", () => {
		// In Biome 2 "!dir/" matches nothing; the folder is then checked.
		const config = Bun.JSONC.parse(read("biome.json")) as {
			files?: { includes?: string[] };
		};
		expect(
			(config.files?.includes ?? []).filter(
				(pattern) => pattern.startsWith("!") && pattern.endsWith("/"),
			),
		).toEqual([]);
	});

	test("Biome is the only formatter and linter", () => {
		expect(
			tracked(
				"**/.eslintrc*",
				"**/eslint.config.*",
				"**/.prettierrc*",
				"**/prettier.config.*",
			).filter((path) => !path.startsWith("vendor/")),
		).toEqual([]);
	});
});

describe("generated Worker types", () => {
	// Generated files are committed because regenerating them depends on local
	// .dev.vars/.env. They must still list every binding the config declares.
	for (const config of tracked("**/wrangler.jsonc")) {
		const dir = dirname(config);
		const generated = tracked(`${dir}/**/worker-configuration.d.ts`)[0];
		if (!generated) continue;
		test(`${generated} declares every binding in ${config}`, () => {
			const parsed = Bun.JSONC.parse(read(config)) as Record<string, unknown>;
			const names = [
				...Object.keys((parsed.vars as object) ?? {}),
				...[
					"services",
					"hyperdrive",
					"kv_namespaces",
					"r2_buckets",
					"d1_databases",
					"queues",
					"durable_objects",
				].flatMap((key) => {
					const value = parsed[key] as
						| Array<{ binding?: string; name?: string }>
						| { bindings?: Array<{ name: string }> }
						| undefined;
					if (Array.isArray(value))
						return value.map((b) => b.binding ?? b.name);
					return value?.bindings?.map((b) => b.name) ?? [];
				}),
			].filter((name): name is string => Boolean(name));
			const types = read(generated);
			// Exact property names, so PUBLIC_X does not stand in for X.
			const declared = new Set(
				[...types.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\??:/gm)].map(
					(m) => m[1],
				),
			);
			expect(names.filter((name) => !declared.has(name))).toEqual([]);
		});
	}
});

describe("Worker deploy target", () => {
	// Without account_id, wrangler deploys to whichever account is logged in and
	// can create a second Worker with the same name in the wrong account.
	test("every Worker pins the same Cloudflare account", () => {
		const accounts = tracked("workers/*/wrangler.jsonc").map(
			(config) =>
				(Bun.JSONC.parse(read(config)) as { account_id?: string }).account_id ??
				`${config}: missing`,
		);
		expect(accounts.length).toBeGreaterThan(0);
		expect(new Set(accounts).size).toBe(1);
		expect(accounts[0]).toMatch(/^[0-9a-f]{32}$/);
	});
});

describe("OG cache", () => {
	// A new OG design must not be served from the previous design's cache.
	// The suffix after the date names the design (e.g. balls-v1) and is the
	// cache namespace, so a design change bumps the suffix, not only the date.
	test("the cache key prefix follows the OG design version", () => {
		const version = read("config/og.mjs").match(
			/OG_DESIGN_VERSION = "\d{4}-\d{2}-\d{2}-([^"]+)"/,
		)?.[1];
		const expected = `og-${version}`;
		const config = Bun.JSONC.parse(
			read("workers/og-645-live/wrangler.jsonc"),
		) as {
			vars?: Record<string, string>;
		};
		expect(config.vars?.CACHE_KEY_PREFIX).toBe(expected);
		expect(read("workers/og-645-live/src/middleware/cache.ts")).toContain(
			`env.CACHE_KEY_PREFIX || "${expected}"`,
		);
	});
});
