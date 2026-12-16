"""Shared pytest fixtures for the LockeLab Python test suite."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

from lockelab.builder import build_game_bundle
from lockelab.models.bundle import GameBundle
from lockelab.pokeapi.extractor import _BATCH_LOADER
from lockelab.pokeapi.loader import PokeApiCsvLoader

ROOT = Path(__file__).resolve().parents[1]
GAMES_DIR = ROOT / "data" / "games"
CSV_DIR = ROOT / "resources" / "data" / "pokeapi_v2_csv"


@pytest.fixture(scope="session", autouse=True)
def _shared_pokeapi_csv_loader() -> Iterator[None]:
    """Load PokeAPI CSVs once per pytest session instead of re-reading per bundle build."""
    if not CSV_DIR.is_dir():
        yield
        return
    token = _BATCH_LOADER.set(PokeApiCsvLoader(CSV_DIR, cache_rows=True))
    try:
        yield
    finally:
        _BATCH_LOADER.reset(token)


@pytest.fixture(scope="session")
def game_bundle() -> Callable[[str], GameBundle]:
    """Build and cache read-only GameBundle instances once per game_id per pytest session."""
    cache: dict[str, GameBundle] = {}

    def _get(game_id: str) -> GameBundle:
        if game_id not in cache:
            cache[game_id] = build_game_bundle(game_id, games_dir=GAMES_DIR, csv_dir=CSV_DIR)
        return cache[game_id]

    return _get
