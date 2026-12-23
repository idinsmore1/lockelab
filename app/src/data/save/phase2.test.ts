import { describe, expect, it } from "vitest";
import {
  createInitialSaveSyncDecisions,
  needsRollbackChoice,
  validateSaveSyncDecisions,
} from "../../components/SaveSyncReviewModal";
import { createNewRun, runReducer } from "../../state/runStore";
import { STARTER_LOCATION_ID, type EncounterRecord, type PersistedRunsV1, type RunState } from "../../types/run";
import { loadTestBundle } from "../testBundle";
import { crc16Ccitt } from "./crypto";
import { parseSaveBuffer } from "./detect";
import { applySaveEdits, inspectSaveBufferForEditor, syncEditedSaveToRun } from "./editor";
import {
  buildSaveEditorCatalogs,
  buildSaveWriteContext,
  getItemIdToSlugMap,
  getMoveIdToSlugMap,
} from "./editorHelpers";
import { belongsInPocket, canHoldItem, itemGame } from "./itemRules";
import { GEN3_MET_LOCATION_TO_SLUG } from "./tables/gen3Locations";
import {
  RENEGADE_PLATINUM_ITEM_OVERRIDES,
  RENEGADE_PLATINUM_MOVE_OVERRIDES,
} from "./tables/renegadePlatinum";
import { GEN5_FOOTER_MAGIC, GEN5_LAYOUTS, gen5FooterOffset, gen5SaveDataSize } from "./gen5";
import { computeGen3SectionChecksum, SECTION_SIZE, SECTIONS_PER_SLOT } from "./gen3";
import { sha256HexSync } from "./hash";
import {
  applySaveSyncDecisions,
  applySaveSyncPlan,
  buildSaveSyncPlan,
  SAVE_PROGRESS_SIGNALS_BY_GEN,
} from "./reconcile";
import type { ParsedSaveFile, ParsedSavePokemon } from "./types";

const platinumBundle = loadTestBundle("platinum");
const renegadePlatinumBundle = loadTestBundle("renegade-platinum");
const yellowBundle = loadTestBundle("yellow");

const ZERO_SPREAD = { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 };

function makeMon(overrides: Partial<ParsedSavePokemon>): ParsedSavePokemon {
  return {
    saveIdentity: "g4:00001001:54321",
    speciesNationalId: 396, // Starly
    formIndex: 0,
    nickname: "",
    level: 10,
    exp: 800,
    abilityId: 51, // keen-eye
    abilitySlot: 0,
    natureIndex: 3, // adamant
    heldItemId: 0,
    moveIds: [33, 17], // tackle, wing-attack
    ivs: { ...ZERO_SPREAD },
    evs: { ...ZERO_SPREAD },
    metLocationId: 17, // sinnoh-route-202
    isEgg: false,
    isParty: true,
    partySlot: 0,
    ...overrides,
  };
}

function makeSave(overrides: Partial<ParsedSaveFile> = {}): ParsedSaveFile {
  return {
    generation: 4,
    gameHint: "platinum",
    gameHintLabel: "Gen 4 · Platinum",
    locationTable: "gen4",
    trainerName: "Dawn",
    trainerId: 54321,
    secretId: 12345,
    badgeCount: 2,
    saveCounter: 10,
    playtimeSeconds: 3600,
    pcBoxesComplete: true,
    party: [],
    boxes: [],
    boxMeta: [
      { index: 0, name: "Box 1" },
      { index: 1, name: "Box 2" },
    ],
    fileName: "platinum.dsv",
    ...overrides,
  };
}

