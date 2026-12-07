"""Kingler Calc (VanillaNuzlockeCalc / Showdown SETDEX) trainer importer and TOML exporter."""

from __future__ import annotations

import json
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from catchem.models.bundle import BattleFormat, StatSpread, TrainerPokemon
from catchem.models.toml_schema import TrainerPatchToml

# Default species slugs whose default form in PokeAPI pokemon.csv carries a form suffix.
# Derived from resources/data/pokeapi_v2_csv/pokemon.csv + pokemon_species.csv.
_DEFAULT_FORM_SLUGS: dict[str, str] = {
    "deoxys": "deoxys-normal",
    "wormadam": "wormadam-plant",
    "giratina": "giratina-altered",
    "shaymin": "shaymin-land",
    "basculin": "basculin-red-striped",
    "darmanitan": "darmanitan-standard",
    "tornadus": "tornadus-incarnate",
    "thundurus": "thundurus-incarnate",
    "landorus": "landorus-incarnate",
    "keldeo": "keldeo-ordinary",
    "meloetta": "meloetta-aria",
    "meowstic": "meowstic-male",
    "aegislash": "aegislash-shield",
    "pumpkaboo": "pumpkaboo-average",
    "gourgeist": "gourgeist-average",
    "zygarde": "zygarde-50",
    "oricorio": "oricorio-baile",
    "lycanroc": "lycanroc-midday",
    "wishiwashi": "wishiwashi-solo",
    "minior": "minior-red-meteor",
    "mimikyu": "mimikyu-disguised",
    "toxtricity": "toxtricity-amped",
    "eiscue": "eiscue-ice",
    "indeedee": "indeedee-male",
    "morpeko": "morpeko-full-belly",
    "urshifu": "urshifu-single-strike",
    "basculegion": "basculegion-male",
    "enamorus": "enamorus-incarnate",
    "oinkologne": "oinkologne-male",
    "maushold": "maushold-family-of-four",
    "squawkabilly": "squawkabilly-green-plumage",
    "palafin": "palafin-zero",
    "tatsugiri": "tatsugiri-curly",
    "dudunsparce": "dudunsparce-two-segment",
}

# Showdown/Kingler Calc form slugs that differ from PokeAPI pokemon.csv identifiers.
_POKEMON_FORM_ALIASES: dict[str, str] = {
    **_DEFAULT_FORM_SLUGS,
    "meowstic-m": "meowstic-male",
    "meowstic-f": "meowstic-female",
    "indeedee-m": "indeedee-male",
    "indeedee-f": "indeedee-female",
    "basculegion-m": "basculegion-male",
    "basculegion-f": "basculegion-female",
    "oinkologne-m": "oinkologne-male",
    "oinkologne-f": "oinkologne-female",
    "darmanitan-galar": "darmanitan-galar-standard",
    "necrozma-dusk-mane": "necrozma-dusk",
    "necrozma-dawn-wings": "necrozma-dawn",
    "calyrex-ice-rider": "calyrex-ice",
    "calyrex-shadow-rider": "calyrex-shadow",
    "tauros-paldea-combat": "tauros-paldea-combat-breed",
    "tauros-paldea-blaze": "tauros-paldea-blaze-breed",
    "tauros-paldea-aqua": "tauros-paldea-aqua-breed",
    "basculin-red": "basculin-red-striped",
    "basculin-blue": "basculin-blue-striped",
    "dudunsparce-three-segement": "dudunsparce-three-segment",
    "tallow": "taillow",
    "tauros-paldea-fire": "tauros-paldea-blaze-breed",
    "segin-starmobile": "revavroom",
    "schedar-starmobile": "revavroom",
    "navi-starmobile": "revavroom",
    "ruchbah-starmobile": "revavroom",
    "caph-starmobile": "revavroom",
}

_ABILITY_ALIASES: dict[str, str] = {
    "beserk": "berserk",
    "cloud-none": "cloud-nine",
    "defeatiest": "defeatist",
    "earky-bird": "early-bird",
    "lightningrod": "lightning-rod",
    "poision-point": "poison-point",
    "posion-point": "poison-point",
    "posion-touch": "poison-touch",
    "prisim-armor": "prism-armor",
    "protosythesis": "protosynthesis",
    "rivaly": "rivalry",
    "sheild-dust": "shield-dust",
    "strench": "stench",
    "study": "sturdy",
    "truaunt": "truant",
    "unburnden": "unburden",
    "pom-pom-style": "dancer",
    "qurky": "quirky",
    "bashul": "bashful",
}

_ITEM_ALIASES: dict[str, str] = {
    "silverpowder": "silver-powder",
    "berry": "oran-berry",
    "gold-berry": "sitrus-berry",
}

