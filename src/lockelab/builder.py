"""Bundle compiler, v2 serializer, and cross-reference integrity validator."""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from lockelab.models import bundle as b
from lockelab.models import toml_schema as ts
from lockelab.pokeapi.extractor import extract_game_data
from lockelab.pokeapi.loader import humanize_slug
from lockelab.toml_loader.merger import load_game_toml

_CAT_CODE = {"physical": 0, "special": 1, "status": 2}

class BundleValidationError(Exception):
    def __init__(self, errors: list[str]) -> None:
        self.errors = errors
        super().__init__(f"Bundle integrity validation failed with {len(errors)} error(s):\n"
                         + "\n".join(f"  - {e}" for e in errors))

def _patch_list[T](
    orig: list[T], repl: list[T] | None, add: list[T], rem: list[str],
    *, key: Callable[[T], Any], move_of: Callable[[T], str],
) -> list[T]:
    items = (list(repl) if repl is not None
             else [x for x in orig if move_of(x) not in set(rem)] + list(add))
    return sorted({key(x): x for x in reversed(items)}.values(), key=key)

def _apply_patch[M: BaseModel](base: M, kind: str, slug: str, over: dict[str, Any]) -> M:
    try:
        return type(base).model_validate(
            {**base.model_dump(exclude={"base_stats": {"bst"}}), **over}
        )
    except Exception as exc:
        raise ValueError(f"Invalid {kind} patch for '{slug}': {exc}") from exc

def _apply_pokemon(slug: str, base: b.PokemonEntry, patch: ts.PokemonPatchToml) -> b.PokemonEntry:
    over = patch.model_dump(exclude_none=True, exclude={"base_stats", "learnset"})
    if patch.base_stats is not None:
        over["base_stats"] = {**base.base_stats.model_dump(exclude={"bst"}),
                              **patch.base_stats.model_dump(exclude_none=True)}
    if (lp := patch.learnset) is not None:
        lu = lp.level_up if lp.level_up is not None else _patch_list(
            base.learnset.level_up, None, lp.level_up_add, lp.level_up_remove,
            key=lambda e: (e.level, e.move), move_of=lambda e: e.move)
        over["learnset"] = b.Learnset(level_up=lu, **{m: _patch_list(
            getattr(base.learnset, m), getattr(lp, m), getattr(lp, f"{m}_add"),
            getattr(lp, f"{m}_remove"), key=str, move_of=str) for m in ("machine", "tutor", "egg")})
    return _apply_patch(base, "Pokémon", slug, over)

