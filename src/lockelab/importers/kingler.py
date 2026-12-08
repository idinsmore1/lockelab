"""Kingler Calc (VanillaNuzlockeCalc / Showdown SETDEX) trainer importer and TOML exporter."""

from __future__ import annotations

import json
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from itertools import count
from pathlib import Path
from typing import Any

from lockelab.models.bundle import BattleFormat, StatSpread, TrainerPokemon
from lockelab.models.toml_schema import TrainerPatchToml


def _kv(s: str) -> dict[str, str]: return dict(x.split("=", 1) for x in s.split(","))
def _csv(s: str) -> list[str]: return s.split(",")

_POKEMON_FORM_ALIASES = {**_kv(
    "deoxys=deoxys-normal,wormadam=wormadam-plant,giratina=giratina-altered,shaymin=shaymin-land,"
    "basculin=basculin-red-striped,darmanitan=darmanitan-standard,tornadus=tornadus-incarnate,"
    "thundurus=thundurus-incarnate,landorus=landorus-incarnate,keldeo=keldeo-ordinary,"
    "meloetta=meloetta-aria,meowstic=meowstic-male,aegislash=aegislash-shield,"
    "pumpkaboo=pumpkaboo-average,gourgeist=gourgeist-average,zygarde=zygarde-50,"
    "oricorio=oricorio-baile,lycanroc=lycanroc-midday,wishiwashi=wishiwashi-solo,"
    "minior=minior-red-meteor,mimikyu=mimikyu-disguised,toxtricity=toxtricity-amped,"
    "eiscue=eiscue-ice,indeedee=indeedee-male,morpeko=morpeko-full-belly,"
    "urshifu=urshifu-single-strike,basculegion=basculegion-male,enamorus=enamorus-incarnate,"
    "oinkologne=oinkologne-male,maushold=maushold-family-of-four,"
    "squawkabilly=squawkabilly-green-plumage,palafin=palafin-zero,tatsugiri=tatsugiri-curly,"
    "dudunsparce=dudunsparce-two-segment,meowstic-m=meowstic-male,meowstic-f=meowstic-female,"
    "indeedee-m=indeedee-male,indeedee-f=indeedee-female,basculegion-m=basculegion-male,"
    "basculegion-f=basculegion-female,oinkologne-m=oinkologne-male,"
    "oinkologne-f=oinkologne-female,darmanitan-galar=darmanitan-galar-standard,"
    "necrozma-dusk-mane=necrozma-dusk,necrozma-dawn-wings=necrozma-dawn,tallow=taillow,"
    "calyrex-ice-rider=calyrex-ice,calyrex-shadow-rider=calyrex-shadow,"
    "tauros-paldea-combat=tauros-paldea-combat-breed,basculin-red=basculin-red-striped,"
    "tauros-paldea-fire=tauros-paldea-blaze-breed,basculin-blue=basculin-blue-striped,"
    "tauros-paldea-blaze=tauros-paldea-blaze-breed,tauros-paldea-aqua=tauros-paldea-aqua-breed,"
    "dudunsparce-three-segement=dudunsparce-three-segment"
), **dict.fromkeys(_csv(
    "segin-starmobile,schedar-starmobile,navi-starmobile,ruchbah-starmobile,caph-starmobile"
), "revavroom")}
_ABILITY_ALIASES = _kv(
    "beserk=berserk,cloud-none=cloud-nine,defeatiest=defeatist,earky-bird=early-bird,"
    "lightningrod=lightning-rod,poision-point=poison-point,posion-point=poison-point,"
    "posion-touch=poison-touch,prisim-armor=prism-armor,protosythesis=protosynthesis,"
    "rivaly=rivalry,sheild-dust=shield-dust,strench=stench,study=sturdy,truaunt=truant,"
    "unburnden=unburden,pom-pom-style=dancer,qurky=quirky,bashul=bashful")
_ITEM_ALIASES = _kv("silverpowder=silver-powder,berry=oran-berry,gold-berry=sitrus-berry")
_MOVE_ALIASES = _kv(
    "bubblebeam=bubble-beam,doubleslap=double-slap,faint-attack=feint-attack,"
    "hi-jump-kick=high-jump-kick,smellingsalt=smelling-salts,vise-grip=vice-grip,"
    "eneavor=endeavor,pin-missle=pin-missile,posion-jab=poison-jab,rock-pollish=rock-polish,"
    "stuggle-bug=struggle-bug,withdrawl=withdraw")
