import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { GameBundle } from "../types/bundle.ts";
import {
  calculateActualStats,
  getNatureMultiplier,
  getTotalEvs,
  MAX_IV_SPREAD,
  normalizeNatureStatKey,
  parseShowdownSet,
  solveIvRangeForStat,
  solveIvRangesFromStats,
  ZERO_SPREAD,
} from "./stats.ts";

const platinumBundle = JSON.parse(
  readFileSync(
    path.resolve(__dirname, "../../../dist/games/platinum.json"),
    "utf8",
  ),
) as GameBundle;

describe("normalizeNatureStatKey & getNatureMultiplier", () => {
  it("normalizes PokeAPI, bundle, and Showdown stat keys", () => {
    expect(normalizeNatureStatKey("hp")).toBe("hp");
    expect(normalizeNatureStatKey("attack")).toBe("attack");
    expect(normalizeNatureStatKey("defense")).toBe("defense");
    expect(normalizeNatureStatKey("special-attack")).toBe("sp_atk");
    expect(normalizeNatureStatKey("sp_atk")).toBe("sp_atk");
    expect(normalizeNatureStatKey("special-defense")).toBe("sp_def");
    expect(normalizeNatureStatKey("sp_def")).toBe("sp_def");
    expect(normalizeNatureStatKey("speed")).toBe("speed");
    expect(normalizeNatureStatKey(null)).toBeNull();
    expect(normalizeNatureStatKey(undefined)).toBeNull();
    expect(normalizeNatureStatKey("evasion")).toBeNull();
  });

  it("computes nature multipliers accurately", () => {
    const jolly = platinumBundle.natures["jolly"];
    const hardy = platinumBundle.natures["hardy"];

    expect(getNatureMultiplier(jolly, "hp")).toBe(1);
    expect(getNatureMultiplier(jolly, "speed")).toBe(1.1);
    expect(getNatureMultiplier(jolly, "sp_atk")).toBe(0.9);
    expect(getNatureMultiplier(jolly, "attack")).toBe(1);

    expect(getNatureMultiplier(hardy, "attack")).toBe(1);
    expect(getNatureMultiplier(undefined, "speed")).toBe(1);
  });
});