def validate_bundle_integrity(bundle: b.GameBundle) -> None:
    """Verify all cross-references inside a compiled GameBundle."""
    errors: list[str] = []
    valid: dict[str, dict[str, Any]] = {
        "type": bundle.types, "ability": bundle.abilities, "move": bundle.moves,
        "pokemon": bundle.pokemon, "item": bundle.items, "nature": bundle.natures,
        "location": bundle.locations, "trainer": bundle.trainers,
    }
    def chk(kind: str, val: str | None, owner: str, what: str = "") -> None:
        if val is not None and val not in valid[kind]:
            errors.append(f"{owner} references unknown {what or kind} '{val}'")

    for mid, mv in bundle.moves.items():
        if mv.type != "unknown":
            chk("type", mv.type, f"Move '{mid}'")
    for pid, mon in bundle.pokemon.items():
        ow, ls = f"Pokemon '{pid}'", mon.learnset
        for k, vals, w, wh in (
            ("type", mon.types, ow, ""), ("ability", mon.abilities, ow, ""),
            ("pokemon", mon.other_forms, ow, "other_form"),
            ("pokemon", [e.to_species for e in mon.evolutions], f"{ow} evolution", "species"),
            ("move", [x.move for x in ls.level_up], f"{ow} level-up learnset", ""),
            *(("move", getattr(ls, m), f"{ow} {m} learnset", "")
              for m in ("machine", "tutor", "egg")),
        ):
            for v in vals:
                chk(k, v, w, wh)
    for lid, loc in bundle.locations.items():
        ow = f"Location '{lid}'"
        for nb in loc.nearby:
            chk("location", nb.location_id, f"{ow} nearby")
        for lbl, tbl in [("encounter", loc.encounters),
                         *((f"area '{a.id}'", a.encounters) for a in loc.areas)]:
            for m, entries in tbl.items():
                for enc in entries:
                    chk("pokemon", enc.pokemon_id, f"{ow} {lbl} ({m})")
        for tid in loc.trainer_ids:
            chk("trainer", tid, ow)
        seen_sec_ids: set[str] = set()
        seen_sec_trainers: dict[str, str] = {}
        for sec in loc.trainer_sections:
            sow = f"{ow} trainer_section '{sec.id}'"
            if sec.id in seen_sec_ids:
                errors.append(f"Duplicate trainer_section id '{sec.id}' in {ow}")
            seen_sec_ids.add(sec.id)
            for tid in sec.trainer_ids:
                chk("trainer", tid, sow)
                if tid in seen_sec_trainers:
                    errors.append(
                        f"Trainer '{tid}' listed in multiple trainer_sections "
                        f"('{seen_sec_trainers[tid]}' and '{sec.id}') in {ow}"
                    )
                seen_sec_trainers[tid] = sec.id
    seen: dict[str, dict[int, str]] = {"boss_order": {}, "badge_number": {}}
    for tid, tr in bundle.trainers.items():
        ow = f"Trainer '{tid}'"
        chk("location", tr.location_id, ow)
        chk("type", tr.specialty_type, ow, "specialty_type")
        for attr, smap in seen.items():
            if (num := getattr(tr, attr)) is not None:
                prev = bundle.trainers[smap[num]] if num in smap else None
                if prev is not None and not (
                    tr.location_id is not None
                    and tr.location_id == prev.location_id
                    and (attr == "badge_number" or tr.story_order == prev.story_order)
                ):
                    errors.append(f"Duplicate {attr} {num} on trainers '{smap[num]}' and '{tid}'")
                smap[num] = tid
        for idx, tp in enumerate(tr.party):
            po = f"{ow} party[{idx}]"
            for k, v in (("pokemon", tp.pokemon_id), ("ability", tp.ability),
                         ("item", tp.held_item), ("nature", tp.nature),
                         *(("move", mv) for mv in tp.moves)):
                chk(k, v, po)
    if errors:
        raise BundleValidationError(errors)

def _create_pokemon(slug: str, patch: ts.PokemonPatchToml) -> b.PokemonEntry:
    over = patch.model_dump(exclude_none=True, exclude={"base_stats", "learnset"})
    if patch.base_stats is not None:
        over["base_stats"] = patch.base_stats.model_dump(exclude_none=True)
    if (lp := patch.learnset) is not None:
        over["learnset"] = b.Learnset(
            level_up=lp.level_up if lp.level_up is not None else list(lp.level_up_add),
            machine=sorted(set(lp.machine if lp.machine is not None else lp.machine_add)),
            tutor=sorted(set(lp.tutor if lp.tutor is not None else lp.tutor_add)),
            egg=sorted(set(lp.egg if lp.egg is not None else lp.egg_add)),
        )
    over.setdefault("species_slug", slug)
    over.setdefault("species_id", over.get("id"))
    if "name" in over:
        over.setdefault("display_name", over["name"])
    over.setdefault("capture_rate", 45)
    over.setdefault("growth_rate", "medium")
    return b.PokemonEntry.model_validate(over)


def _merge_patch_table[M: BaseModel, P: BaseModel](
    table: dict[str, M],
    patches: dict[str, P],
    *,
    kind: str,
    create_fn: Callable[[str, dict[str, Any]], M],
    error_prefix: str | None = None,
    game_id: str = "",
) -> None:
    for slug, patch in patches.items():
        ov = patch.model_dump(exclude_none=True)
        if slug in table:
            table[slug] = _apply_patch(table[slug], kind, slug, ov)
        elif error_prefix is not None:
            try:
                table[slug] = create_fn(slug, ov)
            except Exception as exc:
                msg = f"{error_prefix} '{slug}' in '{game_id}': {exc}"
                raise BundleValidationError([msg]) from exc
        else:
            table[slug] = create_fn(slug, ov)


