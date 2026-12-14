import { describe, expect, it } from "vitest";
import { buildDerivedDexIndex } from "./dex";
import {
  buildEvolutionTree,
  countEvolutionNodes,
  getNextEvolutions,
  resolveEvolutionItem,
} from "./evolutions";
import { getItemSpriteUrls } from "./sprites";
import { loadTestBundle } from "./testBundle";

const platinumBundle = loadTestBundle("platinum");

const dexIndex = buildDerivedDexIndex(platinumBundle);

describe("visual evolution tree data builder", () => {
  it("builds Scyther -> Scizor with Holding Metal Coat and metal-coat item sprite", () => {
    const tree = buildEvolutionTree(platinumBundle, dexIndex, "scyther");
    expect(tree).not.toBeNull();
    expect(tree!.slug).toBe("scyther");
    expect(tree!.isCurrent).toBe(true);
    expect(tree!.edges).toHaveLength(1);

    const edge = tree!.edges[0];
    expect(edge.target.slug).toBe("scizor");
    expect(edge.target.isCurrent).toBe(false);
    expect(edge.conditions).toHaveLength(1);
    expect(edge.conditions[0]).toMatchObject({
      label: "Holding Metal Coat",
      sublabel: "Trade",
      itemSlug: "metal-coat",
      itemName: "Metal Coat",
      itemInBundle: true,
    });

    const spriteUrls = getItemSpriteUrls(edge.conditions[0].itemSlug!);
    expect(spriteUrls.primary).toBe(
      "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/metal-coat.png",
    );
  });

  it("roots the tree at Scyther and highlights Scizor when viewing Scizor", () => {
    const tree = buildEvolutionTree(platinumBundle, dexIndex, "scizor");
    expect(tree).not.toBeNull();
    expect(tree!.slug).toBe("scyther");
    expect(tree!.isCurrent).toBe(false);
    expect(tree!.edges[0].target.slug).toBe("scizor");
    expect(tree!.edges[0].target.isCurrent).toBe(true);
  });

  it("handles 3-stage linear chains (Turtwig -> Grotle -> Torterra)", () => {
    const tree = buildEvolutionTree(platinumBundle, dexIndex, "grotle");
    expect(tree).not.toBeNull();
    expect(countEvolutionNodes(tree)).toBe(3);
    expect(tree!.slug).toBe("turtwig");
    expect(tree!.edges[0].conditions[0].label).toBe("Lv. 18");
    expect(tree!.edges[0].target.slug).toBe("grotle");
    expect(tree!.edges[0].target.isCurrent).toBe(true);
    expect(tree!.edges[0].target.edges[0].conditions[0].label).toBe("Lv. 32");
    expect(tree!.edges[0].target.edges[0].target.slug).toBe("torterra");
  });

  it("handles level-up held-item + time-of-day evolutions (Gligar -> Gliscor)", () => {
    const tree = buildEvolutionTree(platinumBundle, dexIndex, "gligar");
    expect(tree).not.toBeNull();
    const cond = tree!.edges[0].conditions[0];
    expect(cond).toMatchObject({
      label: "Holding Razor Fang",
      sublabel: "Lv. up · Night",
      itemSlug: "razor-fang",
      itemName: "Razor Fang",
      itemInBundle: true,
    });
  });

  it("resolves punctuation-sensitive held items like King's Rock and Upgrade", () => {
    expect(resolveEvolutionItem(platinumBundle, "King’s Rock")).toEqual({
      slug: "kings-rock",
      name: "King’s Rock",
      inBundle: true,
    });
    expect(resolveEvolutionItem(platinumBundle, "Upgrade")).toEqual({
      slug: "up-grade",
      name: "Upgrade",
      inBundle: true,
    });

    const poliTree = buildEvolutionTree(platinumBundle, dexIndex, "poliwhirl");
    const poliwhirl = poliTree!.edges[0].target;
    expect(poliwhirl.edges).toHaveLength(2);
    const politoedEdge = poliwhirl.edges.find((e) => e.target.slug === "politoed");
    expect(politoedEdge?.conditions[0].itemSlug).toBe("kings-rock");
  });

  it("deduplicates out-of-region location methods for Eevee -> Leafeon/Glaceon", () => {
    const tree = buildEvolutionTree(platinumBundle, dexIndex, "eevee");
    expect(tree).not.toBeNull();
    expect(tree!.edges.length).toBeGreaterThanOrEqual(7);

    const leafeon = tree!.edges.find((e) => e.target.slug === "leafeon");
    expect(leafeon).toBeDefined();
    const labels = leafeon!.conditions.map((c) => c.label);
    expect(labels).toContain("At Eterna Forest");
    expect(labels).not.toContain("At Pinwheel Forest");
    expect(labels).not.toContain("At Route 20");
  });

  it("returns a single-node tree for non-evolving Pokémon", () => {
    const tree = buildEvolutionTree(platinumBundle, dexIndex, "lapras");
    expect(tree).not.toBeNull();
    expect(countEvolutionNodes(tree)).toBe(1);
    expect(tree!.edges).toHaveLength(0);
  });

  it("returns direct next evolutions for linear, branching, and final-stage Pokémon", () => {
    const chimcharNext = getNextEvolutions(platinumBundle, "chimchar");
    expect(chimcharNext).toHaveLength(1);
    expect(chimcharNext[0].slug).toBe("monferno");
    expect(chimcharNext[0].conditions[0].label).toBe("Lv. 14");

    const eeveeNext = getNextEvolutions(platinumBundle, "eevee");
    expect(eeveeNext.length).toBeGreaterThanOrEqual(7);
    expect(eeveeNext.map((e) => e.slug)).toContain("vaporeon");
    expect(eeveeNext.map((e) => e.slug)).toContain("espeon");

    expect(getNextEvolutions(platinumBundle, "infernape")).toEqual([]);
    expect(getNextEvolutions(platinumBundle, "nonexistent-mon")).toEqual([]);
  });
});

describe("evolution tree regional-form branches (Radical Red)", () => {
  it("includes Perrserker (evolves from Galarian Meowth only) in the Meowth tree", () => {
    const rr = loadTestBundle("radical-red");
    const idx = buildDerivedDexIndex(rr);
    const species = new Set<string>();
    const walk = (n: NonNullable<ReturnType<typeof buildEvolutionTree>>): void => {
      species.add(n.pokemon.species_slug);
      n.edges.forEach((e) => walk(e.target));
    };
    walk(buildEvolutionTree(rr, idx, "perrserker")!);
    expect(species.has("perrserker")).toBe(true);
    expect(species.has("persian")).toBe(true);
  });
});