_STAT_MAP = _kv(
    "hp=hp,at=attack,atk=attack,attack=attack,df=defense,def=defense,defense=defense,"
    "sa=sp_atk,spa=sp_atk,sp_atk=sp_atk,sd=sp_def,spd=sp_def,sp_def=sp_def,"
    "sp=speed,spe=speed,speed=speed")
_EMPTY = frozenset({"", "none", "(none)", "no item", "(no item)", "no move", "(no move)", "-"})
_CLASSES = tuple(sorted({
    *(f"{p}{c}" for p in ("", "Team ") for c in _csv(
        "Rocket Executive,Rocket Boss,Rocket Grunt,Galactic Commander,Galactic Boss,Galactic Grunt,"
        "Magma Leader,Magma Admin,Magma Grunt,Aqua Leader,Aqua Admin,Aqua Grunt,Plasma Grunt,"
        "Flare Grunt,Skull Grunt")),
    *(f"{p} {r}" for p in ("Pokémon", "Pokemon", "PKMN") for r in ("Trainer", "Breeder", "Ranger")),
    *_csv(
        "Gym Leader,Elite Four,Trial Captain,Team Plasma Boss,Team Flare Boss,Team Flare Admin,"
        "Team Flare Scientist,Team Skull Boss,Team Skull Admin,Team Yell Grunt,Team Star Boss,"
        "Team Star Grunt,Aether Foundation Employee,Aether Employee,Ace Trainer,Cool Trainer,"
        "Cooltrainer,Bug Catcher,Super Nerd,Bird Keeper,Cue Ball,Black Belt,Battle Girl,Hex Maniac,"
        "Aroma Lady,Parasol Lady,Dragon Tamer,Ruin Maniac,Ninja Boy,Kimono Girl,Nursery Aide,"
        "Rising Star,Furisode Girl,Roller Skater,Punk Guy,Punk Girl,School Kid,Schoolkid,"
        "Young Couple,Old Couple,Sr. and Jr.,Sis & Bro,Rich Boy,Depot Agent,Youngster,Champion,"
        "Leader,Kahuna,Captain,Rival,Lass,Hiker,Camper,Picnicker,Swimmer,Psychic,Scientist,"
        "Engineer,Burglar,Juggler,Tamer,Biker,Roughneck,Fisherman,Sailor,Gentleman,Socialite,Lady,"
        "Beauty,Veteran,Collector,Tuber,Twins,Triathlete,Guitarist,Kindler,Expert,Boarder,Skier,"
        "Sage,Medium,Firebreather,Officer,Policeman,Waiter,Waitress,Worker,Clown,Jogger,Idol,"
        "Artist,Painter,Rancher,Cowgirl,PI,Maid,Backpacker,Clerk,Dancer,Doctor,Harlequin,Hoopster,"
        "Infielder,Janitor,Linebacker,Musician,Nurse,Pilot,Smasher,Striker,Baker,Chef,Gardener,"
        "Tourist,Butler,Bellhop,Sightseer,Gym Trainer,Trial Guide,Youth Athlete,Office Worker,"
        "Preschooler,Schoolboy,Schoolgirl,Sky Trainer,Golf Buddies,Karate Family,Plasma Shadow,"
        "A Grunt,M Grunt,Team Star,Pokefan,Pokéfan,Teacher,Jr Trainer,Jr. Trainer"),
}, key=len, reverse=True))
_NATURES = frozenset(_csv(
    "hardy,lonely,brave,adamant,naughty,bold,docile,relaxed,impish,lax,timid,hasty,serious,jolly,"
    "naive,modest,mild,quiet,bashful,rash,calm,gentle,sassy,careful,quirky"))
_STARTERS = frozenset(_csv(
    "bulbasaur,charmander,squirtle,chikorita,cyndaquil,totodile,treecko,torchic,mudkip,turtwig,"
    "chimchar,piplup,snivy,tepig,oshawott,chespin,fennekin,froakie,rowlet,rowlett,litten,"
    "popplio,grookey,scorbunny,sobble,sprigatito,fuecoco,quaxly"))
_OPP_VER = _kv(
    "black=white,white=black,black-2=w2,white-2=b2,omega-ruby=as,alpha-sapphire=or,"
    "sun=moon,moon=sun,ultra-sun=um,ultra-moon=us,sword=shield,shield=sword")
