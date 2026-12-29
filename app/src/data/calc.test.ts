import { describe, expect, it } from "vitest";
import type { TrainerPokemon } from "../types/bundle.ts";
import type { EncounterRecord } from "../types/run.ts";
import {
  buildCalcStateFromEncounter,
  buildCalcStateFromPokemon,
  buildCalcStateFromTrainerPokemon,
  calculateMatchup,
  computeCalcStats,
  DEFAULT_FIELD_STATE,
  DEFAULT_SIDE_FIELD,
  resolveHeldItemTransformation,
  ZERO_BOOSTS,
  type CalcFieldState,
  type CalcPokemonState,
} from "./calc.ts";
import { MAX_IV_SPREAD, ZERO_SPREAD } from "./stats.ts";
import { loadTestBundle } from "./testBundle.ts";

const platinumBundle = loadTestBundle("platinum");
const renegadeDemoBundle = loadTestBundle("renegade-platinum-demo");

describe("calculateMatchup (vanilla Platinum)", () => {
  it("calculates Starly Lv. 12 vs Roark's Cranidos Lv. 14 accurately", () => {
    const starly: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "starly", 12),
      moves: ["wing-attack", "quick-attack"],
    };
    const roarkCranidos = buildCalcStateFromTrainerPokemon(
      platinumBundle,
      platinumBundle.trainers["leader-roark"].party[2],
    );

    const matchup = calculateMatchup(platinumBundle, starly, roarkCranidos);

    // Cranidos Lv 14 Jolly (6 IVs) has 24 Speed; Starly Lv 12 Hardy (0 IVs) has 19 Speed.
    expect(matchup.playerSpeed).toBe(19);
    expect(matchup.opponentSpeed).toBe(24);
    expect(matchup.fasterSide).toBe("opponent");
    expect(matchup.playerMaxHp).toBe(31);
    expect(matchup.opponentMaxHp).toBe(43);

    expect(matchup.playerMoves).toHaveLength(2);
    const [wingAttack, quickAttack] = matchup.playerMoves;

    // Rock resists both Flying (Wing Attack, STAB 60 BP) and Normal (Quick Attack, STAB 40 BP)
    expect(wingAttack.moveName).toBe("Wing Attack");
    expect(wingAttack.rolls).toHaveLength(16);
    expect(wingAttack.minDamage).toBe(wingAttack.rolls[0]);
    expect(wingAttack.maxDamage).toBe(wingAttack.rolls[15]);
    expect(wingAttack.minDamage).toBeGreaterThan(0);
    expect(wingAttack.maxPercent).toBeLessThan(20);
    expect(wingAttack.koText).toContain("HKO");
    expect(wingAttack.fullDesc).toContain("Wing Attack");

    expect(quickAttack.moveName).toBe("Quick Attack");
    expect(quickAttack.rolls).toHaveLength(16);
    expect(quickAttack.maxDamage).toBeLessThanOrEqual(wingAttack.maxDamage);

    // Cranidos's moves: Headbutt, Pursuit, Leer
    expect(matchup.opponentMoves).toHaveLength(3);
    const [headbutt, pursuit, leer] = matchup.opponentMoves;
    expect(headbutt.rolls).toHaveLength(16);
    expect(headbutt.minDamage).toBe(28);
    expect(headbutt.maxDamage).toBe(34);
    expect(headbutt.koText).toBe("56.3% chance to OHKO");
    expect(pursuit.minDamage).toBeGreaterThan(0);

    // Status move handled safely without throwing
    expect(leer.category).toBe("status");
    expect(leer.minDamage).toBe(0);
    expect(leer.maxDamage).toBe(0);
    expect(leer.rolls).toEqual(new Array(16).fill(0));
    expect(leer.koText).toBe("—");
    expect(leer.fullDesc).toContain("Status move");
  });
});

describe("calculateMatchup (ROM hack overrides in Renegade Platinum Demo)", () => {
  it("applies Farfetch'd stat/type overrides and Cut Grass 60 BP buff", () => {
    const geodude = buildCalcStateFromTrainerPokemon(
      platinumBundle,
      platinumBundle.trainers["leader-roark"].party[0],
    );

    const vanillaFarfetchd: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "farfetchd", 14),
      moves: ["cut"],
    };
    const renegadeFarfetchd: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renegadeDemoBundle, "farfetchd", 14),
      moves: ["cut"],
    };

    const vanillaResult = calculateMatchup(
      platinumBundle,
      vanillaFarfetchd,
      geodude,
    );
    const renegadeResult = calculateMatchup(
      renegadeDemoBundle,
      renegadeFarfetchd,
      geodude,
    );

    // Renegade Farfetch'd has base Speed 90 vs vanilla 60
    expect(renegadeResult.playerSpeed).toBeGreaterThan(vanillaResult.playerSpeed);

    const vanillaCut = vanillaResult.playerMoves[0];
    const renegadeCut = renegadeResult.playerMoves[0];

    expect(vanillaCut.moveType).toBe("normal");
    expect(renegadeCut.moveType).toBe("grass");

    // Vanilla Cut (Normal, 50 BP) is resisted 0.5x by Rock/Ground Geodude;
    // Renegade Cut (Grass, 60 BP) is 4x super effective + higher Attack (95 vs 90).
    expect(renegadeCut.minDamage).toBeGreaterThan(vanillaCut.maxDamage * 4);
    expect(renegadeCut.koText).toBe("guaranteed OHKO");
  });
});

describe("field and status modifiers", () => {
  it("increases damage on critical hits", () => {
    const attacker = buildCalcStateFromPokemon(platinumBundle, "cranidos", 20);
    attacker.moves = ["headbutt"];
    const defender = buildCalcStateFromPokemon(platinumBundle, "onix", 20);

    const normal = calculateMatchup(platinumBundle, attacker, defender);
    const crit = calculateMatchup(platinumBundle, attacker, defender, {
      ...DEFAULT_FIELD_STATE,
      isCrit: true,
    });

    expect(crit.playerMoves[0].maxDamage).toBeGreaterThan(
      normal.playerMoves[0].maxDamage,
    );
  });

  it("supports per-move critical hit toggles independently per side and slot", () => {
    const attacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "cranidos", 20),
      moves: ["", "headbutt", "pursuit", ""],
    };
    const defender: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "onix", 20),
      moves: ["rock-throw", "tackle"],
    };

    const base = calculateMatchup(platinumBundle, attacker, defender);
    const critSecondSlot = calculateMatchup(platinumBundle, attacker, defender, {
      ...DEFAULT_FIELD_STATE,
      playerCrits: [false, true, false, false],
      opponentCrits: [false, true, false, false],
    });

    // Player slot 1 (Headbutt) crit boosted; slot 2 (Pursuit) unchanged
    expect(critSecondSlot.playerMoves[0].slotIndex).toBe(1);
    expect(critSecondSlot.playerMoves[0].isCrit).toBe(true);
    expect(critSecondSlot.playerMoves[0].maxDamage).toBeGreaterThan(base.playerMoves[0].maxDamage);
    expect(critSecondSlot.playerMoves[1].isCrit).toBe(false);
    expect(critSecondSlot.playerMoves[1].maxDamage).toBe(base.playerMoves[1].maxDamage);

    // Opponent slot 0 (Rock Throw) unchanged; slot 1 (Tackle) crit boosted
    expect(critSecondSlot.opponentMoves[0].isCrit).toBe(false);
    expect(critSecondSlot.opponentMoves[0].maxDamage).toBe(base.opponentMoves[0].maxDamage);
    expect(critSecondSlot.opponentMoves[1].isCrit).toBe(true);
    expect(critSecondSlot.opponentMoves[1].maxDamage).toBeGreaterThan(base.opponentMoves[1].maxDamage);
  });

  it("applies Tailwind speed doubling, Stealth Rock KO impact, Protect, and Gravity", () => {
    const garchomp: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "garchomp", 50),
      moves: ["earthquake"],
    };
    const staraptor: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "staraptor", 50),
      moves: ["brave-bird"],
    };

    const base = calculateMatchup(platinumBundle, garchomp, staraptor);
    // Ground immune vs Flying without Gravity
    expect(base.playerMoves[0].maxDamage).toBe(0);

    // Gravity grounds Staraptor so Earthquake hits
    const gravityRes = calculateMatchup(platinumBundle, garchomp, staraptor, {
      ...DEFAULT_FIELD_STATE,
      isGravity: true,
    });
    expect(gravityRes.playerMoves[0].maxDamage).toBeGreaterThan(0);

    // Tailwind doubles effective speed on that side
    const tailwindRes = calculateMatchup(platinumBundle, garchomp, staraptor, {
      ...DEFAULT_FIELD_STATE,
      opponentSide: { ...DEFAULT_SIDE_FIELD, isTailwind: true },
    });
    expect(tailwindRes.opponentSpeed).toBe(base.opponentSpeed * 2);
    expect(tailwindRes.playerSpeed).toBe(base.playerSpeed);

    // Protect zeroes incoming damage
    const protectRes = calculateMatchup(platinumBundle, garchomp, staraptor, {
      ...DEFAULT_FIELD_STATE,
      playerSide: { ...DEFAULT_SIDE_FIELD, isProtected: true },
    });
    expect(protectRes.opponentMoves[0].maxDamage).toBe(0);

    // Stealth Rock included in opponent KO description
    const srRes = calculateMatchup(platinumBundle, garchomp, staraptor, {
      ...DEFAULT_FIELD_STATE,
      isGravity: true,
      opponentSide: { ...DEFAULT_SIDE_FIELD, isSR: true },
    });
    expect(srRes.playerMoves[0].fullDesc).toContain("Stealth Rock");
  });

  it("reduces physical damage behind Reflect", () => {
    const attacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "staraptor", 40),
      moves: ["return"],
    };
    const defender = buildCalcStateFromPokemon(platinumBundle, "hippowdon", 40);

    const base = calculateMatchup(platinumBundle, attacker, defender);
    const reflectField: CalcFieldState = {
      ...DEFAULT_FIELD_STATE,
      opponentSide: {
        ...DEFAULT_SIDE_FIELD,
        isReflect: true,
      },
    };
    const behindReflect = calculateMatchup(
      platinumBundle,
      attacker,
      defender,
      reflectField,
    );

    expect(behindReflect.playerMoves[0].maxDamage).toBeLessThan(
      base.playerMoves[0].maxDamage,
    );
  });

  it("halves physical damage when attacker is burned", () => {
    const healthy: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "luxray", 35),
      ability: "intimidate",
      moves: ["spark"],
    };
    const burned: CalcPokemonState = {
      ...healthy,
      status: "brn",
    };
    const defender = buildCalcStateFromPokemon(platinumBundle, "bibarel", 35);

    const healthyRes = calculateMatchup(platinumBundle, healthy, defender);
    const burnedRes = calculateMatchup(platinumBundle, burned, defender);

    expect(healthyRes.playerMoves[0].minDamage).toBe(102);
    expect(healthyRes.playerMoves[0].maxDamage).toBe(122);
    expect(healthyRes.playerMoves[0].koText).toBe("guaranteed OHKO");
    expect(burnedRes.playerMoves[0].minDamage).toBe(50);
    expect(burnedRes.playerMoves[0].maxDamage).toBe(62);
    expect(burnedRes.playerMoves[0].koText).toBe("guaranteed 2HKO");
  });

  it("boosts Water moves and weakens Fire moves in Rain", () => {
    const attacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "floatzel", 40),
      moves: ["surf", "flamethrower"],
    };
    const defender = buildCalcStateFromPokemon(platinumBundle, "machamp", 40);

    const clearRes = calculateMatchup(platinumBundle, attacker, defender);
    const rainRes = calculateMatchup(platinumBundle, attacker, defender, {
      ...DEFAULT_FIELD_STATE,
      weather: "Rain",
    });

    // Surf boosted in Rain
    expect(rainRes.playerMoves[0].minDamage).toBeGreaterThan(
      clearRes.playerMoves[0].maxDamage,
    );
    // Flamethrower weakened in Rain
    expect(rainRes.playerMoves[1].maxDamage).toBeLessThan(
      clearRes.playerMoves[1].minDamage,
    );
  });

  it("computes effective speed with Choice Scarf, Paralysis, and Swift Swim", () => {
    const floatzel = buildCalcStateFromPokemon(platinumBundle, "floatzel", 50);
    floatzel.ability = "swift-swim";
    const garchomp = buildCalcStateFromPokemon(platinumBundle, "garchomp", 50);

    const base = calculateMatchup(platinumBundle, floatzel, garchomp);

    const scarfed = calculateMatchup(
      platinumBundle,
      { ...floatzel, heldItem: "choice-scarf" },
      garchomp,
    );
    expect(scarfed.playerSpeed).toBe(Math.floor(base.playerSpeed * 1.5));

    const paralyzed = calculateMatchup(
      platinumBundle,
      { ...floatzel, status: "par" },
      garchomp,
    );
    // Gen 4 paralysis is 0.25x
    expect(paralyzed.playerSpeed).toBe(Math.floor(base.playerSpeed * 0.25));

    const rainSwiftSwim = calculateMatchup(platinumBundle, floatzel, garchomp, {
      ...DEFAULT_FIELD_STATE,
      weather: "Rain",
    });
    expect(rainSwiftSwim.playerSpeed).toBe(base.playerSpeed * 2);
  });
});

