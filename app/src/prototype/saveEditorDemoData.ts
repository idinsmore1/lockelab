/**
 * THROWAWAY PROTOTYPE — Wayfinder #55 (Save Editor Workspace)
 * In-memory Platinum Gen 4 save fixture and safety scenarios so all 4 variants
 * (Original, A · Lab Ledger, B · Surgical Workbench, C · Compact Box Board)
 * render immediately with real sprites, moves, items, badges, and live edits
 * across all 3 viewports without dropping a .sav file.
 */
import type { GameBundle, StatSpread } from "../types/bundle";
import type { StatKey } from "../data/stats";
import { NATURE_INDEX_TO_SLUG } from "../data/save/tables/text";
import { titleCaseSlug } from "../data/format";

export type SaveSafetyScenario = "normal" | "mismatch" | "rollback" | "readonly";

export interface DemoSavePokemon {
  slotKey: string;
  container: "party" | "box" | "grave";
  boxIndex: number;
  boxName: string;
  speciesSlug: string;
  speciesNationalId: number;
  nickname: string;
  level: number;
  edgedToNextLevel?: boolean;
  natureIndex: number;
  heldItemSlug: string;
  abilitySlug: string;
  friendship: number;
  shiny: boolean;
  pid: number;
  otid: number;
  moves: [string, string, string, string];
  ivs: StatSpread;
  evs: StatSpread;
}

export interface DemoBagItem {
  slug: string;
  name: string;
  qty: number;
  maxQty: number;
  readOnlyReason?: string;
}

export interface DemoBagPocket {
  id: string;
  label: string;
  capacity: number;
  canInsertNew: boolean;
  readOnlyReason?: string;
  items: DemoBagItem[];
}

export interface DemoTrainerState {
  name: string;
  maxNameLength: number;
  trainerId: number;
  secretId: number;
  money: number;
  maxMoney: number;
  coins: number;
  maxCoins: number;
  badges: boolean[];
}

export interface DemoSaveState {
  fileName: string;
  byteLength: number;
  gameHintLabel: string;
  pokemon: DemoSavePokemon[];
  pockets: DemoBagPocket[];
  trainer: DemoTrainerState;
}

export const DEMO_SAFETY_SCENARIOS: ReadonlyArray<{
  id: SaveSafetyScenario;
  label: string;
  shortLabel: string;
  summary: string;
}> = [
  {
    id: "normal",
    label: "Verified Writable",
    shortLabel: "Normal",
    summary: "Checksums OK, linked file writable, clean export & sync.",
  },
  {
    id: "mismatch",
    label: "Identity Mismatch (Copy-Only)",
    shortLabel: "Mismatch",
    summary: "Different trainer/game detected — Write Linked & Sync disabled.",
  },
  {
    id: "rollback",
    label: "Rollback & Sync Review",
    shortLabel: "Rollback",
    summary: "Older save signals + ambiguous match + missing Pokémon in Export Preview.",
  },
  {
    id: "readonly",
    label: "Read-Only + Incoming Save",
    shortLabel: "Read-Only",
    summary: "Non-vanilla ROM hack guard + newer active save incoming banner.",
  },
];

export const DEMO_HELD_ITEMS: ReadonlyArray<{ slug: string; name: string }> = [
  { slug: "", name: "None" },
  { slug: "charcoal", name: "Charcoal" },
  { slug: "sharp-beak", name: "Sharp Beak" },
  { slug: "magnet", name: "Magnet" },
  { slug: "leftovers", name: "Leftovers" },
  { slug: "wacan-berry", name: "Wacan Berry" },
  { slug: "sitrus-berry", name: "Sitrus Berry" },
  { slug: "shell-bell", name: "Shell Bell" },
  { slug: "expert-belt", name: "Expert Belt" },
  { slug: "choice-scarf", name: "Choice Scarf" },
  { slug: "life-orb", name: "Life Orb" },
  { slug: "focus-sash", name: "Focus Sash" },
  { slug: "soft-sand", name: "Soft Sand" },
  { slug: "miracle-seed", name: "Miracle Seed" },
  { slug: "mystic-water", name: "Mystic Water" },
];

