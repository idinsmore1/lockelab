"""Ground-truth tests for game-specific PokeAPI CSV extraction and alternate forms."""

from __future__ import annotations

from pathlib import Path

from lockelab.models.toml_schema import PokeApiBindingToml
from lockelab.pokeapi.extractor import extract_game_data

CSV_DIR = Path("resources/data/pokeapi_v2_csv")


def test_platinum_starly_and_historical_moves() -> None:
    binding = PokeApiBindingToml(
        version="platinum",
        version_group="platinum",
        generation=4,
        region="sinnoh",
        pokedex="extended-sinnoh",
    )
    data = extract_game_data(CSV_DIR, binding)

    starly = data.pokemon["starly"]
    assert starly.id == 396
    assert starly.species_id == 396
    assert starly.regional_dex == 10
    assert starly.types == ["normal", "flying"]
    # Gen 4 has no Hidden Abilities (Reckless was added in Gen 5)
    assert starly.abilities == ["keen-eye"]
    assert starly.base_stats.hp == 40
    assert starly.base_stats.attack == 55
    assert starly.base_stats.defense == 30
    assert starly.base_stats.sp_atk == 30
    assert starly.base_stats.sp_def == 30
    assert starly.base_stats.speed == 60
    assert starly.base_stats.bst == 245

    assert any(evo.to_species == "staravia" and evo.min_level == 14 for evo in starly.evolutions)
    assert any(m.level == 9 and m.move == "wing-attack" for m in starly.learnset.level_up)

    # Gen 4 historical move values: Tackle was 35 power / 95 accuracy before Gen 5
    tackle = data.moves["tackle"]
    assert tackle.power == 35
    assert tackle.accuracy == 95
    assert tackle.category == "physical"

    wing_attack = data.moves["wing-attack"]
    assert wing_attack.power == 60
    assert wing_attack.accuracy == 100
    assert wing_attack.pp == 35
    assert wing_attack.category == "physical"

    # Curse was ??? (unknown) type in Gen 2-4
    assert "curse" in data.moves
    assert data.moves["curse"].type == "unknown"


def test_platinum_historical_types_and_type_chart() -> None:
    binding = PokeApiBindingToml(
        version="platinum",
        version_group="platinum",
        generation=4,
        region="sinnoh",
        pokedex="extended-sinnoh",
    )
    data = extract_game_data(CSV_DIR, binding)

    assert "fairy" not in data.types
    assert data.pokemon["clefairy"].types == ["normal"]
    # Prior to Gen 6, Steel resisted Ghost and Dark
    assert "steel" in data.types["ghost"].damage_relations.half_damage_to
    assert "steel" in data.types["dark"].damage_relations.half_damage_to


def test_pre_gen4_physical_special_split() -> None:
    emerald = extract_game_data(
        CSV_DIR,
        PokeApiBindingToml(
            version="emerald",
            version_group="emerald",
            generation=3,
            region="hoenn",
        ),
    )
    platinum = extract_game_data(
        CSV_DIR,
        PokeApiBindingToml(
            version="platinum",
            version_group="platinum",
            generation=4,
            region="sinnoh",
        ),
    )

    # Gen 3: Fire is Special, Ghost is Physical
    assert emerald.moves["fire-punch"].category == "special"
    assert emerald.moves["shadow-ball"].category == "physical"

    # Gen 4: Per-move Physical/Special split
    assert platinum.moves["fire-punch"].category == "physical"
    assert platinum.moves["shadow-ball"].category == "special"


def test_alternate_forms_gen4_and_gen7() -> None:
    platinum = extract_game_data(
        CSV_DIR,
        PokeApiBindingToml(
            version="platinum",
            version_group="platinum",
            generation=4,
            region="sinnoh",
            pokedex="extended-sinnoh",
        ),
    )

    # Gen 4 battle forms present and linked
    assert "giratina-altered" in platinum.pokemon
    assert "giratina-origin" in platinum.pokemon
    assert "giratina-origin" in platinum.pokemon["giratina-altered"].other_forms
    assert "giratina-altered" in platinum.pokemon["giratina-origin"].other_forms
    assert platinum.pokemon["giratina-origin"].species_slug == "giratina"
    assert platinum.pokemon["giratina-origin"].is_default_form is False

    assert "shaymin-sky" in platinum.pokemon
    assert "rotom-wash" in platinum.pokemon
    assert "wormadam-sandy" in platinum.pokemon

    # Future-gen forms excluded from vanilla Platinum
    assert "rattata-alola" not in platinum.pokemon
    assert "charizard-mega-x" not in platinum.pokemon

    # Gen 7 (Ultra Sun) includes regional variants and Mega Evolutions
    usum = extract_game_data(
        CSV_DIR,
        PokeApiBindingToml(
            version="ultra-sun",
            version_group="ultra-sun-ultra-moon",
            generation=7,
            region="alola",
        ),
    )
    alolan_rattata = usum.pokemon["rattata-alola"]
    assert alolan_rattata.species_slug == "rattata"
    assert alolan_rattata.types == ["dark", "normal"]
    assert "Alola" in alolan_rattata.display_name or "Alolan" in alolan_rattata.display_name
    assert "rattata-alola" in usum.pokemon["rattata"].other_forms

    mega_char_x = usum.pokemon["charizard-mega-x"]
    assert mega_char_x.species_slug == "charizard"
    assert mega_char_x.is_mega is True
    assert mega_char_x.types == ["fire", "dragon"]
    assert "charizard-mega-x" in usum.pokemon["charizard"].other_forms


