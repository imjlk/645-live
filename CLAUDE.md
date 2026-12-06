# CLAUDE.md

Guidance for Claude Code in this repository. Workspace layout, commands and
environment setup live in `/README.md`; the working rules live in
`/AGENTS.md`. Read both first. This file only adds what they do not cover.

## Source of Truth

Code and `package.json` scripts win over any document. Between documents:

1. `/README.md`
2. `/AGENTS.md`
3. Workspace READMEs (`pages/www`, `workers/*`, `packages/*`, `services/trailbase`)
4. Runbooks in `/docs/operations/*`
5. Reference only: `/docs/reviews/*`, `/TODO`, `services/trailbase/traildepot/PROMPT.md`

## Project Overview

645.live is a Korean lotto 645 statistics service with two products:

- Web (`pages/www`, SvelteKit on Cloudflare Pages, plus Workers in `workers/*`)
- Toss mini-app "645 번호 생성기" (`apps/toss`, backed by TrailBase with the
  Rust guest in `services/trailbase/miniapp-guest`)

## Core Stack

- Frontend: SvelteKit 2 + Svelte 5 (runes) + TypeScript; mini-app: React WebView
- Backend/data: TrailBase, PostgreSQL 17 via Drizzle ORM and Hyperdrive
- Infra: Cloudflare Pages/Workers
- Package manager: Bun; formatting/linting: Biome only

## Code Conventions

- Svelte components use runes (`$state`, `$derived`, `$effect`, `$props`);
  do not mix in legacy reactive syntax.
- Keep imports explicit and type-safe; follow Biome.
- Keep docs in step with actual `package.json` scripts.

## Notes

- `pages/www` type checks need `TRAILBASE_URL` and `PUBLIC_TRAILBASE_URL`
  (from `.env` or the environment, as CI does).
- `worker-configuration.d.ts` files are committed on purpose: regenerating them
  depends on local `.dev.vars`/`.env`, so run `cf-typegen` only when a
  `wrangler.jsonc` binding changes and review the diff.
- TrailBase custom routes/cron: `services/trailbase/traildepot/scripts/index.ts`.
  Runtime DB files in `services/trailbase/traildepot/data/*.db` are never hand-edited.
- The repository is public: keep commit messages, PR text and comments neutral
  about security-relevant changes.

## Working Workflow

1. Run `git status --short` before editing.
2. Focus on one workspace at a time.
3. Run the validation for the touched workspace (see `/AGENTS.md`).
4. Summarize changes with file paths.
