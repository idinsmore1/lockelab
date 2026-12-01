"""Selective, game-specific extractor from PokeAPI v2 CSV exports."""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from catchem.models.bundle import (
    AbilityEntry,
    BaseStats,
    EncounterEntry,
    EvolutionStep,
    ItemEntry,
    Learnset,
    LevelUpMove,
    LocationAreaEntry,
    LocationEntry,
    MoveCategory,
    MoveEntry,
    NatureEntry,
    PokemonEntry,
    TypeDamageRelations,
    TypeEntry,
)
from catchem.models.toml_schema import PokeApiBindingToml
from catchem.pokeapi.loader import PokeApiCsvLoader, clean_prose, humanize_slug

_ENGLISH_LANG_ID = "9"

_STAT_KEY_MAP: dict[str, str] = {
    "hp": "hp",
    "attack": "attack",
    "defense": "defense",
    "special-attack": "sp_atk",
    "special-defense": "sp_def",
    "speed": "speed",
}

_USEFUL_ITEM_CATEGORIES: frozenset[str] = frozenset(
    {
        "held-items",
        "choice",
        "bad-held-items",
        "type-enhancement",
        "species-specific",
        "plates",
        "mega-stones",
        "memories",
        "z-crystals",
        "jewels",
        "medicine",
        "healing",
        "pp-recovery",
        "revival",
        "status-cures",
        "stat-boosts",
        "vitamins",
        "in-a-pinch",
        "picky-healing",
        "type-protection",
        "other",
        "evolution",
        "all-machines",
        "standard-balls",
        "special-balls",
        "apricorn-balls",
    }
)


class ExtractedPokeApiData(BaseModel):
    """Game-specific extracted PokeAPI data before TOML patches are applied."""

    model_config = ConfigDict(extra="forbid")

    pokemon: dict[str, PokemonEntry]
    moves: dict[str, MoveEntry]
    abilities: dict[str, AbilityEntry]
    types: dict[str, TypeEntry]
    items: dict[str, ItemEntry]
    natures: dict[str, NatureEntry]
    locations: dict[str, LocationEntry]


@dataclass(frozen=True, slots=True)
class _GameContext:
    version_id: str
    version_group_id: str
    generation: int
    vg_order: int
    pokedex_id: str | None
    vg_order_by_id: dict[str, int]
    vg_gen_by_id: dict[str, int]


def _parse_optional_int(raw: str) -> int | None:
    if not raw:
        return None
    return int(raw)


def _parse_positive_int(raw: str) -> int | None:
    if not raw:
        return None
    val = int(raw)
    return val if val > 0 else None


def _resolve_context(loader: PokeApiCsvLoader, binding: PokeApiBindingToml) -> _GameContext:
    versions = {r["identifier"]: r for r in loader.read_csv("versions.csv")}
    version_row = versions.get(binding.version)
    if version_row is None:
        raise ValueError(f"Unknown PokeAPI version: {binding.version!r}")

    vg_rows = loader.read_csv("version_groups.csv")
    vg_by_ident = {r["identifier"]: r for r in vg_rows}
    vg_row = vg_by_ident.get(binding.version_group)
    if vg_row is None:
        raise ValueError(f"Unknown PokeAPI version_group: {binding.version_group!r}")

    vg_order_by_id = {r["id"]: int(r["order"]) for r in vg_rows}
    vg_gen_by_id = {r["id"]: int(r["generation_id"]) for r in vg_rows}

    pokedex_id: str | None = None
    if binding.pokedex is not None:
        pokedexes = {r["identifier"]: r for r in loader.read_csv("pokedexes.csv")}
        pd_row = pokedexes.get(binding.pokedex)
        if pd_row is None:
            raise ValueError(f"Unknown PokeAPI pokedex: {binding.pokedex!r}")
        pokedex_id = pd_row["id"]

    return _GameContext(
        version_id=version_row["id"],
        version_group_id=vg_row["id"],
        generation=binding.generation,
        vg_order=int(vg_row["order"]),
        pokedex_id=pokedex_id,
        vg_order_by_id=vg_order_by_id,
        vg_gen_by_id=vg_gen_by_id,
    )


def _load_english_names(
    loader: PokeApiCsvLoader,
    filename: str,
    id_col: str,
    name_col: str = "name",
) -> dict[str, str]:
    names: dict[str, str] = {}
    for row in loader.read_csv(filename):
        if row["local_language_id"] == _ENGLISH_LANG_ID and row[name_col]:
            names[row[id_col]] = row[name_col]
    return names


def _to_move_category(raw: str) -> MoveCategory:
    if raw == "physical":
        return "physical"
    if raw == "special":
        return "special"
    return "status"