function makeEncounter(overrides: Partial<EncounterRecord> & { locationId: string }): EncounterRecord {
  return {
    outcome: "caught",
    pokemonSlug: "starly",
    nickname: "",
    level: 5,
    status: "party",
    deathNote: "",
    caughtAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function encodeGen12Ascii(str: string, maxLen: number): Uint8Array {
  const out = new Uint8Array(maxLen).fill(0x50);
  for (let i = 0; i < Math.min(str.length, maxLen); i += 1) {
    const ch = str.charCodeAt(i);
    if (ch >= 65 && ch <= 90) out[i] = 0x80 + (ch - 65);
    else if (ch >= 97 && ch <= 122) out[i] = 0xa0 + (ch - 97);
    else if (ch === 32) out[i] = 0x7f;
  }
  return out;
}

function buildGen1SaveWithPlaytimeAndCollision(hours: number, minutes: number, seconds: number): ArrayBuffer {
  const bytes = new Uint8Array(0x8000);
  const view = new DataView(bytes.buffer);
  bytes.set(encodeGen12Ascii("ASH", 11), 0x2598);
  bytes[0x2602] = 0b00000011; // 2 badges
  view.setUint16(0x2605, 13579, false);
  bytes[0x29c3] = 0x54; // Yellow Pikachu starter
  // Playtime at 0x2CED
  bytes[0x2ced] = hours;
  bytes[0x2cee] = 0;
  bytes[0x2cef] = minutes;
  bytes[0x2cf0] = seconds;

  // Party at 0x2F2C: 2 Pidgeys with identical OTID (13579), identical DVs (0x7777), and identical OT ("ASH")!
  const pOff = 0x2f2c;
  bytes[pOff] = 2;
  bytes[pOff + 1] = 0x24; // Pidgey
  bytes[pOff + 2] = 0x24; // Pidgey
  bytes[pOff + 3] = 0xff;
  const entries = pOff + 8;
  for (let slot = 0; slot < 2; slot += 1) {
    const eOff = entries + slot * 44;
    bytes[eOff + 0x00] = 0x24; // Pidgey
    bytes[eOff + 0x08] = 16; // Gust
    view.setUint16(eOff + 0x0c, 13579, false);
    view.setUint16(eOff + 0x1b, 0x7777, false); // Identical DVs -> Gen 1 identity collision!
    bytes[eOff + 0x21] = 8 + slot * 4;
  }
  const otStart = entries + 6 * 44;
  const nickStart = otStart + 6 * 11;
  bytes.set(encodeGen12Ascii("ASH", 11), otStart);
  bytes.set(encodeGen12Ascii("ASH", 11), otStart + 11);
  bytes.set(encodeGen12Ascii("GUSTY", 11), nickStart);
  bytes.set(encodeGen12Ascii("WINGY", 11), nickStart + 11);

  let sum = 0;
  for (let i = 0x2598; i < 0x3523; i += 1) sum = (sum + bytes[i]) & 0xff;
  bytes[0x3523] = (~sum) & 0xff;
  return bytes.buffer;
}

function buildGen4PlatinumWithSignals(params: {
  saveCounter: number;
  hours: number;
  minutes: number;
  seconds: number;
  secretId: number;
}): ArrayBuffer {
  const bytes = new Uint8Array(0x80000);
  const view = new DataView(bytes.buffer);
  view.setUint16(0x0078, 54321, true); // TID
  view.setUint16(0x007a, params.secretId, true); // SID
  view.setUint16(0x008a, params.hours, true); // Playtime hours (trainerIdOffset 0x78 + 0x12)
  view.setUint8(0x008c, params.minutes);
  view.setUint8(0x008d, params.seconds);
  view.setUint8(0x0082, 0b00000111); // 3 badges
  // General block footer (size 0xCF2C, footer 20 bytes: global, blockCounter, size, signature, blockID, crc)
  const genDataLen = 0xcf2c - 20;
  view.setUint32(genDataLen + 0x00, params.saveCounter, true);
  view.setUint32(genDataLen + 0x04, params.saveCounter, true);
  view.setUint32(genDataLen + 0x08, 0xcf2c, true);
  view.setUint32(genDataLen + 0x0c, 0x20060623, true);
  view.setUint8(genDataLen + 0x10, 0);
  view.setUint16(0xcf2c - 2, crc16Ccitt(bytes, 0, genDataLen), true);

  // Storage block at 0xCF2C (size 0x121E4, footer 20 bytes)
  const storOff = 0xcf2c;
  const storDataLen = 0x121e4 - 20;
  view.setUint32(storOff + storDataLen + 0x00, params.saveCounter, true);
  view.setUint32(storOff + storDataLen + 0x04, params.saveCounter, true);
  view.setUint32(storOff + storDataLen + 0x08, 0x121e4, true);
  view.setUint32(storOff + storDataLen + 0x0c, 0x20060623, true);
  view.setUint8(storOff + storDataLen + 0x10, 1);
  view.setUint16(storOff + 0x121e4 - 2, crc16Ccitt(bytes, storOff, storDataLen), true);
  return bytes.buffer;
}

describe("Phase 2 save signal extraction & documentation", () => {
  it("documents readable signals across all generations 1–9", () => {
    for (const gen of [1, 2, 3, 4, 5, 6, 7, 8, 9] as const) {
      expect(SAVE_PROGRESS_SIGNALS_BY_GEN[gen].generation).toBe(gen);
      expect(SAVE_PROGRESS_SIGNALS_BY_GEN[gen].notes.length).toBeGreaterThan(10);
    }
    expect(SAVE_PROGRESS_SIGNALS_BY_GEN[3].saveCounter).toBe(true);
    expect(SAVE_PROGRESS_SIGNALS_BY_GEN[4].saveCounter).toBe(true);
    expect(SAVE_PROGRESS_SIGNALS_BY_GEN[1].identityCollisionRisk).toBe("high-no-pid");
    expect(SAVE_PROGRESS_SIGNALS_BY_GEN[2].identityCollisionRisk).toBe("high-no-pid");
  });

  it("parses Gen 1 INT playtime and Gen 4 saveCounter, secretId, and playtime", () => {
    const g1 = parseSaveBuffer(buildGen1SaveWithPlaytimeAndCollision(12, 34, 56), "yellow.sav");
    expect(g1.playtimeSeconds).toBe(12 * 3600 + 34 * 60 + 56);
    expect(g1.saveCounter).toBeNull();
    expect(g1.pcBoxesComplete).toBe(true);
    // Two colliding Gen 1 Pokémon share the same base ID with :2 suffix on the second
    expect(g1.party).toHaveLength(2);
    expect(g1.party[1].saveIdentity).toBe(`${g1.party[0].saveIdentity}:2`);

    const g4 = parseSaveBuffer(
      buildGen4PlatinumWithSignals({ saveCounter: 42, hours: 18, minutes: 5, seconds: 9, secretId: 61234 }),
      "platinum.sav",
    );
    expect(g4.saveCounter).toBe(42);
    expect(g4.secretId).toBe(61234);
    expect(g4.playtimeSeconds).toBe(18 * 3600 + 5 * 60 + 9);
    expect(g4.pcBoxesComplete).toBe(true);
  });
});

describe("Phase 2 field locks (base game & ROM hack) + persistence across evolutions & editor writes", () => {
  it("protects manually corrected ability while updating unlocked level & moves, then resumes updating after unlock (Platinum & Renegade Platinum)", () => {
    for (const [gameId, bundle] of [
      ["platinum", platinumBundle],
      ["renegade-platinum", renegadePlatinumBundle],
    ] as const) {
      let persisted: PersistedRunsV1 = { version: 1, activeRunId: null, runs: [] };
      const initialRun = createNewRun(gameId, `${gameId} run`, ["first-encounter"]);
      persisted = runReducer(persisted, { type: "CREATE_RUN", run: initialRun });

      // 1. Initial save sync (imports Starly Lv. 10 with Keen Eye and Tackle/Wing Attack; creates NO locks)
      const save1 = makeSave({
        saveCounter: 10,
        playtimeSeconds: 3600,
        party: [makeMon({ saveIdentity: "g4:aaaa0001:54321", level: 10, abilityId: 51, moveIds: [33, 17] })],
      });
      const plan1 = buildSaveSyncPlan(save1, bundle, persisted.runs[0], {
        syncBadges: false,
        includeBoxes: true,
        graveBoxIndex: null,
        fingerprint: { hash: "1".repeat(64), byteLength: 524288 },
      });
      const synced1 = applySaveSyncPlan(persisted.runs[0], plan1, { fingerprint: { hash: "1".repeat(64), byteLength: 524288 } }, bundle);
      persisted = runReducer(persisted, { type: "SYNC_FROM_SAVE", updatedRun: synced1, summaryLabel: "Sync 1" });

      const afterSync1 = persisted.runs[0].encounters["sinnoh-route-202"];
      expect(afterSync1.ability).toBe("keen-eye");
      expect(afterSync1.lockedFields).toBeUndefined(); // Imports never create tracker locks!

      // 2. Player manually corrects ability in tracker -> auto-locks ability only
      persisted = runReducer(persisted, {
        type: "UPSERT_ENCOUNTER",
        record: { ...afterSync1, ability: "intimidate" },
      });
      const afterManual = persisted.runs[0].encounters["sinnoh-route-202"];
      expect(afterManual.ability).toBe("intimidate");
      expect(afterManual.lockedFields).toEqual({ ability: true });

      // 3. Import newer save where Starly evolved to Staravia Lv. 18 with new moves & Keen Eye in save
      const save2 = makeSave({
        saveCounter: 14,
        playtimeSeconds: 5400,
        party: [makeMon({
          saveIdentity: "g4:aaaa0001:54321",
          speciesNationalId: 397, // Staravia
          level: 18,
          abilityId: 51, // keen-eye in save
          moveIds: [33, 17, 98, 283], // tackle, wing-attack, quick-attack, endeavor
        })],
      });
      const plan2 = buildSaveSyncPlan(save2, bundle, persisted.runs[0], {
        syncBadges: false,
        includeBoxes: true,
        graveBoxIndex: null,
        fingerprint: { hash: "2".repeat(64), byteLength: 524288 },
      });
      expect(plan2.lockedFieldsPreservedCount).toBe(1);
      expect(plan2.items[0].lockedFieldsPreserved).toEqual(["ability"]);
      const synced2 = applySaveSyncPlan(persisted.runs[0], plan2, { fingerprint: { hash: "2".repeat(64), byteLength: 524288 } }, bundle);
      persisted = runReducer(persisted, { type: "SYNC_FROM_SAVE", updatedRun: synced2, summaryLabel: "Sync 2" });

      const afterSync2 = persisted.runs[0].encounters["sinnoh-route-202"];
      expect(afterSync2.pokemonSlug).toBe("staravia"); // Evolution updated!
      expect(afterSync2.level).toBe(18); // Unlocked level updated!
      expect(afterSync2.moves).toContain("quick-attack"); // Unlocked moves updated!
      expect(afterSync2.ability).toBe("intimidate"); // Locked ability stayed fixed!
      expect(afterSync2.lockedFields).toEqual({ ability: true }); // Lock stayed attached through evolution!
      expect(afterSync2.encounterId).toBe(afterSync1.encounterId); // Stable encounter ID preserved!

      // 4. Player unlocks ability -> next import updates ability from the save
      persisted = runReducer(persisted, {
        type: "SET_ENCOUNTER_FIELD_LOCK",
        locationId: "sinnoh-route-202",
        field: "ability",
        locked: false,
      });
      expect(persisted.runs[0].encounters["sinnoh-route-202"].lockedFields).toBeUndefined();

      const save3 = makeSave({
        saveCounter: 16,
        playtimeSeconds: 6000,
        party: [makeMon({
          saveIdentity: "g4:aaaa0001:54321",
          speciesNationalId: 397,
          level: 19,
          abilityId: 22, // intimidate -> let's use keen-eye (51) so it changes from intimidate
          moveIds: [33, 17, 98, 283],
        })],
      });
      save3.party[0].abilityId = 51; // keen-eye
      const plan3 = buildSaveSyncPlan(save3, bundle, persisted.runs[0], {
        syncBadges: false,
        includeBoxes: true,
        graveBoxIndex: null,
        fingerprint: { hash: "3".repeat(64), byteLength: 524288 },
      });
      expect(plan3.lockedFieldsPreservedCount).toBe(0);
      const synced3 = applySaveSyncPlan(persisted.runs[0], plan3, { fingerprint: { hash: "3".repeat(64), byteLength: 524288 } }, bundle);
      expect(synced3.encounters["sinnoh-route-202"].ability).toBe("keen-eye");
      expect(synced3.encounters["sinnoh-route-202"].level).toBe(19);
    }
  });

  it("keeps manual field locks and confirmed matches tied through save editor PID/identity changes without creating new locks", () => {
    const rawBuf = new Uint8Array(0x20000);
    // Build a minimal valid Gen 3 save via existing helper pattern (Emerald, 1 party Treecko)
    const view = new DataView(rawBuf.buffer);
    const secLens = [3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000];
    rawBuf[0] = 0xc7; rawBuf[1] = 0xd5; rawBuf[2] = 0xed; rawBuf[3] = 0xff; // May
    view.setUint16(0x000a, 12345, true);
    view.setUint32(0x00ac, 0x12345678, true);
    rawBuf[0x0891] = 0xff;
    // Section 1: 1 party mon (Treecko)
    const sec1 = 0x1000;
    view.setUint32(sec1 + 0x0234, 1, true);
    const monOff = sec1 + 0x0238;
    const pid = 0x00000003;
    const otid = 12345;
    view.setUint32(monOff + 0x00, pid, true);
    view.setUint32(monOff + 0x04, otid, true);
    rawBuf[monOff + 0x08] = 0xc1; rawBuf[monOff + 0x09] = 0xff;
    rawBuf[monOff + 0x54] = 10;
    const plain = new Uint8Array(48);
    const pView = new DataView(plain.buffer);
    // pid % 24 = 3 -> order [0, 2, 3, 1]: G@0, E@12, M@24, A@36
    pView.setUint16(0, 277, true); // Treecko
    pView.setUint32(4, 1000, true);
    pView.setUint16(36, 1, true); // Pound
    pView.setUint32(28, 0, true);
    let csum = 0;
    for (let i = 0; i < 48; i += 2) csum = (csum + pView.getUint16(i, true)) & 0xffff;
    view.setUint16(monOff + 0x1c, csum, true);
    const key = (pid ^ otid) >>> 0;
    for (let i = 0; i < 48; i += 4) view.setUint32(monOff + 0x20 + i, (pView.getUint32(i, true) ^ key) >>> 0, true);
    for (let s = 0; s < 14; s += 1) {
      const off = s * 0x1000;
      let sum = 0;
      for (let i = 0; i < secLens[s]; i += 4) sum = (sum + view.getUint32(off + i, true)) >>> 0;
      view.setUint16(off + 0xff4, s, true);
      view.setUint16(off + 0xff6, ((sum & 0xffff) + (sum >>> 16)) & 0xffff, true);
      view.setUint32(off + 0xff8, 0x08012025, true);
      view.setUint32(off + 0xffc, 5, true);
    }

    const snap = inspectSaveBufferForEditor(rawBuf, "emerald.sav");
    let run = createNewRun("emerald", "Emerald", ["first-encounter"]);
    run = applySaveSyncPlan(run, buildSaveSyncPlan(snap.parsed, platinumBundle, run), undefined, platinumBundle);
    const starter = run.encounters[STARTER_LOCATION_ID]!;
    const oldIdentity = starter.saveIdentity!;
    const stableId = starter.encounterId!;

    // Lock nickname manually and record a confirmed match under oldIdentity
    run = {
      ...run,
      encounters: {
        ...run.encounters,
        [STARTER_LOCATION_ID]: { ...starter, nickname: "CustomNick", lockedFields: { nickname: true } },
      },
      confirmedSaveMatches: {
        [oldIdentity]: { saveIdentity: oldIdentity, encounterId: stableId, pokemonSlug: "treecko", confirmedAt: "2026-01-01T00:00:00.000Z" },
      },
    };

    // Edit nature + nickname + level in Save Editor (nature change changes Gen 3 PID -> identityRemap!)
    const writeRes = applySaveEdits(snap, {
      pokemonEdits: { "party:0": { nickname: "EditorNick", level: 25, natureIndex: 13 } },
    });
    const newIdentity = writeRes.identityRemap[oldIdentity];
    expect(newIdentity).toBeTruthy();
    expect(newIdentity).not.toBe(oldIdentity);

    const { updatedRun } = syncEditedSaveToRun(run, writeRes, platinumBundle);
    const updatedStarter = updatedRun.encounters[STARTER_LOCATION_ID]!;
    expect(updatedStarter.encounterId).toBe(stableId);
    expect(updatedStarter.saveIdentity).toBe(newIdentity);
    expect(updatedStarter.nickname).toBe("CustomNick"); // Locked field preserved!
    expect(updatedStarter.level).toBe(25); // Unlocked level updated!
    expect(updatedStarter.lockedFields).toEqual({ nickname: true }); // Editor did NOT add new locks!
    expect(updatedRun.confirmedSaveMatches?.[newIdentity]?.encounterId).toBe(stableId);
    expect(updatedRun.lastSave?.hash).toBe(sha256HexSync(writeRes.bytes));
  });
});

describe("Phase 2 matching, confirmed matches, and Gen 1–2 identity collisions", () => {
  it("asks when two plausible matches exist, remembers confirmed match across box moves, and preserves locks & notes without duplicates", () => {
    const run: RunState = {
      ...createNewRun("platinum", "Match Test", ["first-encounter"]),
      encounters: {
        "sinnoh-route-201": makeEncounter({
          encounterId: "enc-r201",
          locationId: "sinnoh-route-201",
          pokemonSlug: "starly",
          nickname: "Birb",
          level: 4,
          status: "box",
          ability: "reckless",
          deathNote: "First route catch",
          lockedFields: { ability: true },
        }),
        "sinnoh-route-203": makeEncounter({
          encounterId: "enc-r203",
          locationId: "sinnoh-route-203",
          pokemonSlug: "starly",
          nickname: "Sky",
          level: 6,
          status: "box",
        }),
      },
    };

    // Save has a Starly met at Lake Verity (unmapped/different route) -> two plausible Starly matches!
    const save1 = makeSave({
      saveCounter: 10,
      party: [makeMon({ saveIdentity: "g4:bbbb0001:54321", speciesNationalId: 396, nickname: "Birb", level: 12, metLocationId: 0 })],
    });
    const plan1 = buildSaveSyncPlan(save1, platinumBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: { hash: "a".repeat(64), byteLength: 524288 },
    });
    expect(plan1.requiresReview).toBe(true);
    expect(plan1.ambiguousMatches).toHaveLength(1);
    expect(plan1.ambiguousMatches[0].candidates.map((c) => c.locationId)).toContain("sinnoh-route-201");
    expect(plan1.ambiguousMatches[0].candidates.map((c) => c.locationId)).toContain("sinnoh-route-203");

    // Player confirms it belongs to sinnoh-route-201
    const res1 = applySaveSyncDecisions(
      run,
      plan1,
      {
        matchChoices: { "g4:bbbb0001:54321": "sinnoh-route-201" },
        fingerprint: { hash: "a".repeat(64), byteLength: 524288 },
      },
      platinumBundle,
    );
    expect(res1.action).toBe("applied");
    const confirmedRun = res1.updatedRun;
    expect(Object.keys(confirmedRun.encounters)).toHaveLength(2); // No duplicate created!
    expect(confirmedRun.confirmedSaveMatches?.["g4:bbbb0001:54321"]?.encounterId).toBe("enc-r201");
    expect(confirmedRun.encounters["sinnoh-route-201"].ability).toBe("reckless"); // Lock preserved!
    expect(confirmedRun.encounters["sinnoh-route-201"].deathNote).toBe("First route catch"); // Note preserved!

    // Re-import after moving the Pokémon to Box 2 (different box, evolved to Staravia) -> auto-matches with ZERO ambiguity!
    const save2 = makeSave({
      saveCounter: 15,
      playtimeSeconds: 5000,
      party: [],
      boxes: [makeMon({
        saveIdentity: "g4:bbbb0001:54321",
        speciesNationalId: 397, // Staravia
        nickname: "Birb",
        level: 16,
        metLocationId: 0,
        isParty: false,
        boxIndex: 1,
        boxSlot: 4,
      })],
    });
    const plan2 = buildSaveSyncPlan(save2, platinumBundle, confirmedRun, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: { hash: "b".repeat(64), byteLength: 524288 },
    });
    expect(plan2.ambiguousMatches).toHaveLength(0);
    expect(plan2.items[0].matchConfidence).toBe("confirmed");
    const synced2 = applySaveSyncPlan(confirmedRun, plan2, { fingerprint: { hash: "b".repeat(64), byteLength: 524288 } }, platinumBundle);
    expect(Object.keys(synced2.encounters)).toHaveLength(2); // Still no duplicates!
    expect(synced2.encounters["sinnoh-route-201"].pokemonSlug).toBe("staravia");
    expect(synced2.encounters["sinnoh-route-201"].level).toBe(16);
    expect(synced2.encounters["sinnoh-route-201"].ability).toBe("reckless"); // Lock still preserved!
    expect(synced2.encounters["sinnoh-route-201"].deathNote).toBe("First route catch");
  });

  it("flags Gen 1–2 identity collisions as ambiguous even when one identity was previously confirmed, and blocks duplicate target assignment", () => {
    const collidingSave = parseSaveBuffer(buildGen1SaveWithPlaytimeAndCollision(10, 0, 0), "yellow.sav");
    const baseId = collidingSave.party[0].saveIdentity;
    const secondId = collidingSave.party[1].saveIdentity;
    expect(secondId).toBe(`${baseId}:2`);

    const run: RunState = {
      ...createNewRun("yellow", "Yellow Run", ["first-encounter"]),
      encounters: {
        "kanto-route-1": makeEncounter({
          encounterId: "enc-pidgey-1",
          locationId: "kanto-route-1",
          pokemonSlug: "pidgey",
          nickname: "GUSTY",
          level: 7,
          saveIdentity: baseId,
        }),
        "kanto-route-2": makeEncounter({
          encounterId: "enc-pidgey-2",
          locationId: "kanto-route-2",
          pokemonSlug: "pidgey",
          nickname: "WINGY",
          level: 10,
        }),
      },
      confirmedSaveMatches: {
        [baseId]: { saveIdentity: baseId, encounterId: "enc-pidgey-1", pokemonSlug: "pidgey", confirmedAt: "2026-01-01T00:00:00.000Z" },
      },
    };

    const plan = buildSaveSyncPlan(collidingSave, yellowBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan.requiresReview).toBe(true);
    expect(plan.ambiguousMatches).toHaveLength(2);
    expect(plan.ambiguousMatches.every((m) => m.isIdentityCollision)).toBe(true);

    // Validation blocks assigning both colliding Pokémon to the exact same tracker entry
    const invalid = validateSaveSyncDecisions(plan, {
      rollbackAction: "accept-save",
      matchChoices: {
        [baseId]: "kanto-route-1",
        [secondId]: "kanto-route-1",
      },
    });
    expect(invalid.valid).toBe(false);

    // Assigning distinct entries succeeds cleanly
    const validDecisions = {
      rollbackAction: "accept-save" as const,
      matchChoices: {
        [baseId]: "kanto-route-1",
        [secondId]: "kanto-route-2",
      },
    };
    expect(validateSaveSyncDecisions(plan, validDecisions).valid).toBe(true);
    const applied = applySaveSyncDecisions(run, plan, validDecisions, yellowBundle);
    expect(applied.updatedRun.encounters["kanto-route-1"].level).toBe(8);
    expect(applied.updatedRun.encounters["kanto-route-2"].level).toBe(12);
  });
});