_REMATCH = ("rematch", "post-game", "postgame", "post game", "pwt",
            "champion tournament", "champion-tournament", "battle tree", "-aat", " aat ")
_GEN_MV = ((1, "whirlpool", "whirlwind"), (5, "eerie-impulse", "imprison"),
           (7, "freezing-glare", "glare"), (7, "dynamax-cannon", "dynamic-punch"),
           (8, "stone-axe", "stone-edge"))
_BARE_KEY, _PUNCT = re.compile(r"^[A-Za-z0-9_-]+$"), re.compile(r"['’`.,:!?()\[\]%\"“”]")
_SEP, _NON_SLUG, _HYP = re.compile(r"[\s_/&]+"), re.compile(r"[^a-z0-9-]+"), re.compile(r"-{2,}")
_STR = r'"(?:\\.|[^"\\])*(?:"|\Z)'
_COMMENT = re.compile(rf"({_STR})|//[^\n]*|/\*.*?(?:\*/|\Z)", re.DOTALL)
_COMMA = re.compile(rf"({_STR})|,(?=\s*[}}\]])")
_TAG = re.compile(
    r"(?:\s*\|\s*(?:\(\d+\)\s*)?(?:Plat|Platinum|Pearl/Diamond|DP|Diamond|Pearl|HGSS"
    r"|Ruby/Sapphire|Em|Emerald|RS|FRLG|B2W2|BW|Black|White|B2|W2|XY|ORAS|OR|AS|USUM|SM"
    r"|Sun|Moon|US|UM|SWSH|SS|Sword|Shield|BDSP|ScaVio|SV|Red/Blue|Yellow|Gold/Silver"
    r"|Crystal|Ruby|Sapphire)|\s+ScaVio)(?:\s*\([^)]*\))?\s*$", re.I)

def slugify_identifier(name: str) -> str:
    t = "".join(c for c in unicodedata.normalize("NFKD", name) if unicodedata.category(c) != "Mn")
    t = _SEP.sub("-", _PUNCT.sub("", t.strip().lower()))
    return _HYP.sub("-", _NON_SLUG.sub("", t)).strip("-")

def slugify_pokemon(name: str) -> str:
    s = slugify_identifier(name.strip().replace("♂", "-m").replace("♀", "-f"))
    return _POKEMON_FORM_ALIASES.get(s, s)

def _extract_json(raw_text: str) -> dict[str, Any]:
    if not (s_txt := raw_text.lstrip("\ufeff").strip()):
        raise ValueError("Kingler Calc input is empty")
    txt = _COMMENT.sub(lambda m: m.group(1) or "", s_txt)
    s, e = txt.find("{"), txt.rfind("}")
    if s == -1 or e <= s:
        raise ValueError("Could not locate a JSON object in Kingler Calc input")
    if (pfx := txt[:s].strip()) and "=" not in pfx:
        raise ValueError(f"Unexpected prefix before JSON object: {pfx!r}")
    if (sfx := txt[e + 1 :].strip()) and sfx != ";":
        raise ValueError(f"Unexpected trailing content after JSON object: {sfx!r}")
    obj = json.loads(_COMMA.sub(lambda m: m.group(1) or "", txt[s : e + 1]))
    if not isinstance(obj, dict):
        raise ValueError("Kingler Calc root JSON value must be an object")
    return obj

def _opt(val: Any) -> str | None:
    return (slugify_identifier(val) or None
            if isinstance(val, str) and val.strip().lower() not in _EMPTY else None)

def _spread(raw: Any, *, dv: bool = False) -> StatSpread | None:
    if not isinstance(raw, dict):
        return None
    out: dict[str, int] = {}
    for rk, val in raw.items():
        if val is not None:
            k = str(rk).strip().lower()
            if dv and k in {"sa", "spa", "sp_atk", "sl", "spc"}:
                out["sp_atk"] = out["sp_def"] = min(31, max(0, int(val) * 2))
            elif k in _STAT_MAP:
                out[_STAT_MAP[k]] = min(31, max(0, int(val) * 2)) if dv else int(val)
    if dv and ("sp_atk" in out) != ("sp_def" in out):
        out["sp_atk"] = out["sp_def"] = out.get("sp_atk") or out["sp_def"]
    return StatSpread(**out) if out else None

