# LockeLab

**The all-in-one Pokémon Nuzlocke workspace — run tracker, game-accurate Pokédex, and integrated damage calculator with zero tab sprawl.**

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
| **Speed & Privacy**         | Account walls or slow per-page server lookups | **100% static, zero login, local-first** — once you pick a game, its compiled JSON bundle loads into memory for instant lookups; runs live in `localStorage` |
| **Sprites & Polish**        | Generic modern icons everywhere               | **Generation-accurate sprites** (including Gen-specific bosses, Totems, and Titans), 12 themes (4 light / 8 dark), and full keyboard navigation              |

---

## Key Features

### Run & Roster Management

- **Multi-run support** with customizable rule sets, starter tracking, and per-route encounter logging (`caught`, `missed`, `skipped`).
- **Custom encounter locations** for gift Pokémon, egg hatches, or special areas.
- **Active Party & Box Roster** with drag/slot ordering, full Pokémon builds (level, ability, nature, held item, moves, IVs, EVs), and Showdown/PKHeX set import compatibility.
- **Boss & Story Battle Tracking** with recorded winning teams, MVP tagging, notes, and a **Hall of Fame** snapshot + winning-run export when you clear the League.

### Multi-Tab Workspace & Instant Omnisearch

- Open as many entity tabs (Pokémon, trainers, locations, moves, abilities, items) alongside your **Run** and **Roster** tabs as you need.
- Fuzzy **Omnisearch** queries the active game's entire in-memory JSON bundle—so learnsets, base stats, type charts, encounter tables, and boss teams always match the exact version you are playing.
- Switch between **stacked** and **parallel** run layouts, **comfortable** or **compact** density, and **12 built-in themes** (4 light, 8 dark) with customizable accents.

### Integrated Damage Calculator

