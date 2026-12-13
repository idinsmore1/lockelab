import { describe, expect, it } from "vitest";
import { createNewRun } from "../../state/runStore";
import { STARTER_LOCATION_ID } from "../../types/run";
import { savedPokemonLevel } from "./tables/text";
import { loadTestBundle } from "../testBundle";
import {
  BLOCK_SHUFFLE_ORDERS,
  crc16Ccitt,
  crc16Invert,
  cryptGen45Words,
  sumUint16Words,
} from "./crypto";
import {
  applySaveEdits,
  inspectSaveBufferForEditor,
  syncEditedSaveToRun,
} from "./editor";
import {
  buildSaveWriteContext,
  computeGen3PlusPartyStats,
  encodeGen12String,
  encodeGen3String,
  encodeGen4String,
  encodeGen5String,
  encodeGen67String,
  getSlugToItemIdMap,
  packIvWord,
  SLUG_TO_MOVE_ID,
} from "./editorHelpers";
import { MAX_SAVE_FILE_BYTES, parseSaveBuffer } from "./detect";
import { GEN6_ORAS_SIZE, GEN6_XY_SIZE, GEN7_USUM_SIZE } from "./gen67";
import { applySaveSyncPlan, buildSaveSyncPlan } from "./reconcile";
import { SaveParseError } from "./types";

const yellowBundle = loadTestBundle("yellow");
const crystalBundle = loadTestBundle("crystal");
const platinumBundle = loadTestBundle("platinum");

function buildGen1YellowSaveWithFooter(): ArrayBuffer {
  const bytes = new Uint8Array(0x802c);
  const view = new DataView(bytes.buffer);
  // Populate distinct RTC footer bytes at 0x8000..0x802B to prove byte-exact preservation
  for (let i = 0; i < 0x2c; i += 1) bytes[0x8000 + i] = (0xa0 + i) & 0xff;

  bytes.set(encodeGen12String("ASH", 11), 0x2598);
  // Bag at 0x25C9: 1 Potion (0x14 x 5)
  bytes[0x25c9] = 1;
  bytes[0x25ca] = 0x14;
  bytes[0x25cb] = 5;
  bytes[0x25cc] = 0xff;
  // Money at 0x25F3: 3000 BCD (0x00 0x30 0x00)
  bytes[0x25f3] = 0x00;
  bytes[0x25f4] = 0x30;
  bytes[0x25f5] = 0x00;
  bytes[0x2602] = 0b00000011; // 2 badges
  view.setUint16(0x2605, 13579, false);
  bytes[0x284c] = 0x80; // current box 0, initialized
  bytes[0x29c3] = 0x54; // Yellow Pikachu starter

  // Party at 0x2F2C: 1 Pikachu (0x54 -> #25), Lv 18
  const pOff = 0x2f2c;
  bytes[pOff] = 1;
  bytes[pOff + 1] = 0x54;
  bytes[pOff + 2] = 0xff;
  const entryOff = pOff + 8;
  bytes[entryOff + 0x00] = 0x54;
  view.setUint16(entryOff + 0x01, 42, false); // curHP
  bytes[entryOff + 0x03] = 18;
  bytes[entryOff + 0x08] = 84; // Thunder Shock
  bytes[entryOff + 0x09] = 98; // Quick Attack
  view.setUint16(entryOff + 0x0c, 13579, false);
  bytes[entryOff + 0x0e] = 0x00;
  bytes[entryOff + 0x0f] = 0x16;
  bytes[entryOff + 0x10] = 0xc8;
  view.setUint16(entryOff + 0x1b, 0x9888, false);
  bytes[entryOff + 0x1d] = 0x40 | 30; // 1 PP-Up on slot 0
  bytes[entryOff + 0x21] = 18;
  view.setUint16(entryOff + 0x22, 42, false); // maxHP
  const otStart = entryOff + 6 * 44;
  const nickStart = otStart + 6 * 11;
  bytes.set(encodeGen12String("ASH", 11), otStart);
  bytes.set(encodeGen12String("Sparky", 11), nickStart);

  // Box 1 (currentBox at 0x30C0): 1 Pidgey (0x24 -> #16), Lv 6
  const bOff = 0x30c0;
  bytes[bOff] = 1;
  bytes[bOff + 1] = 0x24;
  bytes[bOff + 2] = 0xff;
  const bEntry = bOff + 22;
  bytes[bEntry + 0x00] = 0x24;
  bytes[bEntry + 0x03] = 6;
  bytes[bEntry + 0x08] = 16; // Gust
  view.setUint16(bEntry + 0x0c, 13579, false);
  view.setUint16(bEntry + 0x1b, 0x7777, false);
  const bOtStart = bEntry + 20 * 33;
  const bNickStart = bOtStart + 20 * 11;
  bytes.set(encodeGen12String("ASH", 11), bOtStart);
  bytes.set(encodeGen12String("Birdie", 11), bNickStart);

  let sum = 0;
  for (let i = 0x2598; i < 0x3523; i += 1) sum = (sum + bytes[i]) & 0xff;
  bytes[0x3523] = (~sum) & 0xff;
  return bytes.buffer;
}

function buildGen2CrystalSaveWithEgg(): ArrayBuffer {
  const bytes = new Uint8Array(0x8030);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 0x30; i += 1) bytes[0x8000 + i] = (0x50 + i) & 0xff;

  view.setUint16(0x2009, 44444, false);
  bytes.set(encodeGen12String("KRIS", 11), 0x200b);
  bytes.set([0x00, 0x30, 0xd4], 0x23dc); // 12500, unsigned big-endian
  bytes.set([0x03, 0xe8], 0x23e3); // 1000 coins
  bytes[0x23df] = 0xab; // First byte of Mom's money
  view.setUint16(0x23e5, 0b00000001_00001111, true); // 4 Johto + 1 Kanto
  // Crystal Item Pocket at 0x2420 (empty initialized: count=0, 0xFF) & Ball Pocket at 0x2465
  bytes[0x2420] = 0;
  bytes[0x2421] = 0xff;
  bytes[0x2465] = 0;
  bytes[0x2466] = 0xff;

  bytes[0x2700] = 0;
  for (let b = 0; b < 14; b += 1) {
    bytes.set(encodeGen12String(b === 1 ? "Grave" : `BOX${b + 1}`, 9), 0x2703 + b * 9);
    const stride = (22 + 33) * 20 + 4;
    const bankOff = b < 7 ? 0x4000 + b * stride : 0x6000 + (b - 7) * stride;
    bytes[bankOff] = 0;
    bytes[bankOff + 1] = 0xff;
  }

  // Party at 0x2865: Slot 0 = Cyndaquil (#155), Slot 1 = Egg (0xFD, Togepi #175)
  const pOff = 0x2865;
  bytes[pOff] = 2;
  bytes[pOff + 1] = 155;
  bytes[pOff + 2] = 0xfd;
  bytes[pOff + 3] = 0xff;
  const e0 = pOff + 8;
  bytes[e0 + 0x00] = 155;
  bytes[e0 + 0x01] = 138; // Charcoal
  bytes[e0 + 0x02] = 52; // Ember
  view.setUint16(e0 + 0x06, 44444, false);
  view.setUint16(e0 + 0x15, 0x9999, false);
  bytes[e0 + 0x1b] = 120; // friendship
  bytes[e0 + 0x1f] = 14;
  view.setUint16(e0 + 0x22, 38, false);
  view.setUint16(e0 + 0x24, 38, false);

  const e1 = e0 + 48;
  bytes[e1 + 0x00] = 175;
  bytes[e1 + 0x1f] = 5;

  const otStart = e0 + 6 * 48;
  const nickStart = otStart + 6 * 11;
  bytes.set(encodeGen12String("KRIS", 11), otStart);
  bytes.set(encodeGen12String("KRIS", 11), otStart + 11);
  bytes.set(encodeGen12String("Cinder", 11), nickStart);
  bytes.set(encodeGen12String("EGG", 11), nickStart + 11);

  let sum = 0;
  for (let i = 0x2009; i <= 0x2b82; i += 1) sum = (sum + bytes[i]) & 0xffff;
  view.setUint16(0x2d0d, sum, true);
  view.setUint16(0x1f0d, sum, true);
  return bytes.buffer;
}

function buildGen3EmeraldDualSlotSave(): ArrayBuffer {
  const bytes = new Uint8Array(0x20010);
  const view = new DataView(bytes.buffer);
  const sectionLengths = [3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000];
  for (let i = 0; i < 16; i += 1) bytes[0x20000 + i] = 0xc0 + i;

  const populateSlot = (slotOff: number, saveIdx: number, trainerName: string) => {
    const secKey = 0x12345678;
    const secKey16 = secKey & 0xffff;
    bytes.set(encodeGen3String(trainerName, 8), slotOff + 0x0000);
    view.setUint16(slotOff + 0x000a, 12345, true);
    view.setUint16(slotOff + 0x000c, 54321, true);
    view.setUint32(slotOff + 0x00ac, secKey, true);
    // Real Emerald saves hold data past 0x890 in section 0; see detectGen3Variant.
    view.setUint8(slotOff + 0x0891, 0xff);

    const sec1 = slotOff + 0x1000;
    view.setUint32(sec1 + 0x0234, 1, true);
    view.setUint32(sec1 + 0x0490, (15000 ^ secKey) >>> 0, true); // Money = 15000
    view.setUint16(sec1 + 0x0494, (250 ^ secKey16) & 0xffff, true); // Coins = 250
    // 1 Potion (ID 13) x 5 in Item Pocket at 0x0560
    view.setUint16(sec1 + 0x0560, 13, true);
    view.setUint16(sec1 + 0x0562, (5 ^ secKey16) & 0xffff, true);

    const monOff = sec1 + 0x0238;
    const pid = 0x00000003; // Adamant
    const otid = (54321 << 16) | 12345;
    view.setUint32(monOff + 0x00, pid, true);
    view.setUint32(monOff + 0x04, otid >>> 0, true);
    bytes.set(encodeGen3String("Gecko", 10), monOff + 0x08);
    view.setUint8(monOff + 0x54, 12);
    view.setUint16(monOff + 0x56, 34, true);
    view.setUint16(monOff + 0x58, 34, true);

    const plain = new Uint8Array(48);
    const pView = new DataView(plain.buffer);
    const order = BLOCK_SHUFFLE_ORDERS[pid % 24];
    const physFor = (logical: number) => order.indexOf(logical) * 12;
    pView.setUint16(physFor(0) + 0, 277, true); // Treecko -> #252
    pView.setUint16(physFor(0) + 2, 139, true); // Oran Berry
    pView.setUint32(physFor(0) + 4, 1000, true);
    pView.setUint8(physFor(0) + 9, 70); // friendship
    pView.setUint16(physFor(1) + 0, 1, true);
    pView.setUint16(physFor(1) + 2, 71, true);
    pView.setUint32(physFor(3) + 4, packIvWord({ hp: 10, attack: 12, defense: 14, speed: 16, sp_atk: 18, sp_def: 20 }, false, 0), true);

    const csum = sumUint16Words(pView, 0, 48);
    view.setUint16(monOff + 0x1c, csum, true);
    const key = (pid ^ otid) >>> 0;
    for (let i = 0; i < 48; i += 4) {
      view.setUint32(monOff + 0x20 + i, (pView.getUint32(i, true) ^ key) >>> 0, true);
    }

    for (let s = 0; s < 14; s += 1) {
      const off = slotOff + s * 0x1000;
      let sum = 0;
      for (let i = 0; i < sectionLengths[s]; i += 4) sum = (sum + view.getUint32(off + i, true)) >>> 0;
      view.setUint16(off + 0xff4, s, true);
      view.setUint16(off + 0xff6, ((sum & 0xffff) + (sum >>> 16)) & 0xffff, true);
      view.setUint32(off + 0xff8, 0x08012025, true);
      view.setUint32(off + 0xffc, saveIdx, true);
    }
  };

  populateSlot(0x00000, 5, "May"); // Active slot
  populateSlot(0x0e000, 4, "OldMay"); // Backup slot
  return bytes.buffer;
}

