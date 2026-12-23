"""Regression tests for rival starter variants and encounter areas across all supported games."""

from __future__ import annotations

import re
from collections.abc import Callable
from pathlib import Path

import pytest

from lockelab.models.bundle import GameBundle
from lockelab.toml_loader.merger import load_game_toml

ROOT = Path(__file__).resolve().parents[1]
GAMES_DIR = ROOT / "data" / "games"
CSV_DIR = ROOT / "resources" / "data" / "pokeapi_v2_csv"

SUPPORTED_GAMES: tuple[str, ...] = (
    "red",
    "blue",
    "yellow",
    "gold",
    "silver",
    "crystal",
    "ruby",
    "sapphire",
    "emerald",
    "firered",
    "leafgreen",
    "diamond",
    "pearl",
    "platinum",
    "heartgold",
    "soulsilver",
    "black",
    "white",
    "black-2",
    "white-2",
    "x",
    "y",
    "omega-ruby",
    "alpha-sapphire",
    "sun",
    "moon",
    "ultra-sun",
    "ultra-moon",
    "radical-red",
    "radical-red-hardcore",
    "renegade-platinum",
    "run-and-bun",
)

ORAS_COUNTER_STARTER_ACES: dict[str, tuple[str, str, str, str]] = {
    "treecko": ("torchic", "combusken", "combusken", "blaziken"),
    "torchic": ("mudkip", "marshtomp", "marshtomp", "swampert"),
    "mudkip": ("treecko", "grovyle", "grovyle", "sceptile"),
}

ORAS_RIVAL_BATTLES: tuple[tuple[int, str], ...] = (
    (1, "r103"),
    (2, "r110"),
    (3, "r119"),
    (4, "lilycove"),
)


@pytest.mark.parametrize("game_id", ("omega-ruby", "alpha-sapphire"))
def test_oras_rival_battles_use_counter_starter_for_player_choice(game_id: str) -> None:
    cfg = load_game_toml(GAMES_DIR, game_id)

    for player_starter, expected_aces in ORAS_COUNTER_STARTER_ACES.items():
        for (battle_num, loc_suffix), expected_ace in zip(
            ORAS_RIVAL_BATTLES, expected_aces, strict=True
        ):
            trainer_id = f"rival-{battle_num}-{player_starter}-{loc_suffix}"
            assert trainer_id in cfg.trainers, f"Missing {trainer_id} in {game_id}"
            trainer = cfg.trainers[trainer_id]
            assert trainer.party, f"{trainer_id} in {game_id} has empty party"
            assert trainer.party[-1].pokemon_id == expected_ace, (
                f"{game_id} {trainer_id}: expected rival ace {expected_ace!r} "
                f"when player chose {player_starter!r}, got {trainer.party[-1].pokemon_id!r}"
            )


def test_xy_shauna_and_calem_serena_starter_mappings() -> None:
    for game_id in ("x", "y"):
        cfg = load_game_toml(GAMES_DIR, game_id)
        # Shauna picks the starter weak to the player's choice
        assert cfg.trainers["shauna-1-aquacorde-chespin"].party[0].pokemon_id == "froakie"
        assert cfg.trainers["shauna-1-aquacorde-fennekin"].party[0].pokemon_id == "chespin"
        assert cfg.trainers["shauna-1-aquacorde-froakie"].party[0].pokemon_id == "fennekin"
        # Calem / Serena picks the starter strong against the player's choice
        assert cfg.trainers["rival-1-chespin-tower"].party[-1].pokemon_id == "braixen"
        assert cfg.trainers["rival-1-fennekin-tower"].party[-1].pokemon_id == "frogadier"
        assert cfg.trainers["rival-1-froakie-tower"].party[-1].pokemon_id == "quilladin"


@pytest.mark.parametrize("game_id", SUPPORTED_GAMES)
def test_all_supported_games_have_populated_encounters_and_distinct_rival_starters(
    game_id: str,
    game_bundle: Callable[[str], GameBundle],
) -> None:
    bundle = game_bundle(game_id)

    # 1. Every encounter area in every supported game has catchable encounters.
    empty_areas = [
        lid
        for lid, loc in bundle.locations.items()
        if loc.is_encounter_area and not (loc.encounters or any(a.encounters for a in loc.areas))
    ]
    assert empty_areas == [], f"{game_id} has empty encounter areas: {empty_areas}"

    # 2. No starter-variant trainer carries the player's own chosen starter line.
    starters: list[str] = []
    if "starter" in bundle.locations:
        for entries in bundle.locations["starter"].encounters.values():
            for enc in entries:
                if enc.pokemon_id not in starters:
                    starters.append(enc.pokemon_id)
    if len(starters) != 3:
        return

    pre_by_mon: dict[str, str] = {}
    for slug, mon in bundle.pokemon.items():
        for step in mon.evolutions:
            if step.to_species in bundle.pokemon:
                pre_by_mon[step.to_species] = slug

    def family_root(slug: str) -> str:
        seen: set[str] = set()
        while slug in pre_by_mon and slug not in seen:
            seen.add(slug)
            slug = pre_by_mon[slug]
        return slug

    for tid, trainer in bundle.trainers.items():
        variant: str | None = None
        for paren in re.findall(r"\(([^)]+)\)", trainer.name):
            tokens = [t for t in re.split(r"[\s,/]+", paren.lower()) if t]
            variant = next((s for s in starters if s in tokens), None)
            if variant is not None:
                break
        if variant is None:
            id_parts = tid.lower().split("-")
            variant = next((s for s in starters if s in id_parts), None)
        if variant is None:
            continue

        party_starters = [
            family_root(m.pokemon_id)
            for m in trainer.party
            if family_root(m.pokemon_id) in starters
        ]
        assert party_starters != [variant], (
            f"{game_id} trainer {tid} matches player starter {variant!r} "
            f"but also has {party_starters} in their own party"
        )


