"""Selective, game-specific extractor from PokeAPI v2 CSV exports."""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Callable
from contextvars import ContextVar
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from lockelab.models import bundle as b
from lockelab.models.toml_schema import PokeApiBindingToml
from lockelab.pokeapi.loader import PokeApiCsvLoader, clean_prose, humanize_slug

_BATCH_LOADER: ContextVar[PokeApiCsvLoader | None] = ContextVar("_BATCH_LOADER", default=None)
_STAT_KEYS = {"hp": "hp", "attack": "attack", "defense": "defense",
              "special-attack": "sp_atk", "special-defense": "sp_def", "speed": "speed"}
def _fs(s: str) -> frozenset[str]: return frozenset(s.split(","))
_ITEM_CATS = _fs(
    "held-items,choice,bad-held-items,type-enhancement,species-specific,plates,mega-stones,"
    "memories,z-crystals,jewels,medicine,healing,pp-recovery,revival,status-cures,stat-boosts,"
    "vitamins,in-a-pinch,picky-healing,type-protection,other,evolution,all-machines,standard-balls,"
    "special-balls,apricorn-balls,loot")
_OFF_CONDS = _fs("swarm-no,radar-off,slot2-none,radio-off,story-progress-none,other-none,item-none")
_GEN2_SKIP = _fs("mega-stones,z-crystals,memories,plates,jewels,all-machines")
_REL_PHYS = {"1": "Attack > Defense", "-1": "Attack < Defense", "0": "Attack == Defense"}
_AREA_PAREN_RE, _FLOOR_RE = re.compile(r"\(([^()]+)\)\s*$"), re.compile(r"^b?\d+f$", re.I)
# Upstream PokeAPI v2 encounters.csv has several static `only-one` rows tagged with wrong
# version_id or wrong location_area_id (e.g. Unova Liberty Garden in Ruby, Johto Team Rocket HQ /
# Union Cave / Sinjoh Ruins in Platinum, Kalos Team Flare HQ in Black/White, Hoenn New Mauville /
# Kalos Route 12 in Sun/Moon, and Team Magma Hideout in Sapphire).
_UPSTREAM_STATIC_LOCATION_LEAKS: dict[str, frozenset[str]] = {
    "ruby": frozenset({"liberty-garden"}),
    "sapphire": frozenset({"team-magma-hideout"}),
    "platinum": frozenset({"team-rocket-hq", "union-cave", "sinjoh-ruins"}),
    "black": frozenset({"team-flare-secret-hq"}),
    "white": frozenset({"team-flare-secret-hq"}),
    "sun": frozenset({"new-mauville", "kalos-route-12"}),
    "moon": frozenset({"kalos-route-12"}),
}

