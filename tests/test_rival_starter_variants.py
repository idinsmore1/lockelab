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
