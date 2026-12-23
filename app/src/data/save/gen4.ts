import {
  crc16Ccitt,
  extractSetBadgeNumbers,
  KANTO_BADGE_BIT_TO_NUMBER,
  parsePlaytimeHms,
  readBoxMeta,
  readPartyAndBoxes,
  readPk45Mon,
} from "./crypto";
import { decodeGen4String } from "./tables/text";
import { parseGenderByte, SaveParseError, type ParsedSaveFile } from "./types";

interface Gen4Layout {
  variant: "dp" | "platinum" | "hgss";
  gameHint: string;
  gameHintLabel: string;
  generalSize: number;
  footerSize: number;
  storageOffset: number;
  storageSize: number;
  trainerNameOffset: number;
  trainerIdOffset: number;
  badgesOffset: number;
  kantoBadgesOffset: number | null;
  partyCountOffset: number;
  partyDataOffset: number;
  boxDataOffset: number;
  boxStride: number;
  boxNamesOffset: number;
}

const GEN4_LAYOUTS: readonly Gen4Layout[] = [
  { variant: "platinum", gameHint: "platinum", gameHintLabel: "Gen 4 · Platinum", generalSize: 0xcf2c, footerSize: 20, storageOffset: 0xcf2c, storageSize: 0x121e4, trainerNameOffset: 0x0068, trainerIdOffset: 0x0078, badgesOffset: 0x0082, kantoBadgesOffset: null, partyCountOffset: 0x009c, partyDataOffset: 0x00a0, boxDataOffset: 0x0004, boxStride: 30 * 136, boxNamesOffset: 0x11ee4 },
  { variant: "hgss", gameHint: "heartgold", gameHintLabel: "Gen 4 · HeartGold / SoulSilver", generalSize: 0xf628, footerSize: 16, storageOffset: 0xf700, storageSize: 0x12310, trainerNameOffset: 0x0064, trainerIdOffset: 0x0074, badgesOffset: 0x007e, kantoBadgesOffset: 0x0083, partyCountOffset: 0x0094, partyDataOffset: 0x0098, boxDataOffset: 0x0000, boxStride: 0x1000, boxNamesOffset: 0x12008 },
  { variant: "dp", gameHint: "diamond", gameHintLabel: "Gen 4 · Diamond / Pearl", generalSize: 0xc100, footerSize: 20, storageOffset: 0xc100, storageSize: 0x121e0, trainerNameOffset: 0x0064, trainerIdOffset: 0x0074, badgesOffset: 0x007e, kantoBadgesOffset: null, partyCountOffset: 0x0094, partyDataOffset: 0x0098, boxDataOffset: 0x0004, boxStride: 30 * 136, boxNamesOffset: 0x11ee4 },
];

const GEN4_BACKUP_OFFSET = 0x40000;
const U32_MAX = 0xffffffff;
// Retail cartridges validate against a compiled-in BCD signature: JP/INTL or Korean.
const GEN4_SIGNATURES = [0x20060623, 0x20070903] as const;

type Sector = 0 | 1;

type SectorComparison =
  | { validCount: 0; current: null; stale: null }
  | { validCount: 1; current: Sector; stale: null }
  | { validCount: 2; current: Sector; stale: Sector };

interface SinnohBlockCheck {
  valid: boolean;
  globalCounter: number;
  blockCounter: number;
}

interface HgssBlockCheck {
  valid: boolean;
  count: number;
}

/**
 * Unsigned 32-bit counter comparison with single-step 0xFFFFFFFF -> 0 wrap handling.
 * Matches pret/pokediamond `sub_020229B8`, pret/pokeplatinum `SaveCheckInfo_CompareCounters`,
 * and pret/pokeheartgold `SaveCounterCompare`.
 */
function compareGen4Counters(a: number, b: number): -1 | 0 | 1 {
  if (a === U32_MAX && b === 0) return -1;
  if (a === 0 && b === U32_MAX) return 1;
  if (a > b) return 1;
  if (a < b) return -1;
  return 0;
}