def _clean_lbl(label: str) -> str:
    if "|" not in (cl := _TAG.sub("", label.strip()).strip()):
        return cl
    p = [x.strip() for x in cl.split("|") if x.strip()]
    return f"{p[0]} ({', '.join(p[1:])})" if len(p) > 1 else (p[0] if p else cl)

def _moves(raw: Any, *, gen: int | None = None, pid: str | None = None) -> list[str]:
    if not isinstance(raw, list):
        return []
    slugs: list[str] = []
    for mv in raw:
        if isinstance(mv, str) and (low := mv.strip().lower()) not in _EMPTY and low != "lonely":
            n = slugify_identifier(low)
            s = "hidden-power" if n.startswith("hidden-power-") and n[13:].isalpha() else (
                _MOVE_ALIASES.get(n, n))
            s = next((d for mg, src, d in _GEN_MV if gen is not None and gen <= mg and s == src), s)
            if s and s != "no-move":
                slugs.append(s)
    if gen == 2 and pid == "seaking" and slugs == [
        "fury-attack", "aqua-ring", "flail", "water-pulse"
    ]:
        return ["supersonic", "horn-attack", "flail", "fury-attack"]
    return slugs

def _split_lbl(label: str) -> tuple[str, str]:
    cl, low = (c := _clean_lbl(label)), c.lower()
    for pfx in _CLASSES:
        if (low.startswith(pfx.lower()) and len(cl) > len(pfx) and cl[len(pfx)].isspace()
                and (rem := cl[len(pfx) :].strip())):
            return (pfx, cl if rem[0].isdigit() else rem)
    return ("", cl)

def _mon(sp: str | None, sd: dict[str, Any], *, gen: int | None = None) -> TrainerPokemon:
    raw_sp = sp or sd.get("pokemon_id") or sd.get("species") or sd.get("pokemon")
    if not isinstance(raw_sp, str) or not raw_sp.strip():
        raise ValueError(f"Missing Pokémon species in trainer set: {sd!r}")
    pid, ab_r, nat_r = slugify_pokemon(raw_sp), _opt(sd.get("ability")), _opt(sd.get("nature"))
    if ab_r and nat_r and ab_r in _NATURES and nat_r not in _NATURES:
        ab_r, nat_r = nat_r, ab_r
    ab = None if (gen and gen <= 2) else (_ABILITY_ALIASES.get(ab_r, ab_r) if ab_r else None)
    ab = "levitate" if gen and gen <= 6 and pid == "gengar" and ab == "cursed-body" else ab
    raw_it = sd.get("held_item") or sd.get("item")
    if nat_r in ("neutral", "leftovers"):
        raw_it, nat_r = raw_it or ("leftovers" if nat_r == "leftovers" else None), None
    nat = _ABILITY_ALIASES.get(nat_r, nat_r) if nat_r and (not gen or gen > 2) else None
    if it := _opt(raw_it):
        it = _ITEM_ALIASES.get(it, it)
        it = f"{it}--held" if it.endswith("ium-z") and not it.endswith("--held") else it
    return TrainerPokemon(
        pokemon_id=pid, level=min(100, max(1, int(sd.get("level") or 1))),
        ability=ab, held_item=None if gen == 1 else it,
        moves=_moves(sd.get("moves"), gen=gen, pid=pid), nature=nat,
        ivs=_spread(sd.get("ivs")) or _spread(sd.get("dvs"), dv=True), evs=_spread(sd.get("evs")))

def _uniq(used: set[str], src: str) -> str:
    base, n = slugify_identifier(src) or "trainer", 2
    slug = base
    while slug in used:
        slug, n = f"{base}-{n}", n + 1
    used.add(slug)
    return slug

def _sort_idx(raw: Any) -> int | None:
    if isinstance(raw, int) and not isinstance(raw, bool):
        return raw
    return int(raw.strip()) if isinstance(raw, str) and raw.strip().isdigit() else None

def _drop(label: str, ver: str | None) -> bool:
    if not ver:
        return False
    low, v = label.strip().lower(), ver.strip().lower()
    if v in ("ruby", "sapphire"):
        return low.startswith("aqua " if v == "ruby" else "magma ") or (
            ("archie" if v == "ruby" else "maxie") in low)
    if v in ("scarlet", "violet"):
        return ("ai turo" if v == "scarlet" else "ai sada") in low
    return bool((opp := _OPP_VER.get(v)) and re.search(rf"\|\s*{opp}(?:\s*\([^)]*\))?\s*$", low))

