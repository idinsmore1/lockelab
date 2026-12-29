"""Tests for bundle compilation, Platinum ground truth, cross-ref validation, and CLI."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

import pytest

from lockelab.builder import (
    BundleValidationError,
    build_game_bundle,
    validate_bundle_integrity,
)
from lockelab.cli import main
from lockelab.models.bundle import GameBundle
from lockelab.pokeapi.extractor import ExtractedPokeApiData
from lockelab.toml_loader.merger import discover_game_ids, load_game_toml

GAMES_DIR = Path("data/games")
CSV_DIR = Path("resources/data/pokeapi_v2_csv")


def test_platinum_bundle_ground_truth(game_bundle: Callable[[str], GameBundle]) -> None:
    bundle = game_bundle("platinum")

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


def test_cross_reference_validator_catches_bad_references(
    game_bundle: Callable[[str], GameBundle],
) -> None:
    bundle = game_bundle("platinum")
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


def test_co_located_starter_variant_bosses_share_boss_order_while_distinct_bosses_cannot(
    game_bundle: Callable[[str], GameBundle],
) -> None:
    for gid, prefix, expected_order in (
        ("red", "champion-blue-", 13),
        ("blue", "champion-blue-", 13),
        ("sun", "champion-kukui-", 16),
        ("moon", "champion-kukui-", 16),
    ):
        bundle = game_bundle(gid)
        variants = [tr for tid, tr in bundle.trainers.items() if tid.startswith(prefix)]
        assert len(variants) == 3
        assert all(tr.is_boss and tr.boss_order == expected_order for tr in variants)

    # Non-co-located bosses or co-located sequential bosses with different story_order still fail
    red_broken = game_bundle("red").model_copy(deep=True)
    red_broken.trainers["elite-four-bruno"].boss_order = (
        red_broken.trainers["elite-four-lorelei"].boss_order
    )
    with pytest.raises(BundleValidationError) as exc_info:
        validate_bundle_integrity(red_broken)
    assert "Duplicate boss_order 9" in "\n".join(exc_info.value.errors)


def test_cli_build_and_schema(tmp_path: Path) -> None:
    mini_games = tmp_path / "data-games"
    mini_games.mkdir()
    for gid in ("platinum", "renegade-platinum-demo"):
        (mini_games / gid).symlink_to((GAMES_DIR / gid).resolve(), target_is_directory=True)

    out_dir = tmp_path / "games"
    fixtures_dir = tmp_path / "test-games"
    schema_path = tmp_path / "schema" / "game_bundle.schema.json"

    with pytest.raises(SystemExit) as build_exit:
        main([
            "build",
            "--all",
            "--games-dir",
            str(mini_games),
            "--out-dir",
            str(out_dir),
            "--fixtures-dir",
            str(fixtures_dir),
        ])
    assert build_exit.value.code == 0

    assert (out_dir / "platinum.json").is_file()
    assert not (out_dir / "renegade-platinum-demo.json").exists()
    assert (fixtures_dir / "renegade-platinum-demo.json").is_file()
    assert not (fixtures_dir / "index.json").exists()
    catalog = json.loads((out_dir / "index.json").read_text(encoding="utf-8"))
    assert {g["id"] for g in catalog["games"]} == {"platinum"}

    all_ids = discover_game_ids(GAMES_DIR)
    assert "renegade-platinum-demo" not in all_ids
    assert {load_game_toml(GAMES_DIR, gid).game.pokeapi.generation for gid in all_ids} == set(
        range(1, 10)
    )

    with pytest.raises(SystemExit) as schema_exit:
        main(["schema", "--output", str(schema_path)])
    assert schema_exit.value.code == 0
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    assert schema["title"] == "GameBundle"


def test_child_trainer_location_override_removes_from_parent_route(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    games_dir = tmp_path / "games"
    parent_dir = games_dir / "base-game"
    child_dir = games_dir / "hack-game"
    parent_dir.mkdir(parents=True)
    child_dir.mkdir(parents=True)

    (parent_dir / "game.toml").write_text(
        """
[game]
id = "base-game"
name = "Base Game"

[game.pokeapi]
generation = 4
version = "platinum"
version_group = "platinum"
region = "sinnoh"

[game.sprites]
url_template = "https://example.com/{id}.png"
fallback_url_template = "https://example.com/fallback/{id}.png"
""",
        encoding="utf-8",
    )
    (parent_dir / "routes.toml").write_text(
        """
[route-a]
name = "Route A"
story_order = 1
trainer_ids = ["rival-1", "youngster-joey"]