describe("Phase 2 missing Pokémon prompts & partial PC reads", () => {
  it("skips missing prompts on party-only / incomplete PC reads and recorded deaths, then marks released while preserving encounter history", () => {
    const run: RunState = {
      ...createNewRun("platinum", "Missing Test", ["first-encounter"]),
      encounters: {
        [STARTER_LOCATION_ID]: makeEncounter({
          encounterId: "enc-starter",
          locationId: STARTER_LOCATION_ID,
          pokemonSlug: "chimchar",
          nickname: "Blaze",
          level: 14,
          status: "party",
          saveIdentity: "g4:00000001:54321",
        }),
        "sinnoh-route-201": makeEncounter({
          encounterId: "enc-boxed",
          locationId: "sinnoh-route-201",
          pokemonSlug: "starly",
          nickname: "Birb",
          level: 10,
          status: "box",
          deathNote: "HM flyer",
          saveIdentity: "g4:00000002:54321",
        }),
        "sinnoh-route-202": makeEncounter({
          encounterId: "enc-dead",
          locationId: "sinnoh-route-202",
          pokemonSlug: "shinx",
          nickname: "Spark",
          level: 9,
          status: "dead",
          deathNote: "Crit by Roark",
          saveIdentity: "g4:00000003:54321",
        }),
      },
    };

    // 1. Party-only import (includeBoxes: false) -> boxed Starly triggers NO missing prompt!
    const partyOnlySave = makeSave({
      party: [makeMon({ saveIdentity: "g4:00000001:54321", speciesNationalId: 390, nickname: "Blaze", level: 15 })],
      boxes: [],
      pcBoxesComplete: true,
    });
    const partyOnlyPlan = buildSaveSyncPlan(partyOnlySave, platinumBundle, run, {
      syncBadges: false,
      includeBoxes: false,
      graveBoxIndex: null,
    });
    expect(partyOnlyPlan.pcBoxesComplete).toBe(false);
    expect(partyOnlyPlan.missingPokemon).toHaveLength(0);

    // 2. Incomplete PC read (pcBoxesComplete: false even with includeBoxes: true) -> NO missing prompt!
    const incompletePcPlan = buildSaveSyncPlan({ ...partyOnlySave, pcBoxesComplete: false }, platinumBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(incompletePcPlan.pcBoxesComplete).toBe(false);
    expect(incompletePcPlan.missingPokemon).toHaveLength(0);

    // 3. Complete save import missing Starly (box) and Shinx (already dead) -> ONLY Starly triggers missing prompt!
    const completePlan = buildSaveSyncPlan(partyOnlySave, platinumBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(completePlan.pcBoxesComplete).toBe(true);
    expect(completePlan.missingPokemon.map((m) => m.locationId)).toEqual(["sinnoh-route-201"]);

    // 4. Mark Starly as released -> outcome stays "caught" (still counts as route encounter), note preserved!
    const releasedRes = applySaveSyncDecisions(
      run,
      completePlan,
      { missingChoices: { "sinnoh-route-201": "released" } },
      platinumBundle,
    );
    const starlyAfter = releasedRes.updatedRun.encounters["sinnoh-route-201"];
    expect(starlyAfter.status).toBe("released");
    expect(starlyAfter.outcome).toBe("caught");
    expect(starlyAfter.deathNote).toBe("HM flyer");
    expect(starlyAfter.encounterId).toBe("enc-boxed");
    // Dead Shinx remains untouched
    expect(releasedRes.updatedRun.encounters["sinnoh-route-202"].status).toBe("dead");
    expect(releasedRes.updatedRun.encounters["sinnoh-route-202"].deathNote).toBe("Crit by Roark");

    // 5. Re-importing complete save does NOT re-prompt for already-released Starly
    const nextPlan = buildSaveSyncPlan(partyOnlySave, platinumBundle, releasedRes.updatedRun, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(nextPlan.missingPokemon).toHaveLength(0);
  });
});

describe("Phase 2 repeated files, wrong trainers, rollbacks, conflicting signals, and cancel/separate-run choices", () => {
  function makeAcceptedRun(): RunState {
    const run = createNewRun("platinum", "Main Platinum", ["first-encounter"]);
    const save = makeSave({
      saveCounter: 20,
      playtimeSeconds: 7200,
      badgeCount: 4,
      party: [makeMon({ saveIdentity: "g4:00000001:54321", speciesNationalId: 391, nickname: "Blaze", level: 24 })],
    });
    const fp = { hash: "c".repeat(64), byteLength: 524410, fileName: "platinum.dsv" };
    const plan = buildSaveSyncPlan(save, platinumBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: fp,
    });
    return applySaveSyncPlan(run, plan, { fingerprint: fp }, platinumBundle);
  }

  it("handles a synced fingerprint with no trainer name while still checking the ID", () => {
    const run = makeAcceptedRun();
    Reflect.deleteProperty(run.lastSave!, "trainerName");
    const plan = buildSaveSyncPlan(makeSave({ trainerId: 42 }), platinumBundle, run);
    expect(plan.assessment.isTrainerMismatch).toBe(true);
    Reflect.deleteProperty(run.lastSave!, "trainerId");
    const partial = buildSaveSyncPlan(makeSave(), platinumBundle, run);
    expect(partial.assessment.comparisons.find(row => row.signal === "trainer")?.status).toBe("unavailable");
  });

  it("flags repeated identical files via run.lastSave.hash", () => {
    const run = makeAcceptedRun();
    expect(run.lastSave?.hash).toBe("c".repeat(64));

    const sameSave = makeSave({
      saveCounter: 20,
      playtimeSeconds: 7200,
      badgeCount: 4,
      party: [makeMon({ saveIdentity: "g4:00000001:54321", speciesNationalId: 391, nickname: "Blaze", level: 24 })],
    });
    const plan = buildSaveSyncPlan(sameSave, platinumBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: { hash: "c".repeat(64), byteLength: 524410 },
    });
    expect(plan.assessment.isDuplicateFile).toBe(true);
    expect(plan.assessment.isPossibleRollback).toBe(false);
    expect(plan.assessment.severity).toBe("info");
  });

  it("flags wrong trainer saves and allows creating a separate run without touching the current run", () => {
    const run = makeAcceptedRun();
    const otherTrainerSave = makeSave({
      trainerName: "Lucas",
      trainerId: 99999,
      secretId: 88888,
      saveCounter: 5,
      playtimeSeconds: 1800,
      badgeCount: 1,
      party: [makeMon({ saveIdentity: "g4:99990001:99999", speciesNationalId: 387, nickname: "Twig", level: 12 })],
      fileName: "lucas.dsv",
    });
    const fp = { hash: "d".repeat(64), byteLength: 524410, fileName: "lucas.dsv" };
    const plan = buildSaveSyncPlan(otherTrainerSave, platinumBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: fp,
    });
    expect(plan.assessment.isTrainerMismatch).toBe(true);
    expect(plan.requiresReview).toBe(true);
    expect(needsRollbackChoice(plan)).toBe(true);

    // Default initial decision is safely "keep-current"
    const initialDecisions = createInitialSaveSyncDecisions(plan, run.name, fp);
    expect(initialDecisions.rollbackAction).toBe("keep-current");

    // Player chooses "create-separate-run"
    const separateRes = applySaveSyncDecisions(
      run,
      plan,
      { ...initialDecisions, rollbackAction: "create-separate-run", separateRunName: "Lucas Platinum" },
      platinumBundle,
    );
    expect(separateRes.action).toBe("created-separate-run");
    expect(separateRes.updatedRun).toBe(run); // Active run completely untouched!
    expect(separateRes.separateRun).toBeDefined();
    expect(separateRes.separateRun!.id).not.toBe(run.id);
    expect(separateRes.separateRun!.name).toBe("Lucas Platinum");
    expect(separateRes.separateRun!.lastSave?.hash).toBe("d".repeat(64));
    expect(separateRes.separateRun!.encounters[STARTER_LOCATION_ID]?.pokemonSlug).toBe("turtwig");
  });

  it("flags older saves and conflicting signals, and leaves run completely untouched when player cancels rollback", () => {
    const run = makeAcceptedRun();

    // Older save (lower save counter, lower playtime, lower badges, lower level)
    const olderSave = makeSave({
      saveCounter: 14,
      playtimeSeconds: 5000,
      badgeCount: 3,
      party: [makeMon({ saveIdentity: "g4:00000001:54321", speciesNationalId: 391, nickname: "Blaze", level: 19 })],
    });
    const olderPlan = buildSaveSyncPlan(olderSave, platinumBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: { hash: "e".repeat(64), byteLength: 524410 },
    });
    expect(olderPlan.assessment.isPossibleRollback).toBe(true);
    expect(olderPlan.requiresReview).toBe(true);

    // Player cancels / keeps current progress -> run stays 100% identical!
    const cancelled = applySaveSyncDecisions(run, olderPlan, { rollbackAction: "keep-current" }, platinumBundle);
    expect(cancelled.action).toBe("kept-current");
    expect(cancelled.updatedRun).toBe(run);
    expect(cancelled.updatedRun.lastSave?.hash).toBe("c".repeat(64));
    expect(cancelled.updatedRun.encounters[STARTER_LOCATION_ID]?.level).toBe(24);

    // Conflicting signals (saveCounter advanced 20 -> 25, but playtime dropped 7200 -> 6000)
    const conflictingSave = makeSave({
      saveCounter: 25,
      playtimeSeconds: 6000,
      badgeCount: 4,
      party: [makeMon({ saveIdentity: "g4:00000001:54321", speciesNationalId: 391, nickname: "Blaze", level: 24 })],
    });
    const conflictPlan = buildSaveSyncPlan(conflictingSave, platinumBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: { hash: "f".repeat(64), byteLength: 524410 },
    });
    expect(conflictPlan.assessment.hasConflictingSignals).toBe(true);
    expect(conflictPlan.assessment.isPossibleRollback).toBe(true);
    expect(conflictPlan.requiresReview).toBe(true);
  });

  it("unmarks extra manually beaten gym leaders when accepting an incoming save with fewer badges", () => {
    const gymsByNumber = new Map(
      Object.entries(platinumBundle.trainers)
        .filter(([, t]) => t.badge_number !== null && t.badge_number >= 1)
        .map(([id, t]) => [t.badge_number!, id]),
    );
    const gym7 = gymsByNumber.get(7)!;
    const gym8 = gymsByNumber.get(8)!;
    const beatenTrainers: Record<string, { beaten: boolean; beatenAt: string }> = {};
    for (let n = 1; n <= 8; n += 1) {
      beatenTrainers[gymsByNumber.get(n)!] = { beaten: true, beatenAt: "2026-01-01T00:00:00.000Z" };
    }
    const run = {
      ...createNewRun("platinum", "Badge Rollback Test", []),
      beatenTrainers,
    };
    const saveWith7Badges = makeSave({
      badgeCount: 7,
      badgeNumbers: [1, 2, 3, 4, 5, 6, 7],
    });
    const plan = buildSaveSyncPlan(saveWith7Badges, platinumBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: { hash: "9".repeat(64), byteLength: 524410 },
    });

    expect(plan.badgesToUnmark.map((b) => b.trainerId)).toEqual([gym8]);
    expect(plan.requiresReview).toBe(true);

    const kept = applySaveSyncDecisions(run, plan, { rollbackAction: "keep-current" }, platinumBundle);
    expect(kept.updatedRun.beatenTrainers[gym8]?.beaten).toBe(true);

    const accepted = applySaveSyncDecisions(run, plan, { rollbackAction: "accept-save" }, platinumBundle);
    expect(accepted.action).toBe("applied");
    expect(accepted.updatedRun.beatenTrainers[gym7]?.beaten).toBe(true);
    expect(accepted.updatedRun.beatenTrainers[gym8]?.beaten).toBe(false);
    expect(accepted.summaryLabel).toContain("1 badge(s) unmarked");
  });
});

