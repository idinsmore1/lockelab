import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  FALLBACK_EMULATOR_ID,
  GUIDE_OS_OPTIONS,
  detectGuideOs,
  formatGuideSegments,
  getEmulatorGuideEntry,
  getEmulatorsForGuide,
  resolveSaveGuideGame,
  type GuideOs,
  type SaveConsole,
} from "../data/saveGuide";
import type { GameCatalogEntry, GameMeta } from "../types/bundle";
import { SaveFileGuide } from "./SaveFileGuide";

function makeMeta(overrides: Partial<GameMeta>): GameMeta {
  return {
    id: "platinum",
    name: "Pokémon Platinum",
    extends: null,
    generation: 4,
    mechanics_generation: null,
    version: "platinum",
    version_group: "platinum",
    region: "sinnoh",
    pokedex: "extended-sinnoh",
    sprite_url_template: "",
    sprite_fallback_url_template: "",
    default_rules: [],
    ...overrides,
  };
}

describe("saveGuide OS detection and game resolution", () => {
  it("detects Windows, macOS, Linux, iOS, iPadOS, and Android with Windows fallback", () => {
    expect(detectGuideOs({ platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })).toBe("windows");
    expect(detectGuideOs({ platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 })).toBe("macos");
    expect(detectGuideOs({ platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 })).toBe("ios");
    expect(detectGuideOs({ platform: "iPhone", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" })).toBe("ios");
    expect(detectGuideOs({ platform: "Linux armv81", userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)" })).toBe("android");
    expect(detectGuideOs({ platform: "Linux x86_64", userAgent: "Mozilla/5.0 (X11; Linux x86_64)" })).toBe("linux");
    expect(detectGuideOs({ userAgentData: { platform: "macOS" } })).toBe("macos");
    expect(detectGuideOs({})).toBe("windows");
  });

  it("maps games and ROM hacks to their handheld console by base generation", () => {
    expect(resolveSaveGuideGame("crystal").consoleId).toBe("gb-gbc");
    expect(resolveSaveGuideGame("emerald").consoleId).toBe("gba");
    expect(resolveSaveGuideGame("platinum").consoleId).toBe("ds");
    expect(resolveSaveGuideGame("ultra-sun").consoleId).toBe("3ds");
    expect(resolveSaveGuideGame("scarlet").consoleId).toBe("switch");

    // ROM hacks with Gen 8/9 mechanics still run on GBA emulators.
    const radicalRed = makeMeta({
      id: "radical-red",
      name: "Pokémon Radical Red (v4.1)",
      extends: "firered",
      generation: 3,
      mechanics_generation: 9,
    });
    expect(resolveSaveGuideGame(radicalRed).consoleId).toBe("gba");
    expect(resolveSaveGuideGame({ meta: radicalRed }).consoleId).toBe("gba");
    expect(resolveSaveGuideGame("run-and-bun").consoleId).toBe("gba");

    const catalogEntry: GameCatalogEntry = {
      id: "renegade-platinum",
      name: "Pokémon Renegade Platinum",
      extends: "platinum",
      generation: 4,
      region: "sinnoh",
      bundle_file: "renegade-platinum.json",
    };
    expect(resolveSaveGuideGame(catalogEntry).consoleId).toBe("ds");
  });
});

describe("saveGuide emulator filtering and verified instructions", () => {
  it("filters emulators by console and OS and always provides the unlisted fallback", () => {
    const dsWin = getEmulatorsForGuide("ds", "windows").map((e) => e.id);
    expect(dsWin[0]).toBe("desmume");
    expect(dsWin).toContain("melonds");
    expect(dsWin).toContain("fulldex");
    expect(dsWin).toContain("pokedaisy");
    expect(dsWin).toContain("retroarch");
    expect(dsWin[dsWin.length - 1]).toBe(FALLBACK_EMULATOR_ID);
    expect(dsWin).not.toContain("mgba");
    expect(dsWin).not.toContain("delta");
    expect(dsWin).not.toContain("azahar-citra");

    const gbaWin = getEmulatorsForGuide("gba", "windows").map((e) => e.id);
    expect(gbaWin[0]).toBe("mgba");
    expect(gbaWin).toContain("fulldex");
    expect(gbaWin).toContain("pokedaisy");
    expect(gbaWin).not.toContain("desmume");
    expect(gbaWin).not.toContain("melonds");

    const dsIos = getEmulatorsForGuide("ds", "ios").map((e) => e.id);
    expect(dsIos[0]).toBe("delta");
    expect(dsIos).toContain("pokedaisy");
    expect(dsIos).toContain("fulldex");

    const threeDsIos = getEmulatorsForGuide("3ds", "ios").map((e) => e.id);
    expect(threeDsIos).not.toContain("delta");
    expect(threeDsIos).toContain("pokedaisy");
    expect(threeDsIos[threeDsIos.length - 1]).toBe(FALLBACK_EMULATOR_ID);
  });

  it("matches verified instructions for all five phase 1 priority setups", () => {
    const desmumeWin = getEmulatorGuideEntry("desmume", "ds", "windows");
    expect(formatGuideSegments(desmumeWin.primaryInstruction)).toBe(
      "Open Config → Path Settings and check SaveRam to find your Battery folder.",
    );
    expect(desmumeWin.isExportCopy).toBe(false);

    const fulldexWin = getEmulatorGuideEntry("fulldex", "ds", "windows");
    expect(formatGuideSegments(fulldexWin.primaryInstruction)).toBe(
      "Press O in the game list, go up one folder, and open saves.",
    );

    const pokedaisyWin = getEmulatorGuideEntry("pokedaisy", "ds", "windows");
    const pokedaisyWinText = formatGuideSegments(pokedaisyWin.primaryInstruction);
    expect(pokedaisyWinText).toContain("Settings → Folders");
    expect(pokedaisyWinText).toContain("Game Saves");
    expect(pokedaisyWinText).toContain("PokeDaisy.exe");

    for (const mobileOs of ["ios", "android"] as const) {
      const pokedaisyMobile = getEmulatorGuideEntry("pokedaisy", "ds", mobileOs);
      expect(formatGuideSegments(pokedaisyMobile.primaryInstruction)).toBe(
        "Press and hold the game in your library, then tap Export Save.",
      );
      expect(pokedaisyMobile.isExportCopy).toBe(true);
      expect(pokedaisyMobile.exportCopyNote).toBeTruthy();
    }

    const deltaIos = getEmulatorGuideEntry("delta", "ds", "ios");
    expect(formatGuideSegments(deltaIos.primaryInstruction)).toBe(
      "Press and hold the game in your library, then tap Manage Save File → Export Save File.",
    );
    expect(deltaIos.isExportCopy).toBe(true);
    expect(deltaIos.exportCopyNote).toContain("separate copy");
  });

  it("keeps every primary instruction to strictly one sentence and includes troubleshooting details", () => {
    const consoles: SaveConsole[] = ["gb-gbc", "gba", "ds", "3ds", "switch"];
    const oses: GuideOs[] = GUIDE_OS_OPTIONS.map((o) => o.id);

    for (const consoleId of consoles) {
      for (const os of oses) {
        const emulators = getEmulatorsForGuide(consoleId, os);
        expect(emulators.some((e) => e.id === FALLBACK_EMULATOR_ID)).toBe(true);

        for (const emu of emulators) {
          const entry = getEmulatorGuideEntry(emu.id, consoleId, os);
          const sentence = formatGuideSegments(entry.primaryInstruction).trim();

          expect(sentence.length, `${consoleId}/${os}/${emu.id} empty`).toBeGreaterThan(10);
          expect(sentence.endsWith("."), `${consoleId}/${os}/${emu.id} should end with period: ${sentence}`).toBe(true);
          // No second sentence inside the primary instruction.
          expect(sentence.slice(0, -1), `${consoleId}/${os}/${emu.id} has multiple sentences: ${sentence}`).not.toMatch(/[.!?]\s+[A-Z]/);

          expect(entry.filenameExamples.length).toBeGreaterThan(0);
          expect(entry.alternatePaths.length).toBeGreaterThan(0);
          expect(entry.customFolderTip.length).toBeGreaterThan(0);
          expect(entry.saveStateTip.length).toBeGreaterThan(0);
          if (entry.isExportCopy) {
            expect(entry.exportCopyNote, `${consoleId}/${os}/${emu.id} missing exportCopyNote`).toBeTruthy();
          }
        }
      }
    }
  });
});

describe("<SaveFileGuide /> rendering", () => {
  it("renders collapsed by default with 'Where’s my save file?' button", () => {
    const html = renderToStaticMarkup(<SaveFileGuide game={makeMeta({})} />);
    expect(html).toContain("Where’s my save file?");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Still can’t find it?");
  });

  it("renders OS switcher, filtered emulators, one-sentence instruction, and troubleshooting trigger when open", () => {
    const winHtml = renderToStaticMarkup(<SaveFileGuide game={makeMeta({})} defaultOpen initialOs="windows" />);
    expect(winHtml).toContain("Find your Nintendo DS save");
    expect(winHtml).toContain("Windows");
    expect(winHtml).toContain("macOS");
    expect(winHtml).toContain("Linux");
    expect(winHtml).toContain("iOS");
    expect(winHtml).toContain("Android");
    expect(winHtml).toContain("DeSmuME");
    expect(winHtml).toContain("Pokémon FullDex");
    expect(winHtml).toContain("PokeDaisy");
    expect(winHtml).toContain("Other emulator");
    expect(winHtml).toContain("Config → Path Settings");
    expect(winHtml).toContain("SaveRam");
    expect(winHtml).toContain("Still can’t find it?");

    const iosHtml = renderToStaticMarkup(<SaveFileGuide game={makeMeta({})} defaultOpen initialOs="ios" />);
    expect(iosHtml).toContain("Delta");
    expect(iosHtml).toContain("Manage Save File → Export Save File");
    expect(iosHtml).toContain("PokeDaisy");
  });

  it("accepts GameBundle-shaped objects and gameId strings", () => {
    const fromBundle = renderToStaticMarkup(
      <SaveFileGuide
        game={{ meta: makeMeta({ id: "radical-red", name: "Pokémon Radical Red", generation: 3, extends: "firered", mechanics_generation: 9 }) }}
        defaultOpen
        initialOs="windows"
      />,
    );
    expect(fromBundle).toContain("Find your Game Boy Advance save");
    expect(fromBundle).toContain("mGBA");

    const fromId = renderToStaticMarkup(<SaveFileGuide game="ultra-moon" defaultOpen initialOs="windows" />);
    expect(fromId).toContain("Find your Nintendo 3DS save");
    expect(fromId).toContain("Azahar / Citra");
  });
});
