import { describe, expect, it } from "vitest";
import { loadTestBundle } from "./testBundle";

/**
 * PokeAPI only ships current base stats. Each pre-Gen 9 base game patches the species whose stats
 * changed in later generations (data/games/<game>/pokemon.toml); damage numbers depend on these.
 */
describe("generation-accurate base stats", () => {
  const stats = (game: string, slug: string) => loadTestBundle(game).pokemon[slug].base_stats;

  it("Gen 1 uses the single Special stat for both special fields", () => {
    expect(stats("red", "chansey")).toMatchObject({ sp_atk: 105, sp_def: 105 });
    expect(stats("yellow", "snorlax")).toMatchObject({ sp_atk: 65, sp_def: 65 });
    expect(stats("blue", "golem")).toMatchObject({ attack: 110, sp_atk: 55, sp_def: 55 });
  });

  it("Gen 2-5 games do not carry the Gen 6 stat buffs", () => {
    for (const game of ["crystal", "emerald", "firered", "platinum", "heartgold", "black", "white-2"]) {
      expect(stats(game, "golem").attack).toBe(110);
      expect(stats(game, "pikachu")).toMatchObject({ defense: 30, sp_def: 40 });
      expect(stats(game, "alakazam").sp_def).toBe(85);
    }
  });

  it("Gen 3-6 games do not carry the Gen 7 stat buffs", () => {
    for (const game of ["emerald", "platinum", "black", "x", "omega-ruby"]) {
      expect(stats(game, "dugtrio").attack).toBe(80);
      expect(stats(game, "farfetchd").attack).toBe(65);
    }
    expect(stats("x", "golem").attack).toBe(120);
  });

  it("Gen 6-8 games keep stats that were later nerfed", () => {
    expect(stats("x", "aegislash-shield")).toMatchObject({ defense: 150, sp_def: 150 });
    expect(stats("sun", "aegislash-blade")).toMatchObject({ attack: 150, sp_atk: 150 });
    expect(stats("sword", "zacian").attack).toBe(130);
    expect(stats("sword", "cresselia")).toMatchObject({ defense: 120, sp_def: 130 });
    expect(stats("scarlet", "cresselia")).toMatchObject({ defense: 110, sp_def: 120 });
  });

  it("modern-baseline ROM hacks keep modern stats despite extending a Gen 3 game", () => {
    for (const game of ["radical-red", "radical-red-hardcore", "run-and-bun"]) {
      expect(stats(game, "golem").attack).toBe(120);
      expect(stats(game, "dugtrio").attack).toBe(100);
      expect(stats(game, "pikachu")).toMatchObject({ defense: 40, sp_def: 50 });
    }
  });
});
