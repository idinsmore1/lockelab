import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createNewRun, runStoreReducer } from "../../state/runStore";
import type { GameBundle } from "../../types/bundle";
import {
  BLOCK_SHUFFLE_ORDERS,
  crc16Ccitt,
  cryptGen45Words,
  sumUint16Words,
} from "./crypto";
import { parseSaveBuffer } from "./detect";
import { applySaveSyncPlan, buildSaveSyncPlan } from "./reconcile";
import { SaveParseError } from "./types";

const platinumBundle = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../../../dist/games/platinum.json"), "utf8"),
) as GameBundle;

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
      let code = 0x01de;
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

  // Section 0: Emerald gameCode (non-0, non-1), Trainer "May", TID 12345
  bytes.set(encodeGen3Ascii("May", 8), 0x0000);
  view.setUint16(0x000a, 12345, true);
  view.setUint32(0x00ac, 0x12345678, true); // Emerald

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

  // Section 2: 3 Emerald badges (flags 0x867, 0x868, 0x869 from flagsStart 0x1270)
  const sec2 = 0x2000;
  for (let b = 0; b < 3; b += 1) {
    const flag = 0x867 + b;
    bytes[sec2 + 0x1270 + (flag >> 3)] |= 1 << (flag & 7);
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
    view.setUint16(dOff + 0x10, params.metLocationId, true);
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
  chimcharSpecies?: number;
  chimcharLevel?: number;
}): ArrayBuffer {
  const rawLen = 0x80000;
  const bytes = new Uint8Array(rawLen + 122);
  const view = new DataView(bytes.buffer);

  // Platinum General block (size 0xCF2C, footer 20 bytes)
  encodeGen4Ascii(view, 0x0068, "Dawn", 8);
  view.setUint16(0x0078, 54321, true);
  view.setUint8(0x0082, 0b00001111); // 4 badges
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
  encodeGen4Ascii(view, storageOff + 0x11ee4 + 1 * 40, "Dead", 20);

  // Write CRC-16-CCITT footers for Platinum General & Storage blocks
  const genCrc = crc16Ccitt(bytes, 0, 0xcf2c - 20);
  view.setUint16(0xcf2c - 2, genCrc, true);
  const storCrc = crc16Ccitt(bytes, storageOff, 0x121e4 - 20);
  view.setUint16(storageOff + 0x121e4 - 2, storCrc, true);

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
  view.setUint8(0x21e04, 0b00000011); // 2 badges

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
  const b2w2InfoCrc = crc16Ccitt(bytes, 0x25f00, 0x94);
  view.setUint16(0x25f00 + 0x94 + 2, b2w2InfoCrc, true);

  return bytes.buffer;
}

describe("Gen 3–5 binary save parsers", () => {
  it("parses a Gen 3 Emerald .sav with 16-byte RTC footer", () => {
    const parsed = parseSaveBuffer(buildSyntheticGen3EmeraldSave(true), "emerald.sav");
    expect(parsed.generation).toBe(3);
    expect(parsed.gameHint).toBe("emerald");
    expect(parsed.trainerName).toBe("May");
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
    expect(chimcharRec?.status).toBe("party");
    expect(chimcharRec?.level).toBe(14);
    expect(chimcharRec?.ability).toBe("blaze");
    expect(chimcharRec?.nature).toBe("jolly");
    expect(chimcharRec?.saveIdentity).toBeDefined();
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