_MOVE_ALIASES: dict[str, str] = {
    "bubblebeam": "bubble-beam",
    "doubleslap": "double-slap",
    "faint-attack": "feint-attack",
    "hi-jump-kick": "high-jump-kick",
    "smellingsalt": "smelling-salts",
    "vise-grip": "vice-grip",
    "eneavor": "endeavor",
    "pin-missle": "pin-missile",
    "posion-jab": "poison-jab",
    "rock-pollish": "rock-polish",
    "stuggle-bug": "struggle-bug",
    "withdrawl": "withdraw",
}
_STAT_ALIASES: dict[str, tuple[str, ...]] = {
    "hp": ("hp",),
    "attack": ("at", "atk", "attack"),
    "defense": ("df", "def", "defense"),
    "sp_atk": ("sa", "spa", "sp_atk"),
    "sp_def": ("sd", "spd", "sp_def"),
    "speed": ("sp", "spe", "speed"),
}
_STAT_KEY_MAP = {alias: field for field, aliases in _STAT_ALIASES.items() for alias in aliases}

_EMPTY_SENTINELS = {"", "none", "(none)", "no item", "(no item)", "no move", "(no move)", "-"}


def _split_words(text: str) -> list[str]:
    return [" ".join(part.split()) for part in text.split(",")]


# Sorted by length descending so multi-word classes match before single-word ones.
_TRAINER_CLASS_PREFIXES: tuple[str, ...] = tuple(
    sorted(
        set(
            _split_words(
                """
    Gym Leader, Elite Four, Trial Captain, Team Rocket Executive, Team Rocket Boss,
    Team Rocket Grunt, Team Galactic Commander, Team Galactic Boss, Team Galactic
    Grunt, Team Magma Leader, Team Magma Admin, Team Magma Grunt, Team Aqua Leader,
    Team Aqua Admin, Team Aqua Grunt, Team Plasma Boss, Team Plasma Grunt, Team
    Flare Boss, Team Flare Admin, Team Flare Scientist, Team Flare Grunt, Team Skull
    Boss, Team Skull Admin, Team Skull Grunt, Team Yell Grunt, Team Star Boss, Team
    Star Grunt, Aether Foundation Employee, Aether Employee, Rocket Executive,
    Rocket Boss, Rocket Grunt, Galactic Commander, Galactic Boss, Galactic Grunt,
    Magma Leader, Magma Admin, Magma Grunt, Aqua Leader, Aqua Admin, Aqua Grunt,
    Plasma Grunt, Flare Grunt, Skull Grunt, Pokémon Trainer, Pokemon Trainer, PKMN
    Trainer, Pokémon Breeder, Pokemon Breeder, PKMN Breeder, Pokémon Ranger, Pokemon
    Ranger, PKMN Ranger, Ace Trainer, Cool Trainer, Cooltrainer, Bug Catcher, Super
    Nerd, Bird Keeper, Cue Ball, Black Belt, Battle Girl, Hex Maniac, Aroma Lady,
    Parasol Lady, Dragon Tamer, Ruin Maniac, Ninja Boy, Kimono Girl, Nursery Aide,
    Rising Star, Furisode Girl, Roller Skater, Punk Guy, Punk Girl, School Kid,
    Schoolkid, Young Couple, Old Couple, Sr. and Jr., Sis & Bro, Rich Boy, Depot
    Agent, Youngster, Champion, Leader, Kahuna, Captain, Rival, Lass, Hiker, Camper,
    Picnicker, Swimmer, Psychic, Scientist, Engineer, Burglar, Juggler, Tamer,
    Biker, Roughneck, Fisherman, Sailor, Gentleman, Socialite, Lady, Beauty,
    Veteran, Collector, Tuber, Twins, Triathlete, Guitarist, Kindler, Expert,
    Boarder, Skier, Sage, Medium, Firebreather, Officer, Policeman, Waiter,
    Waitress, Worker, Clown, Jogger, Idol, Artist, Painter, Rancher, Cowgirl, PI,
    Maid, Backpacker, Clerk, Dancer, Doctor, Harlequin, Hoopster, Infielder,
    Janitor, Linebacker, Musician, Nurse, Pilot, Smasher, Striker, Baker, Chef,
    Gardener, Tourist, Butler, Bellhop, Sightseer, Gym Trainer, Trial Guide,
    Youth Athlete, Office Worker, Preschooler, Schoolboy, Schoolgirl, Sky Trainer,
    Golf Buddies, Karate Family, Bellhop, Depot Agent, Plasma Shadow, Star Grunt,
    A Grunt, M Grunt, Aqua Grunt, Magma Grunt, Team Star, Pokefan, Pokéfan, Teacher,
    Jr Trainer, Jr. Trainer
"""
            )
        ),
        key=len,
        reverse=True,
    )
)

_KNOWN_NATURES = frozenset(
    _split_words(
        """
    hardy, lonely, brave, adamant, naughty, bold, docile, relaxed, impish, lax,
    timid, hasty, serious, jolly, naive, modest, mild, quiet, bashful, rash, calm,
    gentle, sassy, careful, quirky
"""
    )
)

