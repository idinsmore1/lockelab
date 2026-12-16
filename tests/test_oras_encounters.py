"""Data-integrity regression tests for Omega Ruby & Alpha Sapphire encounter tables."""

from __future__ import annotations

from collections.abc import Callable

import pytest

from lockelab.models.bundle import GameBundle

WILD_METHODS = frozenset(
    {"grass", "horde", "surf", "old-rod", "good-rod", "super-rod", "rock-smash", "seaweed"}
)


@pytest.mark.parametrize("game_id", ("omega-ruby", "alpha-sapphire"))
def test_oras_every_encounter_area_is_populated_and_sums_to_100(
    game_id: str, game_bundle: Callable[[str], GameBundle]
) -> None:
    bundle = game_bundle(game_id)

    empty_areas = [
        lid
        for lid, loc in bundle.locations.items()
        if loc.is_encounter_area and not (loc.encounters or any(a.encounters for a in loc.areas))
    ]
    assert empty_areas == [], f"{game_id} has empty encounter areas: {empty_areas}"

    for lid, loc in bundle.locations.items():
        tables = [(lid, loc.encounters), *((f"{lid}:{a.id}", a.encounters) for a in loc.areas)]
        for label, enc_map in tables:
            for method, entries in enc_map.items():
                assert entries, f"{game_id} {label} [{method}] is empty"
                if method in WILD_METHODS:
                    total = sum(e.rate for e in entries)
                    assert total == 100, f"{game_id} {label} [{method}] sums to {total}"


def test_oras_version_exclusives_and_preserved_statics(
    game_bundle: Callable[[str], GameBundle],
) -> None:
    or_bundle = game_bundle("omega-ruby")
    as_bundle = game_bundle("alpha-sapphire")

    or_r102 = {e.pokemon_id for e in or_bundle.locations["hoenn-route-102"].encounters["grass"]}
    as_r102 = {e.pokemon_id for e in as_bundle.locations["hoenn-route-102"].encounters["grass"]}
    assert "seedot" in or_r102 and "lotad" not in or_r102
    assert "lotad" in as_r102 and "seedot" not in as_r102

    or_r114 = {e.pokemon_id for e in or_bundle.locations["hoenn-route-114"].encounters["grass"]}
    as_r114 = {e.pokemon_id for e in as_bundle.locations["hoenn-route-114"].encounters["grass"]}
    assert {"nuzleaf", "zangoose"} <= or_r114
    assert {"lombre", "seviper"} <= as_r114

    or_gc_b2f = next(a for a in or_bundle.locations["granite-cave"].areas if a.id == "b2f")
    as_gc_b2f = next(a for a in as_bundle.locations["granite-cave"].areas if a.id == "b2f")
    assert "mawile" in {e.pokemon_id for e in or_gc_b2f.encounters["grass"]}
    assert "sableye" in {e.pokemon_id for e in as_gc_b2f.encounters["grass"]}

    or_mf_1f = next(a for a in or_bundle.locations["meteor-falls"].areas if a.id == "1f")
    as_mf_1f = next(a for a in as_bundle.locations["meteor-falls"].areas if a.id == "1f")
    assert "solrock" in {e.pokemon_id for e in or_mf_1f.encounters["grass"]}
    assert "lunatone" in {e.pokemon_id for e in as_mf_1f.encounters["grass"]}

    # Preserved gifts & statics alongside wild encounters
    assert "castform" in {
        e.pokemon_id for e in or_bundle.locations["hoenn-route-119"].encounters["gift"]
    }
    assert "beldum" in {
        e.pokemon_id for e in or_bundle.locations["mossdeep-city"].encounters["gift"]
    }
    assert "rayquaza" in {
        e.pokemon_id for e in or_bundle.locations["sky-pillar"].encounters["only-one"]
    }
    assert "ho-oh" in {
        e.pokemon_id for e in or_bundle.locations["sea-mauville"].encounters["only-one"]
    }
    assert "lugia" in {
        e.pokemon_id for e in as_bundle.locations["sea-mauville"].encounters["only-one"]
    }
