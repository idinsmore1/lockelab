import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { GameCatalog, GameCatalogEntry } from "../types/bundle";
import { createNewRun, exportRunToJson, parseImportedRunJson } from "../state/runStore";
import {
  MAX_SYNC_ELIGIBLE_GENERATION,
  filterSyncEligibleCatalog,
  formatGameDisplayName,
  formatGenerationTabLabel,
  getMechanicsGeneration,
  groupCatalogByGeneration,
  isCatalogEntrySyncEligible,
  isSyncEligible,
} from "./catalog";
import { loadTestBundle } from "./testBundle";

function makeEntry(
  id: string,
  name: string,
  generation: number,
  region: string,
  extendsGame: string | null = null,
): GameCatalogEntry {
  return {
    id,
    name,
    extends: extendsGame,
    generation,
    region,
    bundle_file: `${id}.json`,
  };
}

describe("catalog generation grouping", () => {
  it("formats generation tab labels with Roman numerals", () => {
    expect(formatGenerationTabLabel(1)).toBe("Gen I");
    expect(formatGenerationTabLabel(4)).toBe("Gen IV");
    expect(formatGenerationTabLabel(9)).toBe("Gen IX");
  });

  it("groups games by ascending generation and canonical release order", () => {
    const catalog: GameCatalogEntry[] = [
      makeEntry("soulsilver", "Pokémon SoulSilver", 4, "johto"),
      makeEntry("platinum", "Pokémon Platinum", 4, "sinnoh"),
      makeEntry("renegade-platinum-demo", "Renegade Platinum (Demo)", 4, "sinnoh", "platinum"),
      makeEntry("diamond", "Pokémon Diamond", 4, "sinnoh"),
      makeEntry("yellow", "Pokémon Yellow", 1, "kanto"),
      makeEntry("red", "Pokémon Red", 1, "kanto"),
      makeEntry("blue", "Pokémon Blue", 1, "kanto"),
      makeEntry("violet", "Pokémon Violet", 9, "paldea"),
      makeEntry("scarlet", "Pokémon Scarlet", 9, "paldea"),
    ];

    const groups = groupCatalogByGeneration(catalog);
    expect(groups.map((g) => g.generation)).toEqual([1, 4, 9]);
    expect(groups[0].games.map((g) => g.id)).toEqual(["red", "blue", "yellow"]);
    expect(groups[1].games.map((g) => g.id)).toEqual([
      "diamond",
      "platinum",
      "soulsilver",
      "renegade-platinum-demo",
    ]);
    expect(groups[2].games.map((g) => g.id)).toEqual(["scarlet", "violet"]);
  });

  it("returns an empty array for an empty catalog", () => {
    expect(groupCatalogByGeneration([])).toEqual([]);
  });

  it("strips the leading Pokémon prefix from game display names", () => {
    expect(formatGameDisplayName("Pokémon Gold")).toBe("Gold");
    expect(formatGameDisplayName("Pokemon Emerald")).toBe("Emerald");
    expect(formatGameDisplayName("Pokémon Radical Red (v4.1)")).toBe("Radical Red (v4.1)");
    expect(formatGameDisplayName("Run & Bun")).toBe("Run & Bun");
  });

  it("groups ROM hacks under their base generation while preserving mechanics_generation", () => {
    const emerald = makeEntry("emerald", "Pokémon Emerald", 3, "hoenn");
    const runAndBun: GameCatalogEntry = {
      ...makeEntry("run-and-bun", "Pokémon Run & Bun", 3, "hoenn", "emerald"),
      mechanics_generation: 8,
    };
    const groups = groupCatalogByGeneration([runAndBun, emerald]);
    expect(groups).toHaveLength(1);
    expect(groups[0].generation).toBe(3);
    expect(groups[0].games.map((g) => g.id)).toEqual(["emerald", "run-and-bun"]);
    expect(getMechanicsGeneration(emerald)).toBe(3);
    expect(getMechanicsGeneration(runAndBun)).toBe(8);
  });
});