/**
 * Validate a 20-byte DP/Platinum SaveBlockFooter (`SaveBlockFooter_Validate` / `sub_020228E0`).
 * Layout: u32 globalCounter, u32 blockCounter, u32 size, u32 signature, u8 saveBlockID, u8 pad, u16 checksum.
 */
function checkSinnohBlock(
  bytes: Uint8Array,
  view: DataView,
  off: number,
  blockSize: number,
  blockId: 0 | 1,
  signature: number,
): SinnohBlockCheck {
  if (off + blockSize > bytes.length) {
    return { valid: false, globalCounter: 0, blockCounter: 0 };
  }
  const dataLen = blockSize - 20;
  const f = off + dataLen;
  const globalCounter = view.getUint32(f + 0x00, true);
  const blockCounter = view.getUint32(f + 0x04, true);
  const valid =
    view.getUint32(f + 0x08, true) === blockSize &&
    view.getUint32(f + 0x0c, true) === signature &&
    view.getUint8(f + 0x10) === blockId &&
    view.getUint16(f + 0x12, true) === crc16Ccitt(bytes, off, dataLen);
  return { valid, globalCounter, blockCounter };
}

/**
 * Compare primary/backup copies of one DP/Platinum block (`SaveCheckInfo_CompareSectors` / `sub_020229F0`).
 */
function compareSinnohSectors(primary: SinnohBlockCheck, backup: SinnohBlockCheck): SectorComparison {
  if (primary.valid && backup.valid) {
    const globalDiff = compareGen4Counters(primary.globalCounter, backup.globalCounter);
    const blockDiff = compareGen4Counters(primary.blockCounter, backup.blockCounter);
    if (globalDiff > 0) return { validCount: 2, current: 0, stale: 1 };
    if (globalDiff < 0) return { validCount: 2, current: 1, stale: 0 };
    if (blockDiff > 0) return { validCount: 2, current: 0, stale: 1 };
    if (blockDiff < 0) return { validCount: 2, current: 1, stale: 0 };
    return { validCount: 2, current: 0, stale: 1 };
  }
  if (primary.valid) return { validCount: 1, current: 0, stale: null };
  if (backup.valid) return { validCount: 1, current: 1, stale: null };
  return { validCount: 0, current: null, stale: null };
}

/**
 * Select the (general, storage) sector pair loaded by DP/Platinum
 * (pret/pokediamond `sub_02022AD8`, pret/pokeplatinum `SaveData_LoadCheck`).
 */
function selectSinnohBlocks(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen4Layout,
  signature: number,
): { generalSector: Sector; storageSector: Sector; saveCounter: number } | null {
  const normal: readonly [SinnohBlockCheck, SinnohBlockCheck] = [
    checkSinnohBlock(bytes, view, 0, layout.generalSize, 0, signature),
    checkSinnohBlock(bytes, view, GEN4_BACKUP_OFFSET, layout.generalSize, 0, signature),
  ];
  const boxes: readonly [SinnohBlockCheck, SinnohBlockCheck] = [
    checkSinnohBlock(bytes, view, layout.storageOffset, layout.storageSize, 1, signature),
    checkSinnohBlock(bytes, view, GEN4_BACKUP_OFFSET + layout.storageOffset, layout.storageSize, 1, signature),
  ];

  const n = compareSinnohSectors(normal[0], normal[1]);
  const b = compareSinnohSectors(boxes[0], boxes[1]);

  if (n.validCount === 0 || b.validCount === 0) return null;

  let generalSector: Sector;
  let storageSector: Sector;

  if (n.validCount === 2 && b.validCount === 2) {
    if (normal[n.current].globalCounter === boxes[b.current].globalCounter) {
      generalSector = n.current;
      storageSector = b.current;
    } else {
      generalSector = n.stale;
      storageSector = b.current;
    }
  } else if (n.validCount === 1 && b.validCount === 2) {
    if (normal[n.current].globalCounter === boxes[b.current].globalCounter) {
      generalSector = n.current;
      storageSector = b.current;
    } else if (normal[n.current].globalCounter === boxes[b.stale].globalCounter) {
      generalSector = n.current;
      storageSector = b.stale;
    } else {
      return null;
    }
  } else if (n.validCount === 2 && b.validCount === 1) {
    if (normal[n.current].globalCounter === boxes[b.current].globalCounter) {
      generalSector = n.current;
      storageSector = b.current;
    } else {
      generalSector = n.stale;
      storageSector = b.current;
    }
  } else {
    generalSector = n.current;
    storageSector = b.current;
  }

  return {
    generalSector,
    storageSector,
    saveCounter: normal[generalSector].blockCounter,
  };
}

