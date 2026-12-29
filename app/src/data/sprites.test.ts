import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getBossVsSpriteUrls,
  getDualTrainerSpriteUrls,
  getGameLogoUrl,
  getGymBadgeIconUrl,
  getItemSpriteUrls,
  getPokemonBoxIconUrls,
  getPokemonSpriteUrls,
  getTrainerOverworldSpriteUrls,
  getTrainerSpriteUrls,
} from "./sprites";
import { loadTestBundle } from "./testBundle";

describe("content security policy", () => {
  it("allows every sprite the built game data can request, and no wider than a sprite directory", () => {
    const policy = readFileSync(path.resolve(__dirname, "../../public/_headers"), "utf8")
      .split("\n").find(line => line.includes("Content-Security-Policy:"))!;
    const external = (directive: string) => policy.split(";")
      .find(part => part.trim().startsWith(directive + " "))!.trim().split(/\s+/).filter(source => source.startsWith("http"));
    const allowed = external("img-src");
    // The service worker fetches the same files to cache them.
    expect(external("connect-src")).toEqual(["https://cloudflareinsights.com", ...allowed]);
    for (const source of allowed) {
      expect(source.startsWith("https://") && source.endsWith("/"), source).toBe(true);
      expect(new URL(source).pathname.split("/").length, source).toBeGreaterThan(3);
    }

    const urls = new Set<string>();
    const add = (...found: Array<{ primary: string; fallback: string } | string | null>) => {
      for (const url of found) {
        if (typeof url === "string") urls.add(url);
        else if (url) urls.add(url.primary).add(url.fallback);
      }
    };
    const games = readdirSync(path.resolve(__dirname, "../../../dist/games"))
      .filter(file => file.endsWith(".json") && file !== "index.json").map(file => file.slice(0, -5));
    expect(games.length).toBeGreaterThan(30);
    for (const game of games) {
      const bundle = loadTestBundle(game);
      add(getGameLogoUrl(bundle.meta.id, bundle.meta.extends));
      for (const [slug, pokemon] of Object.entries(bundle.pokemon)) {
        add(getPokemonSpriteUrls(bundle.meta, pokemon), getPokemonBoxIconUrls(pokemon),
          getPokemonBoxIconUrls({ ...pokemon, slug }), getPokemonBoxIconUrls({ id: pokemon.id, species_id: pokemon.species_id }));
      }
      for (const slug of Object.keys(bundle.items)) add(getItemSpriteUrls(slug));
      for (const trainer of Object.values(bundle.trainers)) {
        add(getTrainerSpriteUrls(bundle.meta, trainer), getTrainerOverworldSpriteUrls(bundle.meta, trainer),
          getBossVsSpriteUrls(bundle.meta, trainer), ...(getDualTrainerSpriteUrls(bundle.meta, trainer) ?? []));
        const badgeMatch = trainer.notes?.match(/[—–-]\s*([A-Za-z]+ Badge)/);
        if (badgeMatch) {
          const badgeUrl = getGymBadgeIconUrl(bundle.meta, badgeMatch[1]);
          expect(badgeUrl, `${game} ${trainer.name} ${badgeMatch[1]}`).not.toBeNull();
          add(badgeUrl);
        }
      }
    }
    const remote = [...urls].filter(url => /^[a-z]+:/i.test(url));
    expect(remote.length).toBeGreaterThan(1000);
    expect(remote.filter(url => !allowed.some(source => url.startsWith(source)))).toEqual([]);
    // A source nothing uses should not stay on the list.
    expect(allowed.filter(source => !remote.some(url => url.startsWith(source)))).toEqual([]);
  });
});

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
        { generation: 6 },
        { name: "Roxanne", trainer_class: "Leader", is_boss: true, badge_number: 1 },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/roxanne-gen6.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 6 },
        { name: "Bryn", trainer_class: "Expert", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/expert-gen6.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 6 },
        { name: "Grunt 1 (Magma Hideout)", trainer_class: "Magma Grunt", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/magmagrunt.png");

    expect(
      getTrainerSpriteUrls(
        { generation: 6 },
        { name: "Grunt 1 (Aqua Hideout)", trainer_class: "Aqua Grunt", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe("https://play.pokemonshowdown.com/sprites/trainers/aquagrunt.png");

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

  it("resolves gym badge icons including regional overrides", () => {
    expect(getGymBadgeIconUrl({ region: "hoenn" }, "Stone Badge")).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/17.png",
    );
    expect(getGymBadgeIconUrl({ region: "hoenn" }, "Knuckle Badge")).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/18.png",
    );
    expect(getGymBadgeIconUrl({ region: "kalos" }, "Fairy Badge")).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/48.png",
    );
    expect(getGymBadgeIconUrl({ region: "galar" }, "Fairy Badge")).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/56.png",
    );
    expect(getGymBadgeIconUrl({ region: "paldea" }, "Bug Badge")).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/70.png",
    );
  });

  it("resolves boss grunt, custom, name-resolved, dual, numbered, and Necrozma form sprites", () => {
    const showdown = (slug: string) => `https://play.pokemonshowdown.com/sprites/trainers/${slug}.png`;
    const pokeapi = (id: number) => `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${id}.png`;

    expect(
      getTrainerSpriteUrls(
        { generation: 3 },
        { name: "Museum Grunt I", trainer_class: "Team Aqua Grunt", is_boss: true, badge_number: null },
      )?.primary,
    ).toBe(showdown("aquagrunt-rse"));
    expect(
      getTrainerSpriteUrls(
        { generation: 3 },
        { name: "Chelle", trainer_class: "Pokémon Trainer", is_boss: true, badge_number: null },
      )?.primary,
    ).toBe(showdown("leaf-gen3"));
    expect(
      getTrainerSpriteUrls(
        { generation: 4 },
        { name: "Eusine", trainer_class: "Mystery Man", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("eusine"));
    expect(
      getTrainerSpriteUrls(
        { generation: 5 },
        { name: "Shadow Triad #2", trainer_class: "Team Plasma", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("shadowtriad"));
    expect(
      getTrainerSpriteUrls(
        { generation: 5 },
        { name: "Benga", trainer_class: "Boss Trainer", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("benga"));
    expect(
      getTrainerSpriteUrls(
        { generation: 6 },
        { name: "Aliana", trainer_class: "Team Flare Scientist", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("scientistf-gen6"));
    expect(
      getTrainerSpriteUrls(
        { generation: 6 },
        { name: "Bryony", trainer_class: "Team Flare Scientist", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("bryony"));
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Plumeria 1 (Akala Outskirts)", trainer_class: "Team Skull Admin", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("plumeria"));
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Faba", trainer_class: "Aether Branch Chief", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("faba"));
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Dusk Mane Necrozma", trainer_class: "Ultra Beast", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(pokeapi(10155));
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Dawn Wings Necrozma", trainer_class: "Ultra Beast", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(pokeapi(10156));
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Maxie", trainer_class: "Team Magma Boss", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("maxie-gen3"));
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Archie", trainer_class: "Team Aqua Boss", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("archie-usum"));
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Cyrus", trainer_class: "Team Galactic Boss", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("cyrus"));
    expect(
      getTrainerSpriteUrls(
        { generation: 7 },
        { name: "Giovanni", trainer_class: "Team Rainbow Rocket Boss", is_boss: false, badge_number: null },
      )?.primary,
    ).toBe(showdown("giovanni"));

    expect(getDualTrainerSpriteUrls({ generation: 3 }, { name: "Maxie & Tabitha (Space Center)" })?.map(u => u.primary))
      .toEqual([showdown("maxie-gen3"), showdown("tabitha-gen3")]);
    expect(getDualTrainerSpriteUrls({ generation: 6 }, { name: "Tierno & Trevor" })?.map(u => u.primary))
      .toEqual([showdown("tierno"), showdown("trevor")]);
    expect(getDualTrainerSpriteUrls({ generation: 6 }, { name: "Celosia & Bryony" })?.map(u => u.primary))
      .toEqual([showdown("scientistf-gen6"), showdown("bryony")]);
    expect(getDualTrainerSpriteUrls({ generation: 7 }, { name: "Faba & Aether Employee" })?.map(u => u.primary))
      .toEqual([showdown("faba"), showdown("aetheremployee")]);
  });

  it("uses actual Showdown sprite variants for Gen 4 classes and named trainers", () => {
    const showdown = (slug: string) => `https://play.pokemonshowdown.com/sprites/trainers/${slug}.png`;
    const pt = { generation: 4, region: "sinnoh", id: "platinum" };

    // Classes with no -gen4 sprite on Showdown must resolve directly to their unversioned PNG
    expect(
      getTrainerSpriteUrls(pt, { name: "Taylor", trainer_class: "Aroma Lady", is_boss: false, badge_number: null })?.primary,
    ).toBe(showdown("aromalady"));
    expect(
      getTrainerOverworldSpriteUrls(pt, { name: "Taylor", trainer_class: "Aroma Lady", is_boss: false, badge_number: null })?.fallback,
    ).toBe(showdown("aromalady"));

    // Classes that only have -gen4dp (no -gen4) must use -gen4dp directly
    expect(
      getTrainerSpriteUrls(pt, { name: "Brandon", trainer_class: "Bug Catcher", is_boss: false, badge_number: null })?.primary,
    ).toBe(showdown("bugcatcher-gen4dp"));
    expect(
      getTrainerSpriteUrls(pt, { name: "Cyndy", trainer_class: "Beauty", is_boss: false, badge_number: null })?.primary,
    ).toBe(showdown("beauty-gen4dp"));
    expect(
      getTrainerSpriteUrls(pt, { name: "Alexandra", trainer_class: "Bird Keeper", is_boss: false, badge_number: null })?.primary,
    ).toBe(showdown("birdkeeper-gen4dp"));
    expect(
      getTrainerSpriteUrls(pt, { name: "Mike & Nat", trainer_class: "Young Couple", is_boss: false, badge_number: null })?.primary,
    ).toBe(showdown("youngcouple-gen4dp"));

    // Named Gen 4 trainers: Cynthia has -gen4; Lance, Clair, Blue, and Red use unversioned PNGs
    expect(
      getTrainerSpriteUrls(pt, { name: "Cynthia", trainer_class: "Champion", is_boss: true, badge_number: null })?.primary,
    ).toBe(showdown("cynthia-gen4"));
    for (const [name, trainer_class, slug] of [
      ["Lance", "Champion", "lance"],
      ["Clair", "Leader", "clair"],
      ["Blue", "Leader", "blue"],
      ["Red", "Pokémon Trainer", "red"],
    ] as const) {
      expect(
        getTrainerSpriteUrls({ generation: 4, region: "johto", id: "heartgold" }, { name, trainer_class, is_boss: true, badge_number: null })?.primary,
      ).toBe(showdown(slug));
    }
  });
});
