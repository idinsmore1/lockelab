import { describe, expect, it } from "vitest";
import { ds, platinumDeposit } from "../../../scripts/synthetic/ds";
import { loadTestBundle } from "../testBundle";
import { BLOCK_SHUFFLE_ORDERS, cryptGen45Words, sumUint16Words } from "./crypto";
import { parseSaveBuffer } from "./detect";
import { applySaveEdits, inspectSaveBufferForEditor } from "./editor";
import { buildSaveWriteContext, encodeGen4String, encodeGen5String, packIvWord } from "./editorHelpers";
import { detectGen4Layout, parseGen4Save } from "./gen4";
import { detectGen5Variant, parseGen5Save } from "./gen5";
import { SaveParseError } from "./types";
import { inspectGen45Save, patchGen45Save } from "./writerGen45";

const BACKUP_OFF = 0x40000;
const MAGIC_INTL = 0x20060623;
const MAGIC_KOR = 0x20070903;

// ---------------------------------------------------------------------------
// Independent from-spec / decomp reference implementations (do not call gen4.ts/gen5.ts)
// ---------------------------------------------------------------------------

function specCrc16Ccitt(bytes: Uint8Array, off: number, len: number): number {
  let crc = 0xffff;
  for (let i = off; i < off + len; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * Matches:
 * - pret/pokediamond `arm9/src/save.c` `sub_020229B8`
 * - pret/pokeplatinum `src/savedata.c` `SaveCheckInfo_CompareCounters`
 * - pret/pokeheartgold `src/save.c` `SaveCounterCompare`
 */
function refCompareCounters(a: number, b: number): -1 | 0 | 1 {
  if (a === 0xffffffff && b === 0) return -1;
  if (a === 0 && b === 0xffffffff) return 1;
  if (a > b) return 1;
  if (a < b) return -1;
  return 0;
}

const GEN4_GEOM = {
  dp: { genSize: 0xc100, storOff: 0xc100, storSize: 0x121e0, footer: 20, moneyOff: 0x78, nameOff: 0x64, partyCountOff: 0x94, partyOff: 0x98, boxOff: 0x0004, boxNamesOff: 0x11ee4 },
  platinum: { genSize: 0xcf2c, storOff: 0xcf2c, storSize: 0x121e4, footer: 20, moneyOff: 0x7c, nameOff: 0x68, partyCountOff: 0x9c, partyOff: 0xa0, boxOff: 0x0004, boxNamesOff: 0x11ee4 },
  hgss: { genSize: 0xf628, storOff: 0xf700, storSize: 0x12310, footer: 16, moneyOff: 0x78, nameOff: 0x64, partyCountOff: 0x94, partyOff: 0x98, boxOff: 0x0000, boxStride: 0x1000, boxModifiedFlagsOff: 0x12004, boxNamesOff: 0x12008 },
} as const;

type Gen4Variant = keyof typeof GEN4_GEOM;
type Sector = 0 | 1;

/**
 * Independent implementation of the Diamond/Pearl & Platinum save-load check:
 * - pret/pokeplatinum `src/savedata.c`: `SaveBlockFooter_Validate` (L327), `SaveBlockFooter_CheckInfo` (L352),
 *   `SaveCheckInfo_CompareSectors` (L390), `SaveData_LoadCheck` (L441), `SaveDataState_Load` (L581)
 * - pret/pokediamond `arm9/src/save.c`: `sub_020228E0` (L209), `sub_0202293C` (L229),
 *   `sub_020229F0` (L265), `sub_02022AD8` (L311), `Save_LoadDynamicRegion` (L388)
 */
function refSinnohLoadCheck(
  bytes: Uint8Array,
  variant: "dp" | "platinum",
  signature = MAGIC_INTL,
): { generalSector: Sector; storageSector: Sector; loadResult: "ok" | "corrupt" } | null {
  const g = GEN4_GEOM[variant];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const checkBlock = (sector: Sector, relOff: number, size: number, blockId: 0 | 1) => {
    const off = sector * BACKUP_OFF + relOff;
    const f = off + size - 20;
    const valid =
      view.getUint32(f + 0x08, true) === size &&
      view.getUint32(f + 0x0c, true) === signature &&
      view.getUint8(f + 0x10) === blockId &&
      view.getUint16(f + 0x12, true) === specCrc16Ccitt(bytes, off, size - 20);
    return {
      valid,
      globalCounter: view.getUint32(f + 0x00, true),
      blockCounter: view.getUint32(f + 0x04, true),
    };
  };

  const normal = [checkBlock(0, 0, g.genSize, 0), checkBlock(1, 0, g.genSize, 0)] as const;
  const boxes = [checkBlock(0, g.storOff, g.storSize, 1), checkBlock(1, g.storOff, g.storSize, 1)] as const;

  const compareSectors = (a: (typeof normal)[0], b: (typeof normal)[0]) => {
    const gd = refCompareCounters(a.globalCounter, b.globalCounter);
    const bd = refCompareCounters(a.blockCounter, b.blockCounter);
    if (a.valid && b.valid) {
      if (gd > 0) return { result: 2, curr: 0 as Sector, stale: 1 as Sector };
      if (gd < 0) return { result: 2, curr: 1 as Sector, stale: 0 as Sector };
      if (bd > 0) return { result: 2, curr: 0 as Sector, stale: 1 as Sector };
      if (bd < 0) return { result: 2, curr: 1 as Sector, stale: 0 as Sector };
      return { result: 2, curr: 0 as Sector, stale: 1 as Sector };
    }
    if (a.valid) return { result: 1, curr: 0 as Sector, stale: -1 };
    if (b.valid) return { result: 1, curr: 1 as Sector, stale: -1 };
    return { result: 0, curr: -1, stale: -1 };
  };

  const nr = compareSectors(normal[0], normal[1]);
  const br = compareSectors(boxes[0], boxes[1]);

  if (nr.result === 0 || br.result === 0) return null; // LOAD_RESULT_EMPTY or LOAD_RESULT_ERROR

  if (nr.result === 2 && br.result === 2) {
    if (normal[nr.curr as Sector].globalCounter === boxes[br.curr as Sector].globalCounter) {
      return { generalSector: nr.curr as Sector, storageSector: br.curr as Sector, loadResult: "ok" };
    }
    return { generalSector: nr.stale as Sector, storageSector: br.curr as Sector, loadResult: "corrupt" };
  }
  if (nr.result === 1 && br.result === 2) {
    if (normal[nr.curr as Sector].globalCounter === boxes[br.curr as Sector].globalCounter) {
      return { generalSector: nr.curr as Sector, storageSector: br.curr as Sector, loadResult: "corrupt" };
    }
    if (normal[nr.curr as Sector].globalCounter === boxes[br.stale as Sector].globalCounter) {
      return { generalSector: nr.curr as Sector, storageSector: br.stale as Sector, loadResult: "corrupt" };
    }
    return null; // LOAD_RESULT_ERROR
  }
  if (nr.result === 2 && br.result === 1) {
    if (normal[nr.curr as Sector].globalCounter === boxes[br.curr as Sector].globalCounter) {
      return { generalSector: nr.curr as Sector, storageSector: br.curr as Sector, loadResult: "ok" };
    }
    return { generalSector: nr.stale as Sector, storageSector: br.curr as Sector, loadResult: "corrupt" };
  }
  return {
    generalSector: nr.curr as Sector,
    storageSector: br.curr as Sector,
    loadResult: nr.curr === br.curr ? "ok" : "corrupt",
  };
}

/**
 * Independent implementation of the HeartGold/SoulSilver save-load check:
 * - pret/pokeheartgold `src/save.c`: `ValidateSaveSectorFooter` (L329),
 *   `SaveSlotCheck_InitFromSavedat` (L350), `SaveSlotCheckCompare` (L391),
 *   `Save_GetSaveFilesStatus` (L429), `Save_LoadDynamicRegion` (L568)
 */
function refHgssLoadCheck(
  bytes: Uint8Array,
  signature = MAGIC_INTL,
): { generalSector: Sector; storageSector: Sector; loadResult: "good" | "slot_fail" } | null {
  const g = GEN4_GEOM.hgss;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const checkChunk = (sector: Sector, relOff: number, size: number, slot: 0 | 1) => {
    const off = sector * BACKUP_OFF + relOff;
    const f = off + size - 16;
    const valid =
      view.getUint32(f + 0x04, true) === size &&
      view.getUint32(f + 0x08, true) === signature &&
      view.getUint16(f + 0x0c, true) === slot &&
      view.getUint16(f + 0x0e, true) === specCrc16Ccitt(bytes, off, size - 16);
    return { valid, count: valid ? view.getUint32(f + 0x00, true) : 0 };
  };

  const main = [checkChunk(0, 0, g.genSize, 0), checkChunk(1, 0, g.genSize, 0)] as const;
  const sub = [checkChunk(0, g.storOff, g.storSize, 1), checkChunk(1, g.storOff, g.storSize, 1)] as const;

  const cmpPair = (a: (typeof main)[0], b: (typeof main)[0]) => {
    const d = refCompareCounters(a.count, b.count);
    if (a.valid && b.valid) {
      return d < 0
        ? { numGood: 2, newer: 1 as Sector, older: 0 as Sector }
        : { numGood: 2, newer: 0 as Sector, older: 1 as Sector };
    }
    if (a.valid) return { numGood: 1, newer: 0 as Sector, older: 2 };
    if (b.valid) return { numGood: 1, newer: 1 as Sector, older: 2 };
    return { numGood: 0, newer: 2, older: 2 };
  };

  const m = cmpPair(main[0], main[1]);
  const s = cmpPair(sub[0], sub[1]);

  if (m.numGood === 0 || s.numGood === 0) return null;

  let sector: Sector | null = null;
  let loadResult: "good" | "slot_fail" = "good";

  if (m.numGood === 2 && s.numGood === 2) {
    if (main[m.newer as Sector].count === sub[m.newer as Sector].count) {
      sector = m.newer as Sector;
      loadResult = "good";
    } else if (main[m.older as Sector].count === sub[m.older as Sector].count) {
      sector = m.older as Sector;
      loadResult = "slot_fail";
    }
  } else if (m.numGood === 1 && s.numGood === 2) {
    if (main[m.newer as Sector].count === sub[m.newer as Sector].count) {
      sector = m.newer as Sector;
      loadResult = "slot_fail";
    }
  } else if (m.numGood === 2 && s.numGood === 1) {
    if (main[m.newer as Sector].count === sub[m.newer as Sector].count) {
      sector = m.newer as Sector;
      loadResult = "good";
    } else if (main[m.older as Sector].count === sub[m.older as Sector].count) {
      sector = m.older as Sector;
      loadResult = "slot_fail";
    }
  } else if (m.newer === s.newer) {
    sector = m.newer as Sector;
    loadResult = "good";
  }

  if (sector === null) return null;
  // Save_LoadDynamicRegion re-validates both chunks of lastGoodSector.
  if (!main[sector].valid || !sub[sector].valid) return null;
  return { generalSector: sector, storageSector: sector, loadResult };
}

/**
 * Independent implementation of HGSS's selective PC-box save engine:
 * - pret/pokeheartgold `src/save.c`: `SaveData_New` (L68-121), `SaveData_TryLoadOnContinue` (L159-174),
 *   `Save_GetSaveFilesStatus` (L429-526), `Save_LoadDynamicRegion` (L568-594),
 *   `Save_WriteManInit`/`Finish` (L613-691), `HandleWriteSaveAsync_PCBoxes` (L1213-1272),
 *   `Save_WritePCBoxes`/`Save_WriteNextPCBox`/`Save_WritePCFooter`/`Save_CalcPCBoxModifiedFlags` (L1274-1398)
 * - pret/pokeheartgold `include/pokemon_storage_system.h` (L17-27): `boxModifiedFlag` u32 @ storage + 0x12004
 */
const HGSS_BOX_ALL_MODIFIED_FLAG = 0x3ffff; // (1 << 18) - 1
const ALL_HGSS_BOXES = Array.from({ length: 18 }, (_, i) => i);

interface HgssSimState {
  genRam: Uint8Array;
  storRam: Uint8Array;
  saveCounter: number;
  lastGoodSector: Sector;
  sectorCleanFlag: [0 | 1, 0 | 1];
  boxModifiedFlags: number;
  pcStorageLastCRC: number;
}

function refHgssBootAndContinue(flash: Uint8Array): HgssSimState {
  const g = GEN4_GEOM.hgss;
  const view = new DataView(flash.buffer, flash.byteOffset, flash.byteLength);
  const checkChunk = (sector: Sector, relOff: number, size: number, slot: 0 | 1) => {
    const off = sector * BACKUP_OFF + relOff;
    const f = off + size - 16;
    const valid =
      view.getUint32(f + 0x04, true) === size &&
      view.getUint32(f + 0x08, true) === MAGIC_INTL &&
      view.getUint16(f + 0x0c, true) === slot &&
      view.getUint16(f + 0x0e, true) === specCrc16Ccitt(flash, off, size - 16);
    return { valid, count: valid ? view.getUint32(f + 0x00, true) : 0 };
  };
  const main = [checkChunk(0, 0, g.genSize, 0), checkChunk(1, 0, g.genSize, 0)] as const;
  const sub = [checkChunk(0, g.storOff, g.storSize, 1), checkChunk(1, g.storOff, g.storSize, 1)] as const;
  const loaded = refHgssLoadCheck(flash);
  if (!loaded) throw new Error("refHgssBootAndContinue: flash has no loadable HGSS save");

  const numGoodMain = (main[0].valid ? 1 : 0) + (main[1].valid ? 1 : 0);
  const numGoodSub = (sub[0].valid ? 1 : 0) + (sub[1].valid ? 1 : 0);
  const sectorCleanFlag: [0 | 1, 0 | 1] = [1, 1];
  if (loaded.loadResult === "good") {
    if (numGoodMain === 2 && numGoodSub === 2) {
      sectorCleanFlag[0] = 0;
      sectorCleanFlag[1] = 0;
    } else if (numGoodMain === 1 && numGoodSub === 1) {
      sectorCleanFlag[loaded.generalSector] = 0;
    }
  }

  // Save_LoadDynamicRegion (L568-594)
  const sectorOff = loaded.generalSector * BACKUP_OFF;
  const genRam = flash.slice(sectorOff, sectorOff + g.genSize);
  const storRam = flash.slice(sectorOff + g.storOff, sectorOff + g.storOff + g.storSize);
  const storView = new DataView(storRam.buffer);
  const pcStorageLastCRC = specCrc16Ccitt(storRam, 0, 18 * g.boxStride);

  // SaveData_New (L95-99): capture boxModifiedFlag from flash when LOAD_STATUS_IS_GOOD
  const boxModifiedFlags =
    loaded.loadResult === "good" ? storView.getUint32(g.boxModifiedFlagsOff, true) : 0;

  // SaveData_TryLoadOnContinue (L170): reset in-RAM PCStorage.boxModifiedFlag to 0
  storView.setUint32(g.boxModifiedFlagsOff, 0, true);

  return {
    genRam,
    storRam,
    saveCounter: main[loaded.generalSector].count,
    lastGoodSector: loaded.generalSector,
    sectorCleanFlag,
    boxModifiedFlags,
    pcStorageLastCRC,
  };
}

function refHgssSelectiveSave(
  flash: Uint8Array,
  state: HgssSimState,
): { target: Sector; saveCounter: number; copiedBoxes: number[] } {
  const g = GEN4_GEOM.hgss;
  const storView = new DataView(state.storRam.buffer);
  const pcSize = 18 * g.boxStride; // 0x12000
  const storDataLen = g.storSize - g.footer; // 0x12300

  // Save_WriteManInit (L613-629)
  state.saveCounter = (state.saveCounter + 1) >>> 0;
  const target: Sector = state.lastGoodSector === 0 ? 1 : 0;

  // HandleWriteSaveAsync_NormalData (L631-672): write General body + footer
  writeHgssFooter(state.genRam, 0, g.genSize, 0, state.saveCounter);
  flash.set(state.genRam, target * BACKUP_OFF);

  // HandleWriteSaveAsync_PCBoxes case 0 (L1219-1238) + Save_CalcPCBoxModifiedFlags (L1354-1363)
  let newBoxModifiedFlags =
    (storView.getUint32(g.boxModifiedFlagsOff, true) | state.boxModifiedFlags) >>> 0;
  if (state.sectorCleanFlag[0] || state.sectorCleanFlag[1]) {
    newBoxModifiedFlags = HGSS_BOX_ALL_MODIFIED_FLAG;
  }
  const pcStorageCRC = specCrc16Ccitt(state.storRam, 0, pcSize);
  const countBits = (mask: number) => {
    let n = 0;
    for (let i = 0; i < 18; i += 1) if ((mask >>> i) & 1) n += 1;
    return n;
  };
  if (countBits(newBoxModifiedFlags) === 0 && pcStorageCRC !== state.pcStorageLastCRC) {
    newBoxModifiedFlags = HGSS_BOX_ALL_MODIFIED_FLAG;
    storView.setUint32(g.boxModifiedFlagsOff, HGSS_BOX_ALL_MODIFIED_FLAG, true);
  }

  // SaveSlot_BuildFooter (L1236): CRC is computed over ALL of in-RAM storRam
  writeHgssFooter(state.storRam, 0, g.storSize, 1, state.saveCounter);

  // Save_WritePCBoxes (L1274-1352): write ONLY flagged 0x1000 boxes, then PC footer (0x12000..0x12300)
  const targetStorOff = target * BACKUP_OFF + g.storOff;
  const copiedBoxes: number[] = [];
  for (let b = 0; b < 18; b += 1) {
    if ((newBoxModifiedFlags >>> b) & 1) {
      flash.set(
        state.storRam.subarray(b * g.boxStride, (b + 1) * g.boxStride),
        targetStorOff + b * g.boxStride,
      );
      copiedBoxes.push(b);
    }
  }
  // Save_WritePCFooter (L1351): always writes curBox, boxModifiedFlag, box_names, wallpapers, padding
  flash.set(state.storRam.subarray(pcSize, storDataLen), targetStorOff + pcSize);
  // Save_WriteChunkFooterAsync (L1253): writes the 16-byte SaveChunkFooter
  flash.set(state.storRam.subarray(storDataLen, g.storSize), targetStorOff + storDataLen);

  // Save_WriteManFinish (L674-691)
  state.boxModifiedFlags = storView.getUint32(g.boxModifiedFlagsOff, true);
  state.pcStorageLastCRC = pcStorageCRC;
  storView.setUint32(g.boxModifiedFlagsOff, 0, true);
  state.sectorCleanFlag[target] = 0;
  state.lastGoodSector = target;

  return { target, saveCounter: state.saveCounter, copiedBoxes };
}

/** Previous (buggy) independent per-block picker — used only to prove healthy multi-save parity. */
function legacyPickActiveGen4(
  bytes: Uint8Array,
  variant: Gen4Variant,
): { generalSector: Sector; storageSector: Sector } | null {
  const g = GEN4_GEOM[variant];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pick = (relOff: number, size: number): Sector | null => {
    const check = (sector: Sector) => {
      const off = sector * BACKUP_OFF + relOff;
      const dataLen = size - g.footer;
      if (view.getUint16(off + size - 2, true) !== specCrc16Ccitt(bytes, off, dataLen)) return null;
      return { sector, count: view.getUint32(off + dataLen + (g.footer === 20 ? 4 : 0), true) };
    };
    const a = check(0);
    const b = check(1);
    if (a && b) return b.count > a.count ? 1 : 0;
    return (a ?? b)?.sector ?? null;
  };
  const generalSector = pick(0, g.genSize);
  const storageSector = pick(g.storOff, g.storSize);
  if (generalSector === null || storageSector === null) return null;
  return { generalSector, storageSector };
}

// ---------------------------------------------------------------------------
// Synthetic Gen 4 footer & diff helpers
// ---------------------------------------------------------------------------

function writeSinnohFooter(
  bytes: Uint8Array,
  off: number,
  size: number,
  blockId: 0 | 1,
  globalCounter: number,
  blockCounter: number,
  signature = MAGIC_INTL,
): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataLen = size - 20;
  const f = off + dataLen;
  view.setUint32(f + 0x00, globalCounter >>> 0, true);
  view.setUint32(f + 0x04, blockCounter >>> 0, true);
  view.setUint32(f + 0x08, size, true);
  view.setUint32(f + 0x0c, signature >>> 0, true);
  view.setUint8(f + 0x10, blockId);
  view.setUint8(f + 0x11, 0);
  view.setUint16(f + 0x12, specCrc16Ccitt(bytes, off, dataLen), true);
}

function writeHgssFooter(
  bytes: Uint8Array,
  off: number,
  size: number,
  slot: 0 | 1,
  count: number,
  signature = MAGIC_INTL,
): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataLen = size - 16;
  const f = off + dataLen;
  view.setUint32(f + 0x00, count >>> 0, true);
  view.setUint32(f + 0x04, size, true);
  view.setUint32(f + 0x08, signature >>> 0, true);
  view.setUint16(f + 0x0c, slot, true);
  view.setUint16(f + 0x0e, specCrc16Ccitt(bytes, off, dataLen), true);
}