def _extract_types(
    loader: PokeApiCsvLoader,
    target_gen: int,
    damage_classes: dict[str, str],
) -> tuple[dict[str, TypeEntry], dict[str, str], dict[str, MoveCategory]]:
    type_names = _load_english_names(loader, "type_names.csv", "type_id")

    valid_type_rows: list[dict[str, str]] = []
    type_id_to_slug: dict[str, str] = {}
    type_gen1_3_damage_class: dict[str, MoveCategory] = {}

    for row in loader.read_csv("types.csv"):
        slug = row["identifier"]
        if slug in {"unknown", "shadow"}:
            continue
        if int(row["generation_id"]) > target_gen:
            continue
        tid = row["id"]
        valid_type_rows.append(row)
        type_id_to_slug[tid] = slug
        dc_id = row["damage_class_id"]
        if dc_id and dc_id in damage_classes:
            type_gen1_3_damage_class[tid] = _to_move_category(damage_classes[dc_id])

    efficacy: dict[tuple[str, str], int] = {}
    for row in loader.read_csv("type_efficacy.csv"):
        pair = (row["damage_type_id"], row["target_type_id"])
        if pair[0] in type_id_to_slug and pair[1] in type_id_to_slug:
            efficacy[pair] = int(row["damage_factor"])

    past_best: dict[tuple[str, str], tuple[int, int]] = {}
    for row in loader.read_csv("type_efficacy_past.csv"):
        pair = (row["damage_type_id"], row["target_type_id"])
        gen_id = int(row["generation_id"])
        if gen_id < target_gen:
            continue
        if pair[0] not in type_id_to_slug or pair[1] not in type_id_to_slug:
            continue
        existing = past_best.get(pair)
        if existing is None or gen_id < existing[0]:
            past_best[pair] = (gen_id, int(row["damage_factor"]))

    for pair, (_, factor) in past_best.items():
        efficacy[pair] = factor

    types_out: dict[str, TypeEntry] = {}
    for row in valid_type_rows:
        tid = row["id"]
        slug = row["identifier"]
        double_to: list[str] = []
        half_to: list[str] = []
        no_to: list[str] = []

        for target_row in valid_type_rows:
            target_id = target_row["id"]
            factor = efficacy.get((tid, target_id), 100)
            target_slug = target_row["identifier"]
            if factor == 200:
                double_to.append(target_slug)
            elif factor == 50:
                half_to.append(target_slug)
            elif factor == 0:
                no_to.append(target_slug)

        types_out[slug] = TypeEntry(
            name=type_names.get(tid, humanize_slug(slug)),
            damage_relations=TypeDamageRelations(
                double_damage_to=double_to,
                half_damage_to=half_to,
                no_damage_to=no_to,
            ),
        )

    return types_out, type_id_to_slug, type_gen1_3_damage_class


def _extract_abilities(
    loader: PokeApiCsvLoader,
    target_gen: int,
) -> tuple[dict[str, AbilityEntry], dict[str, str]]:
    ability_names = _load_english_names(loader, "ability_names.csv", "ability_id")
    ability_prose = _load_english_names(
        loader, "ability_prose.csv", "ability_id", name_col="short_effect"
    )

    abilities_out: dict[str, AbilityEntry] = {}
    ability_id_to_slug: dict[str, str] = {}

    for row in loader.read_csv("abilities.csv"):
        if row["is_main_series"] != "1":
            continue
        if int(row["generation_id"]) > target_gen:
            continue
        aid = row["id"]
        slug = row["identifier"]
        ability_id_to_slug[aid] = slug
        abilities_out[slug] = AbilityEntry(
            name=ability_names.get(aid, humanize_slug(slug)),
            short_effect=clean_prose(ability_prose.get(aid, "")),
        )

    return abilities_out, ability_id_to_slug


def _extract_moves(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
    damage_classes: dict[str, str],
    type_id_to_slug: dict[str, str],
    type_gen1_3_damage_class: dict[str, MoveCategory],
) -> tuple[dict[str, MoveEntry], dict[str, str], dict[str, str]]:
    move_names = _load_english_names(loader, "move_names.csv", "move_id")
    effect_prose = _load_english_names(
        loader, "move_effect_prose.csv", "move_effect_id", name_col="short_effect"
    )

    changelog_by_move: dict[str, list[tuple[int, dict[str, str]]]] = defaultdict(list)
    for row in loader.read_csv("move_changelog.csv"):
        vg_order = ctx.vg_order_by_id.get(row["changed_in_version_group_id"])
        if vg_order is not None and vg_order > ctx.vg_order:
            changelog_by_move[row["move_id"]].append((vg_order, row))

    effect_changelog_prose = _load_english_names(
        loader,
        "move_effect_changelog_prose.csv",
        "move_effect_changelog_id",
        name_col="effect",
    )
    effect_changelog_by_effect: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for row in loader.read_csv("move_effect_changelog.csv"):
        vg_order = ctx.vg_order_by_id.get(row["changed_in_version_group_id"])
        if vg_order is not None and vg_order > ctx.vg_order:
            prose = effect_changelog_prose.get(row["id"], "")
            if prose:
                effect_changelog_by_effect[row["effect_id"]].append((vg_order, prose))

    for rows in effect_changelog_by_effect.values():
        rows.sort(key=lambda item: item[0], reverse=True)

    moves_out: dict[str, MoveEntry] = {}
    move_id_to_slug: dict[str, str] = {}
    move_id_to_name: dict[str, str] = {}

    for row in loader.read_csv("moves.csv"):
        if int(row["generation_id"]) > ctx.generation:
            continue

        mid = row["id"]
        slug = row["identifier"]
        rewound = dict(row)

        changes = changelog_by_move.get(mid)
        if changes:
            changes.sort(key=lambda item: item[0], reverse=True)
            for _, change in changes:
                for col in (
                    "type_id",
                    "power",
                    "pp",
                    "accuracy",
                    "priority",
                    "target_id",
                    "effect_id",
                    "effect_chance",
                ):
                    if change[col]:
                        rewound[col] = change[col]

        type_id = rewound["type_id"]
        if type_id == "10001":
            move_type_slug = "unknown"
        elif type_id in type_id_to_slug:
            move_type_slug = type_id_to_slug[type_id]
        else:
            continue

        pp_val = _parse_positive_int(rewound["pp"])
        if pp_val is None:
            continue

        raw_dc = damage_classes.get(rewound["damage_class_id"], "status")
        category = _to_move_category(raw_dc)
        if ctx.generation <= 3 and category != "status":
            category = type_gen1_3_damage_class.get(type_id, category)

        effect_id = rewound["effect_id"]
        effect_chance = rewound["effect_chance"] or None
        base_short_effect = clean_prose(effect_prose.get(effect_id, ""), effect_chance)

        hist_entries = effect_changelog_by_effect.get(effect_id, [])
        if hist_entries:
            hist_notes: list[str] = []
            for _, raw_hist in hist_entries:
                cleaned_hist = clean_prose(raw_hist, effect_chance)
                if cleaned_hist and cleaned_hist not in hist_notes:
                    hist_notes.append(cleaned_hist)
            if hist_notes:
                joined_hist = " ".join(hist_notes)
                short_effect = (
                    f"{base_short_effect} ({joined_hist})" if base_short_effect else joined_hist
                )
            else:
                short_effect = base_short_effect
        else:
            short_effect = base_short_effect

        name = move_names.get(mid, humanize_slug(slug))
        move_id_to_slug[mid] = slug
        move_id_to_name[mid] = name
        moves_out[slug] = MoveEntry(
            name=name,
            type=move_type_slug,
            category=category,
            power=_parse_positive_int(rewound["power"]),
            accuracy=_parse_positive_int(rewound["accuracy"]),
            pp=pp_val,
            priority=int(rewound["priority"]) if rewound["priority"] else 0,
            short_effect=short_effect,
        )

    return moves_out, move_id_to_slug, move_id_to_name


