# LockeLab Agent Guide

LockeLab (`lockelab`) is a local-first Pokémon Nuzlocke workspace built as a single multi-tab app
scoped to the active game or ROM hack. It combines a run tracker, a game-accurate Pokédex with
omnisearch, an integrated damage calculator, save file import and editing, and optional cloud sync.

`README.md` is the source of truth for features, supported games, and setup. This file covers how to
work in the repo. Read the linked docs before changing a subsystem instead of guessing how it works.

> `AGENTS.md` is intentionally gitignored and must never be committed or pushed. Agents running in
> `./.worktrees/` pick it up from the repo root.

## Product principles (non-negotiable)

1. **Local-first, sign-in optional.** Every feature must work for a guest using only browser storage.
   Sign-in, cloud sync, and backups are optional layers on top and must stay cleanly out of the way
   when disabled (static build) or offline.
2. **Never risk a player's save.** Never write to a linked save file automatically. Validate game and
   trainer before applying a save to a run. Pause and ask the player when a save may be older. Always
   offer a separate copy or backup instead of overwriting.
3. **Game-accurate data only.** Pokémon, moves, learnsets, encounters, trainers, and sprites come
   from the active game or ROM hack. Never silently fall back to modern-gen data. *(Exception:
   small UI box icons in `PokemonBoxIcon` intentionally use PokéSprite's `pokemon-gen7x` set for
   Gen 1–7—and `pokemon-gen8` for Gen 8+—for uniform icon sizing across Pokémon rather than
   per-game box icons.)*
4. **Stay within Cloudflare's free tier.** Worker CPU, request counts, D1 usage (reads, writes, and
   storage), and per-account quotas (tracker data, plus 2 MiB of compressed backups) must fit
   free-tier limits. Note the cost of any new queries, indexes, or writes.

## Engineering principles

- **Fix root causes, not symptoms.** When something breaks, find out why and fix it at the source.
  Don't stack special cases, flags, retries, or `if` guards wherever a bug shows up. If a workaround
  is unavoidable, say so and explain what the proper fix would be.
- **Keep fixes proportional to the problem.** Bug fixes and small refinements shouldn't steadily
  bloat the codebase, and changes that simplify or remove code are always preferred (tests don't
  count against this). If a fix requires a new module or abstraction, or adds much more code than
  the bug seems to call for, stop and look for an underlying design issue. If the extra code is
  still needed, explain why in your report.
- **Reuse before you write.** Before adding a helper, hook, component, type, or pipeline function,
  search for an existing one (`app/src/components/ui.tsx`, `ModalShell`, `app/src/hooks/`,
  `app/src/data/`, `src/lockelab/`). If similar logic exists in two places, extract it into one
  shared helper and use it in both rather than copying it a third time.
- **Prefer simple, well-structured designs.** Use clear module boundaries, single sources of truth
  for state and data, pure functions where possible, and types that rule out invalid states. Don't
  add abstractions, options, or layers for cases you don't have yet.

## Repo map

```text
data/games/<id>/          Per-game TOML (game, routes, bosses, trainers, overrides). ROM hacks use `extends`.
src/lockelab/             Python pipeline: PokeAPI CSV extraction, TOML merger, Pydantic models, CLI, Kingler importer
tests/                    pytest suite for the pipeline
dist/games/               Compiled JSON bundles (generated; never hand-edit)
resources/data/           PokeAPI v2 CSVs (local only, gitignored)
app/src/views|components  React UI (Tracker, Roster, Calc, Save Editor, reference tabs)
app/src/state/            localStorage-backed run, tab, and settings stores
app/src/data/             Bundle loading, search, dex, stats, and calc (`calc.ts`)
app/src/data/save/        Save parsing and writing per generation, editor, monitor, and reconciliation
app/src/sync/             Client-side cloud sync (IndexedDB), accounts, and backups
app/worker/               Cloudflare Worker: OAuth, accounts, runs, backups, and cleanup
app/migrations/           D1 tracker database migrations
app/backup-migrations/    D1 backup database migrations
app/scripts/              Release, e2e, synthetic save, sync, and smoke-test scripts
app/docs/                 Design docs (read before touching that area)
```

Docs (under `app/docs/`): `run-sync.md` (sync design), `sync-verification.md` (release checks and
rollout), `synthetic-saves.md` (save fixtures), and `auth-setup.md` (OAuth and secrets).

## Commands

