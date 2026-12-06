import { describe, expect, it } from "vitest";
import { getBossVsSpriteUrls, getTrainerSpriteUrls } from "./sprites";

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
        { generation: 4 },
        { name: "Rival 2 (Chimchar, R203)", trainer_class: "Rival", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/barry.png");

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
});