describe("state builders and edge cases", () => {
  it("buildCalcStateFromPokemon auto-fills first 4 level-up moves <= level", () => {
    const starly = buildCalcStateFromPokemon(platinumBundle, "starly", 12);
    expect(starly).toEqual({
      pokemonSlug: "starly",
      label: "Starly",
      level: 12,
      ability: "keen-eye",
      nature: "hardy",
      heldItem: null,
      moves: ["tackle", "growl", "quick-attack", "wing-attack"],
      ivs: ZERO_SPREAD,
      evs: ZERO_SPREAD,
      boosts: ZERO_BOOSTS,
      status: "",
      curHpPercent: 100,
    });
  });

  it("buildCalcStateFromEncounter preserves Phase 2.5 build fields", () => {
    const record: EncounterRecord = {
      locationId: "sinnoh-route-201",
      outcome: "caught",
      pokemonSlug: "staraptor",
      nickname: "Talon",
      level: 48,
      status: "party",
      deathNote: "",
      caughtAt: "2026-01-01T00:00:00.000Z",
      ability: "intimidate",
      nature: "jolly",
      heldItem: "choice-band",
      moves: ["brave-bird", "close-combat", "u-turn", "quick-attack"],
      ivs: { ...MAX_IV_SPREAD },
      evs: {
        hp: 4,
        attack: 252,
        defense: 0,
        sp_atk: 0,
        sp_def: 0,
        speed: 252,
      },
    };

    const state = buildCalcStateFromEncounter(platinumBundle, record);
    expect(state.pokemonSlug).toBe("staraptor");
    expect(state.label).toBe("Talon");
    expect(state.level).toBe(48);
    expect(state.ability).toBe("intimidate");
    expect(state.nature).toBe("jolly");
    expect(state.heldItem).toBe("choice-band");
    expect(state.moves).toEqual([
      "brave-bird",
      "close-combat",
      "u-turn",
      "quick-attack",
    ]);
    expect(state.ivs).toEqual(MAX_IV_SPREAD);
    expect(state.evs.attack).toBe(252);
  });

  it("buildCalcStateFromEncounter falls back to latest 4 level-up moves when moves are empty", () => {
    const record: EncounterRecord = {
      locationId: "sinnoh-route-201",
      outcome: "caught",
      pokemonSlug: "starly",
      nickname: "",
      level: 37,
      status: "party",
      deathNote: "",
      caughtAt: "2026-01-01T00:00:00.000Z",
    };

    const state = buildCalcStateFromEncounter(platinumBundle, record);
    expect(state.label).toBe("Starly");
    expect(state.moves).toEqual([
      "aerial-ace",
      "take-down",
      "agility",
      "brave-bird",
    ]);
  });

  it("buildCalcStateFromTrainerPokemon loads Roark's Cranidos accurately", () => {
    const cranidosMon = platinumBundle.trainers["leader-roark"].party[2];
    const state = buildCalcStateFromTrainerPokemon(platinumBundle, cranidosMon);

    expect(state.pokemonSlug).toBe("cranidos");
    expect(state.label).toBe("Cranidos");
    expect(state.level).toBe(14);
    expect(state.ability).toBe("mold-breaker");
    expect(state.nature).toBe("jolly");
    expect(state.heldItem).toBeNull();
    expect(state.moves).toEqual(["headbutt", "pursuit", "leer"]);
    expect(state.ivs).toEqual({
      hp: 6,
      attack: 6,
      defense: 6,
      sp_atk: 6,
      sp_def: 6,
      speed: 6,
    });
    expect(state.evs).toEqual(ZERO_SPREAD);
  });

  it("handles alternate forms, immunities, and unknown moves without throwing", () => {
    const giratina: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "giratina-origin", 50),
      moves: ["shadow-ball", "unknown-romhack-move"],
    };
    const starly = buildCalcStateFromPokemon(platinumBundle, "starly", 50);

    const res = calculateMatchup(platinumBundle, giratina, starly);
    expect(res.playerMoves).toHaveLength(2);
    // Ghost move vs Normal/Flying Starly -> immune
    expect(res.playerMoves[0].maxDamage).toBe(0);
    expect(res.playerMoves[0].koText).toBe("—");
    // Unknown move -> safe status-style 0 damage fallback
    expect(res.playerMoves[1].maxDamage).toBe(0);

    for (const formSlug of [
      "rotom-wash",
      "wormadam-plant",
      "deoxys-normal",
      "shaymin-land",
      "mr-mime",
      "nidoran-f",
    ]) {
      const formMon = buildCalcStateFromPokemon(platinumBundle, formSlug, 50);
      const formMatchup = calculateMatchup(platinumBundle, formMon, starly);
      expect(formMatchup.playerMaxHp).toBeGreaterThan(0);
    }
  });
});

describe("ROM hack calc accuracy patches", () => {
  const renPlatBundle = loadTestBundle("renegade-platinum");
  const radRedBundle = loadTestBundle("radical-red");
  const runAndBunBundle = loadTestBundle("run-and-bun");

  it("applies Gen 4 2.0x crits on Gen 4 + Fairy hacks (Renegade Platinum)", () => {
    const togekiss: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "togekiss", 50),
      ability: "serene-grace",
      moves: ["moonblast"],
    };
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "snorlax", 50),
      ability: "immunity",
      moves: ["body-slam"],
    };

    const normal = calculateMatchup(renPlatBundle, togekiss, snorlax).playerMoves[0];
    const crit = calculateMatchup(renPlatBundle, togekiss, snorlax, {
      ...DEFAULT_FIELD_STATE,
      isCrit: true,
    }).playerMoves[0];

    // Gen 4 crit should be ~2.0x non-crit (not Gen 6's 1.5x).
    const ratio = crit.maxDamage / normal.maxDamage;
    expect(ratio).toBeGreaterThan(1.9);
    expect(ratio).toBeLessThan(2.1);
    expect(crit.fullDesc).toContain("Gen 4 2x crit");
  });

  it("applies Frostbite (fbt) 0.5x Special damage without affecting Physical moves (Run & Bun)", () => {
    const blaziken: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "blaziken", 50),
      ability: "blaze",
      moves: ["flamethrower", "blaze-kick"],
    };
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "snorlax", 50),
      ability: "immunity",
      moves: ["body-slam"],
    };

    const healthy = calculateMatchup(runAndBunBundle, blaziken, snorlax);
    const frostbitten = calculateMatchup(
      runAndBunBundle,
      { ...blaziken, status: "fbt" },
      snorlax,
    );

    // Special move halved by Frostbite
    expect(frostbitten.playerMoves[0].maxDamage).toBeCloseTo(healthy.playerMoves[0].maxDamage * 0.5, -1);
    expect(frostbitten.playerMoves[0].maxDamage).toBeLessThan(healthy.playerMoves[0].maxDamage * 0.6);
    // Physical move unaffected
    expect(frostbitten.playerMoves[1].maxDamage).toBe(healthy.playerMoves[1].maxDamage);
  });

  it("applies Radical Red custom ability multipliers, immunities, and speed boosts", () => {
    const baseDefender: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "snorlax", 50),
      ability: "immunity",
      moves: ["flamethrower"],
    };

    // Feline Prowess (2x SpA) & Sage Power (1.5x SpA)
    const mewBase: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "mew", 50),
      ability: "synchronize",
      moves: ["psychic"],
    };
    const basePsychic = calculateMatchup(radRedBundle, mewBase, baseDefender).playerMoves[0].maxDamage;
    const felinePsychic = calculateMatchup(
      radRedBundle,
      { ...mewBase, ability: "feline-prowess" },
      baseDefender,
    ).playerMoves[0].maxDamage;
    const sagePsychic = calculateMatchup(
      radRedBundle,
      { ...mewBase, ability: "sage-power" },
      baseDefender,
    ).playerMoves[0].maxDamage;

    // Both are Sp. Atk stat modifiers applied inside the damage formula (not multipliers on the finished
    // roll), so the result is slightly below 2x / 1.5x of the base roll because of the formula's "+2" and floors.
    expect(basePsychic).toBe(57);
    expect(felinePsychic).toBe(111);
    expect(sagePsychic).toBe(84);

    // Striker (1.3x kicking moves)
    const kickBase: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "hitmonlee", 50),
      ability: "limber",
      moves: ["blaze-kick"],
    };
    const kickNormal = calculateMatchup(radRedBundle, kickBase, baseDefender).playerMoves[0].maxDamage;
    const kickStriker = calculateMatchup(
      radRedBundle,
      { ...kickBase, ability: "striker" },
      baseDefender,
    ).playerMoves[0].maxDamage;
    // Striker is a 1.3x base-power modifier (5325/4096) inside the formula, not a multiplier on the roll.
    expect(kickNormal).toBe(68);
    expect(kickStriker).toBe(89);

    // Bull Rush (1.2x power & 1.5x Speed)
    const bullNormal = calculateMatchup(radRedBundle, kickBase, baseDefender);
    const bullBoosted = calculateMatchup(
      radRedBundle,
      { ...kickBase, ability: "bull-rush" },
      baseDefender,
    );
    expect(bullBoosted.playerSpeed).toBe(Math.floor(bullNormal.playerSpeed * 1.5));
    expect(bullBoosted.playerMoves[0].maxDamage).toBe(Math.round(bullNormal.playerMoves[0].maxDamage * 1.2));

    // Blubber Defense (Multiscale clone: 0.5x at full HP, normal at 90% HP)
    const blubberFull = calculateMatchup(
      radRedBundle,
      mewBase,
      { ...baseDefender, ability: "blubber-defense", curHpPercent: 100 },
    ).playerMoves[0].maxDamage;
    const blubberChipped = calculateMatchup(
      radRedBundle,
      mewBase,
      { ...baseDefender, ability: "blubber-defense", curHpPercent: 90 },
    ).playerMoves[0].maxDamage;
    expect(blubberFull).toBeLessThan(blubberChipped * 0.6);

    // Cash Splash (Water Bubble clone: 2x Water, 0.5x incoming Fire)
    const waterAttacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "mew", 50),
      ability: "synchronize",
      moves: ["surf"],
    };
    const surfBase = calculateMatchup(radRedBundle, waterAttacker, baseDefender);
    const surfCash = calculateMatchup(
      radRedBundle,
      { ...waterAttacker, ability: "cash-splash" },
      baseDefender,
    );
    expect(surfCash.playerMoves[0].maxDamage).toBeGreaterThan(surfBase.playerMoves[0].maxDamage * 1.8);
    expect(surfCash.opponentMoves[0].maxDamage).toBeLessThan(surfBase.opponentMoves[0].maxDamage * 0.6);

    // Mountaineer (Rock immunity, bypassed by Mold Breaker)
    const rockAttacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "tyranitar", 50),
      ability: "unnerve",
      moves: ["stone-edge"],
    };
    const rockImmune = calculateMatchup(
      radRedBundle,
      rockAttacker,
      { ...baseDefender, ability: "mountaineer" },
    ).playerMoves[0];
    const rockMoldBreaker = calculateMatchup(
      radRedBundle,
      { ...rockAttacker, ability: "mold-breaker" },
      { ...baseDefender, ability: "mountaineer" },
    ).playerMoves[0];
    expect(rockImmune.maxDamage).toBe(0);
    expect(rockMoldBreaker.maxDamage).toBeGreaterThan(0);

    // Primal Armor (0.5x incoming SE) & Fatal Precision (1.2x outgoing SE)
    const fightAttacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "mew", 50),
      ability: "synchronize",
      moves: ["aura-sphere"],
    };
    const seBase = calculateMatchup(radRedBundle, fightAttacker, baseDefender).playerMoves[0].maxDamage;
    const sePrimal = calculateMatchup(
      radRedBundle,
      fightAttacker,
      { ...baseDefender, ability: "primal-armor" },
    ).playerMoves[0].maxDamage;
    const seFatal = calculateMatchup(
      radRedBundle,
      { ...fightAttacker, ability: "fatal-precision" },
      baseDefender,
    ).playerMoves[0].maxDamage;
    expect(sePrimal).toBe(Math.round(seBase * 0.5));
    expect(seFatal).toBe(Math.round(seBase * 1.2));

    // ORAORAORAORA! (1.5x punching moves, 2 hits)
    const punchAttacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "machamp", 50),
      ability: "no-guard",
      moves: ["ice-punch"],
    };
    const punchBase = calculateMatchup(radRedBundle, punchAttacker, baseDefender).playerMoves[0].maxDamage;
    const punchOra = calculateMatchup(
      radRedBundle,
      { ...punchAttacker, ability: "oraoraoraora" },
      baseDefender,
    ).playerMoves[0];
    expect(punchOra.maxDamage).toBe(Math.round(punchBase * 1.5));
    expect(punchOra.hits).toBe(2);

    // Bone Zone (ignores Flying immunity on Bonemerang)
    const marowak: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "marowak", 50),
      ability: "rock-head",
      moves: ["bonemerang"],
    };
    const pidgeot: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "pidgeot", 50),
      ability: "keen-eye",
      moves: ["air-slash"],
    };
    const boneBlocked = calculateMatchup(radRedBundle, marowak, pidgeot).playerMoves[0].maxDamage;
    const boneZoneHit = calculateMatchup(
      radRedBundle,
      { ...marowak, ability: "bone-zone" },
      pidgeot,
    ).playerMoves[0].maxDamage;
    expect(boneBlocked).toBe(0);
    expect(boneZoneHit).toBeGreaterThan(0);

    // Bad Company (prevents recoil)
    const recoilAttacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "staraptor", 50),
      ability: "intimidate",
      moves: ["brave-bird"],
    };
    const withRecoil = calculateMatchup(radRedBundle, recoilAttacker, baseDefender).playerMoves[0];
    const noRecoil = calculateMatchup(
      radRedBundle,
      { ...recoilAttacker, ability: "bad-company" },
      baseDefender,
    ).playerMoves[0];
    expect(withRecoil.recoilText).toBeTruthy();
    expect(noRecoil.recoilText).toBeUndefined();
  });

  it("uses mechanics_generation over base generation for battle mechanics (e.g. Gen 3 ROM hacks with Gen 8/9 mechanics)", () => {
    const gen3BaseWithGen8Mech = {
      ...platinumBundle,
      meta: { ...platinumBundle.meta, generation: 3, mechanics_generation: 8 },
    };
    const gen3Pure = {
      ...platinumBundle,
      meta: { ...platinumBundle.meta, generation: 3, mechanics_generation: null },
    };

    const paralyzedMon: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "pikachu", 50),
      status: "par",
      moves: ["thunderbolt"],
    };
    const healthyMon: CalcPokemonState = {
      ...buildCalcStateFromPokemon(platinumBundle, "pikachu", 50),
      moves: ["thunderbolt"],
    };

    const healthyRes = calculateMatchup(gen3BaseWithGen8Mech, healthyMon, healthyMon);
    const gen8ParRes = calculateMatchup(gen3BaseWithGen8Mech, paralyzedMon, healthyMon);
    const gen3ParRes = calculateMatchup(gen3Pure, paralyzedMon, healthyMon);

    // Gen 7+ paralysis halves speed (0.5x); Gen <= 6 paralysis quarters speed (0.25x).
    expect(gen8ParRes.playerSpeed).toBe(Math.floor(healthyRes.playerSpeed * 0.5));
    expect(gen3ParRes.playerSpeed).toBe(Math.floor(healthyRes.playerSpeed * 0.25));
  });
});

