import type { GameCatalogEntry, GameMeta } from "../types/bundle";
import {
  formatGameDisplayName,
  getKnownGameBaseGeneration,
  resolveCatalogBaseGeneration,
} from "./catalog";

export type GuideOs = "windows" | "macos" | "linux" | "ios" | "android";

export type SaveConsole = "gb-gbc" | "gba" | "ds" | "3ds" | "switch";

export type GuideTextSegment =
  | string
  | { readonly strong: string }
  | { readonly code: string };

export interface GuideOsOption {
  readonly id: GuideOs;
  readonly label: string;
}

export const GUIDE_OS_OPTIONS: readonly GuideOsOption[] = [
  { id: "windows", label: "Windows" },
  { id: "macos", label: "macOS" },
  { id: "linux", label: "Linux" },
  { id: "ios", label: "iOS" },
  { id: "android", label: "Android" },
];

export const CONSOLE_LABELS: Record<SaveConsole, string> = {
  "gb-gbc": "Game Boy / Color",
  gba: "Game Boy Advance",
  ds: "Nintendo DS",
  "3ds": "Nintendo 3DS",
  switch: "Nintendo Switch",
};

type GameLikeMeta = Pick<GameMeta, "id" | "name" | "generation" | "extends">;

export type SaveFileGuideGame =
  | GameLikeMeta
  | Pick<GameCatalogEntry, "id" | "name" | "generation" | "extends">
  | { readonly meta: GameLikeMeta }
  | string;

export interface ResolvedSaveGuideGame {
  readonly id: string;
  readonly displayName: string;
  readonly baseGeneration: number;
  readonly consoleId: SaveConsole;
  readonly consoleLabel: string;
}

export interface EmulatorOption {
  readonly id: string;
  readonly label: string;
  readonly isFallback?: boolean;
}

export interface EmulatorGuideEntry {
  readonly emulatorId: string;
  readonly emulatorLabel: string;
  readonly os: GuideOs;
  readonly consoleId: SaveConsole;
  /** Strictly one verified sentence showing the shortest menu path, shortcut, export action, or folder. */
  readonly primaryInstruction: readonly GuideTextSegment[];
  readonly isExportCopy: boolean;
  readonly exportCopyNote?: string;
  readonly filenameExamples: readonly string[];
  readonly alternatePaths: readonly string[];
  readonly customFolderTip: string;
  readonly saveStateTip: string;
}

export interface NavigatorLike {
  readonly userAgent?: string;
  readonly platform?: string;
  readonly maxTouchPoints?: number;
  readonly userAgentData?: { readonly platform?: string };
}

export function detectGuideOs(nav?: NavigatorLike | null): GuideOs {
  const source = nav ?? (typeof navigator !== "undefined" ? (navigator as NavigatorLike) : null);
  if (!source) return "windows";

  const ua = source.userAgent ?? "";
  const platform = source.userAgentData?.platform ?? source.platform ?? "";
  const touchPoints = source.maxTouchPoints ?? 0;

  if (/iphone|ipad|ipod/i.test(ua) || /iphone|ipad|ipod/i.test(platform)) return "ios";
  // iPadOS Safari reports a Macintosh user agent with multi-touch support.
  if ((/mac/i.test(platform) || /macintosh/i.test(ua)) && touchPoints > 1) return "ios";
  if (/android/i.test(ua) || /android/i.test(platform)) return "android";
  if (/mac/i.test(platform) || /mac os x|macintosh/i.test(ua)) return "macos";
  if (/win/i.test(platform) || /windows/i.test(ua)) return "windows";
  if (/linux|cros|x11/i.test(platform) || /linux|cros|x11/i.test(ua)) return "linux";

  return "windows";
}

export function generationToSaveConsole(baseGeneration: number): SaveConsole {
  if (baseGeneration <= 2) return "gb-gbc";
  if (baseGeneration === 3) return "gba";
  if (baseGeneration <= 5) return "ds";
  if (baseGeneration <= 7) return "3ds";
  return "switch";
}