describe("calculateActualStats (Gen 4 formula)", () => {
  it("calculates Lv. 50 Jolly Garchomp with 31 IVs and 252 Atk / 4 Def / 252 Spe EVs", () => {
    const garchomp = platinumBundle.pokemon["garchomp"];
    const jolly = platinumBundle.natures["jolly"];

    const stats = calculateActualStats(
      garchomp.base_stats,
      50,
      jolly,
      MAX_IV_SPREAD,
      {
        hp: 0,
        attack: 252,
        defense: 4,
        sp_atk: 0,
        sp_def: 0,
        speed: 252,
      },
    );

    expect(stats).toEqual({
      hp: 183,
      attack: 182,
      defense: 116,
      sp_atk: 90,
      sp_def: 105,
      speed: 169,
    });
  });

  it("calculates Lv. 100 neutral Starly with 0 IVs and 0 EVs", () => {
    const starly = platinumBundle.pokemon["starly"];
    const hardy = platinumBundle.natures["hardy"];

    const stats = calculateActualStats(
      starly.base_stats,
      100,
      hardy,
      ZERO_SPREAD,
      ZERO_SPREAD,
    );

    expect(stats).toEqual({
      hp: 190,
      attack: 115,
      defense: 65,
      sp_atk: 65,
      sp_def: 65,
      speed: 125,
    });
  });

  it("always keeps Shedinja HP at 1 regardless of level, IVs, or EVs", () => {
    const shedinja = platinumBundle.pokemon["shedinja"];
    const adamant = platinumBundle.natures["adamant"];

    expect(shedinja.base_stats.hp).toBe(1);

    const lv1 = calculateActualStats(shedinja.base_stats, 1, adamant, ZERO_SPREAD, ZERO_SPREAD);
    const lv50 = calculateActualStats(shedinja.base_stats, 50, adamant, MAX_IV_SPREAD, {
      ...ZERO_SPREAD,
      hp: 252,
    });
    const lv100 = calculateActualStats(shedinja.base_stats, 100, adamant, MAX_IV_SPREAD, {
      ...ZERO_SPREAD,
      hp: 252,
    });

    expect(lv1.hp).toBe(1);
    expect(lv50.hp).toBe(1);
    expect(lv100.hp).toBe(1);
  });

  it("clamps out-of-range level, IVs, and EVs and sums EVs via getTotalEvs", () => {
    const starly = platinumBundle.pokemon["starly"];
    const clamped = calculateActualStats(
      starly.base_stats,
      150,
      undefined,
      { hp: 50, attack: -5, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 },
      { hp: 300, attack: -10, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
    );
    const expected = calculateActualStats(
      starly.base_stats,
      100,
      undefined,
      { hp: 31, attack: 0, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 },
      { hp: 252, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
    );

    expect(clamped).toEqual(expected);
    expect(getTotalEvs(undefined)).toBe(0);
    expect(
      getTotalEvs({ hp: 4, attack: 252, defense: 0, sp_atk: 0, sp_def: 0, speed: 252 }),
    ).toBe(508);
  });
});

describe("parseShowdownSet", () => {
  it("parses a full PKHeX/Showdown paste against the Platinum bundle", () => {
    const paste = `
      Chompy (Garchomp) (M) @ Choice Scarf
      Ability: Sand Veil
      Level: 50
      EVs: 252 Atk / 4 Def / 252 Spe
      Jolly Nature
      IVs: 24 HP / 30 SpA / 0 Spe
      - Earthquake
      - Dragon Claw
      - Stone Edge
      - U-turn
    `;

    const parsed = parseShowdownSet(paste, platinumBundle);

    expect(parsed).toEqual({
      nickname: "Chompy",
      heldItem: "choice-scarf",
      ability: "sand-veil",
      level: 50,
      nature: "jolly",
      evs: {
        hp: 0,
        attack: 252,
        defense: 4,
        sp_atk: 0,
        sp_def: 0,
        speed: 252,
      },
      ivs: {
        hp: 24,
        attack: 31,
        defense: 31,
        sp_atk: 30,
        sp_def: 31,
        speed: 0,
      },
      moves: ["earthquake", "dragon-claw", "stone-edge", "u-turn"],
    });
  });

  it("handles pastes without nickname, curly/straight apostrophes in items, and Hidden Power", () => {
    const paste = `
      Togekiss (F) @ King's Rock
      Ability: Serene Grace
      Timid Nature
      - Air Slash
      - Aura Sphere
      - Roost
      - Hidden Power [Ice]
    `;

    const parsed = parseShowdownSet(paste, platinumBundle);

    expect(parsed.nickname).toBeUndefined();
    expect(parsed.heldItem).toBe("kings-rock");
    expect(parsed.ability).toBe("serene-grace");
    expect(parsed.nature).toBe("timid");
    expect(parsed.moves).toEqual([
      "air-slash",
      "aura-sphere",
      "roost",
      "hidden-power",
    ]);
  });

  it("returns an empty object for blank input", () => {
    expect(parseShowdownSet("   \n  ", platinumBundle)).toEqual({});
  });
});

describe("solveIvRangeForStat & solveIvRangesFromStats", () => {
  it("solves exact IVs for a Lv. 50 Jolly Garchomp with 0 EVs", () => {
    const garchomp = platinumBundle.pokemon["garchomp"];
    const jolly = platinumBundle.natures["jolly"];
    const expected = calculateActualStats(garchomp.base_stats, 50, jolly, MAX_IV_SPREAD, ZERO_SPREAD);

    const solved = solveIvRangesFromStats(garchomp.base_stats, 50, expected, jolly, ZERO_SPREAD);
    expect(solved.hp).toEqual({ min: 30, max: 31, mid: 30 });
    expect(solved.speed).toEqual({ min: 30, max: 31, mid: 30 });
  });

  it("solves accurate IV ranges for a freshly caught Lv. 5 Starly with 0 EVs and rejects impossible stats", () => {
    const starly = platinumBundle.pokemon["starly"];
    const adamant = platinumBundle.natures["adamant"];
    // Starly Lv. 5 Adamant, 0 EVs, Attack IV = 24 -> Attack = floor((floor((2*55+24)*5/100)+5)*1.1) = floor((6+5)*1.1) = 12
    const range = solveIvRangeForStat(starly.base_stats.attack, 5, 12, "attack", adamant, 0);
    expect(range).not.toBeNull();
    for (let iv = 0; iv <= 31; iv += 1) {
      const actual = calculateActualStats(
        starly.base_stats,
        5,
        adamant,
        { ...ZERO_SPREAD, attack: iv },
        ZERO_SPREAD,
      ).attack;
      if (iv >= range!.min && iv <= range!.max) {
        expect(actual).toBe(12);
      } else {
        expect(actual).not.toBe(12);
      }
    }

    // Impossible Attack stat at Lv. 5
    expect(solveIvRangeForStat(starly.base_stats.attack, 5, 99, "attack", adamant, 0)).toBeNull();
  });
});