describe("Run & Bun calc accuracy", () => {
  const runAndBunBundle = loadTestBundle("run-and-bun");

  it("defaults Run & Bun trainer IVs to 31 (MAX_IV_SPREAD) even when ivs is null", () => {
    const brawlyScraggy = buildCalcStateFromTrainerPokemon(
      runAndBunBundle,
      runAndBunBundle.trainers["leader-brawly"].party[5],
    );
    expect(brawlyScraggy.ivs).toEqual(MAX_IV_SPREAD);

    for (const mon of runAndBunBundle.trainers["leader-roxanne"].party) {
      const state = buildCalcStateFromTrainerPokemon(runAndBunBundle, mon);
      expect(state.ivs).toEqual(MAX_IV_SPREAD);
    }

    const syntheticTrainerMon: TrainerPokemon = {
      pokemon_id: "pikachu",
      level: 20,
      ability: "static",
      nature: "timid",
      held_item: null,
      moves: ["thunderbolt"],
      ivs: null,
      evs: null,
    };
    const syntheticRunAndBun = buildCalcStateFromTrainerPokemon(
      runAndBunBundle,
      syntheticTrainerMon,
    );
    const syntheticPlatinum = buildCalcStateFromTrainerPokemon(
      platinumBundle,
      syntheticTrainerMon,
    );
    expect(syntheticRunAndBun.ivs).toEqual(MAX_IV_SPREAD);
    expect(syntheticPlatinum.ivs).toEqual(ZERO_SPREAD);
  });

  it("resolves dynamic 60 BP Hidden Power type (Grass) for Brawly's Poliwhirl vs Marshtomp", () => {
    const poliwhirl = buildCalcStateFromTrainerPokemon(
      runAndBunBundle,
      runAndBunBundle.trainers["leader-brawly"].party[4],
    );
    expect(poliwhirl.ivs).toEqual({
      hp: 30,
      attack: 31,
      defense: 31,
      sp_atk: 30,
      sp_def: 31,
      speed: 31,
    });

    const marshtomp = buildCalcStateFromPokemon(runAndBunBundle, "marshtomp", 20);
    const matchup = calculateMatchup(runAndBunBundle, poliwhirl, marshtomp);
    const hpMove = matchup.playerMoves.find((m) => m.moveSlug === "hidden-power");
    expect(hpMove).toBeDefined();
    expect(hpMove?.moveType).toBe("grass");

    // 4x super-effective 60 BP Grass Hidden Power matches 60 BP Magical Leaf identically
    const magicalLeafRes = calculateMatchup(
      runAndBunBundle,
      { ...poliwhirl, moves: ["magical-leaf"] },
      marshtomp,
    ).playerMoves[0];
    expect(hpMove?.minDamage).toBe(magicalLeafRes.minDamage);
    expect(hpMove?.maxDamage).toBe(magicalLeafRes.maxDamage);
    expect(hpMove?.maxDamage).toBeGreaterThan(matchup.playerMoves[0].maxDamage * 2.5);
  });

  it("applies Gen 8/PLA species weights for Low Kick, Reckless Wave Crash recoil, and Frostbite triggers", () => {
    const machamp: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "machamp", 50),
      ability: "no-guard",
      moves: ["low-kick", "rock-smash"],
    };
    const ursaluna: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "ursaluna", 50),
      ability: "bulletproof",
    };
    const bulbasaur = buildCalcStateFromPokemon(runAndBunBundle, "bulbasaur", 50);

    // Ursaluna (290 kg -> 120 BP) vs 40 BP Rock Smash = 3x; Bulbasaur (6.9 kg -> 20 BP) vs 40 BP = 0.5x (6x BP ratio)
    const vsUrsaluna = calculateMatchup(runAndBunBundle, machamp, ursaluna).playerMoves;
    const vsBulbasaur = calculateMatchup(runAndBunBundle, machamp, bulbasaur).playerMoves;
    expect(vsUrsaluna[0].maxDamage / vsUrsaluna[1].maxDamage).toBeGreaterThan(2.8);
    expect(vsUrsaluna[0].maxDamage / vsUrsaluna[1].maxDamage).toBeLessThan(3.1);
    expect(vsBulbasaur[0].maxDamage / vsBulbasaur[1].maxDamage).toBeCloseTo(0.5, 1);
    expect(vsUrsaluna[0].maxDamage).toBeGreaterThan(vsBulbasaur[0].maxDamage * 6);

    // Wave Crash boosted 1.2x by Reckless with recoilText
    const basculinBase: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "basculin", 50),
      ability: "mold-breaker",
      moves: ["wave-crash"],
    };
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "snorlax", 50),
      ability: "immunity",
    };
    const waveBase = calculateMatchup(runAndBunBundle, basculinBase, snorlax).playerMoves[0];
    const waveReckless = calculateMatchup(
      runAndBunBundle,
      { ...basculinBase, ability: "reckless" },
      snorlax,
    ).playerMoves[0];
    expect(waveReckless.maxDamage).toBe(Math.round(waveBase.maxDamage * 1.2));
    expect(waveReckless.recoilText).toBeTruthy();
    expect(waveReckless.recoilText).toContain("recoil");

    // Bitter Malice, Hex, Infernal Parade double BP on fbt without fake poison KO text
    const zoroark: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "zoroark-hisui", 50),
      moves: ["bitter-malice", "hex", "infernal-parade"],
    };
    const mew: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "mew", 50),
      ability: "synchronize",
    };
    const healthyFoes = calculateMatchup(runAndBunBundle, zoroark, mew).playerMoves;
    const fbtFoes = calculateMatchup(
      runAndBunBundle,
      zoroark,
      { ...mew, status: "fbt" },
    ).playerMoves;
    for (let i = 0; i < 3; i += 1) {
      expect(fbtFoes[i].maxDamage / healthyFoes[i].maxDamage).toBeGreaterThan(1.9);
      expect(fbtFoes[i].koText.toLowerCase()).not.toContain("poison");
      expect(fbtFoes[i].fullDesc.toLowerCase()).not.toContain("poison");
    }

    // Guts & Marvel Scale trigger on Frostbite (fbt)
    const ursaring: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "ursaring", 50),
      ability: "guts",
      moves: ["body-slam"],
    };
    const bodyHealthy = calculateMatchup(runAndBunBundle, ursaring, mew).playerMoves[0].maxDamage;
    const bodyFbt = calculateMatchup(
      runAndBunBundle,
      { ...ursaring, status: "fbt" },
      mew,
    ).playerMoves[0].maxDamage;
    expect(bodyFbt / bodyHealthy).toBeGreaterThan(1.4);

    const milotic: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "milotic", 50),
      ability: "marvel-scale",
    };
    const phyAtk: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "machamp", 50),
      ability: "no-guard",
      moves: ["strength"],
    };
    const marvelHealthy = calculateMatchup(runAndBunBundle, phyAtk, milotic).playerMoves[0].maxDamage;
    const marvelFbt = calculateMatchup(
      runAndBunBundle,
      phyAtk,
      { ...milotic, status: "fbt" },
    ).playerMoves[0].maxDamage;
    expect(marvelFbt / marvelHealthy).toBeGreaterThan(0.62);
    expect(marvelFbt / marvelHealthy).toBeLessThan(0.7);
  });

  it("applies Eviolite 1.5x defenses (~2/3 damage taken) on PLA pre-evolutions Ursaring and Qwilfish-Hisui", () => {
    const mew: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "mew", 50),
      ability: "synchronize",
      moves: ["strength", "aura-sphere"],
    };

    for (const slug of ["ursaring", "qwilfish-hisui"] as const) {
      const noItem = { ...buildCalcStateFromPokemon(runAndBunBundle, slug, 50), heldItem: null };
      const eviolite = { ...noItem, heldItem: "eviolite" };
      const baseRes = calculateMatchup(runAndBunBundle, mew, noItem).playerMoves;
      const evRes = calculateMatchup(runAndBunBundle, mew, eviolite).playerMoves;

      for (let i = 0; i < baseRes.length; i += 1) {
        const ratio = evRes[i].maxDamage / baseRes[i].maxDamage;
        expect(ratio).toBeGreaterThan(0.62);
        expect(ratio).toBeLessThan(0.71);
      }
    }
  });
});