export function resolveSaveGuideGame(game: SaveFileGuideGame): ResolvedSaveGuideGame {
  if (typeof game === "string") {
    const baseGeneration = getKnownGameBaseGeneration(game) ?? 4;
    const consoleId = generationToSaveConsole(baseGeneration);
    return {
      id: game,
      displayName: formatGameDisplayName(game.replace(/-/g, " ")),
      baseGeneration,
      consoleId,
      consoleLabel: CONSOLE_LABELS[consoleId],
    };
  }

  const meta = "meta" in game ? game.meta : game;
  const baseGeneration = resolveCatalogBaseGeneration(meta);
  const consoleId = generationToSaveConsole(baseGeneration);
  return {
    id: meta.id,
    displayName: formatGameDisplayName(meta.name),
    baseGeneration,
    consoleId,
    consoleLabel: CONSOLE_LABELS[consoleId],
  };
}

export function formatGuideSegments(segments: readonly GuideTextSegment[]): string {
  return segments
    .map((seg) => (typeof seg === "string" ? seg : "strong" in seg ? seg.strong : seg.code))
    .join("");
}

const b = (strong: string): GuideTextSegment => ({ strong });
const c = (code: string): GuideTextSegment => ({ code });

const CONSOLE_DEFAULT_FILENAMES: Record<SaveConsole, readonly string[]> = {
  "gb-gbc": ["Pokemon Crystal.sav", "Pokemon Red.srm"],
  gba: ["Pokemon Emerald.sav", "Radical Red.sav", "Pokemon FireRed.srm"],
  ds: ["Pokemon Platinum.dsv", "Pokemon Platinum.sav", "Pokemon HeartGold.srm"],
  "3ds": ["main (no file extension)"],
  switch: ["main (SwSh / SV)", "SaveData.bin (BDSP)"],
};

const CONSOLE_DEFAULT_SAVE_STATE_TIP: Record<SaveConsole, string> = {
  "gb-gbc": "Save in-game from the Pokémon menu first — emulator save states (.ss0, .sgm, .state) cannot be imported.",
  gba: "Save in-game from the Pokémon menu first — emulator save states (.ss0–.ss9, .sgm, .state) cannot be imported.",
  ds: "Save in-game from the Pokémon menu first — emulator save states (.ds0–.ds9, .dst, .ml0, .dss) cannot be imported.",
  "3ds": "Save in-game from the Pokémon menu at least once so the emulator creates the decrypted main file — save states cannot be imported.",
  switch: "Use an in-game save (main or SaveData.bin), not an emulator save state.",
};

interface EmulatorSpec {
  readonly id: string;
  readonly label: string;
  readonly consoles: readonly SaveConsole[];
  readonly oses: readonly GuideOs[];
  readonly build: (consoleId: SaveConsole, os: GuideOs) => Omit<EmulatorGuideEntry, "emulatorId" | "emulatorLabel" | "os" | "consoleId">;
}