def _extract_natures(
    loader: PokeApiCsvLoader,
    stat_id_to_key: dict[str, str],
) -> dict[str, NatureEntry]:
    nature_names = _load_english_names(loader, "nature_names.csv", "nature_id")
    natures_out: dict[str, NatureEntry] = {}

    for row in loader.read_csv("natures.csv"):
        nid = row["id"]
        slug = row["identifier"]
        inc_id = row["increased_stat_id"]
        dec_id = row["decreased_stat_id"]
        if inc_id == dec_id:
            inc_stat: str | None = None
            dec_stat: str | None = None
        else:
            inc_stat = stat_id_to_key.get(inc_id)
            dec_stat = stat_id_to_key.get(dec_id)

        natures_out[slug] = NatureEntry(
            name=nature_names.get(nid, humanize_slug(slug)),
            increased_stat=inc_stat,
            decreased_stat=dec_stat,
        )

    return natures_out


def _extract_items(
    loader: PokeApiCsvLoader,
    target_gen: int,
) -> tuple[dict[str, ItemEntry], dict[str, str], dict[str, str]]:
    categories = {r["id"]: r["identifier"] for r in loader.read_csv("item_categories.csv")}
    item_names = _load_english_names(loader, "item_names.csv", "item_id")
    item_prose = _load_english_names(loader, "item_prose.csv", "item_id", name_col="short_effect")

    valid_item_ids: set[str] = set()
    for row in loader.read_csv("item_game_indices.csv"):
        if int(row["generation_id"]) == target_gen:
            valid_item_ids.add(row["item_id"])

    items_out: dict[str, ItemEntry] = {}
    all_item_id_to_slug: dict[str, str] = {}
    all_item_id_to_name: dict[str, str] = {}

    for row in loader.read_csv("items.csv"):
        iid = row["id"]
        slug = row["identifier"]
        name = item_names.get(iid, humanize_slug(slug))
        all_item_id_to_slug[iid] = slug
        all_item_id_to_name[iid] = name

        if iid not in valid_item_ids:
            continue
        category = categories.get(row["category_id"], "")
        if category not in _USEFUL_ITEM_CATEGORIES:
            continue

        items_out[slug] = ItemEntry(
            name=name,
            category=category,
            short_effect=clean_prose(item_prose.get(iid, "")),
        )

    return items_out, all_item_id_to_slug, all_item_id_to_name