describe("Renegade Platinum calc accuracy", () => {
  const renPlatBundle = loadTestBundle("renegade-platinum");
  const runAndBunBundle = loadTestBundle("run-and-bun");

  it("halves target Defense for Gen 4 Explosion and Self-Destruct", () => {
    const metagross: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "metagross", 50),
      ability: "clear-body",
      moves: ["explosion", "self-destruct", "double-edge"],
    };
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "snorlax", 50),
      ability: "immunity",
    };

    const gen4Res = calculateMatchup(renPlatBundle, metagross, snorlax).playerMoves;
    const gen6Bundle = {
      ...renPlatBundle,
      meta: { ...renPlatBundle.meta, mechanics_generation: 6 },
    };
    const gen6Res = calculateMatchup(gen6Bundle, metagross, snorlax).playerMoves;

    // Gen 4 Explosion & Self-Destruct deal ~2x Gen 6 non-halved damage (and >4x 120 BP Double-Edge)
    expect(gen4Res[0].maxDamage / gen6Res[0].maxDamage).toBeGreaterThan(1.95);
    expect(gen4Res[0].maxDamage / gen6Res[0].maxDamage).toBeLessThan(2.05);
    expect(gen4Res[1].maxDamage / gen6Res[1].maxDamage).toBeGreaterThan(1.95);
    expect(gen4Res[1].maxDamage / gen6Res[1].maxDamage).toBeLessThan(2.05);
    expect(gen4Res[0].maxDamage).toBeGreaterThan(gen4Res[2].maxDamage * 4);
  });

  it("keeps Knock Off at flat 65 BP without Gen 6's 1.5x held-item boost", () => {
    const weavile: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "weavile", 50),
      ability: "pressure",
      moves: ["knock-off"],
    };
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "snorlax", 50),
      ability: "immunity",
      heldItem: null,
    };

    const vsNoItem = calculateMatchup(renPlatBundle, weavile, snorlax).playerMoves[0];
    const vsLeftovers = calculateMatchup(
      renPlatBundle,
      weavile,
      { ...snorlax, heldItem: "leftovers" },
    ).playerMoves[0];

    expect(vsLeftovers.minDamage).toBe(vsNoItem.minDamage);
    expect(vsLeftovers.maxDamage).toBe(vsNoItem.maxDamage);
    expect(vsLeftovers.rolls).toEqual(vsNoItem.rolls);
  });

  it("applies Gen 4 Burn 0.5x reduction to non-Guts Facade while Guts + Burn deals 3x", () => {
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "snorlax", 50),
      ability: "immunity",
    };

    const staraptor: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "staraptor", 50),
      ability: "intimidate",
      moves: ["facade"],
    };
    const starHealthy = calculateMatchup(renPlatBundle, staraptor, snorlax).playerMoves[0].maxDamage;
    const starBurned = calculateMatchup(
      renPlatBundle,
      { ...staraptor, status: "brn" },
      snorlax,
    ).playerMoves[0].maxDamage;
    // 140 BP * 0.5 Burn = 70 effective BP (~1.0x healthy Facade)
    expect(starBurned / starHealthy).toBeGreaterThan(0.95);
    expect(starBurned / starHealthy).toBeLessThan(1.05);

    const swellow: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "swellow", 50),
      ability: "guts",
      moves: ["facade"],
    };
    const swellowHealthy = calculateMatchup(renPlatBundle, swellow, snorlax).playerMoves[0].maxDamage;
    const swellowBurned = calculateMatchup(
      renPlatBundle,
      { ...swellow, status: "brn" },
      snorlax,
    ).playerMoves[0].maxDamage;
    // 140 BP * 1.5 Guts = 210 effective BP (~3.0x healthy Facade)
    expect(swellowBurned / swellowHealthy).toBeGreaterThan(2.9);
    expect(swellowBurned / swellowHealthy).toBeLessThan(3.05);
  });

  it("computes Return (102 BP), Super Fang (50% current HP / Ghost rules), and Gen 4 30-70 BP Hidden Power", () => {
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "snorlax", 50),
      ability: "immunity",
    };
    const staraptor: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "staraptor", 50),
      ability: "intimidate",
      moves: ["return"],
    };
    const returnRes = calculateMatchup(renPlatBundle, staraptor, snorlax).playerMoves[0];
    expect(returnRes.maxDamage).toBeGreaterThan(100);

    // Super Fang: 50% current HP, 0 vs Ghost in Gen 4 unless Scrappy, hits Ghost in Run & Bun (Dark-type)
    const raticateRp: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "raticate", 50),
      ability: "run-away",
      moves: ["super-fang"],
    };
    const gengarRp = buildCalcStateFromPokemon(renPlatBundle, "gengar", 50);
    const sfSnorlax = calculateMatchup(renPlatBundle, raticateRp, snorlax);
    expect(sfSnorlax.playerMoves[0].maxDamage).toBe(Math.floor(sfSnorlax.opponentMaxHp / 2));

    const sfGengarNormal = calculateMatchup(renPlatBundle, raticateRp, gengarRp);
    expect(sfGengarNormal.playerMoves[0].maxDamage).toBe(0);

    const sfGengarScrappy = calculateMatchup(
      renPlatBundle,
      { ...raticateRp, ability: "scrappy" },
      gengarRp,
    );
    expect(sfGengarScrappy.playerMoves[0].maxDamage).toBe(
      Math.floor(sfGengarScrappy.opponentMaxHp / 2),
    );

    const raticateRb: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBunBundle, "raticate", 50),
      ability: "run-away",
      moves: ["super-fang"],
    };
    const gengarRb = buildCalcStateFromPokemon(runAndBunBundle, "gengar", 50);
    const sfDarkGengar = calculateMatchup(runAndBunBundle, raticateRb, gengarRb);
    expect(sfDarkGengar.playerMoves[0].moveType).toBe("dark");
    expect(sfDarkGengar.playerMoves[0].maxDamage).toBe(
      Math.floor(sfDarkGengar.opponentMaxHp / 2),
    );

    // Gen 4 Hidden Power scales between 70 BP (all 31 IVs) and 30 BP (all 29 IVs) Dark
    const alakazamBase: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renPlatBundle, "alakazam", 50),
      moves: ["hidden-power"],
    };
    const hp70 = calculateMatchup(
      renPlatBundle,
      { ...alakazamBase, ivs: MAX_IV_SPREAD },
      snorlax,
    ).playerMoves[0];
    const hp30 = calculateMatchup(
      renPlatBundle,
      {
        ...alakazamBase,
        ivs: { hp: 29, attack: 29, defense: 29, sp_atk: 29, sp_def: 29, speed: 29 },
      },
      snorlax,
    ).playerMoves[0];
    expect(hp70.moveType).toBe("dark");
    expect(hp30.moveType).toBe("dark");
    expect(hp70.maxDamage / hp30.maxDamage).toBeGreaterThan(2.15);
    expect(hp70.maxDamage / hp30.maxDamage).toBeLessThan(2.4);
  });
});

