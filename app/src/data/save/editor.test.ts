import { describe, expect, it } from "vitest";
import { createNewRun } from "../../state/runStore";
import { STARTER_LOCATION_ID } from "../../types/run";
import { edgeExpForLevel, expForLevel, levelFromExp, savedPokemonLevel } from "./tables/text";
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
  canPocketFitBagDraft,
  clampEditableBagItemTotal,
  computeGen3PlusPartyStats,
  countBagItemSlots,
  countPocketSlotsUsed,
  encodeGen12String,
  encodeGen3String,
  encodeGen4String,
  encodeGen5String,
  encodeGen67String,
  getMaxEditableBagItemTotal,
  getSlugToItemIdMap,
  packIvWord,
  rebuildPocketSlots,
  SLUG_TO_MOVE_ID,
  splitBagItemQuantity,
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

  const genFooter = 0xcf2c - 20;
  view.setUint32(genFooter + 0x08, 0xcf2c, true);
  view.setUint32(genFooter + 0x0c, 0x20060623, true);
  view.setUint8(genFooter + 0x10, 0);
  view.setUint16(genFooter + 0x12, crc16Ccitt(bytes, 0, genFooter), true);
  const storFooter = storageOff + 0x121e4 - 20;
  view.setUint32(storFooter + 0x08, 0x121e4, true);
  view.setUint32(storFooter + 0x0c, 0x20060623, true);
  view.setUint8(storFooter + 0x10, 1);
  view.setUint16(storFooter + 0x12, crc16Ccitt(bytes, storageOff, 0x121e4 - 20), true);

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
  view.setUint32(0x23f8c + 0x00, 1, true); // save_count
  view.setUint32(0x23f8c + 0x04, 0x23f9c, true); // BW data_size
  view.setUint32(0x23f8c + 0x08, 0x31053527, true); // SAVE_MAGIC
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
    // Rare Candy (ID 50) x 3 in the first Medicine slot (PlayerBag6XY)
    view.setUint16(0x0400 + 0x968, 50, true);
    view.setUint16(0x0402 + 0x968, 3, true);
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
    expect(snap.bag.pockets.find((p) => p.id === "medicine")?.items[0]).toMatchObject({ itemId: 50, slug: "rare-candy", count: 3 });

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
      bagEdits: [{ pocketId: "medicine", itemId: 50, count: 999 }],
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
    expect(after.bag.pockets.find((p) => p.id === "medicine")?.items[0].count).toBe(999);
  });

  it("edits Gen 7 Ultra Sun decrypted 3DS main save (32-bit bitpacked Bag preserving upper flags, Hyper Train clear, Grand Trials, BEEF crc16Invert)", () => {
    const bytes = new Uint8Array(GEN7_USUM_SIZE);
    const view = new DataView(bytes.buffer);
    const bo = GEN7_USUM_SIZE - 0x200;

    // Block 0 (Medicine @ +0xB74 per PlayerBag7USUM, len 0xE28): Rare Candy (ID 50), count 4, upper 12 flag bits = 0xABC
    const upperFlags = 0xabc00000 >>> 0;
    view.setUint32(0xb74, (upperFlags | (4 << 10) | 50) >>> 0, true);
    view.setUint32(bo + 0x14 + 0 * 8 + 0, 0xe28, true);
    view.setUint16(bo + 0x14 + 0 * 8 + 4, 0, true);
    view.setUint16(bo + 0x14 + 0 * 8 + 6, crc16Invert(bytes, 0x00000, 0xe28), true);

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
      bagEdits: [{ pocketId: "medicine", itemId: 50, count: 555 }],
      trainerEdit: {
        money: 1234567,
        badges: [true, true, true, false],
      },
    }, { allowUnsignedGen7Copy: true });

    const outView = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    // Upper 12 metadata bits in Gen 7 Bag word MUST be preserved!
    expect((outView.getUint32(0xb74, true) & 0xfff00000) >>> 0).toBe(upperFlags);
    // Unrelated low stamp bits at 0x04408 MUST be preserved!
    expect(outView.getUint32(0x04408, true) & 0x0f).toBe(0x05);

    const after = inspectSaveBufferForEditor(res.bytes, "main");
    expect(after.pokemon[0].ivs.speed).toBe(0); // Hyper Train cleared so 0 Spe IV works!
    expect(after.bag.pockets.find((p) => p.id === "medicine")?.items[0].count).toBe(555);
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
    const genFooter = genLen - 16;
    view.setUint32(genFooter + 0x04, genLen, true);
    view.setUint32(genFooter + 0x08, 0x20060623, true);
    view.setUint16(genFooter + 0x0c, 0, true);
    view.setUint16(genFooter + 0x0e, crc16Ccitt(bytes, 0, genFooter), true);
    const storFooter = storOff + storLen - 16;
    view.setUint32(storFooter + 0x04, storLen, true);
    view.setUint32(storFooter + 0x08, 0x20060623, true);
    view.setUint16(storFooter + 0x0c, 1, true);
    view.setUint16(storFooter + 0x0e, crc16Ccitt(bytes, storOff, storLen - 16), true);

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
    view.setUint32(0x25f94 + 0x00, 1, true); // save_count
    view.setUint32(0x25f94 + 0x04, 0x25fa4, true); // B2W2 data_size
    view.setUint32(0x25f94 + 0x08, 0x31053527, true); // SAVE_MAGIC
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

  it("Gen 2 Gold/Silver (INT): edits mirror the primary region into the five pokegold backup segments without touching Hall of Fame team 30", () => {
    const sramToFile = (bank: number, addr: number) => bank * 0x2000 + (addr - 0xa000);
    // Backup segments from pokegold.sym (sBackup* addresses and w*End - w* lengths),
    // ordered as in pokegold's VerifyBackupChecksum.
    const backupSegments = [
      { primary: 0x288a, dest: sramToFile(0, 0xb0e8), len: 0x4df }, // sBackupPokemonData (0x10E8)
      { primary: 0x23d9, dest: sramToFile(0, 0xac6b), len: 0x47d }, // sBackupPlayerData3 (0x0C6B)
      { primary: 0x2009, dest: sramToFile(0, 0xb5c7), len: 0x226 }, // sBackupPlayerData1 (0x15C7)
      { primary: 0x222f, dest: sramToFile(1, 0xbd96), len: 0x1aa }, // sBackupPlayerData2 (0x3D96)
      { primary: 0x2856, dest: sramToFile(3, 0xbe39), len: 0x34 },  // sBackupCurMapData  (0x7E39)
    ] as const;
    const calcGameBackupChecksum = (buf: Uint8Array): number =>
      backupSegments.reduce((acc, seg) => (acc + sumRange(buf, seg.dest, seg.dest + seg.len)) & 0xffff, 0);

    const bytes = new Uint8Array(0x8000);
    const view = new DataView(bytes.buffer);
    view.setUint16(0x2009, 31337, false);
    bytes.set(encodeGen12String("GOLD", 11), 0x200b);
    for (let i = 0x2020; i < 0x2120; i += 1) bytes[i] = (i * 7) & 0xff; // non-blank sPlayerData1
    for (let i = 0x222f; i < 0x23d9; i += 1) bytes[i] = (i * 13 + 7) & 0xff; // non-trivial sPlayerData2
    bytes[0x23db] = 0x00; bytes[0x23dc] = 0x0b; bytes[0x23dd] = 0xb8; // ¥3000
    bytes[0x241f] = 0; bytes[0x2420] = 0xff; bytes[0x2464] = 0; bytes[0x2465] = 0xff;
    for (let i = 0x2856; i < 0x288a; i += 1) bytes[i] = (i * 5 + 3) & 0xff; // non-trivial sCurMapData
    bytes[0x288a] = 0; bytes[0x288b] = 0xff; // empty party list
    for (let i = 0x2a4c; i < 0x2a6c; i += 1) bytes[i] = (i * 11 + 1) & 0xff; // non-trivial sPokemonData
    // Fill Hall of Fame team 30 (sHallOfFame30 = 01:BD34 = 0x3D34 through 0x3D95, right before sBackupPlayerData2).
    for (let i = 0x3d34; i < 0x3d96; i += 1) bytes[i] = 0x10 + ((i - 0x3d34) % 0x60);
    const hofBefore = bytes.slice(0x3d34, 0x3d96);
    // Distinct stale backup content at the real backup addresses so every segment must be mirrored.
    for (const seg of backupSegments) {
      bytes.fill(0xaa, seg.dest, seg.dest + seg.len);
    }
    const initialPrimarySum = sumRange(bytes, 0x2009, 0x2d69);
    view.setUint16(0x2d69, initialPrimarySum, true);
    view.setUint16(0x7e6d, calcGameBackupChecksum(bytes), true);
    expect(parseSaveBuffer(bytes.buffer.slice(0), "gold.sav").gameHint).toBe("gold");

    const snap = inspectSaveBufferForEditor(bytes.buffer.slice(0), "gold.sav");
    expect(snap.trainer.money).toBe(3000);
    const res = applySaveEdits(snap, { trainerEdit: { name: "ETHAN", money: 999999 } });
    expect([...res.bytes.slice(0x23db, 0x23de)]).toEqual([0x0f, 0x42, 0x3f]);
    const out = res.bytes;
    const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);

    for (const seg of backupSegments) {
      expect(Array.from(out.subarray(seg.dest, seg.dest + seg.len))).toEqual(
        Array.from(out.subarray(seg.primary, seg.primary + seg.len)),
      );
    }
    const primarySum = sumRange(out, 0x2009, 0x2d69);
    const backupSum = calcGameBackupChecksum(out);
    expect(outView.getUint16(0x2d69, true)).toBe(primarySum);
    expect(outView.getUint16(0x7e6d, true)).toBe(backupSum);
    expect(backupSum).toBe(primarySum);
    // Hall of Fame team 30 (0x3D34..0x3D95) must be byte-identical before and after the edit.
    expect(Array.from(out.subarray(0x3d34, 0x3d96))).toEqual(Array.from(hofBefore));
    // Nothing outside the primary region, the five real backup regions, and the two checksums changed.
    const allowed: Array<[number, number]> = [
      [0x2009, 0x2d69],
      ...backupSegments.map((seg): [number, number] => [seg.dest, seg.dest + seg.len]),
      [0x2d69, 0x2d6b],
      [0x7e6d, 0x7e6f],
    ];
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] !== out[i]) expect(allowed.some(([a, b]) => i >= a && i < b)).toBe(true);
    }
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
    expect(snap.bag.pockets.map((p) => p.id)).toEqual(["items", "medicine", "berries"]);
    expect(snap.bag.pockets.flatMap((p) => p.items.map((i) => [p.id, i.itemId, i.count]))).toEqual([
      ["items", 50, 3],
      ["medicine", 17, 7],
      ["berries", 149, 12],
    ]); // Key Item (0x640) not offered
    const res = applySaveEdits(snap, { bagEdits: [{ pocketId: "medicine", itemId: 17, count: 42 }] });
    const outView = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
    expect(outView.getUint16(0x400 + 0x970, true)).toBe(17);
    expect(outView.getUint16(0x400 + 0x970 + 2, true)).toBe(42);
    expect(outView.getUint16(0x400 + 0x640 + 2, true)).toBe(1);
    expect(Array.from(res.bytes.subarray(0, 0x400))).toEqual(Array.from(bytes.subarray(0, 0x400))); // Puff untouched
    const bo = GEN6_ORAS_SIZE - 0x200;
    expect(outView.getUint16(bo + 0x14 + 1 * 8 + 6, true)).toBe(crc16Ccitt(res.bytes, 0x400, 0xb90));
    expect(outView.getUint16(bo + 0x14 + 0 * 8 + 6, true)).toBe(crc16Ccitt(res.bytes, 0x0, 0x2c8));
    const after = inspectSaveBufferForEditor(res.bytes, "main");
    expect(after.bag.pockets.find((p) => p.id === "medicine")?.items.find((i) => i.itemId === 17)?.count).toBe(42);
  });

  it("Gen 6 XY: Medicine pouch is at MyItem +0x968 (not ORAS' +0x970) and a wrong MyItem descriptor length disables bag editing", () => {
    const xy = buildGen6Save(GEN6_XY_SIZE, { myItemLength: 0xb88, items: [[0x968, 17, 4]] });
    const snap = inspectSaveBufferForEditor(toAb(xy), "main");
    expect(snap.bag.pockets.find((p) => p.id === "medicine")?.items.map((i) => [i.itemId, i.count])).toEqual([[17, 4]]);
    const res = applySaveEdits(snap, { bagEdits: [{ pocketId: "medicine", itemId: 17, count: 9 }] });
    expect(new DataView(res.bytes.buffer, res.bytes.byteOffset).getUint16(0x400 + 0x968 + 2, true)).toBe(9);

    const bad = buildGen6Save(GEN6_XY_SIZE, { myItemLength: 0xb90, items: [[0x968, 17, 4]] }); // ORAS length in an XY file
    const badSnap = inspectSaveBufferForEditor(toAb(bad), "main");
    expect(badSnap.bag.supported).toBe(false);
    expect(() => applySaveEdits(badSnap, { bagEdits: [{ pocketId: "medicine", itemId: 17, count: 9 }] })).toThrow(SaveParseError);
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

  describe("Gen 4 character encoding (exact 16-bit PKHeX TableINT codes)", () => {
    const encodeWords = (str: string, maxChars = 11): number[] => {
      const buf = new Uint8Array(maxChars * 2);
      const view = new DataView(buf.buffer);
      encodeGen4String(view, 0, str, maxChars);
      return Array.from({ length: maxChars }, (_, i) => view.getUint16(i * 2, true));
    };

    const padTerminators = (codes: readonly number[], maxChars = 11): number[] => [
      ...codes,
      ...Array.from({ length: maxChars - codes.length }, () => 0xffff),
    ];

    it("encodes names with punctuation, gender symbols, and accented letters to exact in-game codes", () => {
      expect(encodeWords("Ho-Oh")).toEqual(
        padTerminators([0x0132, 0x0153, 0x01be, 0x0139, 0x014c]),
      );
      expect(encodeWords("Nidoran♂")).toEqual(
        padTerminators([0x0138, 0x014d, 0x0148, 0x0153, 0x0156, 0x0145, 0x0152, 0x01bb]),
      );
      expect(encodeWords("Nidoran♀")).toEqual(
        padTerminators([0x0138, 0x014d, 0x0148, 0x0153, 0x0156, 0x0145, 0x0152, 0x01bc]),
      );
      expect(encodeWords("Mr. Mime")).toEqual(
        padTerminators([0x0137, 0x0156, 0x01ae, 0x01de, 0x0137, 0x014d, 0x0151, 0x0149]),
      );
      expect(encodeWords("Porygon-Z")).toEqual(
        padTerminators([0x013a, 0x0153, 0x0156, 0x015d, 0x014b, 0x0153, 0x0152, 0x01be, 0x0144]),
      );
      expect(encodeWords("Flabébé")).toEqual(
        padTerminators([0x0130, 0x0150, 0x0145, 0x0146, 0x0188, 0x0146, 0x0188]),
      );
      // NFD decomposed input ("e" + U+0301) normalizes to NFC and writes real Gen 4 "é" (0x0188)
      expect(encodeWords("Flabe\u0301be\u0301")).toEqual(
        padTerminators([0x0130, 0x0150, 0x0145, 0x0146, 0x0188, 0x0146, 0x0188]),
      );
      expect(encodeWords("(Q&A)")).toEqual(
        padTerminators([0x01b9, 0x013b, 0x01c2, 0x012b, 0x01ba]),
      );
      // Curly apostrophe alias (used in bundle display names like "Farfetch’d") -> 0x01B3
      expect(encodeWords("Farfetch’d")).toEqual(
        padTerminators([0x0130, 0x0145, 0x0156, 0x014a, 0x0149, 0x0158, 0x0147, 0x014c, 0x01b3, 0x0148]),
      );
    });

    it("encodes guillemets, German low quote, colon, semicolon, suits, and European letters at exact codes", () => {
      expect(encodeWords("„«»():;", 8)).toEqual(
        padTerminators([0x01b6, 0x01b7, 0x01b8, 0x01b9, 0x01ba, 0x01c4, 0x01c5], 8),
      );
      expect(encodeWords("+-*#=&~", 8)).toEqual(
        padTerminators([0x01bd, 0x01be, 0x01bf, 0x01c0, 0x01c1, 0x01c2, 0x01c3], 8),
      );
      expect(encodeWords("ÉüñßŒ♠♪", 8)).toEqual(
        padTerminators([0x0168, 0x019b, 0x0190, 0x017e, 0x019f, 0x01c6, 0x01d1], 8),
      );
      expect(encodeWords("$¡¿…·@%°_", 10)).toEqual(
        padTerminators([0x01a8, 0x01a9, 0x01aa, 0x01af, 0x01b0, 0x01d0, 0x01d2, 0x01e8, 0x01e9], 10),
      );
    });

    it("writes exact Gen 4 16-bit codes into decrypted PK4 nickname and Trainer1 bytes via applySaveEdits", () => {
      const ctx = buildSaveWriteContext(platinumBundle);
      const snap = inspectSaveBufferForEditor(buildGen4PlatinumDsv(), "platinum.dsv", ctx);
      const res = applySaveEdits(
        snap,
        {
          pokemonEdits: {
            "party:0": { nickname: "Porygon-Z" },
            "party:1": { nickname: "Flabébé" },
          },
          trainerEdit: { name: "Éléa:)" },
        },
        ctx,
      );

      // Inspect raw decrypted PK4 Block C bytes independently of decodeGen4String
      const readRawNickWords = (partyOffset: number): number[] => {
        const mon = res.bytes.slice(partyOffset, partyOffset + 236);
        const mv = new DataView(mon.buffer);
        const pid = mv.getUint32(0x00, true);
        const csum = mv.getUint16(0x06, true);
        cryptGen45Words(mv, 0x08, 0x80, csum);
        const order = BLOCK_SHUFFLE_ORDERS[((pid >>> 13) & 0x1f) % 24];
        const cOff = 0x08 + order.indexOf(2) * 32;
        return Array.from({ length: 11 }, (_, i) => mv.getUint16(cOff + i * 2, true));
      };

      expect(readRawNickWords(0x00a0)).toEqual(
        padTerminators([0x013a, 0x0153, 0x0156, 0x015d, 0x014b, 0x0153, 0x0152, 0x01be, 0x0144]),
      );
      expect(readRawNickWords(0x00a0 + 236)).toEqual(
        padTerminators([0x0130, 0x0150, 0x0145, 0x0146, 0x0188, 0x0146, 0x0188]),
      );

      // Inspect raw Trainer1 name bytes at Platinum general + 0x0068
      const sv = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
      const trainerWords = Array.from({ length: 8 }, (_, i) => sv.getUint16(0x0068 + i * 2, true));
      expect(trainerWords).toEqual(
        padTerminators([0x0168, 0x0150, 0x0188, 0x0145, 0x01c4, 0x01ba], 8),
      );

      // App re-parses the exact edited names back cleanly
      expect(res.reparsed.party[0].nickname).toBe("Porygon-Z");
      expect(res.reparsed.party[1].nickname).toBe("Flabébé");
      expect(res.reparsed.trainerName).toBe("Éléa:)");
    });

    it("rejects unrepresentable characters with SaveParseError instead of silently writing spaces", () => {
      const sentinel = new Uint8Array(22).fill(0xaa);
      const view = new DataView(sentinel.buffer);
      expect(() => encodeGen4String(view, 0, "[Star]", 11)).toThrow(SaveParseError);
      expect(() => encodeGen4String(view, 0, "Pika🔥", 11)).toThrow(/unsupported character "🔥"/);
      // Buffer must remain completely untouched when validation fails
      expect(Array.from(sentinel)).toEqual(Array(22).fill(0xaa));

      const ctx = buildSaveWriteContext(platinumBundle);
      const snap = inspectSaveBufferForEditor(buildGen4PlatinumDsv(), "platinum.dsv", ctx);
      expect(() =>
        applySaveEdits(snap, { pokemonEdits: { "party:0": { nickname: "Ho[Oh]" } } }, ctx),
      ).toThrow(SaveParseError);
      expect(() =>
        applySaveEdits(snap, { trainerEdit: { name: "Dawn🔥" } }, ctx),
      ).toThrow(SaveParseError);
    });
  });
});