def _build_evolution_condition_text(
    evo_row: dict[str, str],
    all_item_id_to_name: dict[str, str],
    move_id_to_name: dict[str, str],
    type_id_to_slug: dict[str, str],
    location_names: dict[str, str],
    location_slugs: dict[str, str],
    species_names: dict[str, str],
    species_slugs: dict[str, str],
    genders: dict[str, str],
) -> str | None:
    parts: list[str] = []

    if evo_row["held_item_id"]:
        item_name = all_item_id_to_name.get(evo_row["held_item_id"], evo_row["held_item_id"])
        parts.append(f"holding {item_name}")
    if evo_row["minimum_happiness"]:
        parts.append(f"happiness >= {evo_row['minimum_happiness']}")
    if evo_row["minimum_affection"]:
        parts.append(f"affection >= {evo_row['minimum_affection']}")
    if evo_row["minimum_beauty"]:
        parts.append(f"beauty >= {evo_row['minimum_beauty']}")
    if evo_row["time_of_day"]:
        parts.append(f"time: {evo_row['time_of_day']}")
    if evo_row["known_move_id"]:
        move_name = move_id_to_name.get(
            evo_row["known_move_id"], f"move #{evo_row['known_move_id']}"
        )
        parts.append(f"knows {move_name}")
    if evo_row["known_move_type_id"]:
        type_slug = type_id_to_slug.get(evo_row["known_move_type_id"])
        if type_slug:
            parts.append(f"knows {humanize_slug(type_slug)} move")
    if evo_row["location_id"]:
        lid = evo_row["location_id"]
        loc_name = location_names.get(lid) or humanize_slug(location_slugs.get(lid, lid))
        parts.append(f"at {loc_name}")
    if evo_row["gender_id"]:
        gender = genders.get(evo_row["gender_id"], evo_row["gender_id"])
        parts.append(f"gender: {gender}")
    if evo_row["relative_physical_stats"] != "":
        rel = evo_row["relative_physical_stats"]
        if rel == "1":
            parts.append("Attack > Defense")
        elif rel == "-1":
            parts.append("Attack < Defense")
        elif rel == "0":
            parts.append("Attack == Defense")
    if evo_row["party_species_id"]:
        ps_id = evo_row["party_species_id"]
        ps_name = species_names.get(ps_id) or humanize_slug(species_slugs.get(ps_id, ps_id))
        parts.append(f"{ps_name} in party")
    if evo_row["party_type_id"]:
        pt_slug = type_id_to_slug.get(evo_row["party_type_id"])
        if pt_slug:
            parts.append(f"{humanize_slug(pt_slug)} Pokémon in party")
    if evo_row["trade_species_id"]:
        ts_id = evo_row["trade_species_id"]
        ts_name = species_names.get(ts_id) or humanize_slug(species_slugs.get(ts_id, ts_id))
        parts.append(f"trade for {ts_name}")
    if evo_row["needs_overworld_rain"] == "1":
        parts.append("raining")
    if evo_row["turn_upside_down"] == "1":
        parts.append("turn console upside down")

    return ", ".join(parts) if parts else None


def _build_pokemon_display_and_aliases(
    slug: str,
    species_slug: str,
    species_name: str,
    form_row: dict[str, str] | None,
    form_names_en: dict[str, dict[str, str]],
) -> tuple[str, str | None, list[str]]:
    form_identifier = form_row["form_identifier"] if form_row is not None else ""
    form_id = form_row["id"] if form_row is not None else ""
    fn_row = form_names_en.get(form_id) if form_id else None

    raw_form_name = fn_row["form_name"] if fn_row is not None else ""
    raw_pokemon_name = fn_row["pokemon_name"] if fn_row is not None else ""

    form_name: str | None
    if raw_form_name:
        form_name = raw_form_name
    elif form_identifier:
        form_name = humanize_slug(form_identifier)
    else:
        form_name = None

    if raw_pokemon_name:
        display_name = raw_pokemon_name
    elif form_name:
        display_name = f"{species_name} ({form_name})"
    else:
        display_name = species_name

    candidates: list[str] = [slug, humanize_slug(slug)]
    if form_identifier:
        candidates.append(f"{species_name}-{form_identifier}")
        candidates.append(f"{humanize_slug(form_identifier)} {species_name}")
    if form_name:
        candidates.append(f"{species_name} ({form_name})")
        candidates.append(f"{form_name} {species_name}")
    if species_slug != slug:
        candidates.append(species_slug)

    aliases: list[str] = []
    seen: set[str] = {display_name}
    for cand in candidates:
        cleaned = cand.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            aliases.append(cleaned)

    return display_name, form_name, aliases


