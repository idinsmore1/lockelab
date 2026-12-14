import { describe, expect, it } from "vitest";
import {
  getBossVsSpriteUrls,
  getGameLogoUrl,
  getPokemonBoxIconUrls,
  getTrainerSpriteUrls,
} from "./sprites";

describe("multi-generation trainer sprite resolution", () => {
  it("resolves generation-suffixed Showdown boss sprites for Hoenn and Kanto", () => {
    expect(
      getTrainerSpriteUrls(
        { generation: 3 },
        { name: "Tate & Liza", trainer_class: "Leader", is_boss: true, badge_number: 7 },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/tateandliza-gen3.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 6 },
        { name: "Tate & Liza", trainer_class: "Leaders", is_boss: true, badge_number: 7 },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/tateandliza-gen6.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 3 },
        { name: "Phoebe", trainer_class: "Elite Four", is_boss: true, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/phoebe-gen3.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 3 },
        { name: "Drake", trainer_class: "Elite Four", is_boss: true, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/drake-gen3.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 1 },
        { name: "Agatha", trainer_class: "Elite Four", is_boss: true, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/agatha-gen1.png");
  });

  it("resolves evil team leaders, admins, and rivals by character name", () => {
    expect(
      getBossVsSpriteUrls(
        { generation: 3 },
        {
          name: "Maxie",
          trainer_class: "Magma Leader",
          is_boss: false,
          badge_number: null,
          boss_category: "evil_team",
        },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/maxie-gen3.png");

    expect(
      getBossVsSpriteUrls(
        { generation: 3 },
        {
          name: "Archie",
          trainer_class: "Aqua Leader",
          is_boss: false,
          badge_number: null,
          boss_category: "evil_team",
        },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/archie-gen3.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 4 },
        { name: "Silver", trainer_class: "Rival", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/silver.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 4, region: "sinnoh", id: "platinum" },
        { name: "Rival 2 (Chimchar, R203)", trainer_class: "Rival", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/barry.png");

    // Johto Gen 4 (HGSS) Rivals must resolve to Silver, never Barry
    expect(
      getTrainerSpriteUrls(
        { generation: 4, region: "johto", id: "heartgold" },
        { name: "Rival 1 (Totodile)", trainer_class: "Rival", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/silver.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 4, region: "johto", id: "soulsilver" },
        { name: "Silver", trainer_class: "Rival", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/silver.png");

    // Non-Sinnoh Gen 4 without Johto region should not misresolve Rival to Barry
    expect(
      getTrainerSpriteUrls(
        { generation: 4 },
        { name: "Rival 2 (Chimchar, R203)", trainer_class: "Rival", is_boss: false, badge_number: null },
      )?.primary,
    ).not.toBe("https://play.pokemonshowdown.com/sprites/trainers/barry.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 9 },
        { name: "AI Sada", trainer_class: "Professor AI", is_boss: true, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/sada-ai.png");
  });

  it("resolves Totem and Titan Pokémon boss encounters to PokeAPI sprites", () => {
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Totem Lurantis", trainer_class: "Totem Pokémon", is_boss: true, badge_number: null },
      )?.primary,
    ).toBe("https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/754.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 9 },
        { name: "Stony Cliff Titan", trainer_class: "Titan", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/950.png");
  });

  it("prefers uniform gen7x PokéSprite URLs for Gen 1–7 forms and gen8/PokeAPI for Gen 8–9 Pokémon", () => {
    expect(
      getPokemonBoxIconUrls({
        id: 476,
        species_slug: "probopass",
      }),
    ).toEqual({
      primary:
        "https://raw.githubusercontent.com/msikma/pokesprite/master/pokemon-gen7x/regular/probopass.png",
      fallback:
        "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/476.png",
    });

    expect(
      getPokemonBoxIconUrls({
        id: 10009,
        slug: "rotom-wash",
        species_slug: "rotom",
      }),
    ).toEqual({
      primary:
        "https://raw.githubusercontent.com/msikma/pokesprite/master/pokemon-gen7x/regular/rotom-wash.png",
      fallback:
        "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/10009.png",
    });

    expect(
      getPokemonBoxIconUrls({
        id: 10100,
        slug: "raichu-alola",
        species_slug: "raichu",
      }),
    ).toEqual({
      primary:
        "https://raw.githubusercontent.com/msikma/pokesprite/master/pokemon-gen7x/regular/raichu-alola.png",
      fallback:
        "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/10100.png",
    });

    // Gen 9 Pokémon falls back to standard PokeAPI sprite instead of 404ing Gen 7 icons
    expect(
      getPokemonBoxIconUrls({
        id: 906,
        species_slug: "sprigatito",
      }),
    ).toEqual({
      primary:
        "https://raw.githubusercontent.com/msikma/pokesprite/master/pokemon-gen8/regular/sprigatito.png",
      fallback:
        "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/906.png",
    });

    // Gen 9 Pokémon without a slug resolves directly to PokeAPI sprite
    expect(getPokemonBoxIconUrls({ id: 1007 })).toEqual({
      primary:
        "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/1007.png",
      fallback:
        "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/1007.png",
    });
  });

  it("uses standard Showdown sprites for Gen 8 Sinnoh bosses and English logo for Platinum", () => {
    expect(
      getBossVsSpriteUrls(
        { generation: 8, region: "sinnoh", id: "brilliant-diamond" },
        { name: "Roark", trainer_class: "Leader", is_boss: true, badge_number: 1, boss_category: "gym" },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/roark.png");

    expect(
      getBossVsSpriteUrls(
        { generation: 8, region: "sinnoh", id: "shining-pearl" },
        { name: "Cynthia", trainer_class: "Champion", is_boss: true, badge_number: null, boss_category: "champion" },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/cynthia.png");

    expect(getGameLogoUrl("platinum")).toBe(
      "https://archives.bulbagarden.net/media/upload/9/9f/Platinum-logo.png",
    );
  });
});