const EMULATOR_SPECS: readonly EmulatorSpec[] = [
  {
    id: "desmume",
    label: "DeSmuME",
    consoles: ["ds"],
    oses: ["windows", "macos", "linux"],
    build: (_consoleId, os) => {
      if (os === "windows") {
        return {
          primaryInstruction: ["Open ", b("Config → Path Settings"), " and check ", b("SaveRam"), " to find your ", b("Battery"), " folder."],
          isExportCopy: false,
          filenameExamples: ["Pokemon Platinum.dsv", "Pokemon HeartGold.dsv"],
          alternatePaths: [
            "Battery folder inside your DeSmuME application folder (next to DeSmuME.exe)",
          ],
          customFolderTip: "The exact folder path is displayed in Config → Path Settings under SaveRam — view it without changing your settings.",
          saveStateTip: "Ignore .ds0–.ds9 files in the States folder. Save inside the Pokémon game menu so DeSmuME updates your .dsv file in Battery.",
        };
      }
      if (os === "macos") {
        return {
          primaryInstruction: ["Open ", b("File → Reveal Game Data Folder in Finder"), ", then open the ", b("Battery"), " folder."],
          isExportCopy: false,
          filenameExamples: ["Pokemon Platinum.dsv", "Pokemon SoulSilver.dsv"],
          alternatePaths: ["~/Library/Application Support/DeSmuME/<version>/Battery"],
          customFolderTip: "If you set a custom save directory, view it in DeSmuME → Preferences without changing it.",
          saveStateTip: "Ignore .ds0–.ds9 files in the States folder. Save inside the Pokémon game menu so DeSmuME updates your .dsv file.",
        };
      }
      return {
        primaryInstruction: ["Open ", c("~/.config/desmume/"), " to find your ", c(".dsv"), " battery save file."],
        isExportCopy: false,
        filenameExamples: ["Pokemon Platinum.dsv", "Pokemon Black.dsv"],
        alternatePaths: [
          "~/.var/app/org.desmume.DeSmuME/config/desmume/ (Flatpak)",
          "Battery folder inside a portable DeSmuME directory",
        ],
        customFolderTip: "Check Config → Path Settings for your configured SaveRam directory, or search your home folder for *.dsv.",
        saveStateTip: "Ignore .ds0–.ds9 save states. Save inside the Pokémon game menu so DeSmuME updates your .dsv file.",
      };
    },
  },
  {
    id: "melonds",
    label: "melonDS",
    consoles: ["ds"],
    oses: ["windows", "macos", "linux", "android"],
    build: (_consoleId, os) => ({
      primaryInstruction: ["Open the folder containing your ", c(".nds"), " ROM and select the matching ", c(".sav"), " file next to it."],
      isExportCopy: false,
      filenameExamples: ["Pokemon Platinum.sav", "Pokemon White 2.sav"],
      alternatePaths:
        os === "android"
          ? ["Custom Save file directory in melonDS Settings if 'Save next to ROM file' is turned off"]
          : [
              os === "linux"
                ? "Custom directory set in Config → Path settings (or ~/.config/melonDS/)"
                : "Custom directory set in Config → Path settings",
            ],
      customFolderTip:
        os === "android"
          ? "If no .sav appears next to your ROM, check melonDS Settings to see whether a separate Save file directory is configured."
          : "If no .sav appears next to your ROM, check Config → Path settings in melonDS to view your Saves folder.",
      saveStateTip: "Ignore .ml0–.ml9 and .mln save states. Save inside the Pokémon game menu at least once to create the .sav file.",
    }),
  },
  {
    id: "mgba",
    label: "mGBA",
    consoles: ["gb-gbc", "gba"],
    oses: ["windows", "macos", "linux"],
    build: (consoleId, os) => ({
      primaryInstruction: ["Open the folder containing your ROM and select the matching ", c(".sav"), " file next to it."],
      isExportCopy: false,
      filenameExamples: consoleId === "gba"
        ? ["Pokemon Emerald.sav", "Radical Red.sav"]
        : ["Pokemon Crystal.sav", "Pokemon Yellow.sav"],
      alternatePaths: [
        os === "macos"
          ? "Custom save folder shown in mGBA → Settings → Paths"
          : "Custom save folder shown in Tools → Settings → Paths",
      ],
      customFolderTip: "If no .sav sits next to your ROM, check Settings → Paths in mGBA to see your save game directory.",
      saveStateTip: "Ignore .ss0–.ss9 save state files. Save in-game through the Pokémon menu so mGBA writes your .sav file.",
    }),
  },
  {
    id: "delta",
    label: "Delta",
    consoles: ["gb-gbc", "gba", "ds"],
    oses: ["ios"],
    build: (consoleId) => ({
      primaryInstruction: ["Press and hold the game in your library, then tap ", b("Manage Save File → Export Save File"), "."],
      isExportCopy: true,
      exportCopyNote:
        "Export Save File creates a separate copy in the Files app. Changes made in the Save Editor will not appear in Delta until you import that edited file back via Manage Save File → Import Save File.",
      filenameExamples: consoleId === "ds"
        ? ["Pokemon Platinum.dsv", "Pokemon HeartGold.sav"]
        : CONSOLE_DEFAULT_FILENAMES[consoleId],
      alternatePaths: [
        "Save the exported file to On My iPhone (or iPad) → Downloads or iCloud Drive so it is easy to pick in LockeLab",
      ],
      customFolderTip: "You choose the destination folder each time you tap Export Save File in the iOS Files sheet.",
      saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP[consoleId],
    }),
  },
  {
    id: "drastic",
    label: "DraStic",
    consoles: ["ds"],
    oses: ["android"],
    build: () => ({
      primaryInstruction: ["Open ", b("Internal Storage → DraStic → backup"), " and select your ", c(".dsv"), " file."],
      isExportCopy: false,
      filenameExamples: ["Pokemon Platinum.dsv", "Pokemon SoulSilver.dsv"],
      alternatePaths: [
        "Your custom System Directory → backup (configured in DraStic under Options → General → System Directory)",
      ],
      customFolderTip: "On Android 11+, if the default DraStic folder is hidden by scoped storage, check Options → General → System Directory to see where DraStic stores its backup folder.",
      saveStateTip: "Ignore .dss files in the savestates folder. Save inside the Pokémon game menu so DraStic updates your .dsv file in backup.",
    }),
  },
  {
    id: "azahar-citra",
    label: "Azahar / Citra",
    consoles: ["3ds"],
    oses: ["windows", "macos", "linux", "android"],
    build: (_consoleId, os) => {
      if (os === "android") {
        return {
          primaryInstruction: [
            "Open your Azahar or Citra user folder → ",
            c("sdmc/Nintendo 3DS/.../title/<game ID>/data/00000001"),
            " and select ",
            b("main"),
            ".",
          ],
          isExportCopy: false,
          filenameExamples: ["main (no file extension)"],
          alternatePaths: [
            "Internal Storage/citra-emu/sdmc/Nintendo 3DS/...",
            "Internal Storage/Android/data/<emulator package>/files/sdmc/Nintendo 3DS/...",
          ],
          customFolderTip: "Check the User Folder path in Azahar/Citra Settings if you selected a custom directory on internal storage or SD card.",
          saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP["3ds"],
        };
      }
      const altByOs: Record<"windows" | "macos" | "linux", string[]> = {
        windows: [
          "%APPDATA%\\Azahar\\sdmc\\Nintendo 3DS\\...\\data\\00000001\\main",
          "%APPDATA%\\Citra\\sdmc\\Nintendo 3DS\\...\\data\\00000001\\main",
        ],
        macos: [
          "~/Library/Application Support/Azahar/sdmc/Nintendo 3DS/.../data/00000001/main",
          "~/Library/Application Support/Citra/sdmc/Nintendo 3DS/.../data/00000001/main",
        ],
        linux: [
          "~/.local/share/azahar-emu/sdmc/Nintendo 3DS/.../data/00000001/main",
          "~/.local/share/citra-emu/sdmc/Nintendo 3DS/.../data/00000001/main",
        ],
      };
      return {
        primaryInstruction: ["Right-click the game in your library, choose ", b("Open Save Data Location"), ", and select the file named ", b("main"), "."],
        isExportCopy: false,
        filenameExamples: ["main (no file extension)"],
        alternatePaths: altByOs[os as "windows" | "macos" | "linux"],
        customFolderTip: "Right-clicking the game and choosing Open Save Data Location always opens the active save folder even when using a portable or custom User Directory.",
        saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP["3ds"],
      };
    },
  },
  {
    id: "fulldex",
    label: "Pokémon FullDex",
    consoles: ["gba", "ds", "3ds"],
    oses: ["windows", "macos", "linux", "android", "ios"],
    build: (consoleId, os) => {
      if (os === "android") {
        return {
          primaryInstruction: ["Open your FullDex data folder and look inside the ", b("saves"), " folder next to ", c("roms"), "."],
          isExportCopy: false,
          filenameExamples: consoleId === "3ds" ? ["main", "sun.sav"] : ["platinum.sav", "soulsilver.sav", "emerald.sav"],
          alternatePaths: ["Internal Storage/FullDex/saves"],
          customFolderTip: "The saves folder sits right beside the roms folder in whichever directory you chose for FullDex.",
          saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP[consoleId],
        };
      }
      if (os === "ios") {
        return {
          primaryInstruction: ["Open the ", b("Files"), " app, go to ", b("On My iPhone (or iPad) → FullDex"), ", and open ", b("saves"), "."],
          isExportCopy: false,
          filenameExamples: consoleId === "3ds" ? ["main", "sun.sav"] : ["platinum.sav", "soulsilver.sav", "emerald.sav"],
          alternatePaths: ["FullDex/saves next to the roms folder in the Files app"],
          customFolderTip: "Look one level up from your FullDex roms folder if you moved your data directory.",
          saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP[consoleId],
        };
      }
      return {
        primaryInstruction: ["Press ", b("O"), " in the game list, go up one folder, and open ", b("saves"), "."],
        isExportCopy: false,
        filenameExamples: consoleId === "3ds"
          ? ["main (inside the game's 3DS save folder)"]
          : ["platinum.sav", "black2.sav", "soulsilver.sav", "emerald.sav"],
        alternatePaths:
          os === "linux"
            ? ["~/.local/share/pokemon-ds-wide/saves (Linux / Steam Deck)", "saves folder inside your FullDex install directory"]
            : ["saves folder inside your FullDex installation directory (next to roms)"],
        customFolderTip: "Pressing O in the FullDex game list opens your active roms folder even if you moved FullDex to a custom drive; saves is always right beside it.",
        saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP[consoleId],
      };
    },
  },
  {
    id: "pokedaisy",
    label: "PokeDaisy",
    consoles: ["gb-gbc", "gba", "ds", "3ds"],
    oses: ["windows", "linux", "android", "ios"],
    build: (consoleId, os) => {
      const isMobile = os === "android" || os === "ios";
      if (isMobile) {
        return {
          primaryInstruction: ["Press and hold the game in your library, then tap ", b("Export Save"), "."],
          isExportCopy: true,
          exportCopyNote:
            "Export Save creates a separate copy of your save file. To put edits back into PokeDaisy, press and hold the game and tap Load Save.",
          filenameExamples: CONSOLE_DEFAULT_FILENAMES[consoleId],
          alternatePaths:
            os === "android"
              ? ["Settings → Folders → Game Saves (for GB/GBC/GBA/DS direct folder access)", "Android/data/com.pokedaisy.app/files/"]
              : ["Save the exported file to On My iPhone (or iPad) in the Files app"],
          customFolderTip:
            consoleId === "3ds"
              ? "3DS titles in PokeDaisy use internal save paths, so Export Save from the game's library menu is the easiest way to grab your save."
              : "Check Settings → Folders (or an individual game's Save Folder menu) if you linked an external save folder.",
          saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP[consoleId],
        };
      }
      if (consoleId === "3ds") {
        return {
          primaryInstruction: ["Press and hold (or right-click) the game in your library, then select ", b("Export Save"), "."],
          isExportCopy: true,
          exportCopyNote:
            "Export Save creates a separate copy of your 3DS save. To bring edited bytes back into PokeDaisy, choose Load Save from the same game menu.",
          filenameExamples: ["main (no file extension)"],
          alternatePaths: ["3DS titles store saves in internal system paths rather than the global Saves folder"],
          customFolderTip: "Use Export Save on the game entry in your PokeDaisy library to save a copy to any folder you choose.",
          saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP["3ds"],
        };
      }
      return {
        primaryInstruction:
          os === "windows"
            ? ["Check ", b("Settings → Folders"), " for your ", b("Game Saves"), " folder (by default, next to ", c("PokeDaisy.exe"), ")."]
            : ["Check ", b("Settings → Folders"), " for your ", b("Game Saves"), " folder inside your PokeDaisy directory."],
        isExportCopy: false,
        filenameExamples: CONSOLE_DEFAULT_FILENAMES[consoleId],
        alternatePaths: [
          os === "windows" ? "saves folder next to PokeDaisy.exe" : "saves folder inside your PokeDaisy folder",
          "Any external folder added under Settings → Folders → Also Look In (or a game's Save Folder menu)",
        ],
        customFolderTip: "If you linked RetroArch or another emulator's folder, Settings → Folders shows every save directory PokeDaisy checks.",
        saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP[consoleId],
      };
    },
  },
  {
    id: "openemu",
    label: "OpenEmu",
    consoles: ["gb-gbc", "gba", "ds"],
    oses: ["macos"],
    build: (consoleId) => {
      const coreHint =
        consoleId === "gb-gbc"
          ? "Gambatte/Battery Saves"
          : consoleId === "gba"
            ? "mGBA/Battery Saves (or VisualBoyAdvance/Battery Saves)"
            : "DeSmuME/Battery Saves";
      return {
        primaryInstruction: [
          "In Finder, press ",
          b("Shift+Cmd+G"),
          ", open ",
          c("~/Library/Application Support/OpenEmu"),
          ", and open your core’s ",
          b("Battery Saves"),
          " folder.",
        ],
        isExportCopy: false,
        filenameExamples: CONSOLE_DEFAULT_FILENAMES[consoleId],
        alternatePaths: [`~/Library/Application Support/OpenEmu/${coreHint}`],
        customFolderTip: "The user Library folder is hidden by default on macOS — Shift+Cmd+G in Finder jumps straight into it without changing Finder settings.",
        saveStateTip: "Avoid the Save States folder — only files inside Battery Saves are full in-game saves.",
      };
    },
  },
  {
    id: "sameboy",
    label: "SameBoy",
    consoles: ["gb-gbc"],
    oses: ["windows", "macos", "linux", "ios"],
    build: (_consoleId, os) => ({
      primaryInstruction:
        os === "ios"
          ? ["Open the ", b("Files"), " app → ", b("On My iPhone (or iPad) → SameBoy"), " and select your ", c(".sav"), " file."]
          : ["Open the folder containing your ", c(".gb"), " or ", c(".gbc"), " ROM and select the matching ", c(".sav"), " file next to it."],
      isExportCopy: false,
      filenameExamples: ["Pokemon Crystal.sav", "Pokemon Yellow.sav"],
      alternatePaths: [
        os === "ios"
          ? "iCloud Drive → SameBoy if you store ROMs in iCloud"
          : "If you run SameBoy inside RetroArch instead of standalone, check RetroArch's saves folder for a .srm file",
      ],
      customFolderTip: "Standalone SameBoy always writes the .sav file beside the ROM as long as that folder is writable.",
      saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP["gb-gbc"],
    }),
  },
  {
    id: "bgb",
    label: "BGB",
    consoles: ["gb-gbc"],
    oses: ["windows"],
    build: () => ({
      primaryInstruction: ["Open the folder containing your ", c(".gb"), " or ", c(".gbc"), " ROM and select the matching ", c(".sav"), " file next to it."],
      isExportCopy: false,
      filenameExamples: ["Pokemon Red.sav", "Pokemon Gold.sav"],
      alternatePaths: ["Custom single save directory if configured under Options → Misc"],
      customFolderTip: "If no .sav file appears next to your ROM, check Options → Misc to see whether a single save folder is set.",
      saveStateTip: "Ignore .sn1–.sn9 save states. Save inside the Pokémon game menu so BGB writes the .sav file.",
    }),
  },
  {
    id: "pizzaboy",
    label: "Pizza Boy",
    consoles: ["gb-gbc", "gba"],
    oses: ["android"],
    build: (consoleId) => ({
      primaryInstruction: ["Load your game, then open ", b("Menu (⋮) → Advanced → Save files → Export current save file"), "."],
      isExportCopy: true,
      exportCopyNote:
        "Exporting writes a separate .sav copy to the folder you pick. To bring edited saves back into Pizza Boy, use Menu (⋮) → Advanced → Import .sav.",
      filenameExamples: CONSOLE_DEFAULT_FILENAMES[consoleId],
      alternatePaths: ["Your custom save folder if you changed the save path in Pizza Boy Settings"],
      customFolderTip: "Save the exported .sav file into Downloads or your ROMs folder so your browser can pick it easily.",
      saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP[consoleId],
    }),
  },
  {
    id: "myboy",
    label: "My Boy! / My Old Boy!",
    consoles: ["gb-gbc", "gba"],
    oses: ["android"],
    build: (consoleId) => ({
      primaryInstruction:
        consoleId === "gba"
          ? ["Open ", b("Internal Storage → MyBoy → save"), " and select your ", c(".sav"), " file."]
          : ["Open ", b("Internal Storage → MyOldBoy → save"), " and select your ", c(".sav"), " file."],
      isExportCopy: false,
      filenameExamples: CONSOLE_DEFAULT_FILENAMES[consoleId],
      alternatePaths: [
        consoleId === "gba"
          ? "Internal Storage/Android/data/com.fastemulator.gba/files/save (Android 11+)"
          : "Internal Storage/Android/data/com.fastemulator.gbc/files/save (Android 11+)",
        "Google Drive sync folder if enabled in My Boy! Settings",
      ],
      customFolderTip: "On Android 11+, scoped storage may place saves under Android/data; enabling Google Drive sync in Settings or using a file manager like ZArchiver makes them easy to grab.",
      saveStateTip: "Ignore .st0–.st9 save states. Save inside the Pokémon game menu so My Boy! writes the .sav file.",
    }),
  },
  {
    id: "retroarch",
    label: "RetroArch",
    consoles: ["gb-gbc", "gba", "ds", "3ds"],
    oses: ["windows", "macos", "linux", "android", "ios"],
    build: (consoleId, os) => {
      if (os === "ios") {
        return {
          primaryInstruction: ["Open the ", b("Files"), " app → ", b("On My iPhone (or iPad) → RetroArch → RetroArch → saves"), " and select your ", c(".srm"), " file."],
          isExportCopy: false,
          filenameExamples: consoleId === "3ds" ? ["main (inside the core's sdmc folder)"] : ["Pokemon Emerald.srm", "Pokemon Platinum.srm"],
          alternatePaths: ["Subfolders named after the core inside RetroArch/saves/ (for example saves/mGBA/ or saves/melonDS/)"],
          customFolderTip: "Check Settings → Directory → Save Files in RetroArch if you changed the default saves directory.",
          saveStateTip: "Ignore .state files. Save in-game and close content (or wait for RetroArch's SaveRAM autosave) so the .srm file updates on disk.",
        };
      }
      const defaultPathByOs: Record<"windows" | "macos" | "linux" | "android", string> = {
        windows: "C:\\RetroArch-Win64\\saves\\ (or your Steam RetroArch\\saves\\ folder)",
        macos: "~/Library/Application Support/RetroArch/saves/",
        linux: "~/.config/retroarch/saves/",
        android: "Internal Storage/RetroArch/saves/ (or Android/data/com.retroarch/files/saves/)",
      };
      return {
        primaryInstruction:
          consoleId === "3ds"
            ? ["Check ", b("Settings → Directory → Save Files"), " and look inside your 3DS core’s ", c("sdmc"), " folder for ", b("main"), "."]
            : ["Check ", b("Settings → Directory → Save Files"), " to find the folder holding your ", c(".srm"), " or ", c(".sav"), " file."],
        isExportCopy: false,
        filenameExamples: consoleId === "3ds" ? ["main (no file extension)"] : ["Pokemon Emerald.srm", "Pokemon Platinum.dsv", "Pokemon Platinum.srm"],
        alternatePaths: [
          defaultPathByOs[os as "windows" | "macos" | "linux" | "android"],
          "A subfolder named after the core inside saves/ (such as saves/mGBA/ or saves/DeSmuME/)",
          "Next to your ROM if Settings → Saving → Write Saves to Content Directory is enabled",
        ],
        customFolderTip: "RetroArch often creates a core subfolder inside saves/ — check inside it if the top-level saves folder looks empty.",
        saveStateTip: "Ignore .state files. Save in-game and close content (or wait for SaveRAM autosave) so RetroArch flushes your .srm file.",
      };
    },
  },
  {
    id: "switch-emu",
    label: "Ryujinx / Eden / Yuzu",
    consoles: ["switch"],
    oses: ["windows", "macos", "linux"],
    build: () => ({
      primaryInstruction: ["Right-click the game in your emulator library, choose ", b("Open User Save Directory"), " (or ", b("Open Save Data Location"), "), and select ", b("main"), " (or ", c("SaveData.bin"), " for BDSP)."],
      isExportCopy: false,
      filenameExamples: CONSOLE_DEFAULT_FILENAMES.switch,
      alternatePaths: ["On modded Switch hardware, export your decrypted save with JKSV and pick main or SaveData.bin"],
      customFolderTip: "Right-clicking the title in your emulator's game list always jumps straight to the active profile's save folder.",
      saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP.switch,
    }),
  },
];

