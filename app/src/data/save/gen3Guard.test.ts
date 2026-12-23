import { describe, expect, it } from "vitest";
import { gba } from "../../../scripts/synthetic/gba";
import { computeEditorExportGuards } from "../../components/SaveEditorWorkspace";
import { createNewRun } from "../../state/runStore";
import { STARTER_LOCATION_ID, type AcceptedSaveFingerprint } from "../../types/run";
import { loadTestBundle } from "../testBundle";
import { applySaveEdits, inspectSaveBufferForEditor } from "./editor";
import { buildSaveWriteContext } from "./editorHelpers";
import type { SaveEditPatch, SaveWriteContext } from "./editorTypes";
import { computeCfruGen3SectionChecksum, parseGen3Save, SECTION_SIZE } from "./gen3";
import {
  CFRU_SAVEBLOCK1_CHUNK_SIZES,
  RADICAL_RED_BADGE_FLAG,
  RADICAL_RED_FLAGS_OFFSET,
  RADICAL_RED_MONEY_OFFSET,
  RADICAL_RED_PARTY_COUNT_OFFSET,
  RADICAL_RED_PARTY_START_OFFSET,
  RADICAL_RED_PC_RECORD_SIZE,
  RADICAL_RED_PC_REGIONS,
  RADICAL_RED_PC_STREAM_SIZE,
  RADICAL_RED_SEC_KEY_OFFSET,
} from "./tables/radicalRed";
import { evaluateAutoSyncReview } from "./monitor";
import {
  applySaveSyncPlan,
  assessSaveIdentityMismatch,
  buildAcceptedSaveFingerprint,
  buildSaveSyncPlan,
  getSaveGameMismatchWarning,
} from "./reconcile";
import { GEN3_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { SaveParseError, type ParsedSaveFile } from "./types";

// Independent Gen 3 save builder written directly from pret pokeruby/pokefirered/pokeemerald
// section layouts (does not reuse writerGen3 or editorHelpers encoding routines).
type RawGen3Game = "emerald" | "frlg" | "rs";
type RawGen3BagPocket = "items" | "key-items" | "balls" | "tms" | "berries";

const TRUE_SECTION_LENS: Readonly<Record<RawGen3Game, readonly number[]>> = {
  emerald: [0x0f2c, 0x0f80, 0x0f80, 0x0f80, 0x0f08, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x07d0],
  frlg: [0x0f24, 0x0f80, 0x0f80, 0x0f80, 0x0ee8, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x07d0],
  rs: [0x0890, 0x0f80, 0x0f80, 0x0f80, 0x0c40, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x07d0],
};

const BAG_POCKET_OFFSETS: Readonly<Record<RawGen3Game, Readonly<Record<RawGen3BagPocket, number>>>> = {
  rs: { items: 0x0560, "key-items": 0x05b0, balls: 0x0600, tms: 0x0640, berries: 0x0740 },
  emerald: { items: 0x0560, "key-items": 0x05d8, balls: 0x0650, tms: 0x0690, berries: 0x0790 },
  frlg: { items: 0x0310, "key-items": 0x03b8, balls: 0x0430, tms: 0x0464, berries: 0x054c },
};

const SHUFFLE_ORDERS = [
  "GAEM", "GAME", "GEAM", "GEMA", "GMAE", "GMEA",
  "AGEM", "AGME", "AEGM", "AEMG", "AMGE", "AMEG",
  "EGAM", "EGMA", "EAGM", "EAMG", "EMGA", "EMAG",
  "MGAE", "MGEA", "MAGE", "MAEG", "MEGA", "MEAG",
] as const;

function internalSpeciesOf(nationalId: number): number {
  if (nationalId <= 251) return nationalId;
  const hit = Object.entries(GEN3_SPECIES_TO_NATIONAL_ID).find(([, nat]) => nat === nationalId);
  if (!hit) throw new Error(`No Gen 3 internal species for #${nationalId}`);
  return Number(hit[0]);
}

function encodeRawGen3Text(str: string): number[] {
  return [...str].map((ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 65 && code <= 90) return 0xbb + (code - 65);
    if (code >= 97 && code <= 122) return 0xd5 + (code - 97);
    if (code >= 48 && code <= 57) return 0xa1 + (code - 48);
    return 0x00;
  });
}

function computeGen3SectorChecksum(bytes: Uint8Array, offset: number, length: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  for (let i = 0; i < length; i += 4) {
    sum = (sum + view.getUint32(offset + i, true)) >>> 0;
  }
  return ((sum >>> 16) + (sum & 0xffff)) & 0xffff;
}

interface RawGen3MonSpec {
  pid: number;
  otid: number;
  species: number;
  item?: number;
  exp?: number;
  moves?: number[];
  isEgg?: boolean;
  flagsByte?: number;
  nick?: string;
  level?: number;
  corruptChecksum?: boolean;
}

function encodeRawGen3Mon(spec: RawGen3MonSpec, isParty: boolean): Uint8Array {
  const out = new Uint8Array(isParty ? 100 : 80);
  const v = new DataView(out.buffer);
  v.setUint32(0x00, spec.pid >>> 0, true);
  v.setUint32(0x04, spec.otid >>> 0, true);
  out.fill(0xff, 0x08, 0x12);
  out.set(encodeRawGen3Text(spec.nick ?? "MON").slice(0, 10), 0x08);
  out[0x12] = 2; // English
  out[0x13] = spec.flagsByte ?? (spec.isEgg ? 0x06 : 0x02); // hasSpecies (+ isEgg)
  out.fill(0xff, 0x14, 0x1b);
  out.set(encodeRawGen3Text("TEST").slice(0, 7), 0x14);

  const g = new Uint8Array(12);
  const a = new Uint8Array(12);
  const e = new Uint8Array(12);
  const m = new Uint8Array(12);
  const gv = new DataView(g.buffer);
  const av = new DataView(a.buffer);
  const mv = new DataView(m.buffer);

  gv.setUint16(0, spec.species & 0xffff, true);
  gv.setUint16(2, (spec.item ?? 0) & 0xffff, true);
  gv.setUint32(4, (spec.exp ?? 5460) >>> 0, true);
  g[9] = 70;
  (spec.moves ?? [33]).forEach((moveId, idx) => {
    if (idx < 4) {
      av.setUint16(idx * 2, moveId & 0xffff, true);
      a[8 + idx] = 35;
    }
  });
  m[1] = 16; // Hoenn Route 101
  const ivWord = (10 | (11 << 5) | (12 << 10) | (13 << 15) | (14 << 20) | (15 << 25) | (spec.isEgg ? 1 << 30 : 0)) >>> 0;
  mv.setUint32(4, ivWord, true);

  const blocks: Record<string, Uint8Array> = { G: g, A: a, E: e, M: m };
  const plain = new Uint8Array(48);
  const order = SHUFFLE_ORDERS[(spec.pid >>> 0) % 24];
  for (let i = 0; i < 4; i += 1) plain.set(blocks[order[i]], i * 12);

  const pv = new DataView(plain.buffer);
  let csum = 0;
  for (let i = 0; i < 48; i += 2) csum = (csum + pv.getUint16(i, true)) & 0xffff;
  if (spec.corruptChecksum) csum = (csum ^ 0x0001) & 0xffff;
  v.setUint16(0x1c, csum, true);

  const key = (spec.pid ^ spec.otid) >>> 0;
  for (let i = 0; i < 48; i += 4) {
    v.setUint32(0x20 + i, (pv.getUint32(i, true) ^ key) >>> 0, true);
  }

  if (isParty) {
    out[0x54] = spec.level ?? 20;
    out[0x55] = 0xff;
    v.setUint16(0x56, 40, true);
    v.setUint16(0x58, 40, true);
    for (let o = 0x5a; o < 0x64; o += 2) v.setUint16(o, 20, true);
  }
  return out;
}

function buildIndependentGen3Save(
  game: RawGen3Game,
  opts: {
    trainerName?: string;
    tid?: number;
    sid?: number;
    counters?: readonly [number, number];
    playtimeHoursBase?: number;
    party?: RawGen3MonSpec[];
    partyCountOverride?: number;
    partyCountPadding?: readonly [number, number, number];
    boxes?: Array<{ box: number; slot: number; mon?: RawGen3MonSpec; rawBytes?: Uint8Array }>;
    currentBox?: number;
    currentBoxPadding?: readonly [number, number, number];
    bagItems?: Array<{ pocket: RawGen3BagPocket; slot?: number; itemId: number; qty?: number }>;
    paddingWrites?: Array<{ slot?: 0 | 1; sectionId: number; offset: number; byte: number }>;
    corruptSlotChecksums?: Array<{ slot: 0 | 1; sectionId: number }>;
    sectionSaveIndexOverrides?: Array<{ slot: 0 | 1; sectionId: number; saveIndex: number }>;
    slotSignatures?: readonly [number, number];
    blankSlot?: { slot: 0 | 1; fill: 0x00 | 0xff };
    rsBattleTowerCode?: number;
  } = {},
): Uint8Array {
  const data = new Uint8Array(0x20000);
  const key = game === "rs" ? 0 : 0xa1b2c3d4;
  const key16 = key & 0xffff;
  const tid = opts.tid ?? 0x1092;
  const sid = opts.sid ?? 0x1234;
  const otid = ((sid << 16) | tid) >>> 0;
  const counters = opts.counters ?? ([7, 8] as const);
  const rotations = [3, 9] as const;
  const partyBase = game === "frlg" ? 0x34 : 0x234;
  const moneyOff = game === "frlg" ? 0x290 : 0x490;
  const trueLens = TRUE_SECTION_LENS[game];
  const hoursBase = opts.playtimeHoursBase ?? 5;

  for (const slot of [0, 1] as const) {
    const sb2 = new Uint8Array(0xf80);
    const sb1 = new Uint8Array(0xf80 * 4);
    const pc = new Uint8Array(0xf80 * 9);
    const v2 = new DataView(sb2.buffer);
    const v1 = new DataView(sb1.buffer);
    const vpc = new DataView(pc.buffer);

    sb2.fill(0xff, 0, 8);
    sb2.set(encodeRawGen3Text(opts.trainerName ?? "TEST").slice(0, 7), 0);
    v2.setUint16(0x0a, tid, true);
    v2.setUint16(0x0c, sid, true);
    v2.setUint16(0x0e, hoursBase + slot, true);
    if (game === "frlg") {
      v2.setUint32(0xac, 1, true);
      v2.setUint32(0xf20, key, true);
    } else if (game === "emerald") {
      v2.setUint32(0xac, key, true);
      sb2[0xef1] = 0xff;
      sb2[0xef9] = 0xff;
    } else if (opts.rsBattleTowerCode !== undefined) {
      v2.setUint32(0xac, opts.rsBattleTowerCode >>> 0, true);
    }

    const party = opts.party ?? [
      { pid: 0x0badf00d, otid, species: internalSpeciesOf(252), exp: 5460, level: 20, nick: "TREECKO" },
    ];
    v1.setUint8(partyBase, opts.partyCountOverride ?? party.length);
    if (opts.partyCountPadding) {
      sb1[partyBase + 1] = opts.partyCountPadding[0];
      sb1[partyBase + 2] = opts.partyCountPadding[1];
      sb1[partyBase + 3] = opts.partyCountPadding[2];
    }
    party.forEach((m, i) => sb1.set(encodeRawGen3Mon(m, true), partyBase + 4 + i * 100));
    v1.setUint32(moneyOff, (3000 ^ key) >>> 0, true);
    v1.setUint16(moneyOff + 4, (0 ^ key16) & 0xffff, true);

    for (const bagEntry of opts.bagItems ?? []) {
      const slotOff = BAG_POCKET_OFFSETS[game][bagEntry.pocket] + (bagEntry.slot ?? 0) * 4;
      v1.setUint16(slotOff, bagEntry.itemId & 0xffff, true);
      v1.setUint16(slotOff + 2, ((bagEntry.qty ?? 1) ^ key16) & 0xffff, true);
    }

    vpc.setUint8(0, opts.currentBox ?? 0);
    if (opts.currentBoxPadding) {
      pc[1] = opts.currentBoxPadding[0];
      pc[2] = opts.currentBoxPadding[1];
      pc[3] = opts.currentBoxPadding[2];
    }
    for (const entry of opts.boxes ?? []) {
      const boxOff = 4 + (entry.box * 30 + entry.slot) * 80;
      if (entry.rawBytes) {
        pc.set(entry.rawBytes.subarray(0, 80), boxOff);
      } else if (entry.mon) {
        pc.set(encodeRawGen3Mon(entry.mon, false), boxOff);
      }
    }
    for (let i = 0; i < 14; i += 1) {
      pc.fill(0xff, 0x8344 + i * 9, 0x8344 + (i + 1) * 9);
      pc.set(encodeRawGen3Text(`BOX${i + 1}`).slice(0, 8), 0x8344 + i * 9);
    }

    for (let id = 0; id < 14; id += 1) {
      const off = slot * 0xe000 + ((id + rotations[slot]) % 14) * 0x1000;
      const src = id === 0 ? sb2 : id <= 4 ? sb1.subarray((id - 1) * 0xf80) : pc.subarray((id - 5) * 0xf80);
      data.set(src.subarray(0, trueLens[id]), off);
      for (const pw of opts.paddingWrites ?? []) {
        if ((pw.slot ?? 1) === slot && pw.sectionId === id) {
          data[off + pw.offset] = pw.byte & 0xff;
        }
      }
      const dv = new DataView(data.buffer);
      dv.setUint16(off + 0xff4, id, true);
      // Authentic per-variant checksum over each game's true pret section size.
      let csum = computeGen3SectorChecksum(data, off, trueLens[id]);
      if (opts.corruptSlotChecksums?.some((c) => c.slot === slot && c.sectionId === id)) {
        csum = (csum ^ 0x0001) & 0xffff;
      }
      dv.setUint16(off + 0xff6, csum, true);
      dv.setUint32(off + 0xff8, (opts.slotSignatures?.[slot] ?? 0x08012025) >>> 0, true);
      const override = opts.sectionSaveIndexOverrides?.find((o) => o.slot === slot && o.sectionId === id);
      dv.setUint32(off + 0xffc, (override ? override.saveIndex : counters[slot]) >>> 0, true);
    }
  }

  if (opts.blankSlot) {
    const start = opts.blankSlot.slot * 0xe000;
    data.fill(opts.blankSlot.fill, start, start + 0xe000);
  }

  return data;
}