class ExtractedPokeApiData(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pokemon: dict[str, b.PokemonEntry]
    moves: dict[str, b.MoveEntry]
    abilities: dict[str, b.AbilityEntry]
    types: dict[str, b.TypeEntry]
    items: dict[str, b.ItemEntry]
    natures: dict[str, b.NatureEntry]
    locations: dict[str, b.LocationEntry]

def _pos(raw: str) -> int | None: return v if raw and (v := int(raw)) > 0 else None
def _cat(raw: str) -> b.MoveCategory:
    return raw if raw in ("physical", "special") else "status"  # type: ignore[return-value]
def _lbl(n: dict[str, str], s: dict[str, str], k: str) -> str:
    return n.get(k) or humanize_slug(s.get(k, k))

def _past[K](
    ld: PokeApiCsvLoader, fn: str, cols: str, gen: int,
    key_fn: Callable[[tuple[str, ...]], K], keep: Callable[[tuple[str, ...]], bool],
) -> dict[K, list[tuple[str, ...]]]:
    best: dict[K, tuple[int, list[tuple[str, ...]]]] = {}
    for r in ld.iter_rows(fn, cols):
        if (g := int(r[-1])) >= gen and keep(r):
            if (cur := best.get(k := key_fn(r))) is None or g < cur[0]:
                best[k] = (g, [r])
            elif g == cur[0]:
                cur[1].append(r)
    return {k: grp for k, (_, grp) in best.items()}

def _area_name(ident: str, prose: str | None, loc_name: str) -> str:
    if not prose:
        return " ".join(t.upper() if _FLOOR_RE.match(t) else t.capitalize()
                        for t in ident.split("-") if t) or "Main" if ident else "Main"
    cl = prose.replace("Road ", "Route ").strip()
    if (m := _AREA_PAREN_RE.search(cl)) and (inner := m.group(1).strip()):
        return inner[0].upper() + inner[1:]
    if cl.lower() == loc_name.lower():
        return "Main"
    if cl.lower().startswith(f"{loc_name.lower()} ") and (sf := cl[len(loc_name) + 1 :].strip()):
        return "Main Area" if sf.lower() == "area" else sf[0].upper() + sf[1:]
    return cl

def _sort_enc(m: dict[str, list[b.EncounterEntry]]) -> dict[str, list[b.EncounterEntry]]:
    return {k: sorted(v, key=lambda e: (-e.rate, e.pokemon_id, e.min_level)) for k, v in m.items()}

def extract_game_data(
    csv_dir: Path,
    binding: PokeApiBindingToml,
    *,
    mechanics_generation: int | None = None,
) -> ExtractedPokeApiData:
    """Extract game-specific Pokémon, moves, abilities, types, items, natures, locations."""
    ld = _BATCH_LOADER.get() or PokeApiCsvLoader(csv_dir)
    rows, en, imap = ld.iter_rows, ld.english_names, ld.id_map
    if (ver_id := imap("versions.csv", "identifier", "id").get(binding.version)) is None:
        raise ValueError(f"Unknown PokeAPI version: {binding.version!r}")
    vg_o, vg_g, vg_id = {}, {}, None
    for rid, ident, g_s, ord_s in rows("version_groups.csv", "id,identifier,generation_id,order"):
        vg_o[rid], vg_g[rid] = int(ord_s), int(g_s)
        vg_id = rid if ident == binding.version_group else vg_id
    if vg_id is None:
        raise ValueError(f"Unknown PokeAPI version_group: {binding.version_group!r}")
    pd_id = (imap("pokedexes.csv", "identifier", "id").get(binding.pokedex)
             if binding.pokedex is not None else None)
    if binding.pokedex is not None and pd_id is None:
        raise ValueError(f"Unknown PokeAPI pokedex: {binding.pokedex!r}")
    gen = mechanics_generation or binding.generation
    vg_ord, vg_slug = vg_o[vg_id], binding.version_group
    dcs = imap("move_damage_classes.csv")
    stat_key = {s: _STAT_KEYS[k] for s, k in rows("stats.csv", "id,identifier") if k in _STAT_KEYS}
    loc_slug, loc_name = imap("locations.csv"), en("location_names.csv", "location_id")

    type_gen = binding.type_chart_generation or gen
    t_names = en("type_names.csv", "type_id")
    vt = [(t, s, dc) for t, s, g, dc in rows(
        "types.csv", "id,identifier,generation_id,damage_class_id"
    ) if s not in {"unknown", "shadow"} and int(g) <= type_gen]
    type_slug = {t: s for t, s, _ in vt}
    eff = {(dt, tt): int(df) for dt, tt, df in rows(
        "type_efficacy.csv", "damage_type_id,target_type_id,damage_factor"
    ) if dt in type_slug and tt in type_slug}
    eff.update({k: int(v[0][2]) for k, v in _past(
        ld, "type_efficacy_past.csv", "damage_type_id,target_type_id,damage_factor,generation_id",
        type_gen, lambda r: (r[0], r[1]),
        lambda r: r[0] in type_slug and r[1] in type_slug).items()})
    types_out = {s: b.TypeEntry(name=t_names.get(tid, humanize_slug(s)),
        damage_relations=b.TypeDamageRelations(
            double_damage_to=[s2 for t2, s2, _ in vt if eff.get((tid, t2), 100) == 200],
            half_damage_to=[s2 for t2, s2, _ in vt if eff.get((tid, t2), 100) == 50],
            no_damage_to=[s2 for t2, s2, _ in vt if eff.get((tid, t2), 100) == 0]))
        for tid, s, _ in vt}
    type_dc = {tid: _cat(dcs[dc]) for tid, _, dc in vt if dc in dcs}

    ab_n, ab_p = en("ability_names.csv", "ability_id"), en(
        "ability_prose.csv", "ability_id", "short_effect")
    ab_slug = {a: s for a, s, g, m in rows(
        "abilities.csv", "id,identifier,generation_id,is_main_series")
        if m == "1" and int(g) <= gen}
    abilities_out = {s: b.AbilityEntry(name=ab_n.get(a, humanize_slug(s)),
                     short_effect=clean_prose(ab_p.get(a, ""))) for a, s in ab_slug.items()}

    mv_names, eff_p = en("move_names.csv", "move_id"), en(
        "move_effect_prose.csv", "move_effect_id", "short_effect")
    chg_p = en("move_effect_changelog_prose.csv", "move_effect_changelog_id", "effect")
    chg_mv: dict[str, list[tuple[int, tuple[str, ...]]]] = defaultdict(list)
    for r in rows("move_changelog.csv", "move_id,changed_in_version_group_id,type_id,power,pp,"
                  "accuracy,priority,effect_id,effect_chance"):
        if (o := vg_o.get(r[1])) is not None and o > vg_ord:
            chg_mv[r[0]].append((o, r[2:]))
    eff_chg: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for cid, eid, vgid in rows("move_effect_changelog.csv",
                               "id,effect_id,changed_in_version_group_id"):
        if (o := vg_o.get(vgid)) is not None and o > vg_ord and (p := chg_p.get(cid)):
            eff_chg[eid].append((o, p))
    mv_slug, mv_name, moves_out = {}, {}, {}
    for mid, slug, g, tid, pwr, pp, acc, prio, dcid, eid, ech in rows(
        "moves.csv", "id,identifier,generation_id,type_id,power,pp,accuracy,priority,"
        "damage_class_id,effect_id,effect_chance"):
        if int(g) > gen:
            continue
        for _, v in sorted(chg_mv.get(mid, ()), key=lambda x: x[0], reverse=True):
            tid, pwr, pp, acc, prio, eid, ech = (v[i] or c for i, c in enumerate(
                (tid, pwr, pp, acc, prio, eid, ech)))
        if (m_type := "unknown" if tid == "10001" else type_slug.get(tid, "")) and (
            pp_val := _pos(pp)
        ) is not None:
            cat = _cat(dcs.get(dcid, "status"))
            cat = type_dc.get(tid, cat) if gen <= 3 and cat != "status" else cat
            be = clean_prose(eff_p.get(eid, ""), ch_val := ech or None)
            jn = " ".join(dict.fromkeys(cl for _, rh in sorted(
                eff_chg.get(eid, ()), key=lambda x: x[0], reverse=True)
                if (cl := clean_prose(rh, ch_val))))
            mv_slug[mid], mv_name[mid] = slug, (name := mv_names.get(mid, humanize_slug(slug)))
            moves_out[slug] = b.MoveEntry(
                name=name, type=m_type, category=cat, power=_pos(pwr), accuracy=_pos(acc),
                pp=pp_val, priority=int(prio) if prio else 0,
                short_effect=f"{be} ({jn})" if jn and be else (jn or be))

    nat_names = en("nature_names.csv", "nature_id")
    natures_out = {slug: b.NatureEntry(name=nat_names.get(nid, humanize_slug(slug)),
        increased_stat=None if inc == dec else stat_key.get(inc),
        decreased_stat=None if inc == dec else stat_key.get(dec)) for nid, slug, inc, dec in rows(
        "natures.csv", "id,identifier,increased_stat_id,decreased_stat_id")}
    it_cats, it_names = imap("item_categories.csv"), en("item_names.csv", "item_id")
    it_prose = en("item_prose.csv", "item_id", "short_effect")
    t_gen, is_oras = (3 if gen == 2 else gen), vg_slug == "omega-ruby-alpha-sapphire"
    valid_ids, gen7_ids = set(), set()
    for iid, gs in rows("item_game_indices.csv", "item_id,generation_id"):
        if (gi := int(gs)) == t_gen:
            valid_ids.add(iid)
        elif is_oras and gi == 7:
            gen7_ids.add(iid)
    it_slug, it_name, items_out = {}, {}, {}
    for iid, slug, cid in rows("items.csv", "id,identifier,category_id"):
        it_slug[iid], it_name[iid] = slug, (name := it_names.get(iid, humanize_slug(slug)))
        if (icat := it_cats.get(cid, "")) in _ITEM_CATS and (
            (binding.include_mega_stones and icat == "mega-stones")
            or (icat not in {"mega-stones", "z-crystals"} if gen >= 9
                else (iid in valid_ids and icat not in _GEN2_SKIP) if gen == 2
                else (iid in valid_ids
                      or (is_oras and icat == "mega-stones" and iid in gen7_ids)))):
            items_out[slug] = b.ItemEntry(name=name, category=icat,
                                          short_effect=clean_prose(it_prose.get(iid, "")))
    sp_rows = list(rows("pokemon_species.csv", "id,identifier,generation_id,"
                        "evolves_from_species_id,capture_rate,growth_rate_id"))
    sp_by_id, sp_names = {r[0]: r for r in sp_rows}, en(
        "pokemon_species_names.csv", "pokemon_species_id")
    gr_rates, gr_prose = imap("growth_rates.csv"), en("growth_rate_prose.csv", "growth_rate_id")
    forms = {pid: (fid, f_id, vg, im, ib) for fid, f_id, pid, vg, is_def, im, ib in sorted(
        rows("pokemon_forms.csv", "id,form_identifier,pokemon_id,"
             "introduced_in_version_group_id,is_default,is_mega,is_battle_only"),
        key=lambda r: r[4] == "1")}
    f_names = {fid: (fn, pn) for fid, lang, fn, pn in rows(
        "pokemon_form_names.csv", "pokemon_form_id,local_language_id,form_name,pokemon_name"
    ) if lang == "9"}
    extra, included, forms_by_sp = set(binding.include_extra_forms), [], defaultdict(list)
    for pid, slug, sp_id, is_def in rows("pokemon.csv", "id,identifier,species_id,is_default"):
        if (sp := sp_by_id.get(sp_id)) is not None and (slug in extra or (int(sp[2]) <= gen and (
            is_def == "1" or ((f := forms.get(pid)) is not None
            and (vg_g_v := vg_g.get(f[2])) is not None and vg_g_v <= gen
            and (binding.include_all_forms
                 or ((vg_o_v := vg_o.get(f[2])) is not None and vg_o_v <= vg_ord)))))):
            included.append((pid, slug, sp_id, is_def))
            forms_by_sp[sp_id].append(slug)
    pids = {r[0] for r in included}
    reg_dex = {sp_id: int(num) for sp_id, pd, num in rows(
        "pokemon_dex_numbers.csv", "species_id,pokedex_id,pokedex_number"
    ) if pd == pd_id} if pd_id else {}
    stats: dict[str, dict[str, int]] = defaultdict(dict)
    evs: dict[str, dict[str, int]] = defaultdict(dict)
    for pid, sid, bs, eff_s in rows("pokemon_stats.csv", "pokemon_id,stat_id,base_stat,effort"):
        if pid in pids and (sk := stat_key.get(sid)):
            stats[pid][sk] = int(bs)
            if eff_s and (ev := int(eff_s)) > 0:
                evs[pid][sk] = ev
    tp_slots: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for pid, tid, sl in rows("pokemon_types.csv", "pokemon_id,type_id,slot"):
        if pid in pids:
            tp_slots[pid].append((int(sl), tid))
    for pid, tr in _past(ld, "pokemon_types_past.csv", "pokemon_id,type_id,slot,generation_id",
                          gen, lambda r: r[0], lambda r: r[0] in pids).items():
        tp_slots[pid] = [(int(r[2]), r[1]) for r in tr]
    ab_slots: dict[str, dict[int, tuple[str, str]]] = defaultdict(dict)
    for pid, aid, ih, sl in rows("pokemon_abilities.csv", "pokemon_id,ability_id,is_hidden,slot"):
        if pid in pids:
            ab_slots[pid][int(sl)] = (aid, ih)
    for (pid, sl_i), ar in _past(
        ld, "pokemon_abilities_past.csv", "pokemon_id,ability_id,is_hidden,slot,generation_id",
        gen, lambda r: (r[0], int(r[3])), lambda r: r[0] in pids).items():
        ab_slots[pid][sl_i] = (ar[0][1], ar[0][2])
    mv_methods = imap("pokemon_move_methods.csv")
    lu_raw: dict[str, list[tuple[int, int, str]]] = defaultdict(list)
    by_m: dict[tuple[str, str], set[str]] = defaultdict(set)
    for pid, vg, mid, mm, lv, ord_ in rows("pokemon_moves.csv",
        "pokemon_id,version_group_id,move_id,pokemon_move_method_id,level,order"):
        if vg == vg_id and pid in pids and (ms := mv_slug.get(mid)):
            if (m := mv_methods.get(mm, "")) == "level-up":
                lu_raw[pid].append((int(lv) if lv else 0, int(ord_) if ord_ else 0, ms))
            else:
                by_m[(pid, m)].add(ms)

    sp_slugs = {r[0]: r[1] for r in sp_rows}
    triggers, genders = imap("evolution_triggers.csv"), imap("genders.csv")
    evo_target: dict[str, list[tuple[str, ...]]] = defaultdict(list)
    for r in rows("pokemon_evolution.csv",
        "evolved_species_id,evolution_trigger_id,trigger_item_id,minimum_level,held_item_id,"
        "minimum_happiness,minimum_affection,minimum_beauty,time_of_day,known_move_id,"
        "known_move_type_id,location_id,gender_id,relative_physical_stats,party_species_id,"
        "party_type_id,trade_species_id,needs_overworld_rain,turn_upside_down"):
        evo_target[r[0]].append(r[1:])
    inc_sp, children = {r[2] for r in included}, defaultdict(list)
    for sp_id, _, _, parent, _, _ in sp_rows:
        if parent and sp_id in inc_sp:
            children[parent].append(sp_id)
    def_slug = {sp_id: slug for _, slug, sp_id, _ in sorted(included, key=lambda r: r[3] == "1")}
    evos: dict[str, list[b.EvolutionStep]] = {}
    for parent_id, cids in children.items():
        steps: list[b.EvolutionStep] = []
        for cid in cids:
            to_slug = def_slug.get(cid, sp_slugs[cid])
            for e in evo_target.get(cid, ()):
                kt, pt = type_slug.get(e[9]), type_slug.get(e[14])
                parts = [s for s in (
                    f"holding {it_name.get(e[3], e[3])}" if e[3] else "",
                    *(f"{lb} >= {e[i]}" if e[i] else "" for i, lb in (
                        (4, "happiness"), (5, "affection"), (6, "beauty"))),
                    f"time: {e[7]}" if e[7] else "",
                    f"knows {mv_name.get(e[8], f'move #{e[8]}')}" if e[8] else "",
                    f"knows {humanize_slug(kt)} move" if kt else "",
                    f"at {_lbl(loc_name, loc_slug, e[10])}" if e[10] else "",
                    f"gender: {genders.get(e[11], e[11])}" if e[11] else "",
                    _REL_PHYS.get(e[12], ""), "raining" if e[16] == "1" else "",
                    f"{_lbl(sp_names, sp_slugs, e[13])} in party" if e[13] else "",
                    f"{humanize_slug(pt)} Pokémon in party" if pt else "",
                    f"trade for {_lbl(sp_names, sp_slugs, e[15])}" if e[15] else "",
                    "turn console upside down" if e[17] == "1" else "") if s]
                step = b.EvolutionStep(
                    to_species=to_slug, trigger=triggers.get(e[0], "other"),
                    min_level=int(e[2]) if e[2] else None,
                    item=it_slug.get(e[1]) if e[1] else None,
                    condition_text=", ".join(parts) if parts else None)
                if step not in steps:
                    steps.append(step)
        evos[parent_id] = steps

    pokemon_out, pid_to_slug = {}, {}
    for pid, slug, sp_id, is_def in included:
        _, sp_slug, _, _, cap, gr_id = sp_by_id[sp_id]
        sp_name, f = sp_names.get(sp_id, humanize_slug(sp_slug)), forms.get(pid)
        f_id, (fn, pn) = (f[1] if f else ""), (f_names.get(f[0], ("", "")) if f else ("", ""))
        form_name = fn or (humanize_slug(f_id) if f_id else None)
        disp = pn or (f"{sp_name} ({form_name})" if form_name else sp_name)
        cands = [slug, humanize_slug(slug),
                 *([f"{sp_name}-{f_id}", f"{humanize_slug(f_id)} {sp_name}"] if f_id else []),
                 *([f"{sp_name} ({form_name})", f"{form_name} {sp_name}"] if form_name else []),
                 *([sp_slug] if sp_slug != slug else [])]
        ot = [tid for _, tid in sorted(tp_slots.get(pid, ()))]
        lu_moves = [b.LevelUpMove(level=lv_i, move=ms) for lv_i, ms in dict.fromkeys(
            (lv_i, ms) for lv_i, _, ms in sorted(lu_raw.get(pid, ())))]
        pid_to_slug[pid] = slug
        pokemon_out[slug] = b.PokemonEntry(
            id=int(pid), species_id=int(sp_id), species_slug=sp_slug,
            regional_dex=reg_dex.get(sp_id), name=sp_name, display_name=disp, form_name=form_name,
            aliases=list(dict.fromkeys(cl for c in cands if (cl := c.strip()) and cl != disp)),
            is_default_form=is_def == "1", is_mega=f is not None and f[3] == "1",
            is_battle_only=f is not None and f[4] == "1",
            other_forms=[s for s in forms_by_sp[sp_id] if s != slug],
            types=[type_slug[t] for t in ot if t in type_slug]
            or [type_slug.get(t, "normal") for t in ot],
            abilities=list(dict.fromkeys(
                s for sl in sorted(ab_slots.get(pid, ()))
                if not (gen <= 4 and ab_slots[pid][sl][1] == "1")
                and (s := ab_slug.get(ab_slots[pid][sl][0])))),
            base_stats=b.BaseStats(**stats[pid]), ev_yield=evs.get(pid, {}), capture_rate=int(cap),
            growth_rate=gr_prose.get(gr_id) or gr_rates.get(gr_id, "medium"),
            evolutions=evos.get(sp_id, []), learnset=b.Learnset(
                level_up=lu_moves, machine=sorted(by_m.get((pid, "machine"), ())),
                tutor=sorted(by_m.get((pid, "tutor"), ())), egg=sorted(by_m.get((pid, "egg"), ()))))

    areas = {aid: (lid, ident, int(gi) if gi else 0) for aid, lid, ident, gi in rows(
        "location_areas.csv", "id,location_id,identifier,game_index")}
    area_prose = en("location_area_prose.csv", "location_area_id")
    slots = {sid: (mm, int(r) if r else 0) for sid, mm, r in rows(
        "encounter_slots.csv", "id,encounter_method_id,rarity")}
    enc_methods, cond_vals = imap("encounter_methods.csv"), imap("encounter_condition_values.csv")
    conds_by_enc: dict[str, list[str]] = defaultdict(list)
    for eid, cvid in rows("encounter_condition_value_map.csv",
                          "encounter_id,encounter_condition_value_id"):
        if (cs := cond_vals.get(cvid)) and cs not in _OFF_CONDS:
            conds_by_enc[eid].append(cs)
    agg: dict[tuple[str, str, str, tuple[str, ...]], list[int]] = {}
    areas_by_loc: dict[str, set[str]] = defaultdict(set)
    leaked_locs = _UPSTREAM_STATIC_LOCATION_LEAKS.get(binding.version, frozenset())
    for eid, vid, pid, aid, sid, min_s, max_s in rows("encounters.csv",
        "id,version_id,pokemon_id,location_area_id,encounter_slot_id,min_level,max_level"):
        if (vid == ver_id and (ps := pid_to_slug.get(pid)) and (area_r := areas.get(aid))
                and (ls := loc_slug.get(area_r[0])) and ls not in leaked_locs
                and (slot_r := slots.get(sid))):
            m = "grass" if (rm := enc_methods.get(slot_r[0], "other")) == "walk" else rm
            rar, lo_lv, hi_lv = slot_r[1], int(min_s), int(max_s)
            key = (aid, m, ps, tuple(sorted(set(conds_by_enc.get(eid, ())))))
            areas_by_loc[ls].add(aid)
            cur = agg.setdefault(key, [lo_lv, hi_lv, 0])
            cur[0], cur[1], cur[2] = min(cur[0], lo_lv), max(cur[1], hi_lv), min(100, cur[2] + rar)
    by_area: dict[str, dict[str, list[b.EncounterEntry]]] = defaultdict(lambda: defaultdict(list))
    for (aid, m, ps, conds), (lo_lv, hi_lv, rate) in agg.items():
        by_area[aid][m].append(b.EncounterEntry(
            pokemon_id=ps, min_level=lo_lv, max_level=hi_lv, rate=rate, conditions=list(conds)))
    locations_out: dict[str, b.LocationEntry] = {}
    for ls, aids in areas_by_loc.items():
        ord_a = sorted(aids, key=lambda a: (
            0 if not areas[a][1] else 1, areas[a][2] or 999999, int(a)))
        lname = loc_name.get(areas[ord_a[0]][0], humanize_slug(ls))
        if len(ord_a) == 1:
            locations_out[ls] = b.LocationEntry(name=lname, encounters=_sort_enc(by_area[ord_a[0]]))
        else:
            entries, used = [], set()
            for aid in ord_a:
                ident = areas[aid][1]
                used.add(as_ := f"{ident or 'main'}-{aid}" if (ident or "main") in used
                         else (ident or "main"))
                entries.append(b.LocationAreaEntry(
                    id=as_, name=_area_name(ident, area_prose.get(aid), lname),
                    encounters=_sort_enc(by_area[aid])))
            locations_out[ls] = b.LocationEntry(name=lname, areas=entries)

    return ExtractedPokeApiData(
        pokemon=pokemon_out, moves=moves_out, abilities=abilities_out, types=types_out,
        items=items_out, natures=natures_out, locations=locations_out)