@dataclass(slots=True)
class ParsedKinglerTrainer:
    slug: str
    raw_labels: list[str]
    trainer: TrainerPatchToml
    sort_index: int | None
    raw_location: str | None

def _raw_loc(sd: dict[str, Any], label: str) -> str | None:
    for k in ("index", "location"):
        if isinstance(v := sd.get(k), str) and (s := v.strip()) and (
            k == "location" or not s.isdigit()
        ):
            return s
    p = [x.strip() for x in label.split("|") if x.strip()]
    return p[-2] if (len(p) >= 3 and p[-2].lower() not in _STARTERS
                     and "rematch" not in p[-2].lower()) else None

def parse_kingler_detailed(
    raw_text: str, *, generation: int | None = None, version: str | None = None
) -> list[ParsedKinglerTrainer]:
    """Parse trainer-keyed JSON or species-keyed Kingler SETDEX with metadata."""
    root, used = _extract_json(raw_text), set[str]()
    if any(
        isinstance(v, dict) and (isinstance(v.get("party"), list) or isinstance(v.get("name"), str))
        for v in root.values()
    ):
        keyed: list[ParsedKinglerTrainer] = []
        for rk, e in root.items():
            if not isinstance(e, dict) or not isinstance(party := e.get("party", []), list):
                raise ValueError(f"Invalid trainer entry for {rk!r}")
            if _drop(slug := _uniq(used, rk), version):
                continue
            rn = str(e.get("name") or rk).strip()
            tc, name = (str(e["trainer_class"]).strip(), rn) if e.get(
                "trainer_class") is not None else _split_lbl(rn)
            bf = e.get("battle_format")
            fmt: BattleFormat = bf if bf in ("singles", "doubles", "multi") else (
                "doubles" if e.get("isDouble") else "singles")
            keyed.append(ParsedKinglerTrainer(slug, [slug], TrainerPatchToml(
                name=name, trainer_class=tc, location_id=(lid := _opt(e.get("location_id"))),
                battle_format=fmt, is_boss=bool(e.get("is_boss", False)),
                boss_order=e.get("boss_order"), badge_number=e.get("badge_number"),
                level_cap=e.get("level_cap"), specialty_type=_opt(e.get("specialty_type")),
                notes=e.get("notes"), party=[_mon(None, m, gen=generation) for m in party]),
                None, lid))
        return keyed

    grouped: dict[str, list[tuple[Any, ...]]] = {}
    seq = count()
    for sp, tmap in root.items():
        if isinstance(tmap, dict):
            for lbl, sd in tmap.items():
                if isinstance(sd, dict) and not _drop(lbl, version):
                    if (idx := _sort_idx(sd.get("index"))) is None:
                        idx = _sort_idx(sd.get("split"))
                    grouped.setdefault(_clean_lbl(lbl), []).append((
                        (0, idx) if idx is not None else (1, next(seq)),
                        _mon(sp, sd, gen=generation), bool(sd.get("isDouble")),
                        idx, _raw_loc(sd, lbl), lbl))
    res = [ParsedKinglerTrainer(_uniq(used, lbl), [e[5] for e in entries], TrainerPatchToml(
        name=(tn := _split_lbl(lbl))[1], trainer_class=tn[0],
        battle_format="doubles" if any(e[2] for e in entries) else "singles",
        party=[e[1] for e in entries]), next((e[3] for e in entries if e[3] is not None), None),
        next((e[4] for e in entries if e[4] is not None), None))
        for lbl, entries in grouped.items() if not entries.sort(key=lambda x: x[0])]
    return sorted(res, key=lambda r: (0, r.sort_index) if r.sort_index is not None else (1, 0))