def test_upstream_pokeapi_static_location_leaks_are_stripped(
    game_bundle: Callable[[str], GameBundle],
) -> None:
    expected_stripped = {
        "ruby": {"liberty-garden"},
        "sapphire": {"team-magma-hideout"},
        "platinum": {"team-rocket-hq", "union-cave", "sinjoh-ruins"},
        "black": {"team-flare-secret-hq"},
        "white": {"team-flare-secret-hq"},
        "sun": {"new-mauville", "kalos-route-12", "jubilife-city", "striaton-city"},
        "moon": {"kalos-route-12", "jubilife-city", "striaton-city"},
    }
    for game_id, forbidden_locs in expected_stripped.items():
        bundle = game_bundle(game_id)
        present = forbidden_locs & set(bundle.locations)
        assert not present, f"{game_id} still contains leaked static locations: {present}"


@pytest.mark.parametrize("game_id", SUPPORTED_GAMES)
def test_every_boss_trainer_has_boss_order(
    game_id: str, game_bundle: Callable[[str], GameBundle]
) -> None:
    bundle = game_bundle(game_id)
    missing = [tid for tid, tr in bundle.trainers.items() if tr.is_boss and tr.boss_order is None]
    assert missing == [], f"{game_id} has bosses missing boss_order: {missing}"


