"""Tests for inheritable TOML loading, deep merging, deletion sentinels, and cycle detection."""

from __future__ import annotations

from pathlib import Path

import pytest

from lockelab.builder import build_game_bundle
from lockelab.toml_loader.merger import (
    TomlInheritanceError,
    deep_merge,
    discover_game_ids,
    load_game_toml,
)

GAMES_DIR = Path("data/games")
CSV_DIR = Path("resources/data/pokeapi_v2_csv")


def test_renegade_platinum_demo_inheritance() -> None:
    plat = build_game_bundle("platinum", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    hack = build_game_bundle("renegade-platinum-demo", games_dir=GAMES_DIR, csv_dir=CSV_DIR)

    assert hack.meta.extends == "platinum"
    assert hack.meta.generation == 4

    # Farfetch'd partial stat & type override preserves untouched stats (hp, def, sp_atk, sp_def)
    assert hack.pokemon["farfetchd"].types == ["fighting", "flying"]
    assert hack.pokemon["farfetchd"].base_stats.attack == 95
    assert hack.pokemon["farfetchd"].base_stats.speed == 90
    assert hack.pokemon["farfetchd"].base_stats.hp == plat.pokemon["farfetchd"].base_stats.hp

    # Cut move buff override
    assert hack.moves["cut"].type == "grass"
    assert hack.moves["cut"].power == 60
    assert hack.moves["cut"].accuracy == 100
    assert plat.moves["cut"].type == "normal"

    # Starly learnset incremental add/remove patch
    starly_lu = hack.pokemon["starly"].learnset.level_up
    assert all(m.move != "double-team" for m in starly_lu)
    assert any(m.level == 15 and m.move == "aerial-ace" for m in starly_lu)
    # Untouched inherited learnset move still present
    assert any(m.level == 9 and m.move == "wing-attack" for m in starly_lu)

    # Roark boss override
    roark = hack.trainers["leader-roark"]
    assert roark.level_cap == 16
    assert roark.is_boss is True
    assert roark.badge_number == 1
    assert [p.pokemon_id for p in roark.party] == ["geodude", "nosepass", "onix", "cranidos"]

    # Inherited non-overridden trainer remains intact
    assert "leader-gardenia" in hack.trainers
    assert hack.trainers["leader-gardenia"].level_cap == 22


def test_deep_merge_delete_sentinel() -> None:
    base = {
        "trainers": {
            "a": {"name": "Alice", "level_cap": 14},
            "b": {"name": "Bob", "level_cap": 20},
        }
    }
    override = {
        "trainers": {
            "a": {"level_cap": 16},
            "b": {"_delete": True},
        }
    }
    merged = deep_merge(base, override)
    assert merged["trainers"] == {"a": {"name": "Alice", "level_cap": 16}}


def test_inheritance_cycle_detection(tmp_path: Path) -> None:
    (tmp_path / "alpha").mkdir()
    (tmp_path / "beta").mkdir()
    (tmp_path / "alpha" / "game.toml").write_text(
        '[game]\nid = "alpha"\nname = "Alpha"\nextends = "beta"\n', encoding="utf-8"
    )
    (tmp_path / "beta" / "game.toml").write_text(
        '[game]\nid = "beta"\nname = "Beta"\nextends = "alpha"\n', encoding="utf-8"
    )

    with pytest.raises(TomlInheritanceError, match="cycle"):
        load_game_toml(tmp_path, "alpha")


def test_missing_parent_raises_error(tmp_path: Path) -> None:
    (tmp_path / "orphan").mkdir()
    (tmp_path / "orphan" / "game.toml").write_text(
        '[game]\nid = "orphan"\nname = "Orphan"\nextends = "does-not-exist"\n',
        encoding="utf-8",
    )

    with pytest.raises(TomlInheritanceError, match="does-not-exist"):
        load_game_toml(tmp_path, "orphan")


def test_discover_game_ids_excludes_demos_by_default(tmp_path: Path) -> None:
    for game_id in ("platinum", "renegade-platinum-demo", "black-2", "sample-demo"):
        game_dir = tmp_path / game_id
        game_dir.mkdir()
        (game_dir / "game.toml").write_text(
            f'[game]\nid = "{game_id}"\nname = "{game_id}"\n',
            encoding="utf-8",
        )
    # Directory without game.toml should always be ignored
    (tmp_path / "not-a-game").mkdir()

    assert discover_game_ids(tmp_path) == ["black-2", "platinum"]
    assert discover_game_ids(tmp_path, include_demos=True) == [
        "black-2",
        "platinum",
        "renegade-platinum-demo",
        "sample-demo",
    ]
    assert "renegade-platinum-demo" not in discover_game_ids(GAMES_DIR)
    assert "renegade-platinum-demo" in discover_game_ids(GAMES_DIR, include_demos=True)


def test_rom_hacks_inherit_base_generation_and_override_mechanics() -> None:
    run_and_bun = load_game_toml(GAMES_DIR, "run-and-bun")
    assert run_and_bun.game.pokeapi.generation == 3
    assert run_and_bun.game.mechanics_generation == 8

    radical_red = load_game_toml(GAMES_DIR, "radical-red")
    assert radical_red.game.pokeapi.generation == 3
    assert radical_red.game.mechanics_generation == 9

    radical_red_hc = load_game_toml(GAMES_DIR, "radical-red-hardcore")
    assert radical_red_hc.game.pokeapi.generation == 3
    assert radical_red_hc.game.mechanics_generation == 9


def test_location_delete_and_grandchild_restore_inheritance(tmp_path: Path) -> None:
    base_toml = """
[game]
id = "plat-base"
name = "Plat Base"

[game.pokeapi]
version = "platinum"
version_group = "platinum"
generation = 4
region = "sinnoh"
pokedex = "extended-sinnoh"

[game.sprites]
url_template = "https://example.com/{id}.png"
"""
    (tmp_path / "plat-base").mkdir()
    (tmp_path / "plat-base" / "game.toml").write_text(base_toml, encoding="utf-8")
    (tmp_path / "plat-base" / "routes.toml").write_text(
        '[ruin-maniac-cave]\nname = "Ruin Maniac Cave"\n[sinnoh-route-214]\nname = "Route 214"\n',
        encoding="utf-8",
    )
    (tmp_path / "plat-base" / "trainers.toml").write_text(
        '[youngster-joey]\nname = "Joey"\n',
        encoding="utf-8",
    )

    (tmp_path / "child-hack").mkdir()
    (tmp_path / "child-hack" / "game.toml").write_text(
        '[game]\nid = "child-hack"\nname = "Child Hack"\nextends = "plat-base"\n',
        encoding="utf-8",
    )
    (tmp_path / "child-hack" / "routes.toml").write_text(
        "[ruin-maniac-cave]\n_delete = true\n",
        encoding="utf-8",
    )
    (tmp_path / "child-hack" / "trainers.toml").write_text(
        "[youngster-joey]\n_delete = true\n",
        encoding="utf-8",
    )

    child_cfg = load_game_toml(tmp_path, "child-hack")
    assert child_cfg.deleted_locations == ["ruin-maniac-cave"]
    assert "ruin-maniac-cave" not in child_cfg.locations
    assert "sinnoh-route-214" in child_cfg.locations
    assert "youngster-joey" not in child_cfg.trainers

    (tmp_path / "grandchild-hack").mkdir()
    (tmp_path / "grandchild-hack" / "game.toml").write_text(
        '[game]\nid = "grandchild-hack"\nname = "Grandchild Hack"\nextends = "child-hack"\n',
        encoding="utf-8",
    )
    (tmp_path / "grandchild-hack" / "routes.toml").write_text(
        '[ruin-maniac-cave]\nname = "Restored Cave"\n',
        encoding="utf-8",
    )

    grandchild_cfg = load_game_toml(tmp_path, "grandchild-hack")
    assert grandchild_cfg.deleted_locations == []
    assert "ruin-maniac-cave" in grandchild_cfg.locations
    assert grandchild_cfg.locations["ruin-maniac-cave"].name == "Restored Cave"