[route-b]
name = "Route B"
story_order = 2
trainer_ids = []
""",
        encoding="utf-8",
    )
    (parent_dir / "trainers.toml").write_text(
        """
[rival-1]
name = "Barry"
trainer_class = "Rival"

[youngster-joey]
name = "Joey"
trainer_class = "Youngster"
""",
        encoding="utf-8",
    )

    (child_dir / "game.toml").write_text(
        """
[game]
id = "hack-game"
name = "Hack Game"
extends = "base-game"
""",
        encoding="utf-8",
    )
    (child_dir / "trainers.toml").write_text(
        """
[rival-1]
location_id = "route-b"
""",
        encoding="utf-8",
    )

    monkeypatch.setattr(
        "lockelab.builder.extract_game_data",
        lambda _csv_dir, _binding: ExtractedPokeApiData(
            pokemon={},
            moves={},
            abilities={},
            types={},
            items={},
            natures={},
            locations={},
        ),
    )

    bundle = build_game_bundle("hack-game", games_dir=games_dir, csv_dir=tmp_path)

    assert bundle.trainers["rival-1"].location_id == "route-b"
    assert bundle.trainers["youngster-joey"].location_id == "route-a"
    assert "rival-1" not in bundle.locations["route-a"].trainer_ids
    assert bundle.locations["route-a"].trainer_ids == ["youngster-joey"]
    assert bundle.locations["route-b"].trainer_ids == ["rival-1"]


def test_deleted_pokeapi_location_removed_and_nearby_pruned(tmp_path: Path) -> None:
    games_dir = tmp_path / "games"
    parent_dir = games_dir / "plat-parent"
    child_dir = games_dir / "plat-child"
    grandchild_dir = games_dir / "plat-grandchild"
    parent_dir.mkdir(parents=True)
    child_dir.mkdir(parents=True)
    grandchild_dir.mkdir(parents=True)

    (parent_dir / "game.toml").write_text(
        (GAMES_DIR / "platinum" / "game.toml")
        .read_text(encoding="utf-8")
        .replace('id = "platinum"', 'id = "plat-parent"')
        .replace('name = "Pokémon Platinum"', 'name = "Plat Parent"'),
        encoding="utf-8",
    )
    (parent_dir / "routes.toml").write_text(
        """
[sinnoh-route-214]
name = "Route 214"
nearby = [
    { location_id = "ruin-maniac-cave", direction = "west" },
    { location_id = "veilstone-city", direction = "north" },
]
""",
        encoding="utf-8",
    )

    (child_dir / "game.toml").write_text(
        '[game]\nid = "plat-child"\nname = "Plat Child"\nextends = "plat-parent"\n',
        encoding="utf-8",
    )
    (child_dir / "routes.toml").write_text(
        "[ruin-maniac-cave]\n_delete = true\n",
        encoding="utf-8",
    )

    (grandchild_dir / "game.toml").write_text(
        '[game]\nid = "plat-grandchild"\nname = "Plat Grandchild"\nextends = "plat-child"\n',
        encoding="utf-8",
    )
    (grandchild_dir / "routes.toml").write_text(
        '[ruin-maniac-cave]\nname = "Ruin Maniac Cave"\n',
        encoding="utf-8",
    )

    child_bundle = build_game_bundle("plat-child", games_dir=games_dir, csv_dir=CSV_DIR)
    assert "ruin-maniac-cave" not in child_bundle.locations
    route_214_nearby = [nb.location_id for nb in child_bundle.locations["sinnoh-route-214"].nearby]
    assert "ruin-maniac-cave" not in route_214_nearby
    assert "veilstone-city" in route_214_nearby

    grandchild_bundle = build_game_bundle("plat-grandchild", games_dir=games_dir, csv_dir=CSV_DIR)
    assert "ruin-maniac-cave" in grandchild_bundle.locations
    assert grandchild_bundle.locations["ruin-maniac-cave"].name == "Ruin Maniac Cave"


def test_encounters_add_preserves_pokeapi_tables_and_does_not_leak_into_replaced_hacks() -> None:
    red = build_game_bundle("red", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    vermilion = red.locations["vermilion-city"]
    # PokeAPI multi-area fishing encounters remain intact alongside the appended in-game trade
    vermilion_main = next(a for a in vermilion.areas if a.id == "main")
    assert "old-rod" in vermilion_main.encounters
    assert [e.pokemon_id for e in vermilion_main.encounters["trade"]] == ["farfetchd"]
    assert vermilion_main.encounters["trade"][0].min_level == 0
    assert vermilion_main.encounters["trade"][0].conditions == ["trade-for-spearow"]

    black = build_game_bundle("black", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    white = build_game_bundle("white", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    assert [e.pokemon_id for e in black.locations["nacrene-city"].encounters["trade"]] == [
        "petilil"
    ]
    assert [e.pokemon_id for e in white.locations["nacrene-city"].encounters["trade"]] == [
        "cottonee"
    ]
    assert [e.pokemon_id for e in black.locations["driftveil-city"].encounters["trade"]] == [
        "basculin-red-striped"
    ]
    assert [e.pokemon_id for e in white.locations["driftveil-city"].encounters["trade"]] == [
        "basculin-blue-striped"
    ]

    # Child ROM hacks overriding encounters/areas must not inherit parent encounters_add trades
    rr = build_game_bundle("radical-red", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    assert "trade" not in rr.locations["vermilion-city"].encounters
    assert all("trade" not in a.encounters for a in rr.locations["vermilion-city"].areas)

    rnb = build_game_bundle("run-and-bun", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    assert "trade" not in rnb.locations["rustboro-city"].encounters
    assert "trade" not in rnb.locations["fortree-city"].encounters


def test_trainer_sections_derive_trainer_ids_and_serialize_v2(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from lockelab.builder import serialize_v2_bundle

    games_dir = tmp_path / "games"
    parent_dir = games_dir / "base-game"
    child_dir = games_dir / "child-game"
    parent_dir.mkdir(parents=True)
    child_dir.mkdir(parents=True)

    (parent_dir / "game.toml").write_text(
        '[game]\nid = "base-game"\nname = "Base"\n'
        '[game.pokeapi]\nversion = "platinum"\nversion_group = "platinum"\n'
        'generation = 4\nregion = "sinnoh"\n'
        '[game.sprites]\nurl_template = "u/{id}"\nfallback_url_template = "f/{id}"\n',
        encoding="utf-8",
    )
    (parent_dir / "routes.toml").write_text(
        """