/**
 * Validate a 16-byte HGSS SaveChunkFooter (`ValidateSaveSectorFooter` / `SaveSlotCheck_InitFromSavedat`).
 * Layout: u32 count, u32 size, u32 magic, u16 slot, u16 crc.
 */
function checkHgssBlock(
  bytes: Uint8Array,
  view: DataView,
  off: number,
  blockSize: number,
  slot: 0 | 1,
  signature: number,
): HgssBlockCheck {
  if (off + blockSize > bytes.length) {
    return { valid: false, count: 0 };
  }
  const dataLen = blockSize - 16;
  const f = off + dataLen;
  const valid =
    view.getUint32(f + 0x04, true) === blockSize &&
    view.getUint32(f + 0x08, true) === signature &&
    view.getUint16(f + 0x0c, true) === slot &&
    view.getUint16(f + 0x0e, true) === crc16Ccitt(bytes, off, dataLen);
  return valid ? { valid: true, count: view.getUint32(f + 0x00, true) } : { valid: false, count: 0 };
}

/**
 * Compare primary/backup copies of one HGSS chunk (`SaveSlotCheckCompare`).
 */
function compareHgssSectors(primary: HgssBlockCheck, backup: HgssBlockCheck): SectorComparison {
  if (primary.valid && backup.valid) {
    const cmp = compareGen4Counters(primary.count, backup.count);
    if (cmp < 0) return { validCount: 2, current: 1, stale: 0 };
    return { validCount: 2, current: 0, stale: 1 };
  }
  if (primary.valid) return { validCount: 1, current: 0, stale: null };
  if (backup.valid) return { validCount: 1, current: 1, stale: null };
  return { validCount: 0, current: null, stale: null };
}

/**
 * Select the single sector loaded by HGSS for both main (general) and sub (storage)
 * (pret/pokeheartgold `Save_GetSaveFilesStatus` + `Save_LoadDynamicRegion`).
 */
function selectHgssBlocks(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen4Layout,
  signature: number,
): { generalSector: Sector; storageSector: Sector; saveCounter: number } | null {
  const main: readonly [HgssBlockCheck, HgssBlockCheck] = [
    checkHgssBlock(bytes, view, 0, layout.generalSize, 0, signature),
    checkHgssBlock(bytes, view, GEN4_BACKUP_OFFSET, layout.generalSize, 0, signature),
  ];
  const sub: readonly [HgssBlockCheck, HgssBlockCheck] = [
    checkHgssBlock(bytes, view, layout.storageOffset, layout.storageSize, 1, signature),
    checkHgssBlock(bytes, view, GEN4_BACKUP_OFFSET + layout.storageOffset, layout.storageSize, 1, signature),
  ];

  const m = compareHgssSectors(main[0], main[1]);
  const s = compareHgssSectors(sub[0], sub[1]);

  if (m.validCount === 0 || s.validCount === 0) return null;

  let sector: Sector | null = null;
  if (m.validCount === 2 && s.validCount === 2) {
    if (main[m.current].count === sub[m.current].count) {
      sector = m.current;
    } else if (main[m.stale].count === sub[m.stale].count) {
      sector = m.stale;
    }
  } else if (m.validCount === 1 && s.validCount === 2) {
    if (main[m.current].count === sub[m.current].count) {
      sector = m.current;
    }
  } else if (m.validCount === 2 && s.validCount === 1) {
    if (main[m.current].count === sub[m.current].count) {
      sector = m.current;
    } else if (main[m.stale].count === sub[m.stale].count) {
      sector = m.stale;
    }
  } else if (m.current === s.current) {
    sector = m.current;
  }

  // Save_LoadDynamicRegion validates both chunks of lastGoodSector (catches a count === 0
  // colliding with an invalid sub chunk's zeroed dummy count).
  if (sector === null || !main[sector].valid || !sub[sector].valid) {
    return null;
  }

  return {
    generalSector: sector,
    storageSector: sector,
    saveCounter: main[sector].count,
  };
}

