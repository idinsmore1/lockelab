"""Tests for bundle compilation, Platinum ground truth, cross-ref validation, and CLI."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from catchem.builder import (
    BundleValidationError,
    build_game_bundle,
    validate_bundle_integrity,
)
from catchem.cli import main
from catchem.toml_loader.merger import discover_game_ids

GAMES_DIR = Path("data/games")
CSV_DIR = Path("resources/data/pokeapi_v2_csv")


def test_platinum_bundle_ground_truth() -> None:
    bundle = build_game_bundle("platinum", games_dir=GAMES_DIR, csv_dir=CSV_DIR)

    # Gen 4 base stat corrections applied via pokemon.toml
    assert bundle.pokemon["staraptor"].base_stats.sp_def == 50
    assert bundle.pokemon["alakazam"].base_stats.sp_def == 85

    # Route 203 encounters, adjacency, and trainers match mockup expectations
    r203 = bundle.locations["sinnoh-route-203"]
    assert r203.story_order == 8
    nearby_ids = {nb.location_id for nb in r203.nearby}
    assert {"jubilife-city", "oreburgh-gate"} <= nearby_ids
    grass_species = {e.pokemon_id for e in r203.encounters.get("grass", [])}
    assert {"starly", "shinx", "bidoof", "abra", "zubat", "kricketot"} <= grass_species
    assert "youngster-michael" in r203.trainer_ids
    assert "lass-kaitlin" in r203.trainer_ids

    # Route trainer mappings cover early/mid/late routes and sync back to trainer.location_id
    r202 = bundle.locations["sinnoh-route-202"]
    assert "youngster-tristan" in r202.trainer_ids
    assert bundle.trainers["youngster-tristan"].location_id == "sinnoh-route-202"
    r204 = bundle.locations["sinnoh-route-204"]
    assert "lass-sarah" in r204.trainer_ids
    assert bundle.trainers["lass-sarah"].location_id == "sinnoh-route-204"
    assert len(bundle.locations["sinnoh-victory-road"].trainer_ids) >= 14
    locations_with_trainers = [loc for loc in bundle.locations.values() if loc.trainer_ids]
    assert len(locations_with_trainers) >= 50

    # All 8 Gym Leaders + Elite Four + Cynthia tagged as bosses with ordered level caps
    bosses = sorted(
        (t for t in bundle.trainers.values() if t.is_boss),
        key=lambda t: t.boss_order or 999,
    )
    assert len(bosses) == 13
    assert [b.name for b in bosses[:8]] == [
        "Roark",
        "Gardenia",
        "Fantina",
        "Maylene",
        "Wake",
        "Byron",
        "Candice",
        "Volkner",
    ]
    assert [b.level_cap for b in bosses[:8]] == [14, 22, 26, 32, 37, 41, 44, 50]
    assert bosses[-1].name == "Cynthia"
    assert bosses[-1].level_cap == 62


def test_cross_reference_validator_catches_bad_references() -> None:
    bundle = build_game_bundle("platinum", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    broken = bundle.model_copy(deep=True)
    broken.trainers["leader-roark"].party[0].moves.append("totally-fake-move")
    broken.trainers["leader-roark"].party[0].pokemon_id = "fakemon"
    broken.trainers["leader-roark"].location_id = "nowhere-town"
    broken.trainers["leader-gardenia"].badge_number = 1  # duplicate of Roark

    with pytest.raises(BundleValidationError) as exc_info:
        validate_bundle_integrity(broken)

    joined = "\n".join(exc_info.value.errors)
    assert "totally-fake-move" in joined
    assert "fakemon" in joined
    assert "nowhere-town" in joined
    assert "Duplicate badge_number 1" in joined


def test_cli_build_and_schema(tmp_path: Path) -> None:
    out_dir = tmp_path / "games"
    schema_path = tmp_path / "schema" / "game_bundle.schema.json"

    with pytest.raises(SystemExit) as build_exit:
        main(["build", "--all", "--out-dir", str(out_dir)])
    assert build_exit.value.code == 0

    assert (out_dir / "platinum.json").is_file()
    assert (out_dir / "renegade-platinum-demo.json").is_file()
    catalog = json.loads((out_dir / "index.json").read_text(encoding="utf-8"))
    expected_ids = set(discover_game_ids(GAMES_DIR))
    assert {g["id"] for g in catalog["games"]} == expected_ids
    assert {g["generation"] for g in catalog["games"]} == set(range(1, 10))

    with pytest.raises(SystemExit) as schema_exit:
        main(["schema", "--output", str(schema_path)])
    assert schema_exit.value.code == 0
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    assert schema["title"] == "GameBundle"
