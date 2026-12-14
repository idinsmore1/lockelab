import { describe, expect, it } from "vitest";
import { formatMoveTooltip } from "./ui";

describe("formatMoveTooltip", () => {
  it("moves priority out of the header and replaces generic no-effect text with +N Priority", () => {
    expect(
      formatMoveTooltip("Quick Attack", {
        power: 40,
        accuracy: 100,
        pp: 30,
        priority: 1,
        short_effect: "Inflicts regular damage with no additional effect.",
      }),
    ).toEqual({
      heading: "Quick Attack · Pow 40 · Acc 100% · PP 30",
      text: "+1 Priority",
    });

    expect(
      formatMoveTooltip("Extreme Speed", {
        power: 80,
        accuracy: 100,
        pp: 5,
        priority: 2,
        short_effect: "Inflicts regular damage with no additional effect.",
      }),
    ).toEqual({
      heading: "Extreme Speed · Pow 80 · Acc 100% · PP 5",
      text: "+2 Priority",
    });
  });

  it("prepends priority to secondary effects for positive and negative priority moves", () => {
    expect(
      formatMoveTooltip("Fake Out", {
        power: 40,
        accuracy: 100,
        pp: 10,
        priority: 3,
        short_effect: "Can only be used as the first move after the user enters battle. Causes the target to flinch.",
      }),
    ).toEqual({
      heading: "Fake Out · Pow 40 · Acc 100% · PP 10",
      text: "+3 Priority. Can only be used as the first move after the user enters battle. Causes the target to flinch.",
    });

    expect(
      formatMoveTooltip("Roar", {
        power: null,
        accuracy: null,
        pp: 20,
        priority: -6,
        short_effect: "Immediately ends wild battles. Forces trainers to switch Pokémon.",
      }),
    ).toEqual({
      heading: "Roar · Acc — · PP 20",
      text: "-6 Priority. Immediately ends wild battles. Forces trainers to switch Pokémon.",
    });
  });

  it("keeps standard moves unchanged when priority is 0", () => {
    expect(
      formatMoveTooltip("Tackle", {
        power: 35,
        accuracy: 95,
        pp: 35,
        priority: 0,
        short_effect: "Inflicts regular damage with no additional effect.",
      }),
    ).toEqual({
      heading: "Tackle · Pow 35 · Acc 95% · PP 35",
      text: "Inflicts regular damage with no additional effect.",
    });
  });
});