_BARE_TOML_KEY_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_STRIP_PUNCT_RE = re.compile(r"['’`.,:!?()\[\]%\"“”]")
_SEPARATOR_RE = re.compile(r"[\s_/&]+")
_NON_SLUG_RE = re.compile(r"[^a-z0-9-]+")
_MULTI_HYPHEN_RE = re.compile(r"-{2,}")
_STRING_RE = r'"(?:\\.|[^"\\])*(?:"|\Z)'
_COMMENT_RE = re.compile(rf"({_STRING_RE})|//[^\n]*|/\*.*?(?:\*/|\Z)", re.DOTALL)
_TRAILING_COMMA_RE = re.compile(rf"({_STRING_RE})|,(?=\s*[}}\]])")
_TRAILING_GAME_TAG_RE = re.compile(
    r"(?:\s*\|\s*(?:\(\d+\)\s*)?(?:Plat|Platinum|Pearl/Diamond|DP|Diamond|Pearl|HGSS"
    r"|Ruby/Sapphire|Em|Emerald|RS|FRLG|B2W2|BW|Black|White|B2|W2|XY|ORAS|OR|AS"
    r"|USUM|SM|Sun|Moon|US|UM|SWSH|SS|Sword|Shield|BDSP|ScaVio|SV"
    r"|Red/Blue|Yellow|Gold/Silver|Crystal|Ruby|Sapphire)"
    r"|\s+ScaVio)(?:\s*\([^)]*\))?\s*$",
    re.IGNORECASE,
)


def slugify_identifier(name: str) -> str:
    """Normalize a move, ability, item, nature, or trainer name to a lowercase hyphenated slug."""
    normalized = unicodedata.normalize("NFKD", name)
    text = "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn")
    text = _STRIP_PUNCT_RE.sub("", text.strip().lower())
    text = _SEPARATOR_RE.sub("-", text)
    text = _MULTI_HYPHEN_RE.sub("-", _NON_SLUG_RE.sub("", text))
    return text.strip("-")


def slugify_pokemon(name: str) -> str:
    """Normalize a Showdown/Kingler Pokémon name to a PokeAPI pokemon.csv slug."""
    slug = slugify_identifier(name.strip().replace("♂", "-m").replace("♀", "-f"))
    return _POKEMON_FORM_ALIASES.get(slug, slug)


def _strip_js_comments(text: str) -> str:
    """Remove // and /* */ comments outside double-quoted JSON strings."""
    return _COMMENT_RE.sub(lambda m: m.group(1) or "", text)


def _strip_trailing_commas(text: str) -> str:
    """Remove trailing commas immediately preceding '}' or ']' outside string literals."""
    return _TRAILING_COMMA_RE.sub(lambda m: m.group(1) or "", text)


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    """Parse pure JSON or a JS SETDEX assignment (`var SETDEX_... = { ... };`)."""
    stripped = raw_text.lstrip("\ufeff").strip()
    if not stripped:
        raise ValueError("Kingler Calc input is empty")

    if stripped.startswith("{"):  # fast path for valid pure JSON
        try:
            loaded = json.loads(stripped)
            if isinstance(loaded, dict):
                return loaded
        except json.JSONDecodeError:
            pass

    text = _strip_js_comments(stripped)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise ValueError("Could not locate a JSON object in Kingler Calc input")

    prefix = text[:start].strip()
    if prefix and "=" not in prefix:
        raise ValueError(f"Unexpected prefix before JSON object: {prefix!r}")
    suffix = text[end + 1 :].strip()
    if suffix and suffix != ";":
        raise ValueError(f"Unexpected trailing content after JSON object: {suffix!r}")

    loaded = json.loads(_strip_trailing_commas(text[start : end + 1]))
    if not isinstance(loaded, dict):
        raise ValueError("Kingler Calc root JSON value must be an object")
    return loaded


def _clean_optional_slug(value: Any) -> str | None:
    """Convert an optional Showdown string field to a slug, or None if blank/empty sentinel."""
    if not isinstance(value, str) or value.strip().lower() in _EMPTY_SENTINELS:
        return None
    return slugify_identifier(value) or None


def _parse_stat_spread(raw_spread: Any) -> StatSpread | None:
    """Map Showdown/Kingler stat keys (hp/at/df/sa/sd/sp or full names) into StatSpread."""
    if not isinstance(raw_spread, dict):
        return None
    mapped = {
        _STAT_KEY_MAP[key]: int(val)
        for raw_key, val in raw_spread.items()
        if val is not None and (key := str(raw_key).strip().lower()) in _STAT_KEY_MAP
    }
    return StatSpread(**mapped) if mapped else None


def _parse_dv_spread(raw_dvs: Any) -> StatSpread | None:
    """Parse Gen 1/2 DVs (0..15) into 0..31 StatSpread."""
    if not isinstance(raw_dvs, dict):
        return None
    dvs: dict[str, int] = {}
    for raw_key, val in raw_dvs.items():
        if val is None:
            continue
        key = str(raw_key).strip().lower()
        dv_val = int(val)
        scaled = min(31, max(0, dv_val * 2))
        if key in {"hp", "at", "atk", "attack"}:
            dvs["hp" if key == "hp" else "attack"] = scaled
        elif key in {"df", "def", "defense"}:
            dvs["defense"] = scaled
        elif key in {"sa", "spa", "sp_atk", "sl", "spc"}:
            dvs["sp_atk"] = scaled
            dvs["sp_def"] = scaled
        elif key in {"sd", "spd", "sp_def"}:
            dvs["sp_def"] = scaled
        elif key in {"sp", "spe", "speed"}:
            dvs["speed"] = scaled
    if "sp_atk" in dvs and "sp_def" not in dvs:
        dvs["sp_def"] = dvs["sp_atk"]
    elif "sp_def" in dvs and "sp_atk" not in dvs:
        dvs["sp_atk"] = dvs["sp_def"]
    mapped = {
        field: dvs[field]
        for field in ("hp", "attack", "defense", "sp_atk", "sp_def", "speed")
        if field in dvs
    }
    return StatSpread(**mapped) if mapped else None