function expectRegionByteIdentical(before: Uint8Array, after: Uint8Array, start: number, end: number): void {
  for (let i = start; i < end; i += 1) {
    if (before[i] !== after[i]) {
      throw new Error(`Expected byte-identical range [0x${start.toString(16)}, 0x${end.toString(16)}), first diff at 0x${i.toString(16)}`);
    }
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return ab;
}

// ---------------------------------------------------------------------------
// Tests: Problem A — Gen 4 (DP, Platinum, HGSS)
// ---------------------------------------------------------------------------

describe("Gen 4 save block selection & write safety (pret decomp rules)", () => {
  it("Platinum: interrupted full save falls back to stale General A + Storage A, and editor writes only half A", () => {
    const g = GEN4_GEOM.platinum;
    const raw = ds("platinum");
    const view = new DataView(raw.buffer);

    // Simulate interrupted full save: General written to half B (global=19, block=31, money=55555, name="Uncomm"),
    // while Storage was NOT updated yet (Storage A has global=18, block=30; Storage B is stale global=17, block=29).
    raw.copyWithin(BACKUP_OFF, 0, g.genSize);
    view.setUint32(BACKUP_OFF + g.moneyOff, 55555, true);
    encodeGen4String(view, BACKUP_OFF + g.nameOff, "Uncomm", 8);
    writeSinnohFooter(raw, 0, g.genSize, 0, 18, 30);
    writeSinnohFooter(raw, BACKUP_OFF, g.genSize, 0, 19, 31);
    writeSinnohFooter(raw, g.storOff, g.storSize, 1, 18, 30);
    writeSinnohFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 17, 29);

    const expected = refSinnohLoadCheck(raw, "platinum");
    expect(expected).toEqual({ generalSector: 0, storageSector: 0, loadResult: "corrupt" });

    const detected = detectGen4Layout(raw);
    expect(detected?.layout.variant).toBe("platinum");
    expect(detected?.generalOffset).toBe(expected!.generalSector * BACKUP_OFF);
    expect(detected?.storageOffset).toBe(expected!.storageSector * BACKUP_OFF + g.storOff);
    expect(detected?.saveCounter).toBe(30);

    const ctx = buildSaveWriteContext(loadTestBundle("platinum"));
    const parsed = parseSaveBuffer(toArrayBuffer(raw), "platinum.sav");
    expect(parsed.trainerName).toBe("Dawn");
    const snap = inspectSaveBufferForEditor(raw, "platinum.sav", ctx);
    expect(snap.trainer.money).toBe(18500);

    // Edit both general (money + party withdraw target) and storage (withdraw Box 1 slot 1 to party).
    const res = applySaveEdits(
      snap,
      {
        trainerEdit: { money: 43210 },
        pokemonEdits: { "box:0:0": { moveTo: { isParty: true, partySlot: 2 } } },
      },
      ctx,
    );

    // Half B (the uncommitted/ignored half) must remain completely untouched.
    expectRegionByteIdentical(raw, res.bytes, BACKUP_OFF, raw.length);
    // Game rule on edited output selects the exact same pair with valid CRCs.
    expect(refSinnohLoadCheck(res.bytes, "platinum")).toEqual(expected);
    expect(res.reparsed.party.map((m) => m.speciesNationalId)).toEqual([397, 390, 403]);
    expect(res.reparsed.boxes).toHaveLength(0);
    expect(inspectSaveBufferForEditor(res.bytes, "platinum.sav", ctx).trainer.money).toBe(43210);
  });

  it("Platinum: interrupted second full save (2 valid Generals, 1 valid Storage) falls back to stale General matching the sole Storage", () => {
    const g = GEN4_GEOM.platinum;
    const raw = ds("platinum");
    const view = new DataView(raw.buffer);

    // Save 1 wrote General+Storage to half B (global=1, block=1, money=17500).
    // Save 2 (full save) wrote General to half A (global=2, block=2, money=99999) and lost power before writing Storage A.
    view.setUint32(g.moneyOff, 99999, true);
    writeSinnohFooter(raw, 0, g.genSize, 0, 2, 2);
    writeSinnohFooter(raw, BACKUP_OFF, g.genSize, 0, 1, 1);
    raw.fill(0xff, g.storOff, g.storOff + g.storSize); // Storage A never written
    writeSinnohFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 1, 1);

    const expected = refSinnohLoadCheck(raw, "platinum");
    expect(expected).toEqual({ generalSector: 1, storageSector: 1, loadResult: "corrupt" });

    const ctx = buildSaveWriteContext(loadTestBundle("platinum"));
    const snap = inspectSaveBufferForEditor(raw, "platinum.sav", ctx);
    expect(snap.trainer.money).toBe(17500);

    const res = applySaveEdits(snap, { trainerEdit: { money: 25000 } }, ctx);
    expectRegionByteIdentical(raw, res.bytes, 0, BACKUP_OFF);
    expect(refSinnohLoadCheck(res.bytes, "platinum")).toEqual(expected);
    expect(inspectSaveBufferForEditor(res.bytes, "platinum.sav", ctx).trainer.money).toBe(25000);
  });

  it("Diamond/Pearl: interrupted full save follows identical Sinnoh rule (pret/pokediamond sub_02022AD8) and writes only active half", () => {
    const g = GEN4_GEOM.dp;
    const raw = ds("diamond");
    const view = new DataView(raw.buffer);

    // Interrupted full save: General B advanced to global=13 (money=99999), Storage still at global=12 in half A.
    raw.copyWithin(BACKUP_OFF, 0, g.genSize);
    view.setUint32(BACKUP_OFF + g.moneyOff, 99999, true);
    encodeGen4String(view, BACKUP_OFF + g.nameOff, "StaleB", 8);
    writeSinnohFooter(raw, 0, g.genSize, 0, 12, 20);
    writeSinnohFooter(raw, BACKUP_OFF, g.genSize, 0, 13, 21);
    writeSinnohFooter(raw, g.storOff, g.storSize, 1, 12, 20);
    writeSinnohFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 11, 19);

    const expected = refSinnohLoadCheck(raw, "dp");
    expect(expected).toEqual({ generalSector: 0, storageSector: 0, loadResult: "corrupt" });

    const ctx = buildSaveWriteContext(loadTestBundle("diamond"));
    const snap = inspectSaveBufferForEditor(raw, "diamond.sav", ctx);
    expect(snap.parsed.gameHint).toBe("diamond");
    expect(snap.trainer.name).toBe("Lucas");
    expect(snap.trainer.money).toBe(14800);

    const res = applySaveEdits(
      snap,
      {
        trainerEdit: { money: 22222 },
        pokemonEdits: { "party:0": { nickname: "Wing" }, "box:0:0": { nickname: "Bidoofed" } },
      },
      ctx,
    );

    expectRegionByteIdentical(raw, res.bytes, BACKUP_OFF, raw.length);
    expect(refSinnohLoadCheck(res.bytes, "dp")).toEqual(expected);
    expect(res.reparsed.party[0].nickname).toBe("Wing");
    expect(res.reparsed.boxes[0].nickname).toBe("Bidoofed");
  });

  it("Diamond/Pearl: partial General (half B, global=11) pairs with stale Storage B (global=11), not newer Storage A (global=12)", () => {
    const g = GEN4_GEOM.dp;
    const raw = ds("diamond");
    const view = new DataView(raw.buffer);

    // Distinct box 1 names so we verify which Storage copy is read and edited.
    encodeGen4String(view, g.storOff + g.boxNamesOff, "BoxA", 20);
    encodeGen4String(view, BACKUP_OFF + g.storOff + g.boxNamesOff, "BoxB", 20);
    writeSinnohFooter(raw, g.storOff, g.storSize, 1, 12, 20);
    writeSinnohFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 11, 19);
    writeSinnohFooter(raw, BACKUP_OFF, g.genSize, 0, 11, 19);
    // Corrupt General A so only General B is valid (PARTIAL_VALID normal + VALID boxes).
    raw[0x10] ^= 0xff;

    const expected = refSinnohLoadCheck(raw, "dp");
    expect(expected).toEqual({ generalSector: 1, storageSector: 1, loadResult: "corrupt" });

    const ctx = buildSaveWriteContext(loadTestBundle("diamond"));
    const snap = inspectSaveBufferForEditor(raw, "diamond.sav", ctx);
    expect(snap.parsed.boxMeta[0].name).toBe("BoxB");
    expect(snap.trainer.money).toBe(13800); // half B money in ds("diamond")

    const res = applySaveEdits(snap, { pokemonEdits: { "box:0:0": { nickname: "SafeB" } } }, ctx);
    expectRegionByteIdentical(raw, res.bytes, 0, BACKUP_OFF);
    expect(refSinnohLoadCheck(res.bytes, "dp")).toEqual(expected);
    expect(res.reparsed.boxes[0].nickname).toBe("SafeB");
  });

  it("HGSS: damaged Storage A falls back to single sector B for BOTH General and Storage; withdrawing Box 1 -> Party does not lose the Pokémon", () => {
    const g = GEN4_GEOM.hgss;
    const raw = ds("heartgold");
    // Damage Storage A (empty Box 6 region) without fixing its CRC.
    raw[g.storOff + 0x5000] ^= 0xff;

    const expected = refHgssLoadCheck(raw);
    expect(expected).toEqual({ generalSector: 1, storageSector: 1, loadResult: "slot_fail" });

    const detected = detectGen4Layout(raw);
    expect(detected?.layout.variant).toBe("hgss");
    expect(detected?.generalOffset).toBe(BACKUP_OFF);
    expect(detected?.storageOffset).toBe(BACKUP_OFF + g.storOff);
    expect(detected?.saveCounter).toBe(24);

    const ctx = buildSaveWriteContext(loadTestBundle("heartgold"));
    const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
    expect(snap.trainer.money).toBe(21400); // half B money (22400 - 1000)

    // Withdraw Pidgey (#16) from Box 1 slot 1 into party slot 2.
    const res = applySaveEdits(
      snap,
      {
        trainerEdit: { money: 33333 },
        pokemonEdits: { "box:0:0": { moveTo: { isParty: true, partySlot: 2 } } },
      },
      ctx,
    );

    // Half A must remain byte-identical.
    expectRegionByteIdentical(raw, res.bytes, 0, BACKUP_OFF);
    // Game rule on edited output still selects sector 1 with both chunks valid.
    expect(refHgssLoadCheck(res.bytes)).toEqual(expected);
    // Pidgey (#16) is now in sector 1's party and removed from sector 1's box.
    expect(res.reparsed.party.map((m) => m.speciesNationalId)).toEqual([397, 155, 16]);
    expect(res.reparsed.boxes).toHaveLength(0);
    expect(inspectSaveBufferForEditor(res.bytes, "heartgold.sav", ctx).trainer.money).toBe(33333);
  });

  it("HGSS: both halves valid but newer half B has mismatched main/sub counts -> falls back to matching half A", () => {
    const g = GEN4_GEOM.hgss;
    const raw = ds("heartgold");
    const view = new DataView(raw.buffer);

    // Half A: matching count 25 (money=22400). Half B: interrupted save main=26 (money=88888), sub=24.
    view.setUint32(BACKUP_OFF + g.moneyOff, 88888, true);
    writeHgssFooter(raw, 0, g.genSize, 0, 25);
    writeHgssFooter(raw, g.storOff, g.storSize, 1, 25);
    writeHgssFooter(raw, BACKUP_OFF, g.genSize, 0, 26);
    writeHgssFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 24);

    const expected = refHgssLoadCheck(raw);
    expect(expected).toEqual({ generalSector: 0, storageSector: 0, loadResult: "slot_fail" });

    const ctx = buildSaveWriteContext(loadTestBundle("heartgold"));
    const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
    expect(snap.trainer.money).toBe(22400);

    const res = applySaveEdits(snap, { trainerEdit: { money: 12345 } }, ctx);
    expectRegionByteIdentical(raw, res.bytes, BACKUP_OFF, raw.length);
    expect(refHgssLoadCheck(res.bytes)).toEqual(expected);
    expect(inspectSaveBufferForEditor(res.bytes, "heartgold.sav", ctx).trainer.money).toBe(12345);
  });

  it("HGSS: damaged General A (numGood_main=1, numGood_sub=2) uses matching Storage B, not newer Storage A", () => {
    const g = GEN4_GEOM.hgss;
    const raw = ds("heartgold");
    const view = new DataView(raw.buffer);

    encodeGen4String(view, g.storOff + g.boxNamesOff, "NewA", 20);
    encodeGen4String(view, BACKUP_OFF + g.storOff + g.boxNamesOff, "OldB", 20);
    writeHgssFooter(raw, g.storOff, g.storSize, 1, 25);
    writeHgssFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 24);
    raw[0x10] ^= 0xff; // damage General A

    const expected = refHgssLoadCheck(raw);
    expect(expected).toEqual({ generalSector: 1, storageSector: 1, loadResult: "slot_fail" });

    const ctx = buildSaveWriteContext(loadTestBundle("heartgold"));
    const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
    expect(snap.parsed.boxMeta[0].name).toBe("OldB");

    const res = applySaveEdits(snap, { pokemonEdits: { "box:0:0": { nickname: "KeptB" } } }, ctx);
    expectRegionByteIdentical(raw, res.bytes, 0, BACKUP_OFF);
    expect(refHgssLoadCheck(res.bytes)).toEqual(expected);
    expect(res.reparsed.boxes[0].nickname).toBe("KeptB");
  });

  it("throws SaveParseError whenever the game would load nothing (LOAD_RESULT_ERROR / LOAD_STATUS_TOTAL_FAIL / bad footer metadata)", () => {
    // 1. Platinum LOAD_RESULT_ERROR: partial General (global=10) matches neither Storage A (global=12) nor B (global=11).
    {
      const g = GEN4_GEOM.platinum;
      const raw = ds("platinum");
      raw[0x10] ^= 0xff; // invalidate General A
      writeSinnohFooter(raw, BACKUP_OFF, g.genSize, 0, 10, 10);
      writeSinnohFooter(raw, g.storOff, g.storSize, 1, 12, 12);
      writeSinnohFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 11, 11);

      expect(refSinnohLoadCheck(raw, "platinum")).toBeNull();
      expect(detectGen4Layout(raw)).toBeNull();
      expect(() => parseGen4Save(raw, "pt.sav")).toThrow(SaveParseError);
      expect(() => parseSaveBuffer(toArrayBuffer(raw), "pt.sav")).toThrow(SaveParseError);
    }

    // 2. HGSS LOAD_STATUS_TOTAL_FAIL: cross-half survival (only General A and Storage B valid).
    {
      const g = GEN4_GEOM.hgss;
      const raw = ds("heartgold");
      raw[g.storOff + 0x10] ^= 0xff; // invalidate Storage A
      raw[BACKUP_OFF + 0x10] ^= 0xff; // invalidate General B

      expect(refHgssLoadCheck(raw)).toBeNull();
      expect(detectGen4Layout(raw)).toBeNull();
      expect(() => parseSaveBuffer(toArrayBuffer(raw), "hg.sav")).toThrow(SaveParseError);
    }

    // 3. HGSS LOAD_STATUS_TOTAL_FAIL: both halves valid CRCs, neither half has matching main/sub counters.
    {
      const g = GEN4_GEOM.hgss;
      const raw = ds("heartgold");
      writeHgssFooter(raw, 0, g.genSize, 0, 26);
      writeHgssFooter(raw, g.storOff, g.storSize, 1, 25);
      writeHgssFooter(raw, BACKUP_OFF, g.genSize, 0, 24);
      writeHgssFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 23);

      expect(refHgssLoadCheck(raw)).toBeNull();
      expect(detectGen4Layout(raw)).toBeNull();
      expect(() => parseSaveBuffer(toArrayBuffer(raw), "hg.sav")).toThrow(SaveParseError);
    }

    // 4. HGSS Save_LoadDynamicRegion guard: main[0]=0 collides with invalid sub[0]'s dummy 0.
    {
      const g = GEN4_GEOM.hgss;
      const raw = ds("heartgold");
      writeHgssFooter(raw, 0, g.genSize, 0, 0);
      writeHgssFooter(raw, BACKUP_OFF, g.genSize, 0, 0xffffffff);
      raw[g.storOff + 0x10] ^= 0xff; // sub[0] invalid (dummy count=0)
      writeHgssFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 0xffffffff);

      expect(refHgssLoadCheck(raw)).toBeNull();
      expect(detectGen4Layout(raw)).toBeNull();
      expect(() => parseSaveBuffer(toArrayBuffer(raw), "hg.sav")).toThrow(SaveParseError);
    }

    // 5. Valid CRC but wrong footer signature / size / block ID rejected just like ValidateSaveSectorFooter.
    {
      const g = GEN4_GEOM.platinum;
      const raw = ds("platinum");
      writeSinnohFooter(raw, 0, g.genSize, 0, 18, 18, 0xdeadbeef);
      writeSinnohFooter(raw, BACKUP_OFF, g.genSize, 0, 17, 17, 0xdeadbeef);
      expect(detectGen4Layout(raw)).toBeNull();
      expect(() => parseSaveBuffer(toArrayBuffer(raw), "pt-bad-magic.sav")).toThrow(SaveParseError);
    }
    {
      const g = GEN4_GEOM.hgss;
      const raw = ds("heartgold");
      // Swap slot IDs (write slot 1 in General footers) while keeping valid CRCs.
      writeHgssFooter(raw, 0, g.genSize, 1, 25);
      writeHgssFooter(raw, BACKUP_OFF, g.genSize, 1, 24);
      expect(refHgssLoadCheck(raw)).toBeNull();
      expect(detectGen4Layout(raw)).toBeNull();
      expect(() => parseSaveBuffer(toArrayBuffer(raw), "hg-bad-slot.sav")).toThrow(SaveParseError);
    }
    {
      const g = GEN4_GEOM.dp;
      const raw = ds("diamond");
      const view = new DataView(raw.buffer);
      // Corrupt footer->size in both General copies while keeping valid CRCs.
      view.setUint32(g.genSize - 20 + 0x08, g.genSize - 4, true);
      view.setUint32(BACKUP_OFF + g.genSize - 20 + 0x08, g.genSize - 4, true);
      expect(refSinnohLoadCheck(raw, "dp")).toBeNull();
      expect(detectGen4Layout(raw)).toBeNull();
      expect(() => parseSaveBuffer(toArrayBuffer(raw), "dp-bad-size.sav")).toThrow(SaveParseError);
    }
  });

  it("handles 0xFFFFFFFF -> 0 counter wrap, erased 0xFF half, and Korean signature (0x20070903)", () => {
    // Platinum wrap: half A = 0xFFFFFFFF, half B = 0 (newer!)
    {
      const g = GEN4_GEOM.platinum;
      const raw = ds("platinum");
      const view = new DataView(raw.buffer);
      view.setUint32(BACKUP_OFF + g.moneyOff, 77777, true);
      writeSinnohFooter(raw, 0, g.genSize, 0, 0xffffffff, 0xffffffff);
      writeSinnohFooter(raw, g.storOff, g.storSize, 1, 0xffffffff, 0xffffffff);
      writeSinnohFooter(raw, BACKUP_OFF, g.genSize, 0, 0, 0);
      writeSinnohFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 0, 0);

      const expected = refSinnohLoadCheck(raw, "platinum");
      expect(expected).toEqual({ generalSector: 1, storageSector: 1, loadResult: "ok" });
      const snap = inspectSaveBufferForEditor(raw, "pt-wrap.sav");
      expect(snap.trainer.money).toBe(77777);
      expect(snap.parsed.saveCounter).toBe(0);
    }

    // HGSS wrap: half A = 0xFFFFFFFF, half B = 0 (newer!)
    {
      const g = GEN4_GEOM.hgss;
      const raw = ds("heartgold");
      const view = new DataView(raw.buffer);
      view.setUint32(BACKUP_OFF + g.moneyOff, 66666, true);
      writeHgssFooter(raw, 0, g.genSize, 0, 0xffffffff);
      writeHgssFooter(raw, g.storOff, g.storSize, 1, 0xffffffff);
      writeHgssFooter(raw, BACKUP_OFF, g.genSize, 0, 0);
      writeHgssFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 0);

      const expected = refHgssLoadCheck(raw);
      expect(expected).toEqual({ generalSector: 1, storageSector: 1, loadResult: "good" });
      const snap = inspectSaveBufferForEditor(raw, "hg-wrap.sav");
      expect(snap.trainer.money).toBe(66666);
      expect(snap.parsed.saveCounter).toBe(0);
    }

    // Fresh save (half A erased 0xFF, only half B populated) for DP, Platinum, and HGSS
    for (const [game, variant] of [
      ["diamond", "dp"],
      ["platinum", "platinum"],
      ["heartgold", "hgss"],
    ] as const) {
      const raw = ds(game);
      raw.fill(0xff, 0, BACKUP_OFF);
      const expected = variant === "hgss" ? refHgssLoadCheck(raw) : refSinnohLoadCheck(raw, variant);
      expect(expected).toMatchObject({ generalSector: 1, storageSector: 1 });
      const detected = detectGen4Layout(raw);
      expect(detected?.layout.variant).toBe(variant);
      expect(detected?.generalOffset).toBe(BACKUP_OFF);
      expect(detected?.storageOffset).toBe(BACKUP_OFF + GEN4_GEOM[variant].storOff);
    }

    // Korean signature (0x20070903)
    {
      const g = GEN4_GEOM.platinum;
      const raw = ds("platinum");
      writeSinnohFooter(raw, 0, g.genSize, 0, 18, 18, MAGIC_KOR);
      writeSinnohFooter(raw, g.storOff, g.storSize, 1, 18, 18, MAGIC_KOR);
      writeSinnohFooter(raw, BACKUP_OFF, g.genSize, 0, 17, 17, MAGIC_KOR);
      writeSinnohFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 17, 17, MAGIC_KOR);

      expect(refSinnohLoadCheck(raw, "platinum", MAGIC_KOR)).toEqual({ generalSector: 0, storageSector: 0, loadResult: "ok" });
      const parsed = parseSaveBuffer(toArrayBuffer(raw), "pt-kor.sav");
      expect(parsed.gameHint).toBe("platinum");
      expect(parsed.trainerName).toBe("Dawn");
    }
  });

  it("healthy multi-save sequences (DP, Platinum, HGSS) and all existing Gen 4 fixtures match both game rule and legacy selection", () => {
    // 1. Existing synthetic fixtures in app/scripts/synthetic/ds.ts
    for (const [label, bytes, variant] of [
      ["diamond", ds("diamond"), "dp"],
      ["platinum", ds("platinum"), "platinum"],
      ["platinumDeposit", platinumDeposit(), "platinum"],
      ["heartgold", ds("heartgold"), "hgss"],
    ] as const) {
      const ref = variant === "hgss" ? refHgssLoadCheck(bytes) : refSinnohLoadCheck(bytes, variant);
      const legacy = legacyPickActiveGen4(bytes, variant);
      const detected = detectGen4Layout(bytes);
      expect(ref, label).not.toBeNull();
      expect(legacy, label).toEqual({ generalSector: ref!.generalSector, storageSector: ref!.storageSector });
      expect(detected?.generalOffset, label).toBe(ref!.generalSector * BACKUP_OFF);
      expect(detected?.storageOffset, label).toBe(ref!.storageSector * BACKUP_OFF + GEN4_GEOM[variant].storOff);
    }

    // 2. DP & Platinum multi-save simulator following SaveDataState_Init/End (pt_savedata.c:634-760, dp_save.c:418-517)
    // Includes saves with and without PC box changes, split-half states, and a reboot reload of blockCounters[1].
    for (const [game, variant] of [
      ["diamond", "dp"],
      ["platinum", "platinum"],
    ] as const) {
      const g = GEN4_GEOM[variant];
      const template = ds(game);
      const flash = new Uint8Array(0x80000).fill(0xff);
      const view = new DataView(flash.buffer);
      const genBody = template.slice(0, g.genSize);
      const storBody = template.slice(g.storOff, g.storOff + g.storSize);
      const genView = new DataView(genBody.buffer);
      const storView = new DataView(storBody.buffer);

      let globalCounter = 0;
      let blockCounters: [number, number] = [0, 0];
      let blockOffsets: [Sector, Sector] = [0, 0];

      const steps: readonly { fullSave: boolean; rebootBefore?: boolean; money: number; boxLabel: string }[] = [
        { fullSave: true, money: 1000, boxLabel: "Save1" }, // Save 1 (new game): both -> B
        { fullSave: false, money: 2000, boxLabel: "Save1" }, // Save 2 (normal-only): N -> A, B stays B
        { fullSave: false, money: 3000, boxLabel: "Save1" }, // Save 3 (normal-only): N -> B, B stays B
        { fullSave: true, money: 4000, boxLabel: "Save4" }, // Save 4 (boxes changed): both -> A
        { fullSave: false, money: 5000, boxLabel: "Save4" }, // Save 5 (normal-only): N -> B, B stays A
        { fullSave: false, rebootBefore: true, money: 6000, boxLabel: "Save4" }, // Save 6 (after reboot): N -> A, B stays A
        { fullSave: true, money: 7000, boxLabel: "Save7" }, // Save 7 (boxes changed): both -> B
        { fullSave: false, money: 8000, boxLabel: "Save7" }, // Save 8 (normal-only): N -> A, B stays B
        { fullSave: true, money: 9000, boxLabel: "Save9" }, // Save 9 (split full save): N -> B, B -> A
        { fullSave: true, money: 10000, boxLabel: "Save10" }, // Save 10 (split full save): N -> A, B -> B
      ];

      for (const step of steps) {
        if (step.rebootBefore) {
          // Reload counters from flash as SaveData_SetBlockCheckInfo does on boot.
          const loaded = refSinnohLoadCheck(flash, variant)!;
          const nF = loaded.generalSector * BACKUP_OFF + g.genSize - 20;
          const bF = loaded.storageSector * BACKUP_OFF + g.storOff + g.storSize - 20;
          globalCounter = view.getUint32(nF + 0x00, true);
          blockCounters = [view.getUint32(nF + 0x04, true), view.getUint32(bF + 0x04, true)];
          blockOffsets = [loaded.generalSector, loaded.storageSector];
        }

        blockCounters[0] = (blockCounters[0] + 1) >>> 0;
        blockCounters[1] = (blockCounters[1] + 1) >>> 0;
        genView.setUint32(g.moneyOff, step.money, true);

        const nextNormal: Sector = blockOffsets[0] === 0 ? 1 : 0;
        if (step.fullSave) {
          globalCounter = (globalCounter + 1) >>> 0;
          encodeGen4String(storView, g.boxNamesOff, step.boxLabel, 20);
          const nextBoxes: Sector = blockOffsets[1] === 0 ? 1 : 0;
          flash.set(genBody, nextNormal * BACKUP_OFF);
          writeSinnohFooter(flash, nextNormal * BACKUP_OFF, g.genSize, 0, globalCounter, blockCounters[0]);
          flash.set(storBody, nextBoxes * BACKUP_OFF + g.storOff);
          writeSinnohFooter(flash, nextBoxes * BACKUP_OFF + g.storOff, g.storSize, 1, globalCounter, blockCounters[1]);
          blockOffsets = [nextNormal, nextBoxes];
        } else {
          flash.set(genBody, nextNormal * BACKUP_OFF);
          writeSinnohFooter(flash, nextNormal * BACKUP_OFF, g.genSize, 0, globalCounter, blockCounters[0]);
          blockOffsets = [nextNormal, blockOffsets[1]];
        }

        const ref = refSinnohLoadCheck(flash, variant);
        const legacy = legacyPickActiveGen4(flash, variant);
        const detected = detectGen4Layout(flash);

        expect(ref).toEqual({ generalSector: blockOffsets[0], storageSector: blockOffsets[1], loadResult: "ok" });
        expect(legacy).toEqual({ generalSector: blockOffsets[0], storageSector: blockOffsets[1] });
        expect(detected?.generalOffset).toBe(blockOffsets[0] * BACKUP_OFF);
        expect(detected?.storageOffset).toBe(blockOffsets[1] * BACKUP_OFF + g.storOff);
        expect(detected?.saveCounter).toBe(blockCounters[0]);

        const snap = inspectSaveBufferForEditor(flash, `${game}.sav`);
        expect(snap.trainer.money).toBe(step.money);
        expect(snap.parsed.boxMeta[0].name).toBe(step.boxLabel);
      }
    }

    // 3. HGSS multi-save simulator following Save_WriteManInit/Finish & Save_WritePCBoxes (hg_save.c:613-691, 1213-1398)
    {
      const g = GEN4_GEOM.hgss;
      const template = ds("heartgold");
      const flash = new Uint8Array(0x80000).fill(0xff);
      let state: HgssSimState = {
        genRam: template.slice(0, g.genSize),
        storRam: template.slice(g.storOff, g.storOff + g.storSize),
        saveCounter: 0,
        lastGoodSector: 0,
        sectorCleanFlag: [1, 1],
        boxModifiedFlags: 0,
        pcStorageLastCRC: specCrc16Ccitt(template, g.storOff, 18 * g.boxStride),
      };
      new DataView(state.storRam.buffer).setUint32(g.boxModifiedFlagsOff, 0, true);

      let boxLabel = "Init";
      const steps: readonly { modifyBox?: number; boxLabel?: string; rebootBefore?: boolean }[] = [
        { boxLabel: "HG1" }, // Save 1 (clean flash): copies all 18 boxes -> sector 1
        { boxLabel: "HG1" }, // Save 2 (sector 0 still clean): copies all 18 boxes -> sector 0
        { modifyBox: 2, boxLabel: "HG3" }, // Save 3: copies only box 2 -> sector 1
        { rebootBefore: true }, // Save 4 (after reboot, no PC activity): copies box 2 -> sector 0 via flash 0x12004
        {}, // Save 5 (no PC activity): copies 0 boxes -> sector 1
        { modifyBox: 5, boxLabel: "HG6" }, // Save 6: copies only box 5 -> sector 0
      ];

      for (const [idx, step] of steps.entries()) {
        if (step.rebootBefore) {
          state = refHgssBootAndContinue(flash);
        }
        const genView = new DataView(state.genRam.buffer);
        const storView = new DataView(state.storRam.buffer);
        const money = (idx + 1) * 1500;
        genView.setUint32(g.moneyOff, money, true);
        if (step.boxLabel) {
          boxLabel = step.boxLabel;
          encodeGen4String(storView, g.boxNamesOff, boxLabel, 20);
        }
        if (step.modifyBox !== undefined) {
          // Mutate a box byte and mark boxModifiedFlag just like PCStorage_SetBoxModified.
          state.storRam[step.modifyBox * g.boxStride + 0x10] ^= 0x5a;
          const prevFlags = storView.getUint32(g.boxModifiedFlagsOff, true);
          storView.setUint32(g.boxModifiedFlagsOff, (prevFlags | (1 << step.modifyBox)) >>> 0, true);
        }

        const { target, saveCounter, copiedBoxes } = refHgssSelectiveSave(flash, state);
        if (idx < 2) expect(copiedBoxes).toHaveLength(18);
        else if (idx === 2 || idx === 3) expect(copiedBoxes).toEqual([2]);
        else if (idx === 4) expect(copiedBoxes).toEqual([]);
        else if (idx === 5) expect(copiedBoxes).toEqual([5]);

        const ref = refHgssLoadCheck(flash);
        const legacy = legacyPickActiveGen4(flash, "hgss");
        const detected = detectGen4Layout(flash);

        expect(ref).toEqual({ generalSector: target, storageSector: target, loadResult: "good" });
        expect(legacy).toEqual({ generalSector: target, storageSector: target });
        expect(detected?.generalOffset).toBe(target * BACKUP_OFF);
        expect(detected?.storageOffset).toBe(target * BACKUP_OFF + g.storOff);
        expect(detected?.saveCounter).toBe(saveCounter);

        const snap = inspectSaveBufferForEditor(flash, "heartgold.sav");
        expect(snap.trainer.money).toBe(money);
        expect(snap.parsed.boxMeta[0].name).toBe(boxLabel);
      }
    }
  });

  it("HGSS: box edits mark boxModifiedFlag (storage + 0x12004) so the game's next selective save succeeds", () => {
    const g = GEN4_GEOM.hgss;
    const raw = ds("heartgold"); // healthy two-half HGSS save; sector 0 active (count 25), sector 1 backup (count 24)
    const ctx = buildSaveWriteContext(loadTestBundle("heartgold"));
    const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);

    // Edit boxed Pidgey in Box 0 through the public editor entry point.
    const edited = applySaveEdits(snap, { pokemonEdits: { "box:0:0": { nickname: "Skye" } } }, ctx);

    // Inactive half (sector 1) must be byte-identical; active half flags every box at storage + 0x12004.
    expectRegionByteIdentical(raw, edited.bytes, BACKUP_OFF, raw.length);
    const editedView = new DataView(edited.bytes.buffer, edited.bytes.byteOffset, edited.bytes.byteLength);
    expect(editedView.getUint32(g.storOff + g.boxModifiedFlagsOff, true)).toBe(HGSS_BOX_ALL_MODIFIED_FLAG);
    expect(refHgssLoadCheck(edited.bytes)).toEqual({ generalSector: 0, storageSector: 0, loadResult: "good" });

    // Simulate booting the edited save in HGSS, earning money with NO PC activity, and saving once.
    const flash = edited.bytes.slice();
    const game = refHgssBootAndContinue(flash);
    new DataView(game.genRam.buffer).setUint32(g.moneyOff, 54321, true);
    const save1 = refHgssSelectiveSave(flash, game);

    // Game must copy the boxes to sector 1 so sector 1's storage CRC matches and loads cleanly.
    expect(save1.target).toBe(1);
    expect(save1.copiedBoxes).toEqual(ALL_HGSS_BOXES);
    expect(refHgssLoadCheck(flash)).toEqual({ generalSector: 1, storageSector: 1, loadResult: "good" });
    const afterSave1 = inspectSaveBufferForEditor(flash, "heartgold.sav", ctx);
    expect(afterSave1.trainer.money).toBe(54321);
    expect(afterSave1.parsed.boxes[0].nickname).toBe("Skye");

    // A second save without PC activity (back to sector 0, which already has "Skye") copies 0 boxes and stays valid.
    new DataView(game.genRam.buffer).setUint32(g.moneyOff, 65432, true);
    const save2 = refHgssSelectiveSave(flash, game);
    expect(save2.target).toBe(0);
    expect(save2.copiedBoxes).toEqual([]);
    expect(refHgssLoadCheck(flash)).toEqual({ generalSector: 0, storageSector: 0, loadResult: "good" });
    const afterSave2 = inspectSaveBufferForEditor(flash, "heartgold.sav", ctx);
    expect(afterSave2.trainer.money).toBe(65432);
    expect(afterSave2.parsed.boxes[0].nickname).toBe("Skye");
  });

  it("HGSS: flags every box for party<->box and box<->box moves, leaves party-only edits untouched, and leaves DP/Pt unchanged", () => {
    const g = GEN4_GEOM.hgss;
    const ctx = buildSaveWriteContext(loadTestBundle("heartgold"));

    // 1. Party -> Box (Box 4): all boxes flagged; inactive half untouched; selective save succeeds.
    {
      const raw = ds("heartgold");
      const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
      const res = applySaveEdits(snap, {
        pokemonEdits: { "party:0": { moveTo: { isParty: false, boxIndex: 4, boxSlot: 2 } } },
      }, ctx);
      const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
      expect(view.getUint32(g.storOff + g.boxModifiedFlagsOff, true)).toBe(HGSS_BOX_ALL_MODIFIED_FLAG);
      expectRegionByteIdentical(raw, res.bytes, BACKUP_OFF, raw.length);

      const flash = res.bytes.slice();
      const game = refHgssBootAndContinue(flash);
      const saved = refHgssSelectiveSave(flash, game);
      expect(saved.copiedBoxes).toEqual(ALL_HGSS_BOXES);
      expect(refHgssLoadCheck(flash)).toEqual({ generalSector: 1, storageSector: 1, loadResult: "good" });
      expect(parseSaveBuffer(toArrayBuffer(flash), "heartgold.sav").boxes.some((m) => m.boxIndex === 4 && m.boxSlot === 2)).toBe(true);
    }

    // 2. Box -> Party (from Box 0): all boxes flagged; selective save succeeds.
    {
      const raw = ds("heartgold");
      const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
      const res = applySaveEdits(snap, {
        pokemonEdits: { "box:0:0": { moveTo: { isParty: true, partySlot: 2 } } },
      }, ctx);
      const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
      expect(view.getUint32(g.storOff + g.boxModifiedFlagsOff, true)).toBe(HGSS_BOX_ALL_MODIFIED_FLAG);
      expectRegionByteIdentical(raw, res.bytes, BACKUP_OFF, raw.length);

      const flash = res.bytes.slice();
      const game = refHgssBootAndContinue(flash);
      const saved = refHgssSelectiveSave(flash, game);
      expect(saved.copiedBoxes).toEqual(ALL_HGSS_BOXES);
      expect(refHgssLoadCheck(flash)).toEqual({ generalSector: 1, storageSector: 1, loadResult: "good" });
      expect(parseSaveBuffer(toArrayBuffer(flash), "heartgold.sav").boxes).toHaveLength(0);
    }

    // 3. Box -> Box (Box 0 -> Box 17, highest valid box index): all boxes flagged; selective save succeeds.
    {
      const raw = ds("heartgold");
      const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
      const res = applySaveEdits(snap, {
        pokemonEdits: { "box:0:0": { moveTo: { isParty: false, boxIndex: 17, boxSlot: 29 } } },
      }, ctx);
      const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
      expect(view.getUint32(g.storOff + g.boxModifiedFlagsOff, true)).toBe(HGSS_BOX_ALL_MODIFIED_FLAG);
      expectRegionByteIdentical(raw, res.bytes, BACKUP_OFF, raw.length);

      const flash = res.bytes.slice();
      const game = refHgssBootAndContinue(flash);
      const saved = refHgssSelectiveSave(flash, game);
      expect(saved.copiedBoxes).toEqual(ALL_HGSS_BOXES);
      expect(refHgssLoadCheck(flash)).toEqual({ generalSector: 1, storageSector: 1, loadResult: "good" });
      const parsed = parseSaveBuffer(toArrayBuffer(flash), "heartgold.sav");
      expect(parsed.boxes).toHaveLength(1);
      expect(parsed.boxes[0].boxIndex).toBe(17);
      expect(parsed.boxes[0].boxSlot).toBe(29);
    }

    // 4. A pending change in another box still reaches the other half, including when sector 1 is active.
    {
      const raw = ds("heartgold");
      const view = new DataView(raw.buffer);
      // Make sector 1 newer (count 26) with pre-existing pending change in Box 12 (differs from sector 0).
      raw[BACKUP_OFF + g.storOff + 12 * g.boxStride + 0x20] ^= 0x33;
      view.setUint32(BACKUP_OFF + g.storOff + g.boxModifiedFlagsOff, 1 << 12, true);
      writeHgssFooter(raw, BACKUP_OFF, g.genSize, 0, 26);
      writeHgssFooter(raw, BACKUP_OFF + g.storOff, g.storSize, 1, 26);

      const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
      const res = applySaveEdits(snap, { pokemonEdits: { "box:0:0": { nickname: "Merged" } } }, ctx);
      const resView = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
      expect(resView.getUint32(BACKUP_OFF + g.storOff + g.boxModifiedFlagsOff, true)).toBe(HGSS_BOX_ALL_MODIFIED_FLAG);
      expectRegionByteIdentical(raw, res.bytes, 0, BACKUP_OFF);

      const flash = res.bytes.slice();
      const game = refHgssBootAndContinue(flash);
      const saved = refHgssSelectiveSave(flash, game);
      expect(saved.target).toBe(0);
      expect(saved.copiedBoxes).toEqual(ALL_HGSS_BOXES);
      expect(refHgssLoadCheck(flash)).toEqual({ generalSector: 0, storageSector: 0, loadResult: "good" });
      expect(parseSaveBuffer(toArrayBuffer(flash), "heartgold.sav").boxes[0].nickname).toBe("Merged");
    }

    // 4b. A box changed earlier WITHOUT its flag (what this writer did before it set flags) must not
    //     leave the game's next save invalid once another box is edited.
    {
      const raw = ds("heartgold");
      // Box 4 differs between the halves, storage CRC of the active half is valid, flag is 0.
      raw[g.storOff + 4 * g.boxStride + 0x20] ^= 0x5a;
      writeHgssFooter(raw, g.storOff, g.storSize, 1, 25);
      expect(new DataView(raw.buffer).getUint32(g.storOff + g.boxModifiedFlagsOff, true)).toBe(0);
      expect(refHgssLoadCheck(raw)).toEqual({ generalSector: 0, storageSector: 0, loadResult: "good" });

      const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
      const res = applySaveEdits(snap, { pokemonEdits: { "box:0:0": { nickname: "Stale" } } }, ctx);

      const flash = res.bytes.slice();
      const game = refHgssBootAndContinue(flash);
      const saved = refHgssSelectiveSave(flash, game);
      expect(saved.target).toBe(1);
      expect(refHgssLoadCheck(flash)).toEqual({ generalSector: 1, storageSector: 1, loadResult: "good" });
      // The earlier, unflagged change to box 4 reached the newly written half too.
      expect(flash[BACKUP_OFF + g.storOff + 4 * g.boxStride + 0x20]).toBe(raw[g.storOff + 4 * g.boxStride + 0x20]);
      expect(parseSaveBuffer(toArrayBuffer(flash), "heartgold.sav").boxes[0].nickname).toBe("Stale");
    }

    // 5. Party-only / trainer-only edit sets NO boxModifiedFlag bits and leaves storage block untouched.
    {
      const raw = ds("heartgold");
      const snap = inspectSaveBufferForEditor(raw, "heartgold.sav", ctx);
      const res = applySaveEdits(snap, {
        trainerEdit: { money: 99999 },
        pokemonEdits: { "party:0": { nickname: "Ace" } },
      }, ctx);
      const view = new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
      expect(view.getUint32(g.storOff + g.boxModifiedFlagsOff, true)).toBe(0);
      expectRegionByteIdentical(raw, res.bytes, g.storOff, g.storOff + g.storSize);
      expectRegionByteIdentical(raw, res.bytes, BACKUP_OFF, raw.length);
    }

    // 6. DP and Platinum have no boxModifiedFlag; box edits must NOT touch storage + 0x12004 (inside box names).
    for (const [game, variant] of [
      ["diamond", "dp"],
      ["platinum", "platinum"],
    ] as const) {
      const sg = GEN4_GEOM[variant];
      const raw = ds(game);
      const sCtx = buildSaveWriteContext(loadTestBundle(game));
      const snap = inspectSaveBufferForEditor(raw, `${game}.sav`, sCtx);
      const res = applySaveEdits(snap, { pokemonEdits: { "box:0:0": { nickname: "Sinnoh" } } }, sCtx);
      expectRegionByteIdentical(raw, res.bytes, sg.storOff + sg.boxNamesOff, sg.storOff + sg.boxNamesOff + 18 * 40);
      expect(refSinnohLoadCheck(res.bytes, variant)).toEqual({ generalSector: 0, storageSector: 0, loadResult: "ok" });
    }
  });
});

