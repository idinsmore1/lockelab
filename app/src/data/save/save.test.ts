import { describe, expect, it } from "vitest";
import { createNewRun, runStoreReducer } from "../../state/runStore";
import { STARTER_LOCATION_ID } from "../../types/run";
import { loadTestBundle } from "../testBundle";
import {
  BLOCK_SHUFFLE_ORDERS,
  crc16Ccitt,
  crc16Invert,
  cryptGen45Words,
  sumUint16Words,
} from "./crypto";
import { sha256HexSync } from "./hash";
import { parseSaveBuffer } from "./detect";
import {
  decodeGen4String,
  expForLevel,
  GEN4_CHAR_TO_CODE,
  GEN4_CODE_TO_CHAR,
  isLegacyGen4Decoding,
  levelFromExp,
} from "./tables/text";
import { detectGen3Variant } from "./gen3";
import { GEN6_XY_SIZE, GEN7_USUM_SIZE } from "./gen67";
import {
  applySaveSyncPlan,
  buildSaveSyncPlan,
  getSaveGameMismatchWarning,
  isTrainerNameMismatch,
} from "./reconcile";
import {
  cryptSwishStaticXorpad,
  SCTypeCode,
  SCXorShift32,
  SWISH_HASH_SIZE,
} from "./swishCrypto";
import { detectGraveBoxIndex, SaveParseError, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

const platinumBundle = loadTestBundle("platinum");
const yellowBundle = loadTestBundle("yellow");
const crystalBundle = loadTestBundle("crystal");
const scarletBundle = loadTestBundle("scarlet");
const swordBundle = loadTestBundle("sword");

function encodeGen3Ascii(str: string, maxLen: number): Uint8Array {
  const out = new Uint8Array(maxLen).fill(0xff);
  for (let i = 0; i < Math.min(str.length, maxLen); i += 1) {
    const ch = str.charCodeAt(i);
    if (ch >= 65 && ch <= 90) out[i] = 0xbb + (ch - 65);
    else if (ch >= 97 && ch <= 122) out[i] = 0xd5 + (ch - 97);
    else if (ch >= 48 && ch <= 57) out[i] = 0xa1 + (ch - 48);
    else if (ch === 32) out[i] = 0x00;
  }
  return out;
}

function encodeGen4Ascii(view: DataView, offset: number, str: string, maxChars: number): void {
  for (let i = 0; i < maxChars; i += 1) {
    if (i < str.length) {
      const ch = str.charCodeAt(i);
      let code = str[i] === "★" ? 0x01ca : 0x01de;
      if (ch >= 65 && ch <= 90) code = 0x012b + (ch - 65);
      else if (ch >= 97 && ch <= 122) code = 0x0145 + (ch - 97);
      else if (ch >= 48 && ch <= 57) code = 0x0121 + (ch - 48);
      view.setUint16(offset + i * 2, code, true);
    } else {
      view.setUint16(offset + i * 2, 0xffff, true);
    }
  }
}

function encodeGen5Utf16(view: DataView, offset: number, str: string, maxChars: number): void {
  for (let i = 0; i < maxChars; i += 1) {
    view.setUint16(offset + i * 2, i < str.length ? str.charCodeAt(i) : 0xffff, true);
  }
}

function packIvWord(
  ivs: [number, number, number, number, number, number], // hp, atk, def, spe, spa, spd
  isEgg = false,
  abilityBit: 0 | 1 = 0,
): number {
  return (
    ((ivs[0] & 31) |
      ((ivs[1] & 31) << 5) |
      ((ivs[2] & 31) << 10) |
      ((ivs[3] & 31) << 15) |
      ((ivs[4] & 31) << 20) |
      ((ivs[5] & 31) << 25) |
      (isEgg ? 1 << 30 : 0) |
      (abilityBit ? 1 << 31 : 0)) >>>
    0
  );
}

function buildSyntheticGen3EmeraldSave(withRtcFooter = true): ArrayBuffer {
  const bytes = new Uint8Array(withRtcFooter ? 0x20010 : 0x20000);
  const view = new DataView(bytes.buffer);
  const sectionLengths = [
    3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000,
  ];

  // Section 0: Emerald gameCode (non-0, non-1), Trainer "May" (female = 1), TID 12345
  bytes.set(encodeGen3Ascii("May", 8), 0x0000);
  view.setUint8(0x0008, 1);
  view.setUint16(0x000a, 12345, true);
  view.setUint32(0x00ac, 0x12345678, true); // Emerald
  // Real Emerald saves hold data past 0x890 in section 0 (Ruby/Sapphire's block ends there); that is
  // how Emerald is told apart from a Ruby/Sapphire save with Battle Tower data at 0xAC.
  view.setUint8(0x0891, 0xff);

  // Section 1: 1 Party Pokémon (Treecko internal ID 277 -> National Dex 252, Lv. 12)
  const sec1 = 0x1000;
  view.setUint32(sec1 + 0x0234, 1, true);
  const monOff = sec1 + 0x0238;
  const pid = 0x00000003; // pid % 25 = 3 (adamant), pid % 24 = 3 -> order [0, 2, 3, 1]
  const otid = 12345;
  view.setUint32(monOff + 0x00, pid, true);
  view.setUint32(monOff + 0x04, otid, true);
  bytes.set(encodeGen3Ascii("Gecko", 10), monOff + 0x08);
  view.setUint8(monOff + 0x54, 12); // level

  const plain = new Uint8Array(48);
  const pView = new DataView(plain.buffer);
  const order = BLOCK_SHUFFLE_ORDERS[pid % 24];
  const physFor = (logical: number) => order.indexOf(logical) * 12;

  // G
  pView.setUint16(physFor(0) + 0, 277, true); // Treecko
  pView.setUint16(physFor(0) + 2, 139, true); // Oran Berry (Gen 3 item 139)
  pView.setUint32(physFor(0) + 4, 1000, true);
  // A
  pView.setUint16(physFor(1) + 0, 1, true); // Pound
  pView.setUint16(physFor(1) + 2, 71, true); // Absorb
  // E
  pView.setUint8(physFor(2) + 0, 4);
  pView.setUint8(physFor(2) + 3, 12);
  // M
  pView.setUint8(physFor(3) + 1, 16); // Hoenn Route 101
  pView.setUint32(physFor(3) + 4, packIvWord([31, 30, 20, 25, 15, 10], false, 0), true);

  const checksum = sumUint16Words(pView, 0, 48);
  view.setUint16(monOff + 0x1c, checksum, true);
  const key = (pid ^ otid) >>> 0;
  for (let i = 0; i < 48; i += 4) {
    view.setUint32(monOff + 0x20 + i, (pView.getUint32(i, true) ^ key) >>> 0, true);
  }

  // Section 2: 3 Emerald badges (flags 0x867, 0x868, 0x869 from flagsStart 0x1270).
  // 0x1270 is relative to SaveBlock1, which spans sections 1–4 at 0xF80 bytes each, so the
  // flag byte 0x1270 + 0x10C = 0x137C lives in section 2 at 0x137C - 0xF80 = 0x3FC.
  const sec2 = 0x2000;
  for (let b = 0; b < 3; b += 1) {
    const flag = 0x867 + b;
    bytes[sec2 + 0x1270 + (flag >> 3) - 0xf80] |= 1 << (flag & 7);
  }

  // Write footers + checksums for all 14 sections in Slot A
  for (let s = 0; s < 14; s += 1) {
    const off = s * 0x1000;
    let sum = 0;
    for (let i = 0; i < sectionLengths[s]; i += 4) {
      sum = (sum + view.getUint32(off + i, true)) >>> 0;
    }
    const secChecksum = ((sum & 0xffff) + (sum >>> 16)) & 0xffff;
    view.setUint16(off + 0xff4, s, true);
    view.setUint16(off + 0xff6, secChecksum, true);
    view.setUint32(off + 0xff8, 0x08012025, true);
    view.setUint32(off + 0xffc, 5, true);
  }

  return bytes.buffer;
}

function buildGen45EncryptedMon(params: {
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
}): Uint8Array {
  const size = params.isParty ? (params.gen === 4 ? 236 : 220) : 136;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  view.setUint32(0x00, params.pid, true);

  const shift = ((params.pid >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const physFor = (logical: number) => 0x08 + order.indexOf(logical) * 32;

  const aOff = physFor(0);
  const bOff = physFor(1);
  const cOff = physFor(2);
  const dOff = physFor(3);

  view.setUint16(aOff + 0x00, params.species, true);
  view.setUint16(aOff + 0x02, params.heldItemId, true);
  view.setUint32(aOff + 0x04, params.otid, true);
  view.setUint32(aOff + 0x08, params.exp, true);
  view.setUint8(aOff + 0x0d, params.abilityId);
  view.setUint8(aOff + 0x11, 20); // Atk EV

  params.moves.forEach((m, idx) => {
    if (idx < 4) view.setUint16(bOff + idx * 2, m, true);
  });
  view.setUint32(bOff + 0x10, packIvWord([20, 31, 15, 28, 12, 18]), true);
  if (params.gen === 5 && params.natureIndex !== undefined) {
    view.setUint8(bOff + 0x19, params.natureIndex);
  }
  if (params.gen === 4) {
    view.setUint16(bOff + 0x1e, params.metLocationId, true);
    encodeGen4Ascii(view, cOff, params.nickname, 11);
  } else {
    view.setUint16(dOff + 0x18, params.metLocationId, true); // PK5 met location @ 0x80
    encodeGen5Utf16(view, cOff, params.nickname, 11);
  }

  const checksum = sumUint16Words(view, 0x08, 0x80);
  view.setUint16(0x06, checksum, true);
  cryptGen45Words(view, 0x08, 0x80, checksum);

  if (params.isParty) {
    view.setUint8(0x8c, params.level);
    cryptGen45Words(view, 0x88, size - 0x88, params.pid);
  }
  return buf;
}

function buildSyntheticPlatinumDsv(options?: {
  boxName?: string;
  money?: number;
  chimcharSpecies?: number;
  chimcharLevel?: number;
  genderByte?: number;
  badgeMask?: number;
}): ArrayBuffer {
  const rawLen = 0x80000;
  const bytes = new Uint8Array(rawLen + 122);
  const view = new DataView(bytes.buffer);

  // Platinum General block (size 0xCF2C, footer 20 bytes)
  encodeGen4Ascii(view, 0x0068, "Dawn", 8);
  view.setUint16(0x0078, 54321, true);
  view.setUint32(0x007c, options?.money ?? 0, true);
  view.setUint8(0x0080, options?.genderByte ?? 1); // 0 = male, 1 = female
  view.setUint8(0x0082, options?.badgeMask ?? 0b00001111); // default 4 badges
  view.setUint32(0x009c, 1, true); // 1 party mon

  const partyMon = buildGen45EncryptedMon({
    gen: 4,
    isParty: true,
    pid: 0x0000000d, // 13 % 25 = 13 (jolly)
    otid: 54321,
    species: options?.chimcharSpecies ?? 390, // Chimchar (or 391 Monferno)
    level: options?.chimcharLevel ?? 14,
    exp: 2200,
    abilityId: 66, // blaze
    heldItemId: 155, // oran-berry in Gen 4
    moves: [52, 10], // ember, scratch
    nickname: "Blaze",
    metLocationId: 16, // sinnoh-route-201
  });
  bytes.set(partyMon, 0x00a0);

  // Storage block at 0xCF2C (size 0x121E4, footer 20 bytes)
  const storageOff = 0xcf2c;
  // Box 2 (index 1) named "Dead" with a Starly (#396)
  const boxedStarly = buildGen45EncryptedMon({
    gen: 4,
    isParty: false,
    pid: 0x0000000a, // 10 (timid)
    otid: 54321,
    species: 396,
    level: 10,
    exp: 800,
    abilityId: 51, // keen-eye
    heldItemId: 0,
    moves: [33, 17], // tackle, wing-attack
    nickname: "Birb",
    metLocationId: 17, // sinnoh-route-202
  });
  bytes.set(boxedStarly, storageOff + 4 + 1 * 30 * 136);
  const boxName = options?.boxName ?? "Dead";
  encodeGen4Ascii(view, storageOff + 0x11ee4 + 1 * 40, boxName, 20);

  // Write 20-byte Platinum SaveBlockFooters (size, signature 0x20060623, blockID, CRC-16-CCITT)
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

  // Append DeSmuME .dsv 122-byte footer ending with "|-DESMUME SAVE-|"
  const footerTag = new TextEncoder().encode("|-DESMUME SAVE-|");
  bytes.set(footerTag, bytes.length - footerTag.length);

  return bytes.buffer;
}

function buildSyntheticGen5Black2Save(): ArrayBuffer {
  const bytes = new Uint8Array(0x80000);
  const view = new DataView(bytes.buffer);

  encodeGen5Utf16(view, 0x19400 + 0x04, "Nate", 8);
  view.setUint16(0x19400 + 0x14, 22222, true);
  view.setUint8(0x21104, 0b00000011); // 2 badges (B2W2 Misc block 0x21100 + 0x04)

  // Party block at 0x18E00 (size 0x534)
  view.setUint32(0x18e00 + 0x04, 1, true);
  const oshawott = buildGen45EncryptedMon({
    gen: 5,
    isParty: true,
    pid: 0x00000001,
    otid: 22222,
    species: 501, // Oshawott
    level: 16,
    exp: 3400,
    abilityId: 67, // torrent
    natureIndex: 15, // modest
    heldItemId: 234, // leftovers
    moves: [55, 33], // water-gun, tackle
    nickname: "Mizu",
    metLocationId: 0,
  });
  bytes.set(oshawott, 0x18e00 + 0x08);

  const partyCrc = crc16Ccitt(bytes, 0x18e00, 0x534);
  view.setUint16(0x18e00 + 0x534 + 2, partyCrc, true);
  view.setUint16(0x25f00 + 26 * 2, partyCrc, true);
  const trainerCrc = crc16Ccitt(bytes, 0x19400, 0x00b0);
  view.setUint16(0x19400 + 0x00b0 + 2, trainerCrc, true);
  view.setUint16(0x25f00 + 27 * 2, trainerCrc, true);
  view.setUint32(0x25f94 + 0x00, 1, true); // save_count
  view.setUint32(0x25f94 + 0x04, 0x25fa4, true); // B2W2 data_size
  view.setUint32(0x25f94 + 0x08, 0x31053527, true); // SAVE_MAGIC
  const b2w2InfoCrc = crc16Ccitt(bytes, 0x25f00, 0x94);
  view.setUint16(0x25f00 + 0x94 + 0x0e, b2w2InfoCrc, true); // checksum table CRC @ 0x25FA2

  return bytes.buffer;
}

describe("Gen 3–5 binary save parsers", () => {
  it("parses a Gen 3 Emerald .sav with 16-byte RTC footer", () => {
    const parsed = parseSaveBuffer(buildSyntheticGen3EmeraldSave(true), "emerald.sav");
    expect(parsed.generation).toBe(3);
    expect(parsed.gameHint).toBe("emerald");
    expect(parsed.trainerName).toBe("May");
    expect(parsed.trainerGender).toBe("female");
    expect(parsed.badgeCount).toBe(3);
    expect(parsed.party).toHaveLength(1);
    expect(parsed.party[0].speciesNationalId).toBe(252); // Treecko
    expect(parsed.party[0].nickname).toBe("Gecko");
    expect(parsed.party[0].level).toBe(12);
    expect(parsed.party[0].natureIndex).toBe(3); // adamant
    expect(parsed.party[0].moveIds).toEqual([1, 71]);
    expect(parsed.party[0].ivs.hp).toBe(31);
  });

  it("parses a Gen 4 Platinum DeSmuME .dsv (stripping 122-byte footer)", () => {
    const parsed = parseSaveBuffer(buildSyntheticPlatinumDsv(), "platinum.dsv");
    expect(parsed.generation).toBe(4);
    expect(parsed.gameHint).toBe("platinum");
    expect(parsed.trainerName).toBe("Dawn");
    expect(parsed.trainerGender).toBe("female");
    expect(parsed.badgeCount).toBe(4);
    expect(parsed.party).toHaveLength(1);
    expect(parsed.party[0].speciesNationalId).toBe(390);
    expect(parsed.party[0].nickname).toBe("Blaze");
    expect(parsed.party[0].level).toBe(14);
    expect(parsed.boxes).toHaveLength(1);
    expect(parsed.boxes[0].speciesNationalId).toBe(396);
    expect(parsed.boxMeta[1].name).toBe("Dead");
  });

  it("parses a Gen 5 Black 2 .sav with UTF-16LE nicknames", () => {
    const parsed = parseSaveBuffer(buildSyntheticGen5Black2Save(), "black2.sav");
    expect(parsed.generation).toBe(5);
    expect(parsed.gameHint).toBe("black-2");
    expect(parsed.trainerName).toBe("Nate");
    expect(parsed.badgeCount).toBe(2);
    expect(parsed.party).toHaveLength(1);
    expect(parsed.party[0].speciesNationalId).toBe(501);
    expect(parsed.party[0].nickname).toBe("Mizu");
    expect(parsed.party[0].natureIndex).toBe(15);
  });

  it("rejects emulator save states with a helpful error", () => {
    expect(() => parseSaveBuffer(new ArrayBuffer(0x80000), "platinum.dst")).toThrow(
      SaveParseError,
    );
  });
});

describe("Nuzlocke-safe reconciler & undoable SYNC_FROM_SAVE", () => {
  it.each([
    ["legacy decoding", "NOT★DEAD", "NOT★DEAD"],
    ["box rename", "Team", "Dead"],
  ])("reviews a boxed death after %s", (_, previousName, name) => {
    const read = (boxName: string, money: number) => {
      const bytes = buildSyntheticPlatinumDsv({ boxName, money });
      const parsed = parseSaveBuffer(bytes, "platinum.dsv");
      const fingerprint = { hash: sha256HexSync(new Uint8Array(bytes)), byteLength: bytes.byteLength };
      return { parsed, fingerprint };
    };
    const prior = read(previousName, 100);
    // Simulate the name seen by the old decoder before a money-only save.
    prior.parsed.boxMeta[1].name = previousName.replace("★", "");
    const next = read(name, 200);
    expect(next.parsed.boxMeta[1].name).toBe(name);
    const run = createNewRun("platinum", "Grave review", []);
    const options = { syncBadges: true, includeBoxes: true };
    const initial = buildSaveSyncPlan(prior.parsed, platinumBundle, run, {
      ...options, graveBoxIndex: detectGraveBoxIndex(prior.parsed), fingerprint: prior.fingerprint,
    });
    const before = applySaveSyncPlan(run, initial, {}, platinumBundle);
    for (const source of ["auto", "manual"] as const) {
      const plan = buildSaveSyncPlan(next.parsed, platinumBundle, before, {
        ...options, source, graveBoxIndex: detectGraveBoxIndex(next.parsed), fingerprint: next.fingerprint,
      });
      expect(plan.requiresReview).toBe(true);
      expect(plan.warnings.join(" ")).toContain(name);
      expect(plan.warnings.join(" ")).toContain("Birb");
      const accepted = applySaveSyncPlan(before, plan, {}, platinumBundle);
      expect(accepted.encounters["sinnoh-route-202"].status).toBe("dead");
      expect(buildSaveSyncPlan(next.parsed, platinumBundle, accepted, plan.options).requiresReview).toBe(false);
    }
  });

  it("auto-syncs a party deposit into an existing grave but reviews a previously boxed Pokémon", () => {
    const save = parseSaveBuffer(buildSyntheticPlatinumDsv(), "platinum.dsv");
    const run = createNewRun("platinum", "Party deposit", []);
    const options = { syncBadges: true, includeBoxes: true, graveBoxIndex: detectGraveBoxIndex(save), source: "auto" as const };
    const starly = { ...save.boxes[0], isParty: true, partySlot: 1, boxIndex: undefined, boxSlot: undefined };
    const prior = { ...save, party: [...save.party, starly], boxes: [] };
    const before = applySaveSyncPlan(run, buildSaveSyncPlan(prior, platinumBundle, run, options));
    const plan = buildSaveSyncPlan(save, platinumBundle, before, options);
    expect(plan.requiresReview).toBe(false);
    expect(applySaveSyncPlan(before, plan).encounters["sinnoh-route-202"].status).toBe("dead");

    // With a regular PC deposit in between, the same incoming save needs review.
    const boxed = applySaveSyncPlan(before, buildSaveSyncPlan(save, platinumBundle, before, { ...options, graveBoxIndex: null }));
    expect(buildSaveSyncPlan(save, platinumBundle, boxed, options).requiresReview).toBe(true);
  });

  it("keeps a level 21 Staravia at the same EXP when auto-sync moves it into a PC box", () => {
    const save = parseSaveBuffer(buildSyntheticPlatinumDsv(), "platinum.dsv");
    const staravia = { ...save.party[0], speciesNationalId: 397, nickname: "Fly", level: 21, exp: 6458 };
    const options = { syncBadges: true, includeBoxes: true, graveBoxIndex: null };
    const run = createNewRun("platinum", "PC transfer", []);
    const initial = buildSaveSyncPlan({ ...save, party: [staravia] }, platinumBundle, run, options);
    const before = applySaveSyncPlan(run, initial);
    const boxed = { ...staravia, isParty: false, partySlot: undefined, boxIndex: 0, boxSlot: 2, level: null };
    const next = buildSaveSyncPlan(
      { ...save, party: [], boxes: [...save.boxes, boxed] }, platinumBundle, before,
      { ...options, source: "auto" },
    );
    const after = applySaveSyncPlan(before, next);
    const findStaravia = (state: typeof run) =>
      Object.values(state.encounters).find(record => record.saveIdentity === staravia.saveIdentity);
    expect(findStaravia(before)).toMatchObject({ status: "party", level: 21 });
    expect(findStaravia(after)).toMatchObject({ status: "box", level: 21 });
    expect(next.assessment.isPossibleRollback).toBe(false);
  });

  it.each(["medium slow", "medium-slow"])("uses exact %s thresholds for reading and writing levels", rate => {
    expect(expForLevel(21, rate)).toBe(6458);
    expect(levelFromExp(6457, rate)).toBe(20);
    expect(levelFromExp(6458, rate)).toBe(21);
    expect(levelFromExp(7576, rate)).toBe(21);
    expect(levelFromExp(7577, rate)).toBe(22);
  });

  it("syncs party, grave box, badges, preserves evolutions/deaths on repeat sync, and supports Undo", () => {
    const baseRun = createNewRun("platinum", "Platinum Run", ["first-encounter"]);
    const initialSave = parseSaveBuffer(buildSyntheticPlatinumDsv(), "platinum.dsv");

    // 1. Initial sync with Grave Box = index 1 ("Dead") and syncBadges = true
    const plan1 = buildSaveSyncPlan(initialSave, platinumBundle, baseRun, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: 1,
    });
    expect(plan1.addedCount).toBe(2);
    expect(plan1.badgesToMark.length).toBeGreaterThanOrEqual(4);

    const syncedRun1 = applySaveSyncPlan(baseRun, plan1);
    const chimcharRec = Object.values(syncedRun1.encounters).find(
      (r) => r.pokemonSlug === "chimchar",
    );
    const starlyRec = Object.values(syncedRun1.encounters).find(
      (r) => r.pokemonSlug === "starly",
    );
    expect(chimcharRec?.locationId).toBe(STARTER_LOCATION_ID);
    expect(chimcharRec?.status).toBe("party");
    expect(chimcharRec?.level).toBe(14);
    expect(chimcharRec?.ability).toBe("blaze");
    expect(chimcharRec?.nature).toBe("jolly");
    expect(chimcharRec?.saveIdentity).toBeDefined();
    expect(starlyRec?.locationId).toBe("sinnoh-route-202");
    expect(starlyRec?.status).toBe("dead"); // Auto-marked dead from Grave Box!

    // 2. Repeat sync after Chimchar evolves into Monferno (Lv. 18) with graveBoxIndex=null
    // Should match via saveIdentity, update species & level, AND preserve Starly's dead status!
    const evolvedSave = parseSaveBuffer(
      buildSyntheticPlatinumDsv({ chimcharSpecies: 391, chimcharLevel: 18 }),
      "platinum.dsv",
    );
    const plan2 = buildSaveSyncPlan(evolvedSave, platinumBundle, syncedRun1, {
      syncBadges: true,
      includeBoxes: true,
      graveBoxIndex: null,
    });
    expect(plan2.addedCount).toBe(0);
    expect(plan2.updatedCount).toBe(1);

    const syncedRun2 = applySaveSyncPlan(syncedRun1, plan2);
    const monfernoRec = syncedRun2.encounters[chimcharRec!.locationId];
    expect(monfernoRec.pokemonSlug).toBe("monferno");
    expect(monfernoRec.level).toBe(18);
    expect(syncedRun2.encounters[starlyRec!.locationId].status).toBe("dead");

    // 3. Verify runStoreReducer SYNC_FROM_SAVE + UNDO restores pre-sync state
    const storeBefore = {
      persisted: { version: 1 as const, activeRunId: syncedRun1.id, runs: [syncedRun1] },
      undoSnapshot: null,
    };
    const afterSync = runStoreReducer(storeBefore, {
      type: "SYNC_FROM_SAVE",
      updatedRun: syncedRun2,
      summaryLabel: "Synced 1 Pokémon from platinum.dsv",
    });
    expect(afterSync.undoSnapshot?.label).toBe("Synced 1 Pokémon from platinum.dsv");
    expect(afterSync.persisted.runs[0].encounters[chimcharRec!.locationId].pokemonSlug).toBe(
      "monferno",
    );

    const afterUndo = runStoreReducer(afterSync, { type: "UNDO" });
    expect(afterUndo.persisted.runs[0].encounters[chimcharRec!.locationId].pokemonSlug).toBe(
      "chimchar",
    );
  });
});

// ---------------------------------------------------------------------------
// Helpers & tests for Gen 1, Gen 2, Gen 6, Gen 7, Gen 8 (SwSh & BDSP), Gen 9
// ---------------------------------------------------------------------------

function encodeGen12Ascii(str: string, maxLen: number): Uint8Array {
  const out = new Uint8Array(maxLen).fill(0x50);
  for (let i = 0; i < Math.min(str.length, maxLen); i += 1) {
    const ch = str.charCodeAt(i);
    if (ch >= 65 && ch <= 90) out[i] = 0x80 + (ch - 65);
    else if (ch >= 97 && ch <= 122) out[i] = 0xa0 + (ch - 97);
    else if (ch >= 48 && ch <= 57) out[i] = 0xf6 + (ch - 48);
    else if (ch === 32) out[i] = 0x7f;
  }
  return out;
}

function encodeUtf16Zero(view: DataView, offset: number, str: string, maxChars: number): void {
  for (let i = 0; i < maxChars; i += 1) {
    view.setUint16(offset + i * 2, i < str.length ? str.charCodeAt(i) : 0x0000, true);
  }
}

function buildSyntheticGen1YellowSave(): ArrayBuffer {
  // 32 KB + 44-byte BGB/Gambatte RTC footer
  const bytes = new Uint8Array(0x802c);
  const view = new DataView(bytes.buffer);

  bytes.set(encodeGen12Ascii("ASH", 11), 0x2598);
  bytes[0x2602] = 0b00000111; // 3 Kanto badges
  view.setUint16(0x2605, 13579, false); // BE TID
  bytes[0x284c] = 0x80; // current box = 0, BoxesInitialized = true
  bytes[0x29c3] = 0x54; // Starter = Pikachu (Yellow)

  // Party at 0x2F2C: 1 Pikachu (internal 0x54 -> National #25), Lv. 18
  const pOff = 0x2f2c;
  bytes[pOff] = 1;
  bytes[pOff + 1] = 0x54;
  bytes[pOff + 2] = 0xff;
  const entryOff = pOff + 8;
  bytes[entryOff + 0x00] = 0x54; // Pikachu
  bytes[entryOff + 0x03] = 18;
  bytes[entryOff + 0x08] = 84; // Thunder Shock
  bytes[entryOff + 0x09] = 98; // Quick Attack
  view.setUint16(entryOff + 0x0c, 13579, false); // OTID
  // EXP = 5832 (0x0016C8)
  bytes[entryOff + 0x0e] = 0x00;
  bytes[entryOff + 0x0f] = 0x16;
  bytes[entryOff + 0x10] = 0xc8;
  view.setUint16(entryOff + 0x11, 2500, false); // HP Stat EXP -> sqrt(2499)+1 ~ 51 -> EV 48
  view.setUint16(entryOff + 0x1b, 0xfabc, false); // ATK=15, DEF=10, SPE=11, SPC=12 -> HP=10
  bytes[entryOff + 0x21] = 18; // Party level
  // OT name & Nickname
  const otStart = entryOff + 6 * 44;
  const nickStart = otStart + 6 * 11;
  bytes.set(encodeGen12Ascii("ASH", 11), otStart);
  bytes.set(encodeGen12Ascii("Sparky", 11), nickStart);

  // Box 1 (currentBox at 0x30C0): 1 Pidgey (internal 0x24 -> National #16)
  const bOff = 0x30c0;
  bytes[bOff] = 1;
  bytes[bOff + 1] = 0x24;
  bytes[bOff + 2] = 0xff;
  const bEntry = bOff + 22;
  bytes[bEntry + 0x00] = 0x24;
  bytes[bEntry + 0x03] = 5;
  bytes[bEntry + 0x08] = 16; // Gust
  view.setUint16(bEntry + 0x0c, 13579, false);
  view.setUint16(bEntry + 0x1b, 0x7777, false);
  const bOtStart = bEntry + 20 * 33;
  const bNickStart = bOtStart + 20 * 11;
  bytes.set(encodeGen12Ascii("ASH", 11), bOtStart);
  bytes.set(encodeGen12Ascii("PIDGEY", 11), bNickStart);

  // Gen 1 main checksum at 0x3523
  let sum = 0;
  for (let i = 0x2598; i < 0x3523; i += 1) {
    sum = (sum + bytes[i]) & 0xff;
  }
  bytes[0x3523] = (~sum) & 0xff;
  return bytes.buffer;
}

function buildSyntheticGen2CrystalSave(): ArrayBuffer {
  // 32 KB + 48-byte RTC footer
  const bytes = new Uint8Array(0x8030);
  const view = new DataView(bytes.buffer);

  view.setUint16(0x2009, 44444, false); // BE TID
  bytes.set(encodeGen12Ascii("KRIS", 11), 0x200b);
  view.setUint16(0x23e5, 0b00000011_11111111, true); // 8 Johto + 2 Kanto = 10 badges
  bytes[0x2700] = 0; // current box = 0
  bytes.set(encodeGen12Ascii("Grave", 9), 0x2703); // Box 1 named "Grave"

  // Party at 0x2865: 1 Cyndaquil (#155) + 1 Egg (0xFD, skipped)
  const pOff = 0x2865;
  bytes[pOff] = 2;
  bytes[pOff + 1] = 155;
  bytes[pOff + 2] = 0xfd; // Egg
  bytes[pOff + 3] = 0xff;
  const entryOff = pOff + 8;
  bytes[entryOff + 0x00] = 155; // Cyndaquil
  bytes[entryOff + 0x01] = 138; // Charcoal in Gen 2
  bytes[entryOff + 0x02] = 52; // Ember
  bytes[entryOff + 0x03] = 33; // Tackle
  view.setUint16(entryOff + 0x06, 44444, false);
  view.setUint16(entryOff + 0x15, 0xdddd, false); // DVs = 13 -> IVs = 26
  view.setUint16(entryOff + 0x1d, (1 << 14) | (5 << 8) | 2, false); // Crystal CaughtData: loc 2 (Route 29)
  bytes[entryOff + 0x1f] = 14; // Level

  // Slot 2 is an Egg (Togepi #175)
  bytes[entryOff + 48 + 0x00] = 175;
  bytes[entryOff + 48 + 0x1f] = 5;

  const otStart = entryOff + 6 * 48;
  const nickStart = otStart + 6 * 11;
  bytes.set(encodeGen12Ascii("KRIS", 11), otStart);
  bytes.set(encodeGen12Ascii("Cinder", 11), nickStart);

  // Crystal checksum over 0x2009..0x2B82 stored at 0x2D0D
  let sum = 0;
  for (let i = 0x2009; i <= 0x2b82; i += 1) {
    sum = (sum + bytes[i]) & 0xffff;
  }
  view.setUint16(0x2d0d, sum, true);
  return bytes.buffer;
}

function buildEncryptedPk67(params: {
  gen: 6 | 7;
  isParty: boolean;
  ec: number;
  otid: number;
  species: number;
  level: number;
  exp: number;
  abilityId: number;
  natureIndex: number;
  heldItemId: number;
  moves: number[];
  nickname: string;
  metLocationId: number;
  hyperTrainFlags?: number;
}): Uint8Array {
  const storedSize = 0xe8;
  const size = params.isParty ? 0x104 : storedSize;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  view.setUint32(0x00, params.ec, true);
  view.setUint16(0x04, 0, true); // sanity = 0

  const shift = ((params.ec >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const physFor = (logical: number) => 0x08 + order.indexOf(logical) * 56;

  const aOff = physFor(0);
  const bOff = physFor(1);
  const dOff = physFor(3);

  view.setUint16(aOff + 0x00, params.species, true);
  view.setUint16(aOff + 0x02, params.heldItemId, true);
  view.setUint32(aOff + 0x04, params.otid, true);
  view.setUint32(aOff + 0x08, params.exp, true);
  view.setUint8(aOff + 0x0c, params.abilityId);
  view.setUint32(aOff + 0x10, params.ec, true);
  view.setUint8(aOff + 0x14, params.natureIndex);

  encodeUtf16Zero(view, bOff + 0x00, params.nickname, 12);
  params.moves.forEach((m, idx) => {
    if (idx < 4) view.setUint16(bOff + 0x1a + idx * 2, m, true);
  });
  view.setUint32(bOff + 0x34, packIvWord([10, 12, 14, 16, 18, 20]), true);

  view.setUint16(dOff + 0x2a, params.metLocationId, true);
  if (params.gen === 7 && params.hyperTrainFlags) {
    view.setUint8(dOff + 0x2e, params.hyperTrainFlags);
  }

  const checksum = sumUint16Words(view, 0x08, storedSize - 0x08);
  view.setUint16(0x06, checksum, true);
  cryptGen45Words(view, 0x08, storedSize - 0x08, params.ec);

  if (params.isParty) {
    view.setUint8(0xec, params.level);
    cryptGen45Words(view, storedSize, size - storedSize, params.ec);
  }
  return buf;
}

function buildEncryptedPk89(params: {
  ec: number;
  otid: number;
  speciesRaw: number;
  level: number;
  exp: number;
  abilityId: number;
  natureIndex: number;
  mintedNatureIndex?: number;
  heldItemId: number;
  moves: number[];
  nickname: string;
  metLocationId: number;
  hyperTrainFlags?: number;
}): Uint8Array {
  const storedSize = 0x148;
  const size = 0x158;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  view.setUint32(0x00, params.ec, true);
  view.setUint16(0x04, 0, true);

  const shift = ((params.ec >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const physFor = (logical: number) => 0x08 + order.indexOf(logical) * 80;

  const aOff = physFor(0);
  const bOff = physFor(1);
  const dOff = physFor(3);

  view.setUint16(aOff + 0x00, params.speciesRaw, true);
  view.setUint16(aOff + 0x02, params.heldItemId, true);
  view.setUint32(aOff + 0x04, params.otid, true);
  view.setUint32(aOff + 0x08, params.exp, true);
  view.setUint16(aOff + 0x0c, params.abilityId, true);
  view.setUint32(aOff + 0x14, params.ec, true);
  view.setUint8(aOff + 0x18, params.natureIndex);
  view.setUint8(aOff + 0x19, params.mintedNatureIndex ?? params.natureIndex);

  encodeUtf16Zero(view, bOff + 0x00, params.nickname, 12);
  params.moves.forEach((m, idx) => {
    if (idx < 4) view.setUint16(bOff + 0x1a + idx * 2, m, true);
  });
  view.setUint32(bOff + 0x34, packIvWord([15, 20, 25, 30, 10, 12]), true);

  view.setUint16(dOff + 0x2a, params.metLocationId, true);
  if (params.hyperTrainFlags) {
    view.setUint8(dOff + 0x2e, params.hyperTrainFlags);
  }

  const checksum = sumUint16Words(view, 0x08, storedSize - 0x08);
  view.setUint16(0x06, checksum, true);
  cryptGen45Words(view, 0x08, storedSize - 0x08, params.ec);

  view.setUint8(0x148, params.level);
  cryptGen45Words(view, storedSize, size - storedSize, params.ec);
  return buf;
}

function encodeSwishCryptoSave(
  blocks: Array<
    | { key: number; type: "bool"; value: boolean }
    | { key: number; type: "object"; data: Uint8Array }
  >,
): ArrayBuffer {
  let payloadSize = 0;
  for (const b of blocks) {
    payloadSize += b.type === "bool" ? 5 : 9 + b.data.length;
  }
  const out = new Uint8Array(payloadSize + SWISH_HASH_SIZE);
  const view = new DataView(out.buffer);
  let pos = 0;

  for (const b of blocks) {
    view.setUint32(pos, b.key, true);
    pos += 4;
    const xk = new SCXorShift32(b.key);
    if (b.type === "bool") {
      const code = b.value ? SCTypeCode.Bool2 : SCTypeCode.Bool1;
      out[pos++] = code ^ xk.next();
    } else {
      out[pos++] = SCTypeCode.Object ^ xk.next();
      view.setInt32(pos, (b.data.length ^ xk.next32()) | 0, true);
      pos += 4;
      for (let i = 0; i < b.data.length; i += 1) {
        out[pos++] = b.data[i] ^ xk.next();
      }
    }
  }

  cryptSwishStaticXorpad(out.subarray(0, payloadSize));
  return out.buffer;
}

describe("Gen 1–2 and Gen 6–9 binary save parsers", () => {
  it("parses Gen 1 Yellow .sav (with 44-byte RTC footer) and reconciles cleanly", () => {
    const parsed = parseSaveBuffer(buildSyntheticGen1YellowSave(), "yellow.sav");
    expect(parsed.generation).toBe(1);
    expect(parsed.gameHint).toBe("yellow");
    expect(parsed.trainerName).toBe("ASH");
    expect(parsed.trainerId).toBe(13579);
    expect(parsed.badgeCount).toBe(3);
    expect(parsed.party).toHaveLength(1);
    expect(parsed.party[0].speciesNationalId).toBe(25); // Pikachu
    expect(parsed.party[0].nickname).toBe("Sparky");
    expect(parsed.party[0].level).toBe(18);
    expect(parsed.party[0].ivs.attack).toBe(30); // DV 15 -> IV 30
    expect(parsed.party[0].evs.hp).toBe(48);
    expect(parsed.party[0].natureIndex).toBeNull();
    expect(parsed.boxes).toHaveLength(1);
    expect(parsed.boxes[0].speciesNationalId).toBe(16); // Pidgey

    const run = createNewRun("yellow", "Yellow Nuzlocke", ["first-encounter"]);
    const plan = buildSaveSyncPlan(parsed, yellowBundle, run);
    expect(plan.addedCount).toBe(2);
    expect(plan.badgesToMark).toHaveLength(3);
    const pikachu = plan.items.find((i) => i.record.pokemonSlug === "pikachu")!.record;
    expect(pikachu.ability).toBeNull();
    expect(pikachu.nature).toBeNull();
    expect(pikachu.heldItem).toBeNull();
  });

  it("parses Gen 2 Crystal .sav (with 48-byte RTC footer), skips eggs, and resolves held items & met locations", () => {
    const parsed = parseSaveBuffer(buildSyntheticGen2CrystalSave(), "crystal.sav");
    expect(parsed.generation).toBe(2);
    expect(parsed.gameHint).toBe("crystal");
    expect(parsed.trainerName).toBe("KRIS");
    expect(parsed.badgeCount).toBe(10); // 8 Johto + 2 Kanto
    expect(parsed.party).toHaveLength(1); // Egg skipped
    expect(parsed.party[0].speciesNationalId).toBe(155); // Cyndaquil
    expect(parsed.party[0].heldItemId).toBe(138); // Charcoal
    expect(parsed.party[0].metLocationId).toBe(2); // Route 29
    expect(parsed.boxMeta[0].name).toBe("Grave");

    const run = createNewRun("crystal", "Crystal Run", ["first-encounter"]);
    const plan = buildSaveSyncPlan(parsed, crystalBundle, run);
    expect(plan.addedCount).toBe(1);
    expect(plan.items[0].record.heldItem).toBe("charcoal");
    expect(plan.items[0].record.locationId).toBe(STARTER_LOCATION_ID);
    expect(plan.items[0].record.ability).toBeNull();
    expect(plan.items[0].record.nature).toBeNull();
  });

  it("reads Gen 2 INT playtime at 0x2052 for Crystal and 0x2053 for Gold/Silver", () => {
    const cases: ReadonlyArray<readonly [hours: number, minutes: number, seconds: number, frames: number]> = [
      [5, 30, 15, 20],
      [0, 42, 7, 33],
      [300, 12, 59, 45],
    ];

    for (const [hours, minutes, seconds, frames] of cases) {
      const expectedSeconds = hours * 3600 + minutes * 60 + seconds;

      // Crystal (INT): pokecrystal.sym wPlayerData = 01:D47B (file 0x2009),
      // wGameTimeHours = 01:D4C4 (BE u16 @ 0x2052), Minutes @ 0x2054, Seconds @ 0x2055, Frames @ 0x2056.
      const crystalBytes = new Uint8Array(buildSyntheticGen2CrystalSave());
      const crystalView = new DataView(crystalBytes.buffer);
      crystalView.setUint16(0x2052, hours, false);
      crystalBytes[0x2054] = minutes;
      crystalBytes[0x2055] = seconds;
      crystalBytes[0x2056] = frames;
      let crystalSum = 0;
      for (let i = 0x2009; i <= 0x2b82; i += 1) crystalSum = (crystalSum + crystalBytes[i]) & 0xffff;
      crystalView.setUint16(0x2d0d, crystalSum, true);
      crystalBytes.copyWithin(0x1209, 0x2009, 0x2b83);
      crystalView.setUint16(0x1f0d, crystalSum, true);
      const parsedCrystal = parseSaveBuffer(crystalBytes.buffer, "crystal.sav");
      expect(parsedCrystal.gameHint).toBe("crystal");
      expect(parsedCrystal.playtimeSeconds).toBe(expectedSeconds);

      // Gold/Silver (INT): pokegold.sym wPlayerData = 01:D1A1 (file 0x2009),
      // wGameTimeHours = 01:D1EB (BE u16 @ 0x2053), Minutes @ 0x2055, Seconds @ 0x2056, Frames @ 0x2057.
      const gsBytes = new Uint8Array(0x8000);
      const gsView = new DataView(gsBytes.buffer);
      gsView.setUint16(0x2009, 31337, false);
      gsBytes.set(encodeGen12Ascii("GOLD", 11), 0x200b);
      for (let i = 0x2020; i < 0x2050; i += 1) gsBytes[i] = (i * 7) & 0xff; // non-blank trainer region
      gsView.setUint16(0x2053, hours, false);
      gsBytes[0x2055] = minutes;
      gsBytes[0x2056] = seconds;
      gsBytes[0x2057] = frames;
      gsBytes[0x288a] = 0;
      gsBytes[0x288b] = 0xff;
      let gsSum = 0;
      for (let i = 0x2009; i <= 0x2d68; i += 1) gsSum = (gsSum + gsBytes[i]) & 0xffff;
      gsView.setUint16(0x2d69, gsSum, true);
      const parsedGs = parseSaveBuffer(gsBytes.buffer, "gold.sav");
      expect(parsedGs.gameHint).toBe("gold");
      expect(parsedGs.playtimeSeconds).toBe(expectedSeconds);
    }
  });

  it("parses Gen 6 X decrypted 3DS main save", () => {
    const bytes = new Uint8Array(GEN6_XY_SIZE);
    const view = new DataView(bytes.buffer);
    const bo = GEN6_XY_SIZE - 0x200;

    // MyStatus (block 17 @ 0x14000, len 0x170)
    view.setUint16(0x14000, 11111, true);
    bytes[0x14004] = 24; // X
    encodeUtf16Zero(view, 0x14048, "Calem", 12);

    // Misc (block 11 @ 0x04200, len 0x140)
    bytes[0x0420c] = 0b00011111; // 5 Kalos badges

    // BoxLayout (block 12 @ 0x04400)
    encodeUtf16Zero(view, 0x04400, "RIP", 16);

    // Party (block 18 @ 0x14200, len 0x61C)
    bytes[0x14200 + 6 * 0x104] = 1;
    bytes.set(
      buildEncryptedPk67({
        gen: 6,
        isParty: true,
        ec: 0x12345678,
        otid: 11111,
        species: 656, // Froakie
        level: 15,
        exp: 2500,
        abilityId: 67, // torrent
        natureIndex: 10, // timid
        heldItemId: 234, // leftovers
        moves: [145, 98],
        nickname: "Kero",
        metLocationId: 10, // Aquacorde Town
      }),
      0x14200,
    );

    // Write BEEF CRC-16-CCITT for blocks 17 (MyStatus) and 18 (Party)
    view.setUint16(bo + 0x14 + 17 * 8 + 6, crc16Ccitt(bytes, 0x14000, 0x170), true);
    view.setUint16(bo + 0x14 + 18 * 8 + 6, crc16Ccitt(bytes, 0x14200, 0x61c), true);

    const parsed = parseSaveBuffer(bytes.buffer, "main");
    expect(parsed.generation).toBe(6);
    expect(parsed.gameHint).toBe("x");
    expect(parsed.trainerName).toBe("Calem");
    expect(parsed.badgeCount).toBe(5);
    expect(parsed.party).toHaveLength(1);
    expect(parsed.party[0].speciesNationalId).toBe(656);
    expect(parsed.party[0].nickname).toBe("Kero");
    expect(parsed.boxMeta[0].name).toBe("RIP");
  });

  it("parses Gen 7 Ultra Sun decrypted 3DS main save with Hyper Training & Grand Trials", () => {
    const bytes = new Uint8Array(GEN7_USUM_SIZE);
    const view = new DataView(bytes.buffer);
    const bo = GEN7_USUM_SIZE - 0x200;

    // MyStatus (block 3 @ 0x01400, len 0xC0)
    view.setUint16(0x01400, 33333, true);
    bytes[0x01404] = 32; // Ultra Sun
    encodeUtf16Zero(view, 0x01438, "Elio", 12);

    // Misc (block 9 @ 0x04400): Stamps bits 1 & 2 (Melemele + Akala Grand Trials)
    view.setUint32(0x04408, (0b00110) << 4, true);

    // Party (block 4 @ 0x01600, len 0x61C)
    bytes[0x01600 + 6 * 0x104] = 1;
    bytes.set(
      buildEncryptedPk67({
        gen: 7,
        isParty: true,
        ec: 0x00024680,
        otid: 33333,
        species: 722, // Rowlet
        level: 17,
        exp: 3800,
        abilityId: 65, // overgrow
        natureIndex: 3, // adamant
        heldItemId: 0,
        moves: [33, 64],
        nickname: "Hoot",
        metLocationId: 6, // Route 1
        hyperTrainFlags: 0b00100010, // ATK (bit 1) + SPE (bit 5) Hyper Trained
      }),
      0x01600,
    );

    // Write BEEF CRC16Invert for blocks 3 (MyStatus) and 4 (Party)
    view.setUint16(bo + 0x14 + 3 * 8 + 6, crc16Invert(bytes, 0x01400, 0xc0), true);
    view.setUint16(bo + 0x14 + 4 * 8 + 6, crc16Invert(bytes, 0x01600, 0x61c), true);

    const parsed = parseSaveBuffer(bytes.buffer, "main");
    expect(parsed.generation).toBe(7);
    expect(parsed.gameHint).toBe("ultra-sun");
    expect(parsed.trainerName).toBe("Elio");
    expect(parsed.badgeCount).toBe(2);
    expect(parsed.badgeNumbers).toEqual([1, 2]);
    expect(parsed.party[0].speciesNationalId).toBe(722);
    expect(parsed.party[0].ivs.attack).toBe(31); // Hyper Trained
    expect(parsed.party[0].ivs.speed).toBe(31); // Hyper Trained
    expect(parsed.party[0].ivs.hp).toBe(10); // Unchanged
  });

  it("parses Gen 8 Sword SwishCrypto main save with minted nature & Gen 8 held item", () => {
    const statusBuf = new Uint8Array(0xd4);
    const statusView = new DataView(statusBuf.buffer);
    statusView.setUint16(0xa0, 55555, true);
    statusBuf[0xa4] = 44; // Sword
    encodeUtf16Zero(statusView, 0xb0, "Victor", 12);

    const miscBuf = new Uint8Array(0x120);
    miscBuf[0x00] = 0b00111111; // 6 Galar badges

    const partyBuf = new Uint8Array(6 * 0x158 + 1);
    partyBuf[6 * 0x158] = 1;
    partyBuf.set(
      buildEncryptedPk89({
        ec: 0x11223344,
        otid: 55555,
        speciesRaw: 813, // Scorbunny
        level: 20,
        exp: 6000,
        abilityId: 66, // blaze
        natureIndex: 15, // modest original
        mintedNatureIndex: 13, // jolly mint
        heldItemId: 1120, // heavy-duty-boots
        moves: [52, 98],
        nickname: "Hop",
        metLocationId: 12, // Galar Route 1
      }),
      0,
    );

    const buf = encodeSwishCryptoSave([
      { key: 0xf25c070e, type: "object", data: statusBuf },
      { key: 0x1b882b09, type: "object", data: miscBuf },
      { key: 0x2985fe5d, type: "object", data: partyBuf },
    ]);

    const parsed = parseSaveBuffer(buf, "main");
    expect(parsed.generation).toBe(8);
    expect(parsed.gameHint).toBe("sword");
    expect(parsed.trainerName).toBe("Victor");
    expect(parsed.badgeCount).toBe(6);
    expect(parsed.party[0].speciesNationalId).toBe(813);
    expect(parsed.party[0].natureIndex).toBe(13); // Jolly mint wins

    const run = createNewRun("sword", "Sword Run", ["first-encounter"]);
    const plan = buildSaveSyncPlan(parsed, swordBundle, run);
    expect(plan.items[0].record.heldItem).toBe("heavy-duty-boots");
    expect(plan.items[0].record.locationId).toBe(STARTER_LOCATION_ID);
    expect(plan.items[0].record.nature).toBe("jolly");
  });

  it("parses Gen 8 Brilliant Diamond SaveData.bin", () => {
    const bytes = new Uint8Array(0xe9828);
    const view = new DataView(bytes.buffer);
    view.setUint32(0x00, 0x25, true); // BDSP v1.0 revision
    encodeUtf16Zero(view, 0x79bb4, "Lucas", 12);
    view.setUint16(0x79bb4 + 0x1c, 61234, true);
    bytes[0x79bb4 + 0x29] = 4; // 4 Sinnoh badges
    bytes[0x79bb4 + 0x2b] = 0; // Brilliant Diamond

    bytes[0x14098 + 6 * 0x158] = 1;
    bytes.set(
      buildEncryptedPk89({
        ec: 0x22334455,
        otid: 61234,
        speciesRaw: 387, // Turtwig
        level: 16,
        exp: 3100,
        abilityId: 65, // overgrow
        natureIndex: 3, // adamant
        heldItemId: 0,
        moves: [33, 75],
        nickname: "Twiggy",
        metLocationId: 0,
      }),
      0x14098,
    );

    const parsed = parseSaveBuffer(bytes.buffer, "SaveData.bin");
    expect(parsed.generation).toBe(8);
    expect(parsed.gameHint).toBe("brilliant-diamond");
    expect(parsed.trainerName).toBe("Lucas");
    expect(parsed.badgeCount).toBe(4);
    expect(parsed.party[0].speciesNationalId).toBe(387);
    expect(parsed.party[0].nickname).toBe("Twiggy");
  });

  it("parses Gen 9 Scarlet SwishCrypto main save with internal species mapping & non-linear gyms", () => {
    const statusBuf = new Uint8Array(0x60);
    const statusView = new DataView(statusBuf.buffer);
    statusView.setUint16(0x00, 12121, true);
    statusBuf[0x04] = 50; // Scarlet
    encodeUtf16Zero(statusView, 0x10, "Juliana", 12);

    const partyBuf = new Uint8Array(6 * 0x158 + 1);
    partyBuf[6 * 0x158] = 1;
    partyBuf.set(
      buildEncryptedPk89({
        ec: 0x55667788,
        otid: 12121,
        speciesRaw: 917, // Internal 917 -> National 982 (Dudunsparce)
        level: 40,
        exp: 64000,
        abilityId: 32, // serene-grace
        natureIndex: 5, // bold
        heldItemId: 1880, // booster-energy
        moves: [89, 58],
        nickname: "Noodle",
        metLocationId: 6, // South Province (Area One)
      }),
      0,
    );

    // Beat Gyms #2 (Grass), #3 (Electric), and #8 (Ice) out of order (skipping #1 Bug!)
    const buf = encodeSwishCryptoSave([
      { key: 0xe3e89bd1, type: "object", data: statusBuf },
      { key: 0x3aa1a9ad, type: "object", data: partyBuf },
      { key: 0x8485ac3a, type: "bool", value: false }, // #1 Bug
      { key: 0x26216312, type: "bool", value: true }, // #2 Grass
      { key: 0x815f4601, type: "bool", value: true }, // #3 Electric
      { key: 0x0a9299bc, type: "bool", value: true }, // #8 Ice
    ]);

    const parsed = parseSaveBuffer(buf, "main");
    expect(parsed.generation).toBe(9);
    expect(parsed.gameHint).toBe("scarlet");
    expect(parsed.trainerName).toBe("Juliana");
    expect(parsed.badgeCount).toBe(3);
    expect(parsed.badgeNumbers).toEqual([2, 3, 8]);
    expect(parsed.party[0].speciesNationalId).toBe(982); // Dudunsparce

    const run = createNewRun("scarlet", "Scarlet Run", ["first-encounter"]);
    const plan = buildSaveSyncPlan(parsed, scarletBundle, run);
    expect(plan.items[0].record.pokemonSlug).toBe("dudunsparce-two-segment");
    expect(plan.items[0].record.heldItem).toBe("booster-energy");
    expect(plan.badgesToMark.map((b) => b.badgeNumber)).toEqual([2, 3, 8]);
  });

  it("auto-logs evolved starters to STARTER_LOCATION_ID and matches manual starter encounters", () => {
    // 1. Fresh run + save with evolved Monferno met on Route 201 -> should log at __starter__, not Route 201
    const evolvedSave = parseSaveBuffer(
      buildSyntheticPlatinumDsv({ chimcharSpecies: 391, chimcharLevel: 20 }),
      "platinum.dsv",
    );
    const freshRun = createNewRun("platinum", "Platinum Fresh", ["first-encounter"]);
    const freshPlan = buildSaveSyncPlan(evolvedSave, platinumBundle, freshRun);
    const monfernoFresh = freshPlan.items.find((i) => i.record.pokemonSlug === "monferno");
    expect(monfernoFresh?.record.locationId).toBe(STARTER_LOCATION_ID);

    // 2. Manual run where user already logged Chimchar at __starter__ -> syncing evolved Monferno updates __starter__
    const manualRun = createNewRun("platinum", "Platinum Manual", ["first-encounter"]);
    manualRun.encounters[STARTER_LOCATION_ID] = {
      locationId: STARTER_LOCATION_ID,
      outcome: "caught",
      pokemonSlug: "chimchar",
      nickname: "",
      level: 5,
      status: "party",
      deathNote: "",
      caughtAt: "2026-01-01T00:00:00.000Z",
    };
    const manualPlan = buildSaveSyncPlan(evolvedSave, platinumBundle, manualRun);
    const monfernoMatched = manualPlan.items.find((i) => i.record.pokemonSlug === "monferno");
    expect(monfernoMatched?.kind).toBe("updated");
    expect(monfernoMatched?.record.locationId).toBe(STARTER_LOCATION_ID);
  });

  it("marks all prior story bosses up to the furthest defeated gym leader when syncing badges", () => {
    const parsed = parseSaveBuffer(buildSyntheticPlatinumDsv(), "platinum.dsv");
    const bundleWithStory = {
      ...platinumBundle,
      trainers: {
        ...platinumBundle.trainers,
        "gym-1": { ...platinumBundle.trainers[Object.keys(platinumBundle.trainers)[0]], name: "Roark", trainer_class: "Leader", is_boss: true, badge_number: 1, boss_order: 1, story_order: 10, boss_category: "gym" as const },
        "story-before-2": { ...platinumBundle.trainers[Object.keys(platinumBundle.trainers)[0]], name: "Mars", trainer_class: "Commander", is_boss: false, badge_number: null, boss_order: null, story_order: 15, boss_category: "evil_team" as const },
        "gym-2": { ...platinumBundle.trainers[Object.keys(platinumBundle.trainers)[0]], name: "Gardenia", trainer_class: "Leader", is_boss: true, badge_number: 2, boss_order: 2, story_order: 20, boss_category: "gym" as const },
        "story-after-4": { ...platinumBundle.trainers[Object.keys(platinumBundle.trainers)[0]], name: "Cyrus Final", trainer_class: "Galactic Boss", is_boss: false, badge_number: null, boss_order: null, story_order: 999, boss_category: "evil_team" as const },
      },
    };
    const run = createNewRun("platinum", "Platinum Story Sync", ["first-encounter"]);
    const plan = buildSaveSyncPlan(parsed, bundleWithStory, run);
    expect(plan.storyBossesToMark.some((b) => b.trainerId === "story-before-2")).toBe(true);
    expect(plan.storyBossesToMark.some((b) => b.trainerId === "story-after-4")).toBe(false);

    const updated = applySaveSyncPlan(run, plan);
    expect(updated.beatenTrainers["story-before-2"]?.beaten).toBe(true);
    expect(updated.beatenTrainers["story-after-4"]?.beaten).toBeUndefined();
  });

  it("extracts trainerGender on Renegade Platinum save sync and marks only the active opposite-gender rival beaten", () => {
    const renPlatBundle = loadTestBundle("renegade-platinum");

    // 1. Male player (genderByte = 0) with 1 badge (Roark) and Chimchar starter -> fights Dawn (Chimchar), NOT Lucas!
    const maleSave = parseSaveBuffer(
      buildSyntheticPlatinumDsv({ genderByte: 0, badgeMask: 0b00000001 }),
      "renplat-male.dsv",
    );
    expect(maleSave.trainerGender).toBe("male");
    const maleRun = createNewRun("renegade-platinum", "RenPlat Male", ["first-encounter"]);
    const malePlan = buildSaveSyncPlan(maleSave, renPlatBundle, maleRun, {
      syncBadges: true,
      includeBoxes: false,
      graveBoxIndex: null,
    });
    const maleMarkedIds = malePlan.storyBossesToMark.map((b) => b.trainerId);
    expect(maleMarkedIds).toContain("dawn-route-202-chimchar");
    expect(maleMarkedIds.some((id) => id.startsWith("lucas-"))).toBe(false);
    expect(maleMarkedIds).not.toContain("dawn-route-202-piplup");
    const syncedMaleRun = applySaveSyncPlan(maleRun, malePlan);
    expect(syncedMaleRun.playerGender).toBe("male");
    expect(syncedMaleRun.beatenTrainers["dawn-route-202-chimchar"]?.beaten).toBe(true);
    expect(syncedMaleRun.beatenTrainers["lucas-route-202-chimchar"]).toBeUndefined();

    // 2. Female player (genderByte = 1) with 1 badge (Roark) and Chimchar starter -> fights Lucas (Chimchar), NOT Dawn!
    const femaleSave = parseSaveBuffer(
      buildSyntheticPlatinumDsv({ genderByte: 1, badgeMask: 0b00000001 }),
      "renplat-female.dsv",
    );
    expect(femaleSave.trainerGender).toBe("female");
    const femaleRun = createNewRun("renegade-platinum", "RenPlat Female", ["first-encounter"]);
    const femalePlan = buildSaveSyncPlan(femaleSave, renPlatBundle, femaleRun, {
      syncBadges: true,
      includeBoxes: false,
      graveBoxIndex: null,
    });
    const femaleMarkedIds = femalePlan.storyBossesToMark.map((b) => b.trainerId);
    expect(femaleMarkedIds).toContain("lucas-route-202-chimchar");
    expect(femaleMarkedIds.some((id) => id.startsWith("dawn-"))).toBe(false);
    const syncedFemaleRun = applySaveSyncPlan(femaleRun, femalePlan);
    expect(syncedFemaleRun.playerGender).toBe("female");
    expect(syncedFemaleRun.beatenTrainers["lucas-route-202-chimchar"]?.beaten).toBe(true);
    expect(syncedFemaleRun.beatenTrainers["dawn-route-202-chimchar"]).toBeUndefined();
  });
});

describe("bughunt regressions: reconciler never re-binds records that belong to another save Pokémon", () => {
  const spread = { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 };
  const mon = (over: Partial<ParsedSavePokemon>): ParsedSavePokemon => ({
    saveIdentity: "g4:00000001:1", speciesNationalId: 396, formIndex: 0, nickname: "", level: 10, exp: 0,
    abilityId: null, abilitySlot: null, natureIndex: null, heldItemId: 0, moveIds: [], ivs: spread, evs: spread,
    metLocationId: 0, isEgg: false, isParty: false, boxIndex: 0, boxSlot: 0, ...over,
  });
  const save = (mons: ParsedSavePokemon[]): ParsedSaveFile => ({
    generation: 4, gameHint: "platinum", gameHintLabel: "Gen 4 · Platinum", locationTable: "gen4", trainerName: "Dawn",
    trainerId: 1, badgeCount: 0, party: mons.filter((m) => m.isParty), boxes: mons.filter((m) => !m.isParty), boxMeta: [], fileName: "pt.sav",
  });
  const deadBob = {
    locationId: "sinnoh-route-202", outcome: "caught" as const, pokemonSlug: "starly", nickname: "Bob", level: 12,
    status: "dead" as const, deathNote: "Crit by Roark", caughtAt: "2024-01-01T00:00:00.000Z", saveIdentity: "g4:0000dead:1",
  };
  const opts = { syncBadges: false, includeBoxes: true, graveBoxIndex: null };

  it("a new Pokémon reusing a dead Pokémon's nickname is not marked dead and does not overwrite the dead record", () => {
    const run = { ...createNewRun("platinum", "Pt", []), encounters: { [deadBob.locationId]: deadBob } };
    // The dead Bob was released in-game; a new live Bidoof (#399) is also nicknamed "Bob" in honour of it.
    const plan = buildSaveSyncPlan(save([mon({ saveIdentity: "g4:00000b0b:1", speciesNationalId: 399, nickname: "Bob", isParty: true, partySlot: 0 })]), platinumBundle, run, opts);
    expect(plan.items[0].kind).toBe("added");
    expect(plan.items[0].record.status).toBe("party");
    const next = applySaveSyncPlan(run, plan);
    expect(next.encounters[deadBob.locationId]).toEqual(deadBob);
  });

  it("a second Pokémon met on the same route does not take over that route's already-synced (dead) record", () => {
    const run = { ...createNewRun("platinum", "Pt", []), encounters: { [deadBob.locationId]: deadBob } };
    // metLocationId 17 = sinnoh-route-202 (same route as dead Bob), different Pokémon.
    const plan = buildSaveSyncPlan(save([mon({ saveIdentity: "g4:00000c0c:1", speciesNationalId: 403, metLocationId: 17 })]), platinumBundle, run, opts);
    expect(plan.items[0].kind).toBe("added");
    expect(plan.items[0].record.status).toBe("box");
    expect(plan.items[0].record.locationId).not.toBe(deadBob.locationId);
    expect(applySaveSyncPlan(run, plan).encounters[deadBob.locationId]).toEqual(deadBob);
  });

  it("a location override in the import modal cannot overwrite another synced Pokémon's encounter", () => {
    const run = { ...createNewRun("platinum", "Pt", []), encounters: { [deadBob.locationId]: deadBob } };
    const added = mon({ saveIdentity: "g4:00000d0d:1", speciesNationalId: 403 });
    const plan = buildSaveSyncPlan(save([added]), platinumBundle, run, opts);
    expect(plan.items[0].kind).toBe("added");
    const next = applySaveSyncPlan(run, plan, { [added.saveIdentity]: deadBob.locationId });
    expect(next.encounters[deadBob.locationId]).toEqual(deadBob);
    expect(Object.values(next.encounters).some((r) => r.saveIdentity === added.saveIdentity)).toBe(true);
  });
});

describe("bughunt regressions: syncing a save from a different game of the same generation is flagged", () => {
  const parsedAs = (generation: ParsedSaveFile["generation"], gameHint: string, gameHintLabel: string): ParsedSaveFile => ({
    generation, gameHint, gameHintLabel, trainerName: "T", trainerId: 1, badgeCount: 0, party: [], boxes: [], boxMeta: [], fileName: "x.sav",
  });
  const diamond = parsedAs(4, "diamond", "Gen 4 · Diamond / Pearl");
  const hgss = parsedAs(4, "heartgold", "Gen 4 · HeartGold / SoulSilver");
  const pt = parsedAs(4, "platinum", "Gen 4 · Platinum");
  const frlg = parsedAs(3, "firered", "Gen 3 · FireRed / LeafGreen");
  const rs = parsedAs(3, "ruby", "Gen 3 · Ruby / Sapphire");
  const emerald = parsedAs(3, "emerald", "Gen 3 · Emerald");

  it("warns for Diamond/Pearl or HGSS saves in a Platinum run, but not for a Platinum save", () => {
    expect(getSaveGameMismatchWarning(diamond, platinumBundle)).toMatch(/Diamond \/ Pearl.*Platinum/);
    expect(getSaveGameMismatchWarning(hgss, platinumBundle)).toMatch(/HeartGold \/ SoulSilver/);
    expect(getSaveGameMismatchWarning(pt, platinumBundle)).toBeNull();
  });

  it("compares ROM hacks against their base game (Renegade Platinum accepts Platinum saves, flags Diamond saves)", () => {
    const rp = loadTestBundle("renegade-platinum");
    expect(getSaveGameMismatchWarning(pt, rp)).toBeNull();
    expect(getSaveGameMismatchWarning(diamond, rp)).toMatch(/ROM hack/);
  });

  it("Gen 3: flags FRLG vs Hoenn and RS in an Emerald run, but not an 'Emerald' result in an RS run (may be RS with Battle Tower data)", () => {
    const emeraldBundle = loadTestBundle("emerald");
    const rubyBundle = loadTestBundle("ruby");
    const fireredBundle = loadTestBundle("firered");
    expect(getSaveGameMismatchWarning(frlg, emeraldBundle)).toMatch(/FireRed \/ LeafGreen/);
    expect(getSaveGameMismatchWarning(emerald, fireredBundle)).not.toBeNull();
    expect(getSaveGameMismatchWarning(rs, emeraldBundle)).not.toBeNull();
    expect(getSaveGameMismatchWarning(emerald, emeraldBundle)).toBeNull();
    expect(getSaveGameMismatchWarning(emerald, rubyBundle)).toBeNull();
    expect(getSaveGameMismatchWarning(frlg, fireredBundle)).toBeNull();
  });

  it("never flags custom-save-layout ROM hacks (Radical Red, Run & Bun) and leaves cross-generation saves to the generation warning", () => {
    expect(getSaveGameMismatchWarning(rs, loadTestBundle("run-and-bun"))).toBeNull();
    expect(getSaveGameMismatchWarning(emerald, loadTestBundle("radical-red"))).toBeNull();
    expect(getSaveGameMismatchWarning(parsedAs(5, "black", "Gen 5 · Black / White"), platinumBundle)).toBeNull();
  });

  it("flags BW vs B2W2, XY vs ORAS, SM vs USUM and SwSh vs BDSP", () => {
    expect(getSaveGameMismatchWarning(parsedAs(5, "black", "Gen 5 · Black / White"), loadTestBundle("black-2"))).not.toBeNull();
    expect(getSaveGameMismatchWarning(parsedAs(6, "x", "Gen 6 · X"), loadTestBundle("omega-ruby"))).not.toBeNull();
    expect(getSaveGameMismatchWarning(parsedAs(7, "sun", "Gen 7 · Sun"), loadTestBundle("ultra-moon"))).not.toBeNull();
    expect(getSaveGameMismatchWarning(parsedAs(8, "brilliant-diamond", "Gen 8 · Brilliant Diamond"), swordBundle)).not.toBeNull();
    expect(getSaveGameMismatchWarning(parsedAs(6, "y", "Gen 6 · Y"), loadTestBundle("x"))).toBeNull();
  });

  it("surfaces the warning on the sync plan for a real parsed Platinum save imported into a Diamond run", () => {
    const parsed = parseSaveBuffer(buildSyntheticPlatinumDsv(), "pt.dsv");
    const diamondBundle = loadTestBundle("diamond");
    const plan = buildSaveSyncPlan(parsed, diamondBundle, createNewRun("diamond", "D", []));
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toMatch(/Platinum.*Diamond/);
    expect(buildSaveSyncPlan(parsed, platinumBundle, createNewRun("platinum", "Pt", [])).warnings).toEqual([]);
  });
});

describe("Gen 3 game detection (PKHeX GetVersionG3SAV rule)", () => {
  const section0 = (code: number, emeraldOnlyData: boolean): Uint8Array => {
    const bytes = new Uint8Array(0x1000);
    new DataView(bytes.buffer).setUint32(0xac, code, true);
    if (emeraldOnlyData) bytes[0x0f2b] = 1;
    return bytes;
  };

  it("treats a Ruby/Sapphire save with Battle Tower data at 0xAC as Ruby/Sapphire, not Emerald", () => {
    expect(detectGen3Variant(section0(0x12345678, false), 0)).toBe("rs");
    expect(detectGen3Variant(section0(0x12345678, true), 0)).toBe("emerald");
    expect(detectGen3Variant(section0(0, false), 0)).toBe("rs");
    expect(detectGen3Variant(section0(1, true), 0)).toBe("frlg");
  });

  it("ignores data outside 0x890..0xF2C when deciding", () => {
    const bytes = section0(0x12345678, false);
    bytes[0x088f] = 1;
    bytes[0x0f2c] = 1;
    expect(detectGen3Variant(bytes, 0)).toBe("rs");
  });
});

describe("Gen 4 character table and decodeGen4String (PKHeX TableINT / pokeplatinum charmap)", () => {
  const wordsToView = (words: readonly number[]): DataView => {
    const buf = new Uint8Array(words.length * 2);
    const view = new DataView(buf.buffer);
    words.forEach((w, i) => view.setUint16(i * 2, w, true));
    return view;
  };

  it("decodes hand-written 16-bit code arrays for real Gen 4 species and punctuation", () => {
    const cases: readonly [string, readonly number[]][] = [
      ["Ho-Oh", [0x0132, 0x0153, 0x01be, 0x0139, 0x014c, 0xffff]],
      ["Nidoran♂", [0x0138, 0x014d, 0x0148, 0x0153, 0x0156, 0x0145, 0x0152, 0x01bb, 0xffff]],
      ["Nidoran♀", [0x0138, 0x014d, 0x0148, 0x0153, 0x0156, 0x0145, 0x0152, 0x01bc, 0xffff]],
      ["Mr. Mime", [0x0137, 0x0156, 0x01ae, 0x01de, 0x0137, 0x014d, 0x0151, 0x0149, 0xffff]],
      ["Porygon-Z", [0x013a, 0x0153, 0x0156, 0x015d, 0x014b, 0x0153, 0x0152, 0x01be, 0x0144, 0xffff]],
      ["Flabébé", [0x0130, 0x0150, 0x0145, 0x0146, 0x0188, 0x0146, 0x0188, 0xffff]],
      ["(Q&A)", [0x01b9, 0x013b, 0x01c2, 0x012b, 0x01ba, 0xffff]],
      ["Farfetch'd", [0x0130, 0x0145, 0x0156, 0x014a, 0x0149, 0x0158, 0x0147, 0x014c, 0x01b3, 0x0148, 0xffff]],
    ];
    for (const [expected, words] of cases) {
      expect(decodeGen4String(wordsToView(words), 0, words.length)).toBe(expected);
    }
  });

  it("decodes the entire 0x01AB..0x01C6 punctuation/symbol span at its exact Gen 4 codes", () => {
    const expected: readonly [number, string][] = [
      [0x01ab, "!"], [0x01ac, "?"], [0x01ad, ","], [0x01ae, "."], [0x01af, "…"],
      [0x01b0, "･"], [0x01b1, "/"], [0x01b2, "‘"], [0x01b3, "'"], [0x01b4, "“"],
      [0x01b5, "”"], [0x01b6, "„"], [0x01b7, "«"], [0x01b8, "»"], [0x01b9, "("],
      [0x01ba, ")"], [0x01bb, "♂"], [0x01bc, "♀"], [0x01bd, "+"], [0x01be, "-"],
      [0x01bf, "*"], [0x01c0, "#"], [0x01c1, "="], [0x01c2, "&"], [0x01c3, "~"],
      [0x01c4, ":"], [0x01c5, ";"], [0x01c6, "♠"],
    ];
    for (const [code, glyph] of expected) {
      expect(decodeGen4String(wordsToView([code, 0xffff]), 0, 2)).toBe(glyph);
    }
  });

  it("decodes European accented letters and Western symbols from hand-written code arrays", () => {
    // French "Évoli" (Eevee), German "Glühend", Spanish "¡Niño!", and extra symbols
    expect(decodeGen4String(wordsToView([0x0168, 0x015a, 0x0153, 0x0150, 0x014d, 0xffff]), 0, 6)).toBe("Évoli");
    expect(decodeGen4String(wordsToView([0x0131, 0x0150, 0x019b, 0x014c, 0x0149, 0x0152, 0x0148, 0xffff]), 0, 8)).toBe("Glühend");
    expect(decodeGen4String(wordsToView([0x01a9, 0x0138, 0x014d, 0x0190, 0x0153, 0x01ab, 0xffff]), 0, 7)).toBe("¡Niño!");
    expect(
      decodeGen4String(
        wordsToView([0x0163, 0x0175, 0x017b, 0x017e, 0x0186, 0x019f, 0x01a0, 0x01a8, 0x01d0, 0x01d1, 0x01d2, 0x01e8, 0x01e9, 0xffff]),
        0,
        14,
      ),
    ).toBe("ÄÖÜßçŒœ$@♪%°_");
  });

  it("stops at 0xFFFF and 0x0000 terminators and keeps decode/encode maps bijective over canonical codes", () => {
    expect(decodeGen4String(wordsToView([0x0132, 0x014d, 0x0000, 0x01ab]), 0, 4)).toBe("Hi");
    expect(decodeGen4String(wordsToView([0x0132, 0x014d, 0xffff, 0x01ab]), 0, 4)).toBe("Hi");
    for (const [code, ch] of GEN4_CODE_TO_CHAR) {
      expect(GEN4_CHAR_TO_CODE.get(ch)).toBe(code);
    }
  });
});

describe("isLegacyGen4Decoding", () => {
  it("recognises strings produced by the pre-fix Gen 4 decoder for dropped accents and shifted punctuation", () => {
    expect(isLegacyGen4Decoding("lea", "Élea")).toBe(true);
    expect(isLegacyGen4Decoding("LEA", "Élea")).toBe(true);
    expect(isLegacyGen4Decoding("lea", "E\u0301lea")).toBe(true); // NFD current input
    expect(isLegacyGen4Decoding("HO#OH", "HO-OH")).toBe(true);
    expect(isLegacyGen4Decoding("Porygon#Z", "Porygon-Z")).toBe(true);
    expect(isLegacyGen4Decoding("Nidoran+", "Nidoran♂")).toBe(true);
    expect(isLegacyGen4Decoding("Nidoran-", "Nidoran♀")).toBe(true);
  });

  it("matches codes the old decoder dropped (including the \\0 punct slot) or remapped", () => {
    expect(isLegacyGen4Decoding("ab", "a･b")).toBe(true); // 0x01B0 was \0 in legacy table
    expect(isLegacyGen4Decoding("Ash", "$Ash:♪")).toBe(true); // 0x01A8, 0x01C4, 0x01D1 dropped
    expect(isLegacyGen4Decoding("", "É")).toBe(true); // all codes dropped -> trimmed empty
    expect(isLegacyGen4Decoding("é", "♠")).toBe(true); // 0x01C6 decoded as é before fix
  });

  it("returns false for genuinely different names and unencodable inputs", () => {
    expect(isLegacyGen4Decoding("Lucas", "Dawn")).toBe(false);
    expect(isLegacyGen4Decoding("Élea", "lea")).toBe(false); // reversed direction must not match
    expect(isLegacyGen4Decoding("Dawn", "Dawn😀")).toBe(false);
    expect(isLegacyGen4Decoding("Ho[Oh]", "Ho[Oh]")).toBe(false);
  });

  it("handles identical strings according to the old decoder rule while trainer comparison never flags them", () => {
    // Unshifted ASCII produced identical output under the old decoder; accented/shifted names did not.
    expect(isLegacyGen4Decoding("Dawn", "Dawn")).toBe(true);
    expect(isLegacyGen4Decoding("Élea", "Élea")).toBe(false);
    expect(isLegacyGen4Decoding("HO-OH", "HO-OH")).toBe(false);

    // Direct equality is checked first in trainer comparison, so identical names never mismatch.
    expect(isTrainerNameMismatch("Dawn", "Dawn", 4)).toBe(false);
    expect(isTrainerNameMismatch("Élea", "Élea", 4)).toBe(false);
  });
});
