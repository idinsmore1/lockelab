"""Comprehensive data-integrity tests for all compiled ROM hacks."""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path

import pytest

from lockelab.builder import build_game_bundle
from lockelab.toml_loader.merger import load_game_toml

ROOT = Path(__file__).resolve().parents[1]
GAMES_DIR = ROOT / "data" / "games"
CSV_DIR = ROOT / "resources" / "data" / "pokeapi_v2_csv"
ROM_HACKS = ("radical-red", "radical-red-hardcore", "renegade-platinum", "run-and-bun")

_FORBIDDEN_LEAKED_LOCATIONS: dict[str, set[str]] = {
    "radical-red": {
        "monean-chamber", "liptoo-chamber", "weepth-chamber", "dilford-chamber",
        "scufib-chamber", "rixy-chamber", "viapos-chamber", "birth-island",
        "navel-rock", "kanto-altering-cave", "roaming-kanto", "four-island", "five-island",
        "water-labyrinth", "canyon-entrance", "lost-cave", "icefall-cave",
    },
    "radical-red-hardcore": {
        "monean-chamber", "birth-island", "navel-rock", "kanto-altering-cave", "water-labyrinth",
    },
    "renegade-platinum": {
        "ruin-maniac-cave", "sinjoh-ruins", "team-rocket-hq", "union-cave",
        "flower-paradise", "newmoon-island", "sinnoh-hall-of-origin-1", "roaming-sinnoh",
        "sinnoh-route-220", "sinnoh-route-223", "sinnoh-route-226", "sinnoh-route-230",
    },
    "run-and-bun": {
        "team-aqua-hideout", "team-magma-hideout", "hoenn-altering-cave", "artisan-cave",
        "ancient-tomb", "desert-ruins", "island-cave", "hoenn-battle-frontier",
        "southern-island", "birth-island", "faraway-island", "navel-rock",
        "marine-cave", "terra-cave", "roaming-hoenn",
    },
}


@pytest.mark.parametrize("game_id", ROM_HACKS)
def test_rom_hack_encounters_trainers_and_moves_integrity(game_id: str) -> None:
    cfg = load_game_toml(GAMES_DIR, game_id)
    bundle = build_game_bundle(game_id, games_dir=GAMES_DIR, csv_dir=CSV_DIR)

    # 1. No leaked unpatched PokeAPI encounter areas or forbidden duplicate locations.
    forbidden = _FORBIDDEN_LEAKED_LOCATIONS[game_id]
    assert not (forbidden & set(bundle.locations)), f"Leaked locations in {game_id}"
    unpatched_enc = [
        lid for lid, loc in bundle.locations.items()
        if lid not in cfg.locations and loc.is_encounter_area
    ]
    assert unpatched_enc == [], f"Unpatched PokeAPI encounter locs in {game_id}: {unpatched_enc}"

    # 2. Wild encounter tables sum to 100% per method & condition bucket (except Gen 4 poke-radar).
    wild_methods = {
        "grass", "walk", "surf", "old-rod", "good-rod", "super-rod", "rock-smash", "honey-tree",
    }
    for lid, loc in bundle.locations.items():
        tables = [(lid, loc.encounters), *((f"{lid}:{a.id}", a.encounters) for a in loc.areas)]
        for label, enc_map in tables:
            for method, entries in enc_map.items():
                if method not in wild_methods:
                    continue
                by_cond: dict[tuple[str, ...], int] = defaultdict(int)
                for entry in entries:
                    by_cond[tuple(sorted(entry.conditions))] += entry.rate
                base_rate = by_cond.pop((), 0)
                if by_cond:
                    for cond, cond_rate in by_cond.items():
                        assert base_rate + cond_rate == 100, (
                            f"{game_id} {label} [{method}] {cond} sums to {base_rate + cond_rate}"
                        )
                else:
                    assert base_rate == 100, f"{game_id} {label} [{method}] sums to {base_rate}"

    # 3. Every trainer has non-empty class, non-numeric name, no dup prefix, and explicit IVs.
    for tid, tr in bundle.trainers.items():
        assert tr.trainer_class.strip(), f"{game_id} trainer {tid} has empty trainer_class"
        assert not any(ch.isdigit() for ch in tr.name), (
            f"{game_id} trainer {tid} has numeric digit in name: {tr.name!r}"
        )
        assert "#" not in tr.name, f"{game_id} trainer {tid} has # in name: {tr.name!r}"
        assert not tr.name.lower().startswith(tr.trainer_class.lower() + " "), (
            f"{game_id} trainer {tid} duplicates class {tr.trainer_class!r} in {tr.name!r}"
        )
        assert not (
            len(tr.party) in (1, 2)
            and all(m.pokemon_id == "rattata" and m.level == 5 for m in tr.party)
        ), f"{game_id} trainer {tid} is an unused Lv. 5 Rattata dummy slot"
        for mon in tr.party:
            assert mon.ivs is not None, f"{game_id} {tid} {mon.pokemon_id} missing explicit IVs"

    # 4. Move metadata sanity: no unsigned uint8 priorities and Return/Frustration are 102 BP.
    for mid, mv in bundle.moves.items():
        assert -10 <= mv.priority <= 10, f"{game_id} move {mid} has invalid priority {mv.priority}"
    assert bundle.moves["return"].power == 102
    assert bundle.moves["frustration"].power == 102


def test_rom_hack_specific_starters_and_counter_rivals() -> None:
    rr = build_game_bundle("radical-red", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    assert len(rr.locations["starter"].encounters["gift"]) == 27
    # Player chose Charmander -> Blue has Squirtle
    assert rr.trainers["rival-blue"].name.startswith("Blue (Charmander")
    assert rr.trainers["rival-blue"].party[0].pokemon_id == "squirtle"

    rp = build_game_bundle("renegade-platinum", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    rp_starters = [e.pokemon_id for e in rp.locations["starter"].encounters["gift"]]
    assert rp_starters == ["turtwig", "chimchar", "piplup"]
    # Player chose Piplup -> Barry has Turtwig, Dawn/Lucas have Chimchar
    barry_pip = next(
        t for k, t in rp.trainers.items()
        if t.boss_category == "rival" and "piplup" in k and t.location_id == "sinnoh-route-201"
    )
    assert barry_pip.party[0].pokemon_id == "turtwig"
    dawn_pip = next(
        t for k, t in rp.trainers.items()
        if "dawn" in k and "piplup" in k and t.location_id == "sinnoh-route-202"
    )
    assert dawn_pip.party[0].pokemon_id == "chimchar"

    rnb = build_game_bundle("run-and-bun", games_dir=GAMES_DIR, csv_dir=CSV_DIR)
    rnb_starters = [e.pokemon_id for e in rnb.locations["starter"].encounters["gift"]]
    assert rnb_starters == ["turtwig", "chimchar", "piplup"]
    lavaridge_eggs = [e.pokemon_id for e in rnb.locations["lavaridge-town"].encounters["gift-egg"]]
    assert lavaridge_eggs == ["treecko", "torchic", "mudkip"]
    # Player chose Piplup -> Rival has Sceptile
    assert "Piplup" in rnb.trainers["trainer-rival-cycling-road-sceptile"].name