// ---------------------------------------------------------------------------
// Tests: Problem B — Gen 5 (BW / B2W2) variant detection safety
// ---------------------------------------------------------------------------

describe("Gen 5 variant detection never falls back to BW on an invalid checksum table", () => {
  it("rejects a B2W2 save whose checksum-table CRC (0x25FA2) is invalid in parser and both writer call sites", () => {
    const healthy = ds("black-2");
    const parsedHealthy = parseSaveBuffer(toArrayBuffer(healthy), "black2.sav");
    expect(detectGen5Variant(healthy)).toBe("b2w2");
    expect(parsedHealthy.gameHint).toBe("black-2");

    // Flip 1 bit of the B2W2 checksum table CRC at 0x25FA2 while keeping all real data blocks intact.
    const damaged = healthy.slice();
    const view = new DataView(damaged.buffer);
    view.setUint16(0x25fa2, view.getUint16(0x25fa2, true) ^ 1, true);
    const snapshotBefore = damaged.slice();

    expect(detectGen5Variant(damaged)).toBeNull();
    expect(() => parseGen5Save(damaged, "black2.sav")).toThrow(SaveParseError);
    expect(() => parseSaveBuffer(toArrayBuffer(damaged), "black2.sav")).toThrow(SaveParseError);
    expect(() => inspectSaveBufferForEditor(damaged, "black2.sav")).toThrow(SaveParseError);

    // Direct writer call sites (writerGen45.ts inspectGen45Save & patchGen45Save) must also reject null safely.
    expect(() => inspectGen45Save(damaged, parsedHealthy)).toThrow(SaveParseError);
    expect(() =>
      patchGen45Save(damaged, parsedHealthy, {
        trainerEdit: { name: "Nate" },
        pokemonEdits: { "box:0:0": { level: 11 } },
      }),
    ).toThrow(SaveParseError);
    expect(damaged).toEqual(snapshotBefore);
  });

  it("rejects a BW save whose checksum-table CRC (0x23F9A) is invalid", () => {
    const healthy = ds("black");
    const parsedHealthy = parseSaveBuffer(toArrayBuffer(healthy), "black.sav");
    expect(detectGen5Variant(healthy)).toBe("bw");

    const damaged = healthy.slice();
    const view = new DataView(damaged.buffer);
    view.setUint16(0x23f9a, view.getUint16(0x23f9a, true) ^ 1, true);

    expect(detectGen5Variant(damaged)).toBeNull();
    expect(() => parseGen5Save(damaged, "black.sav")).toThrow(SaveParseError);
    expect(() => parseSaveBuffer(toArrayBuffer(damaged), "black.sav")).toThrow(SaveParseError);
    expect(() => inspectGen45Save(damaged, parsedHealthy)).toThrow(SaveParseError);
    expect(() => patchGen45Save(damaged, parsedHealthy, { trainerEdit: { name: "Hilbert" } })).toThrow(SaveParseError);
  });

  it("still detects, parses, and edits healthy BW and B2W2 saves cleanly", () => {
    for (const [game, expectedVariant, expectedHint] of [
      ["black", "bw", "black"],
      ["black-2", "b2w2", "black-2"],
    ] as const) {
      const raw = ds(game);
      expect(detectGen5Variant(raw)).toBe(expectedVariant);
      const ctx = buildSaveWriteContext(loadTestBundle(game));
      const snap = inspectSaveBufferForEditor(raw, `${game}.sav`, ctx);
      expect(snap.parsed.gameHint).toBe(expectedHint);
      const res = applySaveEdits(snap, { trainerEdit: { money: 12345 } }, ctx);
      expect(detectGen5Variant(res.bytes)).toBe(expectedVariant);
      expect(res.reparsed.gameHint).toBe(expectedHint);
      expect(inspectSaveBufferForEditor(res.bytes, `${game}.sav`, ctx).trainer.money).toBe(12345);
    }
  });

  it("BW backup-copy collision at 0x25F00 (B2W2 table CRC coincidence) is detected as BW, never B2W2, and edits cleanly as BW", () => {
    // Independent BW geometry (PKHeX SaveBlockAccessor5BW + backup_system.c)
    const BW_BACKUP_OFF = 0x24000;
    const BW_TABLE_OFF = 0x23f00;
    const BW_TABLE_LEN = 0x8c;
    const BW_FOOTER_OFF = 0x23f8c;
    const BW_DATA_SIZE = 0x23f9c;
    const GEN5_MAGIC = 0x31053527;

    const raw = ds("black");
    const view = new DataView(raw.buffer);

    // Place a legal encrypted PK5 Purrloin with deterministic colliding PID 0x1056F0B2 into Box 2
    // slot 21. In BW's backup copy (0x24000), Box 2 slot 21 sits at 0x25F28..0x25FB0, spanning
    // B2W2's checksum table (0x25F00..0x25F94) and table CRC (0x25FA2).
    const mon = new Uint8Array(136);
    const mv = new DataView(mon.buffer);
    const pid = 0x1056f0b2;
    const otid = ((15021 << 16) | 51201) >>> 0;
    mv.setUint32(0x00, pid, true);
    const order = BLOCK_SHUFFLE_ORDERS[((pid >>> 13) & 0x1f) % 24];
    const phys = (l: number) => 0x08 + order.indexOf(l) * 32;
    const [a, b, c, d] = [phys(0), phys(1), phys(2), phys(3)];
    mv.setUint16(a + 0x00, 509, true); // Purrloin
    mv.setUint32(a + 0x04, otid, true);
    mv.setUint32(a + 0x08, 1000, true);
    mv.setUint8(a + 0x0c, 70);
    mv.setUint8(a + 0x0d, 7);
    mv.setUint8(a + 0x0f, 2);
    mv.setUint16(b + 0x00, 10, true);
    mv.setUint8(b + 0x08, 35);
    mv.setUint32(b + 0x10, packIvWord({ hp: 15, attack: 15, defense: 15, speed: 15, sp_atk: 15, sp_def: 15 }, false, 1), true);
    mv.setUint8(b + 0x19, 3);
    encodeGen5String(mv, c, "Collide", 11);
    mv.setUint8(c + 0x17, 21);
    encodeGen5String(mv, d, "Hilbert", 8);
    const monSum = sumUint16Words(mv, 0x08, 0x80);
    mv.setUint16(0x06, monSum, true);
    cryptGen45Words(mv, 0x08, 0x80, monSum);

    // Put the Pokémon in Box 2 (block index 2, offset 0x01400) slot 21 and update Box 2 + table CRCs.
    raw.set(mon, 0x01400 + 21 * 136);
    const box2Crc = specCrc16Ccitt(raw, 0x01400, 0x0ff0);
    view.setUint16(0x01400 + 0x0ff0 + 2, box2Crc, true);
    view.setUint16(BW_TABLE_OFF + 2 * 2, box2Crc, true);
    view.setUint16(BW_FOOTER_OFF + 0x0e, specCrc16Ccitt(raw, BW_TABLE_OFF, BW_TABLE_LEN), true);

    // Populate the BW backup copy identically at 0x24000..0x48000 (standard retail BW state).
    raw.set(raw.subarray(0, BW_BACKUP_OFF), BW_BACKUP_OFF);

    // Confirm the 1-in-65,536 coincidence actually holds at B2W2's table CRC offset (0x25FA2)!
    expect(view.getUint16(0x25fa2, true)).toBe(specCrc16Ccitt(raw, 0x25f00, 0x94));

    // Must detect as BW — never B2W2!
    expect(detectGen5Variant(raw)).toBe("bw");
    const parsed = parseSaveBuffer(toArrayBuffer(raw), "black-collision.sav");
    expect(parsed.gameHint).toBe("black");
    expect(parsed.boxes.some((m) => m.nickname === "Collide")).toBe(true);

    // Edit through public editor entry point (party, box, trainer, money, badges) and verify independently as BW.
    const ctx = buildSaveWriteContext(loadTestBundle("black"));
    const snap = inspectSaveBufferForEditor(raw, "black-collision.sav", ctx);
    const edited = applySaveEdits(
      snap,
      {
        pokemonEdits: { "party:0": { nickname: "Gale" }, "box:0:0": { nickname: "Stout" } },
        trainerEdit: { name: "Touya", money: 77777, badges: [true, true, true, true, false, false, false, false] },
      },
      ctx,
    );

    expect(detectGen5Variant(edited.bytes)).toBe("bw");
    expect(edited.reparsed.gameHint).toBe("black");
    expect(edited.reparsed.trainerName).toBe("Touya");
    expect(edited.reparsed.badgeCount).toBe(4);

    // Independent verification of ALL BW block CRCs, mirrors, and SaveFooter.
    const ev = new DataView(edited.bytes.buffer, edited.bytes.byteOffset, edited.bytes.byteLength);
    const bwCheckedBlocks: readonly (readonly [number, number, number])[] = [
      [0x00000, 0x03e0, 0],
      ...Array.from({ length: 24 }, (_, idx) => [0x00400 + idx * 0x1000, 0x0ff0, 1 + idx] as const),
      [0x18400, 0x09c0, 25],
      [0x18e00, 0x0534, 26],
      [0x19400, 0x0068, 27],
      [0x21200, 0x00ec, 52],
    ];
    for (const [off, len, idx] of bwCheckedBlocks) {
      const expected = specCrc16Ccitt(edited.bytes, off, len);
      expect(ev.getUint16(off + len + 2, true), `BW block ${idx} inline CRC`).toBe(expected);
      expect(ev.getUint16(BW_TABLE_OFF + idx * 2, true), `BW block ${idx} mirror CRC`).toBe(expected);
    }
    expect(ev.getUint32(BW_FOOTER_OFF + 0x04, true)).toBe(BW_DATA_SIZE);
    expect(ev.getUint32(BW_FOOTER_OFF + 0x08, true)).toBe(GEN5_MAGIC);
    expect(ev.getUint16(BW_FOOTER_OFF + 0x0e, true)).toBe(specCrc16Ccitt(edited.bytes, BW_TABLE_OFF, BW_TABLE_LEN));

    // Backup copy (0x24000..0x48000) must remain completely untouched (never clobbered by B2W2 offsets).
    expectRegionByteIdentical(raw, edited.bytes, BW_BACKUP_OFF, raw.length);
  });

  it("rejects Gen 5 saves on footer size/magic/mirror mismatch or when both BW and B2W2 validate simultaneously", () => {
    // 1. Ambiguous file where BOTH BW and B2W2 pass every footer, table CRC, Party mirror, and Trainer check.
    {
      const dual = ds("black");
      const parsedBw = parseSaveBuffer(toArrayBuffer(dual), "black.sav");
      const view = new DataView(dual.buffer);

      // Make Trainer block (0x19400) ALSO valid under B2W2 length 0xB0 (inline CRC at 0x194B2),
      // which lies after BW's 0x68-byte trainer block + 4-byte footer (0x19400..0x1946C).
      const partyCrc = specCrc16Ccitt(dual, 0x18e00, 0x534);
      const trainerB2W2Crc = specCrc16Ccitt(dual, 0x19400, 0x00b0);
      view.setUint16(0x19400 + 0x00b0 + 2, trainerB2W2Crc, true);

      // Craft a complete valid B2W2 checksum table + footer at 0x25F00..0x25FA4.
      view.setUint16(0x25f00 + 26 * 2, partyCrc, true);
      view.setUint16(0x25f00 + 27 * 2, trainerB2W2Crc, true);
      view.setUint32(0x25f94 + 0x00, 1, true);
      view.setUint32(0x25f94 + 0x04, 0x25fa4, true);
      view.setUint32(0x25f94 + 0x08, 0x31053527, true);
      view.setUint16(0x25f94 + 0x0e, specCrc16Ccitt(dual, 0x25f00, 0x94), true);

      const snapshotBefore = dual.slice();
      expect(detectGen5Variant(dual)).toBeNull();
      expect(() => parseGen5Save(dual, "ambiguous.sav")).toThrow(SaveParseError);
      expect(() => parseSaveBuffer(toArrayBuffer(dual), "ambiguous.sav")).toThrow(SaveParseError);
      expect(() => inspectGen45Save(dual, parsedBw)).toThrow(SaveParseError);
      expect(() => patchGen45Save(dual, parsedBw, { trainerEdit: { name: "Safe" } })).toThrow(SaveParseError);
      expectRegionByteIdentical(snapshotBefore, dual, 0, dual.length);
    }

    // 2. Each individual validation gate rejects invalid BW and B2W2 files in parser and both writer call sites.
    for (const [game, tableOff, tableLen, footerOff, trainerLen] of [
      ["black", 0x23f00, 0x8c, 0x23f8c, 0x68],
      ["black-2", 0x25f00, 0x94, 0x25f94, 0xb0],
    ] as const) {
      const healthy = ds(game);
      const parsedHealthy = parseSaveBuffer(toArrayBuffer(healthy), `${game}.sav`);

      const assertRejected = (label: string, mutate: (buf: Uint8Array, view: DataView) => void) => {
        const bad = healthy.slice();
        const view = new DataView(bad.buffer);
        mutate(bad, view);
        const before = bad.slice();
        expect(detectGen5Variant(bad), `${game}: ${label}`).toBeNull();
        expect(() => parseGen5Save(bad, `${game}.sav`), `${game}: ${label}`).toThrow(SaveParseError);
        expect(() => inspectGen45Save(bad, parsedHealthy), `${game}: ${label}`).toThrow(SaveParseError);
        expect(() => patchGen45Save(bad, parsedHealthy, { trainerEdit: { name: "Test" } }), `${game}: ${label}`).toThrow(
          SaveParseError,
        );
        expectRegionByteIdentical(before, bad, 0, bad.length);
      };

      assertRejected("wrong footer data_size", (_b, v) => {
        v.setUint32(footerOff + 0x04, 0x20000, true);
      });
      assertRejected("wrong footer magic_id", (_b, v) => {
        v.setUint32(footerOff + 0x08, 0xdeadbeef, true);
      });
      assertRejected("party mirror mismatch with valid table CRC", (b, v) => {
        v.setUint16(tableOff + 26 * 2, v.getUint16(tableOff + 26 * 2, true) ^ 1, true);
        v.setUint16(footerOff + 0x0e, specCrc16Ccitt(b, tableOff, tableLen), true);
      });
      assertRejected("trainer inline CRC mismatch", (_b, v) => {
        v.setUint16(0x19400 + trainerLen + 2, v.getUint16(0x19400 + trainerLen + 2, true) ^ 1, true);
      });
      assertRejected("trainer mirror mismatch with valid table CRC", (b, v) => {
        v.setUint16(tableOff + 27 * 2, v.getUint16(tableOff + 27 * 2, true) ^ 1, true);
        v.setUint16(footerOff + 0x0e, specCrc16Ccitt(b, tableOff, tableLen), true);
      });
    }
  });
});
