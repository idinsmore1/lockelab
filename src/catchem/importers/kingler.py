"""Kingler Calc (VanillaNuzlockeCalc / Showdown SETDEX) trainer importer and TOML exporter."""

from __future__ import annotations

import json
import re
import unicodedata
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
}

_STAT_KEY_MAP: dict[str, str] = {
    "hp": "hp",
    "at": "attack",
    "atk": "attack",
    "attack": "attack",
    "df": "defense",
    "def": "defense",
    "defense": "defense",
    "sa": "sp_atk",
    "spa": "sp_atk",
    "sp_atk": "sp_atk",
    "sd": "sp_def",
    "spd": "sp_def",
    "sp_def": "sp_def",
    "sp": "speed",
    "spe": "speed",
    "speed": "speed",
}

_EMPTY_SENTINELS = {"", "none", "(none)", "no item", "(no item)", "no move", "(no move)", "-"}

# Sorted by length descending at lookup time so multi-word classes match before single-word ones.
_TRAINER_CLASS_PREFIXES: tuple[str, ...] = tuple(
    sorted(
        {
            "Gym Leader",
            "Elite Four",
            "Trial Captain",
            "Team Rocket Executive",
            "Team Rocket Boss",
            "Team Rocket Grunt",
            "Team Galactic Commander",
            "Team Galactic Boss",
            "Team Galactic Grunt",
            "Team Magma Leader",
            "Team Magma Admin",
            "Team Magma Grunt",
            "Team Aqua Leader",
            "Team Aqua Admin",
            "Team Aqua Grunt",
            "Team Plasma Boss",
            "Team Plasma Grunt",
            "Team Flare Boss",
            "Team Flare Admin",
            "Team Flare Scientist",
            "Team Flare Grunt",
            "Team Skull Boss",
            "Team Skull Admin",
            "Team Skull Grunt",
            "Team Yell Grunt",
            "Team Star Boss",
            "Team Star Grunt",
            "Aether Foundation Employee",
            "Aether Employee",
            "Rocket Executive",
            "Rocket Boss",
            "Rocket Grunt",
            "Galactic Commander",
            "Galactic Boss",
            "Galactic Grunt",
            "Magma Leader",
            "Magma Admin",
            "Magma Grunt",
            "Aqua Leader",
            "Aqua Admin",
            "Aqua Grunt",
            "Plasma Grunt",
            "Flare Grunt",
            "Skull Grunt",
            "Pokémon Trainer",
            "Pokemon Trainer",
            "PKMN Trainer",
            "Pokémon Breeder",
            "Pokemon Breeder",
            "PKMN Breeder",
            "Pokémon Ranger",
            "Pokemon Ranger",
            "PKMN Ranger",
            "Ace Trainer",
            "Cool Trainer",
            "Cooltrainer",
            "Bug Catcher",
            "Super Nerd",
            "Bird Keeper",
            "Cue Ball",
            "Black Belt",
            "Battle Girl",
            "Hex Maniac",
            "Aroma Lady",
            "Parasol Lady",
            "Dragon Tamer",
            "Ruin Maniac",
            "Ninja Boy",
            "Kimono Girl",
            "Nursery Aide",
            "Rising Star",
            "Furisode Girl",
            "Roller Skater",
            "Punk Guy",
            "Punk Girl",
            "School Kid",
            "Schoolkid",
            "Young Couple",
            "Old Couple",
            "Sr. and Jr.",
            "Sis & Bro",
            "Rich Boy",
            "Depot Agent",
            "Youngster",
            "Champion",
            "Leader",
            "Kahuna",
            "Captain",
            "Rival",
            "Lass",
            "Hiker",
            "Camper",
            "Picnicker",
            "Swimmer",
            "Psychic",
            "Scientist",
            "Engineer",
            "Burglar",
            "Juggler",
            "Tamer",
            "Biker",
            "Roughneck",
            "Fisherman",
            "Sailor",
            "Gentleman",
            "Socialite",
            "Lady",
            "Beauty",
            "Veteran",
            "Collector",
            "Tuber",
            "Twins",
            "Triathlete",
            "Guitarist",
            "Kindler",
            "Expert",
            "Boarder",
            "Skier",
            "Sage",
            "Medium",
            "Firebreather",
            "Officer",
            "Policeman",
            "Waiter",
            "Waitress",
            "Worker",
            "Clown",
            "Jogger",
            "Idol",
            "Artist",
            "Painter",
            "Rancher",
            "Cowgirl",
            "PI",
            "Maid",
            "Backpacker",
            "Clerk",
            "Dancer",
            "Doctor",
            "Harlequin",
            "Hoopster",
            "Infielder",
            "Janitor",
            "Linebacker",
            "Musician",
            "Nurse",
            "Pilot",
            "Smasher",
            "Striker",
            "Baker",
            "Chef",
            "Gardener",
            "Tourist",
            "Butler",
            "Bellhop",
            "Sightseer",
        },
        key=len,
        reverse=True,
    )
)

