import {
  clampLevel,
  makeSaveIdentity,
  parsePlaytimeHms,
  readBoxMeta,
  readEvs6,
  readMoves4,
  sumUint16Words,
  unpackIvWord,
  unshuffleBlocks,
} from "./crypto";
import { GEN3_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { decodeGen3String } from "./tables/text";
import {
  parseGenderByte,
  SaveParseError,
  type NonVanillaSaveLayout,
  type NonVanillaSaveSlot,
  type ParsedSaveFile,
  type ParsedSavePokemon,
} from "./types";

export const SECTION_SIZE = 0x1000;
export const SECTIONS_PER_SLOT = 14;
export const SLOT_SIZE = SECTION_SIZE * SECTIONS_PER_SLOT;
export const GEN3_SIGNATURE = 0x08012025;
export const SECTION_DATA_LENGTHS = [3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000] as const;
const LARGE_BLOCK_SECTOR_USED = 0xf80;
export const GEN3_BOX_COUNT = 14;
export const GEN3_BOX_SLOTS = 30;
export const GEN3_PC_BUFFER_SIZE = 8 * 3968 + 2000;
const GEN3_MAX_MOVE_ID = 354;
const GEN3_MAX_ITEM_ID = 376;

/**
 * Exact per-section data sizes (`locations[id].size` in pret `pokeruby`/`pokefirered`/`pokeemerald`
 * `src/save.c`). Vanilla Gen 3 games zero-fill the 4 KiB sector buffer before copying `size` bytes,
 * so bytes `[size, 0xFF4)` are always zero in clean vanilla saves.
 */
const VARIANT_SECTION_DATA_LENGTHS: Readonly<Record<Gen3Variant, readonly number[]>> = {
  rs: [0x0890, 0x0f80, 0x0f80, 0x0f80, 0x0c40, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x07d0],
  frlg: [0x0f24, 0x0f80, 0x0f80, 0x0f80, 0x0ee8, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x07d0],
  emerald: [0x0f2c, 0x0f80, 0x0f80, 0x0f80, 0x0f08, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x0f80, 0x07d0],
};

interface Gen3BagPocketLayout {
  label: string;
  offset: number;
  capacity: number;
}

/**
 * Exact SaveBlock1 bag pocket layouts (`bagPocket_*` in pret `pokeruby`/`pokefirered`/`pokeemerald`
 * `include/global.h`). All five pockets sit within section 1 (`0x0000..0x0F7F`) and store unencrypted
 * 16-bit item IDs in the first 2 bytes of each 4-byte `ItemSlot`.
 */
const VARIANT_BAG_POCKETS: Readonly<Record<Gen3Variant, readonly Gen3BagPocketLayout[]>> = {
  rs: [
    { label: "Items", offset: 0x0560, capacity: 20 },
    { label: "Key Items", offset: 0x05b0, capacity: 20 },
    { label: "Poké Balls", offset: 0x0600, capacity: 16 },
    { label: "TMs & HMs", offset: 0x0640, capacity: 64 },
    { label: "Berries", offset: 0x0740, capacity: 46 },
  ],
  emerald: [
    { label: "Items", offset: 0x0560, capacity: 30 },
    { label: "Key Items", offset: 0x05d8, capacity: 30 },
    { label: "Poké Balls", offset: 0x0650, capacity: 16 },
    { label: "TMs & HMs", offset: 0x0690, capacity: 64 },
    { label: "Berries", offset: 0x0790, capacity: 46 },
  ],
  frlg: [
    { label: "Items", offset: 0x0310, capacity: 42 },
    { label: "Key Items", offset: 0x03b8, capacity: 30 },
    { label: "Poké Balls", offset: 0x0430, capacity: 13 },
    { label: "TMs & HMs", offset: 0x0464, capacity: 58 },
    { label: "Berries", offset: 0x054c, capacity: 43 },
  ],
};

/**
 * SaveBlock1 ("large block") is split across section IDs 1–4, 0xF80 bytes each. Offsets such as the
 * event-flag array (0x1270 on Emerald) are relative to that assembled block, so they must be mapped
 * to (section, offset-within-section) — the sections are physically rotated within the slot.
 */
export function gen3LargeBlockByteOffset(sections: ReadonlyMap<number, number>, largeOffset: number): number | null {
  const sectionId = 1 + Math.floor(largeOffset / LARGE_BLOCK_SECTOR_USED);
  const secOff = sectionId <= 4 ? sections.get(sectionId) : undefined;
  return secOff === undefined ? null : secOff + (largeOffset % LARGE_BLOCK_SECTOR_USED);
}

const VARIANT_CONFIG = {
  rs: { partyCount: 0x0234, partyData: 0x0238, flags: 0x1220, badgeFlag: 0x807, gameHint: "ruby", label: "Gen 3 · Ruby / Sapphire" },
  emerald: { partyCount: 0x0234, partyData: 0x0238, flags: 0x1270, badgeFlag: 0x867, gameHint: "emerald", label: "Gen 3 · Emerald" },
  frlg: { partyCount: 0x0034, partyData: 0x0038, flags: 0x0ee0, badgeFlag: 0x820, gameHint: "firered", label: "Gen 3 · FireRed / LeafGreen" },
} as const;

export function computeGen3SectionChecksum(view: DataView, secOff: number, sectionId: number): number {
  let sum = 0;
  const len = SECTION_DATA_LENGTHS[sectionId];
  for (let j = 0; j < len; j += 4) sum = (sum + view.getUint32(secOff + j, true)) >>> 0;
  return ((sum & 0xffff) + (sum >>> 16)) & 0xffff;
}

export function assembleGen3PcBuffer(bytes: Uint8Array, sections: ReadonlyMap<number, number>): Uint8Array {
  const pcBuffer = new Uint8Array(GEN3_PC_BUFFER_SIZE);
  for (let s = 5, writePos = 0; s <= 13; s += 1) {
    const len = SECTION_DATA_LENGTHS[s];
    const secOff = sections.get(s)!;
    pcBuffer.set(bytes.subarray(secOff, secOff + len), writePos);
    writePos += len;
  }
  return pcBuffer;
}

export function readGen3Slot(
  view: DataView,
  slotOffset: number,
): { saveIndex: number; sections: Map<number, number>; hasConsistentSaveIndex: boolean } | null {
  if (slotOffset + SLOT_SIZE > view.byteLength) return null;
  const sections = new Map<number, number>();
  let saveIndex = 0;
  let firstSaveIndex: number | null = null;
  let hasConsistentSaveIndex = true;

  for (let i = 0; i < SECTIONS_PER_SLOT; i += 1) {
    const secOff = slotOffset + i * SECTION_SIZE;
    const id = view.getUint16(secOff + 0xff4, true);
    const stored = view.getUint16(secOff + 0xff6, true);
    if (view.getUint32(secOff + 0xff8, true) !== GEN3_SIGNATURE || id >= SECTIONS_PER_SLOT) return null;
    if (stored !== computeGen3SectionChecksum(view, secOff, id)) return null;
    sections.set(id, secOff);
    const secSaveIndex = view.getUint32(secOff + 0xffc, true);
    if (firstSaveIndex === null) firstSaveIndex = secSaveIndex;
    else if (secSaveIndex !== firstSaveIndex) hasConsistentSaveIndex = false;
    saveIndex = Math.max(saveIndex, secSaveIndex);
  }
  return sections.size === SECTIONS_PER_SLOT ? { saveIndex, sections, hasConsistentSaveIndex } : null;
}

/**
 * Checks whether an unparsed Gen 3 save slot is structurally complete: all 14 unique section IDs
 * 0–13 present, every section carrying the same non-blank signature value (excluding erased flash
 * `0xFFFFFFFF` and zero-filled `0x00000000`), and one consistent save counter across all 14
 * sections. Order-independent: catches custom hack signatures (e.g. CFRU `CUSTOM_FILE_SIGNATURE`),
 * counter wrap (`0xFFFFFFFF` → `0`), and any structurally complete slot that failed vanilla
 * validation without false positives on blank flash or interrupted partial writes.
 */
function inspectGen3SlotStructure(
  view: DataView,
  slotOffset: number,
): { signature: number; saveIndex: number } | null {
  if (slotOffset + SLOT_SIZE > view.byteLength) return null;
  const seenIds = new Set<number>();
  let signature: number | null = null;
  let saveIndex: number | null = null;

  for (let i = 0; i < SECTIONS_PER_SLOT; i += 1) {
    const secOff = slotOffset + i * SECTION_SIZE;
    const secSig = view.getUint32(secOff + 0xff8, true);
    if (secSig === 0x00000000 || secSig === 0xffffffff) return null;
    if (signature === null) signature = secSig;
    else if (secSig !== signature) return null;

    const id = view.getUint16(secOff + 0xff4, true);
    if (id >= SECTIONS_PER_SLOT || seenIds.has(id)) return null;
    seenIds.add(id);

    const secSaveIndex = view.getUint32(secOff + 0xffc, true);
    if (saveIndex === null) saveIndex = secSaveIndex;
    else if (secSaveIndex !== saveIndex) return null;
  }
  return seenIds.size === SECTIONS_PER_SLOT && signature !== null && saveIndex !== null
    ? { signature, saveIndex }
    : null;
}

/**
 * True when a Gen 3 Pokémon slot (80-byte box or 100-byte party) is empty under vanilla rules:
 * either PID and OTID are both zero, or the 48-byte substructure checksum is valid with species 0
 * (as left behind by Gen 4 Pal Park migration in pret `pokeplatinum` `gba_migrator.c`).
 */
export function isEmptyGen3PokemonSlot(bytes: Uint8Array, offset: number): boolean {
  if (offset + 80 > bytes.length) return true;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 80);
  const pid = view.getUint32(0x00, true);
  const otid = view.getUint32(0x04, true);
  if (pid === 0 && otid === 0) return true;

  const key = (pid ^ otid) >>> 0;
  const decView = new DataView(new ArrayBuffer(48));
  for (let i = 0; i < 48; i += 4) {
    decView.setUint32(i, (view.getUint32(0x20 + i, true) ^ key) >>> 0, true);
  }
  if (sumUint16Words(decView, 0, 48) !== view.getUint16(0x1c, true)) return false;

  const [gOff] = unshuffleBlocks(pid % 24, 0, 12);
  return decView.getUint16(gOff, true) === 0;
}

