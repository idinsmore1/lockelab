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
    Gardener, Tourist, Butler, Bellhop, Sightseer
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
    r"\s*\|\s*(?:Plat|Platinum|DP|Diamond|Pearl|HGSS|Em|Emerald|RS|FRLG|BW|B2W2|XY|ORAS|SM|USUM"
    r"|SS|SV|BDSP)(?:\s*\(\d+\))?\s*$",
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
    slugs = (_clean_optional_slug(move) for move in raw_moves)
    return [slug for slug in slugs if slug is not None and slug != "no-move"]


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
    ability = _clean_optional_slug(set_data.get("ability"))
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

    return TrainerPokemon(
        pokemon_id=pokemon_id,
        level=int(set_data.get("level") or 1),
        ability=ability,
        held_item=_clean_optional_slug(set_data.get("held_item") or set_data.get("item")),
        moves=_parse_moves(set_data.get("moves")),
        nature=nature,
        ivs=_parse_stat_spread(set_data.get("ivs")),
        evs=_parse_stat_spread(set_data.get("evs")),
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


def parse_kingler_setdex(
    raw_text: str, *, generation: int | None = None
) -> dict[str, TrainerPatchToml]:
    """Parse a Kingler Calc SETDEX JS/JSON string or trainer-keyed JSON into TrainerPatchToml."""
    root = _extract_json_object(raw_text)
    parse = _parse_trainer_keyed if _is_trainer_keyed(root) else _parse_species_keyed_setdex
    return parse(root, generation=generation)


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
    input_path: Path, output_path: Path, *, generation: int | None = None
) -> dict[str, TrainerPatchToml]:
    """Read a Kingler Calc SETDEX JS/JSON file, parse trainers, and write trainers.toml."""
    trainers = parse_kingler_setdex(
        input_path.read_text(encoding="utf-8-sig"), generation=generation
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(export_trainers_toml(trainers), encoding="utf-8")
    return trainers