_BARE_TOML_KEY_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_STRIP_PUNCT_RE = re.compile(r"['’`.,:!?()\[\]%\"“”]")
_SEPARATOR_RE = re.compile(r"[\s_/&]+")
_NON_SLUG_RE = re.compile(r"[^a-z0-9-]+")
_MULTI_HYPHEN_RE = re.compile(r"-{2,}")


def slugify_identifier(name: str) -> str:
    """Normalize a move, ability, item, nature, or trainer name to a lowercase hyphenated slug."""
    normalized = unicodedata.normalize("NFKD", name)
    ascii_text = "".join(ch for ch in normalized if unicodedata.category(ch) != "Mn")
    ascii_text = ascii_text.strip().lower()
    ascii_text = _STRIP_PUNCT_RE.sub("", ascii_text)
    ascii_text = _SEPARATOR_RE.sub("-", ascii_text)
    ascii_text = _NON_SLUG_RE.sub("", ascii_text)
    ascii_text = _MULTI_HYPHEN_RE.sub("-", ascii_text)
    return ascii_text.strip("-")


def slugify_pokemon(name: str) -> str:
    """Normalize a Showdown/Kingler Pokémon name to a PokeAPI pokemon.csv slug."""
    cleaned = name.strip().replace("♂", "-m").replace("♀", "-f")
    slug = slugify_identifier(cleaned)
    return _POKEMON_FORM_ALIASES.get(slug, slug)


def _strip_js_comments(text: str) -> str:
    """Remove // and /* */ comments outside double-quoted JSON strings."""
    out: list[str] = []
    in_string = False
    escape = False
    i = 0
    length = len(text)

    while i < length:
        ch = text[i]
        if in_string:
            out.append(ch)
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            i += 1
            continue

        if ch == '"':
            in_string = True
            out.append(ch)
            i += 1
        elif ch == "/" and i + 1 < length and text[i + 1] == "/":
            i += 2
            while i < length and text[i] != "\n":
                i += 1
        elif ch == "/" and i + 1 < length and text[i + 1] == "*":
            i += 2
            while i + 1 < length and not (text[i] == "*" and text[i + 1] == "/"):
                i += 1
            i += 2
        else:
            out.append(ch)
            i += 1

    return "".join(out)


def _strip_trailing_commas(text: str) -> str:
    """Remove trailing commas immediately preceding '}' or ']' outside string literals."""
    out: list[str] = []
    in_string = False
    escape = False
    i = 0
    length = len(text)

    while i < length:
        ch = text[i]
        if in_string:
            out.append(ch)
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            i += 1
            continue

        if ch == '"':
            in_string = True
            out.append(ch)
            i += 1
        elif ch == ",":
            lookahead = i + 1
            while lookahead < length and text[lookahead].isspace():
                lookahead += 1
            if lookahead < length and text[lookahead] in ("}", "]"):
                i += 1
                continue
            out.append(ch)
            i += 1
        else:
            out.append(ch)
            i += 1

    return "".join(out)


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    """Parse pure JSON or a JS SETDEX assignment (`var SETDEX_... = { ... };`)."""
    stripped = raw_text.lstrip("\ufeff").strip()
    if not stripped:
        raise ValueError("Kingler Calc input is empty")

    # Fast path for valid pure JSON.
    if stripped.startswith("{"):
        try:
            loaded = json.loads(stripped)
            if isinstance(loaded, dict):
                return loaded
        except json.JSONDecodeError:
            pass

    no_comments = _strip_js_comments(stripped)
    start = no_comments.find("{")
    end = no_comments.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("Could not locate a JSON object in Kingler Calc input")

    prefix = no_comments[:start].strip()
    if prefix and "=" not in prefix:
        raise ValueError(f"Unexpected prefix before JSON object: {prefix!r}")

    suffix = no_comments[end + 1 :].strip()
    if suffix and suffix != ";":
        raise ValueError(f"Unexpected trailing content after JSON object: {suffix!r}")

    json_body = _strip_trailing_commas(no_comments[start : end + 1])
    loaded = json.loads(json_body)
    if not isinstance(loaded, dict):
        raise ValueError("Kingler Calc root JSON value must be an object")
    return loaded