// Explicit priority order per console + OS so the most common setup (e.g. DeSmuME on Windows) appears first.
const EMULATOR_PRIORITY: Partial<Record<`${SaveConsole}:${GuideOs}`, readonly string[]>> = {
  "ds:windows": ["desmume", "melonds", "fulldex", "pokedaisy", "retroarch"],
  "ds:macos": ["desmume", "melonds", "openemu", "fulldex", "retroarch"],
  "ds:linux": ["melonds", "desmume", "fulldex", "pokedaisy", "retroarch"],
  "ds:ios": ["delta", "pokedaisy", "fulldex", "retroarch"],
  "ds:android": ["drastic", "pokedaisy", "melonds", "fulldex", "retroarch"],
  "gba:windows": ["mgba", "fulldex", "pokedaisy", "retroarch"],
  "gba:macos": ["mgba", "openemu", "fulldex", "retroarch"],
  "gba:linux": ["mgba", "fulldex", "pokedaisy", "retroarch"],
  "gba:ios": ["delta", "pokedaisy", "fulldex", "retroarch"],
  "gba:android": ["pokedaisy", "pizzaboy", "myboy", "fulldex", "retroarch"],
  "gb-gbc:windows": ["mgba", "bgb", "sameboy", "pokedaisy", "retroarch"],
  "gb-gbc:macos": ["sameboy", "mgba", "openemu", "retroarch"],
  "gb-gbc:linux": ["mgba", "sameboy", "pokedaisy", "retroarch"],
  "gb-gbc:ios": ["delta", "pokedaisy", "sameboy", "retroarch"],
  "gb-gbc:android": ["pokedaisy", "pizzaboy", "myboy", "retroarch"],
  "3ds:windows": ["azahar-citra", "fulldex", "pokedaisy", "retroarch"],
  "3ds:macos": ["azahar-citra", "fulldex", "retroarch"],
  "3ds:linux": ["azahar-citra", "fulldex", "pokedaisy", "retroarch"],
  "3ds:android": ["azahar-citra", "pokedaisy", "fulldex", "retroarch"],
  "3ds:ios": ["pokedaisy", "fulldex", "retroarch"],
};