export const DEMO_BOX_NAMES = ["Box 1", "Box 2", "Box 3", "Grave"] as const;

export const DEMO_EV_BERRIES = [
  { slug: "pomeg-berry", name: "Pomeg Berry" },
  { slug: "kelpsy-berry", name: "Kelpsy Berry" },
  { slug: "qualot-berry", name: "Qualot Berry" },
  { slug: "hondew-berry", name: "Hondew Berry" },
  { slug: "grepa-berry", name: "Grepa Berry" },
  { slug: "tamato-berry", name: "Tamato Berry" },
] as const;

export function createInitialDemoSave(): DemoSaveState {
  return {
    fileName: "pokemon_platinum_hc4.sav",
    byteLength: 524288,
    gameHintLabel: "Gen 4 · Platinum",
    pokemon: [
      // PARTY (6)
      {
        slotKey: "party:0",
        container: "party",
        boxIndex: -1,
        boxName: "Party",
        speciesSlug: "monferno",
        speciesNationalId: 391,
        nickname: "Cinder",
        level: 30,
        natureIndex: 13, // Jolly (+Spe / -SpA)
        heldItemSlug: "charcoal",
        abilitySlug: "blaze",
        friendship: 182,
        shiny: false,
        pid: 0x4b91e20a,
        otid: 48219,
        moves: ["flame-wheel", "mach-punch", "taunt", "close-combat"],
        ivs: { hp: 24, attack: 31, defense: 18, sp_atk: 22, sp_def: 14, speed: 29 },
        evs: { hp: 12, attack: 84, defense: 4, sp_atk: 0, sp_def: 8, speed: 76 },
      },
      {
        slotKey: "party:1",
        container: "party",
        boxIndex: -1,
        boxName: "Party",
        speciesSlug: "staravia",
        speciesNationalId: 397,
        nickname: "Zephyr",
        level: 29,
        natureIndex: 3, // Adamant (+Atk / -SpA)
        heldItemSlug: "sharp-beak",
        abilitySlug: "intimidate",
        friendship: 164,
        shiny: false,
        pid: 0x8f22c191,
        otid: 48219,
        moves: ["wing-attack", "quick-attack", "endeavor", "double-team"],
        ivs: { hp: 19, attack: 28, defense: 15, sp_atk: 8, sp_def: 17, speed: 31 },
        evs: { hp: 8, attack: 68, defense: 12, sp_atk: 0, sp_def: 4, speed: 64 },
      },
      {
        slotKey: "party:2",
        container: "party",
        boxIndex: -1,
        boxName: "Party",
        speciesSlug: "gabite",
        speciesNationalId: 444,
        nickname: "Chomp",
        level: 31,
        natureIndex: 13, // Jolly
        heldItemSlug: "soft-sand",
        abilitySlug: "sand-veil",
        friendship: 140,
        shiny: true,
        pid: 0xa104d7ef,
        otid: 48219,
        moves: ["dragon-rage", "dig", "slash", "sand-tomb"],
        ivs: { hp: 28, attack: 30, defense: 22, sp_atk: 11, sp_def: 19, speed: 31 },
        evs: { hp: 4, attack: 116, defense: 0, sp_atk: 0, sp_def: 0, speed: 124 },
      },
      {
        slotKey: "party:3",
        container: "party",
        boxIndex: -1,
        boxName: "Party",
        speciesSlug: "luxio",
        speciesNationalId: 404,
        nickname: "Volt",
        level: 29,
        natureIndex: 4, // Naughty
        heldItemSlug: "magnet",
        abilitySlug: "intimidate",
        friendship: 155,
        shiny: false,
        pid: 0x33c819b2,
        otid: 48219,
        moves: ["spark", "bite", "swagger", "charge"],
        ivs: { hp: 15, attack: 27, defense: 16, sp_atk: 21, sp_def: 12, speed: 25 },
        evs: { hp: 0, attack: 52, defense: 8, sp_atk: 12, sp_def: 0, speed: 44 },
      },
      {
        slotKey: "party:4",
        container: "party",
        boxIndex: -1,
        boxName: "Party",
        speciesSlug: "shellos",
        speciesNationalId: 422,
        nickname: "Mochi",
        level: 28,
        natureIndex: 5, // Bold
        heldItemSlug: "sitrus-berry",
        abilitySlug: "storm-drain",
        friendship: 132,
        shiny: false,
        pid: 0x19d04e7c,
        otid: 48219,
        moves: ["water-pulse", "mud-bomb", "recover", "rain-dance"],
        ivs: { hp: 31, attack: 9, defense: 29, sp_atk: 24, sp_def: 26, speed: 10 },
        evs: { hp: 96, attack: 0, defense: 64, sp_atk: 16, sp_def: 28, speed: 0 },
      },
      {
        slotKey: "party:5",
        container: "party",
        boxIndex: -1,
        boxName: "Party",
        speciesSlug: "roselia",
        speciesNationalId: 315,
        nickname: "Briar",
        level: 29,
        natureIndex: 11, // Timid
        heldItemSlug: "miracle-seed",
        abilitySlug: "natural-cure",
        friendship: 148,
        shiny: false,
        pid: 0x77b201f3,
        otid: 48219,
        moves: ["magical-leaf", "leech-seed", "toxic-spikes", "stun-spore"],
        ivs: { hp: 20, attack: 6, defense: 19, sp_atk: 30, sp_def: 25, speed: 28 },
        evs: { hp: 0, attack: 0, defense: 4, sp_atk: 88, sp_def: 12, speed: 80 },
      },
      // BOXES (6)
      {
        slotKey: "box:0:0",
        container: "box",
        boxIndex: 0,
        boxName: "Box 1",
        speciesSlug: "gyarados",
        speciesNationalId: 130,
        nickname: "Leviathan",
        level: 28,
        natureIndex: 8, // Impish
        heldItemSlug: "wacan-berry",
        abilitySlug: "intimidate",
        friendship: 110,
        shiny: false,
        pid: 0x22e4a811,
        otid: 48219,
        moves: ["bite", "dragon-rage", "thrash", "splash"],
        ivs: { hp: 26, attack: 29, defense: 24, sp_atk: 8, sp_def: 22, speed: 23 },
        evs: { hp: 20, attack: 44, defense: 16, sp_atk: 0, sp_def: 0, speed: 12 },
      },
      {
        slotKey: "box:0:1",
        container: "box",
        boxIndex: 0,
        boxName: "Box 1",
        speciesSlug: "golbat",
        speciesNationalId: 42,
        nickname: "Vesper",
        level: 25,
        natureIndex: 11, // Timid
        heldItemSlug: "",
        abilitySlug: "inner-focus",
        friendship: 214,
        shiny: false,
        pid: 0x55a910de,
        otid: 48219,
        moves: ["bite", "wing-attack", "confuse-ray", "poison-fang"],
        ivs: { hp: 27, attack: 12, defense: 21, sp_atk: 19, sp_def: 26, speed: 31 },
        evs: { hp: 24, attack: 0, defense: 16, sp_atk: 12, sp_def: 20, speed: 52 },
      },
      {
        slotKey: "box:0:2",
        container: "box",
        boxIndex: 0,
        boxName: "Box 1",
        speciesSlug: "machoke",
        speciesNationalId: 67,
        nickname: "Atlas",
        level: 28,
        natureIndex: 2, // Brave
        heldItemSlug: "",
        abilitySlug: "no-guard",
        friendship: 95,
        shiny: false,
        pid: 0x9c1130ba,
        otid: 48219,
        moves: ["revenge", "karate-chop", "foresight", "seismic-toss"],
        ivs: { hp: 23, attack: 31, defense: 20, sp_atk: 5, sp_def: 16, speed: 9 },
        evs: { hp: 32, attack: 48, defense: 8, sp_atk: 0, sp_def: 0, speed: 0 },
      },
      {
        slotKey: "box:0:3",
        container: "box",
        boxIndex: 0,
        boxName: "Box 1",
        speciesSlug: "bronzor",
        speciesNationalId: 436,
        nickname: "Chime",
        level: 24,
        natureIndex: 20, // Calm
        heldItemSlug: "leftovers",
        abilitySlug: "levitate",
        friendship: 88,
        shiny: false,
        pid: 0x6100fa28,
        otid: 48219,
        moves: ["hypnosis", "confuse-ray", "extrasensory", "gyro-ball"],
        ivs: { hp: 29, attack: 11, defense: 28, sp_atk: 18, sp_def: 31, speed: 4 },
        evs: { hp: 16, attack: 0, defense: 24, sp_atk: 0, sp_def: 24, speed: 0 },
      },
      {
        slotKey: "box:1:0",
        container: "box",
        boxIndex: 1,
        boxName: "Box 2",
        speciesSlug: "eevee",
        speciesNationalId: 133,
        nickname: "Lumen",
        level: 20,
        natureIndex: 15, // Modest
        heldItemSlug: "",
        abilitySlug: "adaptability",
        friendship: 120,
        shiny: false,
        pid: 0x0e4471ab,
        otid: 48219,
        moves: ["quick-attack", "bite", "sand-attack", "helping-hand"],
        ivs: { hp: 25, attack: 10, defense: 22, sp_atk: 31, sp_def: 27, speed: 26 },
        evs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
      },
      {
        slotKey: "box:1:1",
        container: "box",
        boxIndex: 1,
        boxName: "Box 2",
        speciesSlug: "rotom",
        speciesNationalId: 479,
        nickname: "Sparks",
        level: 22,
        natureIndex: 11, // Timid
        heldItemSlug: "",
        abilitySlug: "levitate",
        friendship: 70,
        shiny: false,
        pid: 0x41cd9201,
        otid: 48219,
        moves: ["thunder-shock", "confuse-ray", "uproar", "double-team"],
        ivs: { hp: 18, attack: 4, defense: 21, sp_atk: 29, sp_def: 20, speed: 30 },
        evs: { hp: 0, attack: 0, defense: 0, sp_atk: 12, sp_def: 0, speed: 12 },
      },
      // GRAVE (2)
      {
        slotKey: "box:3:0",
        container: "grave",
        boxIndex: 3,
        boxName: "Grave",
        speciesSlug: "geodude",
        speciesNationalId: 74,
        nickname: "Pebble",
        level: 19,
        natureIndex: 8, // Impish
        heldItemSlug: "",
        abilitySlug: "sturdy",
        friendship: 90,
        shiny: false,
        pid: 0x3b8120aa,
        otid: 48219,
        moves: ["rock-throw", "magnitude", "defense-curl", "self-destruct"],
        ivs: { hp: 14, attack: 26, defense: 29, sp_atk: 4, sp_def: 10, speed: 7 },
        evs: { hp: 8, attack: 20, defense: 16, sp_atk: 0, sp_def: 0, speed: 0 },
      },
      {
        slotKey: "box:3:1",
        container: "grave",
        boxIndex: 3,
        boxName: "Grave",
        speciesSlug: "buizel",
        speciesNationalId: 418,
        nickname: "Jetty",
        level: 23,
        natureIndex: 13, // Jolly
        heldItemSlug: "",
        abilitySlug: "swift-swim",
        friendship: 102,
        shiny: false,
        pid: 0x7109c3d4,
        otid: 48219,
        moves: ["aqua-jet", "pursuit", "swift", "water-gun"],
        ivs: { hp: 17, attack: 24, defense: 12, sp_atk: 15, sp_def: 11, speed: 29 },
        evs: { hp: 0, attack: 28, defense: 0, sp_atk: 0, sp_def: 0, speed: 32 },
      },
    ],
    pockets: [
      {
        id: "items",
        label: "Items",
        capacity: 165,
        canInsertNew: true,
        items: [
          { slug: "max-repel", name: "Max Repel", qty: 14, maxQty: 999 },
          { slug: "escape-rope", name: "Escape Rope", qty: 6, maxQty: 999 },
          { slug: "heart-scale", name: "Heart Scale", qty: 4, maxQty: 999 },
          { slug: "charcoal", name: "Charcoal", qty: 1, maxQty: 999 },
          { slug: "expert-belt", name: "Expert Belt", qty: 1, maxQty: 999 },
          { slug: "shell-bell", name: "Shell Bell", qty: 1, maxQty: 999 },
          { slug: "fire-stone", name: "Fire Stone", qty: 1, maxQty: 999 },
          { slug: "thunder-stone", name: "Thunder Stone", qty: 1, maxQty: 999 },
        ],
      },
      {
        id: "medicine",
        label: "Medicine",
        capacity: 40,
        canInsertNew: true,
        items: [
          { slug: "rare-candy", name: "Rare Candy", qty: 12, maxQty: 999 },
          { slug: "super-potion", name: "Super Potion", qty: 18, maxQty: 999 },
          { slug: "hyper-potion", name: "Hyper Potion", qty: 9, maxQty: 999 },
          { slug: "full-heal", name: "Full Heal", qty: 11, maxQty: 999 },
          { slug: "ether", name: "Ether", qty: 3, maxQty: 999 },
          { slug: "moomoo-milk", name: "Moomoo Milk", qty: 12, maxQty: 999 },
        ],
      },
      {
        id: "balls",
        label: "Poké Balls",
        capacity: 15,
        canInsertNew: true,
        items: [
          { slug: "poke-ball", name: "Poké Ball", qty: 24, maxQty: 999 },
          { slug: "great-ball", name: "Great Ball", qty: 16, maxQty: 999 },
          { slug: "ultra-ball", name: "Ultra Ball", qty: 10, maxQty: 999 },
          { slug: "dusk-ball", name: "Dusk Ball", qty: 14, maxQty: 999 },
          { slug: "quick-ball", name: "Quick Ball", qty: 8, maxQty: 999 },
        ],
      },
      {
        id: "berries",
        label: "Berries",
        capacity: 64,
        canInsertNew: true,
        items: [
          { slug: "sitrus-berry", name: "Sitrus Berry", qty: 10, maxQty: 999 },
          { slug: "lum-berry", name: "Lum Berry", qty: 6, maxQty: 999 },
          { slug: "pecha-berry", name: "Pecha Berry", qty: 8, maxQty: 999 },
          { slug: "cheri-berry", name: "Cheri Berry", qty: 7, maxQty: 999 },
          { slug: "wacan-berry", name: "Wacan Berry", qty: 4, maxQty: 999 },
        ],
      },
      {
        id: "key",
        label: "Key Items",
        capacity: 50,
        canInsertNew: false,
        readOnlyReason: "Key Items control story flags and are locked read-only to prevent softlocks.",
        items: [
          { slug: "bicycle", name: "Bicycle", qty: 1, maxQty: 1, readOnlyReason: "Key item" },
          { slug: "vs-seeker", name: "Vs. Seeker", qty: 1, maxQty: 1, readOnlyReason: "Key item" },
          { slug: "old-rod", name: "Old Rod", qty: 1, maxQty: 1, readOnlyReason: "Key item" },
          { slug: "town-map", name: "Town Map", qty: 1, maxQty: 1, readOnlyReason: "Key item" },
        ],
      },
    ],
    trainer: {
      name: "LUCAS",
      maxNameLength: 7,
      trainerId: 48219,
      secretId: 19042,
      money: 84250,
      maxMoney: 999999,
      coins: 1420,
      maxCoins: 50000,
      badges: [true, true, true, false, false, false, false, false],
    },
  };
}