export function detectGen4Layout(bytes: Uint8Array): { layout: Gen4Layout; generalOffset: number; storageOffset: number; saveCounter: number } | null {
  if (bytes.length < 0x80000) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const layout of GEN4_LAYOUTS) {
    for (const signature of GEN4_SIGNATURES) {
      const selected =
        layout.variant === "hgss"
          ? selectHgssBlocks(bytes, view, layout, signature)
          : selectSinnohBlocks(bytes, view, layout, signature);
      if (selected) {
        return {
          layout,
          generalOffset: selected.generalSector * GEN4_BACKUP_OFFSET,
          storageOffset: selected.storageSector * GEN4_BACKUP_OFFSET + layout.storageOffset,
          saveCounter: selected.saveCounter,
        };
      }
    }
  }
  return null;
}

export function parseGen4Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const detected = detectGen4Layout(bytes);
  if (!detected) {
    throw new SaveParseError("Could not validate Gen 4 save checksums. Make sure this is a valid DP, Platinum, or HGSS .sav/.dsv file.");
  }

  const { layout, generalOffset, storageOffset, saveCounter } = detected;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const primaryBadgeNumbers = extractSetBadgeNumbers(view.getUint8(generalOffset + layout.badgesOffset));
  const kantoBadgeNumbers =
    layout.kantoBadgesOffset !== null
      ? extractSetBadgeNumbers(view.getUint8(generalOffset + layout.kantoBadgesOffset), 8, KANTO_BADGE_BIT_TO_NUMBER)
      : [];
  const badgeNumbers = [...primaryBadgeNumbers, ...kantoBadgeNumbers].sort((a, b) => a - b);
  const partyCount = Math.min(6, view.getUint32(generalOffset + layout.partyCountOffset, true));

  const { party, boxes } = readPartyAndBoxes(
    partyCount,
    (i) => readPk45Mon(bytes, generalOffset + layout.partyDataOffset + i * 236, 4, true, { partySlot: i }),
    18,
    (b, s) => readPk45Mon(bytes, storageOffset + layout.boxDataOffset + b * layout.boxStride + s * 136, 4, false, { boxIndex: b, boxSlot: s }),
  );

  const ptOff = generalOffset + layout.trainerIdOffset + 0x12;
  const playtimeSeconds = parsePlaytimeHms(
    view.getUint16(ptOff, true),
    view.getUint8(ptOff + 2),
    view.getUint8(ptOff + 3),
  );

  return {
    generation: 4,
    gameHint: layout.gameHint,
    gameHintLabel: layout.gameHintLabel,
    trainerName: decodeGen4String(view, generalOffset + layout.trainerNameOffset, 8),
    trainerId: view.getUint16(generalOffset + layout.trainerIdOffset, true),
    secretId: view.getUint16(generalOffset + layout.trainerIdOffset + 2, true),
    trainerGender: parseGenderByte(view.getUint8(generalOffset + layout.trainerIdOffset + 8)),
    badgeCount: badgeNumbers.length,
    badgeNumbers,
    saveCounter,
    playtimeSeconds,
    pcBoxesComplete: true,
    party,
    boxes,
    boxMeta: readBoxMeta(18, (i) => decodeGen4String(view, storageOffset + layout.boxNamesOffset + i * 40, 20)),
    fileName,
  };
}