describe("Gen 4 legacy trainer name and default nickname reconciliation", () => {
  function makeLegacyGen4Run(trainerName = "lea"): RunState {
    const base = createNewRun("platinum", "Legacy Platinum", ["first-encounter"]);
    const initialSave = makeSave({
      trainerName,
      trainerId: 54321,
      secretId: 12345,
      saveCounter: 20,
      playtimeSeconds: 7200,
      badgeCount: 4,
      party: [makeMon({ saveIdentity: "g4:00000001:54321", speciesNationalId: 391, nickname: "Blaze", level: 24 })],
    });
    const fp = { hash: "1".repeat(64), byteLength: 524410, fileName: "platinum.dsv" };
    const plan = buildSaveSyncPlan(initialSave, platinumBundle, base, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: fp,
    });
    return applySaveSyncPlan(base, plan, { fingerprint: fp }, platinumBundle);
  }

  it("accepts a Gen 4 save whose corrected trainer name matches the legacy stored decoding with same TID/SID", () => {
    const run = makeLegacyGen4Run("lea");
    const correctedSave = makeSave({
      trainerName: "Élea",
      trainerId: 54321,
      secretId: 12345,
      saveCounter: 22,
      playtimeSeconds: 7800,
      badgeCount: 4,
      party: [makeMon({ saveIdentity: "g4:00000001:54321", speciesNationalId: 391, nickname: "Blaze", level: 25 })],
    });
    const plan = buildSaveSyncPlan(correctedSave, platinumBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: { hash: "2".repeat(64), byteLength: 524410 },
    });
    expect(plan.assessment.isTrainerMismatch).toBe(false);
    expect(plan.assessment.comparisons.find((c) => c.signal === "trainer")?.status).toBe("same");
    expect(plan.requiresReview).toBe(false);

    // Identical accented name on subsequent sync must also stay clean
    const afterSync = applySaveSyncPlan(run, plan, { fingerprint: { hash: "2".repeat(64), byteLength: 524410 } }, platinumBundle);
    const repeatPlan = buildSaveSyncPlan(
      { ...correctedSave, saveCounter: 23, playtimeSeconds: 8000 },
      platinumBundle,
      afterSync,
      { syncBadges: true, includeBoxes: true, graveBoxIndex: null, fingerprint: { hash: "3".repeat(64), byteLength: 524410 } },
    );
    expect(repeatPlan.assessment.isTrainerMismatch).toBe(false);
  });

  it("still flags genuinely different names, changed TID/SID with legacy name, and non-Gen-4 legacy-looking pairs", () => {
    const run = makeLegacyGen4Run("lea");
    const baseNext = {
      saveCounter: 22,
      playtimeSeconds: 7800,
      badgeCount: 4,
      party: [makeMon({ saveIdentity: "g4:00000001:54321", speciesNationalId: 391, nickname: "Blaze", level: 25 })],
    };

    const diffName = buildSaveSyncPlan(
      makeSave({ ...baseNext, trainerName: "Lucas", trainerId: 54321, secretId: 12345 }),
      platinumBundle,
      run,
    );
    expect(diffName.assessment.isTrainerMismatch).toBe(true);

    const diffTid = buildSaveSyncPlan(
      makeSave({ ...baseNext, trainerName: "Élea", trainerId: 99999, secretId: 12345 }),
      platinumBundle,
      run,
    );
    expect(diffTid.assessment.isTrainerMismatch).toBe(true);

    const diffSid = buildSaveSyncPlan(
      makeSave({ ...baseNext, trainerName: "Élea", trainerId: 54321, secretId: 99999 }),
      platinumBundle,
      run,
    );
    expect(diffSid.assessment.isTrainerMismatch).toBe(true);

    // Same legacy-looking pair on a non-Gen-4 save must still be flagged as a mismatch
    const g1Base = createNewRun("yellow", "Yellow Run", ["first-encounter"]);
    const g1Initial = makeSave({
      generation: 1,
      gameHint: "yellow",
      gameHintLabel: "Gen 1 · Yellow",
      locationTable: "none",
      trainerName: "lea",
      trainerId: 13579,
      secretId: undefined,
      saveCounter: null,
      playtimeSeconds: 3600,
      badgeCount: 2,
      fileName: "yellow.sav",
    });
    const g1Fp = { hash: "4".repeat(64), byteLength: 32768, fileName: "yellow.sav" };
    const g1Run = applySaveSyncPlan(
      g1Base,
      buildSaveSyncPlan(g1Initial, yellowBundle, g1Base, { syncBadges: true, includeBoxes: true, graveBoxIndex: null, fingerprint: g1Fp }),
      { fingerprint: g1Fp },
      yellowBundle,
    );
    const g1Next = buildSaveSyncPlan(
      { ...g1Initial, trainerName: "Élea", playtimeSeconds: 4000 },
      yellowBundle,
      g1Run,
    );
    expect(g1Next.assessment.isTrainerMismatch).toBe(true);
  });

  it("clears a legacy-corrupted Gen 4 default nickname (HO#OH) when incoming save decodes the default species name (HO-OH)", () => {
    const run: RunState = {
      ...createNewRun("platinum", "Ho-Oh Test", ["first-encounter"]),
      encounters: {
        "sinnoh-route-202": makeEncounter({
          encounterId: "enc-ho-oh",
          locationId: "sinnoh-route-202",
          pokemonSlug: "ho-oh",
          nickname: "HO#OH",
          level: 45,
          saveIdentity: "g4:00002500:54321",
        }),
      },
    };
    const save = makeSave({
      party: [makeMon({ saveIdentity: "g4:00002500:54321", speciesNationalId: 250, nickname: "HO-OH", level: 46 })],
    });
    const plan = buildSaveSyncPlan(save, platinumBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan.items[0].record.nickname).toBe("");
    expect(plan.items[0].lockedFieldsPreserved).toEqual([]);
    const applied = applySaveSyncPlan(run, plan, undefined, platinumBundle);
    expect(applied.encounters["sinnoh-route-202"].nickname).toBe("");
  });

  it("preserves a locked legacy Gen 4 nickname and reports it in lockedFieldsPreserved", () => {
    const run: RunState = {
      ...createNewRun("platinum", "Ho-Oh Locked", ["first-encounter"]),
      encounters: {
        "sinnoh-route-202": makeEncounter({
          encounterId: "enc-ho-oh",
          locationId: "sinnoh-route-202",
          pokemonSlug: "ho-oh",
          nickname: "HO#OH",
          level: 45,
          saveIdentity: "g4:00002500:54321",
          lockedFields: { nickname: true },
        }),
      },
    };
    const save = makeSave({
      party: [makeMon({ saveIdentity: "g4:00002500:54321", speciesNationalId: 250, nickname: "HO-OH", level: 46 })],
    });
    const plan = buildSaveSyncPlan(save, platinumBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan.items[0].record.nickname).toBe("HO#OH");
    expect(plan.items[0].lockedFieldsPreserved).toEqual(["nickname"]);
    expect(plan.lockedFieldsPreservedCount).toBe(1);
    const applied = applySaveSyncPlan(run, plan, undefined, platinumBundle);
    expect(applied.encounters["sinnoh-route-202"].nickname).toBe("HO#OH");
  });

  it("preserves a matched custom nickname unrelated to the legacy Gen 4 form and leaves non-Gen-4 nicknames untouched", () => {
    const run: RunState = {
      ...createNewRun("platinum", "Ho-Oh Custom", ["first-encounter"]),
      encounters: {
        "sinnoh-route-202": makeEncounter({
          encounterId: "enc-ho-oh",
          locationId: "sinnoh-route-202",
          pokemonSlug: "ho-oh",
          nickname: "Phoenix",
          level: 45,
          saveIdentity: "g4:00002500:54321",
        }),
      },
    };
    const save = makeSave({
      party: [makeMon({ saveIdentity: "g4:00002500:54321", speciesNationalId: 250, nickname: "HO-OH", level: 46 })],
    });
    const plan = buildSaveSyncPlan(save, platinumBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan.items[0].record.nickname).toBe("Phoenix");
    const applied = applySaveSyncPlan(run, plan, undefined, platinumBundle);
    expect(applied.encounters["sinnoh-route-202"].nickname).toBe("Phoenix");

    // Non-Gen-4 save with a legacy-looking nickname pair keeps existing nickname unchanged
    const g5Run: RunState = {
      ...run,
      encounters: {
        "sinnoh-route-202": { ...run.encounters["sinnoh-route-202"], nickname: "HO#OH", saveIdentity: "g5:00002500:54321" },
      },
    };
    const g5Save = makeSave({
      generation: 5,
      gameHint: "black",
      gameHintLabel: "Gen 5 · Black",
      locationTable: "gen5",
      party: [makeMon({ saveIdentity: "g5:00002500:54321", speciesNationalId: 250, nickname: "HO-OH", level: 46 })],
    });
    const g5Plan = buildSaveSyncPlan(g5Save, platinumBundle, g5Run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(g5Plan.items[0].record.nickname).toBe("HO#OH");
  });
});