def _clean_trainer_label(label: str) -> str:
    """Strip trailing Kingler game tags (e.g. ' | Plat (1)') and normalize pipe qualifiers."""
    cleaned = _TRAILING_GAME_TAG_RE.sub("", label.strip()).strip()
    if "|" in cleaned:
        parts = [part.strip() for part in cleaned.split("|") if part.strip()]
        if len(parts) >= 2:
            cleaned = f"{parts[0]} ({', '.join(parts[1:])})"
        elif parts:
            cleaned = parts[0]
    return cleaned


def _parse_moves(raw_moves: Any, *, generation: int | None = None, pokemon_id: str | None = None) -> list[str]:
    """Normalize a list of Showdown move names to PokeAPI move slugs."""
    if not isinstance(raw_moves, list):
        return []
    slugs: list[str] = []
    for move in raw_moves:
        if not isinstance(move, str):
            continue
        lowered = move.strip().lower()
        if lowered in _EMPTY_SENTINELS or lowered == "lonely":
            continue
        norm = slugify_identifier(lowered)
        if re.match(r"^hidden-power-[a-z]+$", norm):
            slug = "hidden-power"
        else:
            slug = _MOVE_ALIASES.get(norm, norm)
        
        if generation == 1 and slug == "whirlpool":
            slug = "whirlwind"
        elif generation is not None and generation <= 7 and slug == "freezing-glare":
            slug = "glare"
        elif generation is not None and generation <= 7 and slug == "dynamax-cannon":
            slug = "dynamic-punch"
        elif generation is not None and generation <= 8 and slug == "stone-axe":
            slug = "stone-edge"
        elif generation is not None and generation <= 5 and slug == "eerie-impulse":
            slug = "imprison"

        if slug and slug != "no-move":
            slugs.append(slug)

    if generation == 2 and pokemon_id == "seaking" and slugs == ["fury-attack", "aqua-ring", "flail", "water-pulse"]:
        slugs = ["supersonic", "horn-attack", "flail", "fury-attack"]

    return slugs


def _parse_trainer_label(label: str) -> tuple[str, str]:
    """Split a trainer label into (trainer_class, name) when a known class prefix is present."""
    cleaned = _clean_trainer_label(label)
    lowered = cleaned.lower()
    for prefix in _TRAINER_CLASS_PREFIXES:
        if (
            lowered.startswith(prefix.lower())
            and len(cleaned) > len(prefix)
            and cleaned[len(prefix)].isspace()
        ):
            remainder = cleaned[len(prefix) :].strip()
            if remainder:
                # Keep the class prefix when the remainder starts with a number
                # (e.g. "Rival 2 (Chimchar, R203)" or "Galactic Grunt 1").
                return (prefix, cleaned if remainder[0].isdigit() else remainder)
    return ("", cleaned)


def _build_trainer_pokemon(
    species_or_data: str | None,
    set_data: dict[str, Any],
    *,
    generation: int | None = None,
) -> TrainerPokemon:
    """Construct a validated TrainerPokemon from a Kingler SETDEX or party item dict."""
    raw_species = species_or_data
    if raw_species is None:
        raw_species = (
            set_data.get("pokemon_id") or set_data.get("species") or set_data.get("pokemon")
        )
    if not isinstance(raw_species, str) or not raw_species.strip():
        raise ValueError(f"Missing Pokémon species in trainer set: {set_data!r}")

    pokemon_id = slugify_pokemon(raw_species)
    
    set_copy = dict(set_data)
    ability_raw = _clean_optional_slug(set_copy.get("ability"))
    nature_raw = _clean_optional_slug(set_copy.get("nature"))

    # Auto-repair swapped ability/nature fields (e.g. Kingler Plat.js Infernape rows)
    if ability_raw and nature_raw:
        if ability_raw in _KNOWN_NATURES and nature_raw not in _KNOWN_NATURES:
            ability_raw, nature_raw = nature_raw, ability_raw

    ability = _ABILITY_ALIASES.get(ability_raw, ability_raw) if ability_raw else None
    if generation is not None and generation <= 2:
        ability = None

    if nature_raw == "neutral":
        nature_raw = None
    elif nature_raw == "leftovers":
        if not set_copy.get("item") and not set_copy.get("held_item"):
            set_copy["item"] = "leftovers"
        nature_raw = None
    nature = (
        _ABILITY_ALIASES.get(nature_raw, nature_raw)
        if nature_raw and (generation is None or generation > 2)
        else None
    )

    # Gengar had Levitate prior to Gen 7 (some Kingler Gen 4 sets list Cursed Body)
    if (
        generation is not None
        and generation <= 6
        and pokemon_id == "gengar"
        and ability == "cursed-body"
    ):
        ability = "levitate"

    item_raw = _clean_optional_slug(set_copy.get("held_item") or set_copy.get("item"))
    if item_raw:
        item_raw = _ITEM_ALIASES.get(item_raw, item_raw)
        if item_raw.endswith("ium-z") and not item_raw.endswith("--held"):
            item_raw = f"{item_raw}--held"
    held_item = None if generation == 1 else item_raw

    moves = _parse_moves(set_copy.get("moves"), generation=generation, pokemon_id=pokemon_id)
    ivs = _parse_stat_spread(set_copy.get("ivs")) or _parse_dv_spread(set_copy.get("dvs"))

    raw_lvl = int(set_copy.get("level") or 1)
    level = min(100, max(1, raw_lvl))

    return TrainerPokemon(
        pokemon_id=pokemon_id,
        level=level,
        ability=ability,
        held_item=held_item,
        moves=moves,
        nature=nature,
        ivs=ivs,
        evs=_parse_stat_spread(set_copy.get("evs")),
    )


