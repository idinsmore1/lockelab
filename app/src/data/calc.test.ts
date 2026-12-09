import { describe, expect, it } from "vitest";
import type { EncounterRecord } from "../types/run.ts";
import {
  buildCalcStateFromEncounter,
  buildCalcStateFromPokemon,
  buildCalcStateFromTrainerPokemon,
  calculateMatchup,
  DEFAULT_FIELD_STATE,
  DEFAULT_SIDE_FIELD,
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

    expect(felinePsychic).toBe(basePsychic * 2);
    expect(sagePsychic).toBe(Math.round(basePsychic * 1.5));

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
    expect(kickStriker).toBe(Math.round(kickNormal * 1.3));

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