def _clean_optional_slug(value: Any) -> str | None:
    """Convert an optional Showdown string field to a slug, or None if blank/empty sentinel."""
    if not isinstance(value, str):
        return None
    stripped = value.strip()
    if stripped.lower() in _EMPTY_SENTINELS:
        return None
    slug = slugify_identifier(stripped)
    return slug or None


def _parse_stat_spread(raw_spread: Any) -> StatSpread | None:
    """Map Showdown/Kingler stat keys (hp/at/df/sa/sd/sp or full names) into StatSpread."""
    if not isinstance(raw_spread, dict) or not raw_spread:
        return None

    mapped: dict[str, int] = {}
    for raw_key, raw_val in raw_spread.items():
        if raw_val is None:
            continue
        target_field = _STAT_KEY_MAP.get(str(raw_key).strip().lower())
        if target_field is not None:
            mapped[target_field] = int(raw_val)

    if not mapped:
        return None
    return StatSpread(**mapped)


_KNOWN_NATURES: frozenset[str] = frozenset(
    {
        "hardy",
        "lonely",
        "brave",
        "adamant",
        "naughty",
        "bold",
        "docile",
        "relaxed",
        "impish",
        "lax",
        "timid",
        "hasty",
        "serious",
        "jolly",
        "naive",
        "modest",
        "mild",
        "quiet",
        "bashful",
        "rash",
        "calm",
        "gentle",
        "sassy",
        "careful",
        "quirky",
    }
)

_TRAILING_GAME_TAG_RE = re.compile(
    r"\s*\|\s*(?:Plat|Platinum|DP|Diamond|Pearl|HGSS|Em|Emerald|RS|FRLG|BW|B2W2|XY|ORAS|SM|USUM|SS|SV|BDSP)(?:\s*\(\d+\))?\s*$",
    re.IGNORECASE,
)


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


def _parse_moves(raw_moves: Any) -> list[str]:
    """Normalize a list of Showdown move names to PokeAPI move slugs."""
    if not isinstance(raw_moves, list):
        return []
    moves: list[str] = []
    for raw_move in raw_moves:
        slug = _clean_optional_slug(raw_move)
        if slug is not None and slug != "no-move":
            moves.append(slug)
    return moves


def _parse_trainer_label(label: str) -> tuple[str, str]:
    """Split a trainer label into (trainer_class, name) when a known class prefix is present."""
    cleaned = _clean_trainer_label(label)
    lowered = cleaned.lower()
    for prefix in _TRAINER_CLASS_PREFIXES:
        prefix_lower = prefix.lower()
        if lowered.startswith(prefix_lower) and len(cleaned) > len(prefix):
            boundary = cleaned[len(prefix)]
            if boundary.isspace():
                remainder = cleaned[len(prefix) :].strip()
                if remainder:
                    # Keep the class prefix in the display name when the remainder starts with a
                    # number (e.g. "Rival 2 (Chimchar, R203)" or "Galactic Grunt 1").
                    if remainder[0].isdigit():
                        return (prefix, cleaned)
                    return (prefix, remainder)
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
    level = int(set_data.get("level", 1))
    ability = _clean_optional_slug(set_data.get("ability"))
    held_item = _clean_optional_slug(set_data.get("held_item") or set_data.get("item"))
    nature = _clean_optional_slug(set_data.get("nature"))

    # Auto-repair swapped ability/nature fields (e.g. Kingler Plat.js Infernape rows)
    if ability in _KNOWN_NATURES and (nature is None or nature not in _KNOWN_NATURES):
        ability, nature = nature, ability

    # Gengar had Levitate prior to Gen 7 (some Kingler Gen 4 sets list Cursed Body)
    if (
        generation is not None
        and generation <= 6
        and pokemon_id == "gengar"
        and ability == "cursed-body"
    ):
        ability = "levitate"

    moves = _parse_moves(set_data.get("moves"))
    ivs = _parse_stat_spread(set_data.get("ivs"))
    evs = _parse_stat_spread(set_data.get("evs"))

    return TrainerPokemon(
        pokemon_id=pokemon_id,
        level=level,
        ability=ability,
        held_item=held_item,
        moves=moves,
        nature=nature,
        ivs=ivs,
        evs=evs,
    )


def _unique_trainer_slug(base_slug: str, used: set[str]) -> str:
    """Return a unique slug if distinct trainer labels collapse to the same slug."""
    candidate = base_slug or "trainer"
    if candidate not in used:
        return candidate
    suffix = 2
    while f"{candidate}-{suffix}" in used:
        suffix += 1
    return f"{candidate}-{suffix}"


