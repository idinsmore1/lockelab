#!/usr/bin/env python3
"""Reproducible Python pipeline LOC, bundle payload, speed, and memory benchmark.

Matches the methodology and JSON schema of BASELINE.md / baseline.json.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_GAMES_DIR = REPO_ROOT / "data" / "games"
DEFAULT_CSV_DIR = REPO_ROOT / "resources" / "data" / "pokeapi_v2_csv"
DEFAULT_DIST_GAMES_DIR = REPO_ROOT / "dist" / "games"

HIGHLIGHTED_GAME_IDS = (
    "red",
    "emerald",
    "platinum",
    "renegade-platinum-demo",
    "scarlet",
    "ultra-sun",
)


def resolve_python_executable() -> str:
    """Prefer the project's .venv Python if available, else sys.executable."""
    venv_py = REPO_ROOT / ".venv" / "bin" / "python"
    if venv_py.exists():
        return str(venv_py)
    return sys.executable


def count_python_loc(root_dir: Path) -> dict[str, Any]:
    """Count raw total_lines and non-empty/non-#-comment code_lines under root_dir."""
    by_file: list[dict[str, Any]] = []
    total_lines = 0
    code_lines = 0
    for path in sorted(root_dir.rglob("*.py")):
        lines = path.read_text(encoding="utf-8").splitlines()
        file_total = len(lines)
        file_code = sum(
            1 for line in lines if line.strip() and not line.lstrip().startswith("#")
        )
        total_lines += file_total
        code_lines += file_code
        by_file.append(
            {
                "path": path.relative_to(REPO_ROOT).as_posix(),
                "total_lines": file_total,
                "code_lines": file_code,
            }
        )
    return {
        "files": len(by_file),
        "total_lines": total_lines,
        "code_lines": code_lines,
        "by_file": by_file,
    }


def measure_compiled_json_payloads(dist_games_dir: Path) -> dict[str, Any]:
    """Measure raw and gzip (level 9) byte sizes in dist/games/."""
    if not dist_games_dir.exists():
        raise FileNotFoundError(f"Missing compiled games directory: {dist_games_dir}")

    catalog_path = dist_games_dir / "index.json"
    catalog_entry: dict[str, Any] | None = None
    if catalog_path.exists():
        raw_bytes = catalog_path.read_bytes()
        catalog_entry = {
            "file": "index.json",
            "id": "index",
            "raw_bytes": len(raw_bytes),
            "gzip_bytes": len(gzip.compress(raw_bytes, compresslevel=9)),
        }

    games: list[dict[str, Any]] = []
    games_raw = 0
    games_gzip = 0
    for path in sorted(dist_games_dir.glob("*.json")):
        if path.name == "index.json":
            continue
        raw_bytes = path.read_bytes()
        gz_bytes = len(gzip.compress(raw_bytes, compresslevel=9))
        games_raw += len(raw_bytes)
        games_gzip += gz_bytes
        games.append(
            {
                "file": path.name,
                "id": path.stem,
                "raw_bytes": len(raw_bytes),
                "gzip_bytes": gz_bytes,
            }
        )

    cat_raw = catalog_entry["raw_bytes"] if catalog_entry else 0
    cat_gzip = catalog_entry["gzip_bytes"] if catalog_entry else 0
    return {
        "catalog": catalog_entry,
        "game_count": len(games),
        "games_total_raw_bytes": games_raw,
        "games_total_gzip_bytes": games_gzip,
        "all_json_total_raw_bytes": games_raw + cat_raw,
        "all_json_total_gzip_bytes": games_gzip + cat_gzip,
        "games": games,
    }


def _parse_darwin_time_l(stderr: str) -> dict[str, Any]:
    """Parse `/usr/bin/time -l` output on macOS."""
    real_s = user_s = sys_s = None
    m_time = re.search(
        r"([0-9.]+)\s+real\s+([0-9.]+)\s+user\s+([0-9.]+)\s+sys", stderr
    )
    if m_time:
        real_s = float(m_time.group(1))
        user_s = float(m_time.group(2))
        sys_s = float(m_time.group(3))

    def _extract_int(pattern: str) -> int | None:
        m = re.search(pattern, stderr)
        return int(m.group(1)) if m else None

    return {
        "real_seconds": real_s,
        "user_seconds": user_s,
        "sys_seconds": sys_s,
        "max_rss_bytes": _extract_int(r"(\d+)\s+maximum resident set size"),
        "peak_memory_footprint_bytes": _extract_int(
            r"(\d+)\s+peak memory footprint"
        ),
    }


