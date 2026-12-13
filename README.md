# LockeLab

**The all-in-one Pokémon Nuzlocke workspace — run tracker, game-accurate Pokédex, integrated damage calculator, and save file sync with zero tab sprawl.**

### ▶ [Open LockeLab at lockelab.app](https://lockelab.app)

No install or account needed. It runs in your browser and can be installed as an app (PWA).

Most Nuzlocke trackers only give you a checklist of routes and deaths, forcing you to keep a dozen browser tabs open across wikis, boss docs, and external damage calculators. **LockeLab** brings your entire run into a single fast, keyboard-first, local-first web app where every Pokémon, move, trainer, route, and damage calculation is scoped to the exact game (or ROM hack) you are playing.

---

## Why LockeLab?

Typical Nuzlocke runs mean constantly bouncing between a tracker, Bulbapedia/Serebii (and accidentally reading Gen 9 learnsets while playing Gen 4), boss spreadsheets, and a separate damage calculator where you have to re-enter your party by hand. LockeLab fixes that workflow from the ground up:

| Capability                  | Typical Nuzlocke Trackers                     | LockeLab                                                                                                                                                     |
| --------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Workspace**               | Single-view encounter list                    | **Browser-style multi-tab workspace** — keep your Run, Roster, bosses, routes, Pokémon, moves, and items open side-by-side                                   |
| **Game Reference & Search** | External wikis (easy to hit wrong-gen data)   | **Instant game-scoped Omnisearch** (`/` or `⌘K`) across every Pokémon, trainer, route, move, ability, and item in your chosen game                           |
| **Damage Calculator**       | Separate tab + manual stat/move re-entry      | **Built-in `@smogon/calc` workspace** synced directly with your caught Pokémon (levels, moves, abilities, natures, items, IVs/EVs) and trainer gauntlets     |
| **ROM Hack Support**        | Hardcoded lists or duplicated databases       | **Inheritable TOML overlays** (`extends = "platinum"`) that patch only what changed, plus a Kingler Calc `SETDEX` importer                                   |
| **Save Files**              | Manual entry after every play session         | **Import and link your emulator save** — party, boxes, and progress sync into the tracker, plus a built-in save editor                                       |
| **Speed & Privacy**         | Account walls or slow per-page server lookups | **Local-first, no account required** — once you pick a game, its compiled JSON bundle loads into memory for instant lookups; runs live in your browser. Sign-in is optional, only for cloud sync |
| **Sprites & Polish**        | Generic modern icons everywhere               | **Generation-accurate sprites** (including Gen-specific bosses and Totems), 12 themes (4 light / 8 dark), and full keyboard navigation              |

---

## Key Features

### Run & Roster Management

- **Multi-run support** with customizable rule sets, starter tracking, and per-route encounter logging (`caught`, `missed`, `skipped`).
- **Custom encounter locations** for gift Pokémon, egg hatches, or special areas.
- **Active Party & Box Roster** with drag/slot ordering, full Pokémon builds (level, ability, nature, held item, moves, IVs, EVs), and Showdown/PKHeX set import compatibility.
- **Boss & Story Battle Tracking** with recorded winning teams, MVP tagging, notes, and a **Hall of Fame** snapshot + winning-run export when you clear the League.

### Multi-Tab Workspace & Instant Omnisearch

- Open as many entity tabs (Pokémon, trainers, locations, moves, abilities, items) alongside your pinned **Encounters**, **Bosses**, and **Roster** tabs as you need.
- Fuzzy **Omnisearch** queries the active game's entire in-memory JSON bundle—so learnsets, base stats, type charts, encounter tables, and boss teams always match the exact version you are playing.
- Choose **comfortable** or **compact** density and **12 built-in themes** (4 light, 8 dark) with customizable accents, or follow your system's light/dark setting.
- **Mobile-friendly**: swipe between tabs, bottom-sheet tab switcher, and a quick-access search dock.

### Integrated Damage Calculator