def build_game_bundle(game_id: str, *, games_dir: Path, csv_dir: Path) -> b.GameBundle:
    """Compile a game's TOML definition + PokeAPI baseline into a validated GameBundle."""
    cfg = load_game_toml(games_dir, game_id)
    base = (
        extract_game_data(
            csv_dir, cfg.game.pokeapi, mechanics_generation=cfg.game.mechanics_generation
        )
        if cfg.game.mechanics_generation is not None
        else extract_game_data(csv_dir, cfg.game.pokeapi)
    )
    moves, pokemon, locations = dict(base.moves), dict(base.pokemon), dict(base.locations)
    for slug in cfg.deleted_locations:
        locations.pop(slug, None)
    abilities, items, types = dict(base.abilities), dict(base.items), dict(base.types)
    _merge_patch_table(
        types,
        cfg.types,
        kind="type",
        create_fn=lambda slug, ov: b.TypeEntry.model_validate({"name": humanize_slug(slug), **ov}),
        error_prefix="Cannot create type",
        game_id=game_id,
    )
    _merge_patch_table(
        abilities,
        cfg.abilities,
        kind="ability",
        create_fn=lambda slug, ov: b.AbilityEntry.model_validate(
            {"name": humanize_slug(slug), **ov}
        ),
    )
    _merge_patch_table(
        items,
        cfg.items,
        kind="item",
        create_fn=lambda slug, ov: b.ItemEntry.model_validate(
            {"name": humanize_slug(slug), "category": "other", **ov}
        ),
    )
    _merge_patch_table(
        moves,
        cfg.moves,
        kind="move",
        create_fn=lambda _slug, ov: b.MoveEntry.model_validate(ov),
        error_prefix="Cannot patch unknown move",
        game_id=game_id,
    )
    for slug, pp in cfg.pokemon.items():
        if slug in pokemon:
            pokemon[slug] = _apply_pokemon(slug, pokemon[slug], pp)
        else:
            try:
                pokemon[slug] = _create_pokemon(slug, pp)
            except Exception as exc:
                msg = f"Cannot patch unknown pokemon '{slug}' in '{game_id}': {exc}"
                raise BundleValidationError([msg]) from exc
    for slug, lp in cfg.locations.items():
        ov = lp.model_dump(exclude_none=True, exclude={"encounters_add"})
        lb = locations.get(slug)
        if lb is not None and lp.encounters is not None:
            ov.setdefault("areas", [])
        elif lb is not None and lp.areas is not None:
            ov.setdefault("encounters", {})
        if lb is not None and lp.trainer_ids is not None and lp.trainer_sections is None:
            ov.setdefault("trainer_sections", [])
        elif lb is not None and lp.trainer_sections is not None and lp.trainer_ids is None:
            ov.setdefault("trainer_ids", [])
        base_d = {"name": humanize_slug(slug)} if lb is None else lb.model_dump()
        loc = b.LocationEntry.model_validate({**base_d, **ov})
        if lp.encounters_add:
            target = (
                next((a for a in loc.areas if a.id == "main"), loc.areas[0]).encounters
                if loc.areas
                else loc.encounters
            )
            if "trade" in lp.encounters_add:
                target.pop("npc-trade", None)
            if "gift" in lp.encounters_add and "only-one" in target:
                gift_ids = {e.pokemon_id for e in lp.encounters_add["gift"]}
                target["only-one"] = [e for e in target["only-one"] if e.pokemon_id not in gift_ids]
                if not target["only-one"]:
                    del target["only-one"]
            for method, entries in lp.encounters_add.items():
                target[method] = [*target.get(method, []), *entries]
        locations[slug] = loc
    if deleted_locs := set(cfg.deleted_locations) - set(locations):
        for loc in locations.values():
            loc.nearby = [nb for nb in loc.nearby if nb.location_id not in deleted_locs]
    trainers = {s: b.TrainerEntry.model_validate(tp.model_dump()) for s, tp in cfg.trainers.items()}
    for ls, loc in locations.items():
        if loc.trainer_sections:
            for sec in loc.trainer_sections:
                sec.trainer_ids = [
                    t for t in sec.trainer_ids
                    if t not in trainers or trainers[t].location_id in (None, ls)
                ]
            loc.trainer_sections = [sec for sec in loc.trainer_sections if sec.trainer_ids]
        sec_tids = [t for sec in loc.trainer_sections for t in sec.trainer_ids]
        if sec_tids:
            seen_t = set(sec_tids)
            extra = [
                t for t in loc.trainer_ids
                if t not in seen_t and (t not in trainers or trainers[t].location_id in (None, ls))
            ]
            loc.trainer_ids = [*sec_tids, *extra]
        else:
            loc.trainer_ids = [
                t for t in loc.trainer_ids
                if t not in trainers or trainers[t].location_id in (None, ls)
            ]
        for ts_slug, tr in trainers.items():
            if tr.location_id == ls and ts_slug not in loc.trainer_ids:
                loc.trainer_ids.append(ts_slug)
        if loc.trainer_sections and len(loc.trainer_ids) > len(sec_tids):
            sec_set = set(sec_tids)
            unassigned = [t for t in loc.trainer_ids if t not in sec_set]
            if unassigned:
                loc.trainer_sections[-1].trainer_ids.extend(unassigned)
        for ts_slug in loc.trainer_ids:
            if (tr2 := trainers.get(ts_slug)) is not None and tr2.location_id is None:
                tr2.location_id = ls
    g, pk = cfg.game, cfg.game.pokeapi
    bundle = b.GameBundle(meta=b.GameMeta(
        id=g.id, name=g.name, extends=g.extends, generation=pk.generation,
        mechanics_generation=g.mechanics_generation, version=pk.version,
        version_group=pk.version_group, region=pk.region, pokedex=pk.pokedex,
        sprite_url_template=g.sprites.url_template, default_rules=list(g.default_rules),
        sprite_fallback_url_template=g.sprites.fallback_url_template),
        pokemon=pokemon, moves=moves, abilities=abilities, types=types,
        items=items, natures=base.natures, locations=locations, trainers=trainers)
    validate_bundle_integrity(bundle)
    return bundle