def test_vanilla_gen2_to_gen7_special_gifts_fossils_game_corners_and_trades(
    game_bundle: Callable[[str], GameBundle],
) -> None:
    # Gen 2 Game Corners (preserving North Gate Spearow/Machop and Celadon Surf)
    for gid, goldenrod_expected, celadon_expected in (
        ("gold", {"spearow", "abra", "ekans", "dratini"}, {"mr-mime", "eevee", "porygon"}),
        ("silver", {"spearow", "abra", "sandshrew", "dratini"}, {"mr-mime", "eevee", "porygon"}),
        ("crystal", {"spearow", "abra", "cubone", "wobbuffet"}, {"pikachu", "porygon", "larvitar"}),
    ):
        b = game_bundle(gid)
        ng = next(a for a in b.locations["goldenrod-city"].areas if a.id == "north-gate")
        assert {e.pokemon_id for e in ng.encounters["gift"]} == goldenrod_expected
        assert "machop" in {e.pokemon_id for e in ng.encounters["trade"]}
        cel = b.locations["celadon-city"]
        assert {e.pokemon_id for e in cel.encounters["gift"]} == celadon_expected
        assert "surf" in cel.encounters

    # Gen 4 HGSS Game Corners & Pewter fossils
    for gid, goldenrod_expected, pewter_fossils in (
        (
            "heartgold",
            {"spearow", "abra", "ekans", "dratini"},
            {"omanyte", "anorith", "aerodactyl"},
        ),
        (
            "soulsilver",
            {"spearow", "abra", "sandshrew", "dratini"},
            {"kabuto", "lileep", "aerodactyl"},
        ),
    ):
        b = game_bundle(gid)
        ng = next(a for a in b.locations["goldenrod-city"].areas if a.id == "north-gate")
        assert {e.pokemon_id for e in ng.encounters["gift"]} == goldenrod_expected
        assert {e.pokemon_id for e in b.locations["celadon-city"].encounters["gift"]} == {
            "mr-mime",
            "eevee",
            "porygon",
        }
        pewter = b.locations["pewter-city"].encounters
        assert {e.pokemon_id for e in pewter["gift"]} == pewter_fossils
        assert [e.pokemon_id for e in pewter["trade"]] == ["xatu"]

    # Gen 5 BW & B2W2 Twist Mountain fossils, Route 15 Rotom trade, and Nimbasa Yancy/Curtis trades
    expected_unova_fossils = {
        "tirtouga",
        "archen",
        "omanyte",
        "kabuto",
        "aerodactyl",
        "lileep",
        "anorith",
        "cranidos",
        "shieldon",
    }
    for gid in ("black", "white", "black-2", "white-2"):
        b = game_bundle(gid)
        assert {
            e.pokemon_id for e in b.locations["nacrene-city"].encounters["gift"]
        } == expected_unova_fossils
    for gid in ("black-2", "white-2"):
        b = game_bundle(gid)
        r15 = b.locations["unova-route-15"].encounters
        assert "grass" in r15
        assert [(e.pokemon_id, e.min_level, e.conditions) for e in r15["trade"]] == [
            ("rotom", 60, ["trade-for-ditto"])
        ]
        nimbasa = b.locations["nimbasa-city"]
        assert nimbasa.is_encounter_area is True
        assert len(nimbasa.encounters["trade"]) == 16
        assert {"ralts", "spiritomb", "togepi", "snorlax"} <= {
            e.pokemon_id for e in nimbasa.encounters["trade"]
        }

    # Gen 6 XY fossils (moved off glittering-cave unknown-area-303), Shauna & Diantha trades, ORAS
    for gid, ver_fossils in (("x", {"lileep", "anorith"}), ("y", {"omanyte", "kabuto"})):
        b = game_bundle(gid)
        gc = b.locations["glittering-cave"]
        assert gc.areas == []
        assert set(gc.encounters) == {"grass", "rock-smash"}
        ambrette = b.locations["ambrette-town"]
        assert ambrette.is_encounter_area is True
        assert "surf" in ambrette.encounters
        assert {e.pokemon_id for e in ambrette.encounters["gift"]} == (
            {"tyrunt", "amaura", "aerodactyl", "cranidos", "shieldon", "tirtouga", "archen"}
            | ver_fossils
        )
        vaniville = b.locations["vaniville-town"]
        assert vaniville.is_encounter_area is True
        assert {e.pokemon_id for e in vaniville.encounters["trade"]} == {
            "chespin",
            "fennekin",
            "froakie",
        }
        lumiose = b.locations["lumiose-city"].encounters
        assert {e.pokemon_id for e in lumiose["gift"]} == {"bulbasaur", "charmander", "squirtle"}
        assert [(e.pokemon_id, e.conditions) for e in lumiose["trade"]] == [
            ("ralts", ["trade-for-any-pokemon"])
        ]

    or_rustboro = game_bundle("omega-ruby").locations["rustboro-city"].encounters["gift"]
    assert {e.pokemon_id for e in or_rustboro} == {
        "lileep",
        "anorith",
        "aerodactyl",
        "kabuto",
        "shieldon",
        "archen",
    }
    assert {
        e.pokemon_id
        for e in game_bundle("alpha-sapphire").locations["rustboro-city"].encounters["gift"]
    } == {"lileep", "anorith", "aerodactyl", "omanyte", "cranidos", "tirtouga"}

    # Gen 7 SM & USUM trades (no leftover npc-trade or Kantonian graveler), Eevee egg, QR & Totems
    for gid in ("sun", "moon"):
        b = game_bundle(gid)
        for loc in b.locations.values():
            assert "npc-trade" not in loc.encounters
            assert all("npc-trade" not in a.encounters for a in loc.areas)
        tapu = b.locations["tapu-village"].encounters
        assert "grass" in tapu
        assert [(e.pokemon_id, e.min_level, e.conditions) for e in tapu["trade"]] == [
            ("graveler-alola", 32, ["trade-for-haunter"])
        ]
        ranch = b.locations["paniola-ranch"].encounters
        assert "gift" not in ranch and "grass" in ranch
        assert [e.pokemon_id for e in ranch["gift-egg"]] == ["eevee"]
        hauoli_main = next(a for a in b.locations["hauoli-city"].areas if a.id == "main")
        assert [(e.pokemon_id, e.min_level) for e in hauoli_main.encounters["gift"]] == [
            ("magearna", 50)
        ]

    for gid, expected_totem, forbidden_kantonian in (
        ("ultra-sun", "marowak-totem", "marowak"),
        ("ultra-moon", "raticate-totem-alola", "raticate"),
    ):
        b = game_bundle(gid)
        for loc in b.locations.values():
            assert "npc-trade" not in loc.encounters
            assert all("npc-trade" not in a.encounters for a in loc.areas)
        royal = b.locations["royal-avenue"]
        assert royal.is_encounter_area is True
        assert [(e.pokemon_id, e.conditions) for e in royal.encounters["trade"]] == [
            ("barboach", ["trade-for-tentacool"])
        ]
        ranch = b.locations["paniola-ranch"].encounters
        assert "gift" not in ranch and "grass" in ranch
        assert [e.pokemon_id for e in ranch["gift-egg"]] == ["eevee"]
        beach_gifts = {e.pokemon_id for e in b.locations["heahea-beach"].encounters["gift"]}
        assert len(beach_gifts) == 6
        assert expected_totem in beach_gifts and forbidden_kantonian not in beach_gifts
        hauoli_main = next(a for a in b.locations["hauoli-city"].areas if a.id == "main")
        assert [(e.pokemon_id, e.min_level) for e in hauoli_main.encounters["gift"]] == [
            ("magearna", 50)
        ]
        assert all(e.pokemon_id != "magearna" for e in hauoli_main.encounters.get("only-one", []))
        pv = b.locations["pikachu-valley"]
        assert pv.is_encounter_area is True
        assert [(e.pokemon_id, e.min_level) for e in pv.encounters["gift"]] == [
            ("pikachu-partner-cap", 21)
        ]