def _extract_pokemon(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
    extra_forms: set[str],
    stat_id_to_key: dict[str, str],
    type_id_to_slug: dict[str, str],
    ability_id_to_slug: dict[str, str],
    move_id_to_slug: dict[str, str],
    move_id_to_name: dict[str, str],
    all_item_id_to_slug: dict[str, str],
    all_item_id_to_name: dict[str, str],
    location_names: dict[str, str],
    location_slugs: dict[str, str],
) -> tuple[dict[str, PokemonEntry], dict[str, str]]:
    species_rows = loader.read_csv("pokemon_species.csv")
    species_by_id = {r["id"]: r for r in species_rows}
    species_names = _load_english_names(loader, "pokemon_species_names.csv", "pokemon_species_id")
    species_slugs = {r["id"]: r["identifier"] for r in species_rows}

    growth_rates = {r["id"]: r["identifier"] for r in loader.read_csv("growth_rates.csv")}
    growth_rate_prose = _load_english_names(loader, "growth_rate_prose.csv", "growth_rate_id")

    forms_by_pokemon_id: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in loader.read_csv("pokemon_forms.csv"):
        forms_by_pokemon_id[row["pokemon_id"]].append(row)

    primary_form_by_pid: dict[str, dict[str, str]] = {}
    for pid, form_list in forms_by_pokemon_id.items():
        primary = next((f for f in form_list if f["is_default"] == "1"), form_list[0])
        primary_form_by_pid[pid] = primary

    form_names_en: dict[str, dict[str, str]] = {}
    for row in loader.read_csv("pokemon_form_names.csv"):
        if row["local_language_id"] == _ENGLISH_LANG_ID:
            form_names_en[row["pokemon_form_id"]] = row

    included_pokemon: list[dict[str, str]] = []
    for row in loader.read_csv("pokemon.csv"):
        pid = row["id"]
        slug = row["identifier"]
        sp_row = species_by_id.get(row["species_id"])
        if sp_row is None:
            continue

        if slug in extra_forms:
            included_pokemon.append(row)
            continue

        if int(sp_row["generation_id"]) > ctx.generation:
            continue

        if row["is_default"] == "1":
            included_pokemon.append(row)
            continue

        form_row = primary_form_by_pid.get(pid)
        if form_row is None:
            continue
        intro_vg_id = form_row["introduced_in_version_group_id"]
        vg_gen = ctx.vg_gen_by_id.get(intro_vg_id)
        vg_ord = ctx.vg_order_by_id.get(intro_vg_id)
        if (
            vg_gen is not None
            and vg_ord is not None
            and vg_gen <= ctx.generation
            and vg_ord <= ctx.vg_order
        ):
            included_pokemon.append(row)

    included_pids = {r["id"] for r in included_pokemon}
    included_species_ids = {r["species_id"] for r in included_pokemon}
    species_to_form_slugs: dict[str, list[str]] = defaultdict(list)
    for r in included_pokemon:
        species_to_form_slugs[r["species_id"]].append(r["identifier"])

    # Regional dex numbers
    regional_dex_by_species: dict[str, int] = {}
    if ctx.pokedex_id is not None:
        for row in loader.read_csv("pokemon_dex_numbers.csv"):
            if row["pokedex_id"] == ctx.pokedex_id:
                regional_dex_by_species[row["species_id"]] = int(row["pokedex_number"])

    # Stats and EV yields
    stats_by_pid: dict[str, dict[str, int]] = defaultdict(dict)
    ev_yield_by_pid: dict[str, dict[str, int]] = defaultdict(dict)
    for row in loader.read_csv("pokemon_stats.csv"):
        pid = row["pokemon_id"]
        if pid not in included_pids:
            continue
        stat_key = stat_id_to_key.get(row["stat_id"])
        if stat_key is None:
            continue
        stats_by_pid[pid][stat_key] = int(row["base_stat"])
        effort = int(row["effort"]) if row["effort"] else 0
        if effort > 0:
            ev_yield_by_pid[pid][stat_key] = effort

    # Types + past rewind
    current_types_by_pid: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for row in loader.read_csv("pokemon_types.csv"):
        pid = row["pokemon_id"]
        if pid in included_pids:
            current_types_by_pid[pid].append((int(row["slot"]), row["type_id"]))

    past_types_by_pid_gen: dict[str, dict[int, list[tuple[int, str]]]] = defaultdict(
        lambda: defaultdict(list)
    )
    for row in loader.read_csv("pokemon_types_past.csv"):
        pid = row["pokemon_id"]
        gen_id = int(row["generation_id"])
        if pid in included_pids and gen_id >= ctx.generation:
            past_types_by_pid_gen[pid][gen_id].append((int(row["slot"]), row["type_id"]))

    # Abilities + past rewind
    current_abilities_by_pid: dict[str, dict[int, tuple[str, str]]] = defaultdict(dict)
    for row in loader.read_csv("pokemon_abilities.csv"):
        pid = row["pokemon_id"]
        if pid in included_pids:
            current_abilities_by_pid[pid][int(row["slot"])] = (
                row["ability_id"],
                row["is_hidden"],
            )

    past_abilities_best: dict[tuple[str, int], tuple[int, str, str]] = {}
    for row in loader.read_csv("pokemon_abilities_past.csv"):
        pid = row["pokemon_id"]
        gen_id = int(row["generation_id"])
        if pid not in included_pids or gen_id < ctx.generation:
            continue
        slot = int(row["slot"])
        key = (pid, slot)
        existing = past_abilities_best.get(key)
        if existing is None or gen_id < existing[0]:
            past_abilities_best[key] = (gen_id, row["ability_id"], row["is_hidden"])

    # Learnsets filtered strictly to target version_group_id
    move_methods = {r["id"]: r["identifier"] for r in loader.read_csv("pokemon_move_methods.csv")}
    level_up_raw: dict[str, list[tuple[int, int, str]]] = defaultdict(list)
    machine_raw: dict[str, set[str]] = defaultdict(set)
    tutor_raw: dict[str, set[str]] = defaultdict(set)
    egg_raw: dict[str, set[str]] = defaultdict(set)

    for row in loader.read_csv("pokemon_moves.csv"):
        if row["version_group_id"] != ctx.version_group_id:
            continue
        pid = row["pokemon_id"]
        if pid not in included_pids:
            continue
        move_slug = move_id_to_slug.get(row["move_id"])
        if move_slug is None:
            continue
        method = move_methods.get(row["pokemon_move_method_id"], "")
        if method == "level-up":
            level = int(row["level"]) if row["level"] else 0
            order = int(row["order"]) if row["order"] else 0
            level_up_raw[pid].append((level, order, move_slug))
        elif method == "machine":
            machine_raw[pid].add(move_slug)
        elif method == "tutor":
            tutor_raw[pid].add(move_slug)
        elif method == "egg":
            egg_raw[pid].add(move_slug)

    # Evolutions per species
    evo_triggers = {r["id"]: r["identifier"] for r in loader.read_csv("evolution_triggers.csv")}
    genders = {r["id"]: r["identifier"] for r in loader.read_csv("genders.csv")}
    evo_rows_by_target: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in loader.read_csv("pokemon_evolution.csv"):
        evo_rows_by_target[row["evolved_species_id"]].append(row)

    children_by_species: dict[str, list[str]] = defaultdict(list)
    for sp_row in species_rows:
        parent_id = sp_row["evolves_from_species_id"]
        child_id = sp_row["id"]
        if parent_id and child_id in included_species_ids:
            children_by_species[parent_id].append(child_id)

    default_pokemon_slug_by_species: dict[str, str] = {}
    for row in included_pokemon:
        sp_id = row["species_id"]
        if row["is_default"] == "1" or sp_id not in default_pokemon_slug_by_species:
            default_pokemon_slug_by_species[sp_id] = row["identifier"]

    evolutions_by_species: dict[str, list[EvolutionStep]] = {}
    for parent_id, child_ids in children_by_species.items():
        steps: list[EvolutionStep] = []
        seen_steps: set[tuple[str, str, int | None, str | None, str | None]] = set()
        for child_id in child_ids:
            to_slug = default_pokemon_slug_by_species.get(child_id, species_slugs[child_id])
            for evo_row in evo_rows_by_target.get(child_id, []):
                trigger = evo_triggers.get(evo_row["evolution_trigger_id"], "other")
                min_level = _parse_optional_int(evo_row["minimum_level"])
                item_slug = (
                    all_item_id_to_slug.get(evo_row["trigger_item_id"])
                    if evo_row["trigger_item_id"]
                    else None
                )
                cond_text = _build_evolution_condition_text(
                    evo_row=evo_row,
                    all_item_id_to_name=all_item_id_to_name,
                    move_id_to_name=move_id_to_name,
                    type_id_to_slug=type_id_to_slug,
                    location_names=location_names,
                    location_slugs=location_slugs,
                    species_names=species_names,
                    species_slugs=species_slugs,
                    genders=genders,
                )
                dedup_key = (to_slug, trigger, min_level, item_slug, cond_text)
                if dedup_key not in seen_steps:
                    seen_steps.add(dedup_key)
                    steps.append(
                        EvolutionStep(
                            to_species=to_slug,
                            trigger=trigger,
                            min_level=min_level,
                            item=item_slug,
                            condition_text=cond_text,
                        )
                    )
        evolutions_by_species[parent_id] = steps

    pokemon_out: dict[str, PokemonEntry] = {}
    pokemon_id_to_slug: dict[str, str] = {}

    for row in included_pokemon:
        pid = row["id"]
        slug = row["identifier"]
        sp_id = row["species_id"]
        sp_row = species_by_id[sp_id]
        sp_slug = sp_row["identifier"]
        sp_name = species_names.get(sp_id, humanize_slug(sp_slug))
        form_row = primary_form_by_pid.get(pid)

        display_name, form_name, aliases = _build_pokemon_display_and_aliases(
            slug=slug,
            species_slug=sp_slug,
            species_name=sp_name,
            form_row=form_row,
            form_names_en=form_names_en,
        )

        # Resolve types (rewinding via pokemon_types_past)
        past_gens = past_types_by_pid_gen.get(pid)
        if past_gens:
            min_past_gen = min(past_gens)
            raw_types = sorted(past_gens[min_past_gen], key=lambda item: item[0])
        else:
            raw_types = sorted(current_types_by_pid.get(pid, []), key=lambda item: item[0])

        resolved_types = [type_id_to_slug[tid] for _, tid in raw_types if tid in type_id_to_slug]
        if not resolved_types and raw_types:
            # Guard against extra forms with future-gen types (e.g. Fairy in Gen <= 5).
            resolved_types = [type_id_to_slug.get(tid, "normal") for _, tid in raw_types]

        # Resolve abilities (rewinding via pokemon_abilities_past per slot)
        slot_abilities = dict(current_abilities_by_pid.get(pid, {}))
        for (p_key, slot), (_, ab_id, is_hidden) in past_abilities_best.items():
            if p_key == pid:
                slot_abilities[slot] = (ab_id, is_hidden)

        resolved_abilities: list[str] = []
        for slot in sorted(slot_abilities):
            ab_id, is_hidden = slot_abilities[slot]
            if ctx.generation <= 4 and is_hidden == "1":
                continue
            ab_slug = ability_id_to_slug.get(ab_id)
            if ab_slug is not None and ab_slug not in resolved_abilities:
                resolved_abilities.append(ab_slug)

        # Learnset
        sorted_level_up = sorted(
            level_up_raw.get(pid, []), key=lambda item: (item[0], item[1], item[2])
        )
        level_up_moves: list[LevelUpMove] = []
        seen_lu: set[tuple[int, str]] = set()
        for level, _, m_slug in sorted_level_up:
            if (level, m_slug) not in seen_lu:
                seen_lu.add((level, m_slug))
                level_up_moves.append(LevelUpMove(level=level, move=m_slug))

        learnset = Learnset(
            level_up=level_up_moves,
            machine=sorted(machine_raw.get(pid, set())),
            tutor=sorted(tutor_raw.get(pid, set())),
            egg=sorted(egg_raw.get(pid, set())),
        )

        stat_dict = stats_by_pid[pid]
        base_stats = BaseStats(
            hp=stat_dict["hp"],
            attack=stat_dict["attack"],
            defense=stat_dict["defense"],
            sp_atk=stat_dict["sp_atk"],
            sp_def=stat_dict["sp_def"],
            speed=stat_dict["speed"],
        )

        gr_id = sp_row["growth_rate_id"]
        growth_rate = growth_rate_prose.get(gr_id) or growth_rates.get(gr_id, "medium")

        other_forms = [s for s in species_to_form_slugs[sp_id] if s != slug]

        pokemon_id_to_slug[pid] = slug
        pokemon_out[slug] = PokemonEntry(
            id=int(pid),
            species_id=int(sp_id),
            species_slug=sp_slug,
            regional_dex=regional_dex_by_species.get(sp_id),
            name=sp_name,
            display_name=display_name,
            form_name=form_name,
            aliases=aliases,
            is_default_form=row["is_default"] == "1",
            is_mega=form_row["is_mega"] == "1" if form_row is not None else False,
            is_battle_only=form_row["is_battle_only"] == "1" if form_row is not None else False,
            other_forms=other_forms,
            types=resolved_types,
            abilities=resolved_abilities,
            base_stats=base_stats,
            ev_yield=ev_yield_by_pid.get(pid, {}),
            capture_rate=int(sp_row["capture_rate"]),
            growth_rate=growth_rate,
            evolutions=evolutions_by_species.get(sp_id, []),
            learnset=learnset,
        )

    return pokemon_out, pokemon_id_to_slug