export const FALLBACK_EMULATOR_ID = "other";

export function getEmulatorsForGuide(consoleId: SaveConsole, os: GuideOs): EmulatorOption[] {
  const matching = EMULATOR_SPECS.filter(
    (spec) => spec.consoles.includes(consoleId) && spec.oses.includes(os),
  );
  const priority = EMULATOR_PRIORITY[`${consoleId}:${os}`];
  const sorted = [...matching].sort((a, bSpec) => {
    const ia = priority ? priority.indexOf(a.id) : -1;
    const ib = priority ? priority.indexOf(bSpec.id) : -1;
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.label.localeCompare(bSpec.label);
  });
  return [
    ...sorted.map((spec) => ({ id: spec.id, label: spec.label })),
    { id: FALLBACK_EMULATOR_ID, label: "Other emulator", isFallback: true },
  ];
}

function buildFallbackGuideEntry(consoleId: SaveConsole, os: GuideOs): EmulatorGuideEntry {
  const instructionByConsole: Record<SaveConsole, readonly GuideTextSegment[]> = {
    "gb-gbc": ["Check the folder next to your ROM or your emulator’s ", b("Saves / Battery"), " folder for a ", c(".sav"), " or ", c(".srm"), " file matching your game name."],
    gba: ["Check the folder next to your ROM or your emulator’s ", b("Saves / Battery"), " folder for a ", c(".sav"), " or ", c(".srm"), " file matching your game name."],
    ds: ["Check your emulator’s ", b("Battery / Saves"), " folder (or next to your ", c(".nds"), " ROM) for a ", c(".dsv"), ", ", c(".sav"), ", or ", c(".srm"), " file."],
    "3ds": ["Open your emulator’s ", b("Save Data / Export Save"), " option and choose the decrypted file named ", b("main"), "."],
    switch: ["Open your emulator’s ", b("Save Directory"), " (or export via ", b("JKSV"), " on console) and choose ", b("main"), " (or ", c("SaveData.bin"), " for BDSP)."],
  };

  const searchHint =
    os === "windows"
      ? "Search your drive in File Explorer for *.sav, *.dsv, or *.srm (or 'main' for 3DS) sorted by Date modified."
      : os === "macos"
        ? "Search in Finder or check ~/Library/Application Support/<EmulatorName> for Battery Saves or Saves."
        : os === "linux"
          ? "Check ~/.config/<emulator>, ~/.local/share/<emulator>, or next to your ROM file."
          : os === "ios"
            ? "Check the Files app under On My iPhone (or iPad) for your emulator's folder, or look for an Export Save option inside the app."
            : "Check Internal Storage for your emulator's folder (backup, save, or saves), or look for an Export Save option in the app's menu.";

  return {
    emulatorId: FALLBACK_EMULATOR_ID,
    emulatorLabel: "Other emulator",
    os,
    consoleId,
    primaryInstruction: instructionByConsole[consoleId],
    isExportCopy: false,
    exportCopyNote:
      "If your emulator has an Export Save option instead of direct folder access, that exported file is a separate copy — re-import it into your emulator if you edit it.",
    filenameExamples: CONSOLE_DEFAULT_FILENAMES[consoleId],
    alternatePaths: [searchHint],
    customFolderTip: "Open your emulator's Settings / Path Settings / Directories menu to view its active save folder without changing it.",
    saveStateTip: CONSOLE_DEFAULT_SAVE_STATE_TIP[consoleId],
  };
}

export function getEmulatorGuideEntry(
  emulatorId: string,
  consoleId: SaveConsole,
  os: GuideOs,
): EmulatorGuideEntry {
  const spec = EMULATOR_SPECS.find(
    (item) => item.id === emulatorId && item.consoles.includes(consoleId) && item.oses.includes(os),
  );
  if (!spec) return buildFallbackGuideEntry(consoleId, os);
  return {
    emulatorId: spec.id,
    emulatorLabel: spec.label,
    os,
    consoleId,
    ...spec.build(consoleId, os),
  };
}
