import { describe, expect, it } from "vitest";
import type { GameCatalogEntry } from "../types/bundle";
import {
  formatGenerationTabLabel,
  groupCatalogByGeneration,
} from "./catalog";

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
});