describe("Gen 1-7 eligibility (Phase 4)", () => {
  it("allows Gen 1-7 mainline games and supported ROM hacks, and excludes Gen 8-9", () => {
    expect(MAX_SYNC_ELIGIBLE_GENERATION).toBe(7);

    const eligibleIds = [
      "red", "blue", "yellow",
      "gold", "silver", "crystal",
      "ruby", "sapphire", "emerald", "firered", "leafgreen",
      "diamond", "pearl", "platinum", "heartgold", "soulsilver",
      "black", "white", "black-2", "white-2",
      "x", "y", "omega-ruby", "alpha-sapphire",
      "sun", "moon", "ultra-sun", "ultra-moon",
      "radical-red", "radical-red-hardcore", "run-and-bun",
      "renegade-platinum", "renegade-platinum-demo",
    ];
    for (const id of eligibleIds) {
      expect(isSyncEligible(id), `expected ${id} to be eligible`).toBe(true);
    }

    const ineligibleIds = [
      "sword", "shield", "brilliant-diamond", "shining-pearl",
      "scarlet", "violet",
      "", "unknown-game",
    ];
    for (const id of ineligibleIds) {
      expect(isSyncEligible(id), `expected ${id || "<empty>"} to be ineligible`).toBe(false);
    }
  });

  it("evaluates ROM hacks by their base generation rather than mechanics_generation", () => {
    const firered = makeEntry("firered", "Pokémon FireRed", 3, "kanto");
    const radicalRed: GameCatalogEntry = {
      ...makeEntry("radical-red", "Pokémon Radical Red (v4.1)", 3, "kanto", "firered"),
      mechanics_generation: 9,
    };
    const radicalRedHardcore: GameCatalogEntry = {
      ...makeEntry("radical-red-hardcore", "Pokémon Radical Red (v4.1 Hardcore)", 3, "kanto", "radical-red"),
      mechanics_generation: 9,
    };
    const emerald = makeEntry("emerald", "Pokémon Emerald", 3, "hoenn");
    const runAndBun: GameCatalogEntry = {
      ...makeEntry("run-and-bun", "Pokémon Run & Bun", 3, "hoenn", "emerald"),
      mechanics_generation: 8,
    };
    const sword = makeEntry("sword", "Pokémon Sword", 8, "galar");
    const gen8Hack: GameCatalogEntry = {
      ...makeEntry("sword-kaizo", "Pokémon Sword Kaizo", 8, "galar", "sword"),
      mechanics_generation: 8,
    };
    const cyclicHack: GameCatalogEntry = {
      ...makeEntry("cyclic-hack", "Cyclic Hack", 4, "sinnoh", "cyclic-hack"),
    };

    const catalog = [firered, radicalRed, radicalRedHardcore, emerald, runAndBun, sword, gen8Hack, cyclicHack];

    expect(isSyncEligible("radical-red", catalog)).toBe(true);
    expect(isSyncEligible("radical-red-hardcore", catalog)).toBe(true);
    expect(isSyncEligible("run-and-bun", catalog)).toBe(true);
    expect(isSyncEligible("sword", catalog)).toBe(false);
    expect(isSyncEligible("sword-kaizo", catalog)).toBe(false);
    expect(isCatalogEntrySyncEligible(cyclicHack, catalog)).toBe(true);

    const filtered = filterSyncEligibleCatalog(catalog);
    expect(filtered.map((g) => g.id)).toEqual([
      "firered",
      "radical-red",
      "radical-red-hardcore",
      "emerald",
      "run-and-bun",
      "cyclic-hack",
    ]);
  });

  it("matches the compiled game catalog and hides only Gen 8-9 from eligible selection", () => {
    const indexPath = path.resolve(__dirname, "../../../dist/games/index.json");
    const catalog = JSON.parse(readFileSync(indexPath, "utf8")) as GameCatalog;

    for (const entry of catalog.games) {
      expect(isSyncEligible(entry.id)).toBe(isSyncEligible(entry.id, catalog.games));
      expect(isSyncEligible(entry.id)).toBe(entry.generation <= 7);
    }

    const eligible = filterSyncEligibleCatalog(catalog.games);
    const groups = groupCatalogByGeneration(eligible);
    expect(groups.map((g) => g.generation)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(eligible.some((g) => g.id === "radical-red")).toBe(true);
    expect(eligible.some((g) => g.id === "run-and-bun")).toBe(true);
    expect(eligible.some((g) => g.id === "renegade-platinum")).toBe(true);
    expect(eligible.some((g) => g.id === "sword" || g.id === "scarlet")).toBe(false);
  });

  it("retains local access and JSON export/import for existing Gen 8 and Gen 9 runs", () => {
    for (const [gameId, name] of [["sword", "Existing Sword Run"], ["scarlet", "Existing Scarlet Run"]] as const) {
      const bundle = loadTestBundle(gameId);
      expect(bundle.meta.id).toBe(gameId);

      const existingRun = createNewRun(gameId, name, ["first-encounter"]);
      const exported = exportRunToJson(existingRun);
      const reimported = parseImportedRunJson(exported);
      expect(reimported.ok).toBe(true);
      if (reimported.ok) {
        expect(reimported.run.gameId).toBe(gameId);
        expect(reimported.run.name).toBe(name);
      }
    }
  });
});
