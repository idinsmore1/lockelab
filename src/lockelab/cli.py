"""Command-line interface for the LockeLab data pipeline."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from lockelab import builder as bld
from lockelab.importers.kingler import import_kingler_file
from lockelab.pokeapi.extractor import _BATCH_LOADER
from lockelab.pokeapi.loader import PokeApiCsvLoader
from lockelab.toml_loader.merger import TomlInheritanceError, discover_game_ids


def _run_games(a: argparse.Namespace) -> int:
    ids = (discover_game_ids(Path(a.games_dir)) if a.all
           else ([str(a.game_id)] if a.game_id else []))
    if not ids:
        raise SystemExit(
            f"No games found in '{a.games_dir}'" if a.all else "Specify a <game_id> or pass --all")
    gd, cd, is_b = Path(a.games_dir), Path(a.csv_dir), a.command == "build"
    od, entries = Path(getattr(a, "out_dir", "")), []
    cur = _BATCH_LOADER.get()
    need_loader = is_b and a.all and (cur is None or cur.csv_dir.resolve() != cd.resolve())
    tok = _BATCH_LOADER.set(PokeApiCsvLoader(cd, cache_rows=True)) if need_loader else None
    try:
        for gid in ids:
            b = bld.build_game_bundle(gid, games_dir=gd, csv_dir=cd)
            if not is_b:
                print(f"Validated {gid}: OK ({len(b.pokemon)} pokemon, "
                      f"{len(b.moves)} moves, {len(b.trainers)} trainers)")
                continue
            p = bld.write_game_bundle(b, od, pretty=a.pretty)
            print(f"Built {gid}: {len(b.pokemon)} pokemon, {len(b.moves)} moves, "
                  f"{len(b.locations)} locations, {len(b.trainers)} trainers "
                  f"-> {p} ({p.stat().st_size / 1024:.1f} KB)")
            if a.all:
                entries.append(bld.catalog_entry_for(b))
        if is_b and a.all:
            print(f"Wrote catalog -> {bld.write_catalog(entries, od, pretty=a.pretty)}")
            if a.fixtures_dir:
                fd = Path(a.fixtures_dir)
                catalog_ids = set(ids)
                for gid in discover_game_ids(gd, include_demos=True):
                    if gid in catalog_ids:
                        continue
                    b = bld.build_game_bundle(gid, games_dir=gd, csv_dir=cd)
                    p = bld.write_game_bundle(b, fd, pretty=a.pretty)
                    print(f"Built fixture {gid}: {len(b.pokemon)} pokemon, {len(b.moves)} moves, "
                          f"{len(b.locations)} locations, {len(b.trainers)} trainers "
                          f"-> {p} ({p.stat().st_size / 1024:.1f} KB)")
    finally:
        if tok is not None:
            _BATCH_LOADER.reset(tok)
    return 0

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="lockelab", description="LockeLab data pipeline.")
    sub = p.add_subparsers(dest="command", required=True)
    cmn = argparse.ArgumentParser(add_help=False)
    for arg, kw in (("game_id", {"nargs": "?"}), ("--all", {"action": "store_true"}),
                    ("--games-dir", {"default": "data/games"}),
                    ("--csv-dir", {"default": "resources/data/pokeapi_v2_csv"})):
        cmn.add_argument(arg, **kw)  # type: ignore[arg-type]
    pb = sub.add_parser("build", parents=[cmn])
    pb.add_argument("--out-dir", default="dist/games")
    pb.add_argument("--fixtures-dir", default=None)
    pb.add_argument("--pretty", action="store_true")
    pb.set_defaults(func=_run_games)
    sub.add_parser("validate", parents=[cmn]).set_defaults(func=_run_games)
    pi = sub.add_parser("import-kingler")
    pi.add_argument("input")
    pi.add_argument("--output", "-o", required=True)
    pi.add_argument("--generation", "-g", type=int, default=None)
    pi.set_defaults(func=lambda a: print("Imported", len(import_kingler_file(
        Path(a.input), Path(a.output), generation=a.generation
    )), f"trainers from {a.input} -> {a.output}") or 0)
    ps = sub.add_parser("schema")
    ps.add_argument("--output", "-o", default="dist/schema/game_bundle.schema.json")
    ps.set_defaults(func=lambda a: print(
        f"Wrote GameBundle JSON Schema -> {bld.write_json_schema(Path(a.output))}") or 0)
    return p

def main(argv: list[str] | None = None) -> None:
    try:
        args = build_parser().parse_args(argv)
        raise SystemExit(args.func(args))
    except (bld.BundleValidationError, TomlInheritanceError, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc


if __name__ == "__main__":
    main()