type Gen3PokemonParseResult =
  | { kind: "empty" }
  | {
      kind: "ok";
      pokemon: ParsedSavePokemon;
      outOfRangeSummarySignals: string[];
      outOfRangeSpeciesSignal?: string;
    }
  | {
      kind: "unrepresented";
      slot: NonVanillaSaveSlot;
      outOfRangeSummarySignals: string[];
    };

function formatSlotLabel(slotInfo: { partySlot?: number; boxIndex?: number; boxSlot?: number }): string {
  if (slotInfo.partySlot !== undefined) return `Party slot ${slotInfo.partySlot + 1}`;
  return `Box ${(slotInfo.boxIndex ?? 0) + 1} slot ${(slotInfo.boxSlot ?? 0) + 1}`;
}

function parseGen3Pokemon(
  bytes: Uint8Array,
  offset: number,
  isParty: boolean,
  slotInfo: { partySlot?: number; boxIndex?: number; boxSlot?: number },
): Gen3PokemonParseResult {
  const structSize = isParty ? 100 : 80;
  if (offset + structSize > bytes.length) return { kind: "empty" };

  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, structSize);
  const pid = view.getUint32(0x00, true);
  const otid = view.getUint32(0x04, true);
  if (pid === 0 && otid === 0) return { kind: "empty" };

  const key = (pid ^ otid) >>> 0;
  const decView = new DataView(new ArrayBuffer(48));
  for (let i = 0; i < 48; i += 4) decView.setUint32(i, (view.getUint32(0x20 + i, true) ^ key) >>> 0, true);
  if (sumUint16Words(decView, 0, 48) !== view.getUint16(0x1c, true)) {
    return {
      kind: "unrepresented",
      outOfRangeSummarySignals: [],
      slot: { isParty, ...slotInfo, reason: "invalid-checksum" },
    };
  }

  const [gOff, aOff, eOff, mOff] = unshuffleBlocks(pid % 24, 0, 12);
  const internalSpecies = decView.getUint16(gOff, true);
  if (internalSpecies === 0) return { kind: "empty" };

  const mappedSpecies = GEN3_SPECIES_TO_NATIONAL_ID[internalSpecies];
  const speciesNationalId = mappedSpecies ?? internalSpecies;
  const nickname = decodeGen3String(bytes.subarray(offset + 0x08, offset + 0x12));
  const heldItemId = decView.getUint16(gOff + 2, true);
  const moveIds = readMoves4(decView, aOff);
  const outOfRangeSummarySignals: string[] = [];
  const slotLabel = formatSlotLabel(slotInfo);

  if (heldItemId > GEN3_MAX_ITEM_ID) {
    outOfRangeSummarySignals.push(`${slotLabel} holds item ID ${heldItemId} outside vanilla Gen 3 (0–${GEN3_MAX_ITEM_ID})`);
  }
  const badMoveId = moveIds.find((id) => id > GEN3_MAX_MOVE_ID);
  if (badMoveId !== undefined) {
    outOfRangeSummarySignals.push(`${slotLabel} knows move ID ${badMoveId} outside vanilla Gen 3 (1–${GEN3_MAX_MOVE_ID})`);
  }

  if (speciesNationalId <= 0 || speciesNationalId > 386) {
    return {
      kind: "unrepresented",
      outOfRangeSummarySignals,
      slot: {
        isParty,
        ...slotInfo,
        reason: "unsupported-species",
        rawId: internalSpecies,
        ...(nickname ? { nickname } : {}),
      },
    };
  }

  const outOfRangeSpeciesSignal =
    mappedSpecies === undefined
      ? `${slotLabel} uses internal species ID ${internalSpecies} outside vanilla Gen 3`
      : undefined;

  const { ivs, isEgg, abilityBit } = unpackIvWord(decView.getUint32(mOff + 4, true));
  return {
    kind: "ok",
    outOfRangeSummarySignals,
    ...(outOfRangeSpeciesSignal ? { outOfRangeSpeciesSignal } : {}),
    pokemon: {
      saveIdentity: makeSaveIdentity(3, pid, otid),
      speciesNationalId,
      formIndex: 0,
      nickname,
      level: clampLevel(isParty ? view.getUint8(0x54) : null),
      exp: decView.getUint32(gOff + 4, true),
      abilityId: null,
      abilitySlot: abilityBit,
      natureIndex: pid % 25,
      heldItemId,
      moveIds,
      ivs,
      evs: readEvs6(decView, eOff),
      metLocationId: decView.getUint8(mOff + 1),
      isEgg,
      isParty,
      ...slotInfo,
    },
  };
}

