import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { GameBundle } from "../types/bundle.ts";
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

const platinumBundle = JSON.parse(
  readFileSync(
    path.resolve(__dirname, "../../../dist/games/platinum.json"),
    "utf8",
  ),
) as GameBundle;

const renegadeDemoBundle = JSON.parse(
  readFileSync(
    path.resolve(__dirname, "../../../dist/games/renegade-platinum-demo.json"),
    "utf8",
  ),
) as GameBundle;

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