def _is_trainer_keyed(root: dict[str, Any]) -> bool:
    """Detect trainer-keyed JSON (`{slug: {name: ..., party: [...]}}`) vs species-keyed SETDEX."""
    for value in root.values():
        if isinstance(value, dict) and (
            isinstance(value.get("party"), list) or isinstance(value.get("name"), str)
        ):
            return True
    return False


def _parse_trainer_keyed(
    root: dict[str, Any], *, generation: int | None = None
) -> dict[str, TrainerPatchToml]:
    """Parse trainer-keyed JSON into validated TrainerPatchToml entries."""
    trainers: dict[str, TrainerPatchToml] = {}
    used_slugs: set[str] = set()

    for raw_key, raw_entry in root.items():
        if not isinstance(raw_entry, dict):
            raise ValueError(f"Expected object for trainer {raw_key!r}, got {type(raw_entry)}")

        raw_name = str(raw_entry.get("name") or raw_key).strip()
        if "trainer_class" in raw_entry and raw_entry["trainer_class"] is not None:
            trainer_class = str(raw_entry["trainer_class"]).strip()
            name = raw_name
        else:
            trainer_class, name = _parse_trainer_label(raw_name)

        raw_party = raw_entry.get("party", [])
        if not isinstance(raw_party, list):
            raise ValueError(f"Expected list for trainer {raw_key!r} party")

        party = [_build_trainer_pokemon(None, item, generation=generation) for item in raw_party]

        battle_format: BattleFormat = "singles"
        raw_format = raw_entry.get("battle_format")
        if raw_format in ("singles", "doubles", "multi"):
            battle_format = raw_format
        elif raw_entry.get("isDouble"):
            battle_format = "doubles"

        slug = _unique_trainer_slug(slugify_identifier(raw_key), used_slugs)
        used_slugs.add(slug)

        trainers[slug] = TrainerPatchToml(
            name=name,
            trainer_class=trainer_class,
            location_id=_clean_optional_slug(raw_entry.get("location_id")),
            battle_format=battle_format,
            is_boss=bool(raw_entry.get("is_boss", False)),
            boss_order=raw_entry.get("boss_order"),
            badge_number=raw_entry.get("badge_number"),
            level_cap=raw_entry.get("level_cap"),
            specialty_type=_clean_optional_slug(raw_entry.get("specialty_type")),
            notes=raw_entry.get("notes"),
            party=party,
        )

    return trainers


def _parse_sort_index(raw_index: Any) -> int | None:
    """Parse an int or numeric string index (e.g. '420000000032') for party sorting."""
    if isinstance(raw_index, int) and not isinstance(raw_index, bool):
        return raw_index
    if isinstance(raw_index, str):
        stripped = raw_index.strip()
        if stripped.isdigit():
            return int(stripped)
    return None


def _parse_species_keyed_setdex(
    root: dict[str, Any], *, generation: int | None = None
) -> dict[str, TrainerPatchToml]:
    """Parse species-keyed Showdown/Kingler SETDEX into grouped TrainerPatchToml entries."""
    # Group by exact trainer label first to preserve party order and combine sets.
    grouped_sets: dict[str, list[tuple[int, int, TrainerPokemon, bool]]] = {}
    insertion_counter = 0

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
            parsed_index = _parse_sort_index(set_data.get("index"))
            if parsed_index is not None:
                sort_group = 0
                sort_value = parsed_index
            else:
                sort_group = 1
                sort_value = insertion_counter
            is_double = bool(set_data.get("isDouble"))

            cleaned_label = _clean_trainer_label(trainer_label)
            grouped_sets.setdefault(cleaned_label, []).append(
                (sort_group, sort_value, mon, is_double)
            )
            insertion_counter += 1

    trainers: dict[str, TrainerPatchToml] = {}
    used_slugs: set[str] = set()

    for cleaned_label, entries in grouped_sets.items():
        # Python's Timsort is stable; sorting by (sort_group, sort_value) preserves insertion order
        # for sets without an explicit numeric `index` and orders indexed sets ascending.
        entries.sort(key=lambda item: (item[0], item[1]))
        party = [item[2] for item in entries]
        is_double = any(item[3] for item in entries)
        battle_format: BattleFormat = "doubles" if is_double else "singles"
        trainer_class, name = _parse_trainer_label(cleaned_label)

        slug = _unique_trainer_slug(slugify_identifier(cleaned_label), used_slugs)
        used_slugs.add(slug)

        trainers[slug] = TrainerPatchToml(
            name=name,
            trainer_class=trainer_class,
            battle_format=battle_format,
            party=party,
        )

    return trainers