describe("Radical Red & Radical Red Hardcore calc accuracy", () => {
  const radRedBundle = loadTestBundle("radical-red");
  const radRedHcBundle = loadTestBundle("radical-red-hardcore");

  it("auto-transforms Mega, Primal, Crowned, Eternamax, and Ultra Necrozma trainer sets", () => {
    // Erika's Venusaur -> venusaur-mega with Thick Fat (halves Fire/Ice damage)
    const erikaVenusaur = buildCalcStateFromTrainerPokemon(
      radRedBundle,
      radRedBundle.trainers["leader-erika"].party[2],
    );
    expect(erikaVenusaur.pokemonSlug).toBe("venusaur-mega");
    expect(erikaVenusaur.ability).toBe("thick-fat");

    const charizard: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "charizard", 50),
      ability: "blaze",
      moves: ["flamethrower"],
    };
    const nonThickFatVenu: CalcPokemonState = {
      ...erikaVenusaur,
      ability: "overgrow",
    };
    const vsThickFat = calculateMatchup(radRedBundle, charizard, erikaVenusaur).playerMoves[0].maxDamage;
    const vsOvergrow = calculateMatchup(radRedBundle, charizard, nonThickFatVenu).playerMoves[0].maxDamage;
    expect(vsThickFat).toBeLessThan(vsOvergrow * 0.55);

    // Sabrina's Gardevoir -> gardevoir-mega with Pixilate
    const sabrinaGardevoir = buildCalcStateFromTrainerPokemon(
      radRedBundle,
      radRedBundle.trainers["leader-sabrina"].party[5],
    );
    expect(sabrinaGardevoir.pokemonSlug).toBe("gardevoir-mega");
    expect(sabrinaGardevoir.ability).toBe("pixilate");

    // Lance's Dialga -> dialga-primal with Primal Armor and NO extra 1.2x Adamant Orb Dragon boost
    const lanceDialga = buildCalcStateFromTrainerPokemon(
      radRedBundle,
      radRedBundle.trainers["elite-four-lance-1"].party[4],
    );
    expect(lanceDialga.pokemonSlug).toBe("dialga-primal");
    expect(lanceDialga.ability).toBe("primal-armor");

    const dragonite: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "dragonite", 83),
      ability: "inner-focus",
    };
    const withOrb = calculateMatchup(radRedBundle, lanceDialga, dragonite).playerMoves[0].maxDamage;
    const withoutOrb = calculateMatchup(
      radRedBundle,
      { ...lanceDialga, heldItem: null },
      dragonite,
    ).playerMoves[0].maxDamage;
    expect(withOrb).toBe(withoutOrb);

    // Bruno's Zacian -> zacian-crowned (Fairy/Steel) with active Intrepid Sword (+1 Atk)
    const brunoZacian = buildCalcStateFromTrainerPokemon(
      radRedBundle,
      radRedBundle.trainers["elite-four-bruno-1"].party[4],
    );
    expect(brunoZacian.pokemonSlug).toBe("zacian-crowned");
    expect(brunoZacian.ability).toBe("intrepid-sword");
    expect(radRedBundle.pokemon[brunoZacian.pokemonSlug].types).toEqual(["fairy", "steel"]);

    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "snorlax", 83),
      ability: "immunity",
    };
    const zacianBoosted = calculateMatchup(radRedBundle, brunoZacian, snorlax).playerMoves[1].maxDamage;
    const zacianUnboosted = calculateMatchup(
      radRedBundle,
      { ...brunoZacian, abilityOn: false },
      snorlax,
    ).playerMoves[1].maxDamage;
    expect(zacianBoosted / zacianUnboosted).toBeGreaterThan(1.48);
    expect(zacianBoosted / zacianUnboosted).toBeLessThan(1.52);

    // Hardcore Champion Blue: Kyogre-Primal, Eternatus-Eternamax, Necrozma-Ultra (both dawn & dusk)
    const hcParty = radRedHcBundle.trainers["champion-blue-1"].party;
    expect(buildCalcStateFromTrainerPokemon(radRedHcBundle, hcParty[0]).pokemonSlug).toBe("kyogre-primal");
    expect(buildCalcStateFromTrainerPokemon(radRedHcBundle, hcParty[2]).pokemonSlug).toBe(
      "eternatus-eternamax",
    );
    expect(buildCalcStateFromTrainerPokemon(radRedHcBundle, hcParty[3]).pokemonSlug).toBe(
      "necrozma-ultra",
    );
    expect(resolveHeldItemTransformation(radRedHcBundle, "necrozma-dusk", "necrozium-z")).toBe(
      "necrozma-ultra",
    );
  });

  it("resolves Ogerpon Mask and Paldean Tauros species aliases for Ivy Cudgel and Raging Bull", () => {
    const scizor: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "scizor", 50),
      ability: "swarm",
    };
    const ogerponNoMask: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "ogerpon-hearthflame-mask", 50),
      heldItem: null,
      moves: ["ivy-cudgel"],
    };
    const ogerponWithMask: CalcPokemonState = {
      ...ogerponNoMask,
      heldItem: "hearthflame-mask",
    };

    const cudgelNoMask = calculateMatchup(radRedBundle, ogerponNoMask, scizor).playerMoves[0];
    const cudgelMask = calculateMatchup(radRedBundle, ogerponWithMask, scizor).playerMoves[0];
    expect(cudgelNoMask.moveType).toBe("fire");
    expect(cudgelMask.moveType).toBe("fire");
    expect(cudgelMask.maxDamage / cudgelNoMask.maxDamage).toBeGreaterThan(1.15);
    expect(cudgelMask.maxDamage / cudgelNoMask.maxDamage).toBeLessThan(1.25);

    const taurosAqua: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "tauros-paldea-aqua-breed", 50),
      moves: ["raging-bull"],
    };
    const charizard: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "charizard", 50),
      ability: "blaze",
    };
    const ragingBull = calculateMatchup(radRedBundle, taurosAqua, charizard).playerMoves[0];
    expect(ragingBull.moveType).toBe("water");
    expect(ragingBull.maxDamage).toBeGreaterThan(140);
  });

  it("activates Protosynthesis in Sun / Booster Energy and Quark Drive in Electric Terrain", () => {
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "snorlax", 50),
      ability: "immunity",
    };

    const greatTusk: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "great-tusk", 50),
      moves: ["headlong-rush"],
    };
    const tuskClear = calculateMatchup(radRedBundle, greatTusk, snorlax).playerMoves[0].maxDamage;
    const tuskSun = calculateMatchup(radRedBundle, greatTusk, snorlax, {
      ...DEFAULT_FIELD_STATE,
      weather: "Sun",
    }).playerMoves[0].maxDamage;
    const tuskBooster = calculateMatchup(
      radRedBundle,
      { ...greatTusk, heldItem: "booster-energy" },
      snorlax,
    ).playerMoves[0].maxDamage;
    expect(tuskSun / tuskClear).toBeGreaterThan(1.25);
    expect(tuskBooster).toBe(tuskSun);

    const flutterMane: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "flutter-mane", 50),
      nature: "timid",
      ivs: { hp: 31, attack: 0, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 },
      moves: ["moonblast"],
    };
    const flutterClear = calculateMatchup(radRedBundle, flutterMane, snorlax).playerSpeed;
    const flutterSun = calculateMatchup(radRedBundle, flutterMane, snorlax, {
      ...DEFAULT_FIELD_STATE,
      weather: "Sun",
    }).playerSpeed;
    expect(flutterSun).toBe(Math.floor(flutterClear * 1.5));

    const ironHands: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "iron-hands", 50),
      moves: ["close-combat"],
    };
    const handsClear = calculateMatchup(radRedBundle, ironHands, snorlax).playerMoves[0].maxDamage;
    const handsElec = calculateMatchup(radRedBundle, ironHands, snorlax, {
      ...DEFAULT_FIELD_STATE,
      terrain: "Electric",
    }).playerMoves[0].maxDamage;
    expect(handsElec / handsClear).toBeGreaterThan(1.25);

    const ironValiant: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "iron-valiant", 50),
      nature: "timid",
      ivs: { hp: 31, attack: 0, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 },
      moves: ["moonblast"],
    };
    const valiantClear = calculateMatchup(radRedBundle, ironValiant, snorlax).playerSpeed;
    const valiantElec = calculateMatchup(radRedBundle, ironValiant, snorlax, {
      ...DEFAULT_FIELD_STATE,
      terrain: "Electric",
    }).playerSpeed;
    expect(valiantElec).toBe(Math.floor(valiantClear * 1.5));
  });

  it("handles dual-type Bone Zone, unignorable Primal Armor, ORAORAORAORA vs Blubber Defense, Blazing Soul, and hazard immunities", () => {
    // Dual-type Bone Zone: Marowak Bonemerang vs Charizard (Fire/Flying, 85 Def) deals 2x of Normal (85 Def)
    const marowak: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "marowak", 50),
      ability: "bone-zone",
      moves: ["bonemerang"],
    };
    const charizard85Def: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "charizard", 50),
      ability: "blaze",
      ivs: { hp: 0, attack: 0, defense: 4, sp_atk: 0, sp_def: 0, speed: 0 },
    };
    const kangaskhan85Def: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "kangaskhan", 50),
      ability: "scrappy",
    };
    const vsCharizard = calculateMatchup(radRedBundle, marowak, charizard85Def).playerMoves[0].maxDamage;
    const vsKangaskhan = calculateMatchup(radRedBundle, marowak, kangaskhan85Def).playerMoves[0].maxDamage;
    expect(vsCharizard).toBe(vsKangaskhan * 2);

    // Primal Armor still halves SE damage even against Mold Breaker
    const excadrill: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "excadrill", 83),
      ability: "mold-breaker",
      moves: ["earthquake"],
    };
    const dialgaPrimal: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "dialga-primal", 83),
      ability: "primal-armor",
    };
    const sePrimal = calculateMatchup(radRedBundle, excadrill, dialgaPrimal).playerMoves[0].maxDamage;
    const seNoPrimal = calculateMatchup(
      radRedBundle,
      excadrill,
      { ...dialgaPrimal, ability: "pressure" },
    ).playerMoves[0].maxDamage;
    expect(sePrimal).toBe(Math.round(seNoPrimal * 0.5));

    // ORAORAORAORA! into full-HP Blubber Defense deals 2.0x shielded single hit (~1.0x unshielded)
    const machamp: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "machamp", 50),
      ability: "oraoraoraora",
      moves: ["ice-punch"],
    };
    const snorlaxBlubber: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "snorlax", 50),
      ability: "blubber-defense",
      curHpPercent: 100,
    };
    const shieldedSingle = calculateMatchup(
      radRedBundle,
      { ...machamp, ability: "no-guard" },
      snorlaxBlubber,
    ).playerMoves[0].maxDamage;
    const unshieldedSingle = calculateMatchup(
      radRedBundle,
      { ...machamp, ability: "no-guard" },
      { ...snorlaxBlubber, ability: "immunity" },
    ).playerMoves[0].maxDamage;
    const oraVsBlubber = calculateMatchup(radRedBundle, machamp, snorlaxBlubber).playerMoves[0].maxDamage;
    expect(oraVsBlubber).toBe(shieldedSingle * 2);
    expect(Math.abs(oraVsBlubber - unshieldedSingle)).toBeLessThanOrEqual(1);

    // Blazing Soul at 100% HP gives Fire moves +1 priority -> blocked (0 dmg) in Psychic Terrain; 80% HP hits
    const typhlosion: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "typhlosion", 50),
      ability: "blazing-soul",
      moves: ["flamethrower"],
    };
    const snorlaxGrounded: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "snorlax", 50),
      ability: "immunity",
    };
    const psychicTerrain: CalcFieldState = { ...DEFAULT_FIELD_STATE, terrain: "Psychic" };
    const blazingFull = calculateMatchup(
      radRedBundle,
      { ...typhlosion, curHpPercent: 100 },
      snorlaxGrounded,
      psychicTerrain,
    ).playerMoves[0].maxDamage;
    const blazingChipped = calculateMatchup(
      radRedBundle,
      { ...typhlosion, curHpPercent: 80 },
      snorlaxGrounded,
      psychicTerrain,
    ).playerMoves[0].maxDamage;
    expect(blazingFull).toBe(0);
    expect(blazingChipped).toBeGreaterThan(50);

    // Mountaineer ignores Stealth Rock; Frozen Mist ignores both Stealth Rock and 3 layers of Spikes
    const hazardField: CalcFieldState = {
      ...DEFAULT_FIELD_STATE,
      opponentSide: { ...DEFAULT_SIDE_FIELD, isSR: true, spikes: 3 },
    };
    const blastoise: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "blastoise", 50),
      ability: "torrent",
      moves: ["surf"],
    };
    const crustleMountaineer: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "crustle", 50),
      ability: "mountaineer",
    };
    const surfMountaineer = calculateMatchup(radRedBundle, blastoise, crustleMountaineer, hazardField).playerMoves[0];
    const surfShell = calculateMatchup(
      radRedBundle,
      blastoise,
      { ...crustleMountaineer, ability: "shell-armor" },
      hazardField,
    ).playerMoves[0];
    expect(surfMountaineer.fullDesc).not.toContain("Stealth Rock");
    expect(surfShell.fullDesc).toContain("Stealth Rock");

    const charizardFire: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "charizard", 50),
      ability: "blaze",
      moves: ["flamethrower"],
    };
    const regiceFrozenMist: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "regice", 50),
      ability: "frozen-mist",
    };
    const fireFrozen = calculateMatchup(radRedBundle, charizardFire, regiceFrozenMist, hazardField).playerMoves[0];
    const fireClearBody = calculateMatchup(
      radRedBundle,
      charizardFire,
      { ...regiceFrozenMist, ability: "clear-body" },
      hazardField,
    ).playerMoves[0];
    expect(fireFrozen.fullDesc).not.toContain("Stealth Rock");
    expect(fireFrozen.fullDesc).not.toContain("Spikes");
    expect(fireClearBody.fullDesc).toContain("Stealth Rock");
    expect(fireClearBody.fullDesc).toContain("Spikes");
  });

  it("handles Radical Red custom moves, ability/item multipliers, and Farfetch'd / Porygon-Z speed items", () => {
    const granbull: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "granbull", 50),
      ability: "quick-feet",
    };
    const farfetchd: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "farfetchd", 50),
      ability: "inner-focus",
      moves: ["sonic-slash", "shadow-claw", "cut"],
    };

    // Sonic Slash: 80 BP (<2x speed), 120 BP (>=2x speed), 140 BP (>=3x speed)
    const ssBase = calculateMatchup(radRedBundle, farfetchd, granbull).playerMoves[0].maxDamage;
    const ss2x = calculateMatchup(
      radRedBundle,
      { ...farfetchd, boosts: { ...farfetchd.boosts, speed: 2 } },
      granbull,
    ).playerMoves[0].maxDamage;
    const ss3x = calculateMatchup(
      radRedBundle,
      { ...farfetchd, boosts: { ...farfetchd.boosts, speed: 4 } },
      granbull,
    ).playerMoves[0].maxDamage;
    expect(ss2x / ssBase).toBeCloseTo(120 / 80, 1);
    expect(ss3x / ssBase).toBeCloseTo(140 / 80, 1);

    // Sharpness 1.5x on Sonic Slash, Shadow Claw, and Cut
    const innerMoves = calculateMatchup(radRedBundle, farfetchd, granbull).playerMoves;
    const sharpMoves = calculateMatchup(
      radRedBundle,
      { ...farfetchd, ability: "sharpness" },
      granbull,
    ).playerMoves;
    for (let i = 0; i < 3; i += 1) {
      expect(sharpMoves[i].maxDamage / innerMoves[i].maxDamage).toBeGreaterThan(1.45);
      expect(sharpMoves[i].maxDamage / innerMoves[i].maxDamage).toBeLessThan(1.55);
    }

    // Draco Barrage hits Fairy (Clefable) and switches physical/special by Atk vs SpA
    const clefable: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "clefable", 50),
      ability: "unaware",
    };
    const eternatus: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "eternatus", 50),
      moves: ["draco-barrage"],
    };
    const haxorus: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "haxorus", 50),
      ability: "mold-breaker",
      moves: ["draco-barrage"],
    };
    const dracoSpecial = calculateMatchup(radRedBundle, eternatus, clefable).playerMoves[0];
    const dracoPhysical = calculateMatchup(radRedBundle, haxorus, clefable).playerMoves[0];
    expect(dracoSpecial.category).toBe("special");
    expect(dracoSpecial.maxDamage).toBeGreaterThan(0);
    expect(dracoPhysical.category).toBe("physical");
    expect(dracoPhysical.maxDamage).toBeGreaterThan(0);

    // Soul Robbery steals +2 SpA / +2 SpD boosts from defender
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "snorlax", 50),
      ability: "immunity",
    };
    const mewSoul: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "mew", 50),
      ability: "synchronize",
      moves: ["soul-robbery", "psychic"],
    };
    const vsUnboosted = calculateMatchup(radRedBundle, mewSoul, snorlax).playerMoves;
    const vsBoosted = calculateMatchup(
      radRedBundle,
      mewSoul,
      { ...snorlax, boosts: { ...snorlax.boosts, sp_atk: 2, sp_def: 2 } },
    ).playerMoves;
    // Soul Robbery gains +2 SpA and strips defender's +2 SpD (~2x vs unboosted), while Psychic hits +2 SpD (~0.5x)
    expect(vsBoosted[0].maxDamage).toBeGreaterThan(vsUnboosted[0].maxDamage * 1.8);
    expect(vsBoosted[1].maxDamage).toBeLessThan(vsUnboosted[1].maxDamage * 0.6);

    // Aqua Fang 1.5x with Strong Jaw
    const sharpedo: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "sharpedo", 50),
      ability: "rough-skin",
      moves: ["aqua-fang"],
    };
    const aquaBase = calculateMatchup(radRedBundle, sharpedo, snorlax).playerMoves[0].maxDamage;
    const aquaJaw = calculateMatchup(
      radRedBundle,
      { ...sharpedo, ability: "strong-jaw" },
      snorlax,
    ).playerMoves[0].maxDamage;
    expect(aquaJaw).toBe(Math.round(aquaBase * 1.5));

    // Triple Kick 2x vanilla Gen 9 damage (20+40+60 = 120 BP vs 60 BP)
    const hitmontop: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "hitmontop", 50),
      ability: "intimidate",
      moves: ["triple-kick"],
    };
    const rrTriple = calculateMatchup(radRedBundle, hitmontop, snorlax).playerMoves[0].maxDamage;
    const nonRrBundle = { ...radRedBundle, meta: { ...radRedBundle.meta, id: "scarlet" } };
    const vanillaTriple = calculateMatchup(nonRrBundle, hitmontop, snorlax).playerMoves[0].maxDamage;
    expect(rrTriple).toBe(vanillaTriple * 2);

    // RR Iron Fist (1.3x) & Fighting Gem (1.5x)
    const machamp: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "machamp", 50),
      ability: "no-guard",
      moves: ["ice-punch", "close-combat"],
    };
    const machampBase = calculateMatchup(radRedBundle, machamp, snorlax).playerMoves;
    const machampIronFist = calculateMatchup(
      radRedBundle,
      { ...machamp, ability: "iron-fist" },
      snorlax,
    ).playerMoves[0].maxDamage;
    const machampGem = calculateMatchup(
      radRedBundle,
      { ...machamp, heldItem: "fighting-gem" },
      snorlax,
    ).playerMoves[1].maxDamage;
    expect(machampIronFist).toBe(Math.round(machampBase[0].maxDamage * 1.3));
    expect(machampGem / machampBase[1].maxDamage).toBeGreaterThan(1.48);
    expect(machampGem / machampBase[1].maxDamage).toBeLessThan(1.52);

    // RR Transistor (1.5x Electric)
    const regieleki: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "regieleki", 50),
      ability: "clear-body",
      moves: ["thunderbolt"],
    };
    const tboltBase = calculateMatchup(radRedBundle, regieleki, snorlax).playerMoves[0].maxDamage;
    const tboltTransistor = calculateMatchup(
      radRedBundle,
      { ...regieleki, ability: "transistor" },
      snorlax,
    ).playerMoves[0].maxDamage;
    expect(tboltTransistor / tboltBase).toBeGreaterThan(1.45);
    expect(tboltTransistor / tboltBase).toBeLessThan(1.55);

    // RR Electirizer on Electivire (1.5x Fighting)
    const electivire: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRedBundle, "electivire", 50),
      ability: "motor-drive",
      moves: ["close-combat"],
    };
    const ccBase = calculateMatchup(radRedBundle, electivire, snorlax).playerMoves[0].maxDamage;
    const ccElectirizer = calculateMatchup(
      radRedBundle,
      { ...electivire, heldItem: "electirizer" },
      snorlax,
    ).playerMoves[0].maxDamage;
    expect(ccElectirizer).toBe(Math.round(ccBase * 1.5));

    // RR Leek on Farfetch'd (1.5x Speed) & Up-Grade on Porygon-Z (1.5x Speed)
    const farfBaseSpeed = calculateMatchup(radRedBundle, farfetchd, snorlax).playerSpeed;
    const farfLeekSpeed = calculateMatchup(
      radRedBundle,
      { ...farfetchd, heldItem: "leek" },
      snorlax,
    ).playerSpeed;
    expect(farfLeekSpeed).toBe(Math.floor(farfBaseSpeed * 1.5));

    const porygonZ = buildCalcStateFromPokemon(radRedBundle, "porygon-z", 50);
    const pzBaseSpeed = calculateMatchup(radRedBundle, porygonZ, snorlax).playerSpeed;
    const pzUpgradeSpeed = calculateMatchup(
      radRedBundle,
      { ...porygonZ, heldItem: "up-grade" },
      snorlax,
    ).playerSpeed;
    expect(pzUpgradeSpeed).toBe(Math.floor(pzBaseSpeed * 1.5));
  });
});