const NATURE_MOD_STATS: ReadonlyArray<StatKey> = [
  "attack",
  "defense",
  "speed",
  "sp_atk",
  "sp_def",
];

export function getDemoNatureSummary(natureIdx: number): {
  name: string;
  label: string;
  up: StatKey | null;
  down: StatKey | null;
} {
  const slug = NATURE_INDEX_TO_SLUG[natureIdx] ?? "hardy";
  const name = titleCaseSlug(slug);
  const inc = Math.floor(natureIdx / 5);
  const dec = natureIdx % 5;
  if (inc === dec) return { name, label: `${name} (Neutral)`, up: null, down: null };
  const up = NATURE_MOD_STATS[inc] ?? null;
  const down = NATURE_MOD_STATS[dec] ?? null;
  const short: Record<StatKey, string> = {
    hp: "HP",
    attack: "Atk",
    defense: "Def",
    sp_atk: "SpA",
    sp_def: "SpD",
    speed: "Spe",
  };
  return {
    name,
    label: `${name} (+${up ? short[up] : ""}/-${down ? short[down] : ""})`,
    up,
    down,
  };
}

export function sumDemoEvs(evs: StatSpread): number {
  return evs.hp + evs.attack + evs.defense + evs.sp_atk + evs.sp_def + evs.speed;
}