def reconcile_with_bosses(
    detailed: list[ParsedKinglerTrainer], bosses: dict[str, Any]
) -> tuple[dict[str, TrainerPatchToml], dict[str, str]]:
    """Filter duplicate boss/story trainers already defined in `bosses.toml`."""
    boss_recs = [(bs, Counter((p["pokemon_id"], int(p["level"])) for p in bv.get("party", [])),
        Counter(p["pokemon_id"] for p in bv.get("party", [])),
        slugify_identifier(str(bv.get("name") or bs)),
        set(bs.replace("rowlett", "rowlet").split("-"))) for bs, bv in bosses.items()]
    out, remap = {}, {}
    for item in detailed:
        if (slug := item.slug) in bosses:
            remap[slug] = slug
            continue
        joined = (slug + " " + " ".join(item.raw_labels)).lower()
        if "partner" not in joined and not any(w in joined for w in _REMATCH):
            party, k_tok = item.trainer.party, set(slug.replace("rowlett", "rowlet").split("-"))
            k_ex = Counter((p.pokemon_id, p.level) for p in party)
            k_sp, k_max = Counter(p.pokemon_id for p in party), max(
                (p.level for p in party), default=0)
            matched = next((
                bs for bs, b_ex, _, bn, bt in boss_recs if k_ex == b_ex and (
                    len(party) != 1 or (bn and bn in slug)
                    or bool(bt & k_tok - {"1", "2", "3"}) or ("rival" in bt and "rival" in k_tok))
            ), None) or next((
                bs for bs, b_ex, b_sp, bn, bt in boss_recs
                if (ml := min(len(party), sum(b_sp.values())))
                and sum((k_sp & b_sp).values()) >= max(1, ml - 1)
                and abs(k_max - max((lv for _, lv in b_ex), default=0)) <= 4 and (
                    (bn and bn in slug) or any(p in k_tok for p in bn.split("-") if len(p) >= 3)
                    or ("rival" in bt and "rival" in k_tok)
                    or ("champion" in bt and ("champ" in k_tok or "champion" in k_tok))
                    or (bs == "leader-striaton" and slug.startswith(
                        ("leader-cilan", "leader-chili", "leader-cress")))
                    or (bs.startswith("totem-") and slug.startswith(("totem-", "trial-")))
                    or (bs.startswith("titan-") and "titan" in slug)
                    or item.raw_labels[0].strip().startswith(("!", "???")))), None)
            if matched is not None:
                remap[slug] = matched
                continue
        out[slug] = item.trainer
    return out, remap

def parse_kingler_setdex(
    raw_text: str, *, generation: int | None = None, version: str | None = None
) -> dict[str, TrainerPatchToml]:
    used: set[str] = set()
    return {_uniq(used, it.slug): it.trainer
            for it in parse_kingler_detailed(raw_text, generation=generation, version=version)}

def _tstr(val: str) -> str: return json.dumps(val, ensure_ascii=False).replace("\x7f", "\\u007f")

def _tval(v: Any) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, list):
        return f"[{', '.join(_tstr(x) for x in v)}]"
    if isinstance(v, StatSpread):
        return "{ " + ", ".join(f"{f} = {getattr(v, f)}" for f in (
            "hp", "attack", "defense", "sp_atk", "sp_def", "speed")) + " }"
    return _tstr(v) if isinstance(v, str) else str(v)

def export_trainers_toml(trainers: dict[str, TrainerPatchToml]) -> str:
    blocks: list[str] = []
    for tid in sorted(trainers):
        tr, k = trainers[tid], tid if _BARE_KEY.match(tid) else _tstr(tid)
        lines = [f"[{k}]"] + [f"{f} = {_tval(v)}" for f in (
            "name", "trainer_class", "location_id", "battle_format", "is_boss",
            "boss_order", "badge_number", "level_cap", "specialty_type", "notes")
            if (v := getattr(tr, f)) is not None and not (f == "trainer_class" and v == "")
            and not (f == "is_boss" and not v) and not (f == "battle_format" and v == "singles")
        ] + ([] if tr.party else ["party = []"])
        for m in tr.party:
            lines += ["", f"[[{k}.party]]"] + [f"{f} = {_tval(v)}" for f in (
                "pokemon_id", "level", "ability", "held_item", "nature", "moves", "ivs", "evs")
                if (v := getattr(m, f)) is not None and v != []]
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks) + "\n" if blocks else ""

def import_kingler_file(
    input_path: Path, output_path: Path,
    *, generation: int | None = None, version: str | None = None,
) -> dict[str, TrainerPatchToml]:
    trainers = parse_kingler_setdex(
        input_path.read_text(encoding="utf-8-sig"), generation=generation, version=version)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(export_trainers_toml(trainers), encoding="utf-8")
    return trainers