describe("generation-accurate engine handling (bughunt)", () => {
  const redBundle = loadTestBundle("red");
  const crystalBundle = loadTestBundle("crystal");
  const emeraldBundle = loadTestBundle("emerald");
  const blackBundle = loadTestBundle("black");
  const renPlatBundle = loadTestBundle("renegade-platinum");
  const ZERO_BOOSTS_SPEED = (speed: number) => ({ ...ZERO_BOOSTS, speed });
  // Lv. 50, 0 IV / 0 EV / neutral nature stats (Gen 3+), and 0 DV / 0 Stat Exp stats (Gen 1-2).
  const stat50 = (base: number, iv = 0) => Math.floor(((2 * base + iv) * 50) / 100) + 5;
  // Gen 4 damage formula (DPP): base damage -> pre-random mods (floored) -> +2 -> crit -> random -> STAB -> type.
  const gen4Rolls = (bp: number, atk: number, def: number, o: { pre?: number[]; crit?: number; stab?: number; eff?: number } = {}) => {
    let base = Math.floor(Math.floor((22 * bp * atk) / 50) / def);
    for (const m of o.pre ?? []) base = Math.floor(base * m);
    base = (base + 2) * (o.crit ?? 1);
    return Array.from({ length: 16 }, (_, i) => {
      let d = Math.floor((base * (85 + i)) / 100);
      d = Math.floor(d * (o.stab ?? 1));
      return Math.max(1, Math.floor(d * (o.eff ?? 1)));
    });
  };

  it("halves Defense exactly once for Explosion in vanilla Gen 1 and Gen 4 engines", () => {
    const golemPt = { ...buildCalcStateFromPokemon(platinumBundle, "golem", 50), ability: "rock-head", moves: ["explosion"] };
    const snorlaxPt = { ...buildCalcStateFromPokemon(platinumBundle, "snorlax", 50), ability: "immunity" };
    const pt = calculateMatchup(platinumBundle, golemPt, snorlaxPt).playerMoves[0];
    const ptAtk = stat50(platinumBundle.pokemon.golem.base_stats.attack);
    const ptDef = Math.floor(stat50(platinumBundle.pokemon.snorlax.base_stats.defense) / 2);
    // Golem 115 Atk vs Snorlax 70 Def -> 35: floor(floor(22*250*115/50)/35) + 2 = 363
    expect(pt.rolls).toEqual(gen4Rolls(250, ptAtk, ptDef));
    expect([pt.minDamage, pt.maxDamage]).toEqual([308, 363]);

    const golemRed = { ...buildCalcStateFromPokemon(redBundle, "golem", 50), moves: ["explosion"] };
    const red = calculateMatchup(redBundle, golemRed, buildCalcStateFromPokemon(redBundle, "snorlax", 50)).playerMoves[0];
    // Gen 1: floor(floor(22 * 170 * A / floor(D / 2)) / 50) + 2, random 217-255 / 255.
    const redAtk = stat50(redBundle.pokemon.golem.base_stats.attack);
    const redDef = Math.floor(stat50(redBundle.pokemon.snorlax.base_stats.defense) / 2);
    const redMax = Math.floor(Math.floor((22 * 170 * redAtk) / redDef) / 50) + 2;
    expect(red.maxDamage).toBe(redMax);
    expect(red.minDamage).toBe(Math.floor((redMax * 217) / 255));
    // 16 displayed rolls are sampled from Gen 1-2's 39 rolls but keep the true endpoints.
    expect(red.rolls[0]).toBe(red.minDamage);
    expect(red.rolls[15]).toBe(red.maxDamage);
  });

  it("applies Burn to Facade exactly once in Gen 3 and Gen 5 engines", () => {
    // Snorlax (115 Atk) burned Facade (140 BP) vs Golem (135 Def), STAB, Normal vs Rock/Ground = 0.5x.
    for (const [bundle, expected] of [[emeraldBundle, [17, 21]], [blackBundle, [16, 20]]] as const) {
      const snorlax = { ...buildCalcStateFromPokemon(bundle, "snorlax", 50), ability: "thick-fat", moves: ["facade"], status: "brn" as const };
      const golem = { ...buildCalcStateFromPokemon(bundle, "golem", 50), ability: "rock-head" };
      expect(bundle.pokemon.golem.base_stats.defense).toBe(130);
      const res = calculateMatchup(bundle, snorlax, golem).playerMoves[0];
      expect([res.minDamage, res.maxDamage]).toEqual(expected);
    }
  });

  it("uses the Gen 4 damage formula (not Gen 6) for Renegade Platinum, including 2x crits", () => {
    const togekiss = { ...buildCalcStateFromPokemon(renPlatBundle, "togekiss", 50), ability: "serene-grace", moves: ["moonblast"] };
    const snorlax = { ...buildCalcStateFromPokemon(renPlatBundle, "snorlax", 50), ability: "immunity" };
    const crit = calculateMatchup(renPlatBundle, togekiss, snorlax, { ...DEFAULT_FIELD_STATE, isCrit: true }).playerMoves[0];
    // 125 SpA vs 115 SpD, 95 BP: floor(floor(22*95*125/50)/115) + 2 = 47, x2 crit = 94, STAB 1.5 -> 118-141
    expect(crit.rolls).toEqual(gen4Rolls(95, 125, 115, { crit: 2, stab: 1.5 }));
    expect([crit.minDamage, crit.maxDamage]).toEqual([118, 141]);

    // Rain applies before the +2 and is floored in Gen 4 (Gen 6 engine gave 84-100).
    const kyogre = { ...buildCalcStateFromPokemon(renPlatBundle, "kyogre", 50), ability: "drizzle", moves: ["surf"] };
    const blissey = { ...buildCalcStateFromPokemon(renPlatBundle, "blissey", 50), ability: "natural-cure" };
    const rain = calculateMatchup(renPlatBundle, kyogre, blissey, { ...DEFAULT_FIELD_STATE, weather: "Rain" }).playerMoves[0];
    const surfBp = renPlatBundle.moves.surf.power ?? 0;
    expect(rain.rolls).toEqual(gen4Rolls(surfBp, stat50(150), stat50(135), { pre: [1.5], stab: 1.5 }));
    expect([rain.minDamage, rain.maxDamage]).toEqual([84, 99]);

    // Fairy type chart still applies on the Gen 4 engine.
    const dragonite = { ...buildCalcStateFromPokemon(renPlatBundle, "dragonite", 50), ability: "inner-focus", moves: ["dragon-claw"] };
    expect(calculateMatchup(renPlatBundle, dragonite, togekiss).playerMoves[0].maxDamage).toBe(0);
  });

  it("derives Gen 2-3 Hidden Power type, power, and physical/special category correctly", () => {
    const snorlaxEm = { ...buildCalcStateFromPokemon(emeraldBundle, "snorlax", 50), ability: "immunity" };
    const alakazamEm = { ...buildCalcStateFromPokemon(emeraldBundle, "alakazam", 50), moves: ["hidden-power"], ivs: { ...MAX_IV_SPREAD } };
    const em = calculateMatchup(emeraldBundle, alakazamEm, snorlaxEm).playerMoves[0];
    // Dark is a special type in Gen 3: 155 SpA vs 115 SpD, 70 BP -> floor(floor(22*70*155/115)/50) + 2 = 43
    expect([em.moveType, em.category]).toEqual(["dark", "special"]);
    expect([em.minDamage, em.maxDamage]).toEqual([36, 43]);

    const snorlaxCr = buildCalcStateFromPokemon(crystalBundle, "snorlax", 50);
    const alakazamCr = { ...buildCalcStateFromPokemon(crystalBundle, "alakazam", 50), moves: ["hidden-power"], ivs: { ...MAX_IV_SPREAD } };
    const cr = calculateMatchup(crystalBundle, alakazamCr, snorlaxCr).playerMoves[0];
    // All DVs 15 -> Hidden Power Dark 70 (Gen 2 DV formula), special: 155 SpA vs 115 SpD -> max 43, min floor(43*217/255)
    expect([cr.moveType, cr.category]).toEqual(["dark", "special"]);
    expect([cr.minDamage, cr.maxDamage]).toEqual([36, 43]);

    // Atk DV 13 / Def DV 8 / Spe DV 12 / Spc DV 8 -> type 4*(13%4)+(8%4) = Rock, power floor((5*15+0)/2)+31 = 68, physical.
    const dvSpread = { hp: 16, attack: 26, defense: 16, sp_atk: 16, sp_def: 16, speed: 24 };
    const rock = calculateMatchup(crystalBundle, { ...alakazamCr, ivs: dvSpread }, snorlaxCr).playerMoves[0];
    expect([rock.moveType, rock.category]).toEqual(["rock", "physical"]);
    expect(rock.fullDesc).toContain("Hidden Power Rock");
  });

  it("uses the single Gen 1 Special stat for special defense", () => {
    const jolteon = { ...buildCalcStateFromPokemon(redBundle, "jolteon", 50), moves: ["thunderbolt"] };
    const snorlax = buildCalcStateFromPokemon(redBundle, "snorlax", 50);
    const res = calculateMatchup(redBundle, jolteon, snorlax).playerMoves[0];
    const spc = (slug: string) => stat50(redBundle.pokemon[slug].base_stats.sp_atk);
    // floor(floor(22*95*SpcA/SpcD)/50) + 2, STAB 1.5, then random 217-255/255.
    const max = Math.floor((Math.floor(Math.floor((22 * 95 * spc("jolteon")) / spc("snorlax")) / 50) + 2) * 1.5);
    expect(res.maxDamage).toBe(max);
    expect(res.minDamage).toBe(Math.floor((max * 217) / 255));
  });

  it("uses Gen 1-2 percentage stat-drop multipliers for Speed", () => {
    const jolteon = { ...buildCalcStateFromPokemon(redBundle, "jolteon", 50), ivs: { ...MAX_IV_SPREAD } };
    const snorlax = buildCalcStateFromPokemon(redBundle, "snorlax", 50);
    // DV 15 Jolteon: floor((130+15)*2*50/100) + 5 = 150; -1 = floor(150*66/100) = 99 (not floor(150*2/3) = 100)
    expect(calculateMatchup(redBundle, jolteon, snorlax).playerSpeed).toBe(150);
    expect(calculateMatchup(redBundle, { ...jolteon, boosts: ZERO_BOOSTS_SPEED(-1) }, snorlax).playerSpeed).toBe(99);
    expect(calculateMatchup(redBundle, { ...jolteon, boosts: ZERO_BOOSTS_SPEED(-5) }, snorlax).playerSpeed).toBe(42);
  });
});