def _add_trainer(trainers: dict[str, TrainerPatchToml], slug_source: str, **fields: Any) -> None:
    """Insert a trainer under a slug made unique if distinct labels collapse to the same slug."""
    base = slugify_identifier(slug_source) or "trainer"
    slug, suffix = base, 2
    while slug in trainers:
        slug = f"{base}-{suffix}"
        suffix += 1
    trainers[slug] = TrainerPatchToml(**fields)


def _is_trainer_keyed(root: dict[str, Any]) -> bool:
    """Detect trainer-keyed JSON (`{slug: {name: ..., party: [...]}}`) vs species-keyed SETDEX."""
    return any(
        isinstance(v, dict) and (isinstance(v.get("party"), list) or isinstance(v.get("name"), str))
        for v in root.values()
    )


def _parse_trainer_keyed(
    root: dict[str, Any], *, generation: int | None = None
) -> dict[str, TrainerPatchToml]:
    """Parse trainer-keyed JSON into validated TrainerPatchToml entries."""
    trainers: dict[str, TrainerPatchToml] = {}
    for raw_key, entry in root.items():
        if not isinstance(entry, dict):
            raise ValueError(f"Expected object for trainer {raw_key!r}, got {type(entry)}")

        raw_name = str(entry.get("name") or raw_key).strip()
        if entry.get("trainer_class") is not None:
            trainer_class, name = str(entry["trainer_class"]).strip(), raw_name
        else:
            trainer_class, name = _parse_trainer_label(raw_name)

        raw_party = entry.get("party", [])
        if not isinstance(raw_party, list):
            raise ValueError(f"Expected list for trainer {raw_key!r} party")

        battle_format: BattleFormat = "singles"
        if entry.get("battle_format") in ("singles", "doubles", "multi"):
            battle_format = entry["battle_format"]
        elif entry.get("isDouble"):
            battle_format = "doubles"

        _add_trainer(
            trainers,
            raw_key,
            name=name,
            trainer_class=trainer_class,
            location_id=_clean_optional_slug(entry.get("location_id")),
            battle_format=battle_format,
            is_boss=bool(entry.get("is_boss", False)),
            boss_order=entry.get("boss_order"),
            badge_number=entry.get("badge_number"),
            level_cap=entry.get("level_cap"),
            specialty_type=_clean_optional_slug(entry.get("specialty_type")),
            notes=entry.get("notes"),
            party=[_build_trainer_pokemon(None, item, generation=generation) for item in raw_party],
        )
    return trainers


def _parse_sort_index(raw_index: Any) -> int | None:
    """Parse an int or numeric string index (e.g. '420000000032') for party sorting."""
    if isinstance(raw_index, int) and not isinstance(raw_index, bool):
        return raw_index
    if isinstance(raw_index, str) and raw_index.strip().isdigit():
        return int(raw_index.strip())
    return None


def _parse_species_keyed_setdex(
    root: dict[str, Any], *, generation: int | None = None
) -> dict[str, TrainerPatchToml]:
    """Parse species-keyed Showdown/Kingler SETDEX into grouped TrainerPatchToml entries."""
    # label -> [(sort key, mon, is_double)]; indexed sets sort first by index, the rest keep
    # insertion order (sort is stable).
    grouped: dict[str, list[tuple[tuple[int, int], TrainerPokemon, bool]]] = {}
    counter = 0
    for species_name, trainer_map in root.items():
        if not isinstance(trainer_map, dict):
            raise ValueError(
                f"Expected object of trainer sets under species {species_name!r}, "
                f"got {type(trainer_map)}"
            )
        for trainer_label, set_data in trainer_map.items():
            if not isinstance(set_data, dict):
                raise ValueError(
                    f"Expected set object for {species_name!r} / {trainer_label!r}, "
                    f"got {type(set_data)}"
                )
            mon = _build_trainer_pokemon(species_name, set_data, generation=generation)
            index = _parse_sort_index(set_data.get("index"))
            key = (0, index) if index is not None else (1, counter)
            grouped.setdefault(_clean_trainer_label(trainer_label), []).append(
                (key, mon, bool(set_data.get("isDouble")))
            )
            counter += 1

    trainers: dict[str, TrainerPatchToml] = {}
    for label, entries in grouped.items():
        entries.sort(key=lambda item: item[0])
        trainer_class, name = _parse_trainer_label(label)
        _add_trainer(
            trainers,
            label,
            name=name,
            trainer_class=trainer_class,
            battle_format="doubles" if any(e[2] for e in entries) else "singles",
            party=[e[1] for e in entries],
        )
    return trainers