def test_platinum_route_204_sub_areas_and_condition_normalization() -> None:
    platinum = extract_game_data(
        CSV_DIR,
        PokeApiBindingToml(
            version="platinum",
            version_group="platinum",
            generation=4,
            region="sinnoh",
            pokedex="extended-sinnoh",
        ),
    )

    # Single-area route stays flat in `encounters` with empty `areas`
    r203 = platinum.locations["sinnoh-route-203"]
    assert r203.areas == []
    assert "grass" in r203.encounters

    # Multi-area Route 204 preserves South and North separately without summing rates
    r204 = platinum.locations["sinnoh-route-204"]
    assert r204.encounters == {}
    assert [a.id for a in r204.areas] == [
        "south-towards-jubilife-city",
        "north-towards-floaroma-town",
    ]

    south, north = r204.areas
    assert south.name == "South, towards Jubilife City"
    assert north.name == "North, towards Floaroma Town"

    # South grass: Starly/Bidoof 25% normal (no slot2-none fragmentation), no Sunkern
    south_grass = {(e.pokemon_id, tuple(e.conditions)): e for e in south.encounters["grass"]}
    assert south_grass[("starly", ())].rate == 25
    assert south_grass[("starly", ())].min_level == 4
    assert south_grass[("starly", ())].max_level == 6
    assert south_grass[("bidoof", ())].rate == 25
    assert south_grass[("budew", ())].rate == 15
    assert south_grass[("budew", ("time-day",))].rate == 10
    assert south_grass[("shinx", ())].rate == 15
    assert all(e.pokemon_id != "sunkern" for e in south.encounters["grass"])
    assert all("slot2-none" not in e.conditions for e in south.encounters["grass"])

    # North grass: higher levels (Lv 8-11), Sunkern 22% Poké Radar, no radar-off/slot2-none
    north_grass = {(e.pokemon_id, tuple(e.conditions)): e for e in north.encounters["grass"]}
    assert north_grass[("starly", ())].rate == 25
    assert north_grass[("starly", ())].min_level == 9
    assert north_grass[("starly", ())].max_level == 11
    assert north_grass[("sunkern", ("radar-on",))].rate == 22
    assert all("radar-off" not in e.conditions for e in north.encounters["grass"])
    assert all("slot2-none" not in e.conditions for e in north.encounters["grass"])

    # Water methods in each area sum cleanly to 100% (not doubled across South + North)
    for area in (south, north):
        assert sum(e.rate for e in area.encounters["surf"]) == 100
        assert sum(e.rate for e in area.encounters["old-rod"]) == 100
        assert sum(e.rate for e in area.encounters["good-rod"]) == 100
        assert sum(e.rate for e in area.encounters["super-rod"]) == 100


def test_platinum_all_wild_encounter_tables_sum_to_100() -> None:
    """Every standard wild encounter table in Platinum sums to 100% per active time of day."""
    platinum = extract_game_data(
        CSV_DIR,
        PokeApiBindingToml(
            version="platinum",
            version_group="platinum",
            generation=4,
            region="sinnoh",
            pokedex="extended-sinnoh",
        ),
    )

    standard_methods = {
        "grass",
        "walk",
        "dark-grass",
        "cave",
        "surf",
        "old-rod",
        "good-rod",
        "super-rod",
        "rock-smash",
        "headbutt",
    }
    time_conditions = ("time-morning", "time-day", "time-night")

    checked_tables = 0
    for loc_id, loc in platinum.locations.items():
        area_tables = (
            [(area.id, area.encounters) for area in loc.areas]
            if loc.areas
            else [("default", loc.encounters)]
        )
        for area_id, encounters_by_method in area_tables:
            for method, entries in encounters_by_method.items():
                if method not in standard_methods:
                    continue
                checked_tables += 1

                base_sum = sum(e.rate for e in entries if not e.conditions)
                has_time = any(
                    any(c in time_conditions for c in e.conditions) for e in entries
                )
                if has_time:
                    for tod in time_conditions:
                        tod_sum = base_sum + sum(
                            e.rate for e in entries if e.conditions == [tod]
                        )
                        assert tod_sum == 100, (
                            f"{loc_id}/{area_id}/{method} ({tod}) summed to {tod_sum}, expected 100"
                        )
                else:
                    assert base_sum == 100, (
                        f"{loc_id}/{area_id}/{method} summed to {base_sum}, expected 100"
                    )

    # Sanity check that we actually audited a substantial set of tables
    assert checked_tables > 100