describe("modifier stage accuracy (bughunt: Primal Armor, Frostbite, Gen 5+ speed, Gen 1-2 stats)", () => {
  const radRed = loadTestBundle("radical-red");
  const runAndBun = loadTestBundle("run-and-bun");
  const blackBundle = loadTestBundle("black");
  const redBundle = loadTestBundle("red");
  const goldBundle = loadTestBundle("gold");
  // @smogon/calc mechanics/util pokeRound: .5 rounds down.
  const pokeRound = (n: number) => (n % 1 > 0.5 ? Math.ceil(n) : Math.floor(n));

  it("chains Primal Armor as a 0.5x final modifier (2048/4096) with other final modifiers", () => {
    const mew: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "mew", 50), ability: "synchronize", moves: ["aura-sphere", "close-combat"],
    };
    const snorlax: CalcPokemonState = { ...buildCalcStateFromPokemon(radRed, "snorlax", 50), ability: "immunity" };
    const primal: CalcPokemonState = { ...snorlax, ability: "primal-armor" };
    const lifeOrbMew: CalcPokemonState = { ...mew, heldItem: "life-orb" };

    // Pre-final-modifier rolls (no final modifiers at all): T.
    const [auraT, ccT] = calculateMatchup(radRed, mew, snorlax).playerMoves;
    expect(auraT.rolls).toEqual([56, 58, 58, 58, 60, 60, 60, 62, 62, 62, 64, 64, 64, 66, 66, 68]);
    expect(ccT.rolls).toEqual([136, 138, 140, 142, 144, 144, 146, 148, 150, 152, 152, 154, 156, 158, 160, 162]);

    // Primal Armor + Life Orb: one chained final modifier ((2048 * 5324 + 2048) >> 12 = 2662), not
    // round(lifeOrbDamage * 0.5). Special hit (Ice Scales slot) and contact hit (Fluffy/Aura Guard slot).
    const [auraPA, ccPA] = calculateMatchup(radRed, lifeOrbMew, primal).playerMoves;
    expect(auraPA.rolls).toEqual(auraT.rolls.map((t) => pokeRound((t * 2662) / 4096)));
    expect(auraPA.rolls).toEqual([36, 38, 38, 38, 39, 39, 39, 40, 40, 40, 42, 42, 42, 43, 43, 44]);
    expect(ccPA.rolls).toEqual(ccT.rolls.map((t) => pokeRound((t * 2662) / 4096)));
    expect(ccPA.rolls).toEqual([88, 90, 91, 92, 94, 94, 95, 96, 97, 99, 99, 100, 101, 103, 104, 105]);
    expect(auraPA.fullDesc).toContain("Primal Armor Snorlax");

    // The old final-roll approach (round(Life Orb rolls * 0.5)) is off by one on these rolls.
    const auraLO = calculateMatchup(radRed, lifeOrbMew, snorlax).playerMoves[0];
    expect(auraLO.minDamage).toBe(73);
    expect(Math.round(auraLO.minDamage * 0.5)).toBe(37);
    expect(auraPA.minDamage).toBe(36);
  });

  it("chains Primal Armor for non-contact physical hits and keeps it unbreakable by Mold Breaker", () => {
    const excadrill: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "excadrill", 83), ability: "mold-breaker", heldItem: "life-orb", moves: ["earthquake"],
    };
    const noLifeOrb: CalcPokemonState = { ...excadrill, heldItem: null };
    const dialga: CalcPokemonState = { ...buildCalcStateFromPokemon(radRed, "dialga-primal", 83), ability: "primal-armor" };
    const pressure: CalcPokemonState = { ...dialga, ability: "pressure" };

    const t = calculateMatchup(radRed, noLifeOrb, pressure).playerMoves[0].rolls;
    const pa = calculateMatchup(radRed, excadrill, dialga).playerMoves[0];
    expect(pa.rolls).toEqual(t.map((x) => pokeRound((x * 2662) / 4096)));
    // round(Life Orb roll * 0.5) would give 111 / 115 / 119 for the 4th, 7th and 10th rolls.
    expect(pa.rolls).toEqual([107, 107, 109, 110, 110, 113, 114, 114, 117, 118, 118, 121, 122, 122, 125, 126]);
    expect(pa.fullDesc).toContain("Primal Armor Dialga");
  });

  it("applies Frostbite per hit at the Burn step (floor(x / 2) before final modifiers)", () => {
    const greninja: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBun, "greninja", 50), ability: "torrent", moves: ["water-shuriken", "surf"],
    };
    const snorlax: CalcPokemonState = { ...buildCalcStateFromPokemon(runAndBun, "snorlax", 50), ability: "immunity" };
    const [shurikenHealthy, surfHealthy] = calculateMatchup(runAndBun, greninja, snorlax).playerMoves;
    const [shuriken, surf] = calculateMatchup(runAndBun, { ...greninja, status: "fbt" }, snorlax).playerMoves;

    // Single hit, no final modifiers: identical to the Burn step, max(1, floor(x / 2)).
    expect(surfHealthy.rolls).toEqual([49, 49, 49, 51, 51, 52, 52, 52, 54, 54, 55, 55, 55, 57, 57, 58]);
    expect(surf.rolls).toEqual(surfHealthy.rolls.map((r) => Math.max(1, Math.floor(r / 2))));

    // Water Shuriken (3 hits of 9/10/12): each hit is halved, 3 * floor(9 / 2) = 12, not floor(27 / 2) = 13.
    expect(shurikenHealthy.hits).toBe(3);
    expect(shurikenHealthy.rolls).toEqual([27, 27, 27, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 36]);
    expect(shuriken.rolls).toEqual([12, 12, 12, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 18]);
    expect(shuriken.fullDesc).toContain("Frostbite");
  });

  it("chains Gen 5+ speed modifiers in 4096ths and rounds once", () => {
    const snorlax = { ...buildCalcStateFromPokemon(runAndBun, "snorlax", 50), ability: "immunity" };
    const ursaring: CalcPokemonState = { ...buildCalcStateFromPokemon(runAndBun, "ursaring", 44), ability: "quick-feet" };
    expect(calculateMatchup(runAndBun, ursaring, snorlax).playerSpeed).toBe(53);
    // Quick Feet (6144) + Iron Ball (2048): chain 3072 -> pokeRound(53 * 0.75) = 40 (floored stepwise it would be 39).
    expect(calculateMatchup(runAndBun, { ...ursaring, status: "psn", heldItem: "iron-ball" }, snorlax).playerSpeed).toBe(40);
    // Quick Feet + Choice Scarf: chain 9216 -> pokeRound(53 * 2.25) = 119 (stepwise: floor(79 * 1.5) = 118).
    expect(calculateMatchup(runAndBun, { ...ursaring, status: "psn", heldItem: "choice-scarf" }, snorlax).playerSpeed).toBe(119);

    // Gen 5 engine (Black) uses the same chaining.
    const bwSnorlax = { ...buildCalcStateFromPokemon(blackBundle, "snorlax", 50), ability: "immunity" };
    const bwUrsaring: CalcPokemonState = { ...buildCalcStateFromPokemon(blackBundle, "ursaring", 44), ability: "quick-feet" };
    expect(calculateMatchup(blackBundle, bwUrsaring, bwSnorlax).playerSpeed).toBe(53);
    expect(calculateMatchup(blackBundle, { ...bwUrsaring, status: "psn", heldItem: "iron-ball" }, bwSnorlax).playerSpeed).toBe(40);

    // Active Unburden means the item is gone: 2x only, Choice Scarf no longer applies.
    const sceptile: CalcPokemonState = {
      ...buildCalcStateFromPokemon(runAndBun, "sceptile", 50), ability: "unburden", heldItem: "choice-scarf",
    };
    expect(calculateMatchup(runAndBun, { ...sceptile, abilityOn: false }, snorlax).playerSpeed).toBe(187);
    expect(calculateMatchup(runAndBun, { ...sceptile, abilityOn: true }, snorlax).playerSpeed).toBe(250);
  });

  it("computes Gen 1-2 calc stat readouts from DVs and stat experience, matching the damage engine", () => {
    const ivs = { hp: 31, attack: 20, defense: 9, sp_atk: 31, sp_def: 31, speed: 31 };
    // DVs: Atk 10, Def 4, Spe 15, Spc 15 -> HP DV = 8*(10%2) + 4*(4%2) + 2*(15%2) + (15%2) = 3.
    const jolteon: CalcPokemonState = {
      ...buildCalcStateFromPokemon(redBundle, "jolteon", 50), ivs, evs: { ...ZERO_SPREAD, speed: 252 },
    };
    // HP floor((65+3)*2*50/100)+60 = 128; Atk (65+10)+5 = 80; Def (60+4)+5 = 69; Special (110+15)+5 = 130;
    // Spe floor(((130+15)*2 + 63)*50/100)+5 = 181. (Modern formula would give HP 140.)
    expect(computeCalcStats(redBundle, jolteon)).toEqual({ hp: 128, attack: 80, defense: 69, sp_atk: 130, sp_def: 130, speed: 181 });
    expect(calculateMatchup(redBundle, jolteon, jolteon).playerMaxHp).toBe(128);

    // Gen 2: separate Sp. Atk / Sp. Def, natures ignored.
    const espeon: CalcPokemonState = { ...buildCalcStateFromPokemon(goldBundle, "espeon", 50), ivs, nature: "modest" };
    expect(computeCalcStats(goldBundle, espeon)).toEqual({ hp: 128, attack: 80, defense: 69, sp_atk: 150, sp_def: 115, speed: 130 });
    expect(calculateMatchup(goldBundle, espeon, espeon).playerMaxHp).toBe(128);
    expect(computeCalcStats(goldBundle, { ...espeon, pokemonSlug: "not-a-pokemon" })).toBeNull();
  });

  it("handles extreme weathers (Harsh Sunshine, Heavy Rain, Strong Winds) accurately", () => {
    const radRed = loadTestBundle("radical-red");
    const groudon: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "groudon-primal", 50),
      ability: "desolate-land",
      moves: ["flamethrower"],
    };
    const kyogre: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "kyogre-primal", 50),
      ability: "primordial-sea",
      moves: ["surf", "ice-beam"],
    };
    const rayquaza: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "rayquaza-mega", 50),
      ability: "delta-stream",
    };
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "snorlax", 50),
      ability: "immunity",
    };

    // Heavy Rain: evaporates Fire moves to 0 and boosts Water moves by 1.5x
    const heavyRain: CalcFieldState = { ...DEFAULT_FIELD_STATE, weather: "Heavy Rain" };
    expect(calculateMatchup(radRed, groudon, snorlax, heavyRain).playerMoves[0].maxDamage).toBe(0);
    const clearSurf = calculateMatchup(radRed, kyogre, snorlax, DEFAULT_FIELD_STATE).playerMoves[0];
    const heavyRainSurf = calculateMatchup(radRed, kyogre, snorlax, heavyRain).playerMoves[0];
    expect(heavyRainSurf.maxDamage / clearSurf.maxDamage).toBeGreaterThan(1.48);
    expect(heavyRainSurf.maxDamage / clearSurf.maxDamage).toBeLessThan(1.52);

    // Harsh Sunshine: evaporates Water moves to 0 and boosts Fire moves by 1.5x
    const harshSun: CalcFieldState = { ...DEFAULT_FIELD_STATE, weather: "Harsh Sunshine" };
    expect(calculateMatchup(radRed, kyogre, snorlax, harshSun).playerMoves[0].maxDamage).toBe(0);
    const clearFlame = calculateMatchup(radRed, groudon, snorlax, DEFAULT_FIELD_STATE).playerMoves[0];
    const harshSunFlame = calculateMatchup(radRed, groudon, snorlax, harshSun).playerMoves[0];
    expect(harshSunFlame.maxDamage / clearFlame.maxDamage).toBeGreaterThan(1.48);
    expect(harshSunFlame.maxDamage / clearFlame.maxDamage).toBeLessThan(1.52);

    // Protosynthesis activates under Harsh Sunshine (same as Sun)
    const greatTusk: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "great-tusk", 50),
      ability: "protosynthesis",
      moves: ["headlong-rush"],
    };
    const tuskSun = calculateMatchup(radRed, greatTusk, snorlax, { ...DEFAULT_FIELD_STATE, weather: "Sun" }).playerMoves[0];
    const tuskHarshSun = calculateMatchup(radRed, greatTusk, snorlax, harshSun).playerMoves[0];
    expect(tuskHarshSun.rolls).toEqual(tuskSun.rolls);

    // Weather speed abilities activate under corresponding extreme weathers
    const venusaur: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "venusaur", 50),
      ability: "chlorophyll",
    };
    const swampertMega: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "swampert-mega", 50),
      ability: "swift-swim",
    };
    expect(calculateMatchup(radRed, venusaur, snorlax, harshSun).playerSpeed).toBe(
      calculateMatchup(radRed, venusaur, snorlax, DEFAULT_FIELD_STATE).playerSpeed * 2,
    );
    expect(calculateMatchup(radRed, swampertMega, snorlax, heavyRain).playerSpeed).toBe(
      calculateMatchup(radRed, swampertMega, snorlax, DEFAULT_FIELD_STATE).playerSpeed * 2,
    );

    // Strong Winds: suppresses Rock/Electric/Ice weaknesses against Flying types
    const strongWinds: CalcFieldState = { ...DEFAULT_FIELD_STATE, weather: "Strong Winds" };
    const attacker: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "snorlax", 50),
      ability: "immunity",
      moves: ["rock-slide", "thunderbolt", "ice-beam"],
    };
    const clearVsRay = calculateMatchup(radRed, attacker, rayquaza, DEFAULT_FIELD_STATE).playerMoves;
    const windVsRay = calculateMatchup(radRed, attacker, rayquaza, strongWinds).playerMoves;
    for (let i = 0; i < 3; i += 1) {
      expect(windVsRay[i].maxDamage / clearVsRay[i].maxDamage).toBeGreaterThan(0.47);
      expect(windVsRay[i].maxDamage / clearVsRay[i].maxDamage).toBeLessThan(0.53);
    }
  });

  it("never scales fixed-damage moves under Frostbite, Bull Rush, Fatal Precision, or Primal Armor", () => {
    const radRed = loadTestBundle("radical-red");
    const snorlax: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "snorlax", 50),
      ability: "immunity",
      moves: ["dragon-rage", "seismic-toss", "natures-madness", "final-gambit"],
    };
    const defender: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "snorlax", 50),
      ability: "primal-armor",
    };

    const baseline = calculateMatchup(radRed, snorlax, defender);
    const expectedHp = baseline.playerMaxHp;
    const expectedNaturesMadness = Math.floor(baseline.opponentMaxHp / 2);
    expect(baseline.playerMoves.map((m) => m.maxDamage)).toEqual([40, 50, expectedNaturesMadness, expectedHp]);

    // Frostbite + Bull Rush + Fatal Precision + Primal Armor must leave all four exact
    const modified = calculateMatchup(
      radRed,
      { ...snorlax, status: "fbt", ability: "bull-rush" },
      defender,
    );
    expect(modified.playerMoves.map((m) => m.minDamage)).toEqual([40, 50, expectedNaturesMadness, expectedHp]);
    expect(modified.playerMoves.map((m) => m.maxDamage)).toEqual([40, 50, expectedNaturesMadness, expectedHp]);

    // Also verify Fatal Precision on super-effective fixed-damage Seismic Toss vs Normal defender
    const fatalRes = calculateMatchup(
      radRed,
      { ...snorlax, ability: "fatal-precision" },
      defender,
    );
    expect(fatalRes.playerMoves[1].minDamage).toBe(50);
    expect(fatalRes.playerMoves[1].maxDamage).toBe(50);
    // And verify Dragon Rage vs Primal Armor Dragon-weak target stays 40
    const garchomp: CalcPokemonState = {
      ...buildCalcStateFromPokemon(radRed, "garchomp", 50),
      ability: "primal-armor",
    };
    const drVsGarchomp = calculateMatchup(
      radRed,
      { ...snorlax, status: "fbt", ability: "fatal-precision" },
      garchomp,
    ).playerMoves[0];
    expect(drVsGarchomp.minDamage).toBe(40);
    expect(drVsGarchomp.maxDamage).toBe(40);
  });

  it("supports selecting hit counts for variable multi-hit moves and respects Skill Link / Loaded Dice / fixed moves", () => {
    const radRed = loadTestBundle("radical-red");
    const grotle: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renegadeDemoBundle, "grotle", 19),
      ability: "overgrow",
      nature: "hardy",
      heldItem: "miracle-seed",
      moves: ["bullet-seed", "double-kick"],
    };
    const bellossom: CalcPokemonState = {
      ...buildCalcStateFromPokemon(renegadeDemoBundle, "bellossom", 25),
      nature: "relaxed",
    };

    const base = calculateMatchup(renegadeDemoBundle, grotle, bellossom);
    const bulletDefault = base.playerMoves[0];
    expect(bulletDefault.hits).toBe(3);
    expect(bulletDefault.minHits).toBe(2);
    expect(bulletDefault.maxHits).toBe(5);
    // Fixed 2-hit move has no selectable hit range
    const doubleKick = base.playerMoves[1];
    expect(doubleKick.hits).toBe(2);
    expect(doubleKick.minHits).toBeUndefined();
    expect(doubleKick.maxHits).toBeUndefined();

    // Exact 2-hit vs 5-hit scaling for Bullet Seed
    const hit2 = calculateMatchup(renegadeDemoBundle, grotle, bellossom, {
      ...DEFAULT_FIELD_STATE,
      playerHits: [2, null, null, null],
    }).playerMoves[0];
    const hit5 = calculateMatchup(renegadeDemoBundle, grotle, bellossom, {
      ...DEFAULT_FIELD_STATE,
      playerHits: [5, null, null, null],
    }).playerMoves[0];
    expect(hit2.hits).toBe(2);
    expect(hit5.hits).toBe(5);
    expect(hit5.maxDamage).toBeGreaterThan(bulletDefault.maxDamage);
    expect(hit2.maxDamage).toBeLessThan(bulletDefault.maxDamage);

    // Skill Link locks [2, 5] moves to 5 hits and omits minHits/maxHits
    const skillLink = calculateMatchup(
      renegadeDemoBundle,
      { ...grotle, ability: "skill-link" },
      bellossom,
      { ...DEFAULT_FIELD_STATE, playerHits: [2, null, null, null] },
    ).playerMoves[0];
    expect(skillLink.hits).toBe(5);
    expect(skillLink.minHits).toBeUndefined();
    expect(skillLink.maxHits).toBeUndefined();

    // Loaded Dice narrows [2, 5] moves to 4–5 hits and defaults to 4
    const loadedDice = calculateMatchup(
      radRed,
      { ...grotle, heldItem: "loaded-dice", moves: ["bullet-seed", "population-bomb", "triple-axel"] },
      bellossom,
    );
    expect(loadedDice.playerMoves[0].minHits).toBe(4);
    expect(loadedDice.playerMoves[0].maxHits).toBe(5);
    expect(loadedDice.playerMoves[0].hits).toBe(4);

    // Population Bomb (1–10) and Triple Axel (1–3) expose variable hit ranges
    expect(loadedDice.playerMoves[1].minHits).toBe(1);
    expect(loadedDice.playerMoves[1].maxHits).toBe(10);
    expect(loadedDice.playerMoves[2].minHits).toBe(1);
    expect(loadedDice.playerMoves[2].maxHits).toBe(3);

    const pop1 = calculateMatchup(
      radRed,
      { ...grotle, heldItem: null, moves: ["population-bomb"] },
      bellossom,
      { ...DEFAULT_FIELD_STATE, playerHits: [1, null, null, null] },
    ).playerMoves[0];
    expect(pop1.hits).toBe(1);
    expect(pop1.minHits).toBe(1);
    expect(pop1.maxHits).toBe(10);
  });
});