def _trim(row: list[Any], min_len: int, defaults: tuple[Any, ...]) -> list[Any]:
    while len(row) > min_len and row[-1] == defaults[len(row) - min_len - 1]:
        row.pop()
    return row

def _nn(**kw: Any) -> dict[str, Any]: return {k: v for k, v in kw.items() if v is not None}
def _sp(s: b.StatSpread | b.BaseStats) -> list[int]:
    return [s.hp, s.attack, s.defense, s.sp_atk, s.sp_def, s.speed]
def _enc(enc: dict[str, list[b.EncounterEntry]]) -> dict[str, list[list[Any]]]:
    return {m: [[e.pokemon_id, e.min_level, e.max_level, e.rate, *e.conditions] for e in lst]
            for m, lst in enc.items()}

def serialize_v2_bundle(bundle: b.GameBundle) -> dict[str, Any]:
    """Serialize an in-memory GameBundle into the compact GameBundleV2 wire dict."""
    freq: Counter[str] = Counter()
    for p in bundle.pokemon.values():
        ls = p.learnset
        freq.update([*(m.move for m in ls.level_up), *ls.machine, *ls.tutor, *ls.egg])
    for tr in bundle.trainers.values():
        for tp in tr.party:
            freq.update(tp.moves)
    m_ids = [m for m, _ in freq.most_common()]
    mid = {m: i for i, m in enumerate(m_ids)}
    return {"v": 2, "meta": bundle.meta.model_dump(), "mIds": m_ids,
        "pokemon": {s: _nn(
            i=p.id, sp=p.species_id, ss=p.species_slug if p.species_slug != s else None,
            rd=p.regional_dex, n=p.name, dn=p.display_name if p.display_name != p.name else None,
            fn=p.form_name, al=p.aliases or None, df=0 if not p.is_default_form else None,
            mg=1 if p.is_mega else None, bo=1 if p.is_battle_only else None,
            of=p.other_forms or None, t=p.types, ab=p.abilities or None, bs=_sp(p.base_stats),
            ev=p.ev_yield or None, cr=p.capture_rate, gr=p.growth_rate,
            evo=[_trim([e.to_species, e.trigger, e.min_level, e.item, e.condition_text],
                       2, (None, None, None)) for e in p.evolutions] or None,
            lu=[x for m in p.learnset.level_up for x in (m.level, mid[m.move])] or None,
            tm=[mid[m] for m in p.learnset.machine] or None,
            tu=[mid[m] for m in p.learnset.tutor] or None,
            eg=[mid[m] for m in p.learnset.egg] or None) for s, p in bundle.pokemon.items()},
        "moves": {s: _trim([m.name, m.type, _CAT_CODE[m.category], m.pp,
                  m.power, m.accuracy, m.priority, m.short_effect], 4, (None, None, 0, ""))
                  for s, m in bundle.moves.items()},
        "abilities": {s: [a.name, a.short_effect] if a.short_effect else a.name
                      for s, a in bundle.abilities.items()},
        "types": {s: [t.name, t.damage_relations.double_damage_to,
                  t.damage_relations.half_damage_to, t.damage_relations.no_damage_to]
                  for s, t in bundle.types.items()},
        "items": {s: _trim([i.name, i.category, i.short_effect], 2, ("",))
                  for s, i in bundle.items.items()},
        "natures": {s: _trim([na.name, na.increased_stat, na.decreased_stat], 1, (None, None))
                    for s, na in bundle.natures.items()},
        "locations": {s: _nn(n=loc.name, so=loc.story_order,
            ea=0 if not loc.is_encounter_area else None,
            nb=[nb.location_id if nb.direction is None else [nb.location_id, nb.direction]
                for nb in loc.nearby] or None,
            enc=_enc(loc.encounters) or None, tr=loc.trainer_ids or None,
            ts=[_trim([sec.id, sec.name, sec.trainer_ids, sec.story_order], 3, (None,))
                for sec in loc.trainer_sections] or None,
            ar=[[a.id, a.name, _enc(a.encounters)] for a in loc.areas] or None)
            for s, loc in bundle.locations.items()},
        "trainers": {s: _nn(n=tr.name, tc=tr.trainer_class or None, loc=tr.location_id,
            bf=tr.battle_format if tr.battle_format != "singles" else None,
            b=1 if tr.is_boss else None, bc=tr.boss_category, bo=tr.boss_order, so=tr.story_order,
            bn=tr.badge_number, lc=tr.level_cap, st=tr.specialty_type, nt=tr.notes,
            p=[_nn(p=tp.pokemon_id, l=tp.level, ab=tp.ability, it=tp.held_item,
                   mv=[mid[mv] for mv in tp.moves] or None, na=tp.nature,
                   iv=_sp(tp.ivs) if tp.ivs is not None else None,
                   ev=_sp(tp.evs) if tp.evs is not None else None) for tp in tr.party] or None)
            for s, tr in bundle.trainers.items()}}