function stripAdditiveFields(parsed: ParsedSaveFile) {
  const { nonVanillaLayout: _n, occupiedPokemonSlots: _o, badgeNumbers: _b, ...rest } = parsed;
  return rest;
}

function assertBytesEqual(actual: Uint8Array, expected: Uint8Array): void {
  expect(actual.length).toBe(expected.length);
  expect(Buffer.compare(actual, expected)).toBe(0);
}

function assertReadOnlyAndUnmodified(
  bytes: Uint8Array,
  fileName: string,
  ctx: SaveWriteContext | undefined,
  patch: SaveEditPatch = { trainerEdit: { money: 9999 } },
) {
  const originalInput = bytes.slice();
  const snap = inspectSaveBufferForEditor(bytes, fileName, ctx);
  expect(snap.writable).toBe(false);
  expect(snap.readOnlyReason).toBeTruthy();
  const originalSnapBytes = snap.rawBytes.slice();
  expect(() => applySaveEdits(snap, patch, ctx)).toThrow(SaveParseError);
  assertBytesEqual(bytes, originalInput);
  assertBytesEqual(snap.rawBytes, originalSnapBytes);
  return snap;
}

const emeraldBundle = loadTestBundle("emerald");
const fireredBundle = loadTestBundle("firered");
const rubyBundle = loadTestBundle("ruby");
const runAndBunBundle = loadTestBundle("run-and-bun");
const radicalRedBundle = loadTestBundle("radical-red");
const platinumBundle = loadTestBundle("platinum");

const emeraldCtx = buildSaveWriteContext(emeraldBundle);
const fireredCtx = buildSaveWriteContext(fireredBundle);
const rubyCtx = buildSaveWriteContext(rubyBundle);
const runAndBunCtx = buildSaveWriteContext(runAndBunBundle);
const radicalRedCtx = buildSaveWriteContext(radicalRedBundle);

describe("Gen 3 parser equivalence with 129a0ad", () => {
  const OT = 0x12341092;
  const DEFAULT_BOX_META = Array.from({ length: 14 }, (_, index) => ({ index, name: `BOX${index + 1}` }));
  const SYNTHETIC_BOX_META = Array.from({ length: 14 }, (_, index) => ({ index, name: `Box ${index + 1}` }));
  const DEFAULT_IVS = { hp: 10, attack: 11, defense: 12, speed: 13, sp_atk: 14, sp_def: 15 };
  const ZERO_EVS = { hp: 0, attack: 0, defense: 0, speed: 0, sp_atk: 0, sp_def: 0 };

  it("matches 129a0ad parse output on every existing Gen 3 synthetic fixture in scripts/synthetic/gba.ts", () => {
    const expectedMons = {
      party: [
        {
          saveIdentity: "g3:00000078:305402002",
          speciesNationalId: 25,
          formIndex: 0,
          nickname: "SPARK",
          level: 20,
          exp: 8000,
          abilityId: null,
          abilitySlot: 0,
          natureIndex: 20,
          heldItemId: 0,
          moveIds: [84],
          ivs: { hp: 24, attack: 19, defense: 21, speed: 8, sp_atk: 3, sp_def: 9 },
          evs: ZERO_EVS,
          metLocationId: 0,
          isEgg: false,
          isParty: true,
          partySlot: 0,
        },
      ],
      boxes: [
        {
          saveIdentity: "g3:00000090:305402002",
          speciesNationalId: 16,
          formIndex: 0,
          nickname: "WING",
          level: null,
          exp: 560,
          abilityId: null,
          abilitySlot: 0,
          natureIndex: 19,
          heldItemId: 0,
          moveIds: [33],
          ivs: { hp: 24, attack: 19, defense: 21, speed: 8, sp_atk: 3, sp_def: 9 },
          evs: ZERO_EVS,
          metLocationId: 0,
          isEgg: false,
          isParty: false,
          boxIndex: 0,
          boxSlot: 0,
        },
      ],
    };

    for (const [game, gameHint, gameHintLabel] of [
      ["ruby", "ruby", "Gen 3 · Ruby / Sapphire"],
      ["emerald", "emerald", "Gen 3 · Emerald"],
      ["firered", "firered", "Gen 3 · FireRed / LeafGreen"],
    ] as const) {
      const parsed = parseGen3Save(gba(game), `${game}.sav`);
      expect(stripAdditiveFields(parsed), game).toEqual({
        generation: 3,
        gameHint,
        gameHintLabel,
        trainerName: "TEST",
        trainerId: 4242,
        secretId: 4660,
        trainerGender: "male",
        badgeCount: 0,
        saveCounter: 11,
        playtimeSeconds: 39600,
        pcBoxesComplete: true,
        ...expectedMons,
        boxMeta: SYNTHETIC_BOX_META,
        fileName: `${game}.sav`,
      });
    }
  });

  it("matches 129a0ad parse output for Run & Bun species IDs 252–276, Pal Park cleared slots, Bad Eggs, out-of-range species, and non-zero padding", () => {
    // 1. Internal species IDs 252–276 (used by Run & Bun for Treecko, Mudkip, Taillow, etc.)
    const rnbSave = buildIndependentGen3Save("emerald", {
      trainerName: "RNB",
      party: [
        { pid: 0x11110001, otid: OT, species: 252, exp: 5460, level: 20, nick: "TREECKO" },
        { pid: 0x11110002, otid: OT, species: 258, exp: 6000, level: 21, nick: "MUDKIP" },
      ],
      boxes: [
        { box: 0, slot: 3, mon: { pid: 0x11110003, otid: OT, species: 276, exp: 3000, nick: "TAILLOW" } },
      ],
    });
    expect(stripAdditiveFields(parseGen3Save(rnbSave, "rnb-ids.sav"))).toEqual({
      generation: 3,
      gameHint: "emerald",
      gameHintLabel: "Gen 3 · Emerald",
      trainerName: "RNB",
      trainerId: 4242,
      secretId: 4660,
      trainerGender: "male",
      badgeCount: 0,
      saveCounter: 8,
      playtimeSeconds: 21600,
      pcBoxesComplete: true,
      party: [
        {
          saveIdentity: "g3:11110001:305402002",
          speciesNationalId: 252,
          formIndex: 0,
          nickname: "TREECKO",
          level: 20,
          exp: 5460,
          abilityId: null,
          abilitySlot: 0,
          natureIndex: 10,
          heldItemId: 0,
          moveIds: [33],
          ivs: DEFAULT_IVS,
          evs: ZERO_EVS,
          metLocationId: 16,
          isEgg: false,
          isParty: true,
          partySlot: 0,
        },
        {
          saveIdentity: "g3:11110002:305402002",
          speciesNationalId: 258,
          formIndex: 0,
          nickname: "MUDKIP",
          level: 21,
          exp: 6000,
          abilityId: null,
          abilitySlot: 0,
          natureIndex: 11,
          heldItemId: 0,
          moveIds: [33],
          ivs: DEFAULT_IVS,
          evs: ZERO_EVS,
          metLocationId: 16,
          isEgg: false,
          isParty: true,
          partySlot: 1,
        },
      ],
      boxes: [
        {
          saveIdentity: "g3:11110003:305402002",
          speciesNationalId: 276,
          formIndex: 0,
          nickname: "TAILLOW",
          level: null,
          exp: 3000,
          abilityId: null,
          abilitySlot: 0,
          natureIndex: 12,
          heldItemId: 0,
          moveIds: [33],
          ivs: DEFAULT_IVS,
          evs: ZERO_EVS,
          metLocationId: 16,
          isEgg: false,
          isParty: false,
          boxIndex: 0,
          boxSlot: 3,
        },
      ],
      boxMeta: DEFAULT_BOX_META,
      fileName: "rnb-ids.sav",
    });

    const expectedTreecko = {
      saveIdentity: "g3:0badf00d:305402002",
      speciesNationalId: 252,
      formIndex: 0,
      nickname: "TREECKO",
      level: 20,
      exp: 5460,
      abilityId: null,
      abilitySlot: 0,
      natureIndex: 7,
      heldItemId: 0,
      moveIds: [33],
      ivs: DEFAULT_IVS,
      evs: ZERO_EVS,
      metLocationId: 16,
      isEgg: false,
      isParty: true,
      partySlot: 0,
    };

    // 2. Pal Park–cleared box slot (non-zero PID/OTID, species=0, hasSpecies cleared, valid checksum)
    const palParkSave = buildIndependentGen3Save("emerald", {
      trainerName: "MAY",
      party: [{ pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20, nick: "TREECKO" }],
      boxes: [
        { box: 0, slot: 0, mon: { pid: 0x22223333, otid: OT, species: 0, flagsByte: 0x00, exp: 12000, moves: [33, 45], nick: "MIGRATED" } },
        { box: 0, slot: 1, mon: { pid: 0x44445555, otid: OT, species: 25, exp: 4000, nick: "PIKA" } },
      ],
    });
    expect(stripAdditiveFields(parseGen3Save(palParkSave, "pal-park.sav"))).toEqual({
      generation: 3,
      gameHint: "emerald",
      gameHintLabel: "Gen 3 · Emerald",
      trainerName: "MAY",
      trainerId: 4242,
      secretId: 4660,
      trainerGender: "male",
      badgeCount: 0,
      saveCounter: 8,
      playtimeSeconds: 21600,
      pcBoxesComplete: true,
      party: [expectedTreecko],
      boxes: [
        {
          saveIdentity: "g3:44445555:305402002",
          speciesNationalId: 25,
          formIndex: 0,
          nickname: "PIKA",
          level: null,
          exp: 4000,
          abilityId: null,
          abilitySlot: 0,
          natureIndex: 6,
          heldItemId: 0,
          moveIds: [33],
          ivs: DEFAULT_IVS,
          evs: ZERO_EVS,
          metLocationId: 16,
          isEgg: false,
          isParty: false,
          boxIndex: 0,
          boxSlot: 1,
        },
      ],
      boxMeta: DEFAULT_BOX_META,
      fileName: "pal-park.sav",
    });

    // 3. Bad Egg (corrupted substruct checksum)
    const badEggSave = buildIndependentGen3Save("emerald", {
      trainerName: "MAY",
      party: [{ pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20, nick: "TREECKO" }],
      boxes: [
        { box: 0, slot: 2, mon: { pid: 0xdeadbeef, otid: OT, species: 25, flagsByte: 0x05, isEgg: true, corruptChecksum: true, nick: "BADEGG" } },
      ],
    });
    expect(stripAdditiveFields(parseGen3Save(badEggSave, "bad-egg.sav"))).toEqual({
      generation: 3,
      gameHint: "emerald",
      gameHintLabel: "Gen 3 · Emerald",
      trainerName: "MAY",
      trainerId: 4242,
      secretId: 4660,
      trainerGender: "male",
      badgeCount: 0,
      saveCounter: 8,
      playtimeSeconds: 21600,
      pcBoxesComplete: true,
      party: [expectedTreecko],
      boxes: [],
      boxMeta: DEFAULT_BOX_META,
      fileName: "bad-egg.sav",
    });

    // 4. Out-of-range species (> 411)
    const outOfRangeSave = buildIndependentGen3Save("emerald", {
      trainerName: "HACK",
      party: [
        { pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20, nick: "TREECKO" },
        { pid: 0x66667777, otid: OT, species: 0x03a0, exp: 8000, level: 25, nick: "GEN8MON" },
      ],
      boxes: [{ box: 1, slot: 5, mon: { pid: 0x88889999, otid: OT, species: 0x0400, exp: 9000, nick: "BOXGEN9" } }],
    });
    expect(stripAdditiveFields(parseGen3Save(outOfRangeSave, "out-of-range.sav"))).toEqual({
      generation: 3,
      gameHint: "emerald",
      gameHintLabel: "Gen 3 · Emerald",
      trainerName: "HACK",
      trainerId: 4242,
      secretId: 4660,
      trainerGender: "male",
      badgeCount: 0,
      saveCounter: 8,
      playtimeSeconds: 21600,
      pcBoxesComplete: true,
      party: [expectedTreecko],
      boxes: [],
      boxMeta: DEFAULT_BOX_META,
      fileName: "out-of-range.sav",
    });

    // 5. Non-zero padding (both active-slot Emerald sec 13 and FireRed Slot B fallback to Slot A)
    const emeraldPadSave = buildIndependentGen3Save("emerald", {
      trainerName: "PAD",
      paddingWrites: [{ sectionId: 13, offset: 0x07d0, byte: 0x55 }],
    });
    expect(stripAdditiveFields(parseGen3Save(emeraldPadSave, "pad-emerald.sav"))).toEqual({
      generation: 3,
      gameHint: "emerald",
      gameHintLabel: "Gen 3 · Emerald",
      trainerName: "PAD",
      trainerId: 4242,
      secretId: 4660,
      trainerGender: "male",
      badgeCount: 0,
      saveCounter: 8,
      playtimeSeconds: 21600,
      pcBoxesComplete: true,
      party: [expectedTreecko],
      boxes: [],
      boxMeta: DEFAULT_BOX_META,
      fileName: "pad-emerald.sav",
    });

    const frFallbackSave = buildIndependentGen3Save("frlg", {
      trainerName: "RED",
      counters: [10, 11],
      paddingWrites: [{ slot: 1, sectionId: 0, offset: 0x0f24, byte: 0x42 }],
    });
    expect(stripAdditiveFields(parseGen3Save(frFallbackSave, "pad-frlg.sav"))).toEqual({
      generation: 3,
      gameHint: "firered",
      gameHintLabel: "Gen 3 · FireRed / LeafGreen",
      trainerName: "RED",
      trainerId: 4242,
      secretId: 4660,
      trainerGender: "male",
      badgeCount: 0,
      saveCounter: 10, // Falls back to Slot A, matching 129a0ad
      playtimeSeconds: 18000,
      pcBoxesComplete: true,
      party: [expectedTreecko],
      boxes: [],
      boxMeta: DEFAULT_BOX_META,
      fileName: "pad-frlg.sav",
    });
  });
});

