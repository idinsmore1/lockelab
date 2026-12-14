import { isMail, monLabel, validateHeldItem } from "./itemRules";
import { hashOtBytes } from "./crypto";
import {
  GEN1_ITEM_ID_TO_SLUG,
  NATIONAL_ID_TO_GEN1_SPECIES,
  aggregateBagItems,
  applyGen2ShinyDv16,
  collectRequestedBagTotals,
  computeGen12PartyStats,
  decodeBcd16,
  decodeBcd24,
  encodeBcd16,
  encodeBcd24,
  encodeGen12String,
  encodeTrainerName,
  evToStatExp,
  expForLevel,
  getBagPocketStackRule,
  isGen2ShinyDv16,
  makeSlotKey,
  packGen12Dv16,
  rebuildPocketSlots,
  toHex16,
  toHex8,
  type BagPocketStackRule,
  type RawBagSlotEntry,
} from "./editorHelpers";
import type {
  BagItemSaveEdit,
  EditableSavePokemon,
  PokemonSaveEdit,
  PokemonSlotTarget,
  SaveBagItemEntry,
  SaveBagPocket,
  SaveBagSnapshot,
  SaveChecksumChange,
  SaveEditPatch,
  SaveEditorSnapshot,
  SaveTrainerSnapshot,
  SaveWriteContext,
} from "./editorTypes";
import { detectGen1Layout } from "./gen1";
import { detectGen2Layout } from "./gen2";
import { GEN2_ITEM_ID_TO_SLUG } from "./tables/idTables";
import { SaveParseError, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

type Gen1Layout = NonNullable<ReturnType<typeof detectGen1Layout>>;
type Gen2Layout = NonNullable<ReturnType<typeof detectGen2Layout>>;

interface Gen2IntBagOffsets {
  moneyOffset: number;
  coinsOffset: number;
  itemPocketOffset: number;
  keyItemPocketOffset: number;
  ballPocketOffset: number;
}

const GEN1_INT_MONEY_OFFSET = 0x25f3;
const GEN1_INT_COINS_OFFSET = 0x2850;
const GEN1_INT_BAG_OFFSET = 0x25c9;
const GEN1_INT_BAG_CAPACITY = 20;

const GEN2_ITEM_POCKET_CAPACITY = 20;
const GEN2_BALL_POCKET_CAPACITY = 12;

function getGen2IntBagOffsets(layout: Gen2Layout): Gen2IntBagOffsets | null {
  if (layout.region !== "int") return null;
  if (layout.variant === "crystal") {
    return {
      moneyOffset: 0x23dc,
      coinsOffset: 0x23e3,
      itemPocketOffset: 0x2420,
      keyItemPocketOffset: 0x244a,
      ballPocketOffset: 0x2465,
    };
  }
  return {
    moneyOffset: 0x23db,
    coinsOffset: 0x23e2,
    itemPocketOffset: 0x241f,
    keyItemPocketOffset: 0x2449,
    ballPocketOffset: 0x2464,
  };
}

/**
 * Where the game keeps the backup copy of the checksummed Gen 2 region (trainerOffset..checksumEnd).
 * Crystal (INT/JPN) and JPN Gold/Silver store one contiguous copy, while INT Gold/Silver splits
 * the backup across five non-contiguous SRAM segments matching `pokegold`'s `SaveBackupPlayerData`
 * / `SaveBackupPokemonData` and `VerifyBackupChecksum` routines.
 * Each entry is [sourceStart, sourceEndExclusive, destination].
 */
function getGen2BackupCopies(layout: Gen2Layout): ReadonlyArray<readonly [number, number, number]> {
  if (layout.region === "jpn") {
    // JPN Crystal (0xADA) and JPN Gold/Silver (0xC83) store one contiguous backup at 0x7209 (bank 3).
    const len = layout.variant === "crystal" ? 0xada : 0xc83;
    return [[layout.trainerOffset, layout.trainerOffset + len, 0x7209]];
  }
  if (layout.variant === "crystal") {
    // pokecrystal.sym: sBackupGameData = 00:B209 -> 0x1209, len 0xB7A (sBackupGameDataEnd = 00:BD83).
    return [[0x2009, 0x2009 + 0xb7a, 0x1209]];
  }
  // pokegold.sym (file offset = bank * 0x2000 + (addr - 0xA000)):
  // sBackupPlayerData1 = 00:B5C7 (0x15C7, len 0x226)
  // sBackupPlayerData2 = 01:BD96 (0x3D96, len 0x1AA) — right after sHallOfFameEnd (01:BD96);
  //   PKHeX SAV2.GetFinalData had a transposed 0x3D69 offset that overwrote Hall of Fame team 30.
  // sBackupPlayerData3 = 00:AC6B (0x0C6B, len 0x47D)
  // sBackupCurMapData  = 03:BE39 (0x7E39, len 0x034)
  // sBackupPokemonData = 00:B0E8 (0x10E8, len 0x4DF)
  return [
    [0x2009, 0x222f, 0x15c7],
    [0x222f, 0x23d9, 0x3d96],
    [0x23d9, 0x2856, 0x0c6b],
    [0x2856, 0x288a, 0x7e39],
    [0x288a, 0x2d69, 0x10e8],
  ];
}

function getGen1BoxListSize(layout: Gen1Layout): number {
  return (layout.stringLen * 2 + 34) * layout.boxSlotCount + 2;
}

function getGen1BoxOffsets(payload: Uint8Array, layout: Gen1Layout, boxIndex: number): number[] {
  if (boxIndex < 0 || boxIndex >= layout.boxCount) return [];
  const currentBoxRaw = payload[layout.currentBoxIndexOffset];
  const currentBox = currentBoxRaw & 0x7f;
  const boxesInitialized = (currentBoxRaw & 0x80) !== 0;
  const boxListSize = getGen1BoxListSize(layout);
  const halfBoxes = layout.boxCount / 2;
  const bankOffset =
    boxIndex < halfBoxes
      ? 0x4000 + boxIndex * boxListSize
      : 0x6000 + (boxIndex - halfBoxes) * boxListSize;

  if (boxIndex === currentBox) {
    if (
      boxesInitialized &&
      bankOffset + boxListSize <= payload.length &&
      payload[bankOffset] === payload[layout.currentBoxOffset] &&
      payload[bankOffset + 1 + payload[bankOffset]] === 0xff
    ) {
      return [layout.currentBoxOffset, bankOffset];
    }
    return [layout.currentBoxOffset];
  }
  return boxesInitialized ? [bankOffset] : [];
}

function ensureGen1InactiveBoxesInitialized(out: Uint8Array, layout: Gen1Layout): void {
  const currentBoxRaw = out[layout.currentBoxIndexOffset];
  if ((currentBoxRaw & 0x80) !== 0) return;

  const currentBox = currentBoxRaw & 0x7f;
  const boxListSize = getGen1BoxListSize(layout);
  const halfBoxes = layout.boxCount / 2;

  for (let b = 0; b < layout.boxCount; b += 1) {
    const bankOffset =
      b < halfBoxes ? 0x4000 + b * boxListSize : 0x6000 + (b - halfBoxes) * boxListSize;
    if (bankOffset + boxListSize > out.length) continue;
    if (b === currentBox) {
      out.set(
        out.subarray(layout.currentBoxOffset, layout.currentBoxOffset + boxListSize),
        bankOffset,
      );
    } else {
      out[bankOffset] = 0;
      out[bankOffset + 1] = 0xff;
    }
  }

  out[layout.currentBoxIndexOffset] = currentBoxRaw | 0x80;
}

function getGen2BoxStride(layout: Gen2Layout): number {
  return (layout.stringLen * 2 + 33) * layout.boxSlotCount + 4;
}

function getGen2PrimaryBoxOffset(
  payload: Uint8Array,
  layout: Gen2Layout,
  boxIndex: number,
): number | null {
  if (boxIndex < 0 || boxIndex >= layout.boxCount) return null;
  const boxStride = getGen2BoxStride(layout);
  const currentBox = payload[layout.currentBoxIndexOffset] & 0x0f;
  const bankOffset =
    boxIndex < layout.splitAtIndex
      ? 0x4000 + boxIndex * boxStride
      : 0x6000 + (boxIndex - layout.splitAtIndex) * boxStride;
  if (bytesOutOfBounds(payload, bankOffset, layout.boxSlotCount, 32, layout.stringLen)) return null;
  if (payload[bankOffset] > layout.boxSlotCount && boxIndex === currentBox) {
    return layout.currentBoxOffset;
  }
  return bankOffset;
}

function getGen2WriteBoxOffsets(
  payload: Uint8Array,
  layout: Gen2Layout,
  boxIndex: number,
): number[] {
  if (boxIndex < 0 || boxIndex >= layout.boxCount) return [];
  const boxStride = getGen2BoxStride(layout);
  const currentBox = payload[layout.currentBoxIndexOffset] & 0x0f;
  const bankOffset =
    boxIndex < layout.splitAtIndex
      ? 0x4000 + boxIndex * boxStride
      : 0x6000 + (boxIndex - layout.splitAtIndex) * boxStride;

  if (boxIndex !== currentBox) {
    return [bankOffset];
  }
  if (payload[bankOffset] > layout.boxSlotCount) {
    return [layout.currentBoxOffset];
  }
  // If currentBoxOffset buffer also carries a valid list header for the active box, keep it mirrored
  if (
    !bytesOutOfBounds(payload, layout.currentBoxOffset, layout.boxSlotCount, 32, layout.stringLen) &&
    payload[layout.currentBoxOffset] === payload[bankOffset] &&
    payload[layout.currentBoxOffset + 1 + payload[layout.currentBoxOffset]] === 0xff
  ) {
    return [bankOffset, layout.currentBoxOffset];
  }
  return [bankOffset];
}

function bytesOutOfBounds(
  bytes: Uint8Array,
  listOffset: number,
  capacity: number,
  structSize: number,
  stringLen: number,
): boolean {
  return listOffset < 0 || listOffset + (stringLen * 2 + structSize + 1) * capacity + 2 > bytes.length;
}

interface ListGeometry {
  listOffset: number;
  capacity: number;
  isParty: boolean;
  structSize: number;
  stringLen: number;
  speciesListStart: number;
  entriesStart: number;
  otNamesStart: number;
  nicknamesStart: number;
}

// The name field holds NAME_LENGTH (11) bytes, but the naming screen stops at
// PLAYER_NAME_LENGTH - 1 = 7 characters (pret/pokered, pokecrystal constants). Japanese: 5.
function gen12MaxTrainerNameLength(stringLen: number): number {
  return Math.min(7, stringLen - 1);
}

function getListGeometry(
  listOffset: number,
  capacity: number,
  isParty: boolean,
  stringLen: number,
  gen: 1 | 2,
): ListGeometry {
  const structSize = isParty ? (gen === 1 ? 44 : 48) : gen === 1 ? 33 : 32;
  const speciesListStart = listOffset + 1;
  const entriesStart = listOffset + 2 + capacity;
  const otNamesStart = entriesStart + capacity * structSize;
  const nicknamesStart = otNamesStart + capacity * stringLen;
  return {
    listOffset,
    capacity,
    isParty,
    structSize,
    stringLen,
    speciesListStart,
    entriesStart,
    otNamesStart,
    nicknamesStart,
  };
}

interface ReadCountedPocketResult {
  slots: RawBagSlotEntry[];
  readOnlyReason?: string;
}

function readRawCountedPocketSlots(
  bytes: Uint8Array,
  offset: number,
  capacity: number,
): ReadCountedPocketResult {
  if (offset < 0 || offset + 2 + capacity * 2 > bytes.length) {
    return {
      slots: [],
      readOnlyReason: "Pocket data lies outside the save buffer.",
    };
  }
  const rawCount = bytes[offset];
  if (rawCount > capacity) {
    return {
      slots: [],
      readOnlyReason: `Pocket counter (${rawCount}) exceeds expected capacity (${capacity}).`,
    };
  }
  const slots: RawBagSlotEntry[] = [];
  let readOnlyReason: string | undefined;
  for (let i = 0; i < rawCount; i += 1) {
    const itemOff = offset + 1 + i * 2;
    const itemId = bytes[itemOff];
    const count = bytes[itemOff + 1];
    if (itemId === 0xff || itemId === 0) {
      readOnlyReason ??= `Slot ${i + 1} holds an unexpected empty or terminator ID (${toHex8(itemId)}) before the pocket count.`;
      break;
    }
    if (count === 0) {
      readOnlyReason ??= `Slot ${i + 1} holds item #${itemId} with quantity 0.`;
      continue;
    }
    slots.push({
      itemId,
      count,
      slotIndex: i,
    });
  }
  if (!readOnlyReason && bytes[offset + 1 + rawCount * 2] !== 0xff) {
    readOnlyReason =
      rawCount === 0
        ? `Empty pocket is missing its 0xFF terminator (found ${toHex8(bytes[offset + 1])}).`
        : `Pocket is missing its 0xFF terminator after ${rawCount} slot${rawCount === 1 ? "" : "s"}.`;
  }
  return readOnlyReason ? { slots, readOnlyReason } : { slots };
}

function readCountedPocket(
  bytes: Uint8Array,
  offset: number,
  capacity: number,
  slugMap: Readonly<Record<number, string>>,
): { items: SaveBagItemEntry[]; readOnlyReason?: string } {
  const { slots, readOnlyReason } = readRawCountedPocketSlots(bytes, offset, capacity);
  return {
    items: aggregateBagItems(slots, slugMap),
    ...(readOnlyReason ? { readOnlyReason } : {}),
  };
}

function applyCountedPocketEdits(
  out: Uint8Array,
  offset: number,
  capacity: number,
  game: "rby" | "gsc",
  stackRule: BagPocketStackRule,
  pocketLabel: string,
  edits: readonly BagItemSaveEdit[],
): void {
  if (edits.length === 0) return;
  const requestedTotals = collectRequestedBagTotals(edits, 0xfe);
  if (requestedTotals.size === 0) return;

  const { slots: rawSlots, readOnlyReason } = readRawCountedPocketSlots(out, offset, capacity);
  if (readOnlyReason) {
    throw new SaveParseError(`Cannot edit bag pocket "${pocketLabel}": ${readOnlyReason}`);
  }

  const { slots: nextSlots, changed } = rebuildPocketSlots(rawSlots, requestedTotals, {
    pocket: { game, id: edits[0].pocketId },
    pocketLabel,
    capacity,
    maxQty: stackRule.maxQty,
    allowMultiStack: stackRule.allowMultiStack,
  });
  if (!changed) return;

  out[offset] = nextSlots.length;
  for (let i = 0; i < capacity; i += 1) {
    const itemOff = offset + 1 + i * 2;
    if (i < nextSlots.length) {
      out[itemOff] = nextSlots[i].itemId & 0xff;
      out[itemOff + 1] = nextSlots[i].count & 0xff;
    } else if (i === nextSlots.length) {
      out[itemOff] = 0xff;
      out[itemOff + 1] = 0x00;
    } else {
      out[itemOff] = 0x00;
      out[itemOff + 1] = 0x00;
    }
  }
  out[offset + 1 + capacity * 2] = nextSlots.length === capacity ? 0xff : 0x00;
}

function unpackBadgesByte(byte: number): boolean[] {
  const out: boolean[] = [];
  for (let bit = 0; bit < 8; bit += 1) {
    out.push(((byte >>> bit) & 1) === 1);
  }
  return out;
}

function packBadgesByte(badges: readonly boolean[], fallbackByte: number): number {
  let byte = fallbackByte & 0xff;
  for (let bit = 0; bit < Math.min(8, badges.length); bit += 1) {
    if (badges[bit]) byte |= 1 << bit;
    else byte &= ~(1 << bit);
  }
  return byte & 0xff;
}

function inspectEditablePokemon(
  payload: Uint8Array,
  view: DataView,
  mon: ParsedSavePokemon,
  gen: 1 | 2,
  gen1Layout: Gen1Layout | null,
  gen2Layout: Gen2Layout | null,
): EditableSavePokemon {
  const stringLen = gen === 1 ? gen1Layout!.stringLen : gen2Layout!.stringLen;
  let listOffset: number | null = null;
  let capacity = 6;
  let slotIdx = 0;

  if (mon.isParty) {
    listOffset = gen === 1 ? gen1Layout!.partyOffset : gen2Layout!.partyOffset;
    capacity = 6;
    slotIdx = mon.partySlot ?? 0;
  } else {
    const boxIdx = mon.boxIndex ?? 0;
    slotIdx = mon.boxSlot ?? 0;
    if (gen === 1) {
      capacity = gen1Layout!.boxSlotCount;
      const offsets = getGen1BoxOffsets(payload, gen1Layout!, boxIdx);
      listOffset = offsets[0] ?? null;
    } else {
      capacity = gen2Layout!.boxSlotCount;
      listOffset = getGen2PrimaryBoxOffset(payload, gen2Layout!, boxIdx);
    }
  }

  let dv16 = packGen12Dv16(mon.ivs);
  let otid = 0;
  let friendship: number | null = null;
  let currentHp: number | null = null;

  if (listOffset !== null) {
    const geom = getListGeometry(listOffset, capacity, mon.isParty, stringLen, gen);
    if (!bytesOutOfBounds(payload, listOffset, capacity, geom.structSize, stringLen)) {
      const entryOff = geom.entriesStart + slotIdx * geom.structSize;
      dv16 = view.getUint16(entryOff + (gen === 1 ? 0x1b : 0x15), false);
      otid = view.getUint16(entryOff + (gen === 1 ? 0x0c : 0x06), false);
      friendship = gen === 2 ? payload[entryOff + 0x1b] : null;
      currentHp = mon.isParty
        ? view.getUint16(entryOff + (gen === 1 ? 0x01 : 0x22), false)
        : null;
    }
  }

  return {
    ...mon,
    slotKey: makeSlotKey(mon),
    pid: dv16,
    otid,
    shiny: gen === 2 ? isGen2ShinyDv16(dv16) : false,
    friendship,
    currentHp,
  };
}

export function inspectGen12Save(
  payload: Uint8Array,
  parsed: ParsedSaveFile,
): Pick<SaveEditorSnapshot, "pokemon" | "bag" | "trainer"> {
  if (parsed.generation !== 1 && parsed.generation !== 2) {
    throw new SaveParseError(`Expected Generation 1 or 2 save, got Generation ${parsed.generation}.`);
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);

  if (parsed.generation === 1) {
    const layout = detectGen1Layout(payload);
    if (!layout) {
      throw new SaveParseError("Could not detect Generation 1 save layout for inspection.");
    }

    const pokemon = [...parsed.party, ...parsed.boxes].map((mon) =>
      inspectEditablePokemon(payload, view, mon, 1, layout, null),
    );

    const badges = unpackBadgesByte(payload[layout.badgesOffset]);
    let bag: SaveBagSnapshot;
    let money: number | null = null;
    let coins: number | null = null;

    if (layout.region === "int") {
      money = decodeBcd24(payload, GEN1_INT_MONEY_OFFSET);
      coins = decodeBcd16(payload, GEN1_INT_COINS_OFFSET);
      const bagPocket = readCountedPocket(
        payload,
        GEN1_INT_BAG_OFFSET,
        GEN1_INT_BAG_CAPACITY,
        GEN1_ITEM_ID_TO_SLUG,
      );
      const itemsRule = getBagPocketStackRule("gen1", "items");
      bag = {
        supported: true,
        pockets: [
          {
            id: "items",
            label: "Bag Items",
            capacity: GEN1_INT_BAG_CAPACITY,
            maxQty: itemsRule.maxQty,
            allowMultiStack: itemsRule.allowMultiStack,
            canInsertNew: !bagPocket.readOnlyReason,
            ...(bagPocket.readOnlyReason ? { readOnlyReason: bagPocket.readOnlyReason } : {}),
            items: bagPocket.items,
          },
        ],
      };
    } else {
      bag = {
        supported: false,
        reason: "Bag editing requires International RBY layout.",
        pockets: [],
      };
    }

    const trainer: SaveTrainerSnapshot = {
      name: parsed.trainerName,
      maxNameLength: gen12MaxTrainerNameLength(layout.stringLen),
      trainerId: parsed.trainerId,
      secretId: null,
      money,
      maxMoney: 999999,
      coins,
      maxCoins: 9999,
      badges,
    };

    return { pokemon, bag, trainer };
  }

  const layout = detectGen2Layout(payload);
  if (!layout) {
    throw new SaveParseError("Could not detect Generation 2 save layout for inspection.");
  }

  const pokemon = [...parsed.party, ...parsed.boxes].map((mon) =>
    inspectEditablePokemon(payload, view, mon, 2, null, layout),
  );

  const badgeWord = view.getUint16(layout.johtoBadgesOffset, true);
  const badges = unpackBadgesByte(badgeWord & 0xff);
  const kantoBadges = unpackBadgesByte((badgeWord >>> 8) & 0xff);

  const intOffsets = getGen2IntBagOffsets(layout);
  let bag: SaveBagSnapshot;
  let money: number | null = null;
  let coins: number | null = null;

  if (intOffsets) {
    // Gen II switched from BCD to big-endian binary currency.
    money = payload[intOffsets.moneyOffset] * 65536 + view.getUint16(intOffsets.moneyOffset + 1);
    coins = view.getUint16(intOffsets.coinsOffset);
    const itemsPocket = readCountedPocket(
      payload,
      intOffsets.itemPocketOffset,
      GEN2_ITEM_POCKET_CAPACITY,
      GEN2_ITEM_ID_TO_SLUG,
    );
    const ballsPocket = readCountedPocket(
      payload,
      intOffsets.ballPocketOffset,
      GEN2_BALL_POCKET_CAPACITY,
      GEN2_ITEM_ID_TO_SLUG,
    );
    const itemsRule = getBagPocketStackRule("gen2", "items");
    const ballsRule = getBagPocketStackRule("gen2", "balls");
    const pockets: SaveBagPocket[] = [
      {
        id: "items",
        label: "Items",
        capacity: GEN2_ITEM_POCKET_CAPACITY,
        maxQty: itemsRule.maxQty,
        allowMultiStack: itemsRule.allowMultiStack,
        canInsertNew: !itemsPocket.readOnlyReason,
        ...(itemsPocket.readOnlyReason ? { readOnlyReason: itemsPocket.readOnlyReason } : {}),
        items: itemsPocket.items,
      },
      {
        id: "balls",
        label: "Balls",
        capacity: GEN2_BALL_POCKET_CAPACITY,
        maxQty: ballsRule.maxQty,
        allowMultiStack: ballsRule.allowMultiStack,
        canInsertNew: !ballsPocket.readOnlyReason,
        ...(ballsPocket.readOnlyReason ? { readOnlyReason: ballsPocket.readOnlyReason } : {}),
        items: ballsPocket.items,
      },
    ];
    bag = { supported: true, pockets };
  } else {
    bag = {
      supported: false,
      reason: "Bag editing requires International GSC layout.",
      pockets: [],
    };
  }

  const trainer: SaveTrainerSnapshot = {
    name: parsed.trainerName,
    maxNameLength: gen12MaxTrainerNameLength(layout.stringLen),
    trainerId: parsed.trainerId,
    secretId: null,
    money,
    maxMoney: 999999,
    coins,
    maxCoins: 9999,
    badges,
    kantoBadges,
  };

  return { pokemon, bag, trainer };
}

interface ExtractedGen12Entry {
  speciesByte: number;
  speciesNationalId: number;
  boxStruct: Uint8Array;
  partyExtra: Uint8Array | null;
  otBytes: Uint8Array;
  nickBytes: Uint8Array;
  wasParty: boolean;
  curHp: number | null;
  maxHp: number | null;
}

function readStatExp5(view: DataView, evOff: number) {
  return {
    hp: view.getUint16(evOff, false),
    attack: view.getUint16(evOff + 2, false),
    defense: view.getUint16(evOff + 4, false),
    speed: view.getUint16(evOff + 6, false),
    special: view.getUint16(evOff + 8, false),
  };
}

function writePartyStatsToStruct(
  structBytes: Uint8Array,
  gen: 1 | 2,
  speciesNationalId: number,
  ctx: SaveWriteContext | undefined,
  prevCurHp: number | null,
  prevMaxHp: number | null,
): void {
  const sView = new DataView(structBytes.buffer, structBytes.byteOffset, structBytes.byteLength);
  const isGen1 = gen === 1;
  const level = isGen1 ? structBytes[0x21] || structBytes[0x03] || 1 : structBytes[0x1f] || 1;
  const dv16 = sView.getUint16(isGen1 ? 0x1b : 0x15, false);
  const statExp = readStatExp5(sView, isGen1 ? 0x11 : 0x0b);
  const baseStats = ctx?.baseStatsByNationalId?.[speciesNationalId];
  const computed = computeGen12PartyStats(baseStats, dv16, statExp, level);
  if (!computed) return;

  let nextCurHp = computed.maxHp;
  if (prevCurHp !== null && prevMaxHp !== null && prevMaxHp > 0) {
    if (prevCurHp >= prevMaxHp) {
      nextCurHp = computed.maxHp;
    } else {
      const delta = computed.maxHp - prevMaxHp;
      nextCurHp = Math.max(0, Math.min(computed.maxHp, prevCurHp + Math.max(0, delta)));
    }
  } else if (prevCurHp !== null && prevCurHp > 0) {
    nextCurHp = Math.min(computed.maxHp, prevCurHp);
  }

  if (isGen1) {
    sView.setUint16(0x01, nextCurHp, false);
    sView.setUint16(0x22, computed.maxHp, false);
    sView.setUint16(0x24, computed.attack, false);
    sView.setUint16(0x26, computed.defense, false);
    sView.setUint16(0x28, computed.speed, false);
    sView.setUint16(0x2a, computed.spAtk, false);
  } else {
    sView.setUint16(0x22, nextCurHp, false);
    sView.setUint16(0x24, computed.maxHp, false);
    sView.setUint16(0x26, computed.attack, false);
    sView.setUint16(0x28, computed.defense, false);
    sView.setUint16(0x2a, computed.speed, false);
    sView.setUint16(0x2c, computed.spAtk, false);
    sView.setUint16(0x2e, computed.spDef, false);
  }
}

function extractEntryFromList(
  bytes: Uint8Array,
  geom: ListGeometry,
  slotIdx: number,
  gen: 1 | 2,
  speciesNationalId: number,
): ExtractedGen12Entry {
  const isGen1 = gen === 1;
  const boxSize = isGen1 ? 33 : 32;
  const entryOff = geom.entriesStart + slotIdx * geom.structSize;
  const fullStruct = bytes.slice(entryOff, entryOff + geom.structSize);
  const sView = new DataView(fullStruct.buffer, fullStruct.byteOffset, fullStruct.byteLength);

  const boxStruct = fullStruct.slice(0, boxSize);
  if (isGen1 && geom.isParty) {
    // Sync box-level byte (+0x03) with party-level byte (+0x21) before converting to box struct
    boxStruct[0x03] = fullStruct[0x21] || fullStruct[0x03];
  }

  let speciesByte = bytes[geom.speciesListStart + slotIdx];
  if (!speciesByte || speciesByte === 0xff) {
    speciesByte = isGen1
      ? (NATIONAL_ID_TO_GEN1_SPECIES[speciesNationalId] ?? fullStruct[0])
      : fullStruct[0];
  }

  const curHp = geom.isParty ? sView.getUint16(isGen1 ? 0x01 : 0x22, false) : null;
  const maxHp = geom.isParty ? sView.getUint16(isGen1 ? 0x22 : 0x24, false) : null;

  return {
    speciesByte,
    speciesNationalId,
    boxStruct,
    partyExtra: geom.isParty ? fullStruct.slice(boxSize) : null,
    otBytes: bytes.slice(
      geom.otNamesStart + slotIdx * geom.stringLen,
      geom.otNamesStart + (slotIdx + 1) * geom.stringLen,
    ),
    nickBytes: bytes.slice(
      geom.nicknamesStart + slotIdx * geom.stringLen,
      geom.nicknamesStart + (slotIdx + 1) * geom.stringLen,
    ),
    wasParty: geom.isParty,
    curHp,
    maxHp,
  };
}

function removeSlotFromPackedList(out: Uint8Array, geom: ListGeometry, slotIdx: number): void {
  const count = out[geom.listOffset];
  if (count === 0 || slotIdx < 0 || slotIdx >= count) {
    throw new SaveParseError(`Invalid list removal slot ${slotIdx} (count=${count}).`);
  }

  for (let i = slotIdx; i < count - 1; i += 1) {
    out[geom.speciesListStart + i] = out[geom.speciesListStart + i + 1];

    const dstEntry = geom.entriesStart + i * geom.structSize;
    const srcEntry = geom.entriesStart + (i + 1) * geom.structSize;
    out.copyWithin(dstEntry, srcEntry, srcEntry + geom.structSize);

    const dstOt = geom.otNamesStart + i * geom.stringLen;
    const srcOt = geom.otNamesStart + (i + 1) * geom.stringLen;
    out.copyWithin(dstOt, srcOt, srcOt + geom.stringLen);

    const dstNick = geom.nicknamesStart + i * geom.stringLen;
    const srcNick = geom.nicknamesStart + (i + 1) * geom.stringLen;
    out.copyWithin(dstNick, srcNick, srcNick + geom.stringLen);
  }

  const lastIdx = count - 1;
  out[geom.speciesListStart + lastIdx] = 0xff;
  if (lastIdx + 1 <= geom.capacity) {
    out[geom.speciesListStart + lastIdx + 1] = 0x00;
  }
  out.fill(0x00, geom.entriesStart + lastIdx * geom.structSize, geom.entriesStart + count * geom.structSize);
  out.fill(0x50, geom.otNamesStart + lastIdx * geom.stringLen, geom.otNamesStart + count * geom.stringLen);
  out.fill(0x50, geom.nicknamesStart + lastIdx * geom.stringLen, geom.nicknamesStart + count * geom.stringLen);
  out[geom.listOffset] = count - 1;
}

function appendEntryToPackedList(
  out: Uint8Array,
  geom: ListGeometry,
  entry: ExtractedGen12Entry,
  gen: 1 | 2,
  ctx: SaveWriteContext | undefined,
): void {
  const count = out[geom.listOffset];
  if (count >= geom.capacity) {
    throw new SaveParseError(
      geom.isParty
        ? "Cannot move Pokémon into party: party already has 6 Pokémon."
        : "Cannot move Pokémon into target PC box: box is full.",
    );
  }

  const isGen1 = gen === 1;
  const boxSize = isGen1 ? 33 : 32;
  const structBytes = new Uint8Array(geom.structSize);
  structBytes.set(entry.boxStruct.subarray(0, boxSize), 0);

  if (geom.isParty) {
    if (entry.partyExtra && entry.partyExtra.length === geom.structSize - boxSize) {
      structBytes.set(entry.partyExtra, boxSize);
    }
    if (isGen1) {
      const lv = structBytes[0x03] || 1;
      structBytes[0x21] = lv;
    }
    writePartyStatsToStruct(
      structBytes,
      gen,
      entry.speciesNationalId,
      ctx,
      entry.curHp,
      entry.maxHp,
    );
    // Fallback if ctx lacked baseStats and box->party had 0 maxHp/curHp
    const sView = new DataView(structBytes.buffer);
    const maxHpOff = isGen1 ? 0x22 : 0x24;
    const curHpOff = isGen1 ? 0x01 : 0x22;
    if (sView.getUint16(maxHpOff, false) === 0) {
      const lv = isGen1 ? structBytes[0x21] || 1 : structBytes[0x1f] || 1;
      const fallbackHp = Math.max(11, lv * 2 + 10);
      sView.setUint16(maxHpOff, fallbackHp, false);
      sView.setUint16(curHpOff, fallbackHp, false);
    }
  }

  out[geom.speciesListStart + count] = entry.speciesByte;
  out[geom.speciesListStart + count + 1] = 0xff;
  out.set(structBytes, geom.entriesStart + count * geom.structSize);
  out.set(entry.otBytes, geom.otNamesStart + count * geom.stringLen);
  out.set(entry.nickBytes, geom.nicknamesStart + count * geom.stringLen);
  out[geom.listOffset] = count + 1;
}

const GEN1_TYPE_NAME_TO_BYTE: Readonly<Record<string, number>> = {
  normal: 0x00, fighting: 0x01, flying: 0x02, poison: 0x03, ground: 0x04,
  rock: 0x05, bug: 0x07, ghost: 0x08, fire: 0x14, water: 0x15,
  grass: 0x16, electric: 0x17, psychic: 0x18, ice: 0x19, dragon: 0x1a,
};

function applyPokemonFieldEditsAtSlot(
  out: Uint8Array,
  view: DataView,
  geom: ListGeometry,
  slotIdx: number,
  mon: ParsedSavePokemon,
  edit: PokemonSaveEdit,
  gen: 1 | 2,
  ctx: SaveWriteContext | undefined,
): { oldBaseId: string; newBaseId: string } | null {
  const isGen1 = gen === 1;
  const maxMove = isGen1 ? 165 : 251;
  const entryOff = geom.entriesStart + slotIdx * geom.structSize;
  const nickOff = geom.nicknamesStart + slotIdx * geom.stringLen;
  const otOff = geom.otNamesStart + slotIdx * geom.stringLen;

  const prevCurHp = geom.isParty ? view.getUint16(entryOff + (isGen1 ? 0x01 : 0x22), false) : null;
  const prevMaxHp = geom.isParty ? view.getUint16(entryOff + (isGen1 ? 0x22 : 0x24), false) : null;

  const otid = view.getUint16(entryOff + (isGen1 ? 0x0c : 0x06), false);
  const oldDv16 = view.getUint16(entryOff + (isGen1 ? 0x1b : 0x15), false);

  if (edit.nickname !== undefined) {
    out.set(encodeGen12String(edit.nickname, geom.stringLen), nickOff);
  }

  let statsDirty = false;
  let effectiveSpeciesId = mon.speciesNationalId;

  if (edit.speciesId !== undefined) {
    const maxSpecies = isGen1 ? 151 : 251;
    const clampedNat = Math.max(1, Math.min(maxSpecies, Math.round(edit.speciesId)));
    const nextSpeciesByte = isGen1 ? NATIONAL_ID_TO_GEN1_SPECIES[clampedNat] : clampedNat;
    if (nextSpeciesByte !== undefined && clampedNat !== mon.speciesNationalId) {
      out[geom.speciesListStart + slotIdx] = nextSpeciesByte;
      out[entryOff + 0x00] = nextSpeciesByte;
      effectiveSpeciesId = clampedNat;
      statsDirty = true;

      if (isGen1) {
        const nextTypes = ctx?.typesByNationalId?.[clampedNat];
        if (nextTypes && nextTypes.length > 0) {
          const t1 = GEN1_TYPE_NAME_TO_BYTE[nextTypes[0].toLowerCase()];
          const t2 = GEN1_TYPE_NAME_TO_BYTE[(nextTypes[1] ?? nextTypes[0]).toLowerCase()];
          if (t1 !== undefined) out[entryOff + 0x05] = t1;
          if (t2 !== undefined) out[entryOff + 0x06] = t2;
        }
      }
    }
  }

  if (edit.level !== undefined) {
    const lv = Math.max(1, Math.min(100, Math.round(edit.level)));
    if (isGen1) {
      out[entryOff + 0x03] = lv;
      if (geom.isParty) out[entryOff + 0x21] = lv;
    } else {
      out[entryOff + 0x1f] = lv;
    }
    statsDirty = true;

    if (edit.exp === undefined) {
      const growthRate = ctx?.growthRateByNationalId?.[effectiveSpeciesId] ?? "medium";
      const nextExp = Math.max(0, Math.min(0xffffff, expForLevel(lv, growthRate)));
      const expOff = entryOff + (isGen1 ? 0x0e : 0x08);
      out[expOff] = (nextExp >>> 16) & 0xff;
      out[expOff + 1] = (nextExp >>> 8) & 0xff;
      out[expOff + 2] = nextExp & 0xff;
    }
  }

  if (edit.exp !== undefined) {
    const clampedExp = Math.max(0, Math.min(0xffffff, Math.floor(edit.exp)));
    const expOff = entryOff + (isGen1 ? 0x0e : 0x08);
    out[expOff] = (clampedExp >>> 16) & 0xff;
    out[expOff + 1] = (clampedExp >>> 8) & 0xff;
    out[expOff + 2] = clampedExp & 0xff;
  }

  if (!isGen1 && edit.heldItemId !== undefined) {
    out[entryOff + 0x01] = Math.max(0, Math.min(255, Math.round(edit.heldItemId)));
  }

  if (edit.moveIds !== undefined) {
    const moveOff = entryOff + (isGen1 ? 0x08 : 0x02);
    const ppOff = entryOff + (isGen1 ? 0x1d : 0x17);
    const cleanedMoves = edit.moveIds
      .filter((id) => Number.isFinite(id) && id > 0 && id <= maxMove)
      .slice(0, 4);

    for (let m = 0; m < 4; m += 1) {
      const oldMove = out[moveOff + m];
      const nextMove = cleanedMoves[m] ?? 0;
      const oldPpByte = out[ppOff + m];
      out[moveOff + m] = nextMove;

      if (nextMove === 0) {
        out[ppOff + m] = 0;
      } else if (nextMove !== oldMove) {
        const ppUps = (oldPpByte >>> 6) & 0x03;
        const basePp = ctx?.movePpById?.[nextMove] ?? 20;
        const curPp = Math.min(63, Math.floor(basePp * (1 + 0.2 * ppUps)));
        out[ppOff + m] = (oldPpByte & 0xc0) | (curPp & 0x3f);
      }
    }
  }

  if (edit.evs !== undefined) {
    const evOff = entryOff + (isGen1 ? 0x11 : 0x0b);
    const spcEv = Math.max(edit.evs.sp_atk ?? 0, edit.evs.sp_def ?? 0);
    view.setUint16(evOff, evToStatExp(edit.evs.hp), false);
    view.setUint16(evOff + 2, evToStatExp(edit.evs.attack), false);
    view.setUint16(evOff + 4, evToStatExp(edit.evs.defense), false);
    view.setUint16(evOff + 6, evToStatExp(edit.evs.speed), false);
    view.setUint16(evOff + 8, evToStatExp(spcEv), false);
    statsDirty = true;
  }

  let nextDv16 = oldDv16;
  if (edit.ivs !== undefined) {
    nextDv16 = packGen12Dv16(edit.ivs);
  }
  if (!isGen1 && edit.shiny !== undefined) {
    nextDv16 = applyGen2ShinyDv16(nextDv16, edit.shiny);
  }
  if (nextDv16 !== oldDv16) {
    view.setUint16(entryOff + (isGen1 ? 0x1b : 0x15), nextDv16, false);
    statsDirty = true;
  }

  if (!isGen1 && edit.friendship !== undefined) {
    out[entryOff + 0x1b] = Math.max(0, Math.min(255, Math.round(edit.friendship)));
  }

  if (geom.isParty && statsDirty) {
    const structView = out.subarray(entryOff, entryOff + geom.structSize);
    writePartyStatsToStruct(
      structView,
      gen,
      effectiveSpeciesId,
      ctx,
      prevCurHp,
      prevMaxHp,
    );
  }

  if (nextDv16 !== oldDv16) {
    const otSlice = out.subarray(otOff, otOff + geom.stringLen);
    const otHash = hashOtBytes(otSlice);
    const oldBaseId = `g${gen}:${otid}:${oldDv16.toString(16).padStart(4, "0")}:${otHash}`;
    const newBaseId = `g${gen}:${otid}:${nextDv16.toString(16).padStart(4, "0")}:${otHash}`;
    return { oldBaseId, newBaseId };
  }

  return null;
}

function calcGen1InvertedSum(bytes: Uint8Array, start: number, endExclusive: number): number {
  let sum = 0;
  for (let i = start; i < endExclusive; i += 1) {
    sum = (sum + bytes[i]) & 0xff;
  }
  return (~sum) & 0xff;
}

function updateGen1BankChecksumsIfNeeded(
  beforeBytes: Uint8Array,
  out: Uint8Array,
  bankIndex: 2 | 3,
  layout: Gen1Layout,
  forceUpdate: boolean,
  checksums: SaveChecksumChange[],
): void {
  const bankStart = bankIndex === 2 ? 0x4000 : 0x6000;
  const boxesPerBank = layout.boxCount / 2;
  const boxListSize = getGen1BoxListSize(layout);
  const allChecksumOff = bankStart + boxesPerBank * boxListSize;
  const indivChecksumOff = allChecksumOff + 1;
  if (indivChecksumOff + boxesPerBank > out.length) return;

  const beforeExpectedAll = calcGen1InvertedSum(beforeBytes, bankStart, allChecksumOff);
  const hadValidBankChecksum = beforeBytes[allChecksumOff] === beforeExpectedAll;
  if (!forceUpdate && !hadValidBankChecksum) return;

  for (let b = 0; b < boxesPerBank; b += 1) {
    const boxStart = bankStart + b * boxListSize;
    out[indivChecksumOff + b] = calcGen1InvertedSum(out, boxStart, boxStart + boxListSize);
  }

  const prevAll = beforeBytes[allChecksumOff];
  const nextAll = calcGen1InvertedSum(out, bankStart, allChecksumOff);
  out[allChecksumOff] = nextAll;
  if (prevAll !== nextAll || forceUpdate) {
    checksums.push({
      block: `Gen 1 SRAM Bank ${bankIndex}`,
      before: toHex8(prevAll),
      after: toHex8(nextAll),
    });
  }
}

function isSameContainer(mon: ParsedSavePokemon, target: PokemonSlotTarget): boolean {
  if (mon.isParty && target.isParty) return true;
  if (!mon.isParty && !target.isParty && (mon.boxIndex ?? 0) === target.boxIndex) return true;
  return false;
}

export function patchGen12Save(
  payload: Uint8Array,
  parsed: ParsedSaveFile,
  patch: SaveEditPatch,
  ctx?: SaveWriteContext,
): {
  payload: Uint8Array;
  checksums: SaveChecksumChange[];
  identityRemap: Record<string, string>;
} {
  if (parsed.generation !== 1 && parsed.generation !== 2) {
    throw new SaveParseError(`Expected Generation 1 or 2 save, got Generation ${parsed.generation}.`);
  }

  const gen = parsed.generation;
  const gen1Layout = gen === 1 ? detectGen1Layout(payload) : null;
  const gen2Layout = gen === 2 ? detectGen2Layout(payload) : null;
  if (gen === 1 && !gen1Layout) {
    throw new SaveParseError("Could not validate Generation 1 save layout before patching.");
  }
  if (gen === 2 && !gen2Layout) {
    throw new SaveParseError("Could not validate Generation 2 save layout before patching.");
  }

  const layout = gen1Layout ?? gen2Layout!;
  const { stringLen, boxCount, boxSlotCount: boxCapacity } = layout;
  const trainerOff = gen1Layout?.otOffset ?? gen2Layout!.trainerOffset + 2;
  const oldName = payload.subarray(trainerOff, trainerOff + stringLen);
  const name = patch.trainerEdit?.name;
  const encoded = name === undefined ? null : encodeTrainerName(gen, name, stringLen);
  const newName = encoded?.some((b, i) => b !== oldName[i]) ? encoded : null;
  if (newName && name!.length > gen12MaxTrainerNameLength(stringLen)) {
    throw new SaveParseError(`Trainer names must fit in ${gen12MaxTrainerNameLength(stringLen)} characters.`);
  }

  // Always a real copy: `slice()` on a Node Buffer returns a view that shares memory.
  const out = new Uint8Array(payload);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const identityRemap: Record<string, string> = {};
  let touchedGen1Bank2 = false;
  let touchedGen1Bank3 = false;

  const resolveListOffsets = (isParty: boolean, boxIndex?: number): number[] => {
    if (isParty) {
      return [gen === 1 ? gen1Layout!.partyOffset : gen2Layout!.partyOffset];
    }
    const bIdx = boxIndex ?? 0;
    if (bIdx < 0 || bIdx >= boxCount) {
      throw new SaveParseError(`Invalid PC box index ${bIdx}.`);
    }
    if (gen === 1) {
      const currentBox = out[gen1Layout!.currentBoxIndexOffset] & 0x7f;
      if (bIdx !== currentBox && (out[gen1Layout!.currentBoxIndexOffset] & 0x80) === 0) {
        ensureGen1InactiveBoxesInitialized(out, gen1Layout!);
        touchedGen1Bank2 = true;
        touchedGen1Bank3 = true;
      }
      const offsets = getGen1BoxOffsets(out, gen1Layout!, bIdx);
      for (const off of offsets) {
        if (off >= 0x4000 && off < 0x6000) touchedGen1Bank2 = true;
        else if (off >= 0x6000 && off < 0x8000) touchedGen1Bank3 = true;
      }
      return offsets;
    }
    return getGen2WriteBoxOffsets(out, gen2Layout!, bIdx);
  };

  // 1. Apply in-place Pokémon field edits BEFORE moving slots across packed lists
  const allMons = [...parsed.party, ...parsed.boxes];
  const monBySlotKey = new Map<string, ParsedSavePokemon>();
  for (const mon of allMons) {
    monBySlotKey.set(makeSlotKey(mon), mon);
  }

  const pokemonEdits = patch.pokemonEdits ?? {};
  for (const [slotKey, edit] of Object.entries(pokemonEdits)) {
    const mon = monBySlotKey.get(slotKey);
    if (!mon) continue;

    if (gen === 2) validateHeldItem(2, mon.heldItemId, edit);
    const listOffsets = resolveListOffsets(mon.isParty, mon.boxIndex);
    const capacity = mon.isParty ? 6 : boxCapacity;
    const slotIdx = mon.isParty ? (mon.partySlot ?? 0) : (mon.boxSlot ?? 0);

    for (let idx = 0; idx < listOffsets.length; idx += 1) {
      const listOff = listOffsets[idx];
      const geom = getListGeometry(listOff, capacity, mon.isParty, stringLen, gen);
      if (bytesOutOfBounds(out, listOff, capacity, geom.structSize, stringLen)) continue;
      if (slotIdx < 0 || slotIdx >= out[listOff]) continue;

      const remap = applyPokemonFieldEditsAtSlot(out, view, geom, slotIdx, mon, edit, gen, ctx);
      if (idx === 0 && remap && remap.oldBaseId !== remap.newBaseId) {
        const suffix = mon.saveIdentity.startsWith(`${remap.oldBaseId}:`)
          ? mon.saveIdentity.slice(remap.oldBaseId.length)
          : "";
        identityRemap[mon.saveIdentity] = `${remap.newBaseId}${suffix}`;
      }
    }
  }

  // 2. Apply Pokemon slot transfers (Party <-> Box or Box <-> Box)
  interface PendingMove {
    mon: ParsedSavePokemon;
    sourceIsParty: boolean;
    sourceBoxIndex: number;
    sourceSlot: number;
    target: PokemonSlotTarget;
  }

  const pendingMoves: PendingMove[] = [];
  for (const [slotKey, edit] of Object.entries(pokemonEdits)) {
    if (!edit.moveTo) continue;
    const mon = monBySlotKey.get(slotKey);
    if (!mon) continue;
    if (isSameContainer(mon, edit.moveTo)) continue;
    // GSC moves sPartyMail along with the packed party (pret pokegold and
    // pokecrystal engine/pokemon/move_mon.asm, RemoveMonFromPartyOrBox).
    // Our list writer only moves Pokémon, so don't shift a later Mail holder.
    const holder = gen === 2 && mon.isParty ? parsed.party.find(other =>
      (other.partySlot ?? 0) > (mon.partySlot ?? 0) && isMail(2, other.heldItemId)) : undefined;
    if (holder) {
      throw new SaveParseError(
        `Take Mail from ${monLabel(holder)} in-game before depositing ${monLabel(mon)}.`);
    }
    pendingMoves.push({
      mon,
      sourceIsParty: mon.isParty,
      sourceBoxIndex: mon.boxIndex ?? 0,
      sourceSlot: mon.isParty ? (mon.partySlot ?? 0) : (mon.boxSlot ?? 0),
      target: edit.moveTo,
    });
  }

  if (pendingMoves.length > 0) {
    const partyOffset = gen === 1 ? gen1Layout!.partyOffset : gen2Layout!.partyOffset;
    const currentPartyCount = out[partyOffset];
    const partyRemovals = pendingMoves.filter((m) => m.sourceIsParty).length;
    const partyAdditions = pendingMoves.filter((m) => m.target.isParty).length;
    const finalPartyCount = currentPartyCount - partyRemovals + partyAdditions;

    if (finalPartyCount < 1) {
      throw new SaveParseError("Party must retain at least 1 Pokémon.");
    }
    if (finalPartyCount > 6) {
      throw new SaveParseError("Cannot exceed 6 Pokémon in the party.");
    }

    // Extract all moving entries first (before shifting indices)
    const extractedMoves = pendingMoves.map((move) => {
      const srcOffsets = resolveListOffsets(
        move.sourceIsParty,
        move.sourceIsParty ? undefined : move.sourceBoxIndex,
      );
      if (srcOffsets.length === 0) {
        throw new SaveParseError("Could not locate source list for Pokémon transfer.");
      }
      const capacity = move.sourceIsParty ? 6 : boxCapacity;
      const primaryGeom = getListGeometry(srcOffsets[0], capacity, move.sourceIsParty, stringLen, gen);
      if (move.sourceSlot < 0 || move.sourceSlot >= out[srcOffsets[0]]) {
        throw new SaveParseError(`Invalid source slot ${move.sourceSlot} for Pokémon transfer.`);
      }
      const effectiveSpeciesId = pokemonEdits[makeSlotKey(move.mon)]?.speciesId ?? move.mon.speciesNationalId;
      const entry = extractEntryFromList(
        out,
        primaryGeom,
        move.sourceSlot,
        gen,
        effectiveSpeciesId,
      );
      return { ...move, entry };
    });

    // Remove from source lists in descending slot order per container so earlier indices remain valid
    const sortedForRemoval = [...extractedMoves].sort((a, b) => b.sourceSlot - a.sourceSlot);
    for (const move of sortedForRemoval) {
      const srcOffsets = resolveListOffsets(
        move.sourceIsParty,
        move.sourceIsParty ? undefined : move.sourceBoxIndex,
      );
      const capacity = move.sourceIsParty ? 6 : boxCapacity;
      for (const listOff of srcOffsets) {
        const geom = getListGeometry(listOff, capacity, move.sourceIsParty, stringLen, gen);
        removeSlotFromPackedList(out, geom, move.sourceSlot);
      }
    }

    // Double check party didn't hit 0 without an incoming replacement, then append to target lists
    const orderedForAppend = [...extractedMoves].sort((a, b) => {
      const aSlot = a.target.isParty ? a.target.partySlot : a.target.boxSlot;
      const bSlot = b.target.isParty ? b.target.partySlot : b.target.boxSlot;
      return aSlot - bSlot;
    });

    for (const move of orderedForAppend) {
      const dstOffsets = resolveListOffsets(
        move.target.isParty,
        move.target.isParty ? undefined : move.target.boxIndex,
      );
      if (dstOffsets.length === 0) {
        throw new SaveParseError("Could not locate destination list for Pokémon transfer.");
      }
      const capacity = move.target.isParty ? 6 : boxCapacity;
      for (const listOff of dstOffsets) {
        const geom = getListGeometry(listOff, capacity, move.target.isParty, stringLen, gen);
        appendEntryToPackedList(out, geom, move.entry, gen, ctx);
      }
    }
  }

  // 3. Apply Bag Edits
  const bagEdits = patch.bagEdits ?? [];
  if (bagEdits.length > 0) {
    if (bagEdits.some(e => e.pocketId !== "items" && !(gen === 2 && e.pocketId === "balls"))) {
      throw new SaveParseError("Choose an editable bag pocket for this game.");
    }
    if (gen === 1) {
      if (gen1Layout!.region === "int") {
        const itemEdits = bagEdits.filter((e) => e.pocketId === "items");
        applyCountedPocketEdits(
          out,
          GEN1_INT_BAG_OFFSET,
          GEN1_INT_BAG_CAPACITY,
          "rby",
          getBagPocketStackRule("gen1", "items"),
          "Bag Items",
          itemEdits,
        );
      }
    } else {
      const intOffsets = getGen2IntBagOffsets(gen2Layout!);
      if (intOffsets) {
        const itemEdits = bagEdits.filter((e) => e.pocketId === "items");
        const ballEdits = bagEdits.filter((e) => e.pocketId === "balls");
        applyCountedPocketEdits(
          out,
          intOffsets.itemPocketOffset,
          GEN2_ITEM_POCKET_CAPACITY,
          "gsc",
          getBagPocketStackRule("gen2", "items"),
          "Items",
          itemEdits,
        );
        applyCountedPocketEdits(
          out,
          intOffsets.ballPocketOffset,
          GEN2_BALL_POCKET_CAPACITY,
          "gsc",
          getBagPocketStackRule("gen2", "balls"),
          "Balls",
          ballEdits,
        );
      }
    }
  }

  // 4. Apply Trainer Edits
  const trainerEdit = patch.trainerEdit;
  if (trainerEdit) {
    if (gen === 1) {
      const layout = gen1Layout!;
      if (trainerEdit.badges !== undefined) {
        out[layout.badgesOffset] = packBadgesByte(trainerEdit.badges, out[layout.badgesOffset]);
      }
      if (layout.region === "int") {
        if (trainerEdit.money !== undefined) {
          out.set(encodeBcd24(trainerEdit.money), GEN1_INT_MONEY_OFFSET);
        }
        if (trainerEdit.coins !== undefined) {
          out.set(encodeBcd16(trainerEdit.coins), GEN1_INT_COINS_OFFSET);
        }
      }
    } else {
      const layout = gen2Layout!;
      if (trainerEdit.badges !== undefined || trainerEdit.kantoBadges !== undefined) {
        const curWord = view.getUint16(layout.johtoBadgesOffset, true);
        const johtoByte =
          trainerEdit.badges !== undefined
            ? packBadgesByte(trainerEdit.badges, curWord & 0xff)
            : curWord & 0xff;
        const kantoByte =
          trainerEdit.kantoBadges !== undefined
            ? packBadgesByte(trainerEdit.kantoBadges, (curWord >>> 8) & 0xff)
            : (curWord >>> 8) & 0xff;
        view.setUint16(layout.johtoBadgesOffset, (kantoByte << 8) | johtoByte, true);
      }
      const intOffsets = getGen2IntBagOffsets(layout);
      if (intOffsets) {
        if (trainerEdit.money !== undefined) {
          const money = Math.max(0, Math.min(999999, trainerEdit.money));
          out[intOffsets.moneyOffset] = money >>> 16;
          view.setUint16(intOffsets.moneyOffset + 1, money & 0xffff);
        }
        if (trainerEdit.coins !== undefined) {
          view.setUint16(intOffsets.coinsOffset, Math.max(0, Math.min(9999, trainerEdit.coins)));
        }
      }
    }
  }

  // pret/pokered & pokeyellow NameRatersHouseCheckMonOTScript and pokegold &
  // pokecrystal CheckIfMonIsYourOT compare the ID and all NAME_LENGTH bytes.
  // Battle obedience uses just the ID. Crystal's caught gender is not compared.
  if (newName) {
    const idOff = gen1Layout?.tidOffset ?? gen2Layout!.trainerOffset;
    const idRel = gen === 1 ? 12 : 6;
    const owned = (bytes: Uint8Array, entry: number, ot: number) =>
      bytes[entry + idRel] === payload[idOff] &&
      bytes[entry + idRel + 1] === payload[idOff + 1] &&
      oldName.every((b, i) => bytes[ot + i] === b);

    // The tracker hashes OT bytes. Match original slots (including padding) before
    // composing the new hash with any DV change and duplicate-identity suffix.
    const hash = hashOtBytes(newName);
    for (const mon of allMons) {
      const box = mon.boxIndex ?? 0;
      const off = mon.isParty ? layout.partyOffset : gen1Layout
        ? getGen1BoxOffsets(payload, gen1Layout, box)[0]
        : getGen2PrimaryBoxOffset(payload, gen2Layout!, box);
      if (off == null) continue;
      const g = getListGeometry(off, mon.isParty ? 6 : boxCapacity, mon.isParty, stringLen, gen);
      const index = mon.partySlot ?? mon.boxSlot ?? 0;
      if (!owned(payload, g.entriesStart + index * g.structSize, g.otNamesStart + index * stringLen)) continue;
      const key = mon.saveIdentity;
      const parts = (identityRemap[key] ?? key).split(":");
      if (parts[3] !== hash) {
        parts[3] = hash;
        identityRemap[key] = parts.join(":");
      }
    }

    const renameList = (off: number, party = false) => {
      const capacity = party ? 6 : boxCapacity;
      const g = getListGeometry(off, capacity, party, stringLen, gen);
      if (bytesOutOfBounds(out, off, capacity, g.structSize, stringLen) || out[off] > capacity) return;
      for (let i = 0; i < out[off]; i++) {
        const ot = g.otNamesStart + i * stringLen;
        if (!owned(out, g.entriesStart + i * g.structSize, ot)) continue;
        out.set(newName, ot);
        if (gen === 1 && off >= 0x6000) touchedGen1Bank3 = true;
        else if (gen === 1 && off >= 0x4000) touchedGen1Bank2 = true;
      }
    };
    renameList(layout.partyOffset, true);
    // Current and banked copies can have different counts. Inspect each independently.
    renameList(layout.currentBoxOffset);
    if (!gen1Layout || (out[layout.currentBoxIndexOffset] & 0x80) !== 0) {
      const split = gen2Layout?.splitAtIndex ?? boxCount / 2;
      const stride = gen1Layout ? getGen1BoxListSize(gen1Layout) : getGen2BoxStride(gen2Layout!);
      for (let b = 0; b < boxCount; b++) {
        renameList(b < split ? 0x4000 + b * stride : 0x6000 + (b - split) * stride);
      }
    }

    // pret ram/wram.asm: nickname, OT, box struct. Offsets from SAV1Offsets /
    // SAV2Offsets. DayCare_InitBreeding prepares wEggMon before the ready bit.
    const daycare = (nick: number) => {
      const ot = nick + stringLen;
      const entry = ot + stringLen;
      if (!owned(out, entry, ot)) return;
      // The parser does not list daycare Pokémon, but the tracker still holds the identity each had
      // in the party or PC. Remap it so the Pokémon is recognised when it is taken back.
      const dvs = (out[entry + (gen === 1 ? 0x1b : 0x15)] << 8) | out[entry + (gen === 1 ? 0x1c : 0x16)];
      const base = `g${gen}:${(out[entry + idRel] << 8) | out[entry + idRel + 1]}:${dvs.toString(16).padStart(4, "0")}:`;
      identityRemap[base + hashOtBytes(out.subarray(ot, ot + stringLen))] ??= base + hash;
      out.set(newName, ot);
    };
    if (gen1Layout) {
      const flag = layout.region === "int" ? 0x2cf4 : 0x2ca7;
      if (out[flag] === 1) daycare(flag + 1);
    } else {
      const crystal = gen2Layout!.variant === "crystal";
      const man = layout.region === "int" ? (crystal ? 0x2a83 : 0x2aa8) : (crystal ? 0x2a06 : 0x2a2a);
      const stride = 2 * stringLen + 32;
      const lady = man + 1 + stride;
      if (out[man] & 1) daycare(man + 1);
      if (out[lady] & 1) daycare(lady + 3);
      if (out[man] & 0x60) daycare(lady + 3 + stride);
    }
    out.set(newName, trainerOff);
  }

  // 5. Skip checksum & backup-mirror writes when edits changed nothing
  let anyByteChanged = false;
  for (let i = 0; i < out.length; i += 1) {
    if (out[i] !== payload[i]) {
      anyByteChanged = true;
      break;
    }
  }
  if (!anyByteChanged) {
    return {
      payload: payload.slice(),
      checksums: [],
      identityRemap,
    };
  }

  // 6. Recompute Checksums
  const checksums: SaveChecksumChange[] = [];
  if (gen === 1) {
    const layout = gen1Layout!;
    const beforeMain = payload[layout.checksumOffset];
    const afterMain = calcGen1InvertedSum(out, layout.otOffset, layout.checksumOffset);
    out[layout.checksumOffset] = afterMain;
    checksums.push({
      block: "Gen 1 Main Save (Bank 1)",
      before: toHex8(beforeMain),
      after: toHex8(afterMain),
    });

    if ((layout.region === "int" || newName) && (out[layout.currentBoxIndexOffset] & 0x80) !== 0) {
      updateGen1BankChecksumsIfNeeded(payload, out, 2, layout, touchedGen1Bank2, checksums);
      updateGen1BankChecksumsIfNeeded(payload, out, 3, layout, touchedGen1Bank3, checksums);
    }
  } else {
    const layout = gen2Layout!;
    const beforeView = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const beforeSum1 = beforeView.getUint16(layout.checksumPos1, true);
    let sum = 0;
    for (let i = layout.trainerOffset; i <= layout.checksumEnd; i += 1) {
      sum = (sum + out[i]) & 0xffff;
    }
    view.setUint16(layout.checksumPos1, sum, true);
    checksums.push({
      block: "Gen 2 Primary Save",
      before: toHex16(beforeSum1),
      after: toHex16(sum),
    });

    // Keep the backup copy consistent with its checksum: mirror the edited primary region into the
    // backup region(s) at the game's SRAM backup offsets, then store the same checksum.
    const backupCopies = getGen2BackupCopies(layout);
    const backupFits =
      layout.checksumPos2 + 2 <= out.length &&
      backupCopies.every(([start, end, dest]) => dest + (end - start) <= out.length);
    if (backupFits) {
      for (const [start, end, dest] of backupCopies) {
        out.copyWithin(dest, start, end);
      }
      const beforeSum2 = beforeView.getUint16(layout.checksumPos2, true);
      view.setUint16(layout.checksumPos2, sum, true);
      checksums.push({
        block: "Gen 2 Backup Checksum",
        before: toHex16(beforeSum2),
        after: toHex16(sum),
      });
    }
  }

  return {
    payload: out,
    checksums,
    identityRemap,
  };
}