```bash
# Python pipeline (repo root)
uv run lockelab build --all                     # also: build <id> --pretty, validate <id>, schema
uv run lockelab build renegade-platinum-demo    # test fixture required by release checks
uv run ruff check src && uv run mypy src && uv run pytest -q

# App (app/)
bun run dev                 # Vite dev server
bun run dev:cloud           # disposable local Worker + D1 sync environment (--tailscale for mobile)
bun run typecheck && bun run typecheck:worker && bun run test
bun run test:release        # full sequential release check (needs Chrome, built data, and the fixture)
bun run db:migrate:local    # apply local D1 tracker and backup migrations
```

**Worktrees & dev server:** `dist/` (compiled game bundles) and `resources/data/` (PokeAPI CSVs)
are gitignored, so a fresh worktree will show `Failed to load game catalog: 404 Not Found` when
starting `bun run dev`, and `uv run lockelab build --all` will fail without `resources/`. Before
running the dev server or building data in a worktree:

1. Symlink `resources` from the main repo checkout (`ln -s <main-repo>/resources resources`).
2. Either copy `dist` from the main repo (`cp -R <main-repo>/dist dist`) for UI-only work, or run
   `uv run lockelab build --all` to compile fresh bundles.
3. Run `cd app && bun install` if `app/node_modules` is missing.

**Verify before saying work is done.** Run the checks for every area you touched: Python changes need
`ruff`, `mypy`, and `pytest`; app changes need `typecheck` and `test`; Worker, sync, or save changes
also need `typecheck:worker` and the relevant `app/scripts/` smoke test (or `test:release`). Report
what you ran and its actual output. If you skipped something, say so.

## Data pipeline (Python)

- Stack: `uv`, built-in `tomllib`, Pydantic, `ruff`, and strict `mypy`. Don't add dependencies
  without asking.
- Fix data in `data/games/*` TOML or in the pipeline, never in `dist/` output.
- Be very selective about what you pull from PokeAPI CSVs into bundles. Bundle size directly affects
  load time.
- ROM hacks should extend a base game and override only what differs. Use `lockelab import-kingler`
  for Kingler Calc `SETDEX` trainer data, and add an integrity test in `tests/test_romhack_integrity.py`.

## App (TypeScript, React 19, Vite, Tailwind v4, Bun)

- The owner is much stronger in Python and backends than in TypeScript or web runtimes. When
  reporting app work, briefly explain the relevant TypeScript, React, or browser concepts in plain
  English.
- **Mobile matters as much as desktop.** Check every UI change at a narrow phone viewport and with
  touch: swipe navigation, bottom sheets, the mobile omni dock, and scroll locking. Mobile
  regressions are the most common issue here. Don't ship a layout you've only checked at desktop
  width.
- Keep keyboard shortcuts working (see `README.md`), and respect all 12 themes (light and dark).
- **Badges, tags, and status/version labels:** Use rectangular badges with `rounded-md` (or `rounded`
  for extra-compact tags), matching `TypeBadge`, `RunRulesBadge`, and theme tags across the app.
  Avoid `rounded-full` pill shapes for text badges/labels.
- LockeLab is a PWA. Never cache `/api/*` routes in the service worker, and keep update prompts
  working.
- Gen 8–9 are hidden from new run creation, but their code and data stay. Don't delete them.

## Saves, sync, and Worker

- Save parsers live in `app/src/data/save/gen*.ts` and writers in `writerGen*.ts`. Any parser or
  writer change needs byte-exact round-trip tests, including checksums and footers. Use synthetic
  fixtures (`synthetic-saves.md`), never real player saves in version control.
- Sync follows the design in `run-sync.md`: conflict review, device pauses, offline reconciliation,
  and no account merging by email.
- D1 migrations must be **additive only** because a code rollback leaves schema changes in place.
  Tracker and backup data use separate databases with separate migration folders.
- Preview environment (`dev`) uses isolated D1 databases and OAuth credentials. Never point
  previews at production resources, and never commit secrets. Feature flags: `VITE_CLOUD_ENABLED`,
  `VITE_BACKUPS_ENABLED`, and the Worker's `CLOUD_ENABLED`, `AUTH_ENABLED`, `WRITES_ENABLED`, and
  `BACKUPS_ENABLED`.

## Damage calculator accuracy

- Built on `@smogon/calc`. Numbers MUST be exact in every case, including ROM hack mechanics: Gen 4
  2× crits with Fairy type, physical/special split overrides, Frostbite, and custom abilities such as
  Radical Red's Feline Prowess, Sage Power, Striker, Bull Rush, Primal Armor, Mountaineer, and Bone
  Zone.
