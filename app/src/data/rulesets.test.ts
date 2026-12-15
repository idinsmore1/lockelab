import { describe, expect, it } from "vitest";
import {
  applyRulesetPreset,
  applyTypeRestrictionToRules,
  detectRulesetPreset,
  EGG_HATCH_RULE_ID,
  getRunRulesetSummary,
  parseRunTypeRestriction,
} from "./rulesets";

describe("rulesets helpers", () => {
  it("detects Classic, Hardcore, Hardcore+, Casual, and Custom presets", () => {
    expect(detectRulesetPreset(["first-encounter", "dupes-clause", "nicknames"])).toBe("classic");
    expect(
      detectRulesetPreset(["first-encounter", "dupes-clause", "level-caps", "nicknames", "set-mode", "no-items-in-battle"]),
    ).toBe("hardcore");
    expect(
      detectRulesetPreset([
        "first-encounter",
        "dupes-clause",
        "level-caps",
        "rival-level-caps",
        "final-e4-level-cap",
        "nicknames",
        "set-mode",
        "no-items-in-battle",
      ]),
    ).toBe("hardcore-plus");
    expect(detectRulesetPreset([])).toBe("casual");
    expect(detectRulesetPreset(["first-encounter", "set-mode"])).toBe("custom");
  });

  it("keeps preset classification when Egg hatch locations or type restrictions are toggled", () => {
    const hardcoreWithEggs = [
      "first-encounter",
      "dupes-clause",
      "level-caps",
      "nicknames",
      "set-mode",
      "no-items-in-battle",
      EGG_HATCH_RULE_ID,
    ];
    expect(detectRulesetPreset(hardcoreWithEggs)).toBe("hardcore");

    const monoHardcorePlus = applyTypeRestrictionToRules(
      applyRulesetPreset([EGG_HATCH_RULE_ID], "hardcore-plus"),
      { mode: "monolocke", types: ["water"], allowFutureEvos: true },
    );
    expect(detectRulesetPreset(monoHardcorePlus)).toBe("hardcore-plus");
    expect(monoHardcorePlus).toContain(EGG_HATCH_RULE_ID);
    expect(getRunRulesetSummary(monoHardcorePlus)).toBe("Hardcore+ · Water Monolocke");
  });

  it("supports arbitrary Apocalocke type counts (>5) and round-trips cleanly", () => {
    const sevenTypes = ["fire", "water", "grass", "electric", "ice", "steel", "dragon"];
    const rules = applyTypeRestrictionToRules(["first-encounter", "dupes-clause", "nicknames"], {
      mode: "apocalocke",
      types: sevenTypes,
      allowFutureEvos: true,
    });
    const parsed = parseRunTypeRestriction(rules);
    expect(parsed).toEqual({
      mode: "apocalocke",
      types: sevenTypes,
      allowFutureEvos: true,
    });
    expect(getRunRulesetSummary(rules)).toBe("Classic · Apocalocke (7 types)");
  });

  it("preserves egg hatch and type restrictions when switching presets", () => {
    const initial = applyTypeRestrictionToRules(
      applyRulesetPreset([EGG_HATCH_RULE_ID], "classic"),
      { mode: "monolocke", types: ["ghost"], allowFutureEvos: false },
    );
    const upgraded = applyRulesetPreset(initial, "hardcore");
    expect(detectRulesetPreset(upgraded)).toBe("hardcore");
    expect(upgraded).toContain(EGG_HATCH_RULE_ID);
    expect(parseRunTypeRestriction(upgraded)).toEqual({
      mode: "monolocke",
      types: ["ghost"],
      allowFutureEvos: false,
    });
  });
});