describe("Gen 3 save-intrinsic editor guard", () => {
  const OT = 0x12341092;

  it("locks editor read-only when a newer structurally complete slot fails vanilla checksum validation and parser falls back to the older slot (item 1)", () => {
    // Reproduced CFRU case: FireRed Slot B (counter 11) has data at 0xF24 with an authentic
    // FireRed checksum over 0xF24. Slot A (counter 10) is clean.
    const cfruFallback = buildIndependentGen3Save("frlg", {
      counters: [10, 11],
      paddingWrites: [{ slot: 1, sectionId: 0, offset: 0x0f24, byte: 0x42 }],
    });
    const frSnap = assertReadOnlyAndUnmodified(cfruFallback, "cfru.sav", fireredCtx);
    expect(frSnap.parsed.saveCounter).toBe(10); // Parser still reads Slot A for display/sync
    expect(frSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(false);
    expect(frSnap.readOnlyReason).toMatch(/cannot verify/i);
    expect(frSnap.readOnlyReason).toMatch(/Slot B, save counter 11/);
    expect(frSnap.readOnlyReason).toMatch(/disabled to protect/i);
    expect(frSnap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);

    // Reverse slot order: newer Slot A (counter 12) fails checksum, falls back to clean Slot B (counter 11).
    const slotANewerFailed = buildIndependentGen3Save("frlg", {
      counters: [12, 11],
      paddingWrites: [{ slot: 0, sectionId: 0, offset: 0x0f24, byte: 0x42 }],
    });
    const slotASnap = assertReadOnlyAndUnmodified(slotANewerFailed, "slot-a-newer.sav", fireredCtx);
    expect(slotASnap.parsed.saveCounter).toBe(11);
    expect(slotASnap.readOnlyReason).toMatch(/Slot A, save counter 12/);
    expect(slotASnap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);

    // Ruby/Sapphire Slot B (counter 11) with data at 0xC40 in sec 4 and authentic RS checksum over 0xC40.
    const rsFallback = buildIndependentGen3Save("rs", {
      counters: [10, 11],
      paddingWrites: [{ slot: 1, sectionId: 4, offset: 0x0c40, byte: 0x07 }],
    });
    const rsSnap = assertReadOnlyAndUnmodified(rsFallback, "rs-fallback.sav", rubyCtx);
    expect(rsSnap.parsed.saveCounter).toBe(10);

    // Control: interrupted mid-save in newer Slot B (inconsistent save indices across sections)
    // is NOT structurally complete, so clean Slot A remains writable.
    const interruptedWrite = buildIndependentGen3Save("frlg", {
      counters: [10, 11],
      corruptSlotChecksums: [{ slot: 1, sectionId: 0 }],
      sectionSaveIndexOverrides: [{ slot: 1, sectionId: 13, saveIndex: 9 }],
    });
    expect(inspectSaveBufferForEditor(interruptedWrite, "interrupted.sav", fireredCtx).writable).toBe(true);

    // Under the order-independent slot rule, any structurally complete unparsed slot that failed
    // validation (even with a lower numeric counter, e.g. wrap or backup corruption) locks read-only.
    const olderBackupBad = buildIndependentGen3Save("frlg", {
      counters: [10, 11],
      corruptSlotChecksums: [{ slot: 0, sectionId: 0 }],
    });
    const olderBadSnap = assertReadOnlyAndUnmodified(olderBackupBad, "older-bad.sav", fireredCtx);
    expect(olderBadSnap.parsed.saveCounter).toBe(11);
    expect(olderBadSnap.readOnlyReason).toMatch(/Slot A, save counter 10/);
  });

  it("locks editor read-only when an unparsed Gen 3 slot carries a consistent custom signature (CFRU)", () => {
    // CFRU custom signature in newer Slot B (CUSTOM_FILE_SIGNATURE = 0x08012026) while Slot A is clean vanilla.
    const customSigSlotB = buildIndependentGen3Save("frlg", {
      counters: [10, 11],
      slotSignatures: [0x08012025, 0x08012026],
    });
    const customSigSnap = assertReadOnlyAndUnmodified(customSigSlotB, "cfru-custom-sig.sav", fireredCtx);
    expect(customSigSnap.parsed.saveCounter).toBe(10); // Parser still reads clean Slot A
    expect(customSigSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(false);
    expect(customSigSnap.readOnlyReason).toMatch(/Slot B, save counter 11/);
    expect(customSigSnap.readOnlyReason).toMatch(/0x08012026/);

    // Reverse slot order: custom signature in Slot A while Slot B is clean vanilla.
    const customSigSlotA = buildIndependentGen3Save("emerald", {
      counters: [12, 11],
      slotSignatures: [0x13572468, 0x08012025],
    });
    const customSigASnap = assertReadOnlyAndUnmodified(customSigSlotA, "custom-sig-a.sav", emeraldCtx);
    expect(customSigASnap.parsed.saveCounter).toBe(11);
    expect(customSigASnap.readOnlyReason).toMatch(/Slot A, save counter 12/);
    expect(customSigASnap.readOnlyReason).toMatch(/0x13572468/);
  });

  it("locks editor read-only on Gen 3 save counter wrap (0xFFFFFFFF -> 0) when the wrapped slot fails validation", () => {
    const wrapChecksumFail = buildIndependentGen3Save("frlg", {
      counters: [0xffffffff, 0],
      paddingWrites: [{ slot: 1, sectionId: 0, offset: 0x0f24, byte: 0x42 }],
    });
    const wrapSnap = assertReadOnlyAndUnmodified(wrapChecksumFail, "wrap-checksum.sav", fireredCtx);
    expect(wrapSnap.parsed.saveCounter).toBe(0xffffffff);
    expect(wrapSnap.readOnlyReason).toMatch(/Slot B, save counter 0/);

    const wrapCustomSig = buildIndependentGen3Save("frlg", {
      counters: [0xffffffff, 0],
      slotSignatures: [0x08012025, 0x08012099],
    });
    const wrapSigSnap = assertReadOnlyAndUnmodified(wrapCustomSig, "wrap-sig.sav", fireredCtx);
    expect(wrapSigSnap.parsed.saveCounter).toBe(0xffffffff);
    expect(wrapSigSnap.readOnlyReason).toMatch(/Slot B, save counter 0/);
  });

  it("locks editor read-only when the parsed Gen 3 slot has mixed save counters across its 14 sections", () => {
    const mixedParsedCounters = buildIndependentGen3Save("emerald", {
      counters: [7, 8],
      sectionSaveIndexOverrides: [{ slot: 1, sectionId: 13, saveIndex: 6 }],
    });
    const mixedSnap = assertReadOnlyAndUnmodified(mixedParsedCounters, "mixed-counters.sav", emeraldCtx);
    expect(mixedSnap.parsed.saveCounter).toBe(8);
    expect(mixedSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(false);
    expect(mixedSnap.readOnlyReason).toMatch(/Slot B.*mixed save counters/i);
  });

  it("keeps healthy vanilla Gen 3 saves writable when the second slot is blank or both rotated slots are valid", () => {
    // First-ever vanilla saves with blank second slot (both 0xFF erased flash and 0x00 zero-filled,
    // in either Slot B or Slot A) stay writable.
    for (const [slot, fill] of [
      [1, 0xff],
      [1, 0x00],
      [0, 0xff],
      [0, 0x00],
    ] as const) {
      const firstSave = buildIndependentGen3Save("emerald", {
        counters: [1, 1],
        blankSlot: { slot, fill },
      });
      const snap = inspectSaveBufferForEditor(firstSave, `first-${slot}-${fill}.sav`, emeraldCtx);
      expect(snap.writable, `blank slot ${slot} fill 0x${fill.toString(16)}`).toBe(true);
      expect(snap.parsed.nonVanillaLayout, `blank slot ${slot} fill 0x${fill.toString(16)}`).toBeUndefined();
      expect(applySaveEdits(snap, { trainerEdit: { money: 7777 } }, emeraldCtx).reparsed.saveCounter).toBe(1);
    }

    // Blank-flash signature patterns (0x00000000 / 0xFFFFFFFF) in an unparsed slot never trip the guard.
    for (const blankSig of [0x00000000, 0xffffffff] as const) {
      const blankSigSave = buildIndependentGen3Save("frlg", {
        counters: [5, 6],
        slotSignatures: [0x08012025, blankSig],
      });
      expect(inspectSaveBufferForEditor(blankSigSave, `blank-sig-${blankSig}.sav`, fireredCtx).writable).toBe(true);
    }

    // Healthy alternating vanilla save with two valid rotated slots stays writable.
    const twoValidSlots = buildIndependentGen3Save("emerald", { counters: [14, 15] });
    const twoValidSnap = inspectSaveBufferForEditor(twoValidSlots, "two-valid.sav", emeraldCtx);
    expect(twoValidSnap.writable).toBe(true);
    expect(twoValidSnap.parsed.nonVanillaLayout).toBeUndefined();
    expect(twoValidSnap.parsed.saveCounter).toBe(15);
    expect(applySaveEdits(twoValidSnap, { trainerEdit: { money: 8888 } }, emeraldCtx).reparsed.saveCounter).toBe(15);
  });

  it("locks saves with out-of-range species (> 411) and Run & Bun species (252–276) while keeping 252–276 in party/boxes (item 2)", () => {
    const hackSave = buildIndependentGen3Save("emerald", {
      party: [
        { pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20, nick: "TREECKO" },
        { pid: 0x22223333, otid: OT, species: 0x03a0, exp: 8000, level: 20, nick: "HACKMON" },
      ],
    });

    for (const [label, ctx] of [
      ["vanilla Emerald run", emeraldCtx],
      ["Run & Bun hack run", runAndBunCtx],
      ["no context", undefined],
    ] as const) {
      const snap = assertReadOnlyAndUnmodified(hackSave, "rnb.sav", ctx, {
        pokemonEdits: { "party:0": { level: 25 } },
      });
      expect(snap.parsed.occupiedPokemonSlots, label).toBe(2);
      expect(snap.parsed.nonVanillaLayout?.hasOutOfRangeIds, label).toBe(true);
      expect(snap.parsed.nonVanillaLayout?.unrepresentedSlots, label).toEqual([
        { isParty: true, partySlot: 1, reason: "unsupported-species", rawId: 0x03a0, nickname: "HACKMON" },
      ]);
      if (ctx !== runAndBunCtx) {
        expect(snap.readOnlyReason, label).toMatch(/non-vanilla/i);
        expect(snap.readOnlyReason, label).toMatch(/cannot verify/i);
        expect(snap.readOnlyReason, label).toMatch(/disabled to protect/i);
      }
    }

    // Internal species 252–276 (Run & Bun): still parsed into party/boxes like 129a0ad, but editor is read-only.
    const rnbIdsSave = buildIndependentGen3Save("emerald", {
      party: [{ pid: 0x11112222, otid: OT, species: 252, exp: 5000, level: 18, nick: "TREECKO" }],
      boxes: [{ box: 2, slot: 11, mon: { pid: 0x33334444, otid: OT, species: 0x0400, exp: 5000, nick: "BOXHACK" } }],
    });
    const rnbSnap = assertReadOnlyAndUnmodified(rnbIdsSave, "hack.sav", emeraldCtx, {
      pokemonEdits: { "party:0": { level: 25 } },
    });
    expect(rnbSnap.parsed.party).toHaveLength(1);
    expect(rnbSnap.parsed.party[0].speciesNationalId).toBe(252);
    expect(rnbSnap.parsed.party[0].saveIdentity).toBe(`g3:11112222:${OT}`);
    expect(rnbSnap.parsed.occupiedPokemonSlots).toBe(2);
    expect(rnbSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(true);
    expect(rnbSnap.parsed.nonVanillaLayout?.unrepresentedSlots).toEqual([
      { isParty: false, boxIndex: 2, boxSlot: 11, reason: "unsupported-species", rawId: 0x0400, nickname: "BOXHACK" },
    ]);
    expect(rnbSnap.readOnlyReason).toMatch(/2 Pokémon slots use a species ID outside vanilla Gen 3/);
  });

  it("treats legitimate Pal Park–cleared box slots as empty in parser and writer so vanilla saves stay writable (item 3)", () => {
    const palParkSave = buildIndependentGen3Save("emerald", {
      party: [
        { pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20, nick: "TREECKO" },
        { pid: 0x01020304, otid: OT, species: 25, exp: 6000, level: 22, nick: "PIKA" },
      ],
      boxes: [
        // Platinum Pal Park leaves PID, OTID, nickname, OT, moves, IVs intact while setting
        // species = 0, clearing hasSpecies (0x00), and recomputing a valid 16-bit checksum.
        {
          box: 0,
          slot: 0,
          mon: {
            pid: 0x22223333,
            otid: OT,
            species: 0,
            flagsByte: 0x00,
            exp: 12000,
            moves: [33, 45],
            nick: "MIGRATED",
          },
        },
      ],
    });

    const snap = inspectSaveBufferForEditor(palParkSave, "pal-park.sav", emeraldCtx);
    expect(snap.writable).toBe(true);
    expect(snap.readOnlyReason).toBeNull();
    expect(snap.parsed.nonVanillaLayout).toBeUndefined();
    expect(snap.parsed.boxes).toHaveLength(0);
    expect(snap.parsed.occupiedPokemonSlots).toBe(2); // Pal Park slot is NOT counted as occupied

    // Moving a party Pokémon directly into the Pal Park–cleared slot (Box 1, slot 0) lands
    // in Box 1 slot 0 because writerGen3 agrees the slot is empty.
    const moved = applySaveEdits(
      snap,
      { pokemonEdits: { "party:1": { moveTo: { isParty: false, boxIndex: 0, boxSlot: 0 } } } },
      emeraldCtx,
    );
    expect(moved.reparsed.party).toHaveLength(1);
    expect(moved.reparsed.boxes).toHaveLength(1);
    expect(moved.reparsed.boxes[0].boxIndex).toBe(0);
    expect(moved.reparsed.boxes[0].boxSlot).toBe(0);
    expect(moved.reparsed.boxes[0].nickname).toBe("PIKA");
    expect(moved.reparsed.occupiedPokemonSlots).toBe(2);
  });

  it("keeps save sync and auto-sync completely unaffected by a vanilla save with a Bad Egg (item 4)", () => {
    const initialBadEggBytes = buildIndependentGen3Save("emerald", {
      trainerName: "MAY",
      counters: [7, 8],
      playtimeHoursBase: 5,
      party: [{ pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20, nick: "TREECKO" }],
      boxes: [
        { box: 0, slot: 0, mon: { pid: 0xdeadbeef, otid: OT, species: 25, flagsByte: 0x05, isEgg: true, corruptChecksum: true, nick: "BADEGG" } },
      ],
    });
    const laterBadEggBytes = buildIndependentGen3Save("emerald", {
      trainerName: "MAY",
      counters: [8, 9],
      playtimeHoursBase: 6,
      party: [{ pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 9000, level: 23, nick: "TREECKO" }],
      boxes: [
        { box: 0, slot: 0, mon: { pid: 0xdeadbeef, otid: OT, species: 25, flagsByte: 0x05, isEgg: true, corruptChecksum: true, nick: "BADEGG" } },
      ],
    });
    const laterCleanBytes = buildIndependentGen3Save("emerald", {
      trainerName: "MAY",
      counters: [8, 9],
      playtimeHoursBase: 6,
      party: [{ pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 9000, level: 23, nick: "TREECKO" }],
    });

    const initialParsed = parseGen3Save(initialBadEggBytes, "emerald.sav");
    const laterBadEggParsed = parseGen3Save(laterBadEggBytes, "emerald.sav");
    const laterCleanParsed = parseGen3Save(laterCleanBytes, "emerald.sav");

    // Editor IS read-only with literally true wording (no "non-vanilla" or "ROM hack").
    const badEggSnap = assertReadOnlyAndUnmodified(laterBadEggBytes, "emerald.sav", emeraldCtx);
    expect(badEggSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(false);
    expect(badEggSnap.readOnlyReason).toBe(
      "This save contains data LockeLab cannot verify (1 occupied Pokémon slot failed its checksum). Editing is disabled to protect your save.",
    );

    // Sync mismatch warning is null regardless of nonVanillaLayout.
    expect(getSaveGameMismatchWarning(initialParsed, emeraldBundle)).toBeNull();
    expect(getSaveGameMismatchWarning(laterBadEggParsed, emeraldBundle)).toBeNull();

    // Accept the initial save into a run, then sync the newer save containing the same Bad Egg.
    const baseRun = createNewRun("emerald", "Emerald Run", []);
    const initialFp = { hash: "1".repeat(64), byteLength: initialBadEggBytes.byteLength, fileName: "emerald.sav" };
    const initialPlan = buildSaveSyncPlan(initialParsed, emeraldBundle, baseRun, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      fingerprint: initialFp,
    });
    const acceptedRun = {
      ...applySaveSyncPlan(baseRun, initialPlan, { fingerprint: initialFp }, emeraldBundle),
      lastSave: buildAcceptedSaveFingerprint(initialParsed, initialFp, emeraldBundle),
    };

    const laterFp = { hash: "2".repeat(64), byteLength: laterBadEggBytes.byteLength, fileName: "emerald.sav" };
    const badEggPlan = buildSaveSyncPlan(laterBadEggParsed, emeraldBundle, acceptedRun, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      source: "auto",
      fingerprint: laterFp,
    });
    const cleanPlan = buildSaveSyncPlan(laterCleanParsed, emeraldBundle, acceptedRun, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      source: "auto",
      fingerprint: laterFp,
    });

    expect(badEggPlan.warnings).toEqual([]);
    expect(badEggPlan.requiresReview).toBe(false);
    expect(badEggPlan.assessment).toEqual(cleanPlan.assessment);
    expect(badEggPlan.assessment.reasons).toEqual([]);
    expect(badEggPlan.assessment.isGameMismatch).toBe(false);
    expect(badEggPlan.assessment.severity).toBe("none");

    const autoEval = evaluateAutoSyncReview(
      laterBadEggParsed,
      badEggPlan,
      emeraldBundle,
      acceptedRun,
      0,
      null,
    );
    expect(autoEval.requiresReview).toBe(false);
    expect(autoEval.reasons).toEqual([]);
  });

  it("reads partyCount and currentBox as single bytes so adjacent padding bytes do not cause false 257 readings (item 6)", () => {
    // Adjacent padding byte 0x01 makes little-endian u32 read 0x00000101 = 257 while u8 is 1.
    const paddedHeaderSave = buildIndependentGen3Save("emerald", {
      party: [{ pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20, nick: "TREECKO" }],
      partyCountPadding: [0x01, 0x00, 0x00],
      currentBox: 1,
      currentBoxPadding: [0x01, 0x00, 0x00],
    });

    const snap = inspectSaveBufferForEditor(paddedHeaderSave, "padded-headers.sav", emeraldCtx);
    expect(snap.writable).toBe(true);
    expect(snap.parsed.nonVanillaLayout).toBeUndefined();
    expect(snap.parsed.party).toHaveLength(1);

    // Editing a party Pokémon still works and preserves the 3 adjacent padding bytes after playerPartyCount.
    const edited = applySaveEdits(snap, { pokemonEdits: { "party:0": { level: 25 } } }, emeraldCtx);
    expect(edited.reparsed.party[0].level).toBe(25);
    expect(inspectSaveBufferForEditor(edited.bytes, "padded-headers.sav", emeraldCtx).writable).toBe(true);
    // Verify the 3 padding bytes after u8 playerPartyCount in section 1 (slot B rotation=9 -> sec 1 at index 10) survived untouched.
    const sec1Off = 0xe000 + ((1 + 9) % 14) * 0x1000;
    expect(edited.bytes[sec1Off + 0x234]).toBe(1);
    expect(edited.bytes[sec1Off + 0x235]).toBe(0x01);
    expect(edited.bytes[sec1Off + 0x236]).toBe(0x00);
    expect(edited.bytes[sec1Off + 0x237]).toBe(0x00);

    // Genuine out-of-range single bytes still lock the editor without calling the save a ROM hack.
    const extraBoxSave = buildIndependentGen3Save("frlg", { currentBox: 14 });
    const boxSnap = assertReadOnlyAndUnmodified(extraBoxSave, "box15.sav", fireredCtx);
    expect(boxSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(false);
    expect(boxSnap.readOnlyReason).toMatch(/cannot verify/i);
    expect(boxSnap.readOnlyReason).toMatch(/PC box \(15\)/i);
    expect(boxSnap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);

    const extraPartySave = buildIndependentGen3Save("emerald", { partyCountOverride: 7 });
    const partySnap = assertReadOnlyAndUnmodified(extraPartySave, "party7.sav", emeraldCtx);
    expect(partySnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(false);
    expect(partySnap.readOnlyReason).toMatch(/cannot verify/i);
    expect(partySnap.readOnlyReason).toMatch(/party count \(7\)/i);
    expect(partySnap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);
  });

  it("locks on expanded bag items (> 376) in any pocket across Emerald, FireRed, and Ruby, while allowing item ID 376 (item 7)", () => {
    const pockets: readonly RawGen3BagPocket[] = ["items", "key-items", "balls", "tms", "berries"];

    for (const [game, ctx] of [
      ["emerald", emeraldCtx],
      ["frlg", fireredCtx],
      ["rs", rubyCtx],
    ] as const) {
      for (const pocket of pockets) {
        const expandedBag = buildIndependentGen3Save(game, {
          bagItems: [{ pocket, slot: 2, itemId: 377, qty: 1 }],
        });
        const snap = assertReadOnlyAndUnmodified(expandedBag, `${game}-${pocket}.sav`, ctx);
        expect(snap.parsed.nonVanillaLayout?.hasOutOfRangeIds, `${game}/${pocket}`).toBe(true);
        expect(snap.readOnlyReason, `${game}/${pocket}`).toMatch(/non-vanilla/i);
        expect(snap.readOnlyReason, `${game}/${pocket}`).toMatch(/item ID 377/);
        expect(snap.readOnlyReason, `${game}/${pocket}`).toMatch(/disabled to protect/i);
      }

      // Max vanilla Gen 3 item (376 = Old Sea Map) in a bag pocket stays writable.
      const maxVanillaBag = buildIndependentGen3Save(game, {
        bagItems: [{ pocket: "key-items", slot: 0, itemId: 376, qty: 1 }],
      });
      expect(inspectSaveBufferForEditor(maxVanillaBag, `${game}-376.sav`, ctx).writable, `${game} 376`).toBe(true);
    }
  });

  it("locks on failing Pokémon checksums, expanded moves (> 354), expanded held items (> 376), and active-slot non-zero padding with accurate wording", () => {
    // Failing party Pokémon checksum (Bad Egg)
    const badPartyChecksum = buildIndependentGen3Save("emerald", {
      party: [
        { pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20 },
        { pid: 0x55667788, otid: OT, species: internalSpeciesOf(255), exp: 5460, level: 20, corruptChecksum: true },
      ],
    });
    for (const ctx of [emeraldCtx, runAndBunCtx, undefined] as const) {
      const snap = assertReadOnlyAndUnmodified(badPartyChecksum, "bad-party.sav", ctx);
      expect(snap.parsed.nonVanillaLayout?.unrepresentedSlots).toEqual([
        { isParty: true, partySlot: 1, reason: "invalid-checksum" },
      ]);
      if (ctx !== runAndBunCtx) {
        expect(snap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(false);
        expect(snap.readOnlyReason).toMatch(/cannot verify/i);
        expect(snap.readOnlyReason).toMatch(/checksum/i);
        expect(snap.readOnlyReason).toMatch(/disabled to protect/i);
        expect(snap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);
      }
    }

    // Misaligned compressed PC box data (non-zero PID/OTID + payload failing checksum)
    const misalignedBox = new Uint8Array(80);
    misalignedBox[0] = 0x12;
    misalignedBox[4] = 0x34;
    misalignedBox[32] = 0x5a;
    const badBoxSave = buildIndependentGen3Save("frlg", {
      boxes: [
        { box: 0, slot: 0, mon: { pid: 0x99887766, otid: OT, species: 25, corruptChecksum: true } },
        { box: 0, slot: 1, rawBytes: misalignedBox },
      ],
    });
    const boxSnap = assertReadOnlyAndUnmodified(badBoxSave, "cfru-box.sav", fireredCtx);
    expect(boxSnap.parsed.nonVanillaLayout?.unrepresentedSlots).toEqual([
      { isParty: false, boxIndex: 0, boxSlot: 0, reason: "invalid-checksum" },
      { isParty: false, boxIndex: 0, boxSlot: 1, reason: "invalid-checksum" },
    ]);
    expect(boxSnap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);

    // Expanded move ID (> 354)
    const expandedMoveSave = buildIndependentGen3Save("emerald", {
      party: [{ pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), moves: [33, 355] }],
    });
    const moveSnap = assertReadOnlyAndUnmodified(expandedMoveSave, "move.sav", emeraldCtx);
    expect(moveSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(true);
    expect(moveSnap.readOnlyReason).toMatch(/non-vanilla/i);
    expect(moveSnap.readOnlyReason).toMatch(/move ID 355/);
    expect(assertReadOnlyAndUnmodified(expandedMoveSave, "move.sav", undefined).writable).toBe(false);

    // Expanded held item ID (> 376)
    const expandedItemSave = buildIndependentGen3Save("emerald", {
      party: [{ pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), item: 377 }],
    });
    const itemSnap = assertReadOnlyAndUnmodified(expandedItemSave, "item.sav", emeraldCtx);
    expect(itemSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(true);
    expect(itemSnap.readOnlyReason).toMatch(/non-vanilla/i);
    expect(itemSnap.readOnlyReason).toMatch(/item ID 377/);

    // Active-slot non-zero sector padding past both game's true size and Emerald's checksum length
    const emeraldSec13Pad = buildIndependentGen3Save("emerald", {
      paddingWrites: [{ sectionId: 13, offset: 0x07d0, byte: 0x01 }],
    });
    const emeraldPadSnap = assertReadOnlyAndUnmodified(emeraldSec13Pad, "pad-e.sav", emeraldCtx);
    expect(emeraldPadSnap.parsed.saveCounter).toBe(8);
    expect(emeraldPadSnap.parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(false);
    expect(emeraldPadSnap.readOnlyReason).toMatch(/cannot verify/i);
    expect(emeraldPadSnap.readOnlyReason).toMatch(/padding.*section 13/i);
    expect(emeraldPadSnap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);

    const frlgSec0PadAfterEmeraldLen = buildIndependentGen3Save("frlg", {
      paddingWrites: [{ sectionId: 0, offset: 0x0f2c, byte: 0x42 }],
    });
    const frPadSnap = assertReadOnlyAndUnmodified(frlgSec0PadAfterEmeraldLen, "pad-fr.sav", fireredCtx);
    expect(frPadSnap.parsed.saveCounter).toBe(8);
    expect(frPadSnap.readOnlyReason).toMatch(/padding.*section 0/i);
    expect(frPadSnap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);

    const rsSec4PadAfterEmeraldLen = buildIndependentGen3Save("rs", {
      paddingWrites: [{ sectionId: 4, offset: 0x0f08, byte: 0x07 }],
    });
    const rsPadSnap = assertReadOnlyAndUnmodified(rsSec4PadAfterEmeraldLen, "pad-rs.sav", rubyCtx);
    expect(rsPadSnap.parsed.saveCounter).toBe(8);
    expect(rsPadSnap.readOnlyReason).toMatch(/padding.*section 4/i);
    expect(rsPadSnap.readOnlyReason).not.toMatch(/non-vanilla|rom hack/i);
  });

  it("post-write integrity gate in applySaveEdits aborts without modifying the buffer even if snapshot.writable is bypassed", () => {
    const hackSave = buildIndependentGen3Save("emerald", {
      party: [
        { pid: 0x0badf00d, otid: OT, species: internalSpeciesOf(252), exp: 5460, level: 20 },
        { pid: 0x22223333, otid: OT, species: 0x03a0, exp: 8000, level: 20, nick: "HACKMON" },
      ],
    });
    const original = hackSave.slice();
    const snap = inspectSaveBufferForEditor(hackSave, "rnb.sav", emeraldCtx);
    const bypassed = {
      ...snap,
      writable: true,
      readOnlyReason: null,
      parsed: { ...snap.parsed, nonVanillaLayout: undefined },
    };
    expect(() =>
      applySaveEdits(bypassed, { pokemonEdits: { "party:0": { level: 25 } } }, emeraldCtx),
    ).toThrow(/Save integrity check failed/);
    assertBytesEqual(hackSave, original);
    assertBytesEqual(bypassed.rawBytes, original);
  });

  it("has no false positives on vanilla Emerald, FireRed, Ruby saves (including Eggs, max vanilla IDs, and synthetic gba fixtures)", () => {
    const vanillaEmerald = buildIndependentGen3Save("emerald", {
      party: [
        { pid: 0x0badf00d, otid: OT, species: 411, item: 376, moves: [354], exp: 12000, level: 25, nick: "CHIMECHO" },
        { pid: 0x13579bdf, otid: OT, species: internalSpeciesOf(252), isEgg: true, exp: 0, level: 5, nick: "EGG" },
      ],
      boxes: [{ box: 13, slot: 29, mon: { pid: 0x2468ace0, otid: OT, species: 410, item: 139, moves: [354] } }],
      bagItems: [{ pocket: "items", slot: 0, itemId: 376, qty: 1 }],
      currentBox: 13,
    });
    const eSnap = inspectSaveBufferForEditor(vanillaEmerald, "emerald.sav", emeraldCtx);
    expect(eSnap.writable).toBe(true);
    expect(eSnap.parsed.nonVanillaLayout).toBeUndefined();
    expect(eSnap.parsed.party).toHaveLength(1);
    expect(eSnap.parsed.occupiedPokemonSlots).toBe(3);
    const eEdited = applySaveEdits(eSnap, { trainerEdit: { money: 42000 } }, emeraldCtx);
    expect(inspectSaveBufferForEditor(eEdited.bytes, "emerald.sav", emeraldCtx).trainer.money).toBe(42000);

    const vanillaFireRed = buildIndependentGen3Save("frlg");
    const frSnap = inspectSaveBufferForEditor(vanillaFireRed, "firered.sav", fireredCtx);
    expect(frSnap.writable).toBe(true);
    expect(frSnap.parsed.nonVanillaLayout).toBeUndefined();
    expect(applySaveEdits(frSnap, { trainerEdit: { money: 12345 } }, fireredCtx).reparsed.gameHint).toBe("firered");

    const vanillaRubyWithBattleTower = buildIndependentGen3Save("rs", { rsBattleTowerCode: 0x00abcdef });
    const rsSnap = inspectSaveBufferForEditor(vanillaRubyWithBattleTower, "ruby.sav", rubyCtx);
    expect(rsSnap.writable).toBe(true);
    expect(rsSnap.parsed.gameHint).toBe("ruby");
    expect(rsSnap.parsed.nonVanillaLayout).toBeUndefined();
    expect(applySaveEdits(rsSnap, { trainerEdit: { money: 9876 } }, rubyCtx).reparsed.gameHint).toBe("ruby");

    for (const [game, ctx] of [
      ["ruby", rubyCtx],
      ["emerald", emeraldCtx],
      ["firered", fireredCtx],
    ] as const) {
      const fixture = gba(game);
      const snapWithCtx = inspectSaveBufferForEditor(fixture, `${game}.sav`, ctx);
      expect(snapWithCtx.writable, `${game} with ctx`).toBe(true);
      expect(snapWithCtx.parsed.nonVanillaLayout, `${game} nonVanillaLayout`).toBeUndefined();
      expect(inspectSaveBufferForEditor(fixture, `${game}.sav`).writable, `${game} no ctx`).toBe(true);
      const res = applySaveEdits(snapWithCtx, { trainerEdit: { money: 54321 } }, ctx);
      expect(inspectSaveBufferForEditor(res.bytes, `${game}.sav`, ctx).trainer.money).toBe(54321);
    }

    // Run-level ROM hack guard still locks even a clean-looking save inside Radical Red / Run & Bun runs.
    expect(inspectSaveBufferForEditor(vanillaFireRed, "rr.sav", radicalRedCtx).writable).toBe(false);
    expect(inspectSaveBufferForEditor(vanillaEmerald, "rnb.sav", runAndBunCtx).writable).toBe(false);
  });
});

describe("Save Editor game, generation, and trainer mismatch block", () => {
  const lastEmeraldSave: AcceptedSaveFingerprint = {
    hash: "a".repeat(64),
    fileName: "emerald.sav",
    byteLength: 0x20000,
    acceptedAt: "2026-01-01T00:00:00.000Z",
    generation: 3,
    gameHint: "emerald",
    gameHintLabel: "Gen 3 · Emerald",
    trainerName: "MAY",
    trainerId: 12345,
    secretId: 54321,
    saveCounter: 8,
    playtimeSeconds: 3600,
    badgeCount: 2,
    totalPokemonCount: 1,
    maxLevel: 20,
    totalExp: 5460,
    pcBoxesComplete: true,
  };

  it("flags wrong game, wrong generation, and different trainer via the shared reconcile check", () => {
    const matchingEmerald = inspectSaveBufferForEditor(
      buildIndependentGen3Save("emerald", { trainerName: "MAY", tid: 12345, sid: 54321 }),
      "emerald.sav",
      emeraldCtx,
    ).parsed;
    expect(assessSaveIdentityMismatch(matchingEmerald, emeraldBundle, lastEmeraldSave).hasMismatch).toBe(false);

    // Same generation, wrong game (FireRed in Emerald run)
    const frParsed = inspectSaveBufferForEditor(
      buildIndependentGen3Save("frlg", { trainerName: "MAY", tid: 12345, sid: 54321 }),
      "firered.sav",
      emeraldCtx,
    ).parsed;
    const frMismatch = assessSaveIdentityMismatch(frParsed, emeraldBundle, lastEmeraldSave);
    expect(frMismatch.isGameMismatch).toBe(true);
    expect(frMismatch.hasMismatch).toBe(true);

    // Different generation (Gen 3 save in Gen 4 Platinum run)
    const genMismatch = assessSaveIdentityMismatch(matchingEmerald, platinumBundle, undefined);
    expect(genMismatch.isGameMismatch).toBe(true);
    expect(genMismatch.hasMismatch).toBe(true);

    // Different trainer ID, different secret ID, or different trainer name
    const diffTid = inspectSaveBufferForEditor(
      buildIndependentGen3Save("emerald", { trainerName: "MAY", tid: 55555, sid: 54321 }),
      "other-tid.sav",
      emeraldCtx,
    ).parsed;
    expect(assessSaveIdentityMismatch(diffTid, emeraldBundle, lastEmeraldSave).isTrainerMismatch).toBe(true);

    const diffSid = inspectSaveBufferForEditor(
      buildIndependentGen3Save("emerald", { trainerName: "MAY", tid: 12345, sid: 11111 }),
      "other-sid.sav",
      emeraldCtx,
    ).parsed;
    expect(assessSaveIdentityMismatch(diffSid, emeraldBundle, lastEmeraldSave).isTrainerMismatch).toBe(true);

    const diffName = inspectSaveBufferForEditor(
      buildIndependentGen3Save("emerald", { trainerName: "BRENDAN", tid: 12345, sid: 54321 }),
      "other-name.sav",
      emeraldCtx,
    ).parsed;
    const diffNameEditorMismatch = assessSaveIdentityMismatch(diffName, emeraldBundle, lastEmeraldSave);
    expect(diffNameEditorMismatch.isTrainerMismatch).toBe(true);
    expect(diffNameEditorMismatch.hasMismatch).toBe(true);
    // Editor-sourced sync ignores trainer renames, which is why the export modal must lock
    // mismatched files to plain Download a copy rather than falling back to sync review.
    expect(
      assessSaveIdentityMismatch(diffName, emeraldBundle, lastEmeraldSave, { source: "editor" }).hasMismatch,
    ).toBe(false);
    const diffNameExportGuards = computeEditorExportGuards({
      copyOnly: false,
      canWriteLinkedFile: true,
      isDraftStaleAgainstActive: false,
      hasIdentityMismatch: diffNameEditorMismatch.hasMismatch,
      isUnlinkedLoad: true,
      syncToRunOnSave: true,
      reviewBlocked: false,
      createSeparateRunSelected: false,
    });
    expect(diffNameExportGuards).toEqual({
      canCommitAsLinkedSave: false,
      canSyncToRun: false,
      canWriteLinked: false,
      canDownloadAsActive: false,
      canDownloadCopy: true,
    });
  });

  it("restricts mismatched or unlinked saves strictly to plain Download a copy — no linked write, active-save commit, or run sync (item 5)", () => {
    for (const [label, flags] of [
      ["mismatch + syncToRunOnSave=false", { hasIdentityMismatch: true, isUnlinkedLoad: false, syncToRunOnSave: false }],
      ["mismatch + syncToRunOnSave=true (trainer-name mismatch case)", { hasIdentityMismatch: true, isUnlinkedLoad: true, syncToRunOnSave: true }],
      ["unlinked load + syncToRunOnSave=true", { hasIdentityMismatch: false, isUnlinkedLoad: true, syncToRunOnSave: true }],
    ] as const) {
      const guards = computeEditorExportGuards({
        copyOnly: false,
        canWriteLinkedFile: true,
        isDraftStaleAgainstActive: false,
        hasIdentityMismatch: flags.hasIdentityMismatch,
        isUnlinkedLoad: flags.isUnlinkedLoad,
        syncToRunOnSave: flags.syncToRunOnSave,
        reviewBlocked: false,
        createSeparateRunSelected: false,
      });
      expect(guards.canSyncToRun, label).toBe(false);
      expect(guards.canWriteLinked, label).toBe(false);
      expect(guards.canDownloadAsActive, label).toBe(false);
      expect(guards.canDownloadCopy, label).toBe(true);
      if (flags.hasIdentityMismatch) {
        expect(guards.canCommitAsLinkedSave, label).toBe(false);
      }
    }

    const matching = computeEditorExportGuards({
      copyOnly: false,
      canWriteLinkedFile: true,
      isDraftStaleAgainstActive: false,
      hasIdentityMismatch: false,
      isUnlinkedLoad: false,
      syncToRunOnSave: true,
      reviewBlocked: false,
      createSeparateRunSelected: false,
    });
    expect(matching.canCommitAsLinkedSave).toBe(true);
    expect(matching.canSyncToRun).toBe(true);
    expect(matching.canWriteLinked).toBe(true);
    expect(matching.canDownloadAsActive).toBe(true);
    expect(matching.canDownloadCopy).toBe(true);
  });

  it("flags a cross-generation last accepted save as a game mismatch for the editor only while leaving assessSaveProgress sync output unchanged", () => {
    // Reproduced case: Gold (Gen 2) was accepted into an Emerald (Gen 3) run by the player,
    // then an Emerald save with the same trainer name and TID is opened.
    const lastGoldSave: AcceptedSaveFingerprint = {
      hash: "b".repeat(64),
      fileName: "gold.sav",
      byteLength: 0x8000,
      acceptedAt: "2026-01-01T00:00:00.000Z",
      generation: 2,
      gameHint: "gold",
      gameHintLabel: "Gen 2 · Gold / Silver",
      trainerName: "MAY",
      trainerId: 12345,
      secretId: null,
      saveCounter: null,
      playtimeSeconds: 1800,
      badgeCount: 1,
      totalPokemonCount: 1,
      maxLevel: 15,
      totalExp: 2000,
      pcBoxesComplete: true,
    };

    const emeraldBytes = buildIndependentGen3Save("emerald", {
      trainerName: "MAY",
      tid: 12345,
      sid: 54321,
    });
    const emeraldParsed = parseGen3Save(emeraldBytes, "emerald.sav");

    // Editor check (`checkLastSaveGenerationMismatch: true`) flags a game mismatch.
    const editorMismatch = assessSaveIdentityMismatch(emeraldParsed, emeraldBundle, lastGoldSave, {
      checkLastSaveGenerationMismatch: true,
    });
    expect(editorMismatch.isGameMismatch).toBe(true);
    expect(editorMismatch.isTrainerMismatch).toBe(false);
    expect(editorMismatch.hasMismatch).toBe(true);
    expect(editorMismatch.reasons).toEqual([
      "Save game changed from Gen 2 · Gold / Silver to Gen 3 · Emerald.",
    ]);
    expect(editorMismatch.comparisons.find((c) => c.signal === "game")).toEqual({
      signal: "game",
      label: "Game",
      previous: "Gen 2 · Gold / Silver",
      incoming: "Gen 3 · Emerald",
      status: "mismatch",
      detail: "Last accepted save was Gen 2 · Gold / Silver, incoming save is Gen 3 · Emerald.",
    });

    // Default / sync check output is completely unchanged.
    const defaultCheck = assessSaveIdentityMismatch(emeraldParsed, emeraldBundle, lastGoldSave);
    expect(defaultCheck.isGameMismatch).toBe(false);
    expect(defaultCheck.hasMismatch).toBe(false);
    expect(defaultCheck.comparisons.find((c) => c.signal === "game")?.status).toBe("same");

    const emeraldRunWithGoldLastSave = {
      ...createNewRun("emerald", "Emerald Run", []),
      lastSave: lastGoldSave,
    };
    const syncPlan = buildSaveSyncPlan(emeraldParsed, emeraldBundle, emeraldRunWithGoldLastSave, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
      source: "manual",
      fingerprint: { hash: "c".repeat(64), byteLength: emeraldBytes.byteLength, fileName: "emerald.sav" },
    });
    expect(syncPlan.assessment.isGameMismatch).toBe(false);
    expect(syncPlan.assessment.isTrainerMismatch).toBe(false);
    expect(syncPlan.assessment.comparisons.find((c) => c.signal === "game")).toEqual({
      signal: "game",
      label: "Game",
      previous: "Gen 2 · Gold / Silver",
      incoming: "Gen 3 · Emerald",
      status: "same",
    });
  });
});

interface RawRunAndBunMonSpec {
  pid: number;
  otid: number;
  species: number;
  item?: number;
  exp?: number;
  moves?: number[];
  ivs?: { hp: number; attack: number; defense: number; speed: number; sp_atk: number; sp_def: number };
  abilitySlot?: 0 | 1 | 2;
  hiddenNature?: number;
  metLocationId?: number;
  isEgg?: boolean;
  nick?: string;
  level?: number;
}

function encodeRawRunAndBunMon(spec: RawRunAndBunMonSpec, isParty: boolean): Uint8Array {
  const out = new Uint8Array(isParty ? 100 : 80);
  const v = new DataView(out.buffer);
  v.setUint32(0x00, spec.pid >>> 0, true);
  v.setUint32(0x04, spec.otid >>> 0, true);
  out.fill(0xff, 0x08, 0x12);
  out.set(encodeRawGen3Text(spec.nick ?? "MON").slice(0, 10), 0x08);
  out[0x12] = 2;
  out[0x13] = spec.isEgg ? 0x06 : 0x02;
  out.fill(0xff, 0x14, 0x1b);
  out.set(encodeRawGen3Text("RUNNER").slice(0, 7), 0x14);

  const g = new Uint8Array(12);
  const a = new Uint8Array(12);
  const e = new Uint8Array(12);
  const m = new Uint8Array(12);
  const gv = new DataView(g.buffer);
  const av = new DataView(a.buffer);
  const mv = new DataView(m.buffer);

  gv.setUint16(0, spec.species & 0xffff, true);
  gv.setUint16(2, (spec.item ?? 0) & 0xffff, true);
  gv.setUint32(4, (spec.exp ?? 157) >>> 0, true);
  g[9] = 70;
  gv.setUint16(10, (spec.hiddenNature ?? 26) & 0x1f, true);

  (spec.moves ?? [33]).forEach((moveId, idx) => {
    if (idx < 4) {
      av.setUint16(idx * 2, moveId & 0xffff, true);
      a[8 + idx] = 20;
    }
  });

  m[1] = (spec.metLocationId ?? 255) & 0xff;
  const ivs = spec.ivs ?? { hp: 31, attack: 31, defense: 31, speed: 31, sp_atk: 31, sp_def: 31 };
  const ivWord =
    (((ivs.hp & 0x1f) << 1) |
      ((ivs.attack & 0x1f) << 6) |
      ((ivs.defense & 0x1f) << 11) |
      ((ivs.speed & 0x1f) << 16) |
      ((ivs.sp_atk & 0x1f) << 21) |
      ((ivs.sp_def & 0x1f) << 26) |
      (spec.isEgg ? 1 << 31 : 0)) >>>
    0;
  mv.setUint32(4, ivWord, true);
  mv.setUint32(8, (((spec.abilitySlot ?? 0) & 0x3) << 29) >>> 0, true);

  const blocks: Record<string, Uint8Array> = { G: g, A: a, E: e, M: m };
  const plain = new Uint8Array(48);
  const order = SHUFFLE_ORDERS[(spec.pid >>> 0) % 24];
  for (let i = 0; i < 4; i += 1) plain.set(blocks[order[i]], i * 12);

  const pv = new DataView(plain.buffer);
  let csum = 0;
  for (let i = 0; i < 48; i += 2) csum = (csum + pv.getUint16(i, true)) & 0xffff;
  v.setUint16(0x1c, csum, true);

  const key = (spec.pid ^ spec.otid) >>> 0;
  for (let i = 0; i < 48; i += 4) {
    v.setUint32(0x20 + i, (pv.getUint32(i, true) ^ key) >>> 0, true);
  }

  if (isParty) {
    out[0x54] = spec.level ?? 5;
    out[0x55] = 0xff;
    v.setUint16(0x56, 21, true);
    v.setUint16(0x58, 21, true);
    for (let o = 0x5a; o < 0x64; o += 2) v.setUint16(o, 11, true);
  }
  return out;
}

function buildSyntheticRunAndBunSave(opts: {
  trainerName?: string;
  tid?: number;
  sid?: number;
  encKey?: number;
  money?: number;
  coins?: number;
  badgeFlagsMask?: number;
  party?: RawRunAndBunMonSpec[];
  boxes?: Array<{ box: number; slot: number; mon: RawRunAndBunMonSpec }>;
  bagSlots?: Array<{ slot: number; itemId: number; qty: number }>;
  attachRtcFooter?: boolean;
} = {}): Uint8Array {
  const payloadLen = 0x20000;
  const data = new Uint8Array(payloadLen + (opts.attachRtcFooter ? 16 : 0));
  const encKey = (opts.encKey ?? 0x5a3c9e1d) >>> 0;
  const encKey16 = encKey & 0xffff;
  const tid = opts.tid ?? 4242;
  const sid = opts.sid ?? 9191;
  const sb2 = new Uint8Array(0xf80);
  const sb1 = new Uint8Array(0xf80 * 4);
  const pc = new Uint8Array(0xf80 * 9);
  const v2 = new DataView(sb2.buffer);
  const v1 = new DataView(sb1.buffer);
  const vpc = new DataView(pc.buffer);

  sb2.fill(0xff, 0, 8);
  sb2.set(encodeRawGen3Text(opts.trainerName ?? "RUNNER").slice(0, 7), 0);
  v2.setUint16(0x0a, tid, true);
  v2.setUint16(0x0c, sid, true);
  v2.setUint16(0x0e, 2, true);
  sb2[0x10] = 15;
  sb2[0x11] = 30;
  // Shifted SaveBlock2 (-8 bytes): key at 0xA4 and mirrored at 0x1EC, 0xAC unused (0),
  // 4 shifted Apprentice 0xFFFFFFFF markers, and non-zero data up to 0xC22 (> RS 0x890).
  v2.setUint32(0x00a4, encKey, true);
  v2.setUint32(0x00ac, 0, true);
  for (const appOff of [0x00fc, 0x0140, 0x0184, 0x01c8] as const) {
    v2.setUint32(appOff, 0xffffffff, true);
  }
  v2.setUint32(0x01ec, encKey, true);
  sb2[0x0c22] = 0xff;

  const party = opts.party ?? [];
  v1.setUint8(0x0234, party.length);
  party.forEach((m, i) => sb1.set(encodeRawRunAndBunMon(m, true), 0x0238 + i * 100));
  v1.setUint32(0x0490, ((opts.money ?? 12500) ^ encKey) >>> 0, true);
  v1.setUint16(0x0494, ((opts.coins ?? 250) ^ encKey16) & 0xffff, true);

  // 539 contiguous bag slots at 0x04E8..0x0D54 encrypted with encKey16
  for (let i = 0; i < 539; i += 1) {
    v1.setUint16(0x04e8 + i * 4, 0, true);
    v1.setUint16(0x04e8 + i * 4 + 2, encKey16, true);
  }
  for (const b of opts.bagSlots ?? [
    { slot: 0, itemId: 28, qty: 10 }, // Potion
    { slot: 511, itemId: 758, qty: 1 }, // Endless Candy (Run & Bun custom key item)
    { slot: 512, itemId: 760, qty: 1 }, // Poké Vial
  ]) {
    v1.setUint16(0x04e8 + b.slot * 4, b.itemId & 0xffff, true);
    v1.setUint16(0x04e8 + b.slot * 4 + 2, ((b.qty & 0xffff) ^ encKey16) & 0xffff, true);
  }

  // Shifted flags at 0x1614, badges at FLAG_BADGE01_GET = 0x867..0x86E
  const badgeMask = opts.badgeFlagsMask ?? 0;
  for (let i = 0; i < 8; i += 1) {
    if (((badgeMask >>> i) & 1) === 1) {
      const flag = 0x867 + i;
      sb1[0x1614 + (flag >> 3)] |= 1 << (flag & 7);
    }
  }

  // 64 gameStats u32 words at 0x1940..0x1A40 encrypted with encKey
  for (let i = 0; i < 64; i += 1) {
    v1.setUint32(0x1940 + i * 4, ((i === 0 ? 4 : 0) ^ encKey) >>> 0, true);
  }

  vpc.setUint8(0, 0);
  for (const entry of opts.boxes ?? []) {
    const boxOff = 4 + (entry.box * 30 + entry.slot) * 80;
    pc.set(encodeRawRunAndBunMon(entry.mon, false), boxOff);
  }
  for (let i = 0; i < 14; i += 1) {
    pc.fill(0xff, 0x8344 + i * 9, 0x8344 + (i + 1) * 9);
    pc.set(encodeRawGen3Text(`BOX${i + 1}`).slice(0, 8), 0x8344 + i * 9);
  }

  const sectionLens = TRUE_SECTION_LENS.emerald;
  const fullChecksumLens = [3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000] as const;
  for (let id = 0; id < 14; id += 1) {
    const off = ((id + 5) % 14) * 0x1000;
    const src = id === 0 ? sb2 : id <= 4 ? sb1.subarray((id - 1) * 0xf80) : pc.subarray((id - 5) * 0xf80);
    data.set(src.subarray(0, sectionLens[id]), off);
    const dv = new DataView(data.buffer);
    dv.setUint16(off + 0xff4, id, true);
    dv.setUint16(off + 0xff6, computeGen3SectorChecksum(data, off, fullChecksumLens[id]), true);
    dv.setUint32(off + 0xff8, 0x08012025, true);
    dv.setUint32(off + 0xffc, 3, true);
  }
  // Leave Slot B as erased 0xFF flash (like a fresh playthrough or early save).
  data.fill(0xff, 0xe000, payloadLen);
  return data;
}

describe("Pokémon Run & Bun save auto-detection, full decoding, and read-only guard", () => {
  const OTID = ((9191 << 16) | 4242) >>> 0;

  it("auto-detects Run & Bun layout, decodes Gen 4–8 species/forms/IVs/Hidden Abilities/minted natures/items/moves/locations, and reconciles cleanly", () => {
    // Choose PID 0x1000000b so pid % 25 === 11 (Hasty).
    const turtwigPid = 25 * 10_000_000 + 11;
    // Choose PID with pid % 25 === 0 (Hardy) to verify hiddenNature = 15 (Modest) overrides PID nature.
    const vulpixAlolaPid = 25 * 20_000_000;
    const galarZigPid = 25 * 30_000_000 + 13; // Jolly (13)
    const eggPid = 25 * 40_000_000 + 3;

    const rnbBytes = buildSyntheticRunAndBunSave({
      trainerName: "RUNNER",
      tid: 4242,
      sid: 9191,
      money: 18450,
      coins: 320,
      badgeFlagsMask: 0b0000_0111, // 3 badges at 0x1614 + 0x867..0x869
      attachRtcFooter: true,
      party: [
        {
          // Starter Turtwig (#387) with Sp. Def IV = 31 (sets bit 30 = 1, which vanilla Gen 3 misread as isEgg!)
          // and Hidden Ability slot 2 (Shell Armor).
          pid: turtwigPid,
          otid: OTID,
          species: 387,
          level: 14,
          exp: 1372,
          nick: "Turtwig",
          abilitySlot: 2,
          hiddenNature: 26, // unminted -> pid % 25 = 11 (Hasty)
          ivs: { hp: 29, attack: 12, defense: 31, speed: 31, sp_atk: 5, sp_def: 31 },
          moves: [44, 45, 71, 651], // Bite, Growl, Absorb, Trop Kick (Run & Bun 651 -> National 688)
          item: 481, // Run & Bun Focus Sash
          metLocationId: 255, // Fateful Encounter / Starter
        },
        {
          // Alolan Vulpix (Run & Bun internal 961 -> vulpix-alola), minted Modest (15), Hidden Ability Snow Warning (slot 2), Assault Vest (503)
          pid: vulpixAlolaPid,
          otid: OTID,
          species: 961,
          level: 24,
          exp: 13824,
          nick: "Frost",
          abilitySlot: 2,
          hiddenNature: 15, // Modest
          ivs: { hp: 30, attack: 0, defense: 28, speed: 31, sp_atk: 31, sp_def: 29 },
          moves: [58, 585, 622], // Ice Beam, Moonblast, Shore Up (Run & Bun 622 -> National 659)
          item: 503, // Run & Bun Assault Vest
          metLocationId: 197, // MAPSEC_AQUA_HIDEOUT -> aqua-hideout
        },
        {
          // Actual Egg (header 0x13 bit 2 = 1): still filtered out of party while counted in occupiedPokemonSlots.
          pid: eggPid,
          otid: OTID,
          species: 175,
          level: 1,
          exp: 1,
          nick: "EGG",
          isEgg: true,
        },
      ],
      boxes: [
        {
          box: 0,
          slot: 0,
          mon: {
            // Galarian Zigzagoon (Run & Bun internal 987 -> zigzagoon-galar) caught in Desert Underpass (209)
            pid: galarZigPid,
            otid: OTID,
            species: 987,
            exp: 8000, // Lv. 20 Medium Fast
            nick: "Zigzagoon",
            abilitySlot: 1, // Quick Feet -> Gluttony/Quick Feet (slot 1 on G-Zigzagoon is Gluttony #82)
            ivs: { hp: 20, attack: 25, defense: 18, speed: 31, sp_atk: 10, sp_def: 22 },
            moves: [33, 727, 778], // Tackle, Scale Shot (RnB 727 -> Nat 799), Take Heart (RnB 778 -> Nat 850)
            metLocationId: 209, // MAPSEC_DESERT_UNDERPASS -> desert-underpass
          },
        },
      ],
    });

    const snap = assertReadOnlyAndUnmodified(rnbBytes, "run-and-bun.sav", runAndBunCtx);
    const { parsed } = snap;
    expect(parsed.generation).toBe(3);
    expect(parsed.gameHint).toBe("run-and-bun");
    expect(parsed.gameHintLabel).toBe("Gen 3 · Pokémon Run & Bun");
    expect(parsed.nonVanillaLayout).toBeUndefined();
    expect(parsed.badgeCount).toBe(3);
    expect(parsed.occupiedPokemonSlots).toBe(4);
    expect(parsed.party).toHaveLength(2);
    expect(parsed.boxes).toHaveLength(1);

    // Read-only Save Editor inspection decrypts money, coins, and badges using shifted key at sec0+0xA4
    expect(snap.trainer.money).toBe(18450);
    expect(snap.trainer.coins).toBe(320);
    expect(snap.trainer.badges).toEqual([true, true, true, false, false, false, false, false]);
    expect(snap.bag.supported).toBe(false);

    // Locked to read-only even when inspected inside a vanilla Emerald context or with no context at all
    assertReadOnlyAndUnmodified(rnbBytes, "run-and-bun.sav", emeraldCtx);
    assertReadOnlyAndUnmodified(rnbBytes, "run-and-bun.sav", undefined);

    // Reconcile into a fresh Run & Bun run
    const run = createNewRun("run-and-bun", "RnB Test", []);
    const plan = buildSaveSyncPlan(parsed, runAndBunBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan.warnings).toEqual([]);
    expect(plan.addedCount).toBe(3);

    const updatedRun = applySaveSyncPlan(run, plan, undefined, runAndBunBundle);
    const starter = updatedRun.encounters[STARTER_LOCATION_ID];
    expect(starter).toBeDefined();
    expect(starter?.pokemonSlug).toBe("turtwig");
    expect(starter?.nickname).toBe("");
    expect(starter?.level).toBe(14);
    expect(starter?.ability).toBe("shell-armor");
    expect(starter?.nature).toBe("hasty");
    expect(starter?.heldItem).toBe("focus-sash");
    expect(starter?.moves).toEqual(["bite", "growl", "absorb", "trop-kick"]);
    expect(starter?.ivs).toEqual({
      hp: 29,
      attack: 12,
      defense: 31,
      speed: 31,
      sp_atk: 5,
      sp_def: 31,
    });

    const aquaHideout = updatedRun.encounters["aqua-hideout"];
    expect(aquaHideout?.pokemonSlug).toBe("vulpix-alola");
    expect(aquaHideout?.nickname).toBe("Frost");
    expect(aquaHideout?.ability).toBe("snow-warning");
    expect(aquaHideout?.nature).toBe("modest");
    expect(aquaHideout?.heldItem).toBe("assault-vest");
    expect(aquaHideout?.moves).toEqual(["ice-beam", "moonblast", "shore-up"]);

    const desertUnderpass = updatedRun.encounters["desert-underpass"];
    expect(desertUnderpass?.pokemonSlug).toBe("zigzagoon-galar");
    expect(desertUnderpass?.level).toBe(20);
    expect(desertUnderpass?.ability).toBe("gluttony");
    expect(desertUnderpass?.moves).toEqual(["tackle", "scale-shot", "take-heart"]);

    // Game mismatch checks: Run & Bun save warns if imported into vanilla Emerald, but upgrades cleanly from legacy "ruby" lastSave
    expect(getSaveGameMismatchWarning(parsed, runAndBunBundle)).toBeNull();
    expect(getSaveGameMismatchWarning(parsed, emeraldBundle)).toMatch(/Pokémon Run & Bun.*Pokémon Emerald/);

    const legacyRubyLastSave: AcceptedSaveFingerprint = {
      ...buildAcceptedSaveFingerprint(
        parsed,
        { hash: "a".repeat(64), byteLength: rnbBytes.byteLength, fileName: "old.sav" },
        runAndBunBundle,
      ),
      gameHint: "ruby",
      gameHintLabel: "Gen 3 · Ruby / Sapphire",
      saveCounter: 2,
    };
    const upgradeCheck = assessSaveIdentityMismatch(parsed, runAndBunBundle, legacyRubyLastSave, {
      checkLastSaveGenerationMismatch: true,
    });
    expect(upgradeCheck.hasMismatch).toBe(false);
  });
});

describe("Gen 3 Littleroot Town, Mirage Tower, and legacy save-import relocation (Issue #32)", () => {
  const makeRnBMon = (overrides: Partial<ParsedSaveFile["party"][number]>): ParsedSaveFile["party"][number] => ({
    saveIdentity: "g3:00001001:305402002",
    speciesNationalId: 284,
    formIndex: 0,
    nickname: "",
    level: 30,
    exp: 27000,
    abilityId: null,
    abilitySlot: 0,
    natureIndex: 0,
    heldItemId: 0,
    moveIds: [33],
    ivs: { hp: 10, attack: 10, defense: 10, sp_atk: 10, sp_def: 10, speed: 10 },
    evs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
    metLocationId: 0,
    isEgg: false,
    isParty: true,
    partySlot: 0,
    ...overrides,
  });

  const makeRnBSave = (party: ParsedSaveFile["party"], boxes: ParsedSaveFile["boxes"] = []): ParsedSaveFile => ({
    generation: 3,
    gameHint: "run-and-bun",
    gameHintLabel: "Gen 3 · Run & Bun",
    locationTable: "gen3",
    trainerName: "TEST",
    trainerId: 4242,
    secretId: 4660,
    badgeCount: 3,
    saveCounter: 10,
    playtimeSeconds: 36000,
    pcBoxesComplete: true,
    party,
    boxes,
    boxMeta: Array.from({ length: 14 }, (_, index) => ({ index, name: `Box ${index + 1}` })),
    fileName: "run-and-bun.sav",
  });

  it("resolves metLocationId 0 to littleroot-town for Run & Bun (coexisting with starter), 199 to mirage-tower, and keeps 0 null for FireRed", () => {
    const rnbSave = makeRnBSave([
      makeRnBMon({
        saveIdentity: "g3:00000001:305402002",
        speciesNationalId: 387, // Turtwig (starter)
        metLocationId: 0,
        partySlot: 0,
      }),
      makeRnBMon({
        saveIdentity: "g3:00000002:305402002",
        speciesNationalId: 284, // Masquerain
        metLocationId: 0,
        partySlot: 1,
      }),
      makeRnBMon({
        saveIdentity: "g3:00000003:305402002",
        speciesNationalId: 306, // Aggron
        metLocationId: 199,
        partySlot: 2,
      }),
    ]);

    const run = createNewRun("run-and-bun", "RnB Littleroot", ["first-encounter"]);
    const plan = buildSaveSyncPlan(rnbSave, runAndBunBundle, run, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan.ambiguousMatches).toHaveLength(0);
    const updated = applySaveSyncPlan(run, plan, undefined, runAndBunBundle);
    expect(updated.encounters[STARTER_LOCATION_ID]?.pokemonSlug).toBe("turtwig");
    expect(updated.encounters["littleroot-town"]?.pokemonSlug).toBe("masquerain");
    expect(updated.encounters["mirage-tower"]?.pokemonSlug).toBe("aggron");

    // FireRed metLocationId 0 still returns null and must NOT map to littleroot-town.
    const frSave: ParsedSaveFile = {
      ...makeRnBSave([
        makeRnBMon({
          saveIdentity: "g3:00000010:305402002",
          speciesNationalId: 16, // Pidgey
          metLocationId: 0,
          partySlot: 0,
        }),
      ]),
      gameHint: "firered",
      gameHintLabel: "Gen 3 · FireRed / LeafGreen",
    };
    const frRun = {
      ...createNewRun("firered", "FR Check", ["first-encounter"]),
      encounters: {
        [STARTER_LOCATION_ID]: {
          locationId: STARTER_LOCATION_ID,
          outcome: "caught" as const,
          pokemonSlug: "bulbasaur",
          nickname: "",
          level: 10,
          status: "party" as const,
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
        },
      },
    };
    const frPlan = buildSaveSyncPlan(frSave, fireredBundle, frRun, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(frPlan.items[0].record.locationId.startsWith("save-import-")).toBe(true);
  });

  it("auto-relocates legacy save-import-* entries, clears stale default species nicknames, preserves real nicknames/deaths/IDs, and respects occupied or custom:* locations", () => {
    const aggronId = "g3:00000a01:305402002";
    const masquerainId = "g3:00000b02:305402002";
    const customId = "g3:00000c03:305402002";

    const legacyRun = {
      ...createNewRun("run-and-bun", "Legacy RnB", ["first-encounter"]),
      customLocations: [
        { id: "save-import-shroomish-1", name: "Box 1 (Shroomish)" },
        { id: "save-import-marshtomp-1", name: "Box 14 (Marshtomp)" },
        { id: "custom:gift-egg", name: "My Custom Gift" },
      ],
      encounters: {
        "save-import-shroomish-1": {
          encounterId: "enc-aggron-legacy",
          locationId: "save-import-shroomish-1",
          outcome: "caught" as const,
          pokemonSlug: "aggron",
          nickname: "Aggron",
          level: 42,
          status: "party" as const,
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
          saveIdentity: aggronId,
        },
        "save-import-marshtomp-1": {
          encounterId: "enc-masquerain-legacy",
          locationId: "save-import-marshtomp-1",
          outcome: "caught" as const,
          pokemonSlug: "masquerain",
          nickname: "Masquerain",
          level: 28,
          status: "dead" as const,
          deathNote: "Fell in battle",
          caughtAt: "2026-01-01T00:00:00.000Z",
          saveIdentity: masquerainId,
        },
        "custom:gift-egg": {
          encounterId: "enc-custom-gift",
          locationId: "custom:gift-egg",
          outcome: "caught" as const,
          pokemonSlug: "aggron",
          nickname: "Ironclad",
          level: 42,
          status: "box" as const,
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
          saveIdentity: customId,
        },
      },
    };

    const incomingSave = makeRnBSave(
      [
        makeRnBMon({
          saveIdentity: aggronId,
          speciesNationalId: 306,
          nickname: "AGGRON",
          level: 45,
          metLocationId: 199, // mirage-tower
          partySlot: 0,
        }),
      ],
      [
        makeRnBMon({
          saveIdentity: masquerainId,
          speciesNationalId: 284,
          nickname: "MASQUERAIN",
          level: 28,
          metLocationId: 0, // littleroot-town
          isParty: false,
          boxIndex: 13,
          boxSlot: 0,
        }),
        makeRnBMon({
          saveIdentity: customId,
          speciesNationalId: 306,
          nickname: "",
          level: 42,
          metLocationId: 199,
          isParty: false,
          boxIndex: 1,
          boxSlot: 0,
        }),
      ],
    );

    const plan = buildSaveSyncPlan(incomingSave, runAndBunBundle, legacyRun, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan.missingPokemon).toHaveLength(0);

    const aggronItem = plan.items.find((i) => i.id === aggronId)!;
    expect(aggronItem.relocatedFromLocationId).toBe("save-import-shroomish-1");
    expect(aggronItem.record.locationId).toBe("mirage-tower");
    expect(aggronItem.kind).toBe("updated");
    expect(aggronItem.changes.some((c) => c.startsWith("Location: Box 1 (Shroomish) → Mirage Tower"))).toBe(true);

    const masqItem = plan.items.find((i) => i.id === masquerainId)!;
    expect(masqItem.relocatedFromLocationId).toBe("save-import-marshtomp-1");
    expect(masqItem.record.locationId).toBe("littleroot-town");
    expect(masqItem.kind).toBe("updated");

    const customItem = plan.items.find((i) => i.id === customId)!;
    expect(customItem.relocatedFromLocationId).toBeUndefined();
    expect(customItem.record.locationId).toBe("custom:gift-egg");
    expect(customItem.record.nickname).toBe("Ironclad");

    const updated = applySaveSyncPlan(legacyRun, plan, undefined, runAndBunBundle);
    expect(updated.encounters["save-import-shroomish-1"]).toBeUndefined();
    expect(updated.encounters["save-import-marshtomp-1"]).toBeUndefined();
    expect(updated.encounters["mirage-tower"]?.encounterId).toBe("enc-aggron-legacy");
    expect(updated.encounters["mirage-tower"]?.nickname).toBe("");
    expect(updated.encounters["littleroot-town"]?.encounterId).toBe("enc-masquerain-legacy");
    expect(updated.encounters["littleroot-town"]?.status).toBe("dead");
    expect(updated.encounters["littleroot-town"]?.nickname).toBe("");
    expect(updated.encounters["custom:gift-egg"]?.nickname).toBe("Ironclad");
    expect(updated.customLocations).toEqual([{ id: "custom:gift-egg", name: "My Custom Gift" }]);

    // If mirage-tower is already occupied, Aggron must NOT overwrite it and stays put.
    const occupiedRun = {
      ...legacyRun,
      encounters: {
        ...legacyRun.encounters,
        "mirage-tower": {
          encounterId: "enc-existing-mirage",
          locationId: "mirage-tower",
          outcome: "caught" as const,
          pokemonSlug: "lairon",
          nickname: "Existing",
          level: 30,
          status: "box" as const,
          deathNote: "",
          caughtAt: "2026-01-01T00:00:00.000Z",
        },
      },
    };
    const occupiedPlan = buildSaveSyncPlan(incomingSave, runAndBunBundle, occupiedRun, {
      syncBadges: false,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    const occAggron = occupiedPlan.items.find((i) => i.id === aggronId)!;
    expect(occAggron.relocatedFromLocationId).toBeUndefined();
    expect(occAggron.record.locationId).toBe("save-import-shroomish-1");
    const occUpdated = applySaveSyncPlan(occupiedRun, occupiedPlan, undefined, runAndBunBundle);
    expect(occUpdated.encounters["mirage-tower"]?.nickname).toBe("Existing");
    expect(occUpdated.encounters["save-import-shroomish-1"]?.pokemonSlug).toBe("aggron");
  });
});

describe("Radical Red v4.1 (CFRU) read-only save parser", () => {
  const encodeNick = (s: string, len: number): Uint8Array => {
    const out = new Uint8Array(len).fill(0xff);
    for (let i = 0; i < Math.min(s.length, len); i += 1) {
      const c = s.charCodeAt(i);
      if (c >= 65 && c <= 90) out[i] = 0xbb + (c - 65);
      else if (c >= 97 && c <= 122) out[i] = 0xd5 + (c - 97);
      else if (c >= 48 && c <= 57) out[i] = 0xa1 + (c - 48);
      else if (c === 32) out[i] = 0x00;
    }
    return out;
  };

  function writeCfruPartyMon(
    buf: Uint8Array,
    offset: number,
    opts: {
      pid: number;
      otid: number;
      species: number;
      item: number;
      exp: number;
      level: number;
      moves: [number, number, number, number];
      evs?: [number, number, number, number, number, number];
      ivs?: [number, number, number, number, number, number];
      ha?: boolean;
      metLocation?: number;
      friendship?: number;
      nick?: string;
    },
  ): void {
    const v = new DataView(buf.buffer, buf.byteOffset + offset, 100);
    v.setUint32(0x00, opts.pid, true);
    v.setUint32(0x04, opts.otid, true);
    buf.set(encodeNick(opts.nick ?? "RR", 10), offset + 0x08);
    v.setUint8(0x13, 0x02); // hasSpecies
    // Unencrypted B/A/D/C order
    v.setUint16(0x20, opts.species, true);
    v.setUint16(0x22, opts.item, true);
    v.setUint32(0x24, opts.exp, true);
    v.setUint8(0x29, opts.friendship ?? 70);
    opts.moves.forEach((m, i) => v.setUint16(0x2c + i * 2, m, true));
    (opts.evs ?? [0, 0, 0, 0, 0, 0]).forEach((e, i) => v.setUint8(0x38 + i, e));
    v.setUint8(0x45, opts.metLocation ?? 0);
    const [hp, atk, def, spe, spa, spd] = opts.ivs ?? [31, 31, 31, 31, 31, 31];
    const ivWord =
      (hp | (atk << 5) | (def << 10) | (spe << 15) | (spa << 20) | (spd << 25) | (opts.ha ? 1 << 31 : 0)) >>> 0;
    v.setUint32(0x48, ivWord, true);
    v.setUint8(0x54, opts.level);
    v.setUint16(0x56, 120, true);
  }

  function writeCfruBoxMon(
    stream: Uint8Array,
    boxIndex: number,
    boxSlot: number,
    opts: {
      pid: number;
      otid: number;
      species: number;
      item: number;
      exp: number;
      moves: [number, number, number, number];
      ivs?: [number, number, number, number, number, number];
      evs?: [number, number, number, number, number, number];
      ha?: boolean;
      metLocation?: number;
      friendship?: number;
      nick?: string;
    },
  ): void {
    const offset = (boxIndex * 30 + boxSlot) * RADICAL_RED_PC_RECORD_SIZE;
    const v = new DataView(stream.buffer, stream.byteOffset + offset, RADICAL_RED_PC_RECORD_SIZE);
    v.setUint32(0, opts.pid, true);
    v.setUint32(4, opts.otid, true);
    stream.set(encodeNick(opts.nick ?? "BOX", 10), offset + 8);
    v.setUint8(19, 0x02);
    v.setUint16(28, opts.species, true);
    v.setUint16(30, opts.item, true);
    v.setUint32(32, opts.exp, true);
    v.setUint8(37, opts.friendship ?? 70);
    let packed = 0n;
    opts.moves.forEach((m, i) => {
      packed |= BigInt(m & 0x3ff) << BigInt(i * 10);
    });
    for (let i = 0; i < 5; i += 1) {
      v.setUint8(39 + i, Number((packed >> BigInt(i * 8)) & 0xffn));
    }
    (opts.evs ?? [0, 0, 0, 0, 0, 0]).forEach((e, i) => v.setUint8(44 + i, e));
    v.setUint8(51, opts.metLocation ?? 0);
    const [hp, atk, def, spe, spa, spd] = opts.ivs ?? [31, 31, 31, 31, 31, 31];
    const ivWord =
      (hp | (atk << 5) | (def << 10) | (spe << 15) | (spa << 20) | (spd << 25) | (opts.ha ? 1 << 31 : 0)) >>> 0;
    v.setUint32(54, ivWord, true);
  }

  function buildSyntheticRadicalRedSave(): Uint8Array {
    const bytes = new Uint8Array(0x20000);
    const view = new DataView(bytes.buffer);
    const secKey = 0x12345678;
    const tid = 24680;
    const sid = 13579;
    const otid = ((sid << 16) | tid) >>> 0;

    // Logical sections 0..13 mapped physically as 0..13 in Slot A
    bytes.set(encodeNick("RED", 8), 0);
    view.setUint8(0x0008, 0); // male
    view.setUint16(0x000a, tid, true);
    view.setUint16(0x000c, sid, true);
    view.setUint16(0x000e, 12, true); // 12h
    view.setUint8(0x0010, 34);
    view.setUint8(0x0011, 56);
    view.setUint32(0x00ac, 1, true); // FRLG gameCode
    view.setUint32(RADICAL_RED_SEC_KEY_OFFSET, secKey, true);

    // Money (sec1 + 656 XOR secKey)
    view.setUint32(SECTION_SIZE + RADICAL_RED_MONEY_OFFSET, (123456 ^ secKey) >>> 0, true);

    // Kanto badges (CFRU SaveBlock1 chunk 1 = 0xFF0 bytes): set badges 1 (Brock), 3 (Surge), 5 (Sabrina)
    const badgeByteRel = RADICAL_RED_FLAGS_OFFSET + (RADICAL_RED_BADGE_FLAG >> 3);
    expect(badgeByteRel).toBeLessThan(CFRU_SAVEBLOCK1_CHUNK_SIZES[0]);
    bytes[SECTION_SIZE + badgeByteRel] = (1 << 0) | (1 << 2) | (1 << 4);

    // Party (3 Pokémon, unencrypted B/A/D/C)
    bytes[SECTION_SIZE + RADICAL_RED_PARTY_COUNT_OFFSET] = 3;
    // Slot 0: Chillet (1375), Draco Barrage (749), held Link Cable (87), Silph Co. (133)
    writeCfruPartyMon(bytes, SECTION_SIZE + RADICAL_RED_PARTY_START_OFFSET, {
      pid: 0x00001000,
      otid,
      species: 1375,
      item: 87,
      exp: 125000,
      level: 50,
      moves: [749, 463, 795, 0], // draco-barrage, play-rough, ice-spinner
      metLocation: 133,
      nick: "CHILL",
    });
    // Slot 1: Dialga-Primal (919), Primal Armor, Eternamax Orb (746)
    writeCfruPartyMon(bytes, SECTION_SIZE + RADICAL_RED_PARTY_START_OFFSET + 100, {
      pid: 0x00001002,
      otid,
      species: 919,
      item: 746,
      exp: 500000,
      level: 70,
      moves: [492, 449, 404, 0], // roar-of-time, flash-cannon, bulldoze
      metLocation: 132,
      nick: "DIALGA",
    });
    // Slot 2: Meowstic-Female (832), slot 1 = Feline Prowess (138), Soul Robbery (90), Aqua Fang (542), Leek (225)
    writeCfruPartyMon(bytes, SECTION_SIZE + RADICAL_RED_PARTY_START_OFFSET + 200, {
      pid: 0x00001001, // bit 0 = 1 -> ability_2 = feline-prowess
      otid,
      species: 832,
      item: 225,
      exp: 100000,
      level: 45,
      moves: [90, 542, 464, 0], // soul-robbery, aqua-fang, moonblast
      metLocation: 183,
      nick: "MEOW",
    });

    // Fragmented 25-box 58-byte CompressedPokemon stream
    const stream = new Uint8Array(RADICAL_RED_PC_STREAM_SIZE);
    // Box 1 (idx 0, sec5): Noibat-Sevii (866) with Hidden Ability (Levitate), Dark Hole (160) & Forbidden Spell (742), Normalium Z (580)
    writeCfruBoxMon(stream, 0, 0, {
      pid: 0x00002000,
      otid,
      species: 866,
      item: 580,
      exp: 50000,
      moves: [160, 742, 748, 0], // dark-hole, forbidden-spell, sonic-slash
      ha: true,
      metLocation: 133,
      nick: "NOIBAT",
    });
    // Box 20 (idx 19, crosses physical sectors 30 & 31): Centiskorch-Sevii (1290), HA Mold Breaker, Machampite (728)
    writeCfruBoxMon(stream, 19, 15, {
      pid: 0x00002002,
      otid,
      species: 1290,
      item: 728,
      exp: 80000,
      moves: [748, 412, 403, 0], // sonic-slash, hurricane, drill-run
      ha: true,
      nick: "CENTI",
    });
    // Box 25 (idx 24, sec0 parasitic region 0xB0..0x77C): Centiskorch-Sevii-Mega (1291), slot 0 = Arena Trap
    writeCfruBoxMon(stream, 24, 29, {
      pid: 0x00002004,
      otid,
      species: 1291,
      item: 0,
      exp: 200000,
      moves: [89, 542, 0, 0], // earthquake, aqua-fang
      nick: "MEGACENT",
    });

    // Scatter stream into all 14 exact CFRU regions
    let readPos = 0;
    for (const [id, start, end] of RADICAL_RED_PC_REGIONS) {
      const len = end - start;
      const base = id * SECTION_SIZE;
      bytes.set(stream.subarray(readPos, readPos + len), base + start);
      readPos += len;
    }

    // Write CFRU parasitic non-zero marker inside section 4 [0x0D98..0x0FF0) so vanilla checksum fails
    bytes[4 * SECTION_SIZE + 0x0d98] = 0x42;

    // Write section footers with CFRU checksum lengths
    for (let id = 0; id < 14; id += 1) {
      const off = id * SECTION_SIZE;
      view.setUint16(off + 0xff4, id, true);
      view.setUint32(off + 0xff8, 0x08012025, true);
      view.setUint32(off + 0xffc, 7, true);
      view.setUint16(off + 0xff6, computeCfruGen3SectionChecksum(view, off, id), true);
    }
    return bytes;
  }

  it("auto-detects, parses party + 25 fragmented PC boxes, reconciles custom forms/moves/items/abilities, and stays strictly read-only", () => {
    const rrBundle = loadTestBundle("radical-red");
    const rrHcBundle = loadTestBundle("radical-red-hardcore");
    const fireredBundle = loadTestBundle("firered");
    const raw = buildSyntheticRadicalRedSave();

    const parsed = parseGen3Save(raw, "radical-red.sav");
    expect(parsed.gameHint).toBe("radical-red");
    expect(parsed.gameHintLabel).toBe("Gen 3 · Pokémon Radical Red");
    expect(parsed.badgeCount).toBe(3);
    expect(parsed.badgeNumbers).toEqual([1, 3, 5]);
    expect(parsed.boxMeta).toHaveLength(25);
    expect(parsed.party).toHaveLength(3);
    expect(parsed.boxes).toHaveLength(3);
    expect(parsed.pcBoxesComplete).toBe(true);

    // Mismatch warnings: matches radical-red & radical-red-hardcore, warns against vanilla firered
    expect(getSaveGameMismatchWarning(parsed, rrBundle)).toBeNull();
    expect(getSaveGameMismatchWarning(parsed, rrHcBundle)).toBeNull();
    expect(getSaveGameMismatchWarning(parsed, fireredBundle)).toContain("Radical Red");

    // Upgrade exemption: migrating from an older firered fingerprint into radical-red is allowed
    const olderFrFingerprint: AcceptedSaveFingerprint = {
      hash: "prevhash",
      byteLength: raw.length,
      fileName: "radical-red.sav",
      generation: 3,
      gameHint: "firered",
      gameHintLabel: "Gen 3 · FireRed / LeafGreen",
      trainerName: "RED",
      trainerId: 24680,
      secretId: 13579,
      badgeCount: 1,
      totalPokemonCount: 2,
      maxLevel: 20,
      totalExp: 10000,
      pcBoxesComplete: true,
      acceptedAt: "2026-01-01T00:00:00.000Z",
    };
    expect(assessSaveIdentityMismatch(parsed, rrBundle, olderFrFingerprint).isGameMismatch).toBe(false);

    // Reconcile into Radical Red run
    const run = createNewRun("radical-red", "RR Nuzlocke", ["first-encounter"]);
    const plan = buildSaveSyncPlan(parsed, rrBundle, run, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    const byNick = (n: string) => plan.items.find((i) => i.source.nickname === n)!.record;

    const chill = byNick("CHILL");
    expect(chill.pokemonSlug).toBe("chillet");
    expect(chill.ability).toBe("refrigerate");
    expect(chill.heldItem).toBe("link-cable");
    expect(chill.moves).toEqual(["draco-barrage", "play-rough", "ice-spinner"]);
    expect(chill.locationId).toBe("silph-co");

    const dialga = byNick("DIALGA");
    expect(dialga.pokemonSlug).toBe("dialga-primal");
    expect(dialga.ability).toBe("primal-armor");
    expect(dialga.heldItem).toBe("eternamax-orb");
    expect(dialga.locationId).toBe("rocket-hideout");

    const meow = byNick("MEOW");
    expect(meow.pokemonSlug).toBe("meowstic-female");
    expect(meow.ability).toBe("feline-prowess");
    expect(meow.heldItem).toBe("leek");
    expect(meow.moves).toEqual(["soul-robbery", "aqua-fang", "moonblast"]);

    const noibat = byNick("NOIBAT");
    expect(noibat.pokemonSlug).toBe("noibat-sevii");
    expect(noibat.ability).toBe("levitate");
    expect(noibat.heldItem).toBe("normalium-z");
    expect(noibat.moves).toEqual(["dark-hole", "forbidden-spell", "sonic-slash"]);

    const centi = byNick("CENTI");
    expect(centi.pokemonSlug).toBe("centiskorch-sevii");
    expect(centi.ability).toBe("mold-breaker");
    expect(centi.heldItem).toBe("machampite");

    const megaCent = byNick("MEGACENT");
    expect(megaCent.pokemonSlug).toBe("centiskorch-sevii-mega");
    expect(megaCent.ability).toBe("arena-trap");

    // Read-only Save Editor inspection & strict write guard
    const ctx = buildSaveWriteContext(rrBundle);
    const snap = inspectSaveBufferForEditor(raw, "radical-red.sav", ctx);
    expect(snap.writable).toBe(false);
    expect(snap.readOnlyReason).toContain("read-only");
    expect(snap.bag.supported).toBe(false);
    expect(snap.trainer.money).toBe(123456);
    expect(snap.trainer.badges).toEqual([true, false, true, false, true, false, false, false]);
    expect(snap.pokemon).toHaveLength(6);
    expect(() => applySaveEdits(snap, { trainerEdit: { money: 999 } }, ctx)).toThrow(SaveParseError);
  });

  it("populates nonVanillaLayout.unrepresentedSlots when a CFRU/Radical Red save has an unsupported species ID", () => {
    const raw = buildSyntheticRadicalRedSave();
    const view = new DataView(raw.buffer);
    // Replace party slot 0 species (1375 Chillet) with unsupported species ID 1400
    view.setUint16(SECTION_SIZE + RADICAL_RED_PARTY_START_OFFSET + 0x20, 1400, true);
    view.setUint16(SECTION_SIZE + 0xff6, computeCfruGen3SectionChecksum(view, SECTION_SIZE, 1), true);

    const parsed = parseGen3Save(raw, "future-rr.sav");
    expect(parsed.gameHint).toBe("radical-red");
    expect(parsed.nonVanillaLayout?.hasOutOfRangeIds).toBe(true);
    expect(parsed.nonVanillaLayout?.unrepresentedSlots).toEqual([
      {
        isParty: true,
        partySlot: 0,
        reason: "unsupported-species",
        rawId: 1400,
        nickname: "CHILL",
      },
    ]);
  });

  it("never false-positives vanilla FireRed saves as Radical Red", () => {
    const parsed = parseGen3Save(gba("firered"), "firered.sav");
    expect(parsed.gameHint).toBe("firered");
    expect(parsed.gameHintLabel).toBe("Gen 3 · FireRed / LeafGreen");
  });
});
