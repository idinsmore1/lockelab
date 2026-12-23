# Contributing to LockeLab

Thanks for your interest in contributing to LockeLab!

## Development Setup

### Prerequisites

- **Python 3.13+** with [`uv`](https://docs.astral.sh/uv/)
- **[Bun](https://bun.sh/)** for the frontend app and Worker under `app/`
- **PokeAPI v2 CSVs** in `resources/data/pokeapi_v2_csv/` (see the [Getting Started](README.md#1-fetch-pokeapi-v2-csvs-fresh-clone) section in `README.md`)

### Common Commands

```bash
# Python data pipeline (repo root)
uv sync
uv run lockelab build --all
uv run ruff check src && uv run mypy src && uv run pytest -q

# Frontend & Worker (app/)
cd app
bun install
bun run dev
bun run typecheck && bun run typecheck:worker && bun run test
```

For testing optional cloud sync locally against a disposable Worker and D1 pair, run `bun run dev:cloud` inside `app/`.

## Branching & Commits

- Target pull requests to the **`dev`** branch (feature branch → `dev` → `main`).
- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat(calc): ...`, `fix(save): ...`, `refactor(sync): ...`, `test(worker): ...`, `data(platinum): ...`).
- Keep commits small, focused, and easy to review.
- Do not manually bump version numbers in PRs; Release Please manages releases on `main`.

## Data & Save File Rules

- **Never commit real player save files** (`.sav`, `.srm`, `.dsv`, `main`, etc.). Use synthetic fixtures only (see [`app/docs/synthetic-saves.md`](app/docs/synthetic-saves.md)).
- Fix game data in `data/games/<id>/` TOML files or the Python pipeline under `src/lockelab/` — never hand-edit generated files in `dist/`.
- ROM hacks should extend a base game (`extends = "platinum"`) and override only what differs.
- Never upload personal save files, live session cookies, or account IDs to public issues or PRs.

## Pull Request Checks

Before opening a pull request, run the checks for every area you touched:

- **Python pipeline / game data:** `uv run ruff check src && uv run mypy src && uv run pytest -q`
- **Frontend app:** `cd app && bun run typecheck && bun run test`
- **Worker / cloud sync / saves:** also run `bun run typecheck:worker` and the relevant script under `app/scripts/` (or `bun run test:release`).
- Check UI changes at both desktop and narrow mobile viewports and across light and dark themes.