def run_uninstrumented_cli_build(
    python_exe: str, mode: str
) -> dict[str, Any]:
    """Run uninstrumented lockelab CLI build into a temp directory under /usr/bin/time -l."""
    with tempfile.TemporaryDirectory(prefix=f"lockelab-bench-{mode}-") as tmp_dir:
        cli_args = [
            python_exe,
            "-c",
            "from lockelab.cli import main; main()",
            "build",
        ]
        if mode == "all":
            cli_args.append("--all")
        else:
            cli_args.append(mode)
        cli_args.extend(
            [
                "--games-dir",
                str(DEFAULT_GAMES_DIR),
                "--csv-dir",
                str(DEFAULT_CSV_DIR),
                "--out-dir",
                tmp_dir,
            ]
        )

        time_bin = Path("/usr/bin/time")
        env = dict(os.environ)
        env["PYTHONPATH"] = str(REPO_ROOT / "src") + (
            f":{env['PYTHONPATH']}" if env.get("PYTHONPATH") else ""
        )

        t0 = time.perf_counter()
        if time_bin.exists() and sys.platform == "darwin":
            cmd = [str(time_bin), "-l", *cli_args]
            proc = subprocess.run(
                cmd,
                cwd=REPO_ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            wall_s = time.perf_counter() - t0
            parsed = _parse_darwin_time_l(proc.stderr)
        else:
            proc = subprocess.run(
                cli_args,
                cwd=REPO_ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            wall_s = time.perf_counter() - t0
            parsed = {
                "real_seconds": round(wall_s, 4),
                "user_seconds": None,
                "sys_seconds": None,
                "max_rss_bytes": None,
                "peak_memory_footprint_bytes": None,
            }

        if proc.returncode != 0:
            raise RuntimeError(
                f"CLI build ({mode}) failed (exit {proc.returncode}):\n"
                f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
            )

        out_files = [p for p in Path(tmp_dir).glob("*.json") if p.name != "index.json"]
        if parsed["real_seconds"] is None:
            parsed["real_seconds"] = round(wall_s, 4)

        return {
            "command": (
                f"/usr/bin/time -l {python_exe} -m lockelab.cli build "
                f"{'--all' if mode == 'all' else mode} --out-dir <tmp>"
            ),
            "game_count": len(out_files),
            **parsed,
        }


_TRACEMALLOC_RUNNER = r"""
import json, resource, sys, tempfile, time, tracemalloc
from pathlib import Path
from lockelab.builder import build_game_bundle, write_catalog, write_game_bundle
from lockelab.models.bundle import GameCatalogEntry
from lockelab.pokeapi import extractor as extractor_mod
from lockelab.pokeapi import loader as loader_mod
from lockelab.toml_loader.merger import discover_game_ids

mode = sys.argv[1]
games_dir = Path(sys.argv[2])
csv_dir = Path(sys.argv[3])

with tempfile.TemporaryDirectory(prefix=f"lockelab-tm-{mode}-") as tmp:
    out_dir = Path(tmp)
    tracemalloc.start()
    t0 = time.perf_counter()
    target_ids = discover_game_ids(games_dir) if mode == "all" else [mode]
    entries = []
    per_game = []
    tok = (
        extractor_mod._BATCH_LOADER.set(loader_mod.PokeApiCsvLoader(csv_dir))
        if mode == "all"
        else None
    )
    try:
        for gid in target_ids:
            gt0 = time.perf_counter()
            bundle = build_game_bundle(gid, games_dir=games_dir, csv_dir=csv_dir)
            write_game_bundle(bundle, out_dir)
            if mode == "all":
                entries.append(
                    GameCatalogEntry(
                        id=bundle.meta.id,
                        name=bundle.meta.name,
                        extends=bundle.meta.extends,
                        generation=bundle.meta.generation,
                        region=bundle.meta.region,
                        bundle_file=f"{bundle.meta.id}.json",
                    )
                )
            per_game.append({"id": gid, "seconds": round(time.perf_counter() - gt0, 4)})
        if mode == "all":
            write_catalog(entries, out_dir)
    finally:
        if tok is not None:
            extractor_mod._BATCH_LOADER.reset(tok)
    total_s = round(time.perf_counter() - t0, 4)
    current_b, peak_b = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    ru = resource.getrusage(resource.RUSAGE_SELF)
    max_rss = ru.ru_maxrss if sys.platform == "darwin" else ru.ru_maxrss * 1024
    print(json.dumps({
        "mode": mode,
        "game_count": len(target_ids),
        "total_seconds": total_s,
        "tracemalloc_current_bytes": current_b,
        "tracemalloc_peak_bytes": peak_b,
        "max_rss_bytes": max_rss,
        "per_game_seconds": per_game,
    }))
"""


def run_tracemalloc_build(python_exe: str, mode: str) -> dict[str, Any]:
    """Run instrumented tracemalloc + ru_maxrss build in an isolated subprocess."""
    env = dict(os.environ)
    env["PYTHONPATH"] = str(REPO_ROOT / "src") + (
        f":{env['PYTHONPATH']}" if env.get("PYTHONPATH") else ""
    )
    proc = subprocess.run(
        [
            python_exe,
            "-c",
            _TRACEMALLOC_RUNNER,
            mode,
            str(DEFAULT_GAMES_DIR),
            str(DEFAULT_CSV_DIR),
        ],
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"tracemalloc build ({mode}) failed (exit {proc.returncode}):\n"
            f"STDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        )
    return json.loads(proc.stdout.strip().splitlines()[-1])


def _fmt_mib(num_bytes: int | float | None) -> str:
    if num_bytes is None:
        return "n/a"
    return f"{num_bytes / (1024 * 1024):.2f} MiB"


def _fmt_kib(num_bytes: int | float | None) -> str:
    if num_bytes is None:
        return "n/a"
    return f"{num_bytes / 1024:.1f} KiB"


def _fmt_delta(cur: int | float | None, base: int | float | None, unit: str = "") -> str:
    if cur is None or base is None or base == 0:
        return ""
    diff = cur - base
    pct = (diff / base) * 100.0
    sign = "+" if diff > 0 else ""
    if unit == "s":
        return f" ({sign}{diff:.2f}s, {sign}{pct:.1f}%)"
    if unit == "mib":
        return f" ({sign}{diff / (1024 * 1024):.2f} MiB, {sign}{pct:.1f}%)"
    if unit == "kib":
        return f" ({sign}{diff / 1024:.1f} KiB, {sign}{pct:.1f}%)"
    return f" ({sign}{int(diff):,}, {sign}{pct:.1f}%)"


def print_report(result: dict[str, Any], baseline: dict[str, Any] | None) -> None:
    """Print human-readable benchmark summary and optional baseline deltas."""
    py_src = result["loc"]["summary"]["python_pipeline"]
    py_tests = result["loc"]["summary"]["python_tests"]
    base_loc = baseline.get("loc", {}).get("summary", {}) if baseline else {}
    base_py = base_loc.get("python_pipeline", {})
    base_tests = base_loc.get("python_tests", {})

    print("=== LockeLab Python Pipeline Benchmark ===")
    src_tot_d = _fmt_delta(py_src["total_lines"], base_py.get("total_lines"))
    src_code_d = _fmt_delta(py_src["code_lines"], base_py.get("code_lines"))
    print(
        f"Source LOC (src/lockelab/**/*.py): {py_src['files']} files · "
        f"{py_src['total_lines']:,} total{src_tot_d} / "
        f"{py_src['code_lines']:,} code{src_code_d}"
    )
    tst_tot_d = _fmt_delta(py_tests["total_lines"], base_tests.get("total_lines"))
    tst_code_d = _fmt_delta(py_tests["code_lines"], base_tests.get("code_lines"))
    print(
        f"Test LOC   (tests/**/*.py):        {py_tests['files']} files · "
        f"{py_tests['total_lines']:,} total{tst_tot_d} / "
        f"{py_tests['code_lines']:,} code{tst_code_d}"
    )

    payloads = result["compiled_json_payloads"]
    base_payloads = baseline.get("compiled_json_payloads", {}) if baseline else {}
    base_games_map = {
        g["id"]: g for g in base_payloads.get("games", []) if isinstance(g, dict)
    }
    cur_games_map = {g["id"]: g for g in payloads["games"]}

    print("\n--- Compiled JSON Payloads (dist/games/) ---")
    raw_all_d = _fmt_delta(
        payloads["all_json_total_raw_bytes"],
        base_payloads.get("all_json_total_raw_bytes"),
        "mib",
    )
    gz_all_d = _fmt_delta(
        payloads["all_json_total_gzip_bytes"],
        base_payloads.get("all_json_total_gzip_bytes"),
        "mib",
    )
    print(
        f"All JSON ({payloads['game_count']} games + index): "
        f"{_fmt_mib(payloads['all_json_total_raw_bytes'])} raw{raw_all_d} · "
        f"{_fmt_mib(payloads['all_json_total_gzip_bytes'])} gzip{gz_all_d}"
    )
    if payloads.get("catalog"):
        cat = payloads["catalog"]
        bcat = base_payloads.get("catalog") or {}
        print(
            f"  index.json: {_fmt_kib(cat['raw_bytes'])} raw"
            f"{_fmt_delta(cat['raw_bytes'], bcat.get('raw_bytes'), 'kib')} · "
            f"{_fmt_kib(cat['gzip_bytes'])} gzip"
            f"{_fmt_delta(cat['gzip_bytes'], bcat.get('gzip_bytes'), 'kib')}"
        )
    for gid in HIGHLIGHTED_GAME_IDS:
        g = cur_games_map.get(gid)
        if not g:
            continue
        bg = base_games_map.get(gid, {})
        print(
            f"  {g['file']:<28} {_fmt_kib(g['raw_bytes']):>10} raw"
            f"{_fmt_delta(g['raw_bytes'], bg.get('raw_bytes'), 'kib'):<24} | "
            f"{_fmt_kib(g['gzip_bytes']):>9} gzip"
            f"{_fmt_delta(g['gzip_bytes'], bg.get('gzip_bytes'), 'kib')}"
        )

    build = result["python_pipeline_build"]
    base_build = baseline.get("python_pipeline_build", {}) if baseline else {}
    print("\n--- Build Speed & Memory (isolated temp --out-dir) ---")
    for label, cli_key, tm_key in (
        ("platinum", "cli_build_platinum_uninstrumented", "tracemalloc_build_platinum"),
        ("--all", "cli_build_all_uninstrumented", "tracemalloc_build_all"),
    ):
        cli = build.get(cli_key, {})
        bcli = base_build.get(cli_key, {})
        tm = build.get(tm_key, {})
        btm = base_build.get(tm_key, {})
        real_s = cli.get("real_seconds")
        real_str = f"{real_s:.2f}s" if real_s is not None else "n/a"
        print(
            f"  build {label:<8} ({cli.get('game_count', '?')} games): "
            f"wall={real_str}{_fmt_delta(real_s, bcli.get('real_seconds'), 's')} | "
            f"OS max RSS={_fmt_mib(cli.get('max_rss_bytes'))}"
            f"{_fmt_delta(cli.get('max_rss_bytes'), bcli.get('max_rss_bytes'), 'mib')}"
        )
        if tm:
            tm_d = _fmt_delta(
                tm.get("tracemalloc_peak_bytes"),
                btm.get("tracemalloc_peak_bytes"),
                "mib",
            )
            print(
                f"    tracemalloc peak={_fmt_mib(tm.get('tracemalloc_peak_bytes'))}{tm_d} | "
                f"subproc ru_maxrss={_fmt_mib(tm.get('max_rss_bytes'))}"
            )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Benchmark LockeLab Python data pipeline LOC, payload sizes, speed, and memory."
    )
    parser.add_argument("--json", type=Path, help="Write JSON results to <path>")
    parser.add_argument(
        "--compare",
        type=Path,
        help="Compare against baseline JSON (e.g. baseline.json)",
    )
    parser.add_argument(
        "--skip-tracemalloc",
        action="store_true",
        help="Skip slower tracemalloc instrumented runs",
    )
    args = parser.parse_args(argv)

    python_exe = resolve_python_executable()
    py_src = count_python_loc(REPO_ROOT / "src" / "lockelab")
    py_tests = count_python_loc(REPO_ROOT / "tests")
    payloads = measure_compiled_json_payloads(DEFAULT_DIST_GAMES_DIR)

    cli_plat = run_uninstrumented_cli_build(python_exe, "platinum")
    cli_all = run_uninstrumented_cli_build(python_exe, "all")

    pipeline_build: dict[str, Any] = {
        "cli_build_all_uninstrumented": cli_all,
        "cli_build_platinum_uninstrumented": cli_plat,
    }
    if not args.skip_tracemalloc:
        pipeline_build["tracemalloc_build_platinum"] = run_tracemalloc_build(
            python_exe, "platinum"
        )
        pipeline_build["tracemalloc_build_all"] = run_tracemalloc_build(
            python_exe, "all"
        )

    result: dict[str, Any] = {
        "recorded_at_utc": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "loc": {
            "summary": {
                "python_pipeline": {
                    "files": py_src["files"],
                    "total_lines": py_src["total_lines"],
                    "code_lines": py_src["code_lines"],
                },
                "python_tests": {
                    "files": py_tests["files"],
                    "total_lines": py_tests["total_lines"],
                    "code_lines": py_tests["code_lines"],
                },
            },
            "by_file": {
                "python_pipeline": py_src["by_file"],
                "python_tests": py_tests["by_file"],
            },
        },
        "compiled_json_payloads": payloads,
        "python_pipeline_build": pipeline_build,
    }

    baseline: dict[str, Any] | None = None
    if args.compare:
        baseline = json.loads(args.compare.read_text(encoding="utf-8"))

    print_report(result, baseline)

    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print(f"\nWrote benchmark JSON -> {args.json}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