def _write(path: Path, txt: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(txt + "\n", encoding="utf-8")
    return path

def write_game_bundle(bundle: b.GameBundle, output_dir: Path, *, pretty: bool = False) -> Path:
    return _write(output_dir / f"{bundle.meta.id}.json", json.dumps(
        serialize_v2_bundle(bundle), ensure_ascii=False,
        indent=2 if pretty else None, separators=None if pretty else (",", ":")))

def catalog_entry_for(bundle: b.GameBundle) -> b.GameCatalogEntry:
    m = bundle.meta
    return b.GameCatalogEntry(
        id=m.id,
        name=m.name,
        extends=m.extends,
        generation=m.generation,
        mechanics_generation=m.mechanics_generation,
        region=m.region,
        bundle_file=f"{m.id}.json",
    )


def write_catalog(
    bundles: Sequence[b.GameBundle | b.GameCatalogEntry], output_dir: Path, *, pretty: bool = False
) -> Path:
    entries = [
        x if isinstance(x, b.GameCatalogEntry) else catalog_entry_for(x)
        for x in bundles
    ]
    return _write(output_dir / "index.json", b.GameCatalog(
        games=sorted(entries, key=lambda x: x.id)).model_dump_json(indent=2 if pretty else None))

def write_json_schema(output_path: Path) -> Path:
    return _write(output_path, json.dumps(b.GameBundle.model_json_schema(), indent=2))
