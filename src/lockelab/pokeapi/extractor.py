"""Selective, game-specific extractor from PokeAPI v2 CSV exports."""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from lockelab.models.bundle import (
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
from lockelab.models.toml_schema import PokeApiBindingToml
from lockelab.pokeapi.loader import (
    PokeApiCsvLoader,
    clean_prose,
    group_by,
    humanize_slug,
    id_to_slug,
)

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
        "loot",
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


@dataclass(slots=True)
class _GameContext:
    """Game binding plus the id -> slug/name lookups shared between extraction steps.

    The lookup fields start empty and are filled in by `extract_game_data` as each
    section is extracted, so later sections can resolve ids from earlier ones.
    """

    version_id: str
    version_group_id: str
    version_group: str
    generation: int
    vg_order: int
    pokedex_id: str | None
    vg_order_by_id: dict[str, int]
    vg_gen_by_id: dict[str, int]
    stat_id_to_key: dict[str, str] = field(default_factory=dict)
    type_id_to_slug: dict[str, str] = field(default_factory=dict)
    ability_id_to_slug: dict[str, str] = field(default_factory=dict)
    move_id_to_slug: dict[str, str] = field(default_factory=dict)
    move_id_to_name: dict[str, str] = field(default_factory=dict)
    item_id_to_slug: dict[str, str] = field(default_factory=dict)
    item_id_to_name: dict[str, str] = field(default_factory=dict)
    location_names: dict[str, str] = field(default_factory=dict)
    location_slugs: dict[str, str] = field(default_factory=dict)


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
    vg_row = next((r for r in vg_rows if r["identifier"] == binding.version_group), None)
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
        version_group=binding.version_group,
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


_MOVE_CHANGELOG_COLUMNS = (
    "type_id",
    "power",
    "pp",
    "accuracy",
    "priority",
    "target_id",
    "effect_id",
    "effect_chance",
)

_RELATIVE_PHYSICAL_STATS_TEXT = {
    "1": "Attack > Defense",
    "-1": "Attack < Defense",
    "0": "Attack == Defense",
}


def _earliest_past_rows[K](
    rows: list[dict[str, str]],
    key: Callable[[dict[str, str]], K],
    target_gen: int,
) -> dict[K, list[dict[str, str]]]:
    """For each key, the `*_past` rows of the earliest generation at or after `target_gen`.

    PokeAPI's `*_past` tables record the values that held *until* a generation, so the
    value in `target_gen` is the one from the earliest recorded generation >= target.
    """
    best: dict[K, tuple[int, list[dict[str, str]]]] = {}
    for row in rows:
        gen_id = int(row["generation_id"])
        if gen_id < target_gen:
            continue
        current = best.setdefault(key(row), (gen_id, []))
        if gen_id < current[0]:
            current = best[key(row)] = (gen_id, [])
        if gen_id == current[0]:
            current[1].append(row)
    return {k: group for k, (_, group) in best.items()}


def _extract_types(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
    damage_classes: dict[str, str],
) -> tuple[dict[str, TypeEntry], dict[str, MoveCategory]]:
    type_names = _load_english_names(loader, "type_names.csv", "type_id")

    valid_type_rows = [
        row
        for row in loader.read_csv("types.csv")
        if row["identifier"] not in {"unknown", "shadow"}
        and int(row["generation_id"]) <= ctx.generation
    ]
    ctx.type_id_to_slug = id_to_slug(valid_type_rows)
    type_ids = ctx.type_id_to_slug
    type_gen1_3_damage_class = {
        row["id"]: _to_move_category(damage_classes[row["damage_class_id"]])
        for row in valid_type_rows
        if row["damage_class_id"] in damage_classes
    }

    def _pair(row: dict[str, str]) -> tuple[str, str]:
        return row["damage_type_id"], row["target_type_id"]

    def _known(rows: list[dict[str, str]]) -> list[dict[str, str]]:
        return [r for r in rows if _pair(r)[0] in type_ids and _pair(r)[1] in type_ids]

    efficacy = {
        _pair(r): int(r["damage_factor"]) for r in _known(loader.read_csv("type_efficacy.csv"))
    }
    past = _earliest_past_rows(
        _known(loader.read_csv("type_efficacy_past.csv")), _pair, ctx.generation
    )
    for pair, past_rows in past.items():
        efficacy[pair] = int(past_rows[0]["damage_factor"])

    types_out: dict[str, TypeEntry] = {}
    for row in valid_type_rows:
        tid = row["id"]
        slug = row["identifier"]
        factors = [(efficacy.get((tid, t["id"]), 100), t["identifier"]) for t in valid_type_rows]
        types_out[slug] = TypeEntry(
            name=type_names.get(tid, humanize_slug(slug)),
            damage_relations=TypeDamageRelations(
                double_damage_to=[s for f, s in factors if f == 200],
                half_damage_to=[s for f, s in factors if f == 50],
                no_damage_to=[s for f, s in factors if f == 0],
            ),
        )

    return types_out, type_gen1_3_damage_class


def _extract_abilities(loader: PokeApiCsvLoader, ctx: _GameContext) -> dict[str, AbilityEntry]:
    ability_names = _load_english_names(loader, "ability_names.csv", "ability_id")
    ability_prose = _load_english_names(
        loader, "ability_prose.csv", "ability_id", name_col="short_effect"
    )

    abilities_out: dict[str, AbilityEntry] = {}
    for row in loader.read_csv("abilities.csv"):
        if row["is_main_series"] != "1" or int(row["generation_id"]) > ctx.generation:
            continue
        aid = row["id"]
        slug = row["identifier"]
        ctx.ability_id_to_slug[aid] = slug
        abilities_out[slug] = AbilityEntry(
            name=ability_names.get(aid, humanize_slug(slug)),
            short_effect=clean_prose(ability_prose.get(aid, "")),
        )

    return abilities_out


def _extract_moves(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
    damage_classes: dict[str, str],
    type_gen1_3_damage_class: dict[str, MoveCategory],
) -> dict[str, MoveEntry]:
    move_names = _load_english_names(loader, "move_names.csv", "move_id")
    effect_prose = _load_english_names(
        loader, "move_effect_prose.csv", "move_effect_id", name_col="short_effect"
    )

    def _later_changes(filename: str) -> list[tuple[int, dict[str, str]]]:
        """Changelog rows for version groups after the target one, with their order."""
        changes = []
        for row in loader.read_csv(filename):
            vg_order = ctx.vg_order_by_id.get(row["changed_in_version_group_id"])
            if vg_order is not None and vg_order > ctx.vg_order:
                changes.append((vg_order, row))
        return changes

    changelog_by_move = group_by(_later_changes("move_changelog.csv"), lambda c: c[1]["move_id"])

    effect_changelog_prose = _load_english_names(
        loader,
        "move_effect_changelog_prose.csv",
        "move_effect_changelog_id",
        name_col="effect",
    )
    effect_changelog_by_effect: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for vg_order, row in _later_changes("move_effect_changelog.csv"):
        prose = effect_changelog_prose.get(row["id"], "")
        if prose:
            effect_changelog_by_effect[row["effect_id"]].append((vg_order, prose))

    for rows in effect_changelog_by_effect.values():
        rows.sort(key=lambda item: item[0], reverse=True)

    moves_out: dict[str, MoveEntry] = {}

    for row in loader.read_csv("moves.csv"):
        if int(row["generation_id"]) > ctx.generation:
            continue

        mid = row["id"]
        slug = row["identifier"]
        rewound = dict(row)

        for _, change in sorted(
            changelog_by_move.get(mid, []), key=lambda item: item[0], reverse=True
        ):
            for col in _MOVE_CHANGELOG_COLUMNS:
                if change[col]:
                    rewound[col] = change[col]

        type_id = rewound["type_id"]
        if type_id == "10001":
            move_type_slug = "unknown"
        elif type_id in ctx.type_id_to_slug:
            move_type_slug = ctx.type_id_to_slug[type_id]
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

        hist_notes: list[str] = []
        for _, raw_hist in effect_changelog_by_effect.get(effect_id, []):
            cleaned_hist = clean_prose(raw_hist, effect_chance)
            if cleaned_hist and cleaned_hist not in hist_notes:
                hist_notes.append(cleaned_hist)
        short_effect = base_short_effect
        if hist_notes:
            joined_hist = " ".join(hist_notes)
            short_effect = (
                f"{base_short_effect} ({joined_hist})" if base_short_effect else joined_hist
            )

        name = move_names.get(mid, humanize_slug(slug))
        ctx.move_id_to_slug[mid] = slug
        ctx.move_id_to_name[mid] = name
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

    return moves_out


def _extract_natures(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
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
            inc_stat = ctx.stat_id_to_key.get(inc_id)
            dec_stat = ctx.stat_id_to_key.get(dec_id)

        natures_out[slug] = NatureEntry(
            name=nature_names.get(nid, humanize_slug(slug)),
            increased_stat=inc_stat,
            decreased_stat=dec_stat,
        )
    return natures_out


def _extract_items(loader: PokeApiCsvLoader, ctx: _GameContext) -> dict[str, ItemEntry]:
    categories = id_to_slug(loader.read_csv("item_categories.csv"))
    item_names = _load_english_names(loader, "item_names.csv", "item_id")
    item_prose = _load_english_names(loader, "item_prose.csv", "item_id", name_col="short_effect")

    game_index_rows = loader.read_csv("item_game_indices.csv")
    target_gen = 3 if ctx.generation == 2 else ctx.generation
    valid_item_ids = {
        row["item_id"] for row in game_index_rows if int(row["generation_id"]) == target_gen
    }
    gen7_item_ids = (
        {row["item_id"] for row in game_index_rows if int(row["generation_id"]) == 7}
        if ctx.version_group == "omega-ruby-alpha-sapphire"
        else set()
    )

    items_out: dict[str, ItemEntry] = {}
    for row in loader.read_csv("items.csv"):
        iid = row["id"]
        slug = row["identifier"]
        name = item_names.get(iid, humanize_slug(slug))
        ctx.item_id_to_slug[iid] = slug
        ctx.item_id_to_name[iid] = name

        category = categories.get(row["category_id"], "")

        if ctx.generation >= 9:
            valid = category in _USEFUL_ITEM_CATEGORIES and category not in {
                "mega-stones",
                "z-crystals",
            }
        elif ctx.generation == 2:
            valid = (
                iid in valid_item_ids
                and category in _USEFUL_ITEM_CATEGORIES
                and category
                not in {
                    "mega-stones",
                    "z-crystals",
                    "memories",
                    "plates",
                    "jewels",
                    "all-machines",
                }
            )
        elif ctx.version_group == "omega-ruby-alpha-sapphire":
            valid = (iid in valid_item_ids and category in _USEFUL_ITEM_CATEGORIES) or (
                category == "mega-stones" and iid in gen7_item_ids
            )
        else:
            valid = iid in valid_item_ids and category in _USEFUL_ITEM_CATEGORIES

        if valid:
            items_out[slug] = ItemEntry(
                name=name,
                category=category,
                short_effect=clean_prose(item_prose.get(iid, "")),
            )

    return items_out


def _label(names: dict[str, str], slugs: dict[str, str], key: str) -> str:
    """English name for an id, falling back to its humanized slug, then the raw id."""
    return names.get(key) or humanize_slug(slugs.get(key, key))


def _build_evolution_condition_text(
    evo_row: dict[str, str],
    ctx: _GameContext,
    species_names: dict[str, str],
    species_slugs: dict[str, str],
    genders: dict[str, str],
) -> str | None:
    parts: list[str] = []

    if evo_row["held_item_id"]:
        item_id = evo_row["held_item_id"]
        parts.append(f"holding {ctx.item_id_to_name.get(item_id, item_id)}")
    for column, label in (
        ("minimum_happiness", "happiness >="),
        ("minimum_affection", "affection >="),
        ("minimum_beauty", "beauty >="),
        ("time_of_day", "time:"),
    ):
        if evo_row[column]:
            parts.append(f"{label} {evo_row[column]}")
    if evo_row["known_move_id"]:
        move_id = evo_row["known_move_id"]
        parts.append(f"knows {ctx.move_id_to_name.get(move_id, f'move #{move_id}')}")
    known_type = ctx.type_id_to_slug.get(evo_row["known_move_type_id"])
    if known_type:
        parts.append(f"knows {humanize_slug(known_type)} move")
    if evo_row["location_id"]:
        parts.append(f"at {_label(ctx.location_names, ctx.location_slugs, evo_row['location_id'])}")
    if evo_row["gender_id"]:
        parts.append(f"gender: {genders.get(evo_row['gender_id'], evo_row['gender_id'])}")
    if evo_row["relative_physical_stats"] in _RELATIVE_PHYSICAL_STATS_TEXT:
        parts.append(_RELATIVE_PHYSICAL_STATS_TEXT[evo_row["relative_physical_stats"]])
    if evo_row["party_species_id"]:
        species = _label(species_names, species_slugs, evo_row["party_species_id"])
        parts.append(f"{species} in party")
    party_type = ctx.type_id_to_slug.get(evo_row["party_type_id"])
    if party_type:
        parts.append(f"{humanize_slug(party_type)} Pokémon in party")
    if evo_row["trade_species_id"]:
        parts.append(
            f"trade for {_label(species_names, species_slugs, evo_row['trade_species_id'])}"
        )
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


def _select_pokemon_rows(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
    extra_forms: set[str],
    species_by_id: dict[str, dict[str, str]],
    primary_form_by_pid: dict[str, dict[str, str]],
) -> list[dict[str, str]]:
    """Pokémon rows that exist in the target game (default forms, intro'd alt forms, extras)."""
    included: list[dict[str, str]] = []
    for row in loader.read_csv("pokemon.csv"):
        sp_row = species_by_id.get(row["species_id"])
        if sp_row is None:
            continue
        if row["identifier"] in extra_forms:
            included.append(row)
            continue
        if int(sp_row["generation_id"]) > ctx.generation:
            continue
        if row["is_default"] == "1":
            included.append(row)
            continue
        form_row = primary_form_by_pid.get(row["id"])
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
            included.append(row)
    return included


def _load_stats_and_evs(
    loader: PokeApiCsvLoader, ctx: _GameContext, pids: set[str]
) -> tuple[dict[str, dict[str, int]], dict[str, dict[str, int]]]:
    stats_by_pid: dict[str, dict[str, int]] = defaultdict(dict)
    ev_yield_by_pid: dict[str, dict[str, int]] = defaultdict(dict)
    for row in loader.read_csv("pokemon_stats.csv"):
        pid = row["pokemon_id"]
        stat_key = ctx.stat_id_to_key.get(row["stat_id"])
        if pid not in pids or stat_key is None:
            continue
        stats_by_pid[pid][stat_key] = int(row["base_stat"])
        effort = int(row["effort"]) if row["effort"] else 0
        if effort > 0:
            ev_yield_by_pid[pid][stat_key] = effort
    return stats_by_pid, ev_yield_by_pid


def _load_type_slugs(
    loader: PokeApiCsvLoader, ctx: _GameContext, pids: set[str]
) -> dict[str, list[str]]:
    """Type slugs per pokemon id, rewound to the target generation via `pokemon_types_past`."""

    def _ordered(rows: list[dict[str, str]]) -> list[dict[str, str]]:
        return sorted(rows, key=lambda r: int(r["slot"]))

    included = [r for r in loader.read_csv("pokemon_types.csv") if r["pokemon_id"] in pids]
    type_rows = {pid: _ordered(rows) for pid, rows in group_by(included, _pokemon_id).items()}
    past_rows = [r for r in loader.read_csv("pokemon_types_past.csv") if r["pokemon_id"] in pids]
    for pid, rows in _earliest_past_rows(past_rows, _pokemon_id, ctx.generation).items():
        type_rows[pid] = _ordered(rows)

    slugs: dict[str, list[str]] = {}
    for pid, rows in type_rows.items():
        resolved = [
            ctx.type_id_to_slug[r["type_id"]] for r in rows if r["type_id"] in ctx.type_id_to_slug
        ]
        if not resolved and rows:
            # Guard against extra forms with future-gen types (e.g. Fairy in Gen <= 5).
            resolved = [ctx.type_id_to_slug.get(r["type_id"], "normal") for r in rows]
        slugs[pid] = resolved
    return slugs


def _pokemon_id(row: dict[str, str]) -> str:
    return row["pokemon_id"]


def _load_ability_slugs(
    loader: PokeApiCsvLoader, ctx: _GameContext, pids: set[str]
) -> dict[str, list[str]]:
    """Ability slugs per pokemon id, rewound per slot via `pokemon_abilities_past`."""
    slots: dict[str, dict[str, dict[str, str]]] = defaultdict(dict)
    for row in loader.read_csv("pokemon_abilities.csv"):
        if row["pokemon_id"] in pids:
            slots[row["pokemon_id"]][row["slot"]] = row
    past_rows = [
        r for r in loader.read_csv("pokemon_abilities_past.csv") if r["pokemon_id"] in pids
    ]
    for (pid, slot), rows in _earliest_past_rows(
        past_rows, lambda r: (r["pokemon_id"], r["slot"]), ctx.generation
    ).items():
        slots[pid][slot] = rows[0]

    slugs: dict[str, list[str]] = {}
    for pid, by_slot in slots.items():
        resolved: list[str] = []
        for slot in sorted(by_slot, key=int):
            row = by_slot[slot]
            if ctx.generation <= 4 and row["is_hidden"] == "1":
                continue
            ab_slug = ctx.ability_id_to_slug.get(row["ability_id"])
            if ab_slug is not None and ab_slug not in resolved:
                resolved.append(ab_slug)
        slugs[pid] = resolved
    return slugs


def _load_learnsets(
    loader: PokeApiCsvLoader, ctx: _GameContext, pids: set[str]
) -> dict[str, Learnset]:
    """Learnsets filtered strictly to the target version group."""
    move_methods = id_to_slug(loader.read_csv("pokemon_move_methods.csv"))
    level_up: dict[str, list[tuple[int, int, str]]] = defaultdict(list)
    by_method: dict[tuple[str, str], set[str]] = defaultdict(set)

    for row in loader.iter_csv("pokemon_moves.csv"):
        pid = row["pokemon_id"]
        if row["version_group_id"] != ctx.version_group_id or pid not in pids:
            continue
        move_slug = ctx.move_id_to_slug.get(row["move_id"])
        if move_slug is None:
            continue
        method = move_methods.get(row["pokemon_move_method_id"], "")
        if method == "level-up":
            level = int(row["level"]) if row["level"] else 0
            order = int(row["order"]) if row["order"] else 0
            level_up[pid].append((level, order, move_slug))
        else:
            by_method[(pid, method)].add(move_slug)

    learnsets: dict[str, Learnset] = {}
    for pid in pids:
        level_up_moves: list[LevelUpMove] = []
        seen: set[tuple[int, str]] = set()
        for level, _, move_slug in sorted(level_up.get(pid, [])):
            if (level, move_slug) not in seen:
                seen.add((level, move_slug))
                level_up_moves.append(LevelUpMove(level=level, move=move_slug))
        learnsets[pid] = Learnset(
            level_up=level_up_moves,
            machine=sorted(by_method.get((pid, "machine"), ())),
            tutor=sorted(by_method.get((pid, "tutor"), ())),
            egg=sorted(by_method.get((pid, "egg"), ())),
        )
    return learnsets


def _build_evolutions(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
    species_rows: list[dict[str, str]],
    included_pokemon: list[dict[str, str]],
    species_names: dict[str, str],
) -> dict[str, list[EvolutionStep]]:
    """Evolution steps per parent species id, limited to children present in the game."""
    species_slugs = id_to_slug(species_rows)
    evo_triggers = id_to_slug(loader.read_csv("evolution_triggers.csv"))
    genders = id_to_slug(loader.read_csv("genders.csv"))
    evo_rows_by_target = group_by(
        loader.read_csv("pokemon_evolution.csv"), lambda r: r["evolved_species_id"]
    )

    included_species_ids = {r["species_id"] for r in included_pokemon}
    child_ids_by_parent = group_by(
        (
            r
            for r in species_rows
            if r["evolves_from_species_id"] and r["id"] in included_species_ids
        ),
        lambda r: r["evolves_from_species_id"],
    )

    default_slug_by_species: dict[str, str] = {}
    for row in included_pokemon:
        sp_id = row["species_id"]
        if row["is_default"] == "1" or sp_id not in default_slug_by_species:
            default_slug_by_species[sp_id] = row["identifier"]

    evolutions: dict[str, list[EvolutionStep]] = {}
    for parent_id, children in child_ids_by_parent.items():
        steps: list[EvolutionStep] = []
        for child in children:
            child_id = child["id"]
            to_slug = default_slug_by_species.get(child_id, species_slugs[child_id])
            for evo_row in evo_rows_by_target.get(child_id, []):
                step = EvolutionStep(
                    to_species=to_slug,
                    trigger=evo_triggers.get(evo_row["evolution_trigger_id"], "other"),
                    min_level=_parse_optional_int(evo_row["minimum_level"]),
                    item=ctx.item_id_to_slug.get(evo_row["trigger_item_id"])
                    if evo_row["trigger_item_id"]
                    else None,
                    condition_text=_build_evolution_condition_text(
                        evo_row, ctx, species_names, species_slugs, genders
                    ),
                )
                if step not in steps:
                    steps.append(step)
        evolutions[parent_id] = steps
    return evolutions


def _extract_pokemon(
    loader: PokeApiCsvLoader,
    ctx: _GameContext,
    extra_forms: set[str],
) -> tuple[dict[str, PokemonEntry], dict[str, str]]:
    species_rows = loader.read_csv("pokemon_species.csv")
    species_by_id = {r["id"]: r for r in species_rows}
    species_names = _load_english_names(loader, "pokemon_species_names.csv", "pokemon_species_id")

    growth_rates = id_to_slug(loader.read_csv("growth_rates.csv"))
    growth_rate_prose = _load_english_names(loader, "growth_rate_prose.csv", "growth_rate_id")

    forms_by_pokemon_id = group_by(loader.read_csv("pokemon_forms.csv"), _pokemon_id)
    primary_form_by_pid = {
        pid: next((f for f in forms if f["is_default"] == "1"), forms[0])
        for pid, forms in forms_by_pokemon_id.items()
    }
    form_names_en = {
        row["pokemon_form_id"]: row
        for row in loader.read_csv("pokemon_form_names.csv")
        if row["local_language_id"] == _ENGLISH_LANG_ID
    }

    included_pokemon = _select_pokemon_rows(
        loader, ctx, extra_forms, species_by_id, primary_form_by_pid
    )
    pids = {r["id"] for r in included_pokemon}
    form_slugs_by_species = {
        sp_id: [r["identifier"] for r in rows]
        for sp_id, rows in group_by(included_pokemon, lambda r: r["species_id"]).items()
    }

    regional_dex_by_species: dict[str, int] = {}
    if ctx.pokedex_id is not None:
        regional_dex_by_species = {
            row["species_id"]: int(row["pokedex_number"])
            for row in loader.read_csv("pokemon_dex_numbers.csv")
            if row["pokedex_id"] == ctx.pokedex_id
        }

    stats_by_pid, ev_yield_by_pid = _load_stats_and_evs(loader, ctx, pids)
    types_by_pid = _load_type_slugs(loader, ctx, pids)
    abilities_by_pid = _load_ability_slugs(loader, ctx, pids)
    learnset_by_pid = _load_learnsets(loader, ctx, pids)
    evolutions_by_species = _build_evolutions(
        loader, ctx, species_rows, included_pokemon, species_names
    )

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

        gr_id = sp_row["growth_rate_id"]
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
            is_mega=form_row is not None and form_row["is_mega"] == "1",
            is_battle_only=form_row is not None and form_row["is_battle_only"] == "1",
            other_forms=[s for s in form_slugs_by_species[sp_id] if s != slug],
            types=types_by_pid.get(pid, []),
            abilities=abilities_by_pid.get(pid, []),
            base_stats=BaseStats(**stats_by_pid[pid]),
            ev_yield=ev_yield_by_pid.get(pid, {}),
            capture_rate=int(sp_row["capture_rate"]),
            growth_rate=growth_rate_prose.get(gr_id) or growth_rates.get(gr_id, "medium"),
            evolutions=evolutions_by_species.get(sp_id, []),
            learnset=learnset_by_pid[pid],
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
) -> dict[str, LocationEntry]:
    area_rows = {r["id"]: r for r in loader.read_csv("location_areas.csv")}
    area_prose = _load_english_names(loader, "location_area_prose.csv", "location_area_id")
    slots = {r["id"]: r for r in loader.read_csv("encounter_slots.csv")}
    methods = id_to_slug(loader.read_csv("encounter_methods.csv"))
    cond_values = id_to_slug(loader.read_csv("encounter_condition_values.csv"))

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
        loc_slug = ctx.location_slugs.get(loc_id)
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
        loc_name = ctx.location_names.get(loc_id, humanize_slug(loc_slug))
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
    ctx.stat_id_to_key = {
        r["id"]: _STAT_KEY_MAP[r["identifier"]]
        for r in loader.read_csv("stats.csv")
        if r["identifier"] in _STAT_KEY_MAP
    }
    ctx.location_slugs = id_to_slug(loader.read_csv("locations.csv"))
    ctx.location_names = _load_english_names(loader, "location_names.csv", "location_id")

    # Order matters: each step fills the ctx lookups that later steps resolve ids from.
    types_out, type_gen1_3_dc = _extract_types(loader, ctx, damage_classes)
    abilities_out = _extract_abilities(loader, ctx)
    moves_out = _extract_moves(loader, ctx, damage_classes, type_gen1_3_dc)
    natures_out = _extract_natures(loader, ctx)
    items_out = _extract_items(loader, ctx)
    pokemon_out, pokemon_id_to_slug = _extract_pokemon(
        loader, ctx, extra_forms=set(binding.include_extra_forms)
    )
    locations_out = _extract_locations(loader, ctx, pokemon_id_to_slug)

    return ExtractedPokeApiData(
        pokemon=pokemon_out,
        moves=moves_out,
        abilities=abilities_out,
        types=types_out,
        items=items_out,
        natures=natures_out,
        locations=locations_out,
    )