function lowercaseLeading(s: string): string {
  return s.length > 0 ? s[0].toLowerCase() + s.slice(1) : s;
}

function buildGen3NonVanillaLayout(params: {
  outOfRangeSummarySignals: string[];
  outOfRangeSpeciesSignals: string[];
  unverifiedSignals: string[];
  unrepresentedSlots: NonVanillaSaveSlot[];
  outOfRangeSpeciesCount: number;
}): NonVanillaSaveLayout | undefined {
  const {
    outOfRangeSummarySignals,
    outOfRangeSpeciesSignals,
    unverifiedSignals,
    unrepresentedSlots,
    outOfRangeSpeciesCount,
  } = params;
  const signals = [
    ...outOfRangeSpeciesSignals,
    ...outOfRangeSummarySignals,
    ...unverifiedSignals,
  ];
  if (signals.length === 0 && unrepresentedSlots.length === 0) return undefined;

  const hasOutOfRangeIds =
    outOfRangeSpeciesCount > 0 ||
    outOfRangeSummarySignals.length > 0 ||
    outOfRangeSpeciesSignals.length > 0;

  const summaryParts: string[] = [];
  if (outOfRangeSpeciesCount > 0) {
    summaryParts.push(
      `${outOfRangeSpeciesCount} Pokémon ${outOfRangeSpeciesCount === 1 ? "slot uses" : "slots use"} a species ID outside vanilla Gen 3`,
    );
  }
  for (const sig of outOfRangeSummarySignals) {
    if (summaryParts.length >= 2) break;
    summaryParts.push(lowercaseLeading(sig));
  }
  const checksumCount = unrepresentedSlots.filter((s) => s.reason === "invalid-checksum").length;
  if (checksumCount > 0 && summaryParts.length < 2) {
    summaryParts.push(
      `${checksumCount} occupied Pokémon ${checksumCount === 1 ? "slot failed its" : "slots failed their"} checksum`,
    );
  }
  for (const sig of unverifiedSignals) {
    if (summaryParts.length >= 2) break;
    summaryParts.push(lowercaseLeading(sig));
  }

  const detail = summaryParts.join("; ");
  const reason = hasOutOfRangeIds
    ? `This save contains non-vanilla Gen 3 data that LockeLab cannot verify (${detail}). Editing is disabled to protect your save.`
    : `This save contains data LockeLab cannot verify (${detail}). Editing is disabled to protect your save.`;

  return {
    reason,
    hasOutOfRangeIds,
    signals,
    unrepresentedSlots,
  };
}