_OPPOSITE_VERSION_TAG_RE: dict[str, re.Pattern[str]] = {
    "black": re.compile(r"\|\s*white(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "white": re.compile(r"\|\s*black(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "black-2": re.compile(r"\|\s*w2(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "white-2": re.compile(r"\|\s*b2(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "omega-ruby": re.compile(r"\|\s*as(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "alpha-sapphire": re.compile(r"\|\s*or(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "sun": re.compile(r"\|\s*moon(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "moon": re.compile(r"\|\s*sun(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "ultra-sun": re.compile(r"\|\s*um(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "ultra-moon": re.compile(r"\|\s*us(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "sword": re.compile(r"\|\s*shield(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
    "shield": re.compile(r"\|\s*sword(?:\s*\([^)]*\))?\s*$", re.IGNORECASE),
}


def _should_drop_label(label: str, version: str | None) -> bool:
    if not version:
        return False
    lowered = label.strip().lower()
    v = version.strip().lower()
    if v == "ruby":
        return lowered.startswith("aqua ") or "archie" in lowered
    if v == "sapphire":
        return lowered.startswith("magma ") or "maxie" in lowered
    if v == "scarlet":
        return "ai turo" in lowered
    if v == "violet":
        return "ai sada" in lowered
    pat = _OPPOSITE_VERSION_TAG_RE.get(v)
    return bool(pat and pat.search(lowered))


@dataclass(slots=True)
class ParsedKinglerTrainer:
    slug: str
    raw_labels: list[str]
    trainer: TrainerPatchToml
    sort_index: int | None
    raw_location: str | None


_STARTER_NAMES = frozenset({
    "bulbasaur", "charmander", "squirtle", "chikorita", "cyndaquil", "totodile",
    "treecko", "torchic", "mudkip", "turtwig", "chimchar", "piplup",
    "snivy", "tepig", "oshawott", "chespin", "fennekin", "froakie",
    "rowlet", "rowlett", "litten", "popplio", "grookey", "scorbunny", "sobble",
    "sprigatito", "fuecoco", "quaxly"
})


def _extract_raw_location(set_data: dict[str, Any], label: str) -> str | None:
    index_val = set_data.get("index")
    if isinstance(index_val, str) and not index_val.strip().isdigit() and index_val.strip():
        return index_val.strip()
    loc_val = set_data.get("location")
    if isinstance(loc_val, str) and loc_val.strip():
        return loc_val.strip()
    
    pipe_parts = [p.strip() for p in label.split("|") if p.strip()]
    if len(pipe_parts) >= 3:
        cand = pipe_parts[-2]
        cand_lower = cand.lower()
        if cand_lower not in _STARTER_NAMES and "rematch" not in cand_lower:
            return cand
    return None


def parse_kingler_detailed(
    raw_text: str, *, generation: int | None = None, version: str | None = None
) -> list[ParsedKinglerTrainer]:
    root = _extract_json_object(raw_text)
    if _is_trainer_keyed(root):
        trainers_map = _parse_trainer_keyed(root, generation=generation)
        results: list[ParsedKinglerTrainer] = []
        for slug, patch in trainers_map.items():
            if _should_drop_label(slug, version):
                continue
            results.append(ParsedKinglerTrainer(
                slug=slug,
                raw_labels=[slug],
                trainer=patch,
                sort_index=None,
                raw_location=patch.location_id,
            ))
        return results

    grouped: dict[str, list[tuple[tuple[int, int], TrainerPokemon, bool, int | None, str | None, list[str]]]] = {}
    counter = 0
    for species_name, trainer_map in root.items():
        if not isinstance(trainer_map, dict):
            continue
        for trainer_label, set_data in trainer_map.items():
            if not isinstance(set_data, dict):
                continue
            if _should_drop_label(trainer_label, version):
                continue
            mon = _build_trainer_pokemon(species_name, set_data, generation=generation)
            index = _parse_sort_index(set_data.get("index"))
            if index is None:
                index = _parse_sort_index(set_data.get("split"))
            key = (0, index) if index is not None else (1, counter)
            cleaned_label = _clean_trainer_label(trainer_label)
            raw_loc = _extract_raw_location(set_data, trainer_label)
            grouped.setdefault(cleaned_label, []).append(
                (key, mon, bool(set_data.get("isDouble")), index, raw_loc, [trainer_label])
            )
            counter += 1

    results: list[ParsedKinglerTrainer] = []
    for label, entries in grouped.items():
        entries.sort(key=lambda item: item[0])
        trainer_class, name = _parse_trainer_label(label)
        patch = TrainerPatchToml(
            name=name,
            trainer_class=trainer_class,
            battle_format="doubles" if any(e[2] for e in entries) else "singles",
            party=[e[1] for e in entries],
        )
        base = slugify_identifier(label) or "trainer"
        slug, suffix = base, 2
        while any(r.slug == slug for r in results):
            slug = f"{base}-{suffix}"
            suffix += 1
        min_sort = next((e[3] for e in entries if e[3] is not None), None)
        raw_loc = next((e[4] for e in entries if e[4] is not None), None)
        raw_labels = [lbl for e in entries for lbl in e[5]]
        results.append(ParsedKinglerTrainer(
            slug=slug,
            raw_labels=raw_labels,
            trainer=patch,
            sort_index=min_sort,
            raw_location=raw_loc,
        ))

    results.sort(key=lambda r: (0, r.sort_index) if r.sort_index is not None else (1, 0))
    return results


_REMATCH_OR_POSTGAME_WORDS = (
    "rematch",
    "post-game",
    "postgame",
    "post game",
    "pwt",
    "champion tournament",
    "champion-tournament",
    "battle tree",
    "-aat",
    " aat ",
)


def is_rematch_or_postgame(slug: str, raw_labels: list[str] | None = None) -> bool:
    """Return True if a Kingler trainer entry represents a rematch or post-league tournament set."""
    joined = (slug + " " + " ".join(raw_labels or ())).lower()
    return any(word in joined for word in _REMATCH_OR_POSTGAME_WORDS)


def is_partner_trainer(slug: str, raw_labels: list[str] | None = None) -> bool:
    """Return True if a Kingler trainer entry is an AI multi-battle partner rather than an opponent."""
    joined = (slug + " " + " ".join(raw_labels or ())).lower()
    return "partner" in joined


def reconcile_with_bosses(
    detailed: list[ParsedKinglerTrainer],
    bosses: dict[str, Any],
) -> tuple[dict[str, TrainerPatchToml], dict[str, str]]:
    """Filter duplicate boss/story trainers already defined in `bosses.toml`.

    Returns `(trainers_for_toml, slug_remap)` where `slug_remap` maps any deduplicated
    Kingler trainer slug to its canonical `bosses.toml` slug so route `trainer_ids`
    lists stay in exact progression order without duplicating bosses.
    """
    starters = {
        "bulbasaur", "charmander", "squirtle",
        "chikorita", "cyndaquil", "totodile",
        "treecko", "torchic", "mudkip",
        "turtwig", "chimchar", "piplup",
        "snivy", "tepig", "oshawott",
        "chespin", "fennekin", "froakie",
        "rowlet", "litten", "popplio",
        "grookey", "scorbunny", "sobble",
        "sprigatito", "fuecoco", "quaxly",
        "jolteon", "flareon", "vaporeon",
    }

    boss_records: list[tuple[str, Counter[tuple[str, int]], Counter[str], str, dict[str, Any]]] = []
    for bslug, bval in bosses.items():
        party = bval.get("party", [])
        sig_exact = Counter((p["pokemon_id"], int(p["level"])) for p in party)
        sig_species = Counter(p["pokemon_id"] for p in party)
        bname = slugify_identifier(str(bval.get("name") or bslug))
        boss_records.append((bslug, sig_exact, sig_species, bname, bval))

    out_trainers: dict[str, TrainerPatchToml] = {}
    slug_remap: dict[str, str] = {}

    for item in detailed:
        slug = item.slug
        if slug in bosses:
            slug_remap[slug] = slug
            continue

        if not is_rematch_or_postgame(slug, item.raw_labels) and not is_partner_trainer(
            slug, item.raw_labels
        ):
            ksig_exact = Counter((p.pokemon_id, p.level) for p in item.trainer.party)
            ksig_species = Counter(p.pokemon_id for p in item.trainer.party)
            k_tokens = set(slug.replace("rowlett", "rowlet").split("-"))
            k_starters = k_tokens & starters

            matched_bslug: str | None = None

            # Pass 1: exact (pokemon_id, level) party match
            for bslug, bsig_ex, _, bname, _ in boss_records:
                if ksig_exact != bsig_ex:
                    continue
                b_tokens = set(bslug.replace("rowlett", "rowlet").split("-"))
                b_starters = b_tokens & starters
                if b_starters and k_starters and b_starters != k_starters:
                    continue
                if len(item.trainer.party) == 1 and not (
                    (bname and bname in slug) or bool(b_tokens & k_tokens - {"1", "2", "3"})
                ):
                    continue
                matched_bslug = bslug
                break

            # Pass 2: strong species overlap + name/role match (handles slight level/ally/starter diffs)
            if matched_bslug is None:
                for bslug, bsig_ex, bsig_sp, bname, _ in boss_records:
                    b_tokens = set(bslug.replace("rowlett", "rowlet").split("-"))
                    b_starters = b_tokens & starters
                    if b_starters and k_starters and b_starters != k_starters:
                        continue

                    common_sp = sum((ksig_species & bsig_sp).values())
                    min_len = min(len(item.trainer.party), sum(bsig_sp.values()))
                    if min_len == 0 or common_sp < max(1, min_len - 1):
                        continue

                    # Compare max levels so rival battle #2 doesn't match rival battle #5
                    k_max_lv = max((p.level for p in item.trainer.party), default=0)
                    b_max_lv = max((lv for _, lv in bsig_ex), default=0)
                    if abs(k_max_lv - b_max_lv) > 4:
                        continue

                    name_parts = [p for p in bname.split("-") if len(p) >= 3]
                    name_hit = bool(
                        (bname and bname in slug)
                        or any(part in k_tokens for part in name_parts)
                        or (bslug == "leader-striaton" and slug.startswith(("leader-cilan", "leader-chili", "leader-cress")))
                        or (bslug.startswith("totem-") and slug.startswith(("totem-", "trial-")))
                        or (bslug.startswith("titan-") and "titan" in slug)
                        or item.raw_labels[0].strip().startswith(("!", "???"))
                    )
                    if name_hit:
                        matched_bslug = bslug
                        break

            if matched_bslug is not None:
                slug_remap[slug] = matched_bslug
                continue

        out_trainers[slug] = item.trainer

    return out_trainers, slug_remap


def parse_kingler_setdex(
    raw_text: str, *, generation: int | None = None, version: str | None = None
) -> dict[str, TrainerPatchToml]:
    detailed = parse_kingler_detailed(raw_text, generation=generation, version=version)
    trainers: dict[str, TrainerPatchToml] = {}
    for item in detailed:
        slug = item.slug
        base, suffix = slug, 2
        while slug in trainers:
            slug = f"{base}-{suffix}"
            suffix += 1
        trainers[slug] = item.trainer
    return trainers


def _toml_str(value: str) -> str:
    """Serialize a Python string as a valid TOML basic string literal."""
    # TOML forbids literal DEL (U+007F) in basic strings, whereas json.dumps leaves it unescaped.
    return json.dumps(value, ensure_ascii=False).replace("\x7f", "\\u007f")


def _toml_key(key: str) -> str:
    """Format a TOML key segment, quoting when characters outside [A-Za-z0-9_-] appear."""
    return key if _BARE_TOML_KEY_RE.match(key) else _toml_str(key)


def _toml_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return _toml_str(value)
    if isinstance(value, list):
        return f"[{', '.join(_toml_str(v) for v in value)}]"
    if isinstance(value, StatSpread):
        fields = ("hp", "attack", "defense", "sp_atk", "sp_def", "speed")
        return "{ " + ", ".join(f"{f} = {getattr(value, f)}" for f in fields) + " }"
    return str(value)


def _toml_lines(pairs: list[tuple[str, Any]]) -> list[str]:
    return [f"{key} = {_toml_value(val)}" for key, val in pairs if val is not None]


def export_trainers_toml(trainers: dict[str, TrainerPatchToml]) -> str:
    """Serialize a mapping of trainer slugs to TrainerPatchToml into deterministic, valid TOML."""
    blocks: list[str] = []
    for trainer_id in sorted(trainers):
        trainer = trainers[trainer_id]
        key_expr = _toml_key(trainer_id)
        lines = [f"[{key_expr}]"] + _toml_lines(
            [
                ("name", trainer.name),
                ("trainer_class", trainer.trainer_class or None),
                ("location_id", trainer.location_id),
                (
                    "battle_format",
                    None if trainer.battle_format == "singles" else trainer.battle_format,
                ),
                ("is_boss", True if trainer.is_boss else None),
                ("boss_order", trainer.boss_order),
                ("badge_number", trainer.badge_number),
                ("level_cap", trainer.level_cap),
                ("specialty_type", trainer.specialty_type),
                ("notes", trainer.notes),
            ]
        )
        if not trainer.party:
            lines.append("party = []")
        for mon in trainer.party:
            lines += ["", f"[[{key_expr}.party]]"] + _toml_lines(
                [
                    ("pokemon_id", mon.pokemon_id),
                    ("level", mon.level),
                    ("ability", mon.ability),
                    ("held_item", mon.held_item),
                    ("nature", mon.nature),
                    ("moves", mon.moves or None),
                    ("ivs", mon.ivs),
                    ("evs", mon.evs),
                ]
            )
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks) + "\n" if blocks else ""


def import_kingler_file(
    input_path: Path, output_path: Path, *, generation: int | None = None, version: str | None = None
) -> dict[str, TrainerPatchToml]:
    """Read a Kingler Calc SETDEX JS/JSON file, parse trainers, and write trainers.toml."""
    trainers = parse_kingler_setdex(
        input_path.read_text(encoding="utf-8-sig"), generation=generation, version=version
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(export_trainers_toml(trainers), encoding="utf-8")
    return trainers