_DEFAULT_OFF_CONDITIONS: frozenset[str] = frozenset(
    {
        "swarm-no",
        "radar-off",
        "slot2-none",
        "radio-off",
        "story-progress-none",
        "other-none",
        "item-none",
    }
)

_AREA_PAREN_RE = re.compile(r"\(([^()]+)\)\s*$")
_FLOOR_TOKEN_RE = re.compile(r"^b?\d+f$", re.IGNORECASE)


def _capitalize_first(text: str) -> str:
    if not text:
        return text
    return text[0].upper() + text[1:]


def _format_area_name(area_ident: str, area_prose: str | None, location_name: str) -> str:
    """Derive a concise display name for a sub-area within a multi-area location."""
    if area_prose:
        cleaned_prose = area_prose.replace("Road ", "Route ").strip()
        paren_match = _AREA_PAREN_RE.search(cleaned_prose)
        if paren_match:
            inner = paren_match.group(1).strip()
            if inner:
                return _capitalize_first(inner)

        if cleaned_prose.lower() == location_name.lower():
            return "Main"

        prefix = f"{location_name} "
        if cleaned_prose.lower().startswith(prefix.lower()):
            suffix = cleaned_prose[len(prefix) :].strip()
            if suffix.lower() == "area":
                return "Main Area"
            if suffix:
                return _capitalize_first(suffix)

        return cleaned_prose

    if not area_ident:
        return "Main"

    parts = []
    for token in area_ident.split("-"):
        if not token:
            continue
        if _FLOOR_TOKEN_RE.match(token):
            parts.append(token.upper())
        else:
            parts.append(token.capitalize())
    return " ".join(parts) if parts else "Main"


