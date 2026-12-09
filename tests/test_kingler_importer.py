"""Tests for the Kingler Calc SETDEX trainer importer and TOML exporter."""

from __future__ import annotations

import json
import tomllib

from lockelab.importers.kingler import (
    export_trainers_toml,
    parse_kingler_detailed,
    parse_kingler_setdex,
    slugify_pokemon,
)
from lockelab.models.toml_schema import TrainerPatchToml


def test_slugify_pokemon_special_and_alternate_forms() -> None:
    assert slugify_pokemon("Mr. Mime") == "mr-mime"
    assert slugify_pokemon("Mime Jr.") == "mime-jr"
    assert slugify_pokemon("Farfetch'd") == "farfetchd"
    assert slugify_pokemon("Nidoran-M") == "nidoran-m"
    assert slugify_pokemon("Nidoran♀") == "nidoran-f"
    assert slugify_pokemon("Giratina") == "giratina-altered"
    assert slugify_pokemon("Giratina-Origin") == "giratina-origin"
    assert slugify_pokemon("Shaymin-Sky") == "shaymin-sky"
    assert slugify_pokemon("Wormadam") == "wormadam-plant"
    assert slugify_pokemon("Wormadam-Sandy") == "wormadam-sandy"
    assert slugify_pokemon("Rattata-Alola") == "rattata-alola"
    assert slugify_pokemon("Charizard-Mega-X") == "charizard-mega-x"


def test_parse_kingler_js_and_roundtrip_toml() -> None:
    sample_js = """
    var CUSTOMSETDEX_Pl = {
      "Cranidos": {
        "Leader Roark | Plat ": {
          "index": "420000000034",
          "level": 14,
          "ability": "Mold Breaker",
          "item": "None",
          "nature": "Jolly",
          "ivs": {"hp": 6, "at": 6, "df": 6, "sa": 6, "sd": 6, "sp": 6},
          "moves": ["Headbutt", "Pursuit", "Leer", "No Move",]
        }
      },
      "Geodude": {
        "Leader Roark | Plat ": {
          "index": "420000000032",
          "level": 12,
          "ability": "Rock Head",
          "item": "None",
          "nature": "Lax",
          "moves": ["Stealth Rock", "Rock Throw", "No Move", "No Move",]
        }
      },
      "Infernape": {
        "Elite Four Flint | Plat ": {
          "index": "420000000839",
          "level": 55,
          "ability": "Bold",
          "item": "None",
          "nature": "Blaze",
          "moves": ["Flare Blitz", "Thunder Punch",]
        }
      },
      "Gengar": {
        "Psychic Bryce | Plat ": {
          "index": "420000000777",
          "level": 46,
          "ability": "Cursed Body",
          "item": "None",
          "nature": "Impish",
          "moves": ["Shadow Ball",]
        }
      }
    };
    """

    trainers = parse_kingler_setdex(sample_js, generation=4)

    # Trailing "| Plat" stripped, party sorted ascending by string index
    roark = trainers["leader-roark"]
    assert roark.trainer_class == "Leader"
    assert roark.name == "Roark"
    assert [p.pokemon_id for p in roark.party] == ["geodude", "cranidos"]
    assert roark.party[0].moves == ["stealth-rock", "rock-throw"]
    assert roark.party[1].moves == ["headbutt", "pursuit", "leer"]
    assert roark.party[1].ivs is not None
    assert roark.party[1].ivs.attack == 6

    # Auto-repaired swapped ability/nature on Flint's Infernape
    flint_mon = trainers["elite-four-flint"].party[0]
    assert flint_mon.ability == "blaze"
    assert flint_mon.nature == "bold"

    # Gen 4 Gengar Cursed Body normalized to Levitate
    assert trainers["psychic-bryce"].party[0].ability == "levitate"

    # Round-trip TOML serialization
    toml_text = export_trainers_toml(trainers)
    parsed_toml = tomllib.loads(toml_text)
    for slug, original in trainers.items():
        restored = TrainerPatchToml.model_validate(parsed_toml[slug])
        assert restored == original


def test_parse_kingler_merges_duplicate_species_slots() -> None:
    sample_js = """
    var CUSTOMSETDEX_Pl = {
      "Gastly": {
        "Ace Trainer Allen | Plat (1) ": {
          "index": "420000000172",
          "level": 21,
          "ability": "Levitate",
          "item": "None",
          "nature": "Quirky",
          "moves": ["Night Shade", "Sucker Punch"]
        },
        "Ace Trainer Allen | Plat (2) ": {
          "index": "420000000173",
          "level": 22,
          "ability": "Levitate",
          "item": "None",
          "nature": "Calm",
          "moves": ["Night Shade", "Hypnosis"]
        }
      },
      "Haunter": {
        "Ace Trainer Allen | Plat (1) ": {
          "index": "420000000174",
          "level": 24,
          "ability": "Levitate",
          "item": "None",
          "nature": "Serious",
          "moves": ["Shadow Ball"]
        }
      },
      "Burmy": {
        "Bug Catcher Donald | Plat (1) ": {
          "index": "420000000075",
          "level": 14,
          "ability": "Shed Skin",
          "item": "None",
          "nature": "Hardy",
          "moves": ["Protect", "Tackle"]
        },
        "Bug Catcher Donald | Plat (2) ": {
          "index": "420000000076",
          "level": 14,
          "ability": "Shed Skin",
          "item": "None",
          "nature": "Bold",
          "moves": ["Protect", "Tackle"]
        }
      }
    };
    """

    trainers = parse_kingler_setdex(sample_js, generation=4)

    assert set(trainers.keys()) == {"ace-trainer-allen", "bug-catcher-donald"}

    allen = trainers["ace-trainer-allen"]
    assert allen.trainer_class == "Ace Trainer"
    assert allen.name == "Allen"
    assert [(m.pokemon_id, m.level) for m in allen.party] == [
        ("gastly", 21),
        ("gastly", 22),
        ("haunter", 24),
    ]

    donald = trainers["bug-catcher-donald"]
    assert donald.trainer_class == "Bug Catcher"
    assert donald.name == "Donald"
    assert [(m.pokemon_id, m.level) for m in donald.party] == [
        ("burmy", 14),
        ("burmy", 14),
    ]


def test_parse_kingler_null_level_defaults_to_one() -> None:
    sample_json = """
    {
      "Pikachu": {
        "Youngster Joey | Plat": {
          "index": "1",
          "level": null,
          "ability": "Static",
          "item": "None",
          "nature": "Hardy",
          "moves": ["Thunderbolt"]
        }
      }
    }
    """

    trainers = parse_kingler_setdex(sample_json, generation=4)
    joey = trainers["youngster-joey"]
    assert len(joey.party) == 1
    assert joey.party[0].pokemon_id == "pikachu"
    assert joey.party[0].level == 1


def test_parse_kingler_detailed_preserves_zero_index() -> None:
    for zero_index in (0, "0"):
        payload = json.dumps(
            {
                "Pikachu": {
                    "Youngster Joey": {
                        "index": zero_index,
                        "split": 5,
                        "level": 5,
                        "moves": ["Quick Attack"],
                    }
                },
                "Rattata": {
                    "Youngster Joey": {
                        "index": 1,
                        "level": 4,
                        "moves": ["Tackle"],
                    }
                },
            }
        )
        detailed = parse_kingler_detailed(payload)
        assert len(detailed) == 1
        assert detailed[0].sort_index == 0
        assert [m.pokemon_id for m in detailed[0].trainer.party] == ["pikachu", "rattata"]