- When importing a ROM hack or changing `app/src/data/calc.ts`, verify its custom mechanics and add
  tests to `app/src/data/calc.test.ts` that confirm exact damage, speed, and immunity behavior.

## Agentic workflow

- **Provider order: Google → OpenAI → Claude.** This is a personal project and the Claude plan
  belongs to a team, so Claude is the last fallback. Use the first available option in each list
  below, and move to the next only if a model is unavailable or fails.
- **Claude routing:** When delegating to `claude-opus-5-5` or `claude-sonnet-5-5` (including
  security reviews), use `providerInstanceId: "antigravity"` first to draw from the Google
  Antigravity subscription. Fall back to `providerInstanceId: "claudeAgent"` only if Antigravity
  is unavailable or out of quota (`claude-fable-5-2` is `claudeAgent`-only).
- **Orchestrator:** For multi-area or parallelizable work, use `gemini-4-carbon` high, then
  `claude-fable-5-2` high. The orchestrator plans, splits work into small, well-scoped chunks, picks
  a worker per chunk, and reviews and verifies every result before merging. Small, single-area
  changes (one subsystem, a few files) can be done directly without orchestration.
- **The orchestrator has the final say.** Passing review doesn't automatically approve the work. The
  orchestrator still checks it against these guidelines and the task, and sends it back if anything
  falls short.
- **Workers by difficulty:**
  - **Difficult** (calc mechanics, save parsers/writers, sync/Worker/D1, auth, cross-cutting
    refactors): `gemini-4-neon` high, then `gpt-6.3-astra` high, then `claude-opus-5-5` high.
  - **Moderate** (a feature in one area, pipeline or TOML schema changes, larger UI work):
    `gemini-4-neon` medium, then `gpt-6.3-astra` medium, then `claude-opus-5-5` medium.
  - **Small** (isolated UI tweaks, copy, single-game data fixes, adding tests):
    `gemini-4-hydrogen` high, then `gpt-6.3-astra` low, then `claude-sonnet-5-5` medium.
- When unsure of the tier, pick the higher one.
- **Exception for security reviews:** When the owner asks for a security review, Claude leads:
  `claude-fable-5-2` high orchestrates and `claude-opus-5-5` high does the review.

## Git

- Branch flow: **feature branch → `dev` → `main`.** Branch from `dev` and merge features
  into `dev`. Promote `dev` to `main` only when asked.
- Every push to `dev` or `main` deploys to Cloudflare (dev preview, production). Don't push to
  these branches without explicit approval.
- Use Conventional Commits (`feat(calc): ...`, `fix(save): ...`, `refactor(sync): ...`,
  `test(worker): ...`).
- **Inside a worktree or feature branch:** Make small, focused, logical commits (per module,
  feature, or milestone) so it's easy to step back or roll back while work is in progress.
- **When merging a worktree or feature branch into `dev` or `main`:** Squash its
  work-in-progress commits into a single Conventional Commit (`git merge --squash`) that summarizes
  the completed work, with a short bullet list of main changes in the body.
- Promotions between long-lived branches (`dev` → `main`) are not squashed. Use a normal
  merge or fast-forward so the branches share history and don't conflict later.
- **Version bumps:** Automated on `main` via Release Please (`.github/workflows/release-please.yml`,
  `release-please-config.json`, `.release-please-manifest.json`). Conventional Commits merged into
  `main` open/update a Release PR that bumps all three files together and generates `CHANGELOG.md`;
  merging it creates the `vX.Y.Z` tag and triggers `deploy.yml`. Do not hand-bump versions on `dev`
  unless explicitly asked. If bumping manually, keep all three files in sync:
  - `app/package.json` (`"version"`)
  - `pyproject.toml` (`[project].version`)
  - `uv.lock` (the `[[package]]` entry for `name = "lockelab"`, updated directly or via `uv lock`)
  - `.release-please-manifest.json` (`"."`)
- **Release statements & What's New:** Whenever a Release Please PR is opened (or the owner asks to
  prepare/review a release), inspect `CHANGELOG.md` and commits since the previous release and
  proactively help draft a concise, user-facing release statement (2–4 highlights + bug fixes) for
  `WHATS_NEW_RELEASES` in `app/src/data/whatsNew.ts` matching the bumped version in
  `app/package.json`. The `What's New Check` workflow (`.github/workflows/whats-new-check.yml`)
  verifies this on PRs to `main`; for tiny hotfix patches that don't warrant a post-update popup,
  suggest adding `[skip whats-new]` to the PR description.
- Never weaken or alter tests just to make them pass. Fix the underlying code.
