// Run a command with any variable missing from the environment and `.env`
// filled from `.env.example`, so type checks work on a fresh clone.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const parse = (file) =>
	existsSync(file)
		? Object.fromEntries(
				readFileSync(file, "utf8")
					.split(/\r?\n/)
					.map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/))
					.filter(Boolean)
					.map(([, key, value]) => [
						key,
						value.replace(/^(["'])(.*)\1$/, "$2"),
					]),
			)
		: {};

const local = parse(".env");
const env = { ...process.env };
for (const [key, value] of Object.entries(parse(".env.example"))) {
	if (env[key] === undefined && local[key] === undefined) env[key] = value;
}

const [command, ...args] = process.argv.slice(2);
const result = spawnSync(command, args, {
	stdio: "inherit",
	env,
	shell: false,
});
if (result.error)
	console.error(`Could not run ${command}: ${result.error.message}`);
process.exit(result.status ?? 1);