describe("Evolution-tree-aware encounter reconciliation", () => {
  const runAndBunBundle = loadTestBundle("run-and-bun");

  const makeRnBSave = (party: ParsedSavePokemon[]): ParsedSaveFile =>
    makeSave({
      generation: 3,
      gameHint: "run-and-bun",
      gameHintLabel: "Gen 3 · Run & Bun",
      locationTable: "gen3",
      fileName: "run-and-bun.sav",
      party,
      boxes: [],
    });

  it("matches regional-form evolutions via buildDerivedDexIndex family roots", () => {
    const run: RunState = {
      ...createNewRun("run-and-bun", "Regional Evo", ["first-encounter"]),
      encounters: {
        "aqua-hideout": makeEncounter({
          encounterId: "enc-vulpix",
          locationId: "aqua-hideout",
          pokemonSlug: "vulpix-alola",
          nickname: "",
          level: 20,
          status: "party",
        }),
        "desert-underpass": makeEncounter({
          encounterId: "enc-zigzagoon",
          locationId: "desert-underpass",
          pokemonSlug: "zigzagoon-galar",
          nickname: "",
          level: 15,
          status: "box",
        }),
      },
    };

    const save = makeRnBSave([
      makeMon({
        saveIdentity: "g3:00001111:54321",
        speciesNationalId: 38,
        speciesSlug: "ninetales-alola",
        nickname: "",
        level: 36,
        metLocationId: 66, // team-aqua-hideout -> aqua-hideout alias
        partySlot: 0,
      }),
      makeMon({
        saveIdentity: "g3:00002222:54321",
        speciesNationalId: 862,
        speciesSlug: "obstagoon",
        nickname: "",
        level: 38,
        metLocationId: 209, // desert-underpass
        partySlot: 1,
      }),
    ]);

    const plan = buildSaveSyncPlan(save, runAndBunBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan.ambiguousMatches).toHaveLength(0);
    expect(plan.items[0].matchConfidence).toBe("location");
    expect(plan.items[0].record.locationId).toBe("aqua-hideout");
    expect(plan.items[0].record.pokemonSlug).toBe("ninetales-alola");
    expect(plan.items[1].matchConfidence).toBe("location");
    expect(plan.items[1].record.locationId).toBe("desert-underpass");
    expect(plan.items[1].record.pokemonSlug).toBe("obstagoon");
  });

  it("refines hoenn-route-111 to adjacent mirage-tower for Aggron while letting Vibrava claim hoenn-route-111 regardless of party order", () => {
    const run = createNewRun("run-and-bun", "Route 111 Split", ["first-encounter"]);
    const save = makeRnBSave([
      // Aggron intentionally placed BEFORE Vibrava in party order
      makeMon({
        saveIdentity: "g3:00003333:54321",
        speciesNationalId: 306, // Aggron (pre-evo Lairon in mirage-tower, NOT hoenn-route-111)
        level: 42,
        metLocationId: 26, // hoenn-route-111
        partySlot: 0,
      }),
      makeMon({
        saveIdentity: "g3:00004444:54321",
        speciesNationalId: 329, // Vibrava (directly in hoenn-route-111)
        level: 35,
        metLocationId: 26, // hoenn-route-111
        partySlot: 1,
      }),
    ]);

    const plan = buildSaveSyncPlan(save, runAndBunBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    const aggron = plan.items.find((i) => i.id === "g3:00003333:54321")!;
    const vibrava = plan.items.find((i) => i.id === "g3:00004444:54321")!;
    expect(aggron.record.locationId).toBe("mirage-tower");
    expect(vibrava.record.locationId).toBe("hoenn-route-111");
  });

  it("uses globally unique encounter location when metLocationId is special/absent, and never guesses when 2+ locations match", () => {
    const run: RunState = {
      ...createNewRun("run-and-bun", "Unique Fallback", ["first-encounter"]),
      encounters: {
        [STARTER_LOCATION_ID]: makeEncounter({
          encounterId: "enc-starter",
          locationId: STARTER_LOCATION_ID,
          pokemonSlug: "turtwig",
          level: 10,
        }),
      },
    };
    const save = makeRnBSave([
      makeMon({
        saveIdentity: "g3:00005555:54321",
        speciesNationalId: 424, // Ambipom (only obtainable in hoenn-route-105 in Run & Bun)
        level: 32,
        metLocationId: 255, // special / unmapped
        partySlot: 0,
      }),
      makeMon({
        saveIdentity: "g3:00006666:54321",
        speciesNationalId: 284, // Masquerain (Surskit is in 3 locations in Run & Bun)
        level: 26,
        metLocationId: 255, // special / unmapped
        partySlot: 1,
      }),
    ]);

    const plan = buildSaveSyncPlan(save, runAndBunBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    const ambipom = plan.items.find((i) => i.id === "g3:00005555:54321")!;
    const masquerain = plan.items.find((i) => i.id === "g3:00006666:54321")!;
    expect(ambipom.record.locationId).toBe("hoenn-route-105");
    expect(masquerain.record.locationId.startsWith("save-import-")).toBe(true);
  });
});

describe("Renegade Platinum replaced moves & items", () => {
  it("maps all 11 overwritten move IDs and 2 repurposed item IDs in Renegade Platinum only", () => {
    const renPlatMoves = getMoveIdToSlugMap(4, "renegade-platinum");
    const vanillaPtMoves = getMoveIdToSlugMap(4, "platinum");
    for (const [idStr, slug] of Object.entries(RENEGADE_PLATINUM_MOVE_OVERRIDES)) {
      const id = Number(idStr);
      expect(renPlatMoves[id]).toBe(slug);
      expect(vanillaPtMoves[id]).not.toBe(slug);
    }

    const renPlatItems = getItemIdToSlugMap(4, "platinum", "renegade-platinum");
    const vanillaPtItems = getItemIdToSlugMap(4, "platinum", "platinum");
    for (const [idStr, slug] of Object.entries(RENEGADE_PLATINUM_ITEM_OVERRIDES)) {
      const id = Number(idStr);
      expect(renPlatItems[id]).toBe(slug);
      expect(vanillaPtItems[id]).not.toBe(slug);
    }

    // itemRules allows 429 (Prism Scale) and 457 (Ice Stone) in Renegade Platinum's items pocket & held items
    const rpGame = itemGame(4, undefined, "platinum", "renegade-platinum");
    expect(rpGame).toBe("renegade-platinum");
    expect(belongsInPocket("renegade-platinum", "items", 429)).toBe(true);
    expect(belongsInPocket("renegade-platinum", "items", 457)).toBe(true);
    expect(canHoldItem(4, "renegade-platinum", 429)).toBe(true);
    expect(canHoldItem(4, "renegade-platinum", 457)).toBe(true);
    expect(belongsInPocket("platinum", "items", 429)).toBe(false);
    expect(belongsInPocket("platinum", "items", 457)).toBe(false);

    // Editor catalogs & write context use the Renegade Platinum IDs and PP
    const catalogs = buildSaveEditorCatalogs(
      4,
      { items: renegadePlatinumBundle.items, moves: renegadePlatinumBundle.moves },
      undefined,
      "platinum",
      "renegade-platinum",
    );
    expect(catalogs.moves.find((m) => m.id === 461)?.slug).toBe("moonblast");
    expect(catalogs.moves.find((m) => m.id === 362)?.slug).toBe("scald");
    expect(catalogs.heldItems.find((i) => i.id === 429)?.slug).toBe("prism-scale");
    expect(catalogs.heldItems.find((i) => i.id === 457)?.slug).toBe("ice-stone");

    const ctx = buildSaveWriteContext(renegadePlatinumBundle);
    expect(ctx.movePpById?.[461]).toBe(renegadePlatinumBundle.moves["moonblast"].pp);
    expect(ctx.movePpById?.[362]).toBe(renegadePlatinumBundle.moves["scald"].pp);
  });

  it("reconciles overwritten moves and items into Renegade Platinum encounter records", () => {
    const run = createNewRun("renegade-platinum", "RenPlat Moves", ["first-encounter"]);
    const save = makeSave({
      party: [
        makeMon({
          saveIdentity: "g4:00009001:54321",
          speciesNationalId: 35, // Clefairy
          moveIds: [461, 362, 66, 32], // moonblast, scald, play-rough, drill-run
          heldItemId: 429, // prism-scale
          partySlot: 0,
        }),
        makeMon({
          saveIdentity: "g4:00009002:54321",
          speciesNationalId: 133, // Eevee
          moveIds: [132, 140, 239, 295], // icicle-crash, draining-kiss, hurricane, dazzling-gleam
          heldItemId: 457, // ice-stone
          partySlot: 1,
        }),
      ],
    });
    const plan = buildSaveSyncPlan(save, renegadePlatinumBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    const clefairy = plan.items.find((i) => i.id === "g4:00009001:54321")!.record;
    const eevee = plan.items.find((i) => i.id === "g4:00009002:54321")!.record;
    expect(clefairy.moves).toEqual(["moonblast", "scald", "play-rough", "drill-run"]);
    expect(clefairy.heldItem).toBe("prism-scale");
    expect(eevee.moves).toEqual(["icicle-crash", "draining-kiss", "hurricane", "dazzling-gleam"]);
    expect(eevee.heldItem).toBe("ice-stone");
  });

  it("keeps demo bundle renegade-platinum-demo on vanilla Gen 4 IDs", () => {
    expect(getMoveIdToSlugMap(4, "renegade-platinum-demo")[461]).toBe("lunar-dance");
    expect(getItemIdToSlugMap(4, "platinum", "renegade-platinum-demo")[429]).toBe("loot-sack");
  });
});

describe("Gen 1–5 out-of-order badgeNumbers & FRLG met locations", () => {
  it("parses exact Gen 1 out-of-order badgeNumbers from wObtainedBadges", () => {
    const bytes = new Uint8Array(0x8000);
    bytes[0x2598] = 0x80; // 'A' non-blank
    bytes[0x2602] = (1 << 1) | (1 << 3) | (1 << 5); // Cascade(2), Rainbow(4), Marsh(6)
    bytes[0x2f2c] = 0; // party count
    let sum = 0;
    for (let i = 0x2598; i < 0x3523; i += 1) sum = (sum + bytes[i]) & 0xff;
    bytes[0x3523] = (~sum) & 0xff;
    const parsed = parseSaveBuffer(bytes.buffer, "red.sav");
    expect(parsed.badgeCount).toBe(3);
    expect(parsed.badgeNumbers).toEqual([2, 4, 6]);
  });

  it("parses exact Gen 2 Crystal out-of-order Johto & Kanto badgeNumbers", () => {
    const bytes = new Uint8Array(0x8000);
    const view = new DataView(bytes.buffer);
    bytes[0x2009] = 0x12;
    bytes[0x200a] = 0x34;
    bytes[0x200b] = 0x80;
    // Johto: Zephyr(1) + Fog(4); Kanto: Boulder(bit 0 -> 14) + Thunder(bit 2 -> 9) + Marsh(bit 5 -> 10)
    const badgeWord = ((1 << 0) | (1 << 3)) | (((1 << 0) | (1 << 2) | (1 << 5)) << 8);
    view.setUint16(0x23e5, badgeWord, true);
    let sum = 0;
    for (let i = 0x2009; i <= 0x2b82; i += 1) sum = (sum + bytes[i]) & 0xffff;
    view.setUint16(0x2d0d, sum, true);
    const parsed = parseSaveBuffer(bytes.buffer, "crystal.sav");
    expect(parsed.badgeCount).toBe(5);
    expect(parsed.badgeNumbers).toEqual([1, 4, 9, 10, 14]);
  });

  it("parses exact Gen 3 FireRed out-of-order badgeNumbers from FLAG_BADGE01_GET+", () => {
    const bytes = new Uint8Array(0x20000);
    const view = new DataView(bytes.buffer);
    // Section 0 gameCode = 1 (FRLG)
    view.setUint32(0x00ac, 1, true);
    // Section 1 flags start at 0x0ee0; badgeFlag = 0x820 -> large block offset 0x0ee0 + 0x0104 = 0x0fe4
    // (section 2 offset 0x0064, since each large-block sector holds 0x0f80 bytes).
    // Set badges 1 (Boulder), 3 (Thunder), 6 (Marsh)
    const sec2 = 2 * SECTION_SIZE;
    bytes[sec2 + (0x0ee0 + (0x820 >> 3) - 0x0f80)] = (1 << 0) | (1 << 2) | (1 << 5);
    for (let id = 0; id < SECTIONS_PER_SLOT; id += 1) {
      const off = id * SECTION_SIZE;
      view.setUint16(off + 0xff4, id, true);
      view.setUint32(off + 0xff8, 0x08012025, true);
      view.setUint32(off + 0xffc, 1, true);
      view.setUint16(off + 0xff6, computeGen3SectionChecksum(view, off, id), true);
    }
    const parsed = parseSaveBuffer(bytes.buffer, "firered.sav");
    expect(parsed.badgeCount).toBe(3);
    expect(parsed.badgeNumbers).toEqual([1, 3, 6]);
  });

  it("parses exact Gen 4 HGSS out-of-order Johto & Kanto badgeNumbers", () => {
    const heartGoldBundle = loadTestBundle("heartgold");
    const bytes = new Uint8Array(0x80000);
    const view = new DataView(bytes.buffer);
    const generalSize = 0xf628;
    const storageOffset = 0xf700;
    const storageSize = 0x12310;
    // Johto: Hive(2) + Glacier(7); Kanto: Cascade(bit 1 -> 11) + Brock/Boulder(bit 0 -> 14) + Blue/Earth(bit 7 -> 16)
    bytes[0x007e] = (1 << 1) | (1 << 6);
    bytes[0x0083] = (1 << 0) | (1 << 1) | (1 << 7);
    const writeHgssFooter = (off: number, size: number, slot: number) => {
      const dataLen = size - 16;
      const f = off + dataLen;
      view.setUint32(f + 0x00, 5, true);
      view.setUint32(f + 0x04, size, true);
      view.setUint32(f + 0x08, 0x20060623, true);
      view.setUint16(f + 0x0c, slot, true);
      view.setUint16(f + 0x0e, crc16Ccitt(bytes, off, dataLen), true);
    };
    writeHgssFooter(0, generalSize, 0);
    writeHgssFooter(storageOffset, storageSize, 1);

    const parsed = parseSaveBuffer(bytes.buffer, "heartgold.sav");
    expect(parsed.badgeCount).toBe(5);
    expect(parsed.badgeNumbers).toEqual([2, 7, 11, 14, 16]);

    const run = createNewRun("heartgold", "HG Kanto Order", ["first-encounter"]);
    const plan = buildSaveSyncPlan(parsed, heartGoldBundle, run, {
      syncBadges: true,
      includeBoxes: false,
      graveBoxIndex: null,
    });
    expect(plan.badgesToMark.map((b) => b.trainerId)).toEqual([
      "leader-bugsy",
      "leader-pryce",
      "leader-misty",
      "leader-brock",
      "leader-blue",
    ]);
  });

  it("parses exact Gen 5 BW out-of-order badgeNumbers from misc block +0x04", () => {
    const layout = GEN5_LAYOUTS.bw;
    const bytes = new Uint8Array(0x80000);
    const view = new DataView(bytes.buffer);
    bytes[layout.miscOffset + 0x04] = (1 << 0) | (1 << 4) | (1 << 7); // badges 1, 5, 8
    const partyCrc = crc16Ccitt(bytes, 0x18e00, 0x534);
    view.setUint16(0x18e00 + 0x534 + 2, partyCrc, true);
    view.setUint16(layout.checksumTableOffset + 26 * 2, partyCrc, true);
    const trainerCrc = crc16Ccitt(bytes, 0x19400, layout.trainerLength);
    view.setUint16(0x19400 + layout.trainerLength + 2, trainerCrc, true);
    view.setUint16(layout.checksumTableOffset + 27 * 2, trainerCrc, true);
    const footerOff = gen5FooterOffset(layout);
    view.setUint32(footerOff + 0x04, gen5SaveDataSize(layout), true);
    view.setUint32(footerOff + 0x08, GEN5_FOOTER_MAGIC, true);
    view.setUint16(footerOff + 0x0e, crc16Ccitt(bytes, layout.checksumTableOffset, layout.checksumTableLength), true);
    const parsed = parseSaveBuffer(bytes.buffer, "black.sav");
    expect(parsed.badgeCount).toBe(3);
    expect(parsed.badgeNumbers).toEqual([1, 5, 8]);
  });

  it("includes FRLG Rocket Hideout, Silph Co., and Tanoby Chambers in GEN3_MET_LOCATION_TO_SLUG", () => {
    expect(GEN3_MET_LOCATION_TO_SLUG[132]).toBe("rocket-hideout");
    expect(GEN3_MET_LOCATION_TO_SLUG[133]).toBe("silph-co");
    expect(GEN3_MET_LOCATION_TO_SLUG[183]).toBe("monean-chamber");
    expect(GEN3_MET_LOCATION_TO_SLUG[189]).toBe("viapos-chamber");
  });
});