describe("Multi-stack bag aggregation and stack rebuilding across Gen 1–7", () => {
  const GEN3_SECTION_LENGTHS = [
    3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000,
  ] as const;

  function gen3SectionChecksum(view: DataView, secOff: number, sectionId: number): number {
    let sum = 0;
    for (let i = 0; i < GEN3_SECTION_LENGTHS[sectionId]; i += 4) {
      sum = (sum + view.getUint32(secOff + i, true)) >>> 0;
    }
    return ((sum & 0xffff) + (sum >>> 16)) & 0xffff;
  }

  function gen1MainChecksum(bytes: Uint8Array): number {
    let sum = 0;
    for (let i = 0x2598; i < 0x3523; i += 1) sum = (sum + bytes[i]) & 0xff;
    return (~sum) & 0xff;
  }

  function gen2CrystalChecksum(bytes: Uint8Array): number {
    let sum = 0;
    for (let i = 0x2009; i <= 0x2b82; i += 1) sum = (sum + bytes[i]) & 0xffff;
    return sum;
  }

  function writeGen1BagDirectly(
    baseBuf: ArrayBuffer,
    slots: ReadonlyArray<readonly [number, number]>,
  ): Uint8Array {
    const bytes = new Uint8Array(baseBuf.slice(0));
    const off = 0x25c9;
    const cap = 20;
    bytes[off] = slots.length;
    for (let i = 0; i < cap; i += 1) {
      const slotOff = off + 1 + i * 2;
      if (i < slots.length) {
        bytes[slotOff] = slots[i][0];
        bytes[slotOff + 1] = slots[i][1];
      } else if (i === slots.length) {
        bytes[slotOff] = 0xff;
        bytes[slotOff + 1] = 0x00;
      } else {
        bytes[slotOff] = 0x00;
        bytes[slotOff + 1] = 0x00;
      }
    }
    bytes[off + 1 + cap * 2] = slots.length === cap ? 0xff : 0x00;
    bytes[0x3523] = gen1MainChecksum(bytes);
    return bytes;
  }

  function readGen12RawPocket(bytes: Uint8Array, off: number, cap: number): {
    count: number;
    slots: Array<[number, number]>;
    terminator: number;
    trailingBytes: number[];
  } {
    const count = bytes[off];
    const slots: Array<[number, number]> = [];
    for (let i = 0; i < count; i += 1) {
      slots.push([bytes[off + 1 + i * 2], bytes[off + 1 + i * 2 + 1]]);
    }
    const termOff = off + 1 + count * 2;
    const terminator = bytes[termOff];
    const endOff = off + 2 + cap * 2;
    const trailingBytes = Array.from(bytes.subarray(termOff + 1, endOff));
    return { count, slots, terminator, trailingBytes };
  }

  function expectOnlyRangesChanged(
    before: Uint8Array,
    after: Uint8Array,
    allowed: ReadonlyArray<readonly [number, number]>,
  ): void {
    expect(after.length).toBe(before.length);
    for (let i = 0; i < before.length; i += 1) {
      if (before[i] !== after[i]) {
        const inside = allowed.some(([start, end]) => i >= start && i < end);
        expect(inside, `Unexpected byte change at 0x${i.toString(16)}: ${before[i]} -> ${after[i]}`).toBe(true);
      }
    }
  }

  function buildGen3VariantWithBag(opts: {
    variant: "rs" | "emerald" | "frlg";
    secKey?: number;
    items: ReadonlyArray<readonly [number, number]>;
    balls?: ReadonlyArray<readonly [number, number]>;
    tms?: ReadonlyArray<readonly [number, number]>;
    berries?: ReadonlyArray<readonly [number, number]>;
  }): {
    bytes: Uint8Array;
    secKey16: number;
    itemsOffset: number;
    capacity: number;
    pockets: Record<"items" | "balls" | "tms" | "berries", { offset: number; capacity: number }>;
  } {
    const isFrlg = opts.variant === "frlg";
    const isRs = opts.variant === "rs";
    const secKey = isRs ? 0 : (opts.secKey ?? 0x13579bdf);
    const secKey16 = secKey & 0xffff;
    const pockets: Record<"items" | "balls" | "tms" | "berries", { offset: number; capacity: number }> = isFrlg
      ? {
          items: { offset: 0x0310, capacity: 42 },
          balls: { offset: 0x0430, capacity: 13 },
          tms: { offset: 0x0464, capacity: 58 },
          berries: { offset: 0x054c, capacity: 43 },
        }
      : isRs
        ? {
            items: { offset: 0x0560, capacity: 20 },
            balls: { offset: 0x0600, capacity: 16 },
            tms: { offset: 0x0640, capacity: 64 },
            berries: { offset: 0x0740, capacity: 46 },
          }
        : {
            items: { offset: 0x0560, capacity: 30 },
            balls: { offset: 0x0650, capacity: 16 },
            tms: { offset: 0x0690, capacity: 64 },
            berries: { offset: 0x0790, capacity: 46 },
          };
    const itemsOffset = pockets.items.offset;
    const capacity = pockets.items.capacity;
    const partyCountOff = isFrlg ? 0x0034 : 0x0234;
    const partyDataOff = isFrlg ? 0x0038 : 0x0238;
    const moneyOff = isFrlg ? 0x0290 : 0x0490;
    const coinsOff = isFrlg ? 0x0294 : 0x0494;

    const bytes = new Uint8Array(0x20010);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < 16; i += 1) bytes[0x20000 + i] = (0xb0 + i) & 0xff;

    const populateSlot = (slotOff: number, saveIdx: number, trainerName: string, writeItems: boolean) => {
      bytes.set(encodeGen3String(trainerName, 8), slotOff + 0x0000);
      view.setUint16(slotOff + 0x000a, 12345, true);
      view.setUint16(slotOff + 0x000c, 54321, true);
      if (isFrlg) {
        view.setUint32(slotOff + 0x00ac, 1, true);
        view.setUint32(slotOff + 0x0f20, secKey >>> 0, true);
      } else if (!isRs) {
        view.setUint32(slotOff + 0x00ac, secKey >>> 0, true);
        view.setUint8(slotOff + 0x0891, 0xff);
      }

      const sec1 = slotOff + 0x1000;
      view.setUint32(sec1 + partyCountOff, 1, true);
      view.setUint32(sec1 + moneyOff, (15000 ^ secKey) >>> 0, true);
      view.setUint16(sec1 + coinsOff, (250 ^ secKey16) & 0xffff, true);

      // Write all bag pockets' empty slots XOR-encrypted with secKey16, matching pokeemerald/pokefirered.
      for (const { offset: pOff, capacity: pCap } of Object.values(pockets)) {
        for (let i = 0; i < pCap; i += 1) {
          view.setUint16(sec1 + pOff + i * 4, 0, true);
          view.setUint16(sec1 + pOff + i * 4 + 2, secKey16, true);
        }
      }
      if (writeItems) {
        const pocketSeeds: Array<[keyof typeof pockets, ReadonlyArray<readonly [number, number]> | undefined]> = [
          ["items", opts.items],
          ["balls", opts.balls],
          ["tms", opts.tms],
          ["berries", opts.berries],
        ];
        for (const [key, entries] of pocketSeeds) {
          if (!entries) continue;
          const pOff = pockets[key].offset;
          for (let i = 0; i < entries.length; i += 1) {
            const [itemId, qty] = entries[i];
            view.setUint16(sec1 + pOff + i * 4, itemId, true);
            view.setUint16(sec1 + pOff + i * 4 + 2, (qty ^ secKey16) & 0xffff, true);
          }
        }
      }

      // 1 valid party Pokémon (Treecko #252 -> internal 277)
      const monOff = sec1 + partyDataOff;
      const pid = 0x00000003;
      const otid = ((54321 << 16) | 12345) >>> 0;
      view.setUint32(monOff + 0x00, pid, true);
      view.setUint32(monOff + 0x04, otid, true);
      bytes.set(encodeGen3String("Gecko", 10), monOff + 0x08);
      view.setUint8(monOff + 0x54, 12);
      view.setUint16(monOff + 0x56, 34, true);
      view.setUint16(monOff + 0x58, 34, true);
      const plain = new Uint8Array(48);
      const pView = new DataView(plain.buffer);
      const order = BLOCK_SHUFFLE_ORDERS[pid % 24];
      const physFor = (logical: number) => order.indexOf(logical) * 12;
      pView.setUint16(physFor(0) + 0, 277, true);
      pView.setUint32(physFor(0) + 4, 1000, true);
      pView.setUint8(physFor(0) + 9, 70);
      pView.setUint16(physFor(1) + 0, 1, true);
      pView.setUint32(
        physFor(3) + 4,
        packIvWord({ hp: 10, attack: 12, defense: 14, speed: 16, sp_atk: 18, sp_def: 20 }, false, 0),
        true,
      );
      view.setUint16(monOff + 0x1c, sumUint16Words(pView, 0, 48), true);
      const key = (pid ^ otid) >>> 0;
      for (let i = 0; i < 48; i += 4) {
        view.setUint32(monOff + 0x20 + i, (pView.getUint32(i, true) ^ key) >>> 0, true);
      }

      for (let s = 0; s < 14; s += 1) {
        const off = slotOff + s * 0x1000;
        view.setUint16(off + 0xff4, s, true);
        view.setUint16(off + 0xff6, gen3SectionChecksum(view, off, s), true);
        view.setUint32(off + 0xff8, 0x08012025, true);
        view.setUint32(off + 0xffc, saveIdx, true);
      }
    };

    populateSlot(0x00000, 5, "May", true);
    populateSlot(0x0e000, 4, "OldMay", false);
    return { bytes, secKey16, itemsOffset, capacity, pockets };
  }

  function readGen3RawPocket(
    bytes: Uint8Array,
    itemsOffset: number,
    capacity: number,
    secKey16: number,
  ): {
    occupied: Array<[number, number]>;
    emptyRawQtys: number[];
    section1ChecksumValid: boolean;
  } {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sec1 = 0x1000;
    const occupied: Array<[number, number]> = [];
    const emptyRawQtys: number[] = [];
    for (let i = 0; i < capacity; i += 1) {
      const slotOff = sec1 + itemsOffset + i * 4;
      const itemId = view.getUint16(slotOff, true);
      const rawQty = view.getUint16(slotOff + 2, true);
      if (itemId !== 0) {
        occupied.push([itemId, (rawQty ^ secKey16) & 0xffff]);
      } else {
        emptyRawQtys.push(rawQty);
      }
    }
    const section1ChecksumValid =
      view.getUint16(sec1 + 0xff6, true) === gen3SectionChecksum(view, sec1, 1);
    return { occupied, emptyRawQtys, section1ChecksumValid };
  }

  it("Gen 1: aggregates split stacks, rebuilds on raise/lower/zero, preserves neighbours and 0xFF/zero remainder, and enforces capacity", () => {
    const POTION = 0x14;
    const ANTIDOTE = 0x0b;
    const SUPER_POTION = 0x13;
    const raw = writeGen1BagDirectly(buildGen1YellowSaveWithFooter(), [
      [POTION, 99],
      [ANTIDOTE, 5],
      [POTION, 51],
    ]);
    const snap = inspectSaveBufferForEditor(raw, "yellow.sav");
    const pocket = snap.bag.pockets[0];
    expect(pocket.allowMultiStack).toBe(true);
    expect(pocket.items.map((i) => [i.itemId, i.count, i.stackCount])).toEqual([
      [POTION, 150, 2],
      [ANTIDOTE, 5, 1],
    ]);

    // Lower 150 -> 60: single stack at first position, Antidote untouched at slot 1, remainder zeroed
    const lowered = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 60 }],
    });
    const lowPocket = readGen12RawPocket(lowered.bytes, 0x25c9, 20);
    expect(lowPocket.count).toBe(2);
    expect(lowPocket.slots).toEqual([[POTION, 60], [ANTIDOTE, 5]]);
    expect(lowPocket.terminator).toBe(0xff);
    expect(lowPocket.trailingBytes.every((b) => b === 0)).toBe(true);
    expect(Array.from(lowered.bytes.subarray(0x25f3, 0x25f6))).toEqual([0x00, 0x30, 0x00]); // money intact
    expect(lowered.bytes[0x3523]).toBe(gen1MainChecksum(lowered.bytes));
    expect(Array.from(lowered.bytes.subarray(0x8000))).toEqual(Array.from(raw.subarray(0x8000)));
    expect(inspectSaveBufferForEditor(lowered.bytes, "yellow.sav").bag.pockets[0].items.map((i) => [i.itemId, i.count])).toEqual([
      [POTION, 60],
      [ANTIDOTE, 5],
    ]);

    // Raise 150 -> 250: 3 stacks [99, 99, 52], Antidote stays at slot 1
    const raised = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 250 }],
    });
    const raisePocket = readGen12RawPocket(raised.bytes, 0x25c9, 20);
    expect(raisePocket.count).toBe(4);
    expect(raisePocket.slots).toEqual([[POTION, 99], [ANTIDOTE, 5], [POTION, 99], [POTION, 52]]);
    expect(raisePocket.terminator).toBe(0xff);
    expect(raisePocket.trailingBytes.every((b) => b === 0)).toBe(true);
    expect(raised.bytes[0x3523]).toBe(gen1MainChecksum(raised.bytes));
    expect(inspectSaveBufferForEditor(raised.bytes, "yellow.sav").bag.pockets[0].items.map((i) => [i.itemId, i.count, i.stackCount])).toEqual([
      [POTION, 250, 3],
      [ANTIDOTE, 5, 1],
    ]);

    // Zero 150 -> 0: drops both Potion stacks, leaves Antidote cleanly compacted
    const zeroed = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 0 }],
    });
    const zeroPocket = readGen12RawPocket(zeroed.bytes, 0x25c9, 20);
    expect(zeroPocket.count).toBe(1);
    expect(zeroPocket.slots).toEqual([[ANTIDOTE, 5]]);
    expect(zeroPocket.terminator).toBe(0xff);
    expect(zeroPocket.trailingBytes.every((b) => b === 0)).toBe(true);
    expect(zeroed.bytes[0x3523]).toBe(gen1MainChecksum(zeroed.bytes));

    // Unedited multi-stack item keeps exact slots/bytes when a neighbour is edited
    const neighbourEdit = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: ANTIDOTE, count: 12 }],
    });
    expect(readGen12RawPocket(neighbourEdit.bytes, 0x25c9, 20).slots).toEqual([
      [POTION, 99],
      [ANTIDOTE, 12],
      [POTION, 51],
    ]);

    // Exact capacity (19 stacks of 99 + 1 Antidote = 20/20) sets terminator at 0x25F2 without touching money,
    // and lowering from full clears 0x25F2 back to 0x00.
    const full = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 19 * 99 }],
    });
    expect(full.bytes[0x25c9]).toBe(20);
    expect(full.bytes[0x25f2]).toBe(0xff);
    expect(Array.from(full.bytes.subarray(0x25f3, 0x25f6))).toEqual([0x00, 0x30, 0x00]);
    const fullSnap = inspectSaveBufferForEditor(full.bytes, "yellow.sav");
    const unfull = applySaveEdits(fullSnap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 10 }],
    });
    expect(unfull.bytes[0x25f2]).toBe(0x00);

    // Overflowing pocket throws SaveParseError and leaves snapshot bytes untouched
    const snapCopyBefore = snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(snap, {
        bagEdits: [{ pocketId: "items", itemId: POTION, count: 19 * 99 + 1 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(snap.rawBytes)).toEqual(Array.from(snapCopyBefore));

    // Single-stack item behaves as before
    const singleRaw = writeGen1BagDirectly(buildGen1YellowSaveWithFooter(), [[POTION, 5]]);
    const singleSnap = inspectSaveBufferForEditor(singleRaw, "yellow.sav");
    const singleRes = applySaveEdits(singleSnap, {
      bagEdits: [
        { pocketId: "items", itemId: POTION, count: 12 },
        { pocketId: "items", itemId: SUPER_POTION, count: 3 },
      ],
    });
    expect(readGen12RawPocket(singleRes.bytes, 0x25c9, 20).slots).toEqual([
      [POTION, 12],
      [SUPER_POTION, 3],
    ]);
  });

  it("Gen 2 Crystal: aggregates and rebuilds split stacks in Items and Balls pockets with valid mirrored checksums", () => {
    const gen2Items = getSlugToItemIdMap(2);
    const POTION = gen2Items["potion"];
    const ANTIDOTE = gen2Items["antidote"];
    const POKE_BALL = gen2Items["poke-ball"];
    const GREAT_BALL = gen2Items["great-ball"];

    const bytes = new Uint8Array(buildGen2CrystalSaveWithEgg());
    const view = new DataView(bytes.buffer);
    // Items pocket @ 0x2420 (cap 20): Potion 99, Antidote 5, Potion 51
    bytes.set([3, POTION, 99, ANTIDOTE, 5, POTION, 51, 0xff], 0x2420);
    // Key item sentinel right after Items pocket @ 0x244A
    bytes[0x244a] = 0x00;
    bytes[0x244b] = 0xff;
    // Balls pocket @ 0x2465 (cap 12): Poke Ball 99, Great Ball 7, Poke Ball 41
    bytes.set([3, POKE_BALL, 99, GREAT_BALL, 7, POKE_BALL, 41, 0xff], 0x2465);
    // PC items sentinel right after Balls pocket @ 0x247F
    bytes[0x247f] = 0x5a;
    const initSum = gen2CrystalChecksum(bytes);
    view.setUint16(0x2d0d, initSum, true);
    view.setUint16(0x1f0d, initSum, true);

    const snap = inspectSaveBufferForEditor(bytes, "crystal.sav");
    expect(snap.bag.pockets.find((p) => p.id === "items")?.items.map((i) => [i.itemId, i.count, i.stackCount])).toEqual([
      [POTION, 150, 2],
      [ANTIDOTE, 5, 1],
    ]);
    expect(snap.bag.pockets.find((p) => p.id === "balls")?.items.map((i) => [i.itemId, i.count, i.stackCount])).toEqual([
      [POKE_BALL, 140, 2],
      [GREAT_BALL, 7, 1],
    ]);

    // Lower Items (150 -> 60) and raise Balls (140 -> 230 = 99 + 99 + 32)
    const edited = applySaveEdits(snap, {
      bagEdits: [
        { pocketId: "items", itemId: POTION, count: 60 },
        { pocketId: "balls", itemId: POKE_BALL, count: 230 },
      ],
    });
    const outView = new DataView(edited.bytes.buffer, edited.bytes.byteOffset, edited.bytes.byteLength);
    const itemsAfter = readGen12RawPocket(edited.bytes, 0x2420, 20);
    const ballsAfter = readGen12RawPocket(edited.bytes, 0x2465, 12);
    expect(itemsAfter.slots).toEqual([[POTION, 60], [ANTIDOTE, 5]]);
    expect(itemsAfter.terminator).toBe(0xff);
    expect(itemsAfter.trailingBytes.every((b) => b === 0)).toBe(true);
    expect(ballsAfter.slots).toEqual([[POKE_BALL, 99], [GREAT_BALL, 7], [POKE_BALL, 99], [POKE_BALL, 32]]);
    expect(ballsAfter.terminator).toBe(0xff);
    expect(ballsAfter.trailingBytes.every((b) => b === 0)).toBe(true);
    expect(edited.bytes[0x244a]).toBe(0x00);
    expect(edited.bytes[0x244b]).toBe(0xff);
    expect(edited.bytes[0x247f]).toBe(0x5a);

    // Primary and mirrored backup checksums & backup bytes must match
    const expectedSum = gen2CrystalChecksum(edited.bytes);
    expect(outView.getUint16(0x2d0d, true)).toBe(expectedSum);
    expect(outView.getUint16(0x1f0d, true)).toBe(expectedSum);
    expect(Array.from(edited.bytes.subarray(0x1209, 0x1209 + 0xb7a))).toEqual(
      Array.from(edited.bytes.subarray(0x2009, 0x2009 + 0xb7a)),
    );

    // Zero both split items
    const zeroed = applySaveEdits(snap, {
      bagEdits: [
        { pocketId: "items", itemId: POTION, count: 0 },
        { pocketId: "balls", itemId: POKE_BALL, count: 0 },
      ],
    });
    expect(readGen12RawPocket(zeroed.bytes, 0x2420, 20).slots).toEqual([[ANTIDOTE, 5]]);
    expect(readGen12RawPocket(zeroed.bytes, 0x2465, 12).slots).toEqual([[GREAT_BALL, 7]]);

    // Unedited split stacks stay untouched when only a neighbour is edited
    const neighOnly = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: ANTIDOTE, count: 11 }],
    });
    expect(readGen12RawPocket(neighOnly.bytes, 0x2420, 20).slots).toEqual([
      [POTION, 99],
      [ANTIDOTE, 11],
      [POTION, 51],
    ]);
    expect(readGen12RawPocket(neighOnly.bytes, 0x2465, 12).slots).toEqual([
      [POKE_BALL, 99],
      [GREAT_BALL, 7],
      [POKE_BALL, 41],
    ]);

    // Balls pocket overflow (11*99 + 1 = 1090 needs 12 + 1 Great Ball = 13 > 12) raises pocket-full and writes nothing
    const rawBefore = snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(snap, {
        bagEdits: [{ pocketId: "balls", itemId: POKE_BALL, count: 11 * 99 + 1 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(snap.rawBytes)).toEqual(Array.from(rawBefore));
  });

  it("Gen 3 Emerald: aggregates 99+51 Potions, rebuilds stacks with XOR encryption on items and empty slots, preserves neighbours/backup/footer", () => {
    const POTION = 13;
    const ANTIDOTE = 14;
    const SUPER_POTION = 22;
    const { bytes, secKey16, itemsOffset, capacity } = buildGen3VariantWithBag({
      variant: "emerald",
      secKey: 0x13579bdf,
      items: [[POTION, 99], [ANTIDOTE, 5], [POTION, 51]],
    });
    const snap = inspectSaveBufferForEditor(bytes, "emerald.sav");
    const itemsPocket = snap.bag.pockets.find((p) => p.id === "items")!;
    expect(itemsPocket.allowMultiStack).toBe(true);
    expect(itemsPocket.maxQty).toBe(99);
    expect(itemsPocket.items.map((i) => [i.itemId, i.count, i.stackCount])).toEqual([
      [POTION, 150, 2],
      [ANTIDOTE, 5, 1],
    ]);

    // Lower to 60 and 10 (audit reproducer targets)
    for (const target of [60, 10]) {
      const res = applySaveEdits(snap, {
        bagEdits: [{ pocketId: "items", itemId: POTION, count: target }],
      });
      const rawPocket = readGen3RawPocket(res.bytes, itemsOffset, capacity, secKey16);
      expect(rawPocket.occupied).toEqual([[POTION, target], [ANTIDOTE, 5]]);
      expect(rawPocket.emptyRawQtys).toHaveLength(capacity - 2);
      expect(rawPocket.emptyRawQtys.every((q) => q === secKey16)).toBe(true);
      expect(rawPocket.section1ChecksumValid).toBe(true);
      expect(Array.from(res.bytes.subarray(0x0e000, 0x1c000))).toEqual(Array.from(bytes.subarray(0x0e000, 0x1c000)));
      expect(Array.from(res.bytes.subarray(0x20000))).toEqual(Array.from(bytes.subarray(0x20000)));
      const after = inspectSaveBufferForEditor(res.bytes, "emerald.sav");
      expect(after.bag.pockets.find((p) => p.id === "items")?.items.map((i) => [i.itemId, i.count, i.stackCount])).toEqual([
        [POTION, target, 1],
        [ANTIDOTE, 5, 1],
      ]);
    }

    // Raise 150 -> 180 (2 stacks in-place) and 150 -> 250 (3 stacks, Antidote untouched at slot 1)
    const r180 = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 180 }],
    });
    expect(readGen3RawPocket(r180.bytes, itemsOffset, capacity, secKey16).occupied).toEqual([
      [POTION, 99],
      [ANTIDOTE, 5],
      [POTION, 81],
    ]);
    const r250 = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 250 }],
    });
    const raw250 = readGen3RawPocket(r250.bytes, itemsOffset, capacity, secKey16);
    expect(raw250.occupied).toEqual([[POTION, 99], [ANTIDOTE, 5], [POTION, 99], [POTION, 52]]);
    expect(raw250.emptyRawQtys).toHaveLength(capacity - 4);
    expect(raw250.emptyRawQtys.every((q) => q === secKey16)).toBe(true);
    expect(raw250.section1ChecksumValid).toBe(true);

    // Zero 150 -> 0: drops both Potion stacks, leaves Antidote and XOR-encrypted empty slots
    const zeroed = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 0 }],
    });
    const rawZero = readGen3RawPocket(zeroed.bytes, itemsOffset, capacity, secKey16);
    expect(rawZero.occupied).toEqual([[ANTIDOTE, 5]]);
    expect(rawZero.emptyRawQtys).toHaveLength(capacity - 1);
    expect(rawZero.emptyRawQtys.every((q) => q === secKey16)).toBe(true);
    expect(rawZero.section1ChecksumValid).toBe(true);

    // Unedited Potion keeps exact slots & bytes when only Antidote is edited; no-op edit writes nothing
    const neighbour = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: ANTIDOTE, count: 9 }],
    });
    expect(readGen3RawPocket(neighbour.bytes, itemsOffset, capacity, secKey16).occupied).toEqual([
      [POTION, 99],
      [ANTIDOTE, 9],
      [POTION, 51],
    ]);
    const noop = applySaveEdits(snap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 150 }],
    });
    expect(Array.from(noop.bytes)).toEqual(Array.from(bytes));

    // Pocket-full error when requested total exceeds capacity (29*99 + 1 = 2872 needs 30 + 1 Antidote = 31 > 30)
    const rawBefore = snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(snap, {
        bagEdits: [{ pocketId: "items", itemId: POTION, count: 29 * 99 + 1 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(snap.rawBytes)).toEqual(Array.from(rawBefore));

    // Simultaneous drop + grow succeeds when final slot count fits capacity (30 * 99 Potions + 0 Antidotes = 30/30)
    const swapFit = applySaveEdits(snap, {
      bagEdits: [
        { pocketId: "items", itemId: POTION, count: 30 * 99 },
        { pocketId: "items", itemId: ANTIDOTE, count: 0 },
      ],
    });
    const rawSwap = readGen3RawPocket(swapFit.bytes, itemsOffset, capacity, secKey16);
    expect(rawSwap.occupied).toHaveLength(30);
    expect(rawSwap.occupied.every(([id, q]) => id === POTION && q === 99)).toBe(true);
    expect(rawSwap.section1ChecksumValid).toBe(true);

    // Single-stack item behaves as before
    const single = buildGen3VariantWithBag({ variant: "emerald", items: [[POTION, 5]] });
    const singleSnap = inspectSaveBufferForEditor(single.bytes, "emerald.sav");
    const singleRes = applySaveEdits(singleSnap, {
      bagEdits: [
        { pocketId: "items", itemId: POTION, count: 42 },
        { pocketId: "items", itemId: SUPER_POTION, count: 7 },
      ],
    });
    expect(readGen3RawPocket(singleRes.bytes, single.itemsOffset, single.capacity, single.secKey16).occupied).toEqual([
      [POTION, 42],
      [SUPER_POTION, 7],
    ]);
  });

  it("Gen 3 Ruby/Sapphire (max 99, unencrypted) and FireRed (max 999, secKey @ 0xF20): handle multi-stack totals, encryption, and capacity", () => {
    const POTION = 13;
    const ANTIDOTE = 14;

    // Ruby/Sapphire: cap 20, maxQty 99, secKey = 0
    const rs = buildGen3VariantWithBag({
      variant: "rs",
      items: [[POTION, 99], [ANTIDOTE, 5], [POTION, 51]],
    });
    const rsSnap = inspectSaveBufferForEditor(rs.bytes, "ruby.sav");
    expect(rsSnap.bag.pockets[0].items.map((i) => [i.itemId, i.count, i.stackCount])).toEqual([
      [POTION, 150, 2],
      [ANTIDOTE, 5, 1],
    ]);
    const rsRaised = applySaveEdits(rsSnap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 250 }],
    });
    const rsRaw = readGen3RawPocket(rsRaised.bytes, rs.itemsOffset, rs.capacity, 0);
    expect(rsRaw.occupied).toEqual([[POTION, 99], [ANTIDOTE, 5], [POTION, 99], [POTION, 52]]);
    expect(rsRaw.emptyRawQtys.every((q) => q === 0)).toBe(true);
    expect(rsRaw.section1ChecksumValid).toBe(true);
    const rsZero = applySaveEdits(rsSnap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 0 }],
    });
    const rsZeroRaw = readGen3RawPocket(rsZero.bytes, rs.itemsOffset, rs.capacity, 0);
    expect(rsZeroRaw.occupied).toEqual([[ANTIDOTE, 5]]);
    expect(rsZeroRaw.emptyRawQtys.every((q) => q === 0)).toBe(true);
    expect(rsZeroRaw.section1ChecksumValid).toBe(true);
    expect(() =>
      applySaveEdits(rsSnap, {
        bagEdits: [{ pocketId: "items", itemId: POTION, count: 19 * 99 + 1 }],
      }),
    ).toThrow(SaveParseError);

    // FireRed: cap 42, maxQty 999, single stack per item across every pocket (pokefirered AddBagItem), secKey @ sec0+0xF20 = 0xCAFEBABE
    const fr = buildGen3VariantWithBag({
      variant: "frlg",
      secKey: 0xcafebabe,
      items: [[POTION, 100], [ANTIDOTE, 5]],
    });
    const frSnap = inspectSaveBufferForEditor(fr.bytes, "firered.sav");
    expect(frSnap.bag.pockets.map((p) => [p.id, p.allowMultiStack, p.maxQty])).toEqual([
      ["items", false, 999],
      ["balls", false, 999],
      ["tms", false, 999],
      ["berries", false, 999],
    ]);
    expect(frSnap.bag.pockets[0].items.map((i) => [i.itemId, i.count, i.stackCount])).toEqual([
      [POTION, 100, 1],
      [ANTIDOTE, 5, 1],
    ]);
    const frRaised = applySaveEdits(frSnap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 600 }],
    });
    const frRaiseRaw = readGen3RawPocket(frRaised.bytes, fr.itemsOffset, fr.capacity, fr.secKey16);
    expect(frRaiseRaw.occupied).toEqual([[POTION, 600], [ANTIDOTE, 5]]);
    expect(frRaiseRaw.emptyRawQtys).toHaveLength(fr.capacity - 2);
    expect(frRaiseRaw.emptyRawQtys.every((q) => q === fr.secKey16)).toBe(true);
    expect(frRaiseRaw.section1ChecksumValid).toBe(true);

    const frMax = applySaveEdits(frSnap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 999 }],
    });
    const frMaxRaw = readGen3RawPocket(frMax.bytes, fr.itemsOffset, fr.capacity, fr.secKey16);
    expect(frMaxRaw.occupied).toEqual([[POTION, 999], [ANTIDOTE, 5]]);
    expect(frMaxRaw.emptyRawQtys).toHaveLength(fr.capacity - 2);
    expect(frMaxRaw.emptyRawQtys.every((q) => q === fr.secKey16)).toBe(true);
    expect(frMaxRaw.section1ChecksumValid).toBe(true);

    // FireRed never creates a second stack and rejects totals above 999 instead of silently clamping
    const frBeforeOver = frSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(frSnap, {
        bagEdits: [{ pocketId: "items", itemId: POTION, count: 2500 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(frSnap.rawBytes)).toEqual(Array.from(frBeforeOver));

    const frZero = applySaveEdits(frSnap, {
      bagEdits: [{ pocketId: "items", itemId: POTION, count: 0 }],
    });
    const frZeroRaw = readGen3RawPocket(frZero.bytes, fr.itemsOffset, fr.capacity, fr.secKey16);
    expect(frZeroRaw.occupied).toEqual([[ANTIDOTE, 5]]);
    expect(frZeroRaw.emptyRawQtys).toHaveLength(fr.capacity - 1);
    expect(frZeroRaw.emptyRawQtys.every((q) => q === fr.secKey16)).toBe(true);
    expect(frZeroRaw.section1ChecksumValid).toBe(true);

    // FireRed pocket full (42 distinct items) rejects a 43rd distinct item without modifying input bytes
    const frFull = buildGen3VariantWithBag({
      variant: "frlg",
      secKey: 0xcafebabe,
      items: Array.from({ length: 42 }, (_, i): [number, number] => [13 + i, 1]),
    });
    const frFullSnap = inspectSaveBufferForEditor(frFull.bytes, "firered.sav");
    const frFullBefore = frFullSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(frFullSnap, {
        bagEdits: [{ pocketId: "items", itemId: 100, count: 1 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(frFullSnap.rawBytes)).toEqual(Array.from(frFullBefore));
  });

  it("Gen 3 stacking rules: FRLG never splits any pocket; RS/Emerald split only Items and Poké Balls, never TMs/HMs or Berries", () => {
    const POTION = 13;
    const POKE_BALL = 4;
    const TM01 = 289;
    const ORAN_BERRY = 139;

    // FireRed/LeafGreen: every pocket keeps one stack capped at 999 (pokefirered src/item.c AddBagItem);
    // writing 999 succeeds in one stack, while requesting 1000 throws SaveParseError (never silently clamps).
    const fr = buildGen3VariantWithBag({
      variant: "frlg",
      secKey: 0x2468ace0,
      items: [[POTION, 10]],
      balls: [[POKE_BALL, 10]],
      tms: [[TM01, 10]],
      berries: [[ORAN_BERRY, 10]],
    });
    const frSnap = inspectSaveBufferForEditor(fr.bytes, "firered.sav");
    for (const [pocketId, itemId] of [
      ["items", POTION],
      ["balls", POKE_BALL],
      ["tms", TM01],
      ["berries", ORAN_BERRY],
    ] as const) {
      const pInfo = fr.pockets[pocketId];
      const before = frSnap.rawBytes.slice();
      expect(() =>
        applySaveEdits(frSnap, {
          bagEdits: [{ pocketId, itemId, count: 1000 }],
        }),
      ).toThrow(SaveParseError);
      expect(Array.from(frSnap.rawBytes)).toEqual(Array.from(before));

      const edited = applySaveEdits(frSnap, {
        bagEdits: [{ pocketId, itemId, count: 999 }],
      });
      const raw = readGen3RawPocket(edited.bytes, pInfo.offset, pInfo.capacity, fr.secKey16);
      expect(raw.occupied).toEqual([[itemId, 999]]);
      expect(raw.emptyRawQtys).toHaveLength(pInfo.capacity - 1);
      expect(raw.emptyRawQtys.every((q) => q === fr.secKey16)).toBe(true);
      expect(raw.section1ChecksumValid).toBe(true);
      expectOnlyRangesChanged(fr.bytes, edited.bytes, [
        [0x1000 + pInfo.offset, 0x1000 + pInfo.offset + pInfo.capacity * 4],
        [0x1000 + 0xff6, 0x1000 + 0xff8],
      ]);
    }

    // Ruby/Sapphire & Emerald: Items and Poké Balls split at 99; TMs/HMs cap at single stack 99; Berries cap at single stack 999
    for (const variant of ["rs", "emerald"] as const) {
      const save = buildGen3VariantWithBag({
        variant,
        secKey: variant === "emerald" ? 0x13579bdf : 0,
        items: [[POTION, 10]],
        balls: [[POKE_BALL, 10]],
        tms: [[TM01, 10]],
        berries: [[ORAN_BERRY, 10]],
      });
      const fileName = variant === "rs" ? "ruby.sav" : "emerald.sav";
      const snap = inspectSaveBufferForEditor(save.bytes, fileName);
      expect(snap.bag.pockets.map((p) => [p.id, p.allowMultiStack, p.maxQty])).toEqual([
        ["items", true, 99],
        ["balls", true, 99],
        ["tms", false, 99],
        ["berries", false, 999],
      ]);

      // Items & Poké Balls overflow into a second stack (99 + 1)
      for (const [pocketId, itemId] of [["items", POTION], ["balls", POKE_BALL]] as const) {
        const pInfo = save.pockets[pocketId];
        const edited = applySaveEdits(snap, {
          bagEdits: [{ pocketId, itemId, count: 100 }],
        });
        const raw = readGen3RawPocket(edited.bytes, pInfo.offset, pInfo.capacity, save.secKey16);
        expect(raw.occupied).toEqual([[itemId, 99], [itemId, 1]]);
        expect(raw.emptyRawQtys).toHaveLength(pInfo.capacity - 2);
        expect(raw.emptyRawQtys.every((q) => q === save.secKey16)).toBe(true);
        expect(raw.section1ChecksumValid).toBe(true);
        expectOnlyRangesChanged(save.bytes, edited.bytes, [
          [0x1000 + pInfo.offset, 0x1000 + pInfo.offset + pInfo.capacity * 4],
          [0x1000 + 0xff6, 0x1000 + 0xff8],
        ]);
      }

      // TM/HM (cap 99) and Berries (cap 999) NEVER create a second stack and reject values above maxQty
      for (const [pocketId, itemId, overCap, exactCap] of [
        ["tms", TM01, 100, 99],
        ["berries", ORAN_BERRY, 1000, 999],
      ] as const) {
        const pInfo = save.pockets[pocketId];
        const before = snap.rawBytes.slice();
        expect(() =>
          applySaveEdits(snap, {
            bagEdits: [{ pocketId, itemId, count: overCap }],
          }),
        ).toThrow(SaveParseError);
        expect(Array.from(snap.rawBytes)).toEqual(Array.from(before));

        const edited = applySaveEdits(snap, {
          bagEdits: [{ pocketId, itemId, count: exactCap }],
        });
        const raw = readGen3RawPocket(edited.bytes, pInfo.offset, pInfo.capacity, save.secKey16);
        expect(raw.occupied).toEqual([[itemId, exactCap]]);
        expect(raw.emptyRawQtys).toHaveLength(pInfo.capacity - 1);
        expect(raw.emptyRawQtys.every((q) => q === save.secKey16)).toBe(true);
        expect(raw.section1ChecksumValid).toBe(true);
        expectOnlyRangesChanged(save.bytes, edited.bytes, [
          [0x1000 + pInfo.offset, 0x1000 + pInfo.offset + pInfo.capacity * 4],
          [0x1000 + 0xff6, 0x1000 + 0xff8],
        ]);
      }
    }
  });

  it("Gen 4 Platinum & Gen 5 Black: refuse editing single-stack pockets with duplicate item IDs, keep sibling pockets editable, and reject over-cap requests", () => {
    const POTION = 17;
    const ANTIDOTE = 18;
    const SUPER_POTION = 26;

    // --- Gen 4 Platinum: Medicine pocket at generalOffset(0) + 0x0630 + 0x051C (cap 40) ---
    const ptBytes = new Uint8Array(buildGen4PlatinumDsv());
    const ptView = new DataView(ptBytes.buffer);
    const ptMedOff = 0x0630 + 0x051c;
    const ptBallsOff = 0x0630 + 0x06bc;
    const writeGen45Slots = (
      view: DataView,
      off: number,
      slots: ReadonlyArray<readonly [number, number]>,
    ) => {
      slots.forEach(([id, qty], i) => {
        view.setUint16(off + i * 4, id, true);
        view.setUint16(off + i * 4 + 2, qty, true);
      });
    };
    const readGen45Slots = (bytes: Uint8Array, off: number, cap: number): Array<[number, number]> => {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const out: Array<[number, number]> = [];
      for (let i = 0; i < cap; i += 1) {
        const id = v.getUint16(off + i * 4, true);
        const qty = v.getUint16(off + i * 4 + 2, true);
        if (id !== 0 || qty !== 0) out.push([id, qty]);
      }
      return out;
    };

    writeGen45Slots(ptView, ptMedOff, [
      [POTION, 400],
      [ANTIDOTE, 5],
      [POTION, 300],
      [SUPER_POTION, 10],
    ]);
    writeGen45Slots(ptView, ptBallsOff, [[4, 8]]);
    ptView.setUint16(0xcf2c - 2, crc16Ccitt(ptBytes, 0, 0xcf2c - 20), true);

    const ptSnap = inspectSaveBufferForEditor(ptBytes, "platinum.dsv");
    const ptMed = ptSnap.bag.pockets.find((p) => p.id === "medicine")!;
    const ptBalls = ptSnap.bag.pockets.find((p) => p.id === "balls")!;
    expect(ptMed.allowMultiStack).toBe(false);
    expect(ptMed.readOnlyReason).toMatch(/2 slots/);
    expect(ptMed.canInsertNew).toBe(false);
    expect(ptBalls.readOnlyReason).toBeUndefined();
    expect(ptBalls.canInsertNew).toBe(true);
    expect(ptMed.items.map((i) => [i.itemId, i.count, i.stackCount, Boolean(i.readOnlyReason)])).toEqual([
      [POTION, 700, 2, true],
      [ANTIDOTE, 5, 1, false],
      [SUPER_POTION, 10, 1, false],
    ]);

    // Refuses any edit to Medicine (duplicated Potion or neighbour) without mutating bytes
    const ptBefore = ptSnap.rawBytes.slice();
    for (const edit of [
      { pocketId: "medicine", itemId: POTION, count: 250 },
      { pocketId: "medicine", itemId: POTION, count: 900 },
      { pocketId: "medicine", itemId: POTION, count: 0 },
      { pocketId: "medicine", itemId: ANTIDOTE, count: 12 },
    ]) {
      expect(() => applySaveEdits(ptSnap, { bagEdits: [edit] })).toThrow(SaveParseError);
      expect(Array.from(ptSnap.rawBytes)).toEqual(Array.from(ptBefore));
    }

    // Sibling Poké Balls pocket remains editable and leaves anomalous Medicine slots byte-identical
    const ptBallsEdited = applySaveEdits(ptSnap, {
      bagEdits: [{ pocketId: "balls", itemId: 4, count: 20 }],
    });
    expect(readGen45Slots(ptBallsEdited.bytes, ptMedOff, 40)).toEqual([
      [POTION, 400],
      [ANTIDOTE, 5],
      [POTION, 300],
      [SUPER_POTION, 10],
    ]);
    expect(readGen45Slots(ptBallsEdited.bytes, ptBallsOff, 15)).toEqual([[4, 20]]);
    const ptBallsView = new DataView(ptBallsEdited.bytes.buffer, ptBallsEdited.bytes.byteOffset, ptBallsEdited.bytes.byteLength);
    expect(ptBallsView.getUint16(0xcf2c - 2, true)).toBe(crc16Ccitt(ptBallsEdited.bytes, 0, 0xcf2c - 20));
    expectOnlyRangesChanged(ptBytes, ptBallsEdited.bytes, [
      [ptBallsOff, ptBallsOff + 15 * 4],
      [0xcf2c - 2, 0xcf2c],
    ]);

    // Gen 4 pocket full raises SaveParseError (Poké Balls cap 15 @ 0x0630 + 0x06BC)
    const ptFullBytes = new Uint8Array(ptBytes);
    const ptFullView = new DataView(ptFullBytes.buffer);
    for (let i = 0; i < 15; i += 1) {
      ptFullView.setUint16(ptBallsOff + i * 4, 1 + i, true);
      ptFullView.setUint16(ptBallsOff + i * 4 + 2, 1, true);
    }
    ptFullView.setUint16(0xcf2c - 2, crc16Ccitt(ptFullBytes, 0, 0xcf2c - 20), true);
    const ptFullSnap = inspectSaveBufferForEditor(ptFullBytes, "platinum.dsv");
    expect(() =>
      applySaveEdits(ptFullSnap, {
        bagEdits: [{ pocketId: "balls", itemId: 16, count: 1 }],
      }),
    ).toThrow(SaveParseError);

    // --- Gen 5 Black: Medicine pocket @ 0x18400 + 0x7D8 (cap 48) ---
    const bwBytes = new Uint8Array(buildGen5BlackSaveWithMirrorTable());
    const bwView = new DataView(bwBytes.buffer);
    const bwMedOff = 0x18400 + 0x7d8;
    writeGen45Slots(bwView, bwMedOff, [
      [POTION, 400],
      [ANTIDOTE, 5],
      [POTION, 300],
      [SUPER_POTION, 10],
    ]);
    const invCrc = crc16Ccitt(bwBytes, 0x18400, 0x09c0);
    bwView.setUint16(0x18400 + 0x09c0 + 2, invCrc, true);
    bwView.setUint16(0x23f00 + 25 * 2, invCrc, true);
    bwView.setUint16(0x23f00 + 0x8c + 0x0e, crc16Ccitt(bwBytes, 0x23f00, 0x8c), true);

    const bwSnap = inspectSaveBufferForEditor(bwBytes, "black.sav");
    const bwMed = bwSnap.bag.pockets.find((p) => p.id === "medicine")!;
    expect(bwMed.readOnlyReason).toMatch(/2 slots/);
    expect(bwMed.canInsertNew).toBe(false);
    expect(bwMed.items.map((i) => [i.itemId, i.count, i.stackCount, Boolean(i.readOnlyReason)])).toEqual([
      [POTION, 700, 2, true],
      [ANTIDOTE, 5, 1, false],
      [SUPER_POTION, 10, 1, false],
    ]);

    const bwBefore = bwSnap.rawBytes.slice();
    for (const target of [250, 0]) {
      expect(() =>
        applySaveEdits(bwSnap, {
          bagEdits: [{ pocketId: "medicine", itemId: POTION, count: target }],
        }),
      ).toThrow(SaveParseError);
      expect(Array.from(bwSnap.rawBytes)).toEqual(Array.from(bwBefore));
    }

    // Gen 5 TMs (maxQty=1): requesting 5 throws SaveParseError instead of silently clamping; 1 writes cleanly with valid CRCs
    expect(() =>
      applySaveEdits(bwSnap, {
        bagEdits: [{ pocketId: "tms", itemId: 328, count: 5 }],
      }),
    ).toThrow(SaveParseError);
    const bwTm = applySaveEdits(bwSnap, {
      bagEdits: [{ pocketId: "tms", itemId: 328, count: 1 }],
    });
    expect(readGen45Slots(bwTm.bytes, 0x18400 + 0x624, 109)).toEqual([[328, 1]]);
    // Anomalous Medicine slots remain byte-identical when sibling TMs pocket is edited
    expect(readGen45Slots(bwTm.bytes, bwMedOff, 48)).toEqual([
      [POTION, 400],
      [ANTIDOTE, 5],
      [POTION, 300],
      [SUPER_POTION, 10],
    ]);
    const bwTmView = new DataView(bwTm.bytes.buffer, bwTm.bytes.byteOffset, bwTm.bytes.byteLength);
    const newInvCrc = crc16Ccitt(bwTm.bytes, 0x18400, 0x09c0);
    expect(bwTmView.getUint16(0x18400 + 0x09c0 + 2, true)).toBe(newInvCrc);
    expect(bwTmView.getUint16(0x23f00 + 25 * 2, true)).toBe(newInvCrc);
    expect(bwTmView.getUint16(0x23f00 + 0x8c + 0x0e, true)).toBe(crc16Ccitt(bwTm.bytes, 0x23f00, 0x8c));

    // Gen 5 pocket full raises SaveParseError (Medicine cap 48)
    const bwFullBytes = new Uint8Array(bwBytes);
    const bwFullView = new DataView(bwFullBytes.buffer);
    for (let i = 0; i < 48; i += 1) {
      bwFullView.setUint16(bwMedOff + i * 4, 100 + i, true);
      bwFullView.setUint16(bwMedOff + i * 4 + 2, 1, true);
    }
    const fullInvCrc = crc16Ccitt(bwFullBytes, 0x18400, 0x09c0);
    bwFullView.setUint16(0x18400 + 0x09c0 + 2, fullInvCrc, true);
    bwFullView.setUint16(0x23f00 + 25 * 2, fullInvCrc, true);
    bwFullView.setUint16(0x23f00 + 0x8c + 0x0e, crc16Ccitt(bwFullBytes, 0x23f00, 0x8c), true);
    const bwFullSnap = inspectSaveBufferForEditor(bwFullBytes, "black.sav");
    expect(() =>
      applySaveEdits(bwFullSnap, {
        bagEdits: [{ pocketId: "medicine", itemId: 200, count: 1 }],
      }),
    ).toThrow(SaveParseError);
  });

  it("Gen 6 ORAS & Gen 7 Ultra Sun: refuse editing duplicated items without touching bytes or adjacent pouches, and allow ordinary neighbour edits in place", () => {
    // --- Gen 6 ORAS ---
    const g6 = new Uint8Array(GEN6_ORAS_SIZE);
    const g6View = new DataView(g6.buffer);
    const g6Bo = GEN6_ORAS_SIZE - 0x200;
    const setG6Crc = (id: number, off: number, len: number) => {
      g6View.setUint32(g6Bo + 0x14 + id * 8 + 0, len, true);
      g6View.setUint16(g6Bo + 0x14 + id * 8 + 4, id, true);
      g6View.setUint16(g6Bo + 0x14 + id * 8 + 6, crc16Ccitt(g6, off, len), true);
    };
    // Medicine pouch @ MyItem(0x400) + 0x970: Potion 50, Antidote 5, Potion 30, Super Potion 12
    const medBase = 0x400 + 0x970;
    const g6Slots: Array<[number, number]> = [[17, 50], [18, 5], [17, 30], [26, 12]];
    g6Slots.forEach(([id, qty], i) => {
      g6View.setUint16(medBase + i * 4, id, true);
      g6View.setUint16(medBase + i * 4 + 2, qty, true);
    });
    // Key Item @ +0x640 (outside editableItemRanges) must stay untouched
    g6View.setUint16(0x400 + 0x640, 445, true);
    g6View.setUint16(0x400 + 0x640 + 2, 1, true);
    g6View.setUint16(0x14000, 11111, true);
    g6View.setUint16(0x14002, 22222, true);
    g6[0x14004] = 26;
    encodeGen67String(g6View, 0x14048, "Brendan", 12);
    g6View.setUint32(0x04208, 1000, true);
    setG6Crc(0, 0x0000, 0x2c8);
    setG6Crc(1, 0x0400, 0xb90);
    setG6Crc(11, 0x04200, 0x130);
    setG6Crc(17, 0x14000, 0x170);
    setG6Crc(18, 0x14200, 0x61c);

    const g6Snap = inspectSaveBufferForEditor(g6, "main");
    const g6Med = g6Snap.bag.pockets.find((p) => p.id === "medicine")!;
    expect(g6Med.allowMultiStack).toBe(false);
    expect(g6Med.items.map((i) => [i.itemId, i.count, i.stackCount, Boolean(i.readOnlyReason)])).toEqual([
      [17, 80, 2, true],
      [18, 5, 1, false],
      [26, 12, 1, false],
    ]);

    // Refuses to change duplicated Potion (lower, raise, zero, or combined with valid edit) and leaves snapshot untouched
    const g6RawBefore = g6Snap.rawBytes.slice();
    for (const target of [60, 500, 0]) {
      expect(() =>
        applySaveEdits(g6Snap, {
          bagEdits: [
            { pocketId: "medicine", itemId: 18, count: 9 },
            { pocketId: "medicine", itemId: 17, count: target },
          ],
        }),
      ).toThrow(SaveParseError);
      expect(Array.from(g6Snap.rawBytes)).toEqual(Array.from(g6RawBefore));
    }

    // No-op edit passing Potion's unchanged total succeeds and leaves every byte untouched
    const g6Noop = applySaveEdits(g6Snap, {
      bagEdits: [{ pocketId: "medicine", itemId: 17, count: 80 }],
    });
    expect(Array.from(g6Noop.bytes)).toEqual(Array.from(g6));

    // Ordinary single-slot neighbour edit (Antidote 5 -> 9) edits ONLY Antidote's qty and MyItem CRC
    const g6Neigh = applySaveEdits(g6Snap, {
      bagEdits: [{ pocketId: "medicine", itemId: 18, count: 9 }],
    });
    const g6NeighView = new DataView(g6Neigh.bytes.buffer, g6Neigh.bytes.byteOffset, g6Neigh.bytes.byteLength);
    expect([
      [g6NeighView.getUint16(medBase, true), g6NeighView.getUint16(medBase + 2, true)],
      [g6NeighView.getUint16(medBase + 4, true), g6NeighView.getUint16(medBase + 6, true)],
      [g6NeighView.getUint16(medBase + 8, true), g6NeighView.getUint16(medBase + 10, true)],
      [g6NeighView.getUint16(medBase + 12, true), g6NeighView.getUint16(medBase + 14, true)],
    ]).toEqual([[17, 50], [18, 9], [17, 30], [26, 12]]);
    expect(g6NeighView.getUint16(0x400 + 0x640 + 2, true)).toBe(1);
    expect(g6NeighView.getUint16(g6Bo + 0x14 + 1 * 8 + 6, true)).toBe(crc16Ccitt(g6Neigh.bytes, 0x0400, 0xb90));
    expectOnlyRangesChanged(g6, g6Neigh.bytes, [
      [medBase + 6, medBase + 8],
      [g6Bo + 0x14 + 1 * 8 + 6, g6Bo + 0x14 + 1 * 8 + 8],
    ]);

    // --- Gen 7 Ultra Sun: full Medicine pouch (0xB74..0xC64, 60 slots) immediately before Berry pouch (0xC64) ---
    const g7 = new Uint8Array(GEN7_USUM_SIZE);
    const g7View = new DataView(g7.buffer);
    const g7Bo = GEN7_USUM_SIZE - 0x200;
    const medStart = 0x0b74;
    const berryStart = 0x0c64; // 60 * 4 = 0xF0 bytes after 0xB74
    const flagsDup0 = 0xabc00000 >>> 0;
    const flagsAntidote = 0x12300000 >>> 0;
    const flagsDup1 = 0xdef00000 >>> 0;
    const flagsBerry = 0x45600000 >>> 0;
    // Fill all 60 Medicine slots: slot 0 Potion x50, slot 1 Antidote x5, slots 2..58 unique items, slot 59 duplicate Potion x30
    g7View.setUint32(medStart + 0 * 4, (flagsDup0 | (50 << 10) | 17) >>> 0, true);
    g7View.setUint32(medStart + 1 * 4, (flagsAntidote | (5 << 10) | 18) >>> 0, true);
    for (let s = 2; s < 59; s += 1) {
      g7View.setUint32(medStart + s * 4, ((1 << 10) | (200 + s)) >>> 0, true);
    }
    g7View.setUint32(medStart + 59 * 4, (flagsDup1 | (30 << 10) | 17) >>> 0, true);
    // First Berry pouch slot immediately follows at 0xC64 (Cheri Berry #149 x12)
    g7View.setUint32(berryStart, (flagsBerry | (12 << 10) | 149) >>> 0, true);

    g7View.setUint32(g7Bo + 0x14 + 0 * 8 + 0, 0x0e28, true);
    g7View.setUint16(g7Bo + 0x14 + 0 * 8 + 4, 0, true);
    g7View.setUint16(g7Bo + 0x14 + 0 * 8 + 6, crc16Invert(g7, 0x00000, 0x0e28), true);
    g7View.setUint16(0x01400, 33333, true);
    g7View.setUint16(0x01402, 44444, true);
    g7[0x01404] = 32;
    encodeGen67String(g7View, 0x01438, "Elio", 12);
    g7View.setUint32(0x04404, 42000, true);
    g7View.setUint16(g7Bo + 0x14 + 3 * 8 + 6, crc16Invert(g7, 0x01400, 0xc0), true);
    g7View.setUint16(g7Bo + 0x14 + 4 * 8 + 6, crc16Invert(g7, 0x01600, 0x61c), true);
    g7View.setUint16(g7Bo + 0x14 + 9 * 8 + 6, crc16Invert(g7, 0x04400, 0x1fc), true);

    const g7Snap = inspectSaveBufferForEditor(g7, "main");
    const g7Med = g7Snap.bag.pockets.find((p) => p.id === "medicine")!;
    const g7Berries = g7Snap.bag.pockets.find((p) => p.id === "berries")!;
    const g7Potion = g7Med.items.find((i) => i.itemId === 17)!;
    const g7Antidote = g7Med.items.find((i) => i.itemId === 18)!;
    const g7Berry = g7Berries.items.find((i) => i.itemId === 149)!;
    expect([g7Potion.count, g7Potion.stackCount, Boolean(g7Potion.readOnlyReason)]).toEqual([80, 2, true]);
    expect([g7Antidote.count, g7Antidote.stackCount, Boolean(g7Antidote.readOnlyReason)]).toEqual([5, 1, false]);
    expect([g7Berry.count, g7Berry.stackCount, Boolean(g7Berry.readOnlyReason)]).toEqual([12, 1, false]);

    // Refuses to edit duplicated Potion (which previously shifted the Berry at 0xC64 into Medicine!) and leaves buffer untouched
    const g7RawBefore = g7Snap.rawBytes.slice();
    for (const target of [10, 555, 0]) {
      expect(() =>
        applySaveEdits(g7Snap, {
          bagEdits: [{ pocketId: "medicine", itemId: 17, count: target }],
        }, { allowUnsignedGen7Copy: true }),
      ).toThrow(SaveParseError);
      expect(Array.from(g7Snap.rawBytes)).toEqual(Array.from(g7RawBefore));
    }

    // No-op edit on duplicated Potion leaves every byte identical
    const g7Noop = applySaveEdits(g7Snap, {
      bagEdits: [{ pocketId: "medicine", itemId: 17, count: 80 }],
    }, { allowUnsignedGen7Copy: true });
    expect(Array.from(g7Noop.bytes)).toEqual(Array.from(g7));

    // Ordinary single-slot edit next to the duplicated Potion updates ONLY slot 1 (preserving upper metadata) and Block 0 CRC
    const g7Neigh = applySaveEdits(g7Snap, {
      bagEdits: [{ pocketId: "medicine", itemId: 18, count: 9 }],
    }, { allowUnsignedGen7Copy: true });
    const g7NeighView = new DataView(g7Neigh.bytes.buffer, g7Neigh.bytes.byteOffset, g7Neigh.bytes.byteLength);
    expect(g7NeighView.getUint32(medStart + 0 * 4, true)).toBe((flagsDup0 | (50 << 10) | 17) >>> 0);
    expect(g7NeighView.getUint32(medStart + 1 * 4, true)).toBe((flagsAntidote | (9 << 10) | 18) >>> 0);
    expect(g7NeighView.getUint32(medStart + 59 * 4, true)).toBe((flagsDup1 | (30 << 10) | 17) >>> 0);
    expect(g7NeighView.getUint32(berryStart, true)).toBe((flagsBerry | (12 << 10) | 149) >>> 0);
    expect(g7NeighView.getUint16(g7Bo + 0x14 + 0 * 8 + 6, true)).toBe(crc16Invert(g7Neigh.bytes, 0x00000, 0x0e28));
    expectOnlyRangesChanged(g7, g7Neigh.bytes, [
      [medStart + 4, medStart + 8],
      [g7Bo + 0x14 + 0 * 8 + 6, g7Bo + 0x14 + 0 * 8 + 8],
    ]);
  });

  it("Bag slot-capacity helpers compute live slot usage and maximum editable totals for multi-stack and single-stack pockets", () => {
    const emeraldItemsPocket = {
      capacity: 30,
      maxQty: 99,
      allowMultiStack: true,
      items: [
        // Non-canonical unedited split (e.g. 50 + 50 = 100 across 2 slots)
        { itemId: 13, slug: "potion", count: 100, slotIndex: 0, stackCount: 2 },
        { itemId: 14, slug: "antidote", count: 5, slotIndex: 1, stackCount: 1 },
      ],
    };
    const draft = { 13: 100, 14: 5 };
    expect(countBagItemSlots(emeraldItemsPocket, 13, 100)).toBe(2);
    expect(countPocketSlotsUsed(emeraldItemsPocket, draft)).toBe(3);
    // Potion can use all 29 slots not used by Antidote -> 29 * 99 = 2871
    expect(getMaxEditableBagItemTotal(emeraldItemsPocket, draft, 13)).toBe(29 * 99);
    // Antidote can use 28 slots not used by Potion's 2 stacks -> 28 * 99 = 2772
    expect(getMaxEditableBagItemTotal(emeraldItemsPocket, draft, 14)).toBe(28 * 99);
    // Raising Potion to 250 consumes 3 slots (total 4/30) and lowers Antidote's max to 27 * 99
    const raisedDraft = { 13: 250, 14: 5 };
    expect(countPocketSlotsUsed(emeraldItemsPocket, raisedDraft)).toBe(4);
    expect(getMaxEditableBagItemTotal(emeraldItemsPocket, raisedDraft, 14)).toBe(27 * 99);
    // When full (30/30), a new item's max is 0
    const fullDraft = { 13: 29 * 99, 14: 5 };
    expect(countPocketSlotsUsed(emeraldItemsPocket, fullDraft)).toBe(30);
    expect(getMaxEditableBagItemTotal(emeraldItemsPocket, fullDraft, 22)).toBe(0);

    // Single-stack pocket (Gen 4/5): max is maxQty (999) when >=1 slot is free, 0 when full
    const gen4BallsPocket = {
      capacity: 2,
      maxQty: 999,
      allowMultiStack: false,
      items: [{ itemId: 4, slug: "poke-ball", count: 10, slotIndex: 0, stackCount: 1 }],
    };
    expect(getMaxEditableBagItemTotal(gen4BallsPocket, { 4: 10 }, 4)).toBe(999);
    expect(getMaxEditableBagItemTotal(gen4BallsPocket, { 4: 10, 3: 5 }, 2)).toBe(0);
  });

  it("Gen 1 Red full bag (40 + 30 Potions): UI max and clamping agree with rebuildPocketSlots so 70 -> 69, add item, set back to 70 cannot admit a 21/20 state", () => {
    const POTION = 0x14;
    const NEW_ITEM = 0x0b; // Antidote
    // 18 distinct filler items (1 slot each) + Potion 40 + Potion 30 = 20/20 slots
    const fillerIds = [
      0x01, 0x02, 0x03, 0x04, 0x0c, 0x0d, 0x0e, 0x0f, 0x10,
      0x11, 0x12, 0x13, 0x1d, 0x1e, 0x23, 0x24, 0x25, 0x26,
    ];
    const initialSlots: Array<[number, number]> = [
      ...fillerIds.map((id): [number, number] => [id, 1]),
      [POTION, 40],
      [POTION, 30],
    ];
    expect(initialSlots).toHaveLength(20);

    const raw = writeGen1BagDirectly(buildGen1YellowSaveWithFooter(), initialSlots);
    const snap = inspectSaveBufferForEditor(raw, "red.sav");
    const pocket = snap.bag.pockets[0];
    expect(pocket.capacity).toBe(20);
    expect(pocket.items.find((i) => i.itemId === POTION)).toMatchObject({ count: 70, stackCount: 2 });

    const draft: Record<number, number> = Object.fromEntries(pocket.items.map((i) => [i.itemId, i.count]));
    expect(countPocketSlotsUsed(pocket, draft)).toBe(20);
    expect(canPocketFitBagDraft(pocket, draft)).toBe(true);
    expect(getMaxEditableBagItemTotal(pocket, draft, NEW_ITEM)).toBe(0);

    // Step 1: change Potion 70 -> 69 (now compacts to 1 slot, freeing 1 slot: 19/20)
    const draftAfter69: Record<number, number> = {
      ...draft,
      [POTION]: clampEditableBagItemTotal(pocket, draft, POTION, 69, 0),
    };
    expect(draftAfter69[POTION]).toBe(69);
    expect(countPocketSlotsUsed(pocket, draftAfter69)).toBe(19);
    expect(getMaxEditableBagItemTotal(pocket, draftAfter69, NEW_ITEM)).toBe(99);

    // Step 2: add Antidote x1 (now 20/20)
    const draftAfterAdd: Record<number, number> = {
      ...draftAfter69,
      [NEW_ITEM]: clampEditableBagItemTotal(pocket, draftAfter69, NEW_ITEM, 1, 0),
    };
    expect(draftAfterAdd[NEW_ITEM]).toBe(1);
    expect(countPocketSlotsUsed(pocket, draftAfterAdd)).toBe(20);
    expect(canPocketFitBagDraft(pocket, draftAfterAdd)).toBe(true);

    // Step 3: attempting to set Potion back to 70 would revert Potion to its unedited 2 slots (21/20)
    expect(countPocketSlotsUsed(pocket, { ...draftAfterAdd, [POTION]: 70 })).toBe(21);
    expect(canPocketFitBagDraft(pocket, { ...draftAfterAdd, [POTION]: 70 })).toBe(false);
    expect(getMaxEditableBagItemTotal(pocket, draftAfterAdd, POTION)).toBe(69);
    expect(clampEditableBagItemTotal(pocket, draftAfterAdd, POTION, 70, 0)).toBe(69);

    // Exporting the UI-admitted state (Potion 69 + Antidote 1) succeeds byte-exactly with 20/20 slots
    const exported = applySaveEdits(snap, {
      bagEdits: [
        { pocketId: "items", itemId: POTION, count: draftAfterAdd[POTION] },
        { pocketId: "items", itemId: NEW_ITEM, count: draftAfterAdd[NEW_ITEM] },
      ],
    });
    const outPocket = readGen12RawPocket(exported.bytes, 0x25c9, 20);
    expect(outPocket.count).toBe(20);
    expect(outPocket.slots).toEqual([
      ...fillerIds.map((id): [number, number] => [id, 1]),
      [POTION, 69],
      [NEW_ITEM, 1],
    ]);
    expect(outPocket.terminator).toBe(0xff);
    expect(exported.bytes[0x3523]).toBe(gen1MainChecksum(exported.bytes));
    expectOnlyRangesChanged(raw, exported.bytes, [
      [0x25c9, 0x25c9 + 2 + 20 * 2],
      [0x3523, 0x3524],
    ]);

    // Writer rejects the 21/20 state (Potion unedited at 70 + Antidote 1) without mutating snapshot bytes
    const rawBefore = snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(snap, {
        bagEdits: [
          { pocketId: "items", itemId: POTION, count: 70 },
          { pocketId: "items", itemId: NEW_ITEM, count: 1 },
        ],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(snap.rawBytes)).toEqual(Array.from(rawBefore));

    // Downward variant: 70 -> 75, add Antidote 1 (20/20), then try lowering 75 -> 70: steps to 69 (never admits 70)
    const draftAfter75: Record<number, number> = { ...draft, [POTION]: 75, [NEW_ITEM]: 1 };
    expect(getMaxEditableBagItemTotal(pocket, draftAfter75, POTION)).toBe(99);
    const clampedDown = clampEditableBagItemTotal(pocket, draftAfter75, POTION, 70, 0);
    expect(clampedDown).toBe(69);
    expect(canPocketFitBagDraft(pocket, { ...draftAfter75, [POTION]: clampedDown })).toBe(true);
  });

  it("Anomalous bag slots (zero quantity or unrepresentable entries): refuse editing that pocket without touching bytes, mark read-only, keep sibling pockets editable", () => {
    // 1. Gen 1 Red: valid item ID with quantity 0 (and interior 0x00 before count)
    const POTION_G1 = 0x14;
    const ANTIDOTE_G1 = 0x0b;
    const redZeroQty = writeGen1BagDirectly(buildGen1YellowSaveWithFooter(), [
      [POTION_G1, 5],
      [ANTIDOTE_G1, 0],
    ]);
    const redSnap = inspectSaveBufferForEditor(redZeroQty, "red.sav");
    expect(redSnap.bag.supported).toBe(true);
    expect(redSnap.bag.pockets[0].readOnlyReason).toBeTruthy();
    expect(redSnap.bag.pockets[0].canInsertNew).toBe(false);
    const redBefore = redSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(redSnap, {
        bagEdits: [{ pocketId: "items", itemId: POTION_G1, count: 12 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(redSnap.rawBytes)).toEqual(Array.from(redBefore));

    const redInteriorZero = writeGen1BagDirectly(buildGen1YellowSaveWithFooter(), [
      [POTION_G1, 5],
      [0x00, 1],
      [ANTIDOTE_G1, 3],
    ]);
    const redInteriorSnap = inspectSaveBufferForEditor(redInteriorZero, "red.sav");
    expect(redInteriorSnap.bag.pockets[0].readOnlyReason).toBeTruthy();
    expect(() =>
      applySaveEdits(redInteriorSnap, {
        bagEdits: [{ pocketId: "items", itemId: POTION_G1, count: 12 }],
      }),
    ).toThrow(SaveParseError);

    // 2. Gen 2 Crystal: zero-quantity slot in Items marks Items read-only, while Balls stays editable
    const g2Items = getSlugToItemIdMap(2);
    const POTION_G2 = g2Items["potion"];
    const ANTIDOTE_G2 = g2Items["antidote"];
    const POKE_BALL_G2 = g2Items["poke-ball"];
    const crystal = new Uint8Array(buildGen2CrystalSaveWithEgg());
    const crystalView = new DataView(crystal.buffer);
    crystal.set([2, POTION_G2, 5, ANTIDOTE_G2, 0, 0xff], 0x2420);
    crystal.set([1, POKE_BALL_G2, 3, 0xff], 0x2465);
    // Mirror primary to backup so initial checksums match
    crystal.copyWithin(0x1209, 0x2009, 0x2009 + 0xb7a);
    const crystalSum = gen2CrystalChecksum(crystal);
    crystalView.setUint16(0x2d0d, crystalSum, true);
    crystalView.setUint16(0x1f0d, crystalSum, true);

    const crystalSnap = inspectSaveBufferForEditor(crystal, "crystal.sav");
    const crystalItemsPocket = crystalSnap.bag.pockets.find((p) => p.id === "items")!;
    const crystalBallsPocket = crystalSnap.bag.pockets.find((p) => p.id === "balls")!;
    expect(crystalItemsPocket.readOnlyReason).toBeTruthy();
    expect(crystalItemsPocket.canInsertNew).toBe(false);
    expect(crystalBallsPocket.readOnlyReason).toBeUndefined();
    expect(crystalBallsPocket.canInsertNew).toBe(true);

    const crystalBefore = crystalSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(crystalSnap, {
        bagEdits: [{ pocketId: "items", itemId: POTION_G2, count: 10 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(crystalSnap.rawBytes)).toEqual(Array.from(crystalBefore));

    // Editing the sibling Balls pocket succeeds and preserves the anomalous Items pocket bytes untouched
    const crystalBallsEdited = applySaveEdits(crystalSnap, {
      bagEdits: [{ pocketId: "balls", itemId: POKE_BALL_G2, count: 12 }],
    });
    expect(Array.from(crystalBallsEdited.bytes.subarray(0x2420, 0x2426))).toEqual([
      2, POTION_G2, 5, ANTIDOTE_G2, 0, 0xff,
    ]);
    expect(readGen12RawPocket(crystalBallsEdited.bytes, 0x2465, 12).slots).toEqual([[POKE_BALL_G2, 12]]);
    const cOutView = new DataView(
      crystalBallsEdited.bytes.buffer,
      crystalBallsEdited.bytes.byteOffset,
      crystalBallsEdited.bytes.byteLength,
    );
    const expectedCrystalSum = gen2CrystalChecksum(crystalBallsEdited.bytes);
    expect(cOutView.getUint16(0x2d0d, true)).toBe(expectedCrystalSum);
    expect(cOutView.getUint16(0x1f0d, true)).toBe(expectedCrystalSum);
    expectOnlyRangesChanged(crystal, crystalBallsEdited.bytes, [
      [0x2465, 0x2465 + 2 + 12 * 2],
      [0x1209 + (0x2465 - 0x2009), 0x1209 + (0x2465 - 0x2009) + 2 + 12 * 2],
      [0x2d0d, 0x2d0f],
      [0x1f0d, 0x1f0f],
    ]);

    // 3. Gen 3 Emerald: zero-quantity slot in Items marks Items read-only; Poké Balls stays editable
    const em = buildGen3VariantWithBag({
      variant: "emerald",
      secKey: 0x13579bdf,
      items: [[13, 5], [14, 0]],
      balls: [[4, 3]],
    });
    const emSnap = inspectSaveBufferForEditor(em.bytes, "emerald.sav");
    expect(emSnap.bag.pockets.find((p) => p.id === "items")?.readOnlyReason).toBeTruthy();
    expect(emSnap.bag.pockets.find((p) => p.id === "balls")?.readOnlyReason).toBeUndefined();
    const emBefore = emSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(emSnap, { bagEdits: [{ pocketId: "items", itemId: 13, count: 10 }] }),
    ).toThrow(SaveParseError);
    expect(Array.from(emSnap.rawBytes)).toEqual(Array.from(emBefore));

    const emBallsEdited = applySaveEdits(emSnap, {
      bagEdits: [{ pocketId: "balls", itemId: 4, count: 15 }],
    });
    const emBallsRaw = readGen3RawPocket(
      emBallsEdited.bytes,
      em.pockets.balls.offset,
      em.pockets.balls.capacity,
      em.secKey16,
    );
    expect(emBallsRaw.occupied).toEqual([[4, 15]]);
    expect(emBallsRaw.section1ChecksumValid).toBe(true);
    expectOnlyRangesChanged(em.bytes, emBallsEdited.bytes, [
      [0x1000 + em.pockets.balls.offset, 0x1000 + em.pockets.balls.offset + em.pockets.balls.capacity * 4],
      [0x1000 + 0xff6, 0x1000 + 0xff8],
    ]);

    // 4. Gen 4 Platinum: zero-quantity item in Medicine and item #0 with qty 7 in Berries; Poké Balls stays editable
    const pt = new Uint8Array(buildGen4PlatinumDsv());
    const ptView = new DataView(pt.buffer);
    const ptMedOff = 0x0630 + 0x051c;
    const ptBerryOff = 0x0630 + 0x05bc;
    const ptBallOff = 0x0630 + 0x06bc;
    ptView.setUint16(ptMedOff, 17, true);
    ptView.setUint16(ptMedOff + 2, 5, true);
    ptView.setUint16(ptMedOff + 4, 18, true);
    ptView.setUint16(ptMedOff + 6, 0, true); // anomalous qty 0
    ptView.setUint16(ptBerryOff, 0, true);
    ptView.setUint16(ptBerryOff + 2, 7, true); // anomalous item #0 with qty 7
    ptView.setUint16(ptBallOff, 4, true);
    ptView.setUint16(ptBallOff + 2, 3, true);
    ptView.setUint16(0xcf2c - 2, crc16Ccitt(pt, 0, 0xcf2c - 20), true);

    const ptSnap = inspectSaveBufferForEditor(pt, "platinum.dsv");
    expect(ptSnap.bag.pockets.find((p) => p.id === "medicine")?.readOnlyReason).toBeTruthy();
    expect(ptSnap.bag.pockets.find((p) => p.id === "berries")?.readOnlyReason).toBeTruthy();
    expect(ptSnap.bag.pockets.find((p) => p.id === "balls")?.readOnlyReason).toBeUndefined();
    const ptBefore = ptSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(ptSnap, { bagEdits: [{ pocketId: "medicine", itemId: 17, count: 9 }] }),
    ).toThrow(SaveParseError);
    expect(() =>
      applySaveEdits(ptSnap, { bagEdits: [{ pocketId: "berries", itemId: 149, count: 2 }] }),
    ).toThrow(SaveParseError);
    expect(Array.from(ptSnap.rawBytes)).toEqual(Array.from(ptBefore));

    const ptBallsEdited = applySaveEdits(ptSnap, {
      bagEdits: [{ pocketId: "balls", itemId: 4, count: 20 }],
    });
    const ptOutView = new DataView(
      ptBallsEdited.bytes.buffer,
      ptBallsEdited.bytes.byteOffset,
      ptBallsEdited.bytes.byteLength,
    );
    expect(ptOutView.getUint16(ptBallOff + 2, true)).toBe(20);
    expect(ptOutView.getUint16(0xcf2c - 2, true)).toBe(crc16Ccitt(ptBallsEdited.bytes, 0, 0xcf2c - 20));
    expectOnlyRangesChanged(pt, ptBallsEdited.bytes, [
      [ptBallOff, ptBallOff + 15 * 4],
      [0xcf2c - 2, 0xcf2c],
    ]);
  });

  it("Gen 1–2 no-op edits leave bytes untouched (including Crystal saves with valid diverging primary and backup copies)", () => {
    const g2Items = getSlugToItemIdMap(2);
    const POTION = g2Items["potion"];
    const ANTIDOTE = g2Items["antidote"];

    // Build Crystal save where primary (0x2009..0x2B82) and backup (0x1209..0x1D82) differ,
    // each with its own valid 16-bit checksum (0x2D0D vs 0x1F0D).
    const crystal = new Uint8Array(buildGen2CrystalSaveWithEgg());
    const view = new DataView(crystal.buffer);
    crystal.set([3, POTION, 99, ANTIDOTE, 5, POTION, 51, 0xff], 0x2420);
    // Copy primary to backup, then give backup a different (older) money value so primary != backup
    crystal.copyWithin(0x1209, 0x2009, 0x2009 + 0xb7a);
    const backupMoneyOff = 0x1209 + (0x23dc - 0x2009);
    crystal.set([0x00, 0x10, 0x00], backupMoneyOff); // backup holds ¥4096 while primary holds ¥12500

    const sumBytes = (start: number, endExclusive: number) => {
      let s = 0;
      for (let i = start; i < endExclusive; i += 1) s = (s + crystal[i]) & 0xffff;
      return s;
    };
    const primarySum = sumBytes(0x2009, 0x2009 + 0xb7a);
    const backupSum = sumBytes(0x1209, 0x1209 + 0xb7a);
    expect(backupSum).not.toBe(primarySum);
    view.setUint16(0x2d0d, primarySum, true);
    view.setUint16(0x1f0d, backupSum, true);

    const snap = inspectSaveBufferForEditor(crystal, "crystal.sav");

    // Empty patch, no-op bag edit (150 -> 150), and no-op trainer edit must leave EVERY byte untouched
    for (const patch of [
      {},
      { bagEdits: [{ pocketId: "items", itemId: POTION, count: 150 }] },
      { trainerEdit: { money: 12500, coins: 1000 } },
    ]) {
      const res = applySaveEdits(snap, patch);
      expect(res.checksums).toEqual([]);
      expect(Array.from(res.bytes)).toEqual(Array.from(crystal));
      const outView = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
      expect(outView.getUint16(0x2d0d, true)).toBe(primarySum);
      expect(outView.getUint16(0x1f0d, true)).toBe(backupSum);
      expect(Array.from(res.bytes.subarray(backupMoneyOff, backupMoneyOff + 3))).toEqual([0x00, 0x10, 0x00]);
    }

    // Gen 1 Yellow no-op bag edit leaves every byte untouched and emits no checksum changes
    const g1 = writeGen1BagDirectly(buildGen1YellowSaveWithFooter(), [
      [0x14, 99],
      [0x0b, 5],
      [0x14, 51],
    ]);
    const g1Snap = inspectSaveBufferForEditor(g1, "yellow.sav");
    const g1Noop = applySaveEdits(g1Snap, {
      bagEdits: [{ pocketId: "items", itemId: 0x14, count: 150 }],
    });
    expect(g1Noop.checksums).toEqual([]);
    expect(Array.from(g1Noop.bytes)).toEqual(Array.from(g1));
  });

  it("Gen 1–2 count-0 bag pockets require 0xFF at offset+1: refuse anomalous [0, 18, 4, 255], keep sibling pocket editable, and allow stale bytes after a valid 0xFF", () => {
    const g2Items = getSlugToItemIdMap(2);
    const POTION_G2 = g2Items["potion"]; // 18
    const POKE_BALL_G2 = g2Items["poke-ball"];
    expect(POTION_G2).toBe(18);

    // 1. Crystal: Items pocket = [0, 18, 4, 255] (count 0, but Potion x4 sits before 0xFF)
    const crystal = new Uint8Array(buildGen2CrystalSaveWithEgg());
    const cView = new DataView(crystal.buffer);
    crystal.set([0, 18, 4, 255], 0x2420);
    crystal.set([1, POKE_BALL_G2, 3, 0xff], 0x2465);
    crystal.copyWithin(0x1209, 0x2009, 0x2009 + 0xb7a);
    const initSum = gen2CrystalChecksum(crystal);
    cView.setUint16(0x2d0d, initSum, true);
    cView.setUint16(0x1f0d, initSum, true);

    const crystalSnap = inspectSaveBufferForEditor(crystal, "crystal.sav");
    const itemsPocket = crystalSnap.bag.pockets.find((p) => p.id === "items")!;
    const ballsPocket = crystalSnap.bag.pockets.find((p) => p.id === "balls")!;
    expect(itemsPocket.readOnlyReason).toMatch(/0xFF terminator/i);
    expect(itemsPocket.canInsertNew).toBe(false);
    expect(ballsPocket.readOnlyReason).toBeUndefined();
    expect(ballsPocket.canInsertNew).toBe(true);

    const rawBefore = crystalSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(crystalSnap, {
        bagEdits: [{ pocketId: "items", itemId: g2Items["antidote"], count: 5 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(crystalSnap.rawBytes)).toEqual(Array.from(rawBefore));

    // Sibling Balls pocket remains editable while anomalous Items bytes stay byte-identical
    const ballsEdited = applySaveEdits(crystalSnap, {
      bagEdits: [{ pocketId: "balls", itemId: POKE_BALL_G2, count: 10 }],
    });
    expect(Array.from(ballsEdited.bytes.subarray(0x2420, 0x2424))).toEqual([0, 18, 4, 255]);
    const ballsRaw = readGen12RawPocket(ballsEdited.bytes, 0x2465, 12);
    expect(ballsRaw.count).toBe(1);
    expect(ballsRaw.slots).toEqual([[POKE_BALL_G2, 10]]);
    expect(ballsRaw.terminator).toBe(0xff);
    expect(ballsRaw.trailingBytes.every((b) => b === 0)).toBe(true);
    const outView = new DataView(ballsEdited.bytes.buffer, ballsEdited.bytes.byteOffset, ballsEdited.bytes.byteLength);
    const expectedSum = gen2CrystalChecksum(ballsEdited.bytes);
    expect(outView.getUint16(0x2d0d, true)).toBe(expectedSum);
    expect(outView.getUint16(0x1f0d, true)).toBe(expectedSum);
    expectOnlyRangesChanged(crystal, ballsEdited.bytes, [
      [0x2465, 0x2465 + 2 + 12 * 2],
      [0x1209 + (0x2465 - 0x2009), 0x1209 + (0x2465 - 0x2009) + 2 + 12 * 2],
      [0x2d0d, 0x2d0f],
      [0x1f0d, 0x1f0f],
    ]);

    // 2. Gen 1 Yellow: bag pocket = [0, 0x14, 4, 0xff] is also read-only and refused by writer
    const yellow = new Uint8Array(buildGen1YellowSaveWithFooter());
    yellow.fill(0, 0x25c9, 0x25c9 + 2 + 20 * 2);
    yellow.set([0, 0x14, 4, 0xff], 0x25c9);
    yellow[0x3523] = gen1MainChecksum(yellow);
    const yellowSnap = inspectSaveBufferForEditor(yellow, "yellow.sav");
    expect(yellowSnap.bag.pockets[0].readOnlyReason).toMatch(/0xFF terminator/i);
    expect(yellowSnap.bag.pockets[0].canInsertNew).toBe(false);
    const yellowBefore = yellowSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(yellowSnap, {
        bagEdits: [{ pocketId: "items", itemId: 0x0b, count: 3 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(yellowSnap.rawBytes)).toEqual(Array.from(yellowBefore));

    // 3. Healthy empty Crystal pocket [0, 0xff, 18, 4, 0xff] (stale bytes AFTER valid 0xFF) stays editable
    const healthyStale = new Uint8Array(buildGen2CrystalSaveWithEgg());
    const hsView = new DataView(healthyStale.buffer);
    healthyStale.set([0, 0xff, 18, 4, 0xff], 0x2420);
    healthyStale.copyWithin(0x1209, 0x2009, 0x2009 + 0xb7a);
    const hsInitSum = gen2CrystalChecksum(healthyStale);
    hsView.setUint16(0x2d0d, hsInitSum, true);
    hsView.setUint16(0x1f0d, hsInitSum, true);

    const hsSnap = inspectSaveBufferForEditor(healthyStale, "crystal.sav");
    expect(hsSnap.bag.pockets.find((p) => p.id === "items")?.readOnlyReason).toBeUndefined();
    expect(hsSnap.bag.pockets.find((p) => p.id === "items")?.canInsertNew).toBe(true);
    const hsEdited = applySaveEdits(hsSnap, {
      bagEdits: [{ pocketId: "items", itemId: POTION_G2, count: 7 }],
    });
    const hsItemsRaw = readGen12RawPocket(hsEdited.bytes, 0x2420, 20);
    expect(hsItemsRaw.count).toBe(1);
    expect(hsItemsRaw.slots).toEqual([[POTION_G2, 7]]);
    expect(hsItemsRaw.terminator).toBe(0xff);
    expect(hsItemsRaw.trailingBytes.every((b) => b === 0)).toBe(true);
    const hsOutView = new DataView(hsEdited.bytes.buffer, hsEdited.bytes.byteOffset, hsEdited.bytes.byteLength);
    const hsExpectedSum = gen2CrystalChecksum(hsEdited.bytes);
    expect(hsOutView.getUint16(0x2d0d, true)).toBe(hsExpectedSum);
    expect(hsOutView.getUint16(0x1f0d, true)).toBe(hsExpectedSum);
    expectOnlyRangesChanged(healthyStale, hsEdited.bytes, [
      [0x2420, 0x2420 + 2 + 20 * 2],
      [0x1209 + (0x2420 - 0x2009), 0x1209 + (0x2420 - 0x2009) + 2 + 20 * 2],
      [0x2d0d, 0x2d0f],
      [0x1f0d, 0x1f0f],
    ]);
  });

  it("Gen 6 ORAS: an item held in two positive stacks is read-only, but its neighbours stay editable in the UI helpers and the writer; fractional quantities are refused", () => {
    // Medicine: Potion x50, Antidote x5, Potion x30 (positive duplicate), Rare Candy x3.
    const g6 = new Uint8Array(GEN6_ORAS_SIZE);
    const g6View = new DataView(g6.buffer);
    const g6Bo = GEN6_ORAS_SIZE - 0x200;
    const setG6Crc = (id: number, off: number, len: number) => {
      g6View.setUint32(g6Bo + 0x14 + id * 8 + 0, len, true);
      g6View.setUint16(g6Bo + 0x14 + id * 8 + 4, id, true);
      g6View.setUint16(g6Bo + 0x14 + id * 8 + 6, crc16Ccitt(g6, off, len), true);
    };
    const medBase = 0x400 + 0x970;
    const seed: Array<[number, number]> = [[17, 50], [18, 5], [17, 30], [50, 3]];
    seed.forEach(([id, qty], i) => {
      g6View.setUint16(medBase + i * 4, id, true);
      g6View.setUint16(medBase + i * 4 + 2, qty, true);
    });
    g6View.setUint16(0x14000, 11111, true);
    g6View.setUint16(0x14002, 22222, true);
    g6[0x14004] = 26;
    encodeGen67String(g6View, 0x14048, "Brendan", 12);
    g6View.setUint32(0x04208, 1000, true);
    setG6Crc(0, 0x0000, 0x2c8);
    setG6Crc(1, 0x0400, 0xb90);
    setG6Crc(11, 0x04200, 0x130);
    setG6Crc(17, 0x14000, 0x170);
    setG6Crc(18, 0x14200, 0x61c);

    const snap = inspectSaveBufferForEditor(g6, "main");
    const pocket = snap.bag.pockets.find((p) => p.id === "medicine")!;
    expect(pocket.readOnlyReason).toBeUndefined();
    expect(pocket.items.map((i) => [i.itemId, i.count, Boolean(i.readOnlyReason)])).toEqual([
      [17, 80, true],
      [18, 5, false],
      [50, 3, false],
    ]);

    // The UI helpers must let the neighbours change (previously every control was pinned).
    const draft = { 17: 80, 18: 5, 50: 3 };
    expect(getMaxEditableBagItemTotal(pocket, draft, 18)).toBe(999);
    expect(clampEditableBagItemTotal(pocket, draft, 18, 9, 1)).toBe(9);
    expect(clampEditableBagItemTotal(pocket, draft, 50, 13, 1)).toBe(13);

    // The writer changes only the neighbour's quantity word and the block checksum.
    const out = applySaveEdits(snap, { bagEdits: [{ pocketId: "medicine", itemId: 18, count: 9 }] });
    const outView = new DataView(out.bytes.buffer, out.bytes.byteOffset, out.bytes.byteLength);
    expect(
      [0, 1, 2, 3].map((i) => [
        outView.getUint16(medBase + i * 4, true),
        outView.getUint16(medBase + i * 4 + 2, true),
      ]),
    ).toEqual([[17, 50], [18, 9], [17, 30], [50, 3]]);
    const crcOff = g6Bo + 0x14 + 1 * 8 + 6;
    const changed: number[] = [];
    for (let i = 0; i < g6.length; i += 1) if (out.bytes[i] !== g6[i]) changed.push(i);
    expect(changed.every((i) => i === medBase + 6 || i === crcOff || i === crcOff + 1)).toBe(true);
    expect(changed).toContain(medBase + 6);

    // Fractional quantities are refused rather than rounded, leaving the input untouched.
    const before = snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(snap, { bagEdits: [{ pocketId: "medicine", itemId: 18, count: 9.5 }] }),
    ).toThrow(SaveParseError);
    expect(Array.from(snap.rawBytes)).toEqual(Array.from(before));
  });

  it("refuses a fractional bag quantity in a re-packed pocket instead of rounding it", () => {
    expect(() =>
      rebuildPocketSlots(
        [{ itemId: 13, count: 10 }],
        new Map([[13, 20.4]]),
        { pocketLabel: "Items", capacity: 20, maxQty: 99, allowMultiStack: true },
      ),
    ).toThrow(SaveParseError);
  });

  it("Gen 6 ORAS & Gen 7 Ultra Sun: a zero-quantity duplicate slot marks the item read-only, refuses edits, keeps display unchanged, and allows single-slot neighbour edits in place", () => {
    // 1. Gen 6 ORAS: Medicine has Potion x50, Antidote x5, Potion x0 (zero-qty duplicate), Super Potion x0 (lone zero-qty)
    const g6 = new Uint8Array(GEN6_ORAS_SIZE);
    const g6View = new DataView(g6.buffer);
    const g6Bo = GEN6_ORAS_SIZE - 0x200;
    const setG6Crc = (id: number, off: number, len: number) => {
      g6View.setUint32(g6Bo + 0x14 + id * 8 + 0, len, true);
      g6View.setUint16(g6Bo + 0x14 + id * 8 + 4, id, true);
      g6View.setUint16(g6Bo + 0x14 + id * 8 + 6, crc16Ccitt(g6, off, len), true);
    };
    const medBase = 0x400 + 0x970;
    const g6Seed: Array<[number, number]> = [[17, 50], [18, 5], [17, 0], [26, 0]];
    g6Seed.forEach(([id, qty], i) => {
      g6View.setUint16(medBase + i * 4, id, true);
      g6View.setUint16(medBase + i * 4 + 2, qty, true);
    });
    g6View.setUint16(0x14000, 11111, true);
    g6View.setUint16(0x14002, 22222, true);
    g6[0x14004] = 26;
    encodeGen67String(g6View, 0x14048, "Brendan", 12);
    g6View.setUint32(0x04208, 1000, true);
    setG6Crc(0, 0x0000, 0x2c8);
    setG6Crc(1, 0x0400, 0xb90);
    setG6Crc(11, 0x04200, 0x130);
    setG6Crc(17, 0x14000, 0x170);
    setG6Crc(18, 0x14200, 0x61c);

    const g6Snap = inspectSaveBufferForEditor(g6, "main");
    const g6Pocket = g6Snap.bag.pockets.find((p) => p.id === "medicine")!;
    // Display unchanged: only positive-quantity slots appear (Super Potion x0 is NOT displayed)
    expect(g6Pocket.items.map((i) => [i.itemId, i.count, Boolean(i.readOnlyReason)])).toEqual([
      [17, 50, true],
      [18, 5, false],
    ]);
    expect(g6Pocket.items[0].readOnlyReason).toMatch(/2 duplicate slots/);
    // Neighbour Antidote remains editable in UI capacity helpers
    expect(getMaxEditableBagItemTotal(g6Pocket, { 17: 50, 18: 5 }, 18)).toBe(999);

    const g6Before = g6Snap.rawBytes.slice();
    for (const target of [60, 10, 0]) {
      expect(() =>
        applySaveEdits(g6Snap, {
          bagEdits: [
            { pocketId: "medicine", itemId: 18, count: 12 },
            { pocketId: "medicine", itemId: 17, count: target },
          ],
        }),
      ).toThrow(SaveParseError);
      expect(Array.from(g6Snap.rawBytes)).toEqual(Array.from(g6Before));
    }

    const g6Noop = applySaveEdits(g6Snap, {
      bagEdits: [{ pocketId: "medicine", itemId: 17, count: 50 }],
    });
    expect(Array.from(g6Noop.bytes)).toEqual(Array.from(g6));

    const g6Neigh = applySaveEdits(g6Snap, {
      bagEdits: [{ pocketId: "medicine", itemId: 18, count: 12 }],
    });
    const g6OutView = new DataView(g6Neigh.bytes.buffer, g6Neigh.bytes.byteOffset, g6Neigh.bytes.byteLength);
    expect([
      [g6OutView.getUint16(medBase + 0, true), g6OutView.getUint16(medBase + 2, true)],
      [g6OutView.getUint16(medBase + 4, true), g6OutView.getUint16(medBase + 6, true)],
      [g6OutView.getUint16(medBase + 8, true), g6OutView.getUint16(medBase + 10, true)],
      [g6OutView.getUint16(medBase + 12, true), g6OutView.getUint16(medBase + 14, true)],
    ]).toEqual([[17, 50], [18, 12], [17, 0], [26, 0]]);
    expect(g6OutView.getUint16(g6Bo + 0x14 + 1 * 8 + 6, true)).toBe(crc16Ccitt(g6Neigh.bytes, 0x0400, 0xb90));
    expectOnlyRangesChanged(g6, g6Neigh.bytes, [
      [medBase + 6, medBase + 8],
      [g6Bo + 0x14 + 1 * 8 + 6, g6Bo + 0x14 + 1 * 8 + 8],
    ]);

    // 2. Gen 7 Ultra Sun: Potion x40 + Antidote x5 + Potion x0 (zero-qty duplicate) + Super Potion x0
    const g7 = new Uint8Array(GEN7_USUM_SIZE);
    const g7View = new DataView(g7.buffer);
    const g7Bo = GEN7_USUM_SIZE - 0x200;
    const medStart = 0x0b74;
    const flagsDup0 = 0xabc00000 >>> 0;
    const flagsAntidote = 0x12300000 >>> 0;
    const flagsDupZero = 0xdef00000 >>> 0;
    g7View.setUint32(medStart + 0 * 4, (flagsDup0 | (40 << 10) | 17) >>> 0, true);
    g7View.setUint32(medStart + 1 * 4, (flagsAntidote | (5 << 10) | 18) >>> 0, true);
    g7View.setUint32(medStart + 2 * 4, (flagsDupZero | (0 << 10) | 17) >>> 0, true);
    g7View.setUint32(medStart + 3 * 4, ((0 << 10) | 26) >>> 0, true);
    g7View.setUint32(g7Bo + 0x14 + 0 * 8 + 0, 0x0e28, true);
    g7View.setUint16(g7Bo + 0x14 + 0 * 8 + 4, 0, true);
    g7View.setUint16(g7Bo + 0x14 + 0 * 8 + 6, crc16Invert(g7, 0x00000, 0x0e28), true);
    g7View.setUint16(0x01400, 33333, true);
    g7View.setUint16(0x01402, 44444, true);
    g7[0x01404] = 32;
    encodeGen67String(g7View, 0x01438, "Elio", 12);
    g7View.setUint32(0x04404, 42000, true);
    g7View.setUint16(g7Bo + 0x14 + 3 * 8 + 6, crc16Invert(g7, 0x01400, 0xc0), true);
    g7View.setUint16(g7Bo + 0x14 + 4 * 8 + 6, crc16Invert(g7, 0x01600, 0x61c), true);
    g7View.setUint16(g7Bo + 0x14 + 9 * 8 + 6, crc16Invert(g7, 0x04400, 0x1fc), true);

    const g7Snap = inspectSaveBufferForEditor(g7, "main");
    expect(g7Snap.bag.pockets.find((p) => p.id === "medicine")!.items.map((i) => [i.itemId, i.count, Boolean(i.readOnlyReason)])).toEqual([
      [17, 40, true],
      [18, 5, false],
    ]);

    const g7Before = g7Snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(g7Snap, {
        bagEdits: [{ pocketId: "medicine", itemId: 17, count: 45 }],
      }, { allowUnsignedGen7Copy: true }),
    ).toThrow(SaveParseError);
    expect(Array.from(g7Snap.rawBytes)).toEqual(Array.from(g7Before));

    const g7Neigh = applySaveEdits(g7Snap, {
      bagEdits: [{ pocketId: "medicine", itemId: 18, count: 9 }],
    }, { allowUnsignedGen7Copy: true });
    const g7OutView = new DataView(g7Neigh.bytes.buffer, g7Neigh.bytes.byteOffset, g7Neigh.bytes.byteLength);
    expect(g7OutView.getUint32(medStart + 0 * 4, true)).toBe((flagsDup0 | (40 << 10) | 17) >>> 0);
    expect(g7OutView.getUint32(medStart + 1 * 4, true)).toBe((flagsAntidote | (9 << 10) | 18) >>> 0);
    expect(g7OutView.getUint32(medStart + 2 * 4, true)).toBe((flagsDupZero | (0 << 10) | 17) >>> 0);
    expect(g7OutView.getUint32(medStart + 3 * 4, true)).toBe(26);
    expect(g7OutView.getUint16(g7Bo + 0x14 + 0 * 8 + 6, true)).toBe(crc16Invert(g7Neigh.bytes, 0x00000, 0x0e28));
    expectOnlyRangesChanged(g7, g7Neigh.bytes, [
      [medStart + 4, medStart + 8],
      [g7Bo + 0x14 + 0 * 8 + 6, g7Bo + 0x14 + 0 * 8 + 8],
    ]);
  });

  it("Single-stack pockets holding duplicate stacks (e.g. FireRed 600 + 600) are read-only and never collapse silently; over-cap requests throw SaveParseError across writers", () => {
    const POTION = 13;
    const ANTIDOTE = 14;
    const POKE_BALL = 4;

    // 1. Exact FireRed reproducer: single-stack pocket (cap 999) holding Potion twice as 600 + 600
    const frDup = buildGen3VariantWithBag({
      variant: "frlg",
      secKey: 0xcafebabe,
      items: [[POTION, 600], [ANTIDOTE, 5], [POTION, 600]],
      balls: [[POKE_BALL, 3]],
    });
    const frDupSnap = inspectSaveBufferForEditor(frDup.bytes, "firered.sav");
    const frItemsPocket = frDupSnap.bag.pockets.find((p) => p.id === "items")!;
    const frBallsPocket = frDupSnap.bag.pockets.find((p) => p.id === "balls")!;
    expect(frItemsPocket.allowMultiStack).toBe(false);
    expect(frItemsPocket.readOnlyReason).toMatch(/2 slots.*one stack per item/i);
    expect(frItemsPocket.canInsertNew).toBe(false);
    expect(frItemsPocket.items.map((i) => [i.itemId, i.count, i.stackCount, Boolean(i.readOnlyReason)])).toEqual([
      [POTION, 1200, 2, true],
      [ANTIDOTE, 5, 1, false],
    ]);
    expect(frBallsPocket.readOnlyReason).toBeUndefined();
    expect(frBallsPocket.canInsertNew).toBe(true);

    // Planner agrees with writer: any draft change on the read-only duplicate pocket does not fit
    expect(canPocketFitBagDraft(frItemsPocket, { [POTION]: 1199, [ANTIDOTE]: 5 })).toBe(false);
    expect(canPocketFitBagDraft(frItemsPocket, { [POTION]: 600, [ANTIDOTE]: 5 })).toBe(false);

    // Writer refuses asking for 1199 (previously silently dropped 201 items to write 999!), 600, 0, or neighbour edits
    const frBefore = frDupSnap.rawBytes.slice();
    for (const edit of [
      { pocketId: "items", itemId: POTION, count: 1199 },
      { pocketId: "items", itemId: POTION, count: 600 },
      { pocketId: "items", itemId: POTION, count: 0 },
      { pocketId: "items", itemId: ANTIDOTE, count: 12 },
    ]) {
      expect(() => applySaveEdits(frDupSnap, { bagEdits: [edit] })).toThrow(SaveParseError);
      expect(Array.from(frDupSnap.rawBytes)).toEqual(Array.from(frBefore));
    }

    // Sibling Poké Balls pocket remains editable and leaves duplicate Items slots + backup + footer byte-identical
    const frBallsEdited = applySaveEdits(frDupSnap, {
      bagEdits: [{ pocketId: "balls", itemId: POKE_BALL, count: 25 }],
    });
    const frItemsAfter = readGen3RawPocket(
      frBallsEdited.bytes,
      frDup.pockets.items.offset,
      frDup.pockets.items.capacity,
      frDup.secKey16,
    );
    const frBallsAfter = readGen3RawPocket(
      frBallsEdited.bytes,
      frDup.pockets.balls.offset,
      frDup.pockets.balls.capacity,
      frDup.secKey16,
    );
    expect(frItemsAfter.occupied).toEqual([[POTION, 600], [ANTIDOTE, 5], [POTION, 600]]);
    expect(frBallsAfter.occupied).toEqual([[POKE_BALL, 25]]);
    expect(frBallsAfter.emptyRawQtys).toHaveLength(frDup.pockets.balls.capacity - 1);
    expect(frBallsAfter.emptyRawQtys.every((q) => q === frDup.secKey16)).toBe(true);
    expect(frBallsAfter.section1ChecksumValid).toBe(true);
    expectOnlyRangesChanged(frDup.bytes, frBallsEdited.bytes, [
      [0x1000 + frDup.pockets.balls.offset, 0x1000 + frDup.pockets.balls.offset + frDup.pockets.balls.capacity * 4],
      [0x1000 + 0xff6, 0x1000 + 0xff8],
    ]);

    // 2. Direct planner/splitter and writer cap rejection (never silently clamps above maxQty)
    expect(() =>
      rebuildPocketSlots([{ itemId: POTION, count: 600 }, { itemId: POTION, count: 600 }], new Map([[POTION, 1199]]), {
        pocketLabel: "Items",
        capacity: 42,
        maxQty: 999,
        allowMultiStack: false,
      }),
    ).toThrow(SaveParseError);
    expect(() =>
      rebuildPocketSlots([{ itemId: POTION, count: 999 }], new Map([[POTION, 1000]]), {
        pocketLabel: "Items",
        capacity: 42,
        maxQty: 999,
        allowMultiStack: false,
      }),
    ).toThrow(SaveParseError);
    expect(() => splitBagItemQuantity(1000, 999, false)).toThrow(SaveParseError);

    // Healthy single-stack FireRed pocket: UI clamps 1000 -> 999, canPocketFitBagDraft(1000) is false, writer rejects 1000
    const frHealthy = buildGen3VariantWithBag({
      variant: "frlg",
      secKey: 0x2468ace0,
      items: [[POTION, 10]],
    });
    const frHealthySnap = inspectSaveBufferForEditor(frHealthy.bytes, "firered.sav");
    const frHealthyItems = frHealthySnap.bag.pockets[0];
    expect(canPocketFitBagDraft(frHealthyItems, { [POTION]: 1000 })).toBe(false);
    expect(clampEditableBagItemTotal(frHealthyItems, { [POTION]: 10 }, POTION, 1000, 0)).toBe(999);
    const frHealthyBefore = frHealthySnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(frHealthySnap, {
        bagEdits: [{ pocketId: "items", itemId: POTION, count: 1000 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(frHealthySnap.rawBytes)).toEqual(Array.from(frHealthyBefore));

    // Gen 4 Platinum TMs (maxQty 99): rejects 100, accepts 99 with exact CRC
    const pt = new Uint8Array(buildGen4PlatinumDsv());
    const ptView = new DataView(pt.buffer);
    const ptTmOff = 0x0630 + 0x035c;
    ptView.setUint16(ptTmOff, 328, true);
    ptView.setUint16(ptTmOff + 2, 10, true);
    ptView.setUint16(0xcf2c - 2, crc16Ccitt(pt, 0, 0xcf2c - 20), true);
    const ptSnap = inspectSaveBufferForEditor(pt, "platinum.dsv");
    const ptBefore = ptSnap.rawBytes.slice();
    expect(() =>
      applySaveEdits(ptSnap, {
        bagEdits: [{ pocketId: "tms", itemId: 328, count: 100 }],
      }),
    ).toThrow(SaveParseError);
    expect(Array.from(ptSnap.rawBytes)).toEqual(Array.from(ptBefore));
    const ptTmOk = applySaveEdits(ptSnap, {
      bagEdits: [{ pocketId: "tms", itemId: 328, count: 99 }],
    });
    const ptTmView = new DataView(ptTmOk.bytes.buffer, ptTmOk.bytes.byteOffset, ptTmOk.bytes.byteLength);
    expect(ptTmView.getUint16(ptTmOff + 2, true)).toBe(99);
    expect(ptTmView.getUint16(0xcf2c - 2, true)).toBe(crc16Ccitt(ptTmOk.bytes, 0, 0xcf2c - 20));
    expectOnlyRangesChanged(pt, ptTmOk.bytes, [
      [ptTmOff, ptTmOff + 100 * 4],
      [0xcf2c - 2, 0xcf2c],
    ]);

    // Gen 6 ORAS & Gen 7 Ultra Sun: reject quantities > 999 (and < 1) instead of silently clamping
    const g6 = new Uint8Array(GEN6_ORAS_SIZE);
    const g6View = new DataView(g6.buffer);
    const g6Bo = GEN6_ORAS_SIZE - 0x200;
    const setG6Crc = (id: number, off: number, len: number) => {
      g6View.setUint32(g6Bo + 0x14 + id * 8 + 0, len, true);
      g6View.setUint16(g6Bo + 0x14 + id * 8 + 4, id, true);
      g6View.setUint16(g6Bo + 0x14 + id * 8 + 6, crc16Ccitt(g6, off, len), true);
    };
    const g6MedOff = 0x400 + 0x970;
    g6View.setUint16(g6MedOff, 17, true);
    g6View.setUint16(g6MedOff + 2, 5, true);
    g6View.setUint16(0x14000, 11111, true);
    g6View.setUint16(0x14002, 22222, true);
    g6[0x14004] = 26;
    encodeGen67String(g6View, 0x14048, "Brendan", 12);
    g6View.setUint32(0x04208, 1000, true);
    setG6Crc(0, 0x0000, 0x2c8);
    setG6Crc(1, 0x0400, 0xb90);
    setG6Crc(11, 0x04200, 0x130);
    setG6Crc(17, 0x14000, 0x170);
    setG6Crc(18, 0x14200, 0x61c);

    const g6Snap = inspectSaveBufferForEditor(g6, "main");
    const g6Before = g6Snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(g6Snap, { bagEdits: [{ pocketId: "medicine", itemId: 17, count: 1000 }] }),
    ).toThrow(SaveParseError);
    expect(Array.from(g6Snap.rawBytes)).toEqual(Array.from(g6Before));
    const g6Ok = applySaveEdits(g6Snap, { bagEdits: [{ pocketId: "medicine", itemId: 17, count: 999 }] });
    const g6OkView = new DataView(g6Ok.bytes.buffer, g6Ok.bytes.byteOffset, g6Ok.bytes.byteLength);
    expect(g6OkView.getUint16(g6MedOff + 2, true)).toBe(999);
    expect(g6OkView.getUint16(g6Bo + 0x14 + 1 * 8 + 6, true)).toBe(crc16Ccitt(g6Ok.bytes, 0x0400, 0xb90));
    expectOnlyRangesChanged(g6, g6Ok.bytes, [
      [g6MedOff + 2, g6MedOff + 4],
      [g6Bo + 0x14 + 1 * 8 + 6, g6Bo + 0x14 + 1 * 8 + 8],
    ]);

    const g7 = new Uint8Array(GEN7_USUM_SIZE);
    const g7View = new DataView(g7.buffer);
    const g7Bo = GEN7_USUM_SIZE - 0x200;
    const g7MedOff = 0x0b74;
    const g7Flags = 0x12300000 >>> 0;
    g7View.setUint32(g7MedOff, (g7Flags | (5 << 10) | 17) >>> 0, true);
    g7View.setUint32(g7Bo + 0x14 + 0 * 8 + 0, 0x0e28, true);
    g7View.setUint16(g7Bo + 0x14 + 0 * 8 + 4, 0, true);
    g7View.setUint16(g7Bo + 0x14 + 0 * 8 + 6, crc16Invert(g7, 0x00000, 0x0e28), true);
    g7View.setUint16(0x01400, 33333, true);
    g7View.setUint16(0x01402, 44444, true);
    g7[0x01404] = 32;
    encodeGen67String(g7View, 0x01438, "Elio", 12);
    g7View.setUint32(0x04404, 42000, true);
    g7View.setUint16(g7Bo + 0x14 + 3 * 8 + 6, crc16Invert(g7, 0x01400, 0xc0), true);
    g7View.setUint16(g7Bo + 0x14 + 4 * 8 + 6, crc16Invert(g7, 0x01600, 0x61c), true);
    g7View.setUint16(g7Bo + 0x14 + 9 * 8 + 6, crc16Invert(g7, 0x04400, 0x1fc), true);
    const g7Snap = inspectSaveBufferForEditor(g7, "main");
    const g7Before = g7Snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(g7Snap, {
        bagEdits: [{ pocketId: "medicine", itemId: 17, count: 1000 }],
      }, { allowUnsignedGen7Copy: true }),
    ).toThrow(SaveParseError);
    expect(Array.from(g7Snap.rawBytes)).toEqual(Array.from(g7Before));
    const g7Ok = applySaveEdits(g7Snap, {
      bagEdits: [{ pocketId: "medicine", itemId: 17, count: 999 }],
    }, { allowUnsignedGen7Copy: true });
    const g7OkView = new DataView(g7Ok.bytes.buffer, g7Ok.bytes.byteOffset, g7Ok.bytes.byteLength);
    expect(g7OkView.getUint32(g7MedOff, true)).toBe((g7Flags | (999 << 10) | 17) >>> 0);
    expect(g7OkView.getUint16(g7Bo + 0x14 + 0 * 8 + 6, true)).toBe(crc16Invert(g7Ok.bytes, 0x00000, 0x0e28));
    expectOnlyRangesChanged(g7, g7Ok.bytes, [
      [g7MedOff, g7MedOff + 4],
      [g7Bo + 0x14 + 0 * 8 + 6, g7Bo + 0x14 + 0 * 8 + 8],
    ]);
  });

  it("Gen 6 ORAS & Gen 7 Ultra Sun: inserts new Rare Candies into empty/populated pouches, compacts on removal preserving Gen 7 flags, and rejects inserts into full pouches", () => {
    // 1. Fresh Gen 6 Alpha Sapphire save with empty Medicine pouch
    const asBytes = new Uint8Array(GEN6_ORAS_SIZE);
    const asView = new DataView(asBytes.buffer);
    const asBo = GEN6_ORAS_SIZE - 0x200;
    const setAsCrc = (id: number, off: number, len: number) => {
      asView.setUint32(asBo + 0x14 + id * 8 + 0, len, true);
      asView.setUint16(asBo + 0x14 + id * 8 + 4, id, true);
      asView.setUint16(asBo + 0x14 + id * 8 + 6, crc16Ccitt(asBytes, off, len), true);
    };
    asView.setUint16(0x14000, 11111, true);
    asView.setUint16(0x14002, 22222, true);
    asBytes[0x14004] = 26; // Alpha Sapphire
    encodeGen67String(asView, 0x14048, "May", 12);
    setAsCrc(0, 0x0000, 0x2c8);
    setAsCrc(1, 0x0400, 0xb90);
    setAsCrc(11, 0x04200, 0x130);
    setAsCrc(17, 0x14000, 0x170);
    setAsCrc(18, 0x14200, 0x61c);

    const asSnap = inspectSaveBufferForEditor(asBytes, "main");
    expect(asSnap.bag.pockets.map((p) => [p.id, p.capacity, p.canInsertNew])).toEqual([
      ["items", 400, true],
      ["medicine", 64, true],
      ["berries", 72, true],
    ]);
    const asAdded = applySaveEdits(asSnap, {
      bagEdits: [
        { pocketId: "medicine", itemId: 50, count: 99 }, // Rare Candy
        { pocketId: "items", itemId: 77, count: 99 }, // Max Repel
        { pocketId: "berries", itemId: 169, count: 50 }, // Pomeg Berry
      ],
    });
    const asOutView = new DataView(asAdded.bytes.buffer, asAdded.bytes.byteOffset, asAdded.bytes.byteLength);
    expect([asOutView.getUint16(0x400 + 0x970, true), asOutView.getUint16(0x400 + 0x972, true)]).toEqual([50, 99]);
    expect([asOutView.getUint16(0x400 + 0x000, true), asOutView.getUint16(0x400 + 0x002, true)]).toEqual([77, 99]);
    expect([asOutView.getUint16(0x400 + 0xa70, true), asOutView.getUint16(0x400 + 0xa72, true)]).toEqual([169, 50]);
    expect(asOutView.getUint16(asBo + 0x14 + 1 * 8 + 6, true)).toBe(crc16Ccitt(asAdded.bytes, 0x0400, 0xb90));

    // 2. Gen 7 Ultra Sun: remove first slot in Medicine and verify second slot shifts left with its upper 12 flag bits intact
    const usBytes = new Uint8Array(GEN7_USUM_SIZE);
    const usView = new DataView(usBytes.buffer);
    const usBo = GEN7_USUM_SIZE - 0x200;
    const medOff = 0x0b74;
    const candyFlags = 0x40400000 >>> 0;
    usView.setUint32(medOff + 0, ((3 << 10) | 17) >>> 0, true); // Potion x3
    usView.setUint32(medOff + 4, (candyFlags | (6 << 10) | 50) >>> 0, true); // Rare Candy x6 with upper flags
    usView.setUint32(usBo + 0x14 + 0 * 8 + 0, 0x0e28, true);
    usView.setUint16(usBo + 0x14 + 0 * 8 + 4, 0, true);
    usView.setUint16(usBo + 0x14 + 0 * 8 + 6, crc16Invert(usBytes, 0x00000, 0x0e28), true);
    usView.setUint16(0x01400, 33333, true);
    usView.setUint16(0x01402, 44444, true);
    usBytes[0x01404] = 32;
    encodeGen67String(usView, 0x01438, "Elio", 12);
    usView.setUint16(usBo + 0x14 + 3 * 8 + 6, crc16Invert(usBytes, 0x01400, 0xc0), true);
    usView.setUint16(usBo + 0x14 + 4 * 8 + 6, crc16Invert(usBytes, 0x01600, 0x61c), true);
    usView.setUint16(usBo + 0x14 + 9 * 8 + 6, crc16Invert(usBytes, 0x04400, 0x1fc), true);

    const usSnap = inspectSaveBufferForEditor(usBytes, "main");
    const usCompacted = applySaveEdits(usSnap, {
      bagEdits: [
        { pocketId: "medicine", itemId: 17, count: 0 }, // Remove Potion
        { pocketId: "medicine", itemId: 23, count: 10 }, // Insert Full Restore
      ],
    }, { allowUnsignedGen7Copy: true });
    const usOutView = new DataView(usCompacted.bytes.buffer, usCompacted.bytes.byteOffset, usCompacted.bytes.byteLength);
    expect(usOutView.getUint32(medOff + 0, true)).toBe((candyFlags | (6 << 10) | 50) >>> 0);
    expect(usOutView.getUint32(medOff + 4, true)).toBe(((10 << 10) | 23) >>> 0);
    expect(usOutView.getUint32(medOff + 8, true)).toBe(0);
    expect(usOutView.getUint16(usBo + 0x14 + 0 * 8 + 6, true)).toBe(crc16Invert(usCompacted.bytes, 0x00000, 0x0e28));
  });
});

describe("Edge Cap EXP edging and +50 quick-inject round-trip verification (Gen 1–7)", () => {
  it("computes exact edgeExpForLevel across all growth rates including cap = 100 boundary", () => {
    const rates = ["fast", "medium", "medium-slow", "medium slow", "slow", "erratic", "fluctuating"];
    for (const rate of rates) {
      for (let cap = 1; cap < 100; cap += 1) {
        const edged = edgeExpForLevel(cap, rate);
        expect(edged).toBe(expForLevel(cap + 1, rate) - 1);
        expect(edged).toBeGreaterThanOrEqual(expForLevel(cap, rate));
        expect(levelFromExp(edged, rate)).toBe(cap);
      }
      expect(edgeExpForLevel(100, rate)).toBe(expForLevel(100, rate));
      expect(edgeExpForLevel(120, rate)).toBe(expForLevel(100, rate));
      expect(levelFromExp(edgeExpForLevel(100, rate), rate)).toBe(100);
    }
  });

  it("Gen 1 Yellow & Gen 2 Crystal: Edge Cap writes exact EXP bytes, +50 Rare Candies & Max Repels round-trip, and footer stays byte-exact", () => {
    // Gen 1 Yellow (with 44-byte RTC footer)
    const yRaw = buildGen1YellowSaveWithFooter();
    const yCtx = buildSaveWriteContext(yellowBundle);
    const ySnap = inspectSaveBufferForEditor(yRaw, "yellow.sav", yCtx);
    const ySpecies = ySnap.pokemon[0].speciesNationalId;
    const yRate = yCtx.growthRateByNationalId?.[ySpecies] ?? "medium";
    const yItems = getSlugToItemIdMap(1);
    const yEdgedExp = edgeExpForLevel(24, yRate);

    const yRes = applySaveEdits(
      ySnap,
      {
        pokemonEdits: { "party:0": { level: 24, exp: yEdgedExp } },
        bagEdits: [
          { pocketId: "items", itemId: yItems["rare-candy"], count: 50 },
          { pocketId: "items", itemId: yItems["max-repel"], count: 50 },
        ],
      },
      yCtx,
    );
    expect(yRes.bytes.length).toBe(yRaw.byteLength);
    expect(Array.from(yRes.bytes.subarray(0x8000))).toEqual(Array.from(new Uint8Array(yRaw).subarray(0x8000)));
    expect(yRes.reparsed.party[0].level).toBe(24);
    expect(yRes.reparsed.party[0].exp).toBe(yEdgedExp);
    expect(levelFromExp(yRes.reparsed.party[0].exp, yRate)).toBe(24);
    expect(yRes.checksums.length).toBeGreaterThan(0);

    const yAfter = inspectSaveBufferForEditor(yRes.bytes, "yellow.sav", yCtx);
    expect(yAfter.bag.pockets[0].items.find((i) => i.slug === "rare-candy")?.count).toBe(50);
    expect(yAfter.bag.pockets[0].items.find((i) => i.slug === "max-repel")?.count).toBe(50);

    // Gen 1 cap = 100 boundary
    const yCap100Exp = edgeExpForLevel(100, yRate);
    const y100 = applySaveEdits(yAfter, { pokemonEdits: { "party:0": { level: 100, exp: yCap100Exp } } }, yCtx);
    expect(y100.reparsed.party[0].level).toBe(100);
    expect(y100.reparsed.party[0].exp).toBe(expForLevel(100, yRate));
    expect(Array.from(y100.bytes.subarray(0x8000))).toEqual(Array.from(new Uint8Array(yRaw).subarray(0x8000)));

    // Gen 2 Crystal
    const cRaw = buildGen2CrystalSaveWithEgg();
    const cCtx = buildSaveWriteContext(crystalBundle);
    const cSnap = inspectSaveBufferForEditor(cRaw, "crystal.sav", cCtx);
    const cSpecies = cSnap.pokemon[0].speciesNationalId;
    const cRate = cCtx.growthRateByNationalId?.[cSpecies] ?? "medium";
    const cItems = getSlugToItemIdMap(2);
    const cEdgedExp = edgeExpForLevel(31, cRate);

    const cRes = applySaveEdits(
      cSnap,
      {
        pokemonEdits: { "party:0": { level: 31, exp: cEdgedExp } },
        bagEdits: [
          { pocketId: "items", itemId: cItems["rare-candy"], count: 50 },
          { pocketId: "items", itemId: cItems["max-repel"], count: 50 },
        ],
      },
      cCtx,
    );
    expect(cRes.bytes.length).toBe(cRaw.byteLength);
    expect(cRes.reparsed.party[0].level).toBe(31);
    expect(cRes.reparsed.party[0].exp).toBe(cEdgedExp);
    expect(levelFromExp(cRes.reparsed.party[0].exp, cRate)).toBe(31);

    const cAfter = inspectSaveBufferForEditor(cRes.bytes, "crystal.sav", cCtx);
    expect(cAfter.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "rare-candy")?.count).toBe(50);
    expect(cAfter.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "max-repel")?.count).toBe(50);
  });

  it("Gen 3 Emerald: Edge Cap writes exact EXP (cap < 100 and cap = 100) and +50 Rare Candies / Max Repels / Heart Scales round-trip", () => {
    const raw = buildGen3EmeraldDualSlotSave();
    const emeraldBundle = loadTestBundle("emerald");
    const ctx = buildSaveWriteContext(emeraldBundle);
    const snap = inspectSaveBufferForEditor(raw, "emerald.sav", ctx);
    const mon = snap.pokemon[0];
    const rate = ctx.growthRateByNationalId?.[mon.speciesNationalId] ?? "medium";
    const items = getSlugToItemIdMap(3);
    const edgedExp = edgeExpForLevel(38, rate);

    const res = applySaveEdits(
      snap,
      {
        pokemonEdits: { [mon.slotKey]: { level: 38, exp: edgedExp } },
        bagEdits: [
          { pocketId: "items", itemId: items["rare-candy"], count: 50 },
          { pocketId: "items", itemId: items["max-repel"], count: 50 },
          { pocketId: "items", itemId: items["heart-scale"], count: 50 },
        ],
      },
      ctx,
    );
    expect(res.bytes.length).toBe(raw.byteLength);
    expect(res.reparsed.party[0].level).toBe(38);
    expect(res.reparsed.party[0].exp).toBe(edgedExp);
    expect(levelFromExp(res.reparsed.party[0].exp, rate)).toBe(38);
    expect(res.checksums.length).toBeGreaterThan(0);

    const after = inspectSaveBufferForEditor(res.bytes, "emerald.sav", ctx);
    const bagItems = after.bag.pockets.find((p) => p.id === "items")?.items ?? [];
    expect(bagItems.find((i) => i.slug === "rare-candy")?.count).toBe(50);
    expect(bagItems.find((i) => i.slug === "max-repel")?.count).toBe(50);
    expect(bagItems.find((i) => i.slug === "heart-scale")?.count).toBe(50);

    // cap = 100 boundary
    const cap100 = applySaveEdits(
      after,
      { pokemonEdits: { [mon.slotKey]: { level: 100, exp: edgeExpForLevel(100, rate) } } },
      ctx,
    );
    expect(cap100.reparsed.party[0].level).toBe(100);
    expect(cap100.reparsed.party[0].exp).toBe(expForLevel(100, rate));
  });

  it("Gen 4 Platinum (.dsv) & Gen 5 Black (.sav): Edge Cap writes exact EXP, +50 quick-injects round-trip, checksums & DeSmuME footer stay intact", () => {
    // Gen 4 Platinum with 122-byte DeSmuME footer
    const pRaw = buildGen4PlatinumDsv();
    const pCtx = buildSaveWriteContext(platinumBundle);
    const pSnap = inspectSaveBufferForEditor(pRaw, "platinum.dsv", pCtx);
    const pMon = pSnap.pokemon[0];
    const pRate = pCtx.growthRateByNationalId?.[pMon.speciesNationalId] ?? "medium";
    const pItems = getSlugToItemIdMap(4);
    const pEdged = edgeExpForLevel(37, pRate);

    const pRes = applySaveEdits(
      pSnap,
      {
        pokemonEdits: { [pMon.slotKey]: { level: 37, exp: pEdged } },
        bagEdits: [
          { pocketId: "medicine", itemId: pItems["rare-candy"], count: 50 },
          { pocketId: "items", itemId: pItems["max-repel"], count: 50 },
          { pocketId: "items", itemId: pItems["heart-scale"], count: 50 },
        ],
      },
      pCtx,
    );
    expect(pRes.bytes.length).toBe(0x80000 + 122);
    expect(Array.from(pRes.bytes.subarray(0x80000))).toEqual(Array.from(new Uint8Array(pRaw).subarray(0x80000)));
    expect(pRes.reparsed.party[0].level).toBe(37);
    expect(pRes.reparsed.party[0].exp).toBe(pEdged);
    expect(levelFromExp(pRes.reparsed.party[0].exp, pRate)).toBe(37);

    const pAfter = inspectSaveBufferForEditor(pRes.bytes, "platinum.dsv", pCtx);
    expect(pAfter.bag.pockets.find((p) => p.id === "medicine")?.items.find((i) => i.slug === "rare-candy")?.count).toBe(50);
    expect(pAfter.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "max-repel")?.count).toBe(50);
    expect(pAfter.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "heart-scale")?.count).toBe(50);

    // Gen 4 cap = 100 boundary
    const p100 = applySaveEdits(
      pAfter,
      { pokemonEdits: { [pMon.slotKey]: { level: 100, exp: edgeExpForLevel(100, pRate) } } },
      pCtx,
    );
    expect(p100.reparsed.party[0].level).toBe(100);
    expect(p100.reparsed.party[0].exp).toBe(expForLevel(100, pRate));
    expect(Array.from(p100.bytes.subarray(0x80000))).toEqual(Array.from(new Uint8Array(pRaw).subarray(0x80000)));

    // Gen 5 Black with mirror table
    const bRaw = buildGen5BlackSaveWithMirrorTable();
    const bSnap = inspectSaveBufferForEditor(bRaw, "black.sav");
    const bMon = bSnap.pokemon[0];
    const bItems = getSlugToItemIdMap(5);
    const bEdged = edgeExpForLevel(43, "medium");

    const bRes = applySaveEdits(bSnap, {
      pokemonEdits: { [bMon.slotKey]: { level: 43, exp: bEdged } },
      bagEdits: [
        { pocketId: "medicine", itemId: bItems["rare-candy"], count: 50 },
        { pocketId: "items", itemId: bItems["max-repel"], count: 50 },
      ],
    });
    expect(bRes.bytes.length).toBe(bRaw.byteLength);
    expect(bRes.reparsed.party[0].level).toBe(43);
    expect(bRes.reparsed.party[0].exp).toBe(bEdged);
    expect(levelFromExp(bRes.reparsed.party[0].exp, "medium")).toBe(43);

    const bAfter = inspectSaveBufferForEditor(bRes.bytes, "black.sav");
    expect(bAfter.bag.pockets.find((p) => p.id === "medicine")?.items.find((i) => i.slug === "rare-candy")?.count).toBe(50);
    expect(bAfter.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "max-repel")?.count).toBe(50);
  });

  it("Gen 6 ORAS & Gen 7 Ultra Sun: Edge Cap writes exact EXP (cap < 100 and cap = 100) and +50 quick-injects round-trip with valid CRCs", () => {
    // Gen 6 Alpha Sapphire
    const asBytes = new Uint8Array(GEN6_ORAS_SIZE);
    const asView = new DataView(asBytes.buffer);
    const asBo = GEN6_ORAS_SIZE - 0x200;
    const setAsCrc = (id: number, off: number, len: number) => {
      asView.setUint32(asBo + 0x14 + id * 8 + 0, len, true);
      asView.setUint16(asBo + 0x14 + id * 8 + 4, id, true);
      asView.setUint16(asBo + 0x14 + id * 8 + 6, crc16Ccitt(asBytes, off, len), true);
    };
    asView.setUint16(0x14000, 11111, true);
    asView.setUint16(0x14002, 22222, true);
    asBytes[0x14004] = 26;
    encodeGen67String(asView, 0x14048, "May", 12);
    // Party count = 1 + encrypted pk6 at 0x14200
    asBytes[0x14200 + 6 * 260] = 1;
    const pk6 = buildPk67Mon({
      gen: 6,
      isParty: true,
      ec: 0x12345678,
      pid: 0x87654321,
      otid: 11111 | (22222 << 16),
      species: 258,
      level: 16,
      exp: expForLevel(16, "medium"),
      abilityId: 67,
      natureIndex: 3,
      heldItemId: 0,
      moves: [33],
      nickname: "Mudkip",
    });
    asBytes.set(pk6, 0x14200);
    setAsCrc(0, 0x0000, 0x2c8);
    setAsCrc(1, 0x0400, 0xb90);
    setAsCrc(11, 0x04200, 0x130);
    setAsCrc(17, 0x14000, 0x170);
    setAsCrc(18, 0x14200, 0x61c);

    const asSnap = inspectSaveBufferForEditor(asBytes, "main");
    const asEdged = edgeExpForLevel(32, "medium");
    const asRes = applySaveEdits(asSnap, {
      pokemonEdits: { "party:0": { level: 32, exp: asEdged } },
      bagEdits: [
        { pocketId: "medicine", itemId: 50, count: 50 }, // Rare Candy
        { pocketId: "items", itemId: 77, count: 50 }, // Max Repel
      ],
    });
    expect(asRes.unsignedGen7Copy).toBe(false);
    expect(asRes.bytes.length).toBe(GEN6_ORAS_SIZE);
    expect(asRes.reparsed.party[0].level).toBe(32);
    expect(asRes.reparsed.party[0].exp).toBe(asEdged);
    expect(levelFromExp(asRes.reparsed.party[0].exp, "medium")).toBe(32);
    const asOutView = new DataView(asRes.bytes.buffer, asRes.bytes.byteOffset, asRes.bytes.byteLength);
    expect(asOutView.getUint16(asBo + 0x14 + 1 * 8 + 6, true)).toBe(crc16Ccitt(asRes.bytes, 0x0400, 0xb90));
    expect(asOutView.getUint16(asBo + 0x14 + 18 * 8 + 6, true)).toBe(crc16Ccitt(asRes.bytes, 0x14200, 0x61c));
    const asAfter = inspectSaveBufferForEditor(asRes.bytes, "main");
    expect(asAfter.bag.pockets.find((p) => p.id === "medicine")?.items.find((i) => i.slug === "rare-candy")?.count).toBe(50);
    expect(asAfter.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "max-repel")?.count).toBe(50);

    // Gen 7 Ultra Sun (unsigned copy flag preserved, block CRCs valid)
    const usBytes = new Uint8Array(GEN7_USUM_SIZE);
    const usView = new DataView(usBytes.buffer);
    const usBo = GEN7_USUM_SIZE - 0x200;
    const setUsCrc = (id: number, off: number, len: number) => {
      usView.setUint32(usBo + 0x14 + id * 8 + 0, len, true);
      usView.setUint16(usBo + 0x14 + id * 8 + 4, id, true);
      usView.setUint16(usBo + 0x14 + id * 8 + 6, crc16Invert(usBytes, off, len), true);
    };
    usView.setUint16(0x01400, 33333, true);
    usView.setUint16(0x01402, 44444, true);
    usBytes[0x01404] = 32;
    encodeGen67String(usView, 0x01438, "Elio", 12);
    usBytes[0x01600 + 6 * 260] = 1;
    const pk7 = buildPk67Mon({
      gen: 7,
      isParty: true,
      ec: 0x22334455,
      pid: 0x55443322,
      otid: 33333 | (44444 << 16),
      species: 728,
      level: 20,
      exp: expForLevel(20, "medium"),
      abilityId: 67,
      natureIndex: 15,
      heldItemId: 0,
      moves: [1],
      nickname: "Popplio",
    });
    usBytes.set(pk7, 0x01600);
    setUsCrc(0, 0x00000, 0x0e28);
    setUsCrc(3, 0x01400, 0xc0);
    setUsCrc(4, 0x01600, 0x61c);
    setUsCrc(9, 0x04400, 0x1fc);

    const usSnap = inspectSaveBufferForEditor(usBytes, "main");
    const usEdged = edgeExpForLevel(49, "medium");
    const usRes = applySaveEdits(
      usSnap,
      {
        pokemonEdits: { "party:0": { level: 49, exp: usEdged } },
        bagEdits: [
          { pocketId: "medicine", itemId: 50, count: 50 },
          { pocketId: "items", itemId: 77, count: 50 },
        ],
      },
      { allowUnsignedGen7Copy: true },
    );
    expect(usRes.unsignedGen7Copy).toBe(true);
    expect(usRes.bytes.length).toBe(GEN7_USUM_SIZE);
    expect(usRes.reparsed.party[0].level).toBe(49);
    expect(usRes.reparsed.party[0].exp).toBe(usEdged);
    expect(levelFromExp(usRes.reparsed.party[0].exp, "medium")).toBe(49);
    const usAfter = inspectSaveBufferForEditor(usRes.bytes, "main");
    expect(usAfter.bag.pockets.find((p) => p.id === "medicine")?.items.find((i) => i.slug === "rare-candy")?.count).toBe(50);
    expect(usAfter.bag.pockets.find((p) => p.id === "items")?.items.find((i) => i.slug === "max-repel")?.count).toBe(50);

    // Gen 7 cap = 100 boundary
    const us100 = applySaveEdits(
      usAfter,
      { pokemonEdits: { "party:0": { level: 100, exp: edgeExpForLevel(100, "medium") } } },
      { allowUnsignedGen7Copy: true },
    );
    expect(us100.reparsed.party[0].level).toBe(100);
    expect(us100.reparsed.party[0].exp).toBe(expForLevel(100, "medium"));
  });
});

function toAb(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