export type Gen3Variant = "rs" | "frlg" | "emerald";

/**
 * Which Gen 3 game wrote this save, from section 0 (same rule as PKHeX `SaveUtil.GetVersionG3SAV`).
 * Offset 0xAC is the fixed value 1 in FireRed/LeafGreen, the encryption key in Emerald, and Battle
 * Tower data in Ruby/Sapphire (0 until the player uses the Battle Tower). A non-zero value is
 * therefore only Emerald if the section holds data past 0x890, where the Ruby/Sapphire block ends.
 */
export function detectGen3Variant(bytes: Uint8Array, sec0: number): Gen3Variant {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const gameCode = view.getUint32(sec0 + 0x00ac, true);
  if (gameCode === 1) return "frlg";
  if (gameCode === 0) return "rs";
  for (let i = sec0 + 0x890; i < sec0 + 0xf2c; i += 1) {
    if (bytes[i] !== 0) return "emerald";
  }
  return "rs";
}

export function parseGen3Save(bytes: Uint8Array, fileName: string): ParsedSaveFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const slotA = readGen3Slot(view, 0);
  const slotB = readGen3Slot(view, SLOT_SIZE);
  const activeSlot = slotA && slotB ? (slotB.saveIndex > slotA.saveIndex ? slotB : slotA) : (slotA ?? slotB);
  if (!activeSlot) {
    throw new SaveParseError("Could not validate Gen 3 save sections. Make sure this is an in-game .sav file (not an emulator save state).");
  }

  const sec0 = activeSlot.sections.get(0)!;
  const sec1 = activeSlot.sections.get(1)!;
  const variant = detectGen3Variant(bytes, sec0);
  const cfg = VARIANT_CONFIG[variant];

  const outOfRangeSummarySignals: string[] = [];
  const outOfRangeSpeciesSignals: string[] = [];
  const unverifiedSignals: string[] = [];
  const unrepresentedSlots: NonVanillaSaveSlot[] = [];
  let outOfRangeSpeciesCount = 0;

  // Lock the editor read-only whenever either:
  // 1. The unparsed slot failed vanilla validation yet is structurally complete (all 14 distinct
  //    section IDs 0–13, one consistent non-blank signature, one consistent save counter — e.g.
  //    CFRU custom signatures, expanded-section checksum mismatches, or counter wrap 0xFFFFFFFF→0).
  // 2. The parsed slot's 14 sections do not all share a single save counter.
  if (!slotA || !slotB) {
    const failedOffset = slotA ? SLOT_SIZE : 0;
    const failedLabel = slotA ? "Slot B" : "Slot A";
    const activeLabel = slotA ? "Slot A" : "Slot B";
    const otherStruct = inspectGen3SlotStructure(view, failedOffset);
    if (otherStruct !== null) {
      const sigHex = `0x${otherStruct.signature.toString(16).toUpperCase().padStart(8, "0")}`;
      const failureDetail =
        otherStruct.signature !== 0x08012025
          ? `carries custom signature ${sigHex}`
          : "failed section checksum validation";
      unverifiedSignals.push(
        `Unparsed save slot (${failedLabel}, save counter ${otherStruct.saveIndex}) is structurally complete but ${failureDetail} while ${activeLabel} (save counter ${activeSlot.saveIndex}) was read`,
      );
    }
  }
  if (!activeSlot.hasConsistentSaveIndex) {
    const activeLabel = activeSlot === slotA ? "Slot A" : "Slot B";
    unverifiedSignals.push(
      `Active save slot (${activeLabel}) has mixed save counters across its 14 sections`,
    );
  }

  // Check active-slot sector padding past the game's true per-section data size.
  const trueLengths = VARIANT_SECTION_DATA_LENGTHS[variant];
  const paddedSections: number[] = [];
  for (let id = 0; id < SECTIONS_PER_SLOT; id += 1) {
    const secOff = activeSlot.sections.get(id)!;
    for (let j = trueLengths[id]; j < 0xff4; j += 1) {
      if (bytes[secOff + j] !== 0) {
        paddedSections.push(id);
        break;
      }
    }
  }
  if (paddedSections.length > 0) {
    unverifiedSignals.push(
      `Non-zero padding bytes past the expected end of section${paddedSections.length === 1 ? "" : "s"} ${paddedSections.join(", ")}`,
    );
  }

  // Check all five bag pockets for item IDs above the vanilla Gen 3 maximum (376).
  for (const pocket of VARIANT_BAG_POCKETS[variant]) {
    let badCount = 0;
    let firstBadItemId = 0;
    for (let slotIndex = 0; slotIndex < pocket.capacity; slotIndex += 1) {
      const itemId = view.getUint16(sec1 + pocket.offset + slotIndex * 4, true);
      if (itemId > GEN3_MAX_ITEM_ID) {
        if (badCount === 0) firstBadItemId = itemId;
        badCount += 1;
      }
    }
    if (badCount === 1) {
      outOfRangeSummarySignals.push(
        `Bag ${pocket.label} pocket contains item ID ${firstBadItemId} outside vanilla Gen 3 (1–${GEN3_MAX_ITEM_ID})`,
      );
    } else if (badCount > 1) {
      outOfRangeSummarySignals.push(
        `Bag ${pocket.label} pocket contains ${badCount} items (e.g. ID ${firstBadItemId}) outside vanilla Gen 3 (1–${GEN3_MAX_ITEM_ID})`,
      );
    }
  }

  const pcBuffer = new Uint8Array(8 * 3968 + 2000);
  for (let s = 5, writePos = 0; s <= 13; s += 1) {
    const len = SECTION_DATA_LENGTHS[s];
    const secOff = activeSlot.sections.get(s)!;
    pcBuffer.set(bytes.subarray(secOff, secOff + len), writePos);
    writePos += len;
  }

  const pcView = new DataView(pcBuffer.buffer, pcBuffer.byteOffset, pcBuffer.byteLength);
  const currentBox = pcView.getUint8(0);
  if (currentBox >= GEN3_BOX_COUNT) {
    unverifiedSignals.push(`Active PC box (${currentBox + 1}) exceeds the ${GEN3_BOX_COUNT}-box limit`);
  }

  const rawPartyCount = view.getUint8(sec1 + cfg.partyCount);
  if (rawPartyCount > 6) {
    unverifiedSignals.push(`Party count (${rawPartyCount}) exceeds the maximum of 6`);
  }
  const partyCount = Math.min(6, rawPartyCount);

  const party: ParsedSavePokemon[] = [];
  const boxes: ParsedSavePokemon[] = [];
  let occupiedPokemonSlots = 0;

  for (let i = 0; i < partyCount; i += 1) {
    const parsedMon = parseGen3Pokemon(bytes, sec1 + cfg.partyData + i * 100, true, { partySlot: i });
    if (parsedMon.kind === "empty") continue;
    occupiedPokemonSlots += 1;
    outOfRangeSummarySignals.push(...parsedMon.outOfRangeSummarySignals);
    if (parsedMon.kind === "unrepresented") {
      if (parsedMon.slot.reason === "unsupported-species") outOfRangeSpeciesCount += 1;
      unrepresentedSlots.push(parsedMon.slot);
      continue;
    }
    if (parsedMon.outOfRangeSpeciesSignal) {
      outOfRangeSpeciesCount += 1;
      outOfRangeSpeciesSignals.push(parsedMon.outOfRangeSpeciesSignal);
    }
    if (!parsedMon.pokemon.isEgg) party.push(parsedMon.pokemon);
  }

  for (let b = 0; b < GEN3_BOX_COUNT; b += 1) {
    for (let s = 0; s < GEN3_BOX_SLOTS; s += 1) {
      const parsedMon = parseGen3Pokemon(pcBuffer, 4 + (b * GEN3_BOX_SLOTS + s) * 80, false, { boxIndex: b, boxSlot: s });
      if (parsedMon.kind === "empty") continue;
      occupiedPokemonSlots += 1;
      outOfRangeSummarySignals.push(...parsedMon.outOfRangeSummarySignals);
      if (parsedMon.kind === "unrepresented") {
        if (parsedMon.slot.reason === "unsupported-species") outOfRangeSpeciesCount += 1;
        unrepresentedSlots.push(parsedMon.slot);
        continue;
      }
      if (parsedMon.outOfRangeSpeciesSignal) {
        outOfRangeSpeciesCount += 1;
        outOfRangeSpeciesSignals.push(parsedMon.outOfRangeSpeciesSignal);
      }
      if (!parsedMon.pokemon.isEgg) boxes.push(parsedMon.pokemon);
    }
  }

  const nonVanillaLayout = buildGen3NonVanillaLayout({
    outOfRangeSummarySignals,
    outOfRangeSpeciesSignals,
    unverifiedSignals,
    unrepresentedSlots,
    outOfRangeSpeciesCount,
  });

  let badgeCount = 0;
  for (let i = 0; i < 8; i += 1) {
    const flag = cfg.badgeFlag + i;
    const byteIdx = gen3LargeBlockByteOffset(activeSlot.sections, cfg.flags + (flag >> 3));
    if (byteIdx !== null && ((bytes[byteIdx] >> (flag & 7)) & 1) === 1) badgeCount += 1;
  }

  const playtimeSeconds = parsePlaytimeHms(
    view.getUint16(sec0 + 0x000e, true),
    view.getUint8(sec0 + 0x0010),
    view.getUint8(sec0 + 0x0011),
  );

  return {
    generation: 3, gameHint: cfg.gameHint, gameHintLabel: cfg.label,
    trainerName: decodeGen3String(bytes.subarray(sec0, sec0 + 8)),
    trainerId: view.getUint16(sec0 + 0x000a, true),
    secretId: view.getUint16(sec0 + 0x000c, true),
    trainerGender: parseGenderByte(view.getUint8(sec0 + 0x0008)),
    badgeCount,
    saveCounter: activeSlot.saveIndex,
    playtimeSeconds,
    pcBoxesComplete: true,
    ...(nonVanillaLayout ? { nonVanillaLayout } : {}),
    occupiedPokemonSlots,
    party, boxes,
    boxMeta: readBoxMeta(GEN3_BOX_COUNT, (i) => decodeGen3String(pcBuffer.subarray(0x8344 + i * 9, 0x8344 + i * 9 + 9))),
    fileName,
  };
}