def _sort_encounter_methods(
    method_map: dict[str, list[EncounterEntry]],
) -> dict[str, list[EncounterEntry]]:
    sorted_methods: dict[str, list[EncounterEntry]] = {}
    for method, entries in method_map.items():
        sorted_methods[method] = sorted(
            entries,
            key=lambda e: (-e.rate, e.pokemon_id, e.min_level),
        )
    return sorted_methods


def _extract_locations(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
    pokemon_id_to_slug: dict[str, str],
    location_names: dict[str, str],
    location_slugs: dict[str, str],
) -> dict[str, LocationEntry]:
    area_rows = {r["id"]: r for r in loader.read_csv("location_areas.csv")}
    area_prose = _load_english_names(loader, "location_area_prose.csv", "location_area_id")
    slots = {r["id"]: r for r in loader.read_csv("encounter_slots.csv")}
    methods = {r["id"]: r["identifier"] for r in loader.read_csv("encounter_methods.csv")}
    cond_values = {
        r["id"]: r["identifier"] for r in loader.read_csv("encounter_condition_values.csv")
    }

    conds_by_encounter: dict[str, list[str]] = defaultdict(list)
    for row in loader.read_csv("encounter_condition_value_map.csv"):
        cond_slug = cond_values.get(row["encounter_condition_value_id"])
        if cond_slug is not None and cond_slug not in _DEFAULT_OFF_CONDITIONS:
            conds_by_encounter[row["encounter_id"]].append(cond_slug)

    # Aggregate per (area_id, method, poke_slug, conditions) -> [min_lvl, max_lvl, rate]
    AggKey = tuple[str, str, str, tuple[str, ...]]
    agg: dict[AggKey, list[int]] = {}
    loc_slug_to_id: dict[str, str] = {}
    area_ids_by_loc_slug: dict[str, set[str]] = defaultdict(set)

    for row in loader.read_csv("encounters.csv"):
        if row["version_id"] != ctx.version_id:
            continue
        poke_slug = pokemon_id_to_slug.get(row["pokemon_id"])
        if poke_slug is None:
            continue
        area_id = row["location_area_id"]
        area_row = area_rows.get(area_id)
        if area_row is None:
            continue
        loc_id = area_row["location_id"]
        loc_slug = location_slugs.get(loc_id)
        if loc_slug is None:
            continue
        slot_row = slots.get(row["encounter_slot_id"])
        if slot_row is None:
            continue

        raw_method = methods.get(slot_row["encounter_method_id"], "other")
        method = "grass" if raw_method == "walk" else raw_method
        rarity = int(slot_row["rarity"]) if slot_row["rarity"] else 0
        min_lvl = int(row["min_level"])
        max_lvl = int(row["max_level"])
        conditions = tuple(sorted(set(conds_by_encounter.get(row["id"], []))))

        loc_slug_to_id[loc_slug] = loc_id
        area_ids_by_loc_slug[loc_slug].add(area_id)
        key: AggKey = (area_id, method, poke_slug, conditions)
        existing = agg.get(key)
        if existing is None:
            agg[key] = [min_lvl, max_lvl, min(100, rarity)]
        else:
            existing[0] = min(existing[0], min_lvl)
            existing[1] = max(existing[1], max_lvl)
            existing[2] = min(100, existing[2] + rarity)

    encounters_by_area_method: dict[str, dict[str, list[EncounterEntry]]] = defaultdict(
        lambda: defaultdict(list)
    )
    for (area_id, method, poke_slug, conditions), (min_lvl, max_lvl, rate) in agg.items():
        encounters_by_area_method[area_id][method].append(
            EncounterEntry(
                pokemon_id=poke_slug,
                min_level=min_lvl,
                max_level=max_lvl,
                rate=rate,
                conditions=list(conditions),
            )
        )

    def _area_sort_key(aid: str) -> tuple[int, int, int]:
        ar = area_rows[aid]
        is_sub = 0 if not ar["identifier"] else 1
        gi = int(ar["game_index"]) if ar["game_index"] else 0
        return (is_sub, gi if gi > 0 else 999999, int(aid))

    locations_out: dict[str, LocationEntry] = {}
    for loc_slug, area_ids in area_ids_by_loc_slug.items():
        loc_id = loc_slug_to_id[loc_slug]
        loc_name = location_names.get(loc_id, humanize_slug(loc_slug))
        ordered_area_ids = sorted(area_ids, key=_area_sort_key)

        if len(ordered_area_ids) == 1:
            sole_area_id = ordered_area_ids[0]
            locations_out[loc_slug] = LocationEntry(
                name=loc_name,
                is_encounter_area=True,
                encounters=_sort_encounter_methods(encounters_by_area_method[sole_area_id]),
            )
        else:
            area_entries: list[LocationAreaEntry] = []
            used_ids: set[str] = set()
            for aid in ordered_area_ids:
                ar = area_rows[aid]
                ident = ar["identifier"]
                area_slug = ident if ident else "main"
                if area_slug in used_ids:
                    area_slug = f"{area_slug}-{aid}"
                used_ids.add(area_slug)
                area_entries.append(
                    LocationAreaEntry(
                        id=area_slug,
                        name=_format_area_name(ident, area_prose.get(aid), loc_name),
                        encounters=_sort_encounter_methods(encounters_by_area_method[aid]),
                    )
                )
            locations_out[loc_slug] = LocationEntry(
                name=loc_name,
                is_encounter_area=True,
                encounters={},
                areas=area_entries,
            )

    return locations_out