[route-204]
name = "Route 204"
story_order = 12

[[route-204.trainer_sections]]
id = "south"
name = "South"
story_order = 12
trainer_ids = ["lass-sarah", "youngster-tyler"]

[[route-204.trainer_sections]]
id = "north"
name = "North"
story_order = 13.5
trainer_ids = ["aroma-lady-taylor"]
""",
        encoding="utf-8",
    )
    (parent_dir / "trainers.toml").write_text(
        """
[lass-sarah]
name = "Sarah"
trainer_class = "Lass"

[youngster-tyler]
name = "Tyler"
trainer_class = "Youngster"

[aroma-lady-taylor]
name = "Taylor"
trainer_class = "Aroma Lady"
""",
        encoding="utf-8",
    )

    monkeypatch.setattr(
        "lockelab.builder.extract_game_data",
        lambda _csv_dir, _binding: ExtractedPokeApiData(
            pokemon={}, moves={}, abilities={}, types={}, items={}, natures={}, locations={}
        ),
    )

    bundle = build_game_bundle("base-game", games_dir=games_dir, csv_dir=tmp_path)
    r204 = bundle.locations["route-204"]
    assert r204.trainer_ids == ["lass-sarah", "youngster-tyler", "aroma-lady-taylor"]
    assert len(r204.trainer_sections) == 2
    assert r204.trainer_sections[0].story_order == 12
    assert r204.trainer_sections[1].story_order == 13.5
    assert bundle.trainers["lass-sarah"].location_id == "route-204"
    assert bundle.trainers["aroma-lady-taylor"].location_id == "route-204"

    v2 = serialize_v2_bundle(bundle)
    assert v2["locations"]["route-204"]["ts"] == [
        ["south", "South", ["lass-sarah", "youngster-tyler"], 12],
        ["north", "North", ["aroma-lady-taylor"], 13.5],
    ]

    # Child overriding trainer_ids clears inherited trainer_sections cleanly
    (child_dir / "game.toml").write_text(
        '[game]\nid = "child-game"\nname = "Child"\nextends = "base-game"\n',
        encoding="utf-8",
    )
    (child_dir / "routes.toml").write_text(
        '[route-204]\ntrainer_ids = ["aroma-lady-taylor"]\n',
        encoding="utf-8",
    )
    child_bundle = build_game_bundle("child-game", games_dir=games_dir, csv_dir=tmp_path)
    assert child_bundle.locations["route-204"].trainer_sections == []
    assert child_bundle.locations["route-204"].trainer_ids == ["aroma-lady-taylor"]