function buildPk45Mon(params: {
  gen: 4 | 5;
  isParty: boolean;
  pid: number;
  otid: number;
  species: number;
  level: number;
  exp: number;
  abilityId: number;
  natureIndex?: number;
  heldItemId: number;
  moves: number[];
  nickname: string;
  metLocationId: number;
  formIndex?: number;
}): Uint8Array {
  const size = params.isParty ? (params.gen === 4 ? 236 : 220) : 136;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  view.setUint32(0x00, params.pid, true);
  const shift = ((params.pid >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const physFor = (logical: number) => 0x08 + order.indexOf(logical) * 32;
  const aOff = physFor(0), bOff = physFor(1), cOff = physFor(2), dOff = physFor(3);

  view.setUint16(aOff + 0x00, params.species, true);
  view.setUint16(aOff + 0x02, params.heldItemId, true);
  view.setUint32(aOff + 0x04, params.otid, true);
  view.setUint32(aOff + 0x08, params.exp, true);
  view.setUint8(aOff + 0x0c, 70);
  view.setUint8(aOff + 0x0d, params.abilityId);
  params.moves.forEach((m, idx) => {
    if (idx < 4) view.setUint16(bOff + idx * 2, m, true);
  });
  view.setUint32(bOff + 0x10, packIvWord({ hp: 15, attack: 20, defense: 15, speed: 22, sp_atk: 14, sp_def: 16 }, false, 0), true);
  if (params.gen === 5 && params.natureIndex !== undefined) view.setUint8(bOff + 0x19, params.natureIndex);
  if (params.formIndex) view.setUint8(bOff + 0x18, params.formIndex << 3); // PK4/PK5 0x40 bits 3-7
  if (params.gen === 4) {
    view.setUint16(bOff + 0x1e, params.metLocationId, true);
    encodeGen4String(view, cOff, params.nickname, 11);
  } else {
    view.setUint16(dOff + 0x18, params.metLocationId, true); // PK5 met location @ 0x80
    encodeGen5String(view, cOff, params.nickname, 11);
  }
  const csum = sumUint16Words(view, 0x08, 0x80);
  view.setUint16(0x06, csum, true);
  cryptGen45Words(view, 0x08, 0x80, csum);
  if (params.isParty) {
    view.setUint8(0x8c, params.level);
    view.setUint16(0x8e, 40, true);
    view.setUint16(0x90, 40, true);
    cryptGen45Words(view, 0x88, size - 0x88, params.pid);
  }
  return buf;
}

function buildGen4PlatinumDsv(boxed?: { species: number; exp: number }): ArrayBuffer {
  const bytes = new Uint8Array(0x80000 + 122);
  const view = new DataView(bytes.buffer);
  // Populate backup block marker at 0x40000 to ensure untouched
  bytes[0x40000] = 0xde;
  bytes[0x40001] = 0xad;

  encodeGen4String(view, 0x0068, "Dawn", 8);
  view.setUint16(0x0078, 54321, true);
  view.setUint16(0x007a, 11111, true);
  view.setUint32(0x007c, 18500, true); // Money
  view.setUint8(0x0082, 0b00001111); // 4 badges
  view.setUint32(0x009c, 2, true); // 2 party mons

  const otid = ((11111 << 16) | 54321) >>> 0;
  bytes.set(
    buildPk45Mon({
      gen: 4, isParty: true, pid: 0x0000000d, otid, species: 390, level: 14, exp: 2200,
      abilityId: 66, heldItemId: 155, moves: [52, 10], nickname: "Blaze", metLocationId: 16,
    }),
    0x00a0,
  );
  bytes.set(
    buildPk45Mon({
      gen: 4, isParty: true, pid: 0x00000003, otid, species: 396, level: 13, exp: 1800,
      abilityId: 51, heldItemId: 0, moves: [33, 17], nickname: "Star", metLocationId: 17,
    }),
    0x00a0 + 236,
  );

  const storageOff = 0xcf2c;
  if (boxed) {
    bytes.set(buildPk45Mon({
      gen: 4, isParty: false, pid: 0x12345678, otid, species: boxed.species, level: 0, exp: boxed.exp,
      abilityId: 22, heldItemId: 0, moves: [98, 19], nickname: "Test", metLocationId: 30,
    }), storageOff + 4);
  }
  encodeGen4String(view, storageOff + 0x11ee4 + 1 * 40, "Dead", 20);

  view.setUint16(0xcf2c - 2, crc16Ccitt(bytes, 0, 0xcf2c - 20), true);
  view.setUint16(storageOff + 0x121e4 - 2, crc16Ccitt(bytes, storageOff, 0x121e4 - 20), true);

  const footerTag = new TextEncoder().encode("|-DESMUME SAVE-|");
  bytes.set(footerTag, bytes.length - footerTag.length);
  return bytes.buffer;
}

function buildGen5BlackSaveWithMirrorTable(): ArrayBuffer {
  const bytes = new Uint8Array(0x80000);
  const view = new DataView(bytes.buffer);
  const otid = ((33333 << 16) | 22222) >>> 0;

  // Trainer block @ 0x19400 (len 0x68, mirrorIndex 27)
  encodeGen5String(view, 0x19404, "Hilbert", 8);
  view.setUint16(0x19414, 22222, true);
  view.setUint16(0x19416, 33333, true);

  // Misc block @ 0x21200 (len 0xEC, mirrorIndex 52)
  view.setUint32(0x21200, 50000, true); // Money
  view.setUint8(0x21204, 0b00000011); // 2 badges

  // Party block @ 0x18E00 (len 0x534, mirrorIndex 26)
  view.setUint32(0x18e04, 1, true);
  bytes.set(
    buildPk45Mon({
      gen: 5, isParty: true, pid: 0x12340001, otid, species: 501, level: 16, exp: 3400,
      abilityId: 67, natureIndex: 3, heldItemId: 0, moves: [55, 33], nickname: "Mizu", metLocationId: 4,
    }),
    0x18e08,
  );

  // Populate inline CRCs AND Checksum Info Mirror Table @ 0x23F00 (len 0x8C)
  const blocks: Array<[number, number, number]> = [
    [0x00000, 0x03e0, 0],
    ...Array.from({ length: 24 }, (_, b): [number, number, number] => [0x00400 + b * 0x1000, 0x0ff0, 1 + b]),
    [0x18400, 0x09c0, 25],
    [0x18e00, 0x0534, 26],
    [0x19400, 0x0068, 27],
    [0x21200, 0x00ec, 52],
  ];
  for (const [off, len, idx] of blocks) {
    const crc = crc16Ccitt(bytes, off, len);
    view.setUint16(off + len + 2, crc, true);
    view.setUint16(0x23f00 + idx * 2, crc, true);
  }
  view.setUint16(0x23f00 + 0x8c + 0x0e, crc16Ccitt(bytes, 0x23f00, 0x8c), true); // table CRC @ 0x23F9A
  return bytes.buffer;
}

function buildPk67Mon(params: {
  gen: 6 | 7;
  isParty: boolean;
  ec: number;
  pid: number;
  otid: number;
  species: number;
  level: number;
  exp: number;
  abilityId: number;
  natureIndex: number;
  heldItemId: number;
  moves: number[];
  nickname: string;
  hyperTrainFlags?: number;
  formIndex?: number;
}): Uint8Array {
  const storedSize = 0xe8;
  const size = params.isParty ? 0x104 : storedSize;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  view.setUint32(0x00, params.ec, true);
  view.setUint16(0x04, 0, true);
  const shift = ((params.ec >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const physFor = (logical: number) => 0x08 + order.indexOf(logical) * 56;
  const aOff = physFor(0), bOff = physFor(1), dOff = physFor(3);

  view.setUint16(aOff + 0x00, params.species, true);
  view.setUint16(aOff + 0x02, params.heldItemId, true);
  view.setUint32(aOff + 0x04, params.otid, true);
  view.setUint32(aOff + 0x08, params.exp, true);
  view.setUint8(aOff + 0x0c, params.abilityId);
  view.setUint32(aOff + 0x10, params.pid, true);
  view.setUint8(aOff + 0x14, params.natureIndex);
  if (params.formIndex) view.setUint8(aOff + 0x15, params.formIndex << 3); // PK6/PK7 0x1D bits 3-7
  encodeGen67String(view, bOff + 0x00, params.nickname, 12);
  params.moves.forEach((m, idx) => {
    if (idx < 4) view.setUint16(bOff + 0x1a + idx * 2, m, true);
  });
  view.setUint32(bOff + 0x34, packIvWord({ hp: 10, attack: 12, defense: 14, speed: 16, sp_atk: 18, sp_def: 20 }, false, 0), true);
  view.setUint8(dOff + 0x1a, 140);
  if (params.gen === 7 && params.hyperTrainFlags) view.setUint8(dOff + 0x2e, params.hyperTrainFlags);

  const csum = sumUint16Words(view, 0x08, storedSize - 0x08);
  view.setUint16(0x06, csum, true);
  cryptGen45Words(view, 0x08, storedSize - 0x08, params.ec);
  if (params.isParty) {
    view.setUint8(0xec, params.level);
    view.setUint16(0xf0, 45, true);
    view.setUint16(0xf2, 45, true);
    cryptGen45Words(view, storedSize, size - storedSize, params.ec);
  }
  return buf;
}

describe("Gen 1–7 Surgical Save Editor & Post-Write Integrity Verification", () => {
  it("edits Gen 1 Yellow party, bag, BCD money/coins, badges, and preserves 44-byte RTC footer", () => {
    const rawBuf = buildGen1YellowSaveWithFooter();
    const ctx = buildSaveWriteContext(yellowBundle);
    const snap = inspectSaveBufferForEditor(rawBuf, "yellow.sav", ctx);
    expect(snap.writable).toBe(true);
    expect(snap.trainer.money).toBe(3000);
    expect(snap.bag.supported).toBe(true);
    expect(snap.bag.pockets[0].items).toHaveLength(1);

    // 1. No-op idempotency check
    const noop = applySaveEdits(snap, {}, ctx);
    expect(noop.bytes.length).toBe(0x802c);
    expect(Array.from(noop.bytes.subarray(0x8000))).toEqual(Array.from(new Uint8Array(rawBuf).subarray(0x8000)));
    expect(noop.reparsed.party[0].nickname).toBe("Sparky");

    // 2. Full surgical edit + move Box Pidgey into Party
    const gen1Items = getSlugToItemIdMap(1);
    const res = applySaveEdits(
      snap,
      {
        pokemonEdits: {
          "party:0": {
            nickname: "Thunder",
            level: 34,
            moveIds: [SLUG_TO_MOVE_ID["thunderbolt"], SLUG_TO_MOVE_ID["quick-attack"], SLUG_TO_MOVE_ID["thunder-wave"]],
            ivs: { hp: 30, attack: 30, defense: 28, sp_atk: 30, sp_def: 30, speed: 30 },
            evs: { hp: 0, attack: 0, defense: 0, sp_atk: 252, sp_def: 252, speed: 252 },
          },
          "box:0:0": {
            moveTo: { isParty: true, partySlot: 1 },
          },
        },
        bagEdits: [
          { pocketId: "items", itemId: gen1Items["rare-candy"], count: 99 },
          { pocketId: "items", itemId: gen1Items["max-repel"], count: 50 },
        ],
        trainerEdit: {
          name: "RED",
          money: 999999,
          coins: 4567,
          badges: [true, true, true, true, true, true, false, false],
        },
      },
      ctx,
    );

    expect(res.bytes.length).toBe(0x802c);
    expect(Array.from(res.bytes.subarray(0x8000))).toEqual(Array.from(new Uint8Array(rawBuf).subarray(0x8000)));
    expect(res.reparsed.trainerName).toBe("RED");
    expect(res.reparsed.badgeCount).toBe(6);
    expect(res.reparsed.party).toHaveLength(2);
    expect(res.reparsed.boxes).toHaveLength(0);
    expect(res.reparsed.party[0].nickname).toBe("Thunder");
    expect(res.reparsed.party[0].level).toBe(34);
    expect(res.reparsed.party[0].ivs.attack).toBe(30);
    expect(res.reparsed.party[0].evs.sp_atk).toBe(252);
    expect(res.reparsed.party[1].nickname).toBe("Birdie");

    // Verify re-inspection reads updated money, coins, party HP, and bag
    const afterSnap = inspectSaveBufferForEditor(res.bytes, "yellow.sav", ctx);
    expect(afterSnap.trainer.money).toBe(999999);
    expect(afterSnap.trainer.coins).toBe(4567);
    expect(afterSnap.pokemon[0].currentHp).toBeGreaterThan(60);
    const rareCandy = afterSnap.bag.pockets[0].items.find((i) => i.slug === "rare-candy");
    expect(rareCandy?.count).toBe(99);
  });

  it("refuses to move the last remaining party Pokémon to a PC box", () => {
    const snap = inspectSaveBufferForEditor(buildGen1YellowSaveWithFooter(), "yellow.sav");
    expect(() =>
      applySaveEdits(snap, {
        pokemonEdits: { "party:0": { moveTo: { isParty: false, boxIndex: 1, boxSlot: 0 } } },
      }),
    ).toThrow(SaveParseError);
  });

  it("edits Gen 2 Crystal party (preserving adjacent Egg!), shiny DVs, held item, bag, dual checksum, and 48-byte RTC footer", () => {
    const rawBuf = buildGen2CrystalSaveWithEgg();
    const ctx = buildSaveWriteContext(crystalBundle);
    const snap = inspectSaveBufferForEditor(rawBuf, "crystal.sav", ctx);
    expect(snap.writable).toBe(true);
    expect(snap.trainer.money).toBe(12500);
    expect(snap.trainer.coins).toBe(1000);
    expect(snap.bag.supported).toBe(true);

    const gen2Items = getSlugToItemIdMap(2);
    const res = applySaveEdits(
      snap,
      {
        pokemonEdits: {
          "party:0": {
            nickname: "Vulcan",
            level: 32,
            heldItemId: gen2Items["leftovers"],
            shiny: true,
            friendship: 250,
            moveIds: [SLUG_TO_MOVE_ID["flamethrower"], SLUG_TO_MOVE_ID["thunder-punch"]],
          },
        },
        bagEdits: [
          { pocketId: "items", itemId: gen2Items["rare-candy"], count: 95 },
          { pocketId: "balls", itemId: gen2Items["ultra-ball"], count: 40 },
        ],
        trainerEdit: {
          money: 345678,
          coins: 9999,
          badges: [true, true, true, true, true, true, true, true],
          kantoBadges: [true, true, false, false, false, false, false, false],
        },
      },
      ctx,
    );

    expect(res.bytes.length).toBe(0x8030);
    expect(Array.from(res.bytes.subarray(0x8000))).toEqual(Array.from(new Uint8Array(rawBuf).subarray(0x8000)));
    // Party still has count=2 in raw bytes because Egg in slot 1 was preserved!
    expect(res.bytes[0x2865]).toBe(2);
    expect(res.bytes[0x2865 + 2]).toBe(0xfd); // Egg marker intact!

    const after = inspectSaveBufferForEditor(res.bytes, "crystal.sav", ctx);
    expect(after.pokemon[0].nickname).toBe("Vulcan");
    expect(after.pokemon[0].level).toBe(32);
    expect(after.pokemon[0].shiny).toBe(true);
    expect(after.pokemon[0].friendship).toBe(250);
    expect(after.pokemon[0].heldItemId).toBe(gen2Items["leftovers"]);
    expect(after.trainer.money).toBe(345678);
    expect(after.trainer.coins).toBe(9999);
    expect([...res.bytes.slice(0x23dc, 0x23e0)]).toEqual([0x05, 0x46, 0x4e, 0xab]);
    expect([...res.bytes.slice(0x23e3, 0x23e5)]).toEqual([0x27, 0x0f]);
    expect(after.parsed.badgeCount).toBe(10);
    expect(after.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "rare-candy")?.count).toBe(95);
    expect(after.bag.pockets.find((p) => p.id === "balls")?.items.find((i) => i.slug === "ultra-ball")?.count).toBe(40);
  });

  it("edits Gen 3 Emerald active slot while keeping backup slot & RTC footer 100% untouched, and remaps PID identity on RunSync", () => {
    const rawBuf = buildGen3EmeraldDualSlotSave();
    const rawView = new Uint8Array(rawBuf);
    const snap = inspectSaveBufferForEditor(rawBuf, "emerald.sav");
    expect(snap.writable).toBe(true);
    expect(snap.trainer.money).toBe(15000);
    expect(snap.trainer.coins).toBe(250);

    // Sync initial save into an Emerald-like run first
    let run = createNewRun("emerald", "Emerald Run", ["first-encounter"]);
    const initialPlan = buildSaveSyncPlan(snap.parsed, platinumBundle, run);
    run = applySaveSyncPlan(run, initialPlan);
    expect(run.encounters[STARTER_LOCATION_ID]?.pokemonSlug).toBe("treecko");
    const oldIdentity = run.encounters[STARTER_LOCATION_ID]?.saveIdentity;
    expect(oldIdentity).toBeTruthy();

    const gen3Items = getSlugToItemIdMap(3);
    const res = applySaveEdits(snap, {
      pokemonEdits: {
        "party:0": {
          nickname: "Scepty",
          level: 36,
          natureIndex: 13, // Jolly (changes PID!)
          shiny: true,
          abilitySlot: 0,
          heldItemId: gen3Items["sitrus-berry"],
          ivs: { hp: 31, attack: 31, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 },
          evs: { hp: 4, attack: 0, defense: 0, sp_atk: 252, sp_def: 0, speed: 252 },
          moveIds: [SLUG_TO_MOVE_ID["leaf-blade"], SLUG_TO_MOVE_ID["dragon-claw"]],
        },
      },
      bagEdits: [
        { pocketId: "items", itemId: gen3Items["rare-candy"], count: 99 },
        { pocketId: "berries", itemId: gen3Items["sitrus-berry"], count: 50 },
      ],
      trainerEdit: {
        money: 777777,
        coins: 5000,
        badges: [true, true, true, true, true, false, false, false],
      },
    });

    // Backup slot B (0x0E000..0x1BFFF) and 16-byte RTC footer (0x20000..0x2000F) MUST be byte-for-byte identical!
    expect(Array.from(res.bytes.subarray(0x0e000, 0x1c000))).toEqual(Array.from(rawView.subarray(0x0e000, 0x1c000)));
    expect(Array.from(res.bytes.subarray(0x20000))).toEqual(Array.from(rawView.subarray(0x20000)));

    const after = inspectSaveBufferForEditor(res.bytes, "emerald.sav");
    expect(after.pokemon[0].nickname).toBe("Scepty");
    expect(after.pokemon[0].level).toBe(36);
    expect(after.pokemon[0].natureIndex).toBe(13);
    expect(after.pokemon[0].shiny).toBe(true);
    expect(after.pokemon[0].evs.sp_atk).toBe(252);
    expect(after.trainer.money).toBe(777777);
    expect(after.trainer.coins).toBe(5000);
    expect(after.parsed.badgeCount).toBe(5);
    expect(after.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "rare-candy")?.count).toBe(99);

    // Verify syncEditedSaveToRun remaps PID change in-place with 0 duplicate encounters!
    expect(res.identityRemap[oldIdentity!]).toBe(after.pokemon[0].saveIdentity);
    const { updatedRun, plan } = syncEditedSaveToRun(run, res, platinumBundle);
    expect(plan.addedCount).toBe(0);
    expect(plan.updatedCount).toBe(1);
    expect(updatedRun.encounters[STARTER_LOCATION_ID]?.nickname).toBe("Scepty");
    expect(updatedRun.encounters[STARTER_LOCATION_ID]?.level).toBe(36);
    expect(updatedRun.encounters[STARTER_LOCATION_ID]?.nature).toBe("jolly");
  });

  it("activates ROM Hack Save Guard on CFRU / pokeemerald-expansion hacks (Radical Red & Run & Bun)", () => {
    const rawBuf = buildGen3EmeraldDualSlotSave();
    const guardedSnap = inspectSaveBufferForEditor(rawBuf, "run-and-bun.sav", {
      activeGameId: "run-and-bun",
      baseGeneration: 3,
      mechanicsGeneration: 8,
    });
    expect(guardedSnap.writable).toBe(false);
    expect(guardedSnap.readOnlyReason).toMatch(/ROM Hack Save Guard/);
    expect(() => applySaveEdits(guardedSnap, { trainerEdit: { money: 999999 } })).toThrow(SaveParseError);
  });

  describe("Platinum editor level and EXP round trips", () => {
    const ctx = buildSaveWriteContext(platinumBundle);
    const open = (bytes: ArrayBuffer | Uint8Array) => inspectSaveBufferForEditor(bytes, "platinum.dsv", ctx);
    const slot = "box:0:0";
    const boxed = (snapshot: ReturnType<typeof open>) => snapshot.pokemon.find(mon => mon.slotKey === slot)!;

    // Fixed level 22 thresholds from experience.csv, independent of the editor's formula.
    it.each([
      ["staravia", 7577],
      ["chansey", 8518],
      ["onix", 10648],
      ["gible", 13310],
      ["nincada", 16610],
      ["shroomish", 7666],
    ] as const)("writes the exact level 22 EXP for boxed %s", (slug, threshold) => {
      const entry = platinumBundle.pokemon[slug];
      const before = open(buildGen4PlatinumDsv({ species: entry.species_id, exp: threshold - 1 }));
      expect(boxed(before).level).toBeNull();
      expect.soft(savedPokemonLevel(boxed(before), entry)).toBe(21);
      const result = applySaveEdits(before, { pokemonEdits: { [slot]: { level: 22 } } }, ctx);
      const after = boxed(open(result.bytes));
      expect(after.exp).toBe(threshold);
      expect(savedPokemonLevel(after, entry)).toBe(22);
    });

    it("preserves Staravia's exact EXP when withdrawing and depositing it", () => {
      const before = open(buildGen4PlatinumDsv({ species: 397, exp: 6458 }));
      expect(savedPokemonLevel(boxed(before), platinumBundle.pokemon.staravia)).toBe(21);
      const withdraw = applySaveEdits(before, {
        pokemonEdits: { [slot]: { moveTo: { isParty: true, partySlot: 2 } } },
      }, ctx);
      const party = open(withdraw.bytes);
      expect(party.parsed.party[2]).toMatchObject({ speciesNationalId: 397, level: 21, exp: 6458 });
      const deposit = applySaveEdits(party, {
        pokemonEdits: { "party:2": { moveTo: { isParty: false, boxIndex: 0, boxSlot: 0 } } },
      }, ctx);
      const after = boxed(open(deposit.bytes));
      expect(after.exp).toBe(6458);
      expect(savedPokemonLevel(after, platinumBundle.pokemon.staravia)).toBe(21);
    });

    it("retains partial progress toward the next level when changing a held item", () => {
      const before = open(buildGen4PlatinumDsv({ species: 397, exp: 7000 }));
      const result = applySaveEdits(before, { pokemonEdits: { [slot]: { heldItemId: 155 } } }, ctx);
      const after = boxed(open(result.bytes));
      expect(after).toMatchObject({ heldItemId: 155, exp: 7000 });
      expect(savedPokemonLevel(after, platinumBundle.pokemon.staravia)).toBe(21);
    });
  });

  it("edits Gen 4 Platinum .dsv, moves fallen party Pokémon to Grave box, preserves DeSmuME footer & backup half, and syncs death to run", () => {
    const rawBuf = buildGen4PlatinumDsv();
    const rawView = new Uint8Array(rawBuf);
    const ctx = buildSaveWriteContext(platinumBundle);
    const snap = inspectSaveBufferForEditor(rawBuf, "platinum.dsv", ctx);
    expect(snap.writable).toBe(true);
    expect(snap.parsed.party).toHaveLength(2);

    let run = createNewRun("platinum", "Platinum Run", ["first-encounter"]);
    run = applySaveSyncPlan(run, buildSaveSyncPlan(snap.parsed, platinumBundle, run));

    const gen4Items = getSlugToItemIdMap(4);
    const res = applySaveEdits(
      snap,
      {
        pokemonEdits: {
          "party:0": {
            level: 37,
            natureIndex: 14, // Naive
            heldItemId: gen4Items["leftovers"],
            ivs: { hp: 31, attack: 31, defense: 31, sp_atk: 31, sp_def: 31, speed: 31 },
            evs: { hp: 0, attack: 252, defense: 0, sp_atk: 4, sp_def: 0, speed: 252 },
          },
          // Move Starly (party:1) to Box 2 ("Dead", boxIndex 1, slot 0)
          "party:1": {
            moveTo: { isParty: false, boxIndex: 1, boxSlot: 0 },
          },
        },
        bagEdits: [
          { pocketId: "medicine", itemId: gen4Items["rare-candy"], count: 99 },
          { pocketId: "items", itemId: gen4Items["max-repel"], count: 99 },
          { pocketId: "berries", itemId: gen4Items["pomeg-berry"], count: 50 },
        ],
        trainerEdit: {
          money: 888888,
          badges: [true, true, true, true, true, false, false, false],
        },
      },
      ctx,
    );

    // DeSmuME 122-byte footer & +0x40000 backup markers preserved!
    expect(res.bytes.length).toBe(0x80000 + 122);
    expect(Array.from(res.bytes.subarray(0x80000))).toEqual(Array.from(rawView.subarray(0x80000)));
    expect(res.bytes[0x40000]).toBe(0xde);
    expect(res.bytes[0x40001]).toBe(0xad);

    expect(res.reparsed.party).toHaveLength(1);
    expect(res.reparsed.boxes).toHaveLength(1);
    expect(res.reparsed.boxes[0].boxIndex).toBe(1); // "Dead" box
    expect(res.reparsed.party[0].level).toBe(37);
    expect(res.reparsed.party[0].exp).toBe(43808); // Chimchar, medium slow
    expect(res.reparsed.party[0].natureIndex).toBe(14);

    const after = inspectSaveBufferForEditor(res.bytes, "platinum.dsv", ctx);
    expect(after.trainer.money).toBe(888888);
    expect(after.bag.pockets.find((p) => p.id === "medicine")?.items.find((i) => i.slug === "rare-candy")?.count).toBe(99);

    const { updatedRun } = syncEditedSaveToRun(run, res, platinumBundle);
    const starlyRec = Object.values(updatedRun.encounters).find((e) => e.pokemonSlug === "starly");
    expect(starlyRec?.status).toBe("dead");
    expect(updatedRun.encounters[STARTER_LOCATION_ID]?.level).toBe(37);
  });

  it("edits Gen 5 Black .sav and updates BOTH inline block CRCs and the 0x23F00 Checksum Info Mirror Table", () => {
    const rawBuf = buildGen5BlackSaveWithMirrorTable();
    const snap = inspectSaveBufferForEditor(rawBuf, "black.sav");
    expect(snap.writable).toBe(true);
    expect(snap.trainer.money).toBe(50000);

    const gen5Items = getSlugToItemIdMap(5);
    const oldIdentity = snap.pokemon[0].saveIdentity;
    const res = applySaveEdits(snap, {
      pokemonEdits: {
        "party:0": {
          nickname: "Samurott",
          level: 36,
          natureIndex: 10, // Timid (explicit byte in Gen 5 -> PID & saveIdentity don't change!)
          evs: { hp: 4, attack: 0, defense: 0, sp_atk: 252, sp_def: 0, speed: 252 },
        },
      },
      bagEdits: [{ pocketId: "medicine", itemId: gen5Items["rare-candy"], count: 99 }],
      trainerEdit: {
        name: "Touya",
        money: 654321,
        badges: [true, true, true, true, false, false, false, false],
      },
    });

    const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    // Verify BOTH inline CRCs and 0x23F00 mirror slots match!
    for (const [off, len, idx] of [
      [0x18400, 0x09c0, 25],
      [0x18e00, 0x0534, 26],
      [0x19400, 0x0068, 27],
      [0x21200, 0x00ec, 52],
    ] as const) {
      const expected = crc16Ccitt(res.bytes, off, len);
      expect(view.getUint16(off + len + 2, true)).toBe(expected);
      expect(view.getUint16(0x23f00 + idx * 2, true)).toBe(expected);
    }
    expect(view.getUint16(0x23f00 + 0x8c + 0x0e, true)).toBe(crc16Ccitt(res.bytes, 0x23f00, 0x8c));

    expect(res.reparsed.party[0].saveIdentity).toBe(oldIdentity);
    expect(res.reparsed.party[0].nickname).toBe("Samurott");
    expect(res.reparsed.party[0].natureIndex).toBe(10);
    expect(res.reparsed.trainerName).toBe("Touya");
    expect(res.reparsed.badgeCount).toBe(4);
  });

  it("edits Gen 6 X decrypted 3DS main save (Party, MyItem Block 1 Bag stack, Money, Badges) with valid BEEF crc16Ccitt", () => {
    const bytes = new Uint8Array(GEN6_XY_SIZE);
    const view = new DataView(bytes.buffer);
    const bo = GEN6_XY_SIZE - 0x200;

    // Block 1 (MyItem @ 0x00400, len 0xB88 per PKHeX SaveBlockAccessor6XY; Block 0 is Puff):
    // Rare Candy (ID 50) x 3 in the first Items-pouch slot
    view.setUint16(0x0400, 50, true);
    view.setUint16(0x0402, 3, true);
    view.setUint32(bo + 0x14 + 1 * 8 + 0, 0xb88, true);
    view.setUint16(bo + 0x14 + 1 * 8 + 4, 1, true);
    view.setUint16(bo + 0x14 + 1 * 8 + 6, crc16Ccitt(bytes, 0x00400, 0xb88), true);

    // MyStatus (block 17 @ 0x14000, len 0x170)
    view.setUint16(0x14000, 11111, true);
    view.setUint16(0x14002, 22222, true);
    bytes[0x14004] = 24;
    encodeGen67String(view, 0x14048, "Calem", 12);

    // Misc (block 11 @ 0x04200, len 0x140)
    view.setUint32(0x04208, 25000, true); // Money
    bytes[0x0420c] = 0b00000111; // 3 badges

    // Party (block 18 @ 0x14200, len 0x61C)
    const otid = ((22222 << 16) | 11111) >>> 0;
    bytes[0x14200 + 6 * 0x104] = 1;
    bytes.set(
      buildPk67Mon({
        gen: 6, isParty: true, ec: 0x12345678, pid: 0x87654321, otid, species: 656,
        level: 15, exp: 2500, abilityId: 67, natureIndex: 3, heldItemId: 0, moves: [145, 98], nickname: "Kero",
      }),
      0x14200,
    );

    view.setUint16(bo + 0x14 + 11 * 8 + 6, crc16Ccitt(bytes, 0x04200, 0x140), true);
    view.setUint16(bo + 0x14 + 17 * 8 + 6, crc16Ccitt(bytes, 0x14000, 0x170), true);
    view.setUint16(bo + 0x14 + 18 * 8 + 6, crc16Ccitt(bytes, 0x14200, 0x61c), true);

    const snap = inspectSaveBufferForEditor(bytes.buffer, "main");
    expect(snap.writable).toBe(true);
    expect(snap.trainer.money).toBe(25000);
    expect(snap.bag.supported).toBe(true);
    expect(snap.bag.pockets[0].items[0]).toMatchObject({ itemId: 50, slug: "rare-candy", count: 3 });

    const gen6Items = getSlugToItemIdMap(6);
    const res = applySaveEdits(snap, {
      pokemonEdits: {
        "party:0": {
          nickname: "Greninja",
          level: 36,
          natureIndex: 10, // Timid
          shiny: true,
          heldItemId: gen6Items["choice-scarf"],
          evs: { hp: 0, attack: 0, defense: 4, sp_atk: 252, sp_def: 0, speed: 252 },
        },
      },
      bagEdits: [{ pocketId: "bag", itemId: 50, count: 999 }],
      trainerEdit: {
        name: "Serena",
        money: 999999,
        badges: [true, true, true, true, true, true, true, false],
      },
    });

    const after = inspectSaveBufferForEditor(res.bytes, "main");
    expect(after.pokemon[0].saveIdentity).toBe(snap.pokemon[0].saveIdentity); // EC unchanged!
    expect(after.pokemon[0].nickname).toBe("Greninja");
    expect(after.pokemon[0].level).toBe(36);
    expect(after.pokemon[0].natureIndex).toBe(10);
    expect(after.pokemon[0].shiny).toBe(true);
    expect(after.trainer.name).toBe("Serena");
    expect(after.trainer.money).toBe(999999);
    expect(after.parsed.badgeCount).toBe(7);
    expect(after.bag.pockets[0].items[0].count).toBe(999);
  });

  it("edits Gen 7 Ultra Sun decrypted 3DS main save (32-bit bitpacked Bag preserving upper flags, Hyper Train clear, Grand Trials, BEEF crc16Invert)", () => {
    const bytes = new Uint8Array(GEN7_USUM_SIZE);
    const view = new DataView(bytes.buffer);
    const bo = GEN7_USUM_SIZE - 0x200;

    // Block 0 (Items @ 0x00000, len 0x89C): Rare Candy (ID 50), count 4, upper 12 flag bits = 0xABC
    const upperFlags = 0xabc00000 >>> 0;
    view.setUint32(0x0000, (upperFlags | (4 << 10) | 50) >>> 0, true);
    view.setUint32(bo + 0x14 + 0 * 8 + 0, 0x89c, true);
    view.setUint16(bo + 0x14 + 0 * 8 + 4, 0, true);
    view.setUint16(bo + 0x14 + 0 * 8 + 6, crc16Invert(bytes, 0x00000, 0x89c), true);

    // MyStatus (block 3 @ 0x01400, len 0xC0)
    view.setUint16(0x01400, 33333, true);
    view.setUint16(0x01402, 44444, true);
    bytes[0x01404] = 32;
    encodeGen67String(view, 0x01438, "Elio", 12);

    // Misc (block 9 @ 0x04400, len 0x1FC)
    view.setUint32(0x04404, 42000, true); // Gen 7 Money @ +0x04
    view.setUint32(0x04408, (0b00010 << 4) | 0x05, true); // 1 Grand Trial + low bits preserved

    // Party (block 4 @ 0x01600, len 0x61C)
    const otid = ((44444 << 16) | 33333) >>> 0;
    bytes[0x01600 + 6 * 0x104] = 1;
    bytes.set(
      buildPk67Mon({
        gen: 7, isParty: true, ec: 0x00024680, pid: 0x11112222, otid, species: 722,
        level: 17, exp: 3800, abilityId: 65, natureIndex: 3, heldItemId: 0, moves: [33, 64],
        nickname: "Hoot", hyperTrainFlags: 0x3f, // all Hyper Trained initially
      }),
      0x01600,
    );

    view.setUint16(bo + 0x14 + 3 * 8 + 6, crc16Invert(bytes, 0x01400, 0xc0), true);
    view.setUint16(bo + 0x14 + 4 * 8 + 6, crc16Invert(bytes, 0x01600, 0x61c), true);
    view.setUint16(bo + 0x14 + 9 * 8 + 6, crc16Invert(bytes, 0x04400, 0x1fc), true);

    const snap = inspectSaveBufferForEditor(bytes.buffer, "main");
    expect(snap.writable).toBe(true);
    expect(snap.trainer.money).toBe(42000);
    expect(snap.pokemon[0].ivs.speed).toBe(31); // from Hyper Training

    const res = applySaveEdits(snap, {
      pokemonEdits: {
        "party:0": {
          level: 40,
          ivs: { hp: 31, attack: 31, defense: 31, sp_atk: 31, sp_def: 31, speed: 0 }, // Trick Room 0 Spe IV!
        },
      },
      bagEdits: [{ pocketId: "bag", itemId: 50, count: 555 }],
      trainerEdit: {
        money: 1234567,
        badges: [true, true, true, false],
      },
    });

    const outView = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    // Upper 12 metadata bits in Gen 7 Bag word MUST be preserved!
    expect((outView.getUint32(0x0000, true) & 0xfff00000) >>> 0).toBe(upperFlags);
    // Unrelated low stamp bits at 0x04408 MUST be preserved!
    expect(outView.getUint32(0x04408, true) & 0x0f).toBe(0x05);

    const after = inspectSaveBufferForEditor(res.bytes, "main");
    expect(after.pokemon[0].ivs.speed).toBe(0); // Hyper Train cleared so 0 Spe IV works!
    expect(after.bag.pockets[0].items[0].count).toBe(555);
    expect(after.trainer.money).toBe(1234567);
    expect(after.parsed.badgeCount).toBe(3);
  });

  it("evolves Pokémon species across Gen 1, Gen 2, Gen 3, and Gen 4 saves with valid checksums and recalculated party stats", () => {
    const writeCtx = {
      baseStatsByNationalId: {
        25: { hp: 35, attack: 55, defense: 40, sp_atk: 50, sp_def: 50, speed: 90, bst: 320 },
        26: { hp: 60, attack: 90, defense: 55, sp_atk: 90, sp_def: 80, speed: 110, bst: 485 }, // Raichu
        155: { hp: 39, attack: 52, defense: 43, sp_atk: 60, sp_def: 50, speed: 65, bst: 309 },
        156: { hp: 58, attack: 64, defense: 58, sp_atk: 80, sp_def: 65, speed: 80, bst: 405 }, // Quilava
        258: { hp: 50, attack: 70, defense: 50, sp_atk: 50, sp_def: 50, speed: 40, bst: 310 },
        259: { hp: 70, attack: 85, defense: 70, sp_atk: 60, sp_def: 70, speed: 50, bst: 405 }, // Marshtomp (Gen 3 internal ID != national ID)
        390: { hp: 44, attack: 58, defense: 44, sp_atk: 58, sp_def: 44, speed: 61, bst: 309 },
        391: { hp: 64, attack: 78, defense: 52, sp_atk: 78, sp_def: 52, speed: 81, bst: 405 }, // Monferno
      },
      typesByNationalId: {
        26: ["electric"],
      },
    };

    // Gen 1: Pikachu (#25) -> Raichu (#26)
    const g1Snap = inspectSaveBufferForEditor(buildGen1YellowSaveWithFooter(), "yellow.sav", writeCtx);
    const g1Res = applySaveEdits(g1Snap, { pokemonEdits: { "party:0": { speciesId: 26 } } }, writeCtx);
    const g1After = inspectSaveBufferForEditor(g1Res.bytes, "yellow.sav", writeCtx);
    expect(g1After.pokemon[0].speciesNationalId).toBe(26);
    expect(g1After.pokemon[0].currentHp).toBeGreaterThan(g1Snap.pokemon[0].currentHp ?? 0);

    // Gen 2: Cyndaquil (#155) -> Quilava (#156)
    const g2Snap = inspectSaveBufferForEditor(buildGen2CrystalSaveWithEgg(), "crystal.sav", writeCtx);
    const g2Res = applySaveEdits(g2Snap, { pokemonEdits: { "party:0": { speciesId: 156 } } }, writeCtx);
    const g2After = inspectSaveBufferForEditor(g2Res.bytes, "crystal.sav", writeCtx);
    expect(g2After.pokemon[0].speciesNationalId).toBe(156);

    // Gen 3: Mudkip (#258) -> Marshtomp (#259, tests internal Gen 3 species lookup)
    const g3Snap = inspectSaveBufferForEditor(buildGen3EmeraldDualSlotSave(), "emerald.sav", writeCtx);
    const g3Res = applySaveEdits(g3Snap, { pokemonEdits: { "party:0": { speciesId: 259 } } }, writeCtx);
    const g3After = inspectSaveBufferForEditor(g3Res.bytes, "emerald.sav", writeCtx);
    expect(g3After.pokemon[0].speciesNationalId).toBe(259);
    expect(g3After.pokemon[0].currentHp).toBeGreaterThan(g3Snap.pokemon[0].currentHp ?? 0);

    // Gen 4 Platinum: Chimchar (#390) -> Monferno (#391) + ability update
    const g4Snap = inspectSaveBufferForEditor(buildGen4PlatinumDsv(), "platinum.dsv", writeCtx);
    const g4Res = applySaveEdits(g4Snap, { pokemonEdits: { "party:0": { speciesId: 391, abilityId: 66 } } }, writeCtx);
    const g4After = inspectSaveBufferForEditor(g4Res.bytes, "platinum.dsv", writeCtx);
    expect(g4After.pokemon[0].speciesNationalId).toBe(391);
    expect(g4After.pokemon[0].abilityId).toBe(66);
    expect(g4After.pokemon[0].currentHp).toBeGreaterThan(g4Snap.pokemon[0].currentHp ?? 0);
  });
});

describe("bughunt regressions: save block offsets match real game layouts", () => {
  function gen3SectionChecksum(view: DataView, off: number, len: number): number {
    let sum = 0;
    for (let i = 0; i < len; i += 4) sum = (sum + view.getUint32(off + i, true)) >>> 0;
    return ((sum & 0xffff) + (sum >>> 16)) & 0xffff;
  }

  it("Gen 3 badge flags are read/written inside section 2 of SaveBlock1 (0x1270 is large-block relative), even with rotated sections", () => {
    const lens = [3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000];
    const bytes = new Uint8Array(buildGen3EmeraldDualSlotSave());
    const view = new DataView(bytes.buffer);
    // Rotate slot A's physical sections by 5 (real saves rotate every save); footers keep their IDs.
    const slotA = bytes.slice(0, 0xe000);
    for (let i = 0; i < 14; i += 1) bytes.set(slotA.subarray(i * 0x1000, (i + 1) * 0x1000), ((i + 5) % 14) * 0x1000);
    const sec2 = ((2 + 5) % 14) * 0x1000;
    // Real Emerald: badge flag 0x867 -> byte 0x1270 + 0x10C = 0x137C of SaveBlock1 -> section 2 offset 0x3FC, bit 7.
    bytes[sec2 + 0x3fc] |= 0x80; // badge 1
    bytes[sec2 + 0x3fd] |= 0x01; // badge 2
    view.setUint16(sec2 + 0xff6, gen3SectionChecksum(view, sec2, lens[2]), true);

    const parsed = parseSaveBuffer(bytes.buffer, "emerald.sav");
    expect(parsed.badgeCount).toBe(2);

    const snap = inspectSaveBufferForEditor(bytes, "emerald.sav");
    expect(snap.trainer.badges.slice(0, 3)).toEqual([true, true, false]);
    const res = applySaveEdits(snap, { trainerEdit: { badges: [true, true, true, false, false, false, false, false] } });
    expect(res.reparsed.badgeCount).toBe(3);
    expect(res.bytes[sec2 + 0x3fd] & 0x02).toBe(0x02); // badge 3 = flag 0x869 -> bit 1 of 0x3FD
    // Only section 2's data byte + its checksum changed; no other section (e.g. section 3) was touched.
    const changed: number[] = [];
    for (let i = 0; i < 0x20010; i += 1) if (res.bytes[i] !== bytes[i]) changed.push(i);
    expect(changed.every((i) => (i >= sec2 && i < sec2 + 0xf80) || i === sec2 + 0xff6 || i === sec2 + 0xff7)).toBe(true);
  });

  it("Gen 4 HGSS Kanto badges are read/written at Trainer1 + 0x1F (general 0x83)", () => {
    const bytes = new Uint8Array(0x80000);
    const view = new DataView(bytes.buffer);
    encodeGen4String(view, 0x64, "Lyra", 8);
    view.setUint16(0x74, 12345, true);
    bytes[0x7e] = 0b00000011; // 2 Johto badges
    bytes[0x83] = 0b00000111; // 3 Kanto badges
    bytes[0x86] = 0xff; // unrelated data that must not be treated as badges
    const genLen = 0xf628, storOff = 0xf700, storLen = 0x12310;
    view.setUint16(genLen - 2, crc16Ccitt(bytes, 0, genLen - 16), true);
    view.setUint16(storOff + storLen - 2, crc16Ccitt(bytes, storOff, storLen - 16), true);

    const parsed = parseSaveBuffer(bytes.buffer, "heartgold.sav");
    expect(parsed.gameHint).toBe("heartgold");
    expect(parsed.badgeCount).toBe(5);

    const snap = inspectSaveBufferForEditor(bytes, "heartgold.sav");
    expect(snap.trainer.kantoBadges?.slice(0, 4)).toEqual([true, true, true, false]);
    const res = applySaveEdits(snap, { trainerEdit: { kantoBadges: [true, true, true, true, false, false, false, false] } });
    expect(res.bytes[0x83]).toBe(0b00001111);
    expect(res.bytes[0x86]).toBe(0xff);
    expect(res.reparsed.badgeCount).toBe(6);
  });

  it("Gen 5 met location is read from PK5 0x80 (block D + 0x18), not the egg date at 0x78", () => {
    // Fixture stores met location 4 at 0x80 and leaves egg date (0x78) zero.
    const parsed = parseSaveBuffer(buildGen5BlackSaveWithMirrorTable(), "black.sav");
    expect(parsed.party[0].metLocationId).toBe(4);
  });

  function buildGen5B2W2Save(): ArrayBuffer {
    const bytes = new Uint8Array(0x80000);
    const view = new DataView(bytes.buffer);
    const otid = ((33333 << 16) | 22222) >>> 0;
    encodeGen5String(view, 0x19404, "Nate", 8);
    view.setUint16(0x19414, 22222, true);
    view.setUint16(0x19416, 33333, true);
    view.setUint32(0x21100, 1234, true); // Misc: money
    view.setUint8(0x21104, 0b00000001); // Misc: 1 badge
    view.setUint8(0x21d04, 0xff); // Battle Subway Wi-Fi block data — must never be treated as badges
    view.setUint32(0x18e04, 1, true);
    bytes.set(
      buildPk45Mon({
        gen: 5, isParty: true, pid: 0x12340001, otid, species: 501, level: 16, exp: 3400,
        abilityId: 67, natureIndex: 3, heldItemId: 0, moves: [55, 33], nickname: "Mizu", metLocationId: 4,
      }),
      0x18e08,
    );
    // PKHeX SaveBlockAccessor5B2W2: inventory 0x9EC, party 0x534, trainer 0xB0, misc (52) 0x21100/0xF0,
    // Battle Subway Wi-Fi (58) 0x21D00/0xB90; checksum table 0x25F00/0x94 with its CRC at 0x25FA2.
    for (const [off, len, idx] of [
      [0x18400, 0x09ec, 25], [0x18e00, 0x0534, 26], [0x19400, 0x00b0, 27], [0x21100, 0x00f0, 52], [0x21d00, 0x0b90, 58],
    ] as const) {
      const crc = crc16Ccitt(bytes, off, len);
      view.setUint16(off + len + 2, crc, true);
      view.setUint16(0x25f00 + idx * 2, crc, true);
    }
    view.setUint16(0x25fa2, crc16Ccitt(bytes, 0x25f00, 0x94), true);
    return bytes.buffer;
  }

  it("Gen 5 B2W2 is detected via the 0x25FA2 table CRC and edits keep every block + table CRC valid", () => {
    const raw = buildGen5B2W2Save();
    const parsed = parseSaveBuffer(raw, "black2.sav");
    expect(parsed.gameHint).toBe("black-2");
    expect(parsed.badgeCount).toBe(1);

    const snap = inspectSaveBufferForEditor(raw, "black2.sav");
    expect(snap.trainer.money).toBe(1234);
    expect(snap.bag.supported).toBe(true);
    const gen5Items = getSlugToItemIdMap(5);
    const res = applySaveEdits(snap, {
      pokemonEdits: { "party:0": { nickname: "Dewott" } },
      bagEdits: [{ pocketId: "medicine", itemId: gen5Items["rare-candy"], count: 5 }],
      trainerEdit: { name: "Rosa", money: 5000, badges: [true, true, true, false, false, false, false, false] },
    });
    const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    for (const [off, len, idx] of [
      [0x18400, 0x09ec, 25], [0x18e00, 0x0534, 26], [0x19400, 0x00b0, 27], [0x21100, 0x00f0, 52], [0x21d00, 0x0b90, 58],
    ] as const) {
      const expected = crc16Ccitt(res.bytes, off, len);
      expect(view.getUint16(off + len + 2, true)).toBe(expected);
      expect(view.getUint16(0x25f00 + idx * 2, true)).toBe(expected);
    }
    expect(view.getUint16(0x25fa2, true)).toBe(crc16Ccitt(res.bytes, 0x25f00, 0x94));
    expect(res.bytes[0x21d04]).toBe(0xff);
    expect(view.getUint32(0x21100, true)).toBe(5000);
    expect(res.reparsed.gameHint).toBe("black-2");
    expect(res.reparsed.badgeCount).toBe(3);
    expect(res.reparsed.trainerName).toBe("Rosa");
    // Nothing outside the edited blocks, their CRCs, and the checksum table changed.
    const allowed: Array<[number, number]> = [
      [0x18400, 0x18400 + 0x9ec + 4], [0x18e00, 0x18e00 + 0x534 + 4], [0x19400, 0x19400 + 0xb0 + 4],
      [0x21100, 0x21100 + 0xf0 + 4], [0x25f00, 0x25fa4],
    ];
    const orig = new Uint8Array(raw);
    for (let i = 0; i < orig.length; i += 1) {
      if (orig[i] !== res.bytes[i]) expect(allowed.some(([a, b]) => i >= a && i < b)).toBe(true);
    }
  });

  it("rejects empty and absurdly large files before parsing", () => {
    expect(() => parseSaveBuffer(new ArrayBuffer(0), "empty.sav")).toThrow(/empty/);
    expect(() => parseSaveBuffer(new ArrayBuffer(MAX_SAVE_FILE_BYTES + 1), "huge.bin")).toThrow(/too large/);
  });
});

describe("bughunt regressions: save writers (Gen 2 backup, Gen 6 MyItem, alternate-form stats, Gen 3 ability bit)", () => {
  const sumRange = (bytes: Uint8Array, start: number, endExclusive: number): number => {
    let sum = 0;
    for (let i = start; i < endExclusive; i += 1) sum = (sum + bytes[i]) & 0xffff;
    return sum;
  };

  it("Gen 2 Crystal (INT): edits mirror 0x2009..0x2B82 into the 0x1209 backup so the 0x1F0D backup checksum matches its data", () => {
    const raw = new Uint8Array(buildGen2CrystalSaveWithEgg());
    const snap = inspectSaveBufferForEditor(raw.buffer.slice(0), "crystal.sav");
    const res = applySaveEdits(snap, { trainerEdit: { name: "LYRA", money: 4321 } });
    const out = res.bytes;
    const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
    // PKHeX SAV2.GetFinalData: Data.Slice(0x2009, 0xB7A).CopyTo(Data[0x1209..])
    expect(Array.from(out.subarray(0x1209, 0x1209 + 0xb7a))).toEqual(Array.from(out.subarray(0x2009, 0x2009 + 0xb7a)));
    const primarySum = sumRange(out, 0x2009, 0x2b83);
    expect(view.getUint16(0x2d0d, true)).toBe(primarySum);
    expect(view.getUint16(0x1f0d, true)).toBe(sumRange(out, 0x1209, 0x1209 + 0xb7a));
    expect(view.getUint16(0x1f0d, true)).toBe(primarySum);
    // Nothing outside the primary region, its backup copy and the two checksums changed.
    const allowed: Array<[number, number]> = [[0x2009, 0x2b83], [0x1209, 0x1209 + 0xb7a], [0x2d0d, 0x2d0f], [0x1f0d, 0x1f0f]];
    for (let i = 0; i < raw.length; i += 1) {
      if (raw[i] !== out[i]) expect(allowed.some(([a, b]) => i >= a && i < b)).toBe(true);
    }
    expect(parseSaveBuffer(toAb(out), "crystal.sav").trainerName).toBe("LYRA");
  });

  it("Gen 2 Gold/Silver (INT): edits mirror the primary region into the five split backup regions (PKHeX SAV2) with a matching 0x7E6D checksum", () => {
    const bytes = new Uint8Array(0x8000);
    const view = new DataView(bytes.buffer);
    view.setUint16(0x2009, 31337, false);
    bytes.set(encodeGen12String("GOLD", 11), 0x200b);
    for (let i = 0x2020; i < 0x2120; i += 1) bytes[i] = (i * 7) & 0xff; // non-blank trainer region
    bytes[0x23db] = 0x00; bytes[0x23dc] = 0x0b; bytes[0x23dd] = 0xb8; // ¥3000
    bytes[0x241f] = 0; bytes[0x2420] = 0xff; bytes[0x2464] = 0; bytes[0x2465] = 0xff;
    bytes[0x288a] = 0; bytes[0x288b] = 0xff; // empty party list
    // Distinct stale backup content, so a missing mirror is detectable.
    for (const [dest, len] of [[0x15c7, 0x226], [0x3d69, 0x1aa], [0x0c6b, 0x47d], [0x7e39, 0x34], [0x10e8, 0x4df]] as const) {
      bytes.fill(0xaa, dest, dest + len);
    }
    const sum = sumRange(bytes, 0x2009, 0x2d69);
    view.setUint16(0x2d69, sum, true);
    view.setUint16(0x7e6d, sum, true);
    expect(parseSaveBuffer(bytes.buffer.slice(0), "gold.sav").gameHint).toBe("gold");

    const snap = inspectSaveBufferForEditor(bytes.buffer.slice(0), "gold.sav");
    expect(snap.trainer.money).toBe(3000);
    const res = applySaveEdits(snap, { trainerEdit: { name: "ETHAN", money: 999999 } });
    expect([...res.bytes.slice(0x23db, 0x23de)]).toEqual([0x0f, 0x42, 0x3f]);
    const out = res.bytes;
    const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
    const copies: Array<[number, number, number]> = [
      [0x2009, 0x222f, 0x15c7], [0x222f, 0x23d9, 0x3d69], [0x23d9, 0x2856, 0x0c6b], [0x2856, 0x288a, 0x7e39], [0x288a, 0x2d69, 0x10e8],
    ];
    let backupSum = 0;
    for (const [start, end, dest] of copies) {
      expect(Array.from(out.subarray(dest, dest + (end - start)))).toEqual(Array.from(out.subarray(start, end)));
      backupSum = (backupSum + sumRange(out, dest, dest + (end - start))) & 0xffff;
    }
    const primarySum = sumRange(out, 0x2009, 0x2d69);
    expect(outView.getUint16(0x2d69, true)).toBe(primarySum);
    expect(outView.getUint16(0x7e6d, true)).toBe(backupSum);
    expect(backupSum).toBe(primarySum);
    expect(parseSaveBuffer(toAb(out), "gold.sav").trainerName).toBe("ETHAN");
  });

  function buildGen6Save(size: number, opts: {
    myItemLength: number;
    items: Array<[relOffset: number, itemId: number, count: number]>;
    partyMon?: Uint8Array;
    puff?: Array<[relOffset: number, value: number]>;
  }): Uint8Array {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    const bo = size - 0x200;
    const setCrc = (id: number, offset: number, length: number) => {
      view.setUint32(bo + 0x14 + id * 8, length, true);
      view.setUint16(bo + 0x14 + id * 8 + 4, id, true);
      view.setUint16(bo + 0x14 + id * 8 + 6, crc16Ccitt(bytes, offset, length), true);
    };
    for (const [rel, value] of opts.puff ?? []) view.setUint16(0x0000 + rel, value, true);
    for (const [rel, itemId, count] of opts.items) {
      view.setUint16(0x0400 + rel, itemId, true);
      view.setUint16(0x0400 + rel + 2, count, true);
    }
    view.setUint16(0x14000, 11111, true);
    view.setUint16(0x14002, 22222, true);
    bytes[0x14004] = size === GEN6_ORAS_SIZE ? 26 : 24;
    encodeGen67String(view, 0x14048, "Brendan", 12);
    view.setUint32(0x04208, 1000, true);
    bytes[0x14200 + 6 * 0x104] = opts.partyMon ? 1 : 0;
    if (opts.partyMon) bytes.set(opts.partyMon, 0x14200);
    setCrc(0, 0x0000, 0x2c8); // Puff
    setCrc(1, 0x0400, opts.myItemLength); // MyItem
    setCrc(11, 0x04200, size === GEN6_ORAS_SIZE ? 0x130 : 0x140);
    setCrc(17, 0x14000, 0x170);
    setCrc(18, 0x14200, 0x61c);
    return bytes;
  }

  it("Gen 6 ORAS: bag lives in MyItem block 1 @ 0x400 (len 0xB90), Medicine pouch @ +0x970; Puff block 0 and Key Items are never touched", () => {
    const bytes = buildGen6Save(GEN6_ORAS_SIZE, {
      myItemLength: 0xb90,
      items: [[0x000, 50, 3], [0x640, 445, 1], [0x970, 17, 7], [0xa70, 149, 12]], // Rare Candy, Key Item, Potion, Cheri Berry
      puff: [[0x00, 0x0032], [0x02, 0x0005]], // Puff data that looks like "item 50 x5" if misread as a bag
    });
    const snap = inspectSaveBufferForEditor(toAb(bytes), "main");
    expect(snap.bag.supported).toBe(true);
    const items = snap.bag.pockets[0].items;
    expect(items.map((i) => [i.itemId, i.count])).toEqual([[50, 3], [17, 7], [149, 12]]); // Key Item (max 1) not offered
    const res = applySaveEdits(snap, { bagEdits: [{ pocketId: "bag", itemId: 17, count: 42 }] });
    const outView = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    expect(outView.getUint16(0x400 + 0x970, true)).toBe(17);
    expect(outView.getUint16(0x400 + 0x970 + 2, true)).toBe(42);
    expect(outView.getUint16(0x400 + 0x640 + 2, true)).toBe(1);
    expect(Array.from(res.bytes.subarray(0, 0x400))).toEqual(Array.from(bytes.subarray(0, 0x400))); // Puff untouched
    const bo = GEN6_ORAS_SIZE - 0x200;
    expect(outView.getUint16(bo + 0x14 + 1 * 8 + 6, true)).toBe(crc16Ccitt(res.bytes, 0x400, 0xb90));
    expect(outView.getUint16(bo + 0x14 + 0 * 8 + 6, true)).toBe(crc16Ccitt(res.bytes, 0x0, 0x2c8));
    const after = inspectSaveBufferForEditor(res.bytes, "main");
    expect(after.bag.pockets[0].items.find((i) => i.itemId === 17)?.count).toBe(42);
  });

  it("Gen 6 XY: Medicine pouch is at MyItem +0x968 (not ORAS' +0x970) and a wrong MyItem descriptor length disables bag editing", () => {
    const xy = buildGen6Save(GEN6_XY_SIZE, { myItemLength: 0xb88, items: [[0x968, 17, 4]] });
    const snap = inspectSaveBufferForEditor(toAb(xy), "main");
    expect(snap.bag.pockets[0].items.map((i) => [i.itemId, i.count])).toEqual([[17, 4]]);
    const res = applySaveEdits(snap, { bagEdits: [{ pocketId: "bag", itemId: 17, count: 9 }] });
    expect(new DataView(res.bytes.buffer, res.bytes.byteOffset).getUint16(0x400 + 0x968 + 2, true)).toBe(9);

    const bad = buildGen6Save(GEN6_XY_SIZE, { myItemLength: 0xb90, items: [[0x968, 17, 4]] }); // ORAS length in an XY file
    const badSnap = inspectSaveBufferForEditor(toAb(bad), "main");
    expect(badSnap.bag.supported).toBe(false);
    expect(() => applySaveEdits(badSnap, { bagEdits: [{ pocketId: "bag", itemId: 17, count: 9 }] })).toThrow(SaveParseError);
  });

  function readGen4PartyStats(bytes: Uint8Array, offset: number, pid: number) {
    const mon = bytes.slice(offset, offset + 236);
    const view = new DataView(mon.buffer);
    cryptGen45Words(view, 0x88, 236 - 0x88, pid);
    return {
      level: view.getUint8(0x8c), maxHp: view.getUint16(0x90, true), attack: view.getUint16(0x92, true),
      defense: view.getUint16(0x94, true), speed: view.getUint16(0x96, true), spAtk: view.getUint16(0x98, true), spDef: view.getUint16(0x9a, true),
    };
  }

  function buildPlatinumWithPartyMon(mon: Uint8Array): ArrayBuffer {
    const bytes = new Uint8Array(buildGen4PlatinumDsv());
    const view = new DataView(bytes.buffer);
    bytes.set(mon, 0x00a0);
    view.setUint16(0xcf2c - 2, crc16Ccitt(bytes, 0, 0xcf2c - 20), true);
    return bytes.buffer;
  }

  const gen4Ivs = { hp: 15, attack: 20, defense: 15, speed: 22, sp_atk: 14, sp_def: 16 };
  const zeroEvs = { hp: 0, attack: 0, defense: 0, speed: 0, sp_atk: 0, sp_def: 0 };

  it("Gen 4: recalculated party stats for Rotom-Wash (form 2) use Rotom-Wash base stats, not default Rotom's", () => {
    const otid = ((11111 << 16) | 54321) >>> 0;
    const pid = 0x0000000d;
    const raw = buildPlatinumWithPartyMon(buildPk45Mon({
      gen: 4, isParty: true, pid, otid, species: 479, level: 20, exp: 8000, abilityId: 26,
      heldItemId: 0, moves: [84], nickname: "Washy", metLocationId: 16, formIndex: 2,
    }));
    const ctx = buildSaveWriteContext(platinumBundle);
    const snap = inspectSaveBufferForEditor(raw, "pt.dsv", ctx);
    expect(snap.pokemon[0].formIndex).toBe(2);
    const res = applySaveEdits(snap, { pokemonEdits: { "party:0": { level: 40 } } }, ctx);

    const wash = platinumBundle.pokemon["rotom-wash"].base_stats;
    const normal = platinumBundle.pokemon["rotom"].base_stats;
    expect(wash).not.toEqual(normal);
    const expected = computeGen3PlusPartyStats(wash, gen4Ivs, zeroEvs, 40, pid % 25, 479)!;
    const wrong = computeGen3PlusPartyStats(normal, gen4Ivs, zeroEvs, 40, pid % 25, 479)!;
    expect(expected.defense).not.toBe(wrong.defense);
    const stored = readGen4PartyStats(res.bytes, 0x00a0, pid);
    expect(stored).toEqual({ level: 40, ...expected });
  });

  it("Gen 4: an alternate form with unknown base stats keeps its stored party stats instead of writing default-form stats", () => {
    const otid = ((11111 << 16) | 54321) >>> 0;
    const pid = 0x0000000d;
    // Giratina has stat-different forms; form index 7 has no known mapping.
    const raw = buildPlatinumWithPartyMon(buildPk45Mon({
      gen: 4, isParty: true, pid, otid, species: 487, level: 47, exp: 120000, abilityId: 46,
      heldItemId: 0, moves: [467], nickname: "Tina", metLocationId: 16, formIndex: 7,
    }));
    const ctx = buildSaveWriteContext(platinumBundle);
    const before = readGen4PartyStats(new Uint8Array(raw), 0x00a0, pid);
    const snap = inspectSaveBufferForEditor(raw, "pt.dsv", ctx);
    const res = applySaveEdits(snap, { pokemonEdits: { "party:0": { nickname: "Origin" } } }, ctx);
    const after = readGen4PartyStats(res.bytes, 0x00a0, pid);
    expect(after).toEqual(before); // 40 HP / zero stats from the fixture, untouched
    expect(parseSaveBuffer(toAb(res.bytes), "pt.dsv").party[0].nickname).toBe("Origin");
  });

  it("Gen 6: recalculated party stats for Pumpkaboo Super Size (form 3) use that form's base stats", () => {
    const xBundle = loadTestBundle("x");
    const ec = 0x12345678;
    const pid = 0x87654321;
    const otid = ((22222 << 16) | 11111) >>> 0;
    const bytes = buildGen6Save(GEN6_XY_SIZE, {
      myItemLength: 0xb88, items: [],
      partyMon: buildPk67Mon({
        gen: 6, isParty: true, ec, pid, otid, species: 710, level: 20, exp: 8000, abilityId: 53,
        natureIndex: 3, heldItemId: 0, moves: [33], nickname: "Pumpkin", formIndex: 3,
      }),
    });
    const ctx = buildSaveWriteContext(xBundle);
    const snap = inspectSaveBufferForEditor(toAb(bytes), "main", ctx);
    const res = applySaveEdits(snap, { pokemonEdits: { "party:0": { level: 30 } } }, ctx);

    const superSize = xBundle.pokemon["pumpkaboo-super"].base_stats;
    expect(superSize).not.toEqual(xBundle.pokemon["pumpkaboo-average"].base_stats);
    const expected = computeGen3PlusPartyStats(
      superSize, { hp: 10, attack: 12, defense: 14, speed: 16, sp_atk: 18, sp_def: 20 }, zeroEvs, 30, 3, 710,
    )!;
    const mon = res.bytes.slice(0x14200, 0x14200 + 0x104);
    const mv = new DataView(mon.buffer);
    cryptGen45Words(mv, 0xe8, 0x104 - 0xe8, ec);
    expect(mv.getUint8(0xec)).toBe(30);
    expect({
      maxHp: mv.getUint16(0xf2, true), attack: mv.getUint16(0xf4, true), defense: mv.getUint16(0xf6, true),
      speed: mv.getUint16(0xf8, true), spAtk: mv.getUint16(0xfa, true), spDef: mv.getUint16(0xfc, true),
    }).toEqual(expected);
  });

  it("Gen 3: edits preserve the IV-word ability bit (bit 31) even when it differs from PID parity; only explicit ability edits change it", () => {
    // Fixture Treecko: PID 3 (odd) but IV-word ability bit 0.
    const raw = buildGen3EmeraldDualSlotSave();
    expect(parseSaveBuffer(raw.slice(0), "emerald.sav").party[0].abilitySlot).toBe(0);
    const snap = inspectSaveBufferForEditor(raw, "emerald.sav");
    expect(snap.pokemon[0].abilitySlot).toBe(0);

    const res = applySaveEdits(snap, { pokemonEdits: { "party:0": { nickname: "Leafy", natureIndex: 10, ivs: { hp: 31, attack: 0, defense: 31, speed: 31, sp_atk: 31, sp_def: 31 } } } });
    const reparsed = parseSaveBuffer(toAb(res.bytes), "emerald.sav").party[0];
    expect(reparsed.natureIndex).toBe(10);
    expect(reparsed.ivs.hp).toBe(31);
    expect(reparsed.abilitySlot).toBe(0);

    const snap2 = inspectSaveBufferForEditor(res.bytes, "emerald.sav");
    const res2 = applySaveEdits(snap2, { pokemonEdits: { "party:0": { abilitySlot: 1 } } });
    expect(parseSaveBuffer(toAb(res2.bytes), "emerald.sav").party[0].abilitySlot).toBe(1);
  });
  it("Gen 3: Deoxys party stats follow the cartridge's forme (Speed in Emerald), not the default forme", () => {
    const ctx = buildSaveWriteContext(loadTestBundle("emerald"));
    const snap = inspectSaveBufferForEditor(buildGen3EmeraldDualSlotSave(), "emerald.sav", ctx);
    const res = applySaveEdits(snap, { pokemonEdits: { "party:0": { speciesId: 386, level: 50 } } }, ctx);
    const mon = inspectSaveBufferForEditor(res.bytes, "emerald.sav", ctx).pokemon[0];
    expect(mon.speciesNationalId).toBe(386);
    const expected = computeGen3PlusPartyStats(
      { hp: 50, attack: 95, defense: 90, sp_atk: 95, sp_def: 90, speed: 180, bst: 600 },
      mon.ivs, mon.evs, 50, mon.natureIndex, 386,
    )!;
    // Party block of the active slot: section 1 + 0x238, stats at +0x58.
    const parsed = parseSaveBuffer(toAb(res.bytes), "emerald.sav").party[0];
    expect(parsed.level).toBe(50);
    const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    const partyOffsets: number[] = [];
    for (let off = 0; off + 0x1000 <= 0x1c000; off += 0x1000) {
      if (view.getUint16(off + 0xff4, true) === 1) partyOffsets.push(off + 0x238);
    }
    const stats = partyOffsets.map((o) => ({
      maxHp: view.getUint16(o + 0x58, true), attack: view.getUint16(o + 0x5a, true), defense: view.getUint16(o + 0x5c, true),
      speed: view.getUint16(o + 0x5e, true), spAtk: view.getUint16(o + 0x60, true), spDef: view.getUint16(o + 0x62, true),
    }));
    expect(stats).toContainEqual(expected);
    // Speed forme has far more Speed than Attack; the default (Normal) forme has them equal.
    expect(expected.speed).toBeGreaterThan(expected.attack);
  });
});

function toAb(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