def parse_kingler_setdex(
    raw_text: str, *, generation: int | None = None
) -> dict[str, TrainerPatchToml]:
    """Parse a Kingler Calc SETDEX JS/JSON string or trainer-keyed JSON into TrainerPatchToml."""
    root = _extract_json_object(raw_text)
    if _is_trainer_keyed(root):
        return _parse_trainer_keyed(root, generation=generation)
    return _parse_species_keyed_setdex(root, generation=generation)


def _toml_key(key: str) -> str:
    """Format a TOML key segment, quoting when characters outside [A-Za-z0-9_-] appear."""
    if _BARE_TOML_KEY_RE.match(key):
        return key
    return _toml_str(key)


def _toml_str(value: str) -> str:
    """Serialize a Python string as a valid TOML basic string literal."""
    encoded = json.dumps(value, ensure_ascii=False)
    # TOML forbids literal DEL (U+007F) in basic strings, whereas json.dumps leaves it unescaped.
    return encoded.replace("\x7f", "\\u007f")


def _toml_inline_spread(spread: StatSpread) -> str:
    """Serialize a StatSpread as a single-line TOML inline table."""
    fields = (
        f"hp = {spread.hp}, "
        f"attack = {spread.attack}, "
        f"defense = {spread.defense}, "
        f"sp_atk = {spread.sp_atk}, "
        f"sp_def = {spread.sp_def}, "
        f"speed = {spread.speed}"
    )
    return f"{{ {fields} }}"


def export_trainers_toml(trainers: dict[str, TrainerPatchToml]) -> str:
    """Serialize a mapping of trainer slugs to TrainerPatchToml into deterministic, valid TOML."""
    if not trainers:
        return ""

    blocks: list[str] = []
    for trainer_id in sorted(trainers):
        trainer = trainers[trainer_id]
        key_expr = _toml_key(trainer_id)
        lines: list[str] = [f"[{key_expr}]", f"name = {_toml_str(trainer.name)}"]

        if trainer.trainer_class:
            lines.append(f"trainer_class = {_toml_str(trainer.trainer_class)}")
        if trainer.location_id is not None:
            lines.append(f"location_id = {_toml_str(trainer.location_id)}")
        if trainer.battle_format != "singles":
            lines.append(f"battle_format = {_toml_str(trainer.battle_format)}")
        if trainer.is_boss:
            lines.append("is_boss = true")
        if trainer.boss_order is not None:
            lines.append(f"boss_order = {trainer.boss_order}")
        if trainer.badge_number is not None:
            lines.append(f"badge_number = {trainer.badge_number}")
        if trainer.level_cap is not None:
            lines.append(f"level_cap = {trainer.level_cap}")
        if trainer.specialty_type is not None:
            lines.append(f"specialty_type = {_toml_str(trainer.specialty_type)}")
        if trainer.notes is not None:
            lines.append(f"notes = {_toml_str(trainer.notes)}")

        if not trainer.party:
            lines.append("party = []")
        else:
            for mon in trainer.party:
                lines.append("")
                lines.append(f"[[{key_expr}.party]]")
                lines.append(f"pokemon_id = {_toml_str(mon.pokemon_id)}")
                lines.append(f"level = {mon.level}")
                if mon.ability is not None:
                    lines.append(f"ability = {_toml_str(mon.ability)}")
                if mon.held_item is not None:
                    lines.append(f"held_item = {_toml_str(mon.held_item)}")
                if mon.nature is not None:
                    lines.append(f"nature = {_toml_str(mon.nature)}")
                if mon.moves:
                    moves_literal = ", ".join(_toml_str(m) for m in mon.moves)
                    lines.append(f"moves = [{moves_literal}]")
                if mon.ivs is not None:
                    lines.append(f"ivs = {_toml_inline_spread(mon.ivs)}")
                if mon.evs is not None:
                    lines.append(f"evs = {_toml_inline_spread(mon.evs)}")

        blocks.append("\n".join(lines))

    return "\n\n".join(blocks) + "\n"


def import_kingler_file(
    input_path: Path, output_path: Path, *, generation: int | None = None
) -> dict[str, TrainerPatchToml]:
    """Read a Kingler Calc SETDEX JS/JSON file, parse trainers, and write trainers.toml."""
    raw_text = input_path.read_text(encoding="utf-8-sig")
    trainers = parse_kingler_setdex(raw_text, generation=generation)
    toml_text = export_trainers_toml(trainers)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(toml_text, encoding="utf-8")
    return trainers