def extract_game_data(csv_dir: Path, binding: PokeApiBindingToml) -> ExtractedPokeApiData:
    """Extract game-specific Pokémon, moves, abilities, types, items, natures, locations."""
    loader = PokeApiCsvLoader(csv_dir)
    ctx = _resolve_context(loader, binding)

    damage_classes = {r["id"]: r["identifier"] for r in loader.read_csv("move_damage_classes.csv")}
    stat_id_to_key = {
        r["id"]: _STAT_KEY_MAP[r["identifier"]]
        for r in loader.read_csv("stats.csv")
        if r["identifier"] in _STAT_KEY_MAP
    }

    types_out, type_id_to_slug, type_gen1_3_dc = _extract_types(
        loader=loader,
        target_gen=ctx.generation,
        damage_classes=damage_classes,
    )
    abilities_out, ability_id_to_slug = _extract_abilities(loader=loader, target_gen=ctx.generation)
    moves_out, move_id_to_slug, move_id_to_name = _extract_moves(
        loader=loader,
        ctx=ctx,
        damage_classes=damage_classes,
        type_id_to_slug=type_id_to_slug,
        type_gen1_3_damage_class=type_gen1_3_dc,
    )
    natures_out = _extract_natures(loader=loader, stat_id_to_key=stat_id_to_key)
    items_out, all_item_id_to_slug, all_item_id_to_name = _extract_items(
        loader=loader,
        target_gen=ctx.generation,
    )

    location_slugs = {r["id"]: r["identifier"] for r in loader.read_csv("locations.csv")}
    location_names = _load_english_names(loader, "location_names.csv", "location_id")

    pokemon_out, pokemon_id_to_slug = _extract_pokemon(
        loader=loader,
        ctx=ctx,
        extra_forms=set(binding.include_extra_forms),
        stat_id_to_key=stat_id_to_key,
        type_id_to_slug=type_id_to_slug,
        ability_id_to_slug=ability_id_to_slug,
        move_id_to_slug=move_id_to_slug,
        move_id_to_name=move_id_to_name,
        all_item_id_to_slug=all_item_id_to_slug,
        all_item_id_to_name=all_item_id_to_name,
        location_names=location_names,
        location_slugs=location_slugs,
    )
    locations_out = _extract_locations(
        loader=loader,
        ctx=ctx,
        pokemon_id_to_slug=pokemon_id_to_slug,
        location_names=location_names,
        location_slugs=location_slugs,
    )

    return ExtractedPokeApiData(
        pokemon=pokemon_out,
        moves=moves_out,
        abilities=abilities_out,
        types=types_out,
        items=items_out,
        natures=natures_out,
        locations=locations_out,
    )