export function computeDemoStat(
  bundle: GameBundle,
  mon: DemoSavePokemon,
  stat: StatKey,
): number | null {
  const base = bundle.pokemon[mon.speciesSlug]?.base_stats;
  if (!base) return null;
  const lv = Math.max(1, Math.min(100, Math.round(mon.level)));
  if (stat === "hp") {
    if (mon.speciesNationalId === 292) return 1;
    return Math.floor(((2 * base.hp + mon.ivs.hp + Math.floor(mon.evs.hp / 4)) * lv) / 100) + lv + 10;
  }
  const raw =
    Math.floor(((2 * base[stat] + mon.ivs[stat] + Math.floor(mon.evs[stat] / 4)) * lv) / 100) + 5;
  const { up, down } = getDemoNatureSummary(mon.natureIndex);
  if (up === stat) return Math.floor(raw * 1.1);
  if (down === stat) return Math.floor(raw * 0.9);
  return raw;
}

export function computeDemoDiffs(initial: DemoSaveState, current: DemoSaveState): string[] {
  const diffs: string[] = [];

  for (let i = 0; i < current.pokemon.length; i++) {
    const a = initial.pokemon[i];
    const b = current.pokemon[i];
    if (!a || !b) continue;
    const label = b.nickname || titleCaseSlug(b.speciesSlug);
    if (a.nickname !== b.nickname) diffs.push(`${label}: Nickname "${a.nickname}" → "${b.nickname}"`);
    if (a.speciesSlug !== b.speciesSlug) {
      diffs.push(`${label}: Evolved ${titleCaseSlug(a.speciesSlug)} → ${titleCaseSlug(b.speciesSlug)}`);
    }
    if (a.level !== b.level || Boolean(a.edgedToNextLevel) !== Boolean(b.edgedToNextLevel)) {
      const edgeNote = b.edgedToNextLevel ? ` (edged: 1 EXP to Lv ${Math.min(100, b.level + 1)})` : "";
      diffs.push(`${label}: Level ${a.level} → ${b.level}${edgeNote}`);
    }
    if (a.natureIndex !== b.natureIndex) {
      diffs.push(`${label}: Nature ${getDemoNatureSummary(a.natureIndex).name} → ${getDemoNatureSummary(b.natureIndex).name}`);
    }
    if (a.heldItemSlug !== b.heldItemSlug) {
      diffs.push(`${label}: Held item ${a.heldItemSlug ? titleCaseSlug(a.heldItemSlug) : "None"} → ${b.heldItemSlug ? titleCaseSlug(b.heldItemSlug) : "None"}`);
    }
    if (a.abilitySlug !== b.abilitySlug) {
      diffs.push(`${label}: Ability ${titleCaseSlug(a.abilitySlug)} → ${titleCaseSlug(b.abilitySlug)}`);
    }
    if (a.friendship !== b.friendship) diffs.push(`${label}: Friendship ${a.friendship} → ${b.friendship}`);
    if (a.shiny !== b.shiny) diffs.push(`${label}: ${b.shiny ? "Marked Shiny ★" : "Removed Shiny"}`);
    if (a.container !== b.container) {
      diffs.push(`${label}: Moved ${a.container} → ${b.container}`);
    }
    for (let m = 0; m < 4; m++) {
      if (a.moves[m] !== b.moves[m]) {
        diffs.push(`${label}: Move ${m + 1} ${a.moves[m] ? titleCaseSlug(a.moves[m]) : "Empty"} → ${b.moves[m] ? titleCaseSlug(b.moves[m]) : "Empty"}`);
      }
    }
    const ivChanged = (Object.keys(a.ivs) as StatKey[]).some((k) => a.ivs[k] !== b.ivs[k]);
    if (ivChanged) diffs.push(`${label}: Updated IV spread`);
    const evChanged = (Object.keys(a.evs) as StatKey[]).some((k) => a.evs[k] !== b.evs[k]);
    if (evChanged) diffs.push(`${label}: EVs ${sumDemoEvs(a.evs)} → ${sumDemoEvs(b.evs)} / 510`);
  }

  for (let p = 0; p < current.pockets.length; p++) {
    const pa = initial.pockets[p];
    const pb = current.pockets[p];
    if (!pa || !pb) continue;
    const origMap = new Map(pa.items.map((it) => [it.slug, it.qty]));
    for (const it of pb.items) {
      const prev = origMap.get(it.slug) ?? 0;
      if (prev !== it.qty) {
        diffs.push(`Bag (${pb.label}): ${it.name} ×${prev} → ×${it.qty}`);
      }
    }
  }

  if (initial.trainer.name !== current.trainer.name) {
    diffs.push(`Trainer: Name "${initial.trainer.name}" → "${current.trainer.name}"`);
  }
  if (initial.trainer.money !== current.trainer.money) {
    diffs.push(`Trainer: Money ₽${initial.trainer.money.toLocaleString()} → ₽${current.trainer.money.toLocaleString()}`);
  }
  if (initial.trainer.coins !== current.trainer.coins) {
    diffs.push(`Trainer: Coins ${initial.trainer.coins.toLocaleString()} → ${current.trainer.coins.toLocaleString()}`);
  }
  const badgeDiffs = current.trainer.badges
    .map((v, i) => (v !== initial.trainer.badges[i] ? `Badge ${i + 1} ${v ? "earned" : "cleared"}` : null))
    .filter(Boolean);
  if (badgeDiffs.length > 0) {
    diffs.push(`Trainer: ${badgeDiffs.join(", ")}`);
  }

  return diffs;
}

export function isMonDirty(initial: DemoSavePokemon, current: DemoSavePokemon): boolean {
  return (
    initial.nickname !== current.nickname ||
    initial.speciesSlug !== current.speciesSlug ||
    initial.level !== current.level ||
    Boolean(initial.edgedToNextLevel) !== Boolean(current.edgedToNextLevel) ||
    initial.natureIndex !== current.natureIndex ||
    initial.heldItemSlug !== current.heldItemSlug ||
    initial.abilitySlug !== current.abilitySlug ||
    initial.friendship !== current.friendship ||
    initial.shiny !== current.shiny ||
    initial.container !== current.container ||
    initial.moves.some((m, i) => m !== current.moves[i]) ||
    (Object.keys(initial.ivs) as StatKey[]).some((k) => initial.ivs[k] !== current.ivs[k]) ||
    (Object.keys(initial.evs) as StatKey[]).some((k) => initial.evs[k] !== current.evs[k])
  );
}
