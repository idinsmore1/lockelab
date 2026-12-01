"""Command-line interface for the catchem data pipeline."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from catchem.builder import (
    BundleValidationError,
    build_game_bundle,
    write_catalog,
    write_game_bundle,
    write_json_schema,
)
from catchem.importers.kingler import import_kingler_file
from catchem.models.bundle import GameBundle
from catchem.toml_loader.merger import TomlInheritanceError, discover_game_ids

DEFAULT_GAMES_DIR = Path("data/games")
DEFAULT_CSV_DIR = Path("resources/data/pokeapi_v2_csv")
DEFAULT_OUT_DIR = Path("dist/games")
DEFAULT_SCHEMA_PATH = Path("dist/schema/game_bundle.schema.json")


def _resolve_target_games(games_dir: Path, game_id: str | None, build_all: bool) -> list[str]:
    if build_all:
        ids = discover_game_ids(games_dir)
        if not ids:
            raise SystemExit(f"No games found under '{games_dir}'")
        return ids
    if game_id:
        return [game_id]
    raise SystemExit("Specify a <game_id> or pass --all")


def _cmd_build(args: argparse.Namespace) -> int:
    games_dir = Path(args.games_dir)
    csv_dir = Path(args.csv_dir)
    out_dir = Path(args.out_dir)
    target_ids = _resolve_target_games(games_dir, args.game_id, args.all)

    bundles: list[GameBundle] = []
    for gid in target_ids:
        bundle = build_game_bundle(gid, games_dir=games_dir, csv_dir=csv_dir)
        out_path = write_game_bundle(bundle, out_dir, pretty=args.pretty)
        bundles.append(bundle)
        size_kb = out_path.stat().st_size / 1024
        print(
            f"Built {gid}: {len(bundle.pokemon)} pokemon, {len(bundle.moves)} moves, "
            f"{len(bundle.locations)} locations, {len(bundle.trainers)} trainers "
            f"-> {out_path} ({size_kb:.1f} KB)"
        )

    if args.all:
        catalog_path = write_catalog(bundles, out_dir, pretty=args.pretty)
        print(f"Wrote catalog -> {catalog_path}")

    return 0


def _cmd_validate(args: argparse.Namespace) -> int:
    games_dir = Path(args.games_dir)
    csv_dir = Path(args.csv_dir)
    target_ids = _resolve_target_games(games_dir, args.game_id, args.all)

    for gid in target_ids:
        bundle = build_game_bundle(gid, games_dir=games_dir, csv_dir=csv_dir)
        print(
            f"Validated {gid}: OK ({len(bundle.pokemon)} pokemon, {len(bundle.moves)} moves, "
            f"{len(bundle.trainers)} trainers)"
        )
    return 0


def _cmd_import_kingler(args: argparse.Namespace) -> int:
    input_path = Path(args.input)
    output_path = Path(args.output)
    trainers = import_kingler_file(input_path, output_path, generation=args.generation)
    print(f"Imported {len(trainers)} trainers from {input_path} -> {output_path}")
    return 0


def _cmd_schema(args: argparse.Namespace) -> int:
    out_path = write_json_schema(Path(args.output))
    print(f"Wrote GameBundle JSON Schema -> {out_path}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    """Create the argument parser for the catchem CLI."""
    parser = argparse.ArgumentParser(
        prog="catchem",
        description="Build and validate game data bundles for the catchem Nuzlocke tracker.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_build = sub.add_parser("build", help="Compile TOML + PokeAPI data into JSON bundles")
    p_build.add_argument("game_id", nargs="?", help="Game ID to build (e.g. platinum)")
    p_build.add_argument("--all", action="store_true", help="Build all games under --games-dir")
    p_build.add_argument("--games-dir", default=str(DEFAULT_GAMES_DIR))
    p_build.add_argument("--csv-dir", default=str(DEFAULT_CSV_DIR))
    p_build.add_argument("--out-dir", default=str(DEFAULT_OUT_DIR))
    p_build.add_argument(
        "--pretty", action="store_true", help="Write indented JSON instead of minified"
    )
    p_build.set_defaults(func=_cmd_build)

    p_val = sub.add_parser("validate", help="Validate TOML inheritance and cross-references")
    p_val.add_argument("game_id", nargs="?", help="Game ID to validate (e.g. platinum)")
    p_val.add_argument("--all", action="store_true", help="Validate all games under --games-dir")
    p_val.add_argument("--games-dir", default=str(DEFAULT_GAMES_DIR))
    p_val.add_argument("--csv-dir", default=str(DEFAULT_CSV_DIR))
    p_val.set_defaults(func=_cmd_validate)

    p_imp = sub.add_parser(
        "import-kingler", help="Convert Kingler Calc SETDEX trainer sets into trainers.toml"
    )
    p_imp.add_argument("input", help="Path to Kingler Calc JS/JSON set file")
    p_imp.add_argument("--output", "-o", required=True, help="Output trainers.toml path")
    p_imp.add_argument(
        "--generation", "-g", type=int, default=None, help="Target generation (e.g. 4)"
    )
    p_imp.set_defaults(func=_cmd_import_kingler)

    p_schema = sub.add_parser("schema", help="Export GameBundle JSON Schema")
    p_schema.add_argument("--output", "-o", default=str(DEFAULT_SCHEMA_PATH))
    p_schema.set_defaults(func=_cmd_schema)

    return parser


def main(argv: list[str] | None = None) -> None:
    """CLI entry point."""
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        exit_code: int = args.func(args)
    except (BundleValidationError, TomlInheritanceError, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
    raise SystemExit(exit_code)