- Powered by [`@smogon/calc`](https://github.com/smogon/damage-calc) and inspired by [Kingler Calc](https://www.kinglercalc.com/).
- **Live sync with your run**: pick any Pokémon from your party or box with its saved level, moveset, nature, ability, item, IVs, and EVs already loaded—and save build tweaks right back to your encounter.
- **Route & League Trainer Queues**: launch a route's trainer list or the Elite Four & Champion gauntlet straight into the calc, step through opponents one by one, and mark trainers beaten without leaving the calculator.
- Full field controls for weather, terrain, screens, hazards, stat boosts, status conditions, and crits.

### Save File Import, Sync & Editor

- **Import your emulator save** (`.sav`, `.srm`, `.dsv` for Gen 1–5; decrypted main saves for 3DS Gen 6–7) to fill in your party, boxes, and progress without manual entry.
- **Link a save file** on supported browsers and LockeLab picks up changes each time you save in-game. Older-looking saves are paused for review instead of overwriting newer progress, and LockeLab never writes to a linked save by itself.
- **Built-in save editor** (Gen 1–7) for Pokémon (species, level, moves, nature, ability, held item, IVs/EVs, and box/party moves), bag items, money, and badges. Checksums are recalculated for you. You can download the edited save, or write it back to your linked file after LockeLab confirms the file hasn't changed since you loaded it.
- A **"Where's my save file?"** guide with steps for common emulators on Windows, macOS, Linux, iOS, and Android.

### Optional Cloud Sync (Beta)

- **Sign in with Google, Discord, or GitHub** to continue a run on another device. Signing in is never required, and runs stay local unless you choose to sync them.
- **Optional emulator save backups** (up to 2 MiB per account, compressed), kept separate from tracker data.
- Cloud sync is still in beta and is being rolled out gradually, so it may not be available on lockelab.app yet. Always keep your original save files.

### Keyboard-First Navigation

Every core action is one keystroke away (single-key shortcuts pause automatically while typing in inputs):

| Shortcut               | Action                                                               |
| ---------------------- | -------------------------------------------------------------------- |
| `/` or `⌘K`            | Open Omnisearch (Pokémon, trainers, routes, moves, abilities, items) |
| `T` / `C` / `S`        | Switch to **Tracker**, **Damage Calc**, or **Save Editor**           |
| `⌘⇧C` / `Ctrl+Shift+C` | Toggle between Tracker & Damage Calc                                 |
| `E` / `B` / `R`        | Jump to **Encounters**, **Bosses**, or **Roster** tab                |
| `N` / `X`              | Open a new tab / Close active tab                                    |
| `[` / `]`              | Switch to previous / next tab                                        |
| `1–9`                  | Jump to tab 1–8 (`9` = last tab)                                     |
| `` ` ``                | Flip between your last two active tabs                               |
| `,`                    | Open Appearance & Settings                                           |
| `Esc`                  | Open Keyboard Shortcuts help (or close active modal)                 |

### Inheritable TOML Format for ROM Hacks

Instead of copying thousands of lines of data for every ROM hack, LockeLab compiles PokeAPI v2 CSVs together with **inheritable TOML overlays** validated by Pydantic. A ROM hack only needs to declare its base game and patch what changed:

```toml
# data/games/renegade-platinum-demo/game.toml
[game]
id = "renegade-platinum-demo"
name = "Pokémon Renegade Platinum (Demo)"
extends = "platinum"
```

```toml
# data/games/renegade-platinum-demo/pokemon.toml
[farfetchd]
types = ["fighting", "flying"]

[farfetchd.base_stats]
attack = 95
speed = 90

[starly.learnset]
level_up_add = [{ level = 15, move = "aerial-ace" }]
level_up_remove = ["double-team"]
```

You can also convert existing Kingler Calc `SETDEX` trainer files straight into `trainers.toml` with the built-in CLI (`lockelab import-kingler`).

---

## Supported Games

LockeLab supports **28 mainline Pokémon games across Generations 1–7** plus **3 ROM hacks** (Radical Red includes a Hardcore edition)—each with routes, encounters, bosses, and trainers:

| Gen           | Games                                                                         |
| ------------- | ----------------------------------------------------------------------------- |
| **Gen 1**     | Red, Blue, Yellow                                                             |
| **Gen 2**     | Gold, Silver, Crystal                                                         |
| **Gen 3**     | Ruby, Sapphire, Emerald, FireRed, LeafGreen                                   |
| **Gen 4**     | Diamond, Pearl, Platinum, HeartGold, SoulSilver                               |
| **Gen 5**     | Black, White, Black 2, White 2                                                |
| **Gen 6**     | X, Y, Omega Ruby, Alpha Sapphire                                              |
| **Gen 7**     | Sun, Moon, Ultra Sun, Ultra Moon                                              |
| **ROM Hacks** | Renegade Platinum, Radical Red (v4.1), Radical Red (v4.1 Hardcore), Run & Bun |

---

## Roadmap

Planned features and upcoming milestones for LockeLab:

- **Cloud sync out of beta** — finish the rollout of cross-device run sync and emulator save backups on lockelab.app.

- **Gen 8–9 support** — add Sword, Shield, Brilliant Diamond, Shining Pearl, Scarlet, and Violet once sync and save support are solid.

- **LockeLab Stats workspace** — a dedicated view alongside **Tracker** and **Calc** where all of your runs are archived for cross-run history, trends, and analysis.

- **More popular ROM hacks built in** — pre-compiled, ready-to-play overlays for more community-favorite ROM hacks, joining Renegade Platinum, Radical Red, and Run & Bun.

---

## Star LockeLab on GitHub

If LockeLab makes your runs easier, please give the repo a ⭐ on [GitHub](https://github.com/idinsmore1/lockelab). It's free, takes one click, and helps other Nuzlocke players find the project.

[![GitHub stars](https://img.shields.io/github/stars/idinsmore1/lockelab?style=social)](https://github.com/idinsmore1/lockelab)

---

## Support

LockeLab is free, open-source, has no ads, and never requires an account. If it has been helpful for your runs and you'd like to support development, you can buy me a coffee on Ko-fi:

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/idinsmore1)

---

## Architecture

LockeLab is split into a **Python data pipeline** (`src/lockelab`) that compiles validated static JSON bundles, a **React + TypeScript + Vite PWA** (`app/`) that loads the active game bundle into memory, and an **optional Cloudflare Worker** (`app/worker/`) for sign-in, cloud sync, and save backups. The app is fully functional without the Worker:

```mermaid
flowchart LR
  CSV["PokeAPI v2 CSVs"] --> Builder["Python Pipeline (lockelab CLI)"]
  TOML["Inheritable Game TOMLs<br/>(data/games/*)"] --> Builder
  Builder -->|"Pydantic validation"| JSON["Per-Game JSON Bundles<br/>(dist/games/*.json)"]
  JSON --> App["React + Vite PWA<br/>(In-Memory Search, @smogon/calc,<br/>Save Parsing & Editor)"]
  App <--> LS["Browser Storage<br/>(Runs, Tabs, Settings)"]
  Save["Emulator Save File"] <-->|"import / linked file"| App
  App <-.->|"optional, signed in"| Worker["Cloudflare Worker /api<br/>(OAuth, Sync, Backups)"]
  Worker <--> D1["D1: Tracker DB<br/>+ Backup DB"]
```

### Repository Layout

```text
lockelab/
├── data/games/          # Per-game TOML definitions (game, routes, bosses, trainers, overrides)
├── src/lockelab/        # Python data pipeline, TOML inheritance merger, Pydantic models, CLI
├── tests/               # Python pipeline & importer test suite (pytest)
├── dist/games/          # Compiled per-game JSON bundles & catalog (index.json)
├── dist/schema/         # Exported GameBundle JSON Schema
└── app/                 # TypeScript + React 19 + Tailwind CSS v4 + Vite frontend (Bun)
    ├── src/             # Views, components, Damage Calc, Omnisearch, browser stores
    │   ├── data/save/   # Save file parsers, writers, editor, and linked-save monitor
    │   └── sync/        # Client side of sign-in, cloud sync, and backups
    ├── worker/          # Cloudflare Worker: OAuth, accounts, run sync, backups
    ├── migrations/      # D1 tracker database migrations
    ├── backup-migrations/ # D1 backup database migrations
    ├── scripts/         # Release, end-to-end, synthetic save, and sync checks
    ├── docs/            # Sync design, verification, save fixtures, auth setup
    └── wrangler.jsonc   # Cloudflare Workers deployment config (static assets + /api Worker)
```

---

## Getting Started (Local Development)

### Prerequisites

- **Python 3.13+** with [`uv`](https://docs.astral.sh/uv/)
- **[Bun](https://bun.sh/)** (runtime and package manager for `app/`)
- **PokeAPI v2 CSVs** in `resources/data/pokeapi_v2_csv/` (required to rebuild game bundles from source; see below)

### 1. Fetch PokeAPI v2 CSVs (fresh clone)

If `resources/data/pokeapi_v2_csv/` is not present locally, download the pinned PokeAPI dataset used by CI (`.github/workflows/deploy.yml`):

```bash
POKEAPI_SHA=8553d46a17054aa5c794bc5ff7d8c2a4ed0eeb71
git init -q /tmp/pokeapi
(
  cd /tmp/pokeapi
  git remote add origin https://github.com/PokeAPI/pokeapi.git
  git sparse-checkout set data/v2/csv
  git fetch -q --depth 1 --filter=blob:none origin "$POKEAPI_SHA"
  git checkout -q FETCH_HEAD
)
mkdir -p resources/data/pokeapi_v2_csv
cp /tmp/pokeapi/data/v2/csv/*.csv resources/data/pokeapi_v2_csv/
```

### 2. Python Data Pipeline

```bash
# Install dependencies
uv sync

# Build all game bundles into dist/games/
uv run lockelab build --all

# Build or validate a single game
uv run lockelab build platinum --pretty
uv run lockelab validate platinum

# Export the GameBundle JSON Schema
uv run lockelab schema

# Lint, typecheck, and test
uv run ruff check src
uv run mypy src
uv run pytest -q
```

### 3. Frontend App

```bash
cd app
bun install

# Start the local Vite dev server
bun run dev

# Optional disposable sync environment, with private mobile access
bun run dev:cloud --tailscale

# Run unit tests & typechecking (app and Worker)
bun run test
bun run typecheck
bun run typecheck:worker

# Full local release check (needs Chrome, built game data, and the
# renegade-platinum-demo fixture; see app/docs/sync-verification.md)
bun run test:release

# Production build
bun run build
```

### Deployment

GitHub Actions verifies pull requests targeting `test`, `dev` or `main`. Branch deployments use the tested assets from the same workflow run.

- Push to `test` to update [the test preview](https://test.lockelab.app). Each verified deployment migrates its dedicated tracker and backup databases. See [authentication setup](app/docs/auth-setup.md) to enable cloud sign-in.
- Push to `dev` to update [the protected preview](https://dev.lockelab.app). The workflow checks OAuth secret names, applies both preview D1 migrations and deploys the named Worker Preview `dev`.
- Push to `main` to deploy production at [lockelab.app](https://lockelab.app). The default static deployment skips D1. Cloud deployment requires both cloud and backup flags enabled and separate production resources configured.
- To retry a deployment, run **Deploy to Cloudflare** on the intended branch. For a rollback, revert the affected commit on that branch. Keep migrations additive because reverting code leaves database changes in place.

Restrict the GitHub `preview` environment to `dev` and `test`. Store `CLOUDFLARE_PREVIEW_ACCOUNT_ID` and `CLOUDFLARE_PREVIEW_API_TOKEN` there. Rotate the token by replacing that secret with a token granting Workers Scripts Edit and D1 Edit for the owning account, verifying a deployment, then revoking the old token. These permissions span the selected account. Keep OAuth credentials in [Worker secrets](app/docs/auth-setup.md).

LockeLab is designed to run on Cloudflare's **Workers Free plan**. Static assets are free and unlimited, and the Worker only handles `/api/*`. If the free Worker or D1 daily limits are reached, cloud requests fail until the 00:00 UTC reset. The app itself keeps working locally. All environments share the account's daily limits.

---

## Adding a ROM Hack

1. **Create a game directory** under `data/games/<hack-id>/` with a `game.toml` pointing to its base game:
   ```toml
   [game]
   id = "my-rom-hack"
   name = "Pokémon My ROM Hack"
   extends = "platinum"
   ```
2. **Add only the files you need to patch** (`pokemon.toml`, `moves.toml`, `routes.toml`, `bosses.toml`, `trainers.toml`). To convert Kingler Calc `SETDEX` trainer sets directly into `trainers.toml`:
   ```bash
   uv run lockelab import-kingler path/to/setdex.js -o data/games/my-rom-hack/trainers.toml -g 4
   ```
3. **Validate and compile** your bundle:
   ```bash
   uv run lockelab validate my-rom-hack
   uv run lockelab build my-rom-hack
   ```

See `data/games/renegade-platinum-demo/` for a complete working example.

---

## Credits & Disclaimer

LockeLab builds on the work of several open-source Pokémon community projects:

- **[PokéAPI & PokeAPI/sprites](https://pokeapi.co/)** — species stats, moves, abilities, items, type charts, evolutions, encounter tables, and sprites.
- **[PokéSprite](https://github.com/msikma/pokesprite)** — compact box and party Pokémon icons.
- **[@smogon/calc & Pokémon Showdown](https://github.com/smogon/damage-calc)** — damage calculation engine, Showdown/PKHeX set compatibility, and trainer portraits.
- **[Kingler Calc](https://www.kinglercalc.com/)** — trainer dataset format and bidirectional calculator workflow inspiration.
- **[Bulbagarden Archives](https://archives.bulbagarden.net/)** — core series game logos and Gen 4 trainer overworld sprites.

*LockeLab is an unofficial, non-commercial fan project. Pokémon and all respective names, sprites, and trademarks are the property of Nintendo, Creatures Inc., and GAME FREAK inc.*