- Powered by [`@smogon/calc`](https://github.com/smogon/damage-calc) and inspired by [Kingler Calc](https://www.kinglercalc.com/).
- **Live sync with your run**: pick any Pokémon from your party or box with its saved level, moveset, nature, ability, item, IVs, and EVs already loaded—and save build tweaks right back to your encounter.
- **Route & League Trainer Queues**: launch a route's trainer list or the Elite Four & Champion gauntlet straight into the calc, step through opponents one by one, and mark trainers beaten without leaving the calculator.
- Full field controls for weather, terrain, screens, hazards, stat boosts, status conditions, and crits.

### Keyboard-First Navigation

Every core action is one keystroke away (single-key shortcuts pause automatically while typing in inputs):

| Shortcut               | Action                                                               |
| ---------------------- | -------------------------------------------------------------------- |
| `/` or `⌘K`            | Open Omnisearch (Pokémon, trainers, routes, moves, abilities, items) |
| `T` / `C`              | Switch to **Tracker** or **Damage Calc**                             |
| `⌘⇧C` / `Ctrl+Shift+C` | Toggle between Tracker & Damage Calc                                 |
| `R` / `B`              | Jump to **Run** or **Roster** tab                                    |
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

LockeLab ships with **34 mainline Pokémon games across Generations 1–9** plus **4 pre-compiled ROM hack editions**—each with routes, encounters, bosses, and trainers:

| Gen           | Games                                                                         |
| ------------- | ----------------------------------------------------------------------------- |
| **Gen 1**     | Red, Blue, Yellow                                                             |
| **Gen 2**     | Gold, Silver, Crystal                                                         |
| **Gen 3**     | Ruby, Sapphire, Emerald, FireRed, LeafGreen                                   |
| **Gen 4**     | Diamond, Pearl, Platinum, HeartGold, SoulSilver                               |
| **Gen 5**     | Black, White, Black 2, White 2                                                |
| **Gen 6**     | X, Y, Omega Ruby, Alpha Sapphire                                              |
| **Gen 7**     | Sun, Moon, Ultra Sun, Ultra Moon                                              |
| **Gen 8**     | Sword, Shield, Brilliant Diamond, Shining Pearl                               |
| **Gen 9**     | Scarlet, Violet                                                               |
| **ROM Hacks** | Renegade Platinum, Radical Red (v4.1), Radical Red (v4.1 Hardcore), Run & Bun |

---

## Roadmap

Planned features and upcoming milestones for LockeLab:

- ~~**Progressive Web App (PWA) Setup**~~ - have LockeLab be natively installed through PWA

- ~~**Native `.sav` file import** — directly parse Pokémon save files to sync your party, box, badges, and encounter state without manual entry.~~

- ~~**LockeLab Nuzlocke Save Editor** — A native save editor for basic replacements and bag items~~ 

- **LockeLab Stats workspace** — a dedicated view alongside **Tracker** and **Calc** where all of your runs are archived for cross-run history, trends, and analysis.

- **Popular ROM hacks built in** — pre-compiled, ready-to-play overlays for community-favorite ROM hacks alongside the mainline catalog.

- **Swipe-Forward Mobile Experience** - currently, the app feels much better on desktop. A swipe to navigate experience would be far better.

---

## Architecture

LockeLab is split into a **Python data pipeline** (`src/lockelab`) that compiles validated static JSON bundles and a **React + TypeScript + Vite SPA** (`app/`) that loads the active game bundle into memory:

```mermaid
flowchart LR
  CSV["PokeAPI v2 CSVs"] --> Builder["Python Pipeline (lockelab CLI)"]
  TOML["Inheritable Game TOMLs<br/>(data/games/*)"] --> Builder
  Builder -->|"Pydantic validation"| JSON["Per-Game JSON Bundles<br/>(dist/games/*.json)"]
  JSON --> App["Static React + Vite App<br/>(In-Memory Search & @smogon/calc)"]
  App <--> LS["Browser localStorage<br/>(Runs, Tabs, Settings)"]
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
    ├── src/             # Views, components, Damage Calc, Omnisearch, localStorage stores
    └── wrangler.jsonc   # Cloudflare Workers Static Assets deployment config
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

# Run unit tests & typechecking
bun run test
bun run typecheck

# Production build
bun run build
```

### Deployment

GitHub Actions verifies pull requests targeting `test`, `dev` or `main`. Branch deployments use the tested assets from the same workflow run.

- Push to `test` to update [the test preview](https://test.lockelab.app). Each verified deployment migrates its dedicated tracker and backup databases. See [authentication setup](app/docs/auth-setup.md) to enable cloud sign-in.
- Push to `dev` to update [the protected preview](https://dev.lockelab.app). The workflow checks OAuth secret names, applies both preview D1 migrations and deploys the named Worker Preview `dev`.
- Push to `main` to deploy production. The default static deployment skips D1. Cloud deployment requires both cloud and backup flags enabled and separate production resources configured.
- To retry a deployment, run **Deploy to Cloudflare** on the intended branch. For a rollback, revert the affected commit on that branch. Keep migrations additive because reverting code leaves database changes in place.

Restrict the GitHub `preview` environment to `dev` and `test`. Store `CLOUDFLARE_PREVIEW_ACCOUNT_ID` and `CLOUDFLARE_PREVIEW_API_TOKEN` there. Rotate the token by replacing that secret with a token granting Workers Scripts Edit and D1 Edit for the owning account, verifying a deployment, then revoking the old token. These permissions span the selected account. Keep OAuth credentials in [Worker secrets](app/docs/auth-setup.md).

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

## Support

LockeLab is free, open-source, and has no ads or accounts. If it has been helpful for your runs and you'd like to support development, you can buy me a coffee on Ko-fi:

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/idinsmore1)

---

## Credits & Disclaimer

LockeLab builds on the work of several open-source Pokémon community projects:

- **[PokéAPI & PokeAPI/sprites](https://pokeapi.co/)** — species stats, moves, abilities, items, type charts, evolutions, encounter tables, and sprites.
- **[PokéSprite](https://github.com/msikma/pokesprite)** — compact box and party Pokémon icons.
- **[@smogon/calc & Pokémon Showdown](https://github.com/smogon/damage-calc)** — damage calculation engine, Showdown/PKHeX set compatibility, and trainer portraits.
- **[Kingler Calc](https://www.kinglercalc.com/)** — trainer dataset format and bidirectional calculator workflow inspiration.
- **[Bulbagarden Archives](https://archives.bulbagarden.net/)** — core series game logos and Gen 4 trainer overworld sprites.

*LockeLab is an unofficial, non-commercial fan project. Pokémon and all respective names, sprites, and trademarks are the property of Nintendo, Creatures Inc., and GAME FREAK inc.*
