import { validateBagItem, validateHeldItem } from "./itemRules";
import type { BaseStats } from "../../types/bundle";
import {
  cryptGen45Words,
  decryptPk6789,
  encryptStoredPokemon,
  readEvs6,
  readPk6789Mon,
  sumUint16Words,
  unpackIvWord,
  unshuffleBlocks,
} from "./crypto";
import {
  adjustPidForShinyOnly,
  aggregateBagItems,
  collectRequestedBagTotals,
  computeGen3PlusPartyStats,
  resolvePartyBaseStats,
  encodeGen67String,
  expForLevel,
  getBagPocketStackRule,
  getItemIdToSlugMap,
  isPidShiny,
  isSameSlotTarget,
  makeSlotKey,
  packBadgesByte,
  packIvWord,
  parseSlotKey as parseGenericSlotKey,
  reconcileEditedCurrentHp,
  toHex16,
  unpackBadgesByte,
  type RawBagSlotEntry,
} from "./editorHelpers";
import type {
  BagItemSaveEdit,
  EditableSavePokemon,
  PokemonSaveEdit,
  PokemonSlotTarget,
  SaveBagPocket,
  SaveBagSnapshot,
  SaveChecksumChange,
  SaveEditorSnapshot,
  SaveEditPatch,
  SaveTrainerSnapshot,
  SaveWriteContext,
} from "./editorTypes";
import {
  computeGen67BlockCrc as computeBlockCrc,
  GEN67_ID_LIMITS,
  GEN67_LAYOUTS,
  gen67BlockDescriptorOffset as blockDescriptorOffset,
  PK67_PARTY_SIZE,
  PK67_STORED_SIZE,
  validateGen67BlockChecksum as validateExactBlockCrc,
  type Gen67BlockSpec as BlockSpec,
  type Gen67Layout,
  type Gen67Variant,
} from "./gen67";
import { decodeGen5String, levelFromExp } from "./tables/text";
import { hasFusedPokemon, renameEncryptedTrainer, type RenameOt } from "./trainerRename";
import { SaveParseError, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

const PK67_BLOCK_SIZE = 56;
const PK67_ENCRYPTED_BODY_LEN = 0xe0;
const PK67_PARTY_TAIL_LEN = 0x1c;
const MAX_PARTY_SLOTS = 6;
const BOX_SLOTS = 30;
const MAX_GEN67_MONEY = 9_999_999;
const MAX_GEN67_NAME_LENGTH = 12;
const MAX_GEN67_NAME_WORDS = 13; // 12 UTF-16LE characters + 1 null terminator word (0x1A bytes)
const FALLBACK_BASE_STATS: BaseStats = {
  hp: 80,
  attack: 80,
  defense: 80,
  sp_atk: 80,
  sp_def: 80,
  speed: 80,
  bst: 480,
};

function preValidateBlock(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen67Layout,
  block: BlockSpec,
): boolean {
  const crcOff = blockDescriptorOffset(layout, block.id) + 6;
  if (crcOff + 2 > bytes.length || block.offset + block.length > bytes.length) return false;
  const storedCrc = view.getUint16(crcOff, true);
  return storedCrc === 0 || storedCrc === computeBlockCrc(bytes, layout, block);
}

function updateBlockCrc(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen67Layout,
  block: BlockSpec,
  label: string,
  checksums: SaveChecksumChange[],
): void {
  const crcOff = blockDescriptorOffset(layout, block.id) + 6;
  const before = view.getUint16(crcOff, true);
  const after = computeBlockCrc(bytes, layout, block);
  view.setUint16(crcOff, after, true);
  checksums.push({
    block: label,
    before: toHex16(before),
    after: toHex16(after),
  });
}

function requireGen67Layout(bytes: Uint8Array): Gen67Layout {
  const layout = GEN67_LAYOUTS.find((l) => l.fileSize === bytes.length);
  if (!layout) {
    throw new SaveParseError(
      `Invalid Gen 6/7 save payload size (${bytes.length} bytes). Expected decrypted 3DS 'main' save.`,
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    !validateExactBlockCrc(bytes, view, layout, layout.party) ||
    !validateExactBlockCrc(bytes, view, layout, layout.myStatus)
  ) {
    throw new SaveParseError(
      "Could not validate Gen 6/7 save block checksums before editing.",
    );
  }
  return layout;
}

function resolveItemsBlockSpec(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen67Layout,
): BlockSpec | null {
  const expected = layout.items;
  const descOff = blockDescriptorOffset(layout, expected.id);
  if (descOff + 8 > bytes.length) return null;
  const descLen = view.getUint32(descOff, true);
  const descId = view.getUint16(descOff + 4, true);
  if (descId !== expected.id) return null;
  let spec: BlockSpec;
  if (layout.generation === 6) {
    // Gen 6 MyItem location/size is fixed per game (PKHeX SaveBlockAccessor6XY / 6AO). Refuse if the
    // save's own BEEF descriptor disagrees, rather than guessing.
    if (descLen !== expected.length) return null;
    spec = expected;
  } else {
    // Gen 7 MyItem is block 0 @ 0x0 (PKHeX SaveBlockAccessor7SM / 7USUM); keep the verified descriptor length.
    if (descLen < 0x400 || descLen > expected.length) return null;
    spec = { id: expected.id, offset: expected.offset, length: descLen };
  }
  if (!validateExactBlockCrc(bytes, view, layout, spec)) return null;
  return spec;
}

interface Gen67PocketDef {
  id: string;
  label: string;
  relOffset: number;
  capacity: number;
  canInsertNew: boolean;
  insertDisabledReason?: string;
}

// PKHeX.Core/Items/Bags/PlayerBag6XY, PlayerBag6AO, PlayerBag7SM and PlayerBag7USUM.
// Offsets are relative to MyItem. Gen 6 Key Items and TMs/HMs stay outside the editor.
const GEN67_POCKETS: Readonly<Record<Gen67Variant, readonly Gen67PocketDef[]>> = {
  xy: [
    { id: "items", label: "Items", relOffset: 0x000, capacity: 400, canInsertNew: true },
    { id: "medicine", label: "Medicine", relOffset: 0x968, capacity: 64, canInsertNew: true },
    { id: "berries", label: "Berries", relOffset: 0xa68, capacity: 72, canInsertNew: true },
  ],
  oras: [
    { id: "items", label: "Items", relOffset: 0x000, capacity: 400, canInsertNew: true },
    { id: "medicine", label: "Medicine", relOffset: 0x970, capacity: 64, canInsertNew: true },
    { id: "berries", label: "Berries", relOffset: 0xa70, capacity: 72, canInsertNew: true },
  ],
  sm: [
    { id: "items", label: "Items", relOffset: 0x000, capacity: 430, canInsertNew: true },
    { id: "medicine", label: "Medicine", relOffset: 0xb48, capacity: 64, canInsertNew: true },
    { id: "berries", label: "Berries", relOffset: 0xc48, capacity: 72, canInsertNew: true },
    { id: "tms", label: "TMs", relOffset: 0x998, capacity: 108, canInsertNew: true },
    {
      id: "crystals",
      label: "Z-Crystals",
      relOffset: 0xd68,
      capacity: 30,
      canInsertNew: false,
      insertDisabledReason: "Obtain Z-Crystals in-game before adjusting them.",
    },
    {
      id: "keys",
      label: "Key Items",
      relOffset: 0x6b8,
      capacity: 184,
      canInsertNew: false,
      insertDisabledReason: "Obtain Key Items in-game before adjusting them.",
    },
  ],
  usum: [
    { id: "items", label: "Items", relOffset: 0x000, capacity: 427, canInsertNew: true },
    { id: "medicine", label: "Medicine", relOffset: 0xb74, capacity: 60, canInsertNew: true },
    { id: "berries", label: "Berries", relOffset: 0xc64, capacity: 67, canInsertNew: true },
    { id: "tms", label: "TMs", relOffset: 0x9c4, capacity: 108, canInsertNew: true },
    { id: "roto", label: "Rotom Powers", relOffset: 0xdfc, capacity: 11, canInsertNew: true },
    {
      id: "crystals",
      label: "Z-Crystals",
      relOffset: 0xd70,
      capacity: 35,
      canInsertNew: false,
      insertDisabledReason: "Obtain Z-Crystals in-game before adjusting them.",
    },
    {
      id: "keys",
      label: "Key Items",
      relOffset: 0x6ac,
      capacity: 198,
      canInsertNew: false,
      insertDisabledReason: "Obtain Key Items in-game before adjusting them.",
    },
  ],
};

interface Gen67RawBagSlot extends RawBagSlotEntry {
  upperFlags: number;
}

interface Gen67PocketInspection {
  def: Gen67PocketDef;
  rawSlots: Gen67RawBagSlot[];
  slotCountByItemId: Map<number, number>;
  emptySlotIndices: number[];
  anomalousSlotCount: number;
  hasAnomaly: boolean;
  pocket: SaveBagPocket;
}

function inspectGen67Pocket(
  view: DataView,
  layout: Gen67Layout,
  spec: BlockSpec,
  def: Gen67PocketDef,
  itemSlugs: Readonly<Record<number, string>>,
): Gen67PocketInspection {
  const maxItemId = layout.generation === 6 ? 800 : 960;
  const rawSlots: Gen67RawBagSlot[] = [];
  const slotCountByItemId = new Map<number, number>();
  const emptySlotIndices: number[] = [];
  let anomalousSlotCount = 0;

  for (let s = 0; s < def.capacity; s += 1) {
    const pos = spec.offset + def.relOffset + s * 4;
    const rawWord = view.getUint32(pos, true);
    if (rawWord === 0) {
      emptySlotIndices.push(s);
      continue;
    }

    let itemId = 0;
    let count = 0;
    let upperFlags = 0;
    if (layout.generation === 6) {
      itemId = view.getUint16(pos, true);
      count = view.getUint16(pos + 2, true);
    } else {
      itemId = rawWord & 0x3ff;
      count = (rawWord >>> 10) & 0x3ff;
      upperFlags = (rawWord & 0xfff00000) >>> 0;
    }

    if (itemId > 0 && itemId <= maxItemId) {
      slotCountByItemId.set(itemId, (slotCountByItemId.get(itemId) ?? 0) + 1);
      if (count > 0 && count <= 999) {
        rawSlots.push({ itemId, count, slotIndex: s, upperFlags });
      } else {
        anomalousSlotCount += 1;
      }
    } else {
      anomalousSlotCount += 1;
    }
  }

  let hasDuplicate = false;
  for (const total of slotCountByItemId.values()) {
    if (total > 1) {
      hasDuplicate = true;
      break;
    }
  }
  const hasAnomaly = anomalousSlotCount > 0 || hasDuplicate;

  const stackVariant = layout.generation === 6 ? "gen6" : "gen7";
  const rule = getBagPocketStackRule(stackVariant, def.id);
  const items = aggregateBagItems(rawSlots, itemSlugs).map((entry) => {
    const totalSlotCount = slotCountByItemId.get(entry.itemId) ?? entry.stackCount;
    return {
      ...entry,
      ...(totalSlotCount > 1
        ? { readOnlyReason: `Occupies ${totalSlotCount} duplicate slots — read-only` }
        : {}),
      ...(hasAnomaly ? { removable: false } : {}),
    };
  });

  const pocket: SaveBagPocket = {
    id: def.id,
    label: def.label,
    capacity: Math.max(0, def.capacity - anomalousSlotCount),
    maxQty: rule.maxQty,
    allowMultiStack: rule.allowMultiStack,
    canInsertNew: def.canInsertNew,
    ...(def.insertDisabledReason ? { insertDisabledReason: def.insertDisabledReason } : {}),
    items,
  };

  return {
    def,
    rawSlots,
    slotCountByItemId,
    emptySlotIndices,
    anomalousSlotCount,
    hasAnomaly,
    pocket,
  };
}

function inspectBagItemsBlock(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen67Layout,
): {
  spec: BlockSpec | null;
  pocketsById: Map<string, Gen67PocketInspection>;
  snapshot: SaveBagSnapshot;
} {
  const spec = resolveItemsBlockSpec(bytes, view, layout);
  if (!spec) {
    return {
      spec: null,
      pocketsById: new Map(),
      snapshot: {
        supported: false,
        reason: `Bag block (Block ${layout.items.id}) descriptor or checksum was not verified in this save buffer.`,
        pockets: [],
      },
    };
  }

  const itemSlugs = getItemIdToSlugMap(layout.generation);
  const pocketsById = new Map<string, Gen67PocketInspection>();
  const pockets: SaveBagPocket[] = [];
  for (const def of GEN67_POCKETS[layout.variant]) {
    if (def.relOffset + def.capacity * 4 > spec.length) continue;
    const inspected = inspectGen67Pocket(view, layout, spec, def, itemSlugs);
    pocketsById.set(def.id, inspected);
    pockets.push(inspected.pocket);
  }

  return {
    spec,
    pocketsById,
    snapshot: {
      supported: true,
      pockets,
    },
  };
}

function inspectMonDetails(
  bytes: Uint8Array,
  layout: Gen67Layout,
  mon: ParsedSavePokemon,
): EditableSavePokemon {
  const offset = mon.isParty
    ? layout.party.offset + (mon.partySlot ?? 0) * PK67_PARTY_SIZE
    : layout.boxData.offset +
      ((mon.boxIndex ?? 0) * BOX_SLOTS + (mon.boxSlot ?? 0)) * PK67_STORED_SIZE;
  const size = mon.isParty ? PK67_PARTY_SIZE : PK67_STORED_SIZE;
  const dec = decryptPk6789(bytes, offset, size, PK67_STORED_SIZE, PK67_BLOCK_SIZE);

  if (!dec) {
    return {
      ...mon,
      slotKey: makeSlotKey(mon),
      pid: 0,
      otid: 0,
      shiny: false,
      friendship: null,
      currentHp: null,
    };
  }

  const [aOff, , cOff, dOff] = dec.blockOffsets;
  const otid = dec.view.getUint32(aOff + 0x04, true);
  const pid = dec.view.getUint32(aOff + 0x10, true);
  const currentHandler = dec.view.getUint8(cOff + 0x1b);
  const friendship = dec.view.getUint8(currentHandler === 1 ? cOff + 0x2a : dOff + 0x1a);
  const currentHp = mon.isParty ? dec.view.getUint16(0xf0, true) : null;

  return {
    ...mon,
    slotKey: makeSlotKey(mon),
    pid,
    otid,
    shiny: isPidShiny(pid, otid, layout.generation),
    friendship,
    currentHp,
  };
}

function inspectTrainerBlock(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen67Layout,
): SaveTrainerSnapshot {
  const statusOff = layout.myStatus.offset;
  const trainerId = view.getUint16(statusOff + 0x00, true);
  const secretId = view.getUint16(statusOff + 0x02, true);
  const name = decodeGen5String(view, statusOff + layout.statusOtOffset, MAX_GEN67_NAME_LENGTH);

  const moneyOff = layout.misc.offset + (layout.generation === 6 ? 0x08 : 0x04);
  const rawMoney = view.getUint32(moneyOff, true);
  const money = Math.min(MAX_GEN67_MONEY, rawMoney);

  let badges: boolean[];
  if (layout.generation === 6) {
    badges = unpackBadgesByte(bytes[layout.misc.offset + 0x0c], 8);
  } else {
    const miscWord = view.getUint32(layout.misc.offset + 0x08, true);
    badges = Array.from({ length: 4 }, (_, i) => ((miscWord >>> (5 + i)) & 1) === 1);
  }

  return {
    name,
    maxNameLength: MAX_GEN67_NAME_LENGTH,
    trainerId,
    secretId,
    money,
    maxMoney: MAX_GEN67_MONEY,
    coins: null,
    maxCoins: 0,
    badges,
  };
}

export function inspectGen67Save(
  payload: Uint8Array,
  parsed: ParsedSaveFile,
): Pick<SaveEditorSnapshot, "pokemon" | "bag" | "trainer"> {
  const layout = requireGen67Layout(payload);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);

  const pokemon: EditableSavePokemon[] = [
    ...parsed.party.map((mon) => inspectMonDetails(payload, layout, mon)),
    ...parsed.boxes.map((mon) => inspectMonDetails(payload, layout, mon)),
  ];

  const { snapshot: bag } = inspectBagItemsBlock(payload, view, layout);
  const trainer = inspectTrainerBlock(payload, view, layout);

  return { pokemon, bag, trainer };
}

function parseSlotKey(slotKey: string, layout: Gen67Layout): PokemonSlotTarget {
  const parsed = parseGenericSlotKey(slotKey, layout.boxCount, BOX_SLOTS);
  if (!parsed) throw new SaveParseError(`Invalid Pokémon slot key: ${slotKey}`);
  return parsed;
}

function sameSlot(a: PokemonSlotTarget, b: PokemonSlotTarget): boolean {
  return isSameSlotTarget(a, b);
}

function boxSlotByteOffset(layout: Gen67Layout, boxIndex: number, boxSlot: number): number {
  return layout.boxData.offset + (boxIndex * BOX_SLOTS + boxSlot) * PK67_STORED_SIZE;
}

const GEN67_VARIANT_LABELS: Readonly<Record<Gen67Variant, string>> = {
  xy: "Pokémon X/Y",
  oras: "Pokémon Omega Ruby/Alpha Sapphire",
  sm: "Pokémon Sun/Moon",
  usum: "Pokémon Ultra Sun/Ultra Moon",
};

function validateGen67PokemonEdit(edit: PokemonSaveEdit, layout: Gen67Layout): void {
  const limits = GEN67_ID_LIMITS[layout.variant];
  const gameLabel = GEN67_VARIANT_LABELS[layout.variant];

  if (edit.speciesId !== undefined) {
    if (!Number.isInteger(edit.speciesId) || edit.speciesId < 1 || edit.speciesId > limits.maxSpeciesId) {
      throw new SaveParseError(
        `Species ID ${edit.speciesId} is out of range for ${gameLabel} (valid: 1–${limits.maxSpeciesId}).`,
      );
    }
  }

  if (edit.abilityId !== undefined && edit.abilityId !== null) {
    if (!Number.isInteger(edit.abilityId) || edit.abilityId < 1 || edit.abilityId > limits.maxAbilityId) {
      throw new SaveParseError(
        `Ability ID ${edit.abilityId} is out of range for ${gameLabel} (valid: 1–${limits.maxAbilityId}).`,
      );
    }
  }

  if (edit.moveIds !== undefined) {
    for (const moveId of edit.moveIds) {
      if (!Number.isInteger(moveId) || moveId < 0 || moveId > 0xffff) {
        throw new SaveParseError(
          `Move ID ${moveId} is out of range for ${gameLabel} (valid: 0–${limits.maxMoveId}).`,
        );
      }
    }
    const nonZeroMoves = edit.moveIds.filter((m) => m > 0);
    for (const extraMove of nonZeroMoves.slice(4)) {
      if (extraMove > limits.maxMoveId) {
        throw new SaveParseError(
          `Move ID ${extraMove} is out of range for ${gameLabel} (valid: 0–${limits.maxMoveId}).`,
        );
      }
    }
  }
}

function patchPk67Struct(
  encryptedInput: Uint8Array,
  wasParty: boolean,
  targetIsParty: boolean,
  edit: PokemonSaveEdit,
  layout: Gen67Layout,
  ctx?: SaveWriteContext,
): Uint8Array {
  validateGen67PokemonEdit(edit, layout);
  const limits = GEN67_ID_LIMITS[layout.variant];
  const gameLabel = GEN67_VARIANT_LABELS[layout.variant];

  const inSize = wasParty ? PK67_PARTY_SIZE : PK67_STORED_SIZE;
  if (encryptedInput.length < inSize) {
    throw new SaveParseError("Truncated PK6/PK7 Pokémon buffer.");
  }

  const outSize = targetIsParty ? PK67_PARTY_SIZE : PK67_STORED_SIZE;
  const monBytes = new Uint8Array(outSize);
  monBytes.set(encryptedInput.subarray(0, Math.min(inSize, outSize)), 0);
  const monView = new DataView(monBytes.buffer, monBytes.byteOffset, monBytes.byteLength);

  const ec = monView.getUint32(0x00, true);
  const sanity = monView.getUint16(0x04, true);
  const storedCrc = monView.getUint16(0x06, true);
  if ((ec === 0 && storedCrc === 0) || sanity !== 0) {
    throw new SaveParseError("Target Pokémon slot is empty or invalid.");
  }

  cryptGen45Words(monView, 0x08, PK67_ENCRYPTED_BODY_LEN, ec);
  if (sumUint16Words(monView, 0x08, PK67_ENCRYPTED_BODY_LEN) !== storedCrc) {
    throw new SaveParseError("PK6/PK7 Pokémon data checksum mismatch before edit.");
  }
  if (wasParty && targetIsParty) {
    cryptGen45Words(monView, PK67_STORED_SIZE, PK67_PARTY_TAIL_LEN, ec);
  }

  const [aOff, bOff, cOff, dOff] = unshuffleBlocks(
    ((ec >>> 13) & 0x1f) % 24,
    0x08,
    PK67_BLOCK_SIZE,
  );

  let speciesId = monView.getUint16(aOff + 0x00, true);
  if (speciesId < 1 || speciesId > limits.maxSpeciesId) {
    throw new SaveParseError(`Invalid PK6/PK7 species ID (${speciesId}).`);
  }
  // PK6/PK7 form index: byte 0x1D bits 3-7 (block A +0x15).
  const formIndex = (monView.getUint8(aOff + 0x15) >>> 3) & 0x1f;
  if (edit.speciesId !== undefined && edit.speciesId !== speciesId && formIndex !== 0) {
    throw new SaveParseError(
      `Cannot change species on an alternate-form Pokémon (species #${speciesId}, form ${formIndex}) in ${gameLabel}: form compatibility with species #${edit.speciesId} cannot be verified safely.`,
    );
  }

  let validatedMoves: number[] | null = null;
  if (edit.moveIds !== undefined) {
    validatedMoves = edit.moveIds.filter((m) => m > 0).slice(0, 4);
    // A move the Pokémon already knows may stay (in any slot: clearing an earlier slot shifts the
    // rest down), even if it is out of range for this game; only newly set ids are checked.
    const knownMoves = new Set<number>();
    for (let i = 0; i < 4; i += 1) knownMoves.add(monView.getUint16(bOff + 0x1a + i * 2, true));
    for (const nextMove of validatedMoves) {
      if (nextMove > limits.maxMoveId && !knownMoves.has(nextMove)) {
        throw new SaveParseError(
          `Move ID ${nextMove} is out of range for ${gameLabel} (valid: 0–${limits.maxMoveId}).`,
        );
      }
    }
  }

  if (edit.speciesId !== undefined && edit.speciesId !== speciesId) {
    speciesId = edit.speciesId;
    monView.setUint16(aOff + 0x00, speciesId, true);
  }
  const otid = monView.getUint32(aOff + 0x04, true);
  const growthRate = ctx?.growthRateByNationalId?.[speciesId] ?? "medium";

  if (edit.heldItemId !== undefined) {
    validateHeldItem(layout.generation, monView.getUint16(aOff + 2, true), edit, layout.variant);
    monView.setUint16(aOff + 0x02, edit.heldItemId, true);
  }

  if (edit.exp !== undefined) {
    const clampedExp = Math.max(0, Math.floor(edit.exp)) >>> 0;
    monView.setUint32(aOff + 0x08, clampedExp, true);
  } else if (edit.level !== undefined) {
    const clampedLv = Math.max(1, Math.min(100, Math.round(edit.level)));
    const newExp = expForLevel(clampedLv, growthRate) >>> 0;
    monView.setUint32(aOff + 0x08, newExp, true);
  }

  if (edit.abilityId !== undefined && edit.abilityId !== null) {
    monView.setUint8(aOff + 0x0c, edit.abilityId);
  }
  if (edit.abilitySlot === 0 || edit.abilitySlot === 1) {
    monView.setUint8(aOff + 0x0d, edit.abilitySlot === 1 ? 2 : 1);
  }

  if (edit.natureIndex !== undefined) {
    const clampedNature = Math.max(0, Math.min(24, Math.round(edit.natureIndex)));
    monView.setUint8(aOff + 0x14, clampedNature);
  }

  if (edit.shiny !== undefined) {
    const oldPid = monView.getUint32(aOff + 0x10, true);
    const newPid = adjustPidForShinyOnly(oldPid, otid, edit.shiny, layout.generation);
    monView.setUint32(aOff + 0x10, newPid, true);
  }

  if (edit.evs !== undefined) {
    const clampEv = (v: number) => Math.max(0, Math.min(252, Math.round(v)));
    monView.setUint8(aOff + 0x16, clampEv(edit.evs.hp));
    monView.setUint8(aOff + 0x17, clampEv(edit.evs.attack));
    monView.setUint8(aOff + 0x18, clampEv(edit.evs.defense));
    monView.setUint8(aOff + 0x19, clampEv(edit.evs.speed));
    monView.setUint8(aOff + 0x1a, clampEv(edit.evs.sp_atk));
    monView.setUint8(aOff + 0x1b, clampEv(edit.evs.sp_def));
  }

  if (edit.ivs !== undefined) {
    const oldIvWord = monView.getUint32(bOff + 0x34, true);
    const isEgg = ((oldIvWord >>> 30) & 1) === 1;
    const isNicknamed = ((oldIvWord >>> 31) & 1) === 1;
    monView.setUint32(bOff + 0x34, packIvWord(edit.ivs, isEgg, isNicknamed), true);
    if (layout.generation === 7) {
      // Clear Hyper Training bitmask so edited raw IVs apply directly
      monView.setUint8(dOff + 0x2e, 0);
    }
  }

  if (edit.nickname !== undefined) {
    encodeGen67String(monView, bOff + 0x00, edit.nickname, MAX_GEN67_NAME_WORDS);
    const curIvWord = monView.getUint32(bOff + 0x34, true);
    monView.setUint32(bOff + 0x34, (curIvWord | 0x80000000) >>> 0, true);
  }

  if (validatedMoves !== null) {
    for (let i = 0; i < 4; i += 1) {
      const prevMove = monView.getUint16(bOff + 0x1a + i * 2, true);
      const nextMove = validatedMoves[i] ?? 0;
      if (nextMove !== prevMove) {
        monView.setUint16(bOff + 0x1a + i * 2, nextMove, true);
        if (nextMove === 0) {
          monView.setUint8(bOff + 0x22 + i, 0);
          monView.setUint8(bOff + 0x26 + i, 0);
        } else {
          const defaultPp = Math.max(1, Math.min(255, ctx?.movePpById?.[nextMove] ?? 20));
          monView.setUint8(bOff + 0x22 + i, defaultPp);
        }
      }
    }
  }

  if (edit.friendship !== undefined) {
    const clampedFriendship = Math.max(0, Math.min(255, Math.round(edit.friendship)));
    const handlerOffset = monView.getUint8(cOff + 0x1b) === 1 ? cOff + 0x2a : dOff + 0x1a;
    monView.setUint8(handlerOffset, clampedFriendship);
  }

  if (targetIsParty) {
    const curExp = monView.getUint32(aOff + 0x08, true);
    const prevLevel = wasParty ? monView.getUint8(0xec) : 0;

    let targetLevel: number;
    if (edit.level !== undefined) {
      targetLevel = Math.max(1, Math.min(100, Math.round(edit.level)));
    } else if (edit.exp !== undefined || !wasParty || prevLevel < 1 || prevLevel > 100) {
      targetLevel = levelFromExp(curExp, growthRate);
    } else {
      targetLevel = prevLevel;
    }

    monView.setUint8(0xec, targetLevel);

    const { ivs: effectiveIvs } = unpackIvWord(monView.getUint32(bOff + 0x34, true));
    if (layout.generation === 7) {
      const ht = monView.getUint8(dOff + 0x2e);
      if (ht & 0x01) effectiveIvs.hp = 31;
      if (ht & 0x02) effectiveIvs.attack = 31;
      if (ht & 0x04) effectiveIvs.defense = 31;
      if (ht & 0x08) effectiveIvs.sp_atk = 31;
      if (ht & 0x10) effectiveIvs.sp_def = 31;
      if (ht & 0x20) effectiveIvs.speed = 31;
    }
    const effectiveEvs = readEvs6(monView, aOff + 0x16);
    const pid = monView.getUint32(aOff + 0x10, true);
    const rawNature = monView.getUint8(aOff + 0x14);
    const effectiveNature = rawNature < 25 ? rawNature : pid % 25;

    // Alternate forms must use their own base stats; if those are unknown, keep the stored party
    // stats instead of writing wrong ones.
    const resolvedBase = resolvePartyBaseStats(ctx, speciesId, formIndex);
    if (resolvedBase.formUnresolved && !wasParty) {
      throw new SaveParseError(
        `Cannot move this Pokémon (species #${speciesId}, form ${formIndex}) into the party: its form's base stats are unknown, so its party stats cannot be computed safely. Move it in-game instead.`,
      );
    }
    const baseStats =
      resolvedBase.stats ??
      (!wasParty && !resolvedBase.formUnresolved ? FALLBACK_BASE_STATS : undefined);
    const stats = computeGen3PlusPartyStats(
      baseStats,
      effectiveIvs,
      effectiveEvs,
      targetLevel,
      effectiveNature,
      speciesId,
    );

    if (stats) {
      const prevCurHp = wasParty ? monView.getUint16(0xf0, true) : 0;
      const prevMaxHp = wasParty ? monView.getUint16(0xf2, true) : 0;
      const nextCurHp = reconcileEditedCurrentHp(prevCurHp, prevMaxHp, stats.maxHp, wasParty);

      monView.setUint16(0xf0, nextCurHp, true);
      monView.setUint16(0xf2, stats.maxHp, true);
      monView.setUint16(0xf4, stats.attack, true);
      monView.setUint16(0xf6, stats.defense, true);
      monView.setUint16(0xf8, stats.speed, true);
      monView.setUint16(0xfa, stats.spAtk, true);
      monView.setUint16(0xfc, stats.spDef, true);
    }
  }

  encryptStoredPokemon(monView, layout.generation);
  if (targetIsParty) {
    cryptGen45Words(monView, PK67_STORED_SIZE, PK67_PARTY_TAIL_LEN, ec);
  }

  return monBytes;
}

// PKHeX SaveBlockAccessor6XY/6AO/7SM/7USUM and GetExtraSlots6XY/6AO/7.
// These deposits may be locked or linked to other data the editor cannot update.
// Not checked: the GTS slot (no confirmed "still deposited" flag, and the 3DS GTS closed in
// April 2024) and the Gen 6 scripted-deposit slot (nothing confirms it is cleared afterwards).
// A stale copy in either would block renaming for good.
function checkOtherDeposits(out: Uint8Array, variant: Gen67Variant, rename: RenameOt, fused: boolean): void {
  const separate = "Separate the fused Pokémon in-game first.";
  if (variant === "xy" || variant === "oras") {
    const xy = variant === "xy";
    for (let i = 0; i < 6; i++) rename(0x4a00 + i * PK67_STORED_SIZE, "the Battle Box");
    for (const base of xy ? [0x1b200] : [0x1bc00, 0x1bc00 + 0x1f0]) {
      for (const slot of [base, base + 240]) {
        if (out[slot] === 1) rename(slot + 8, "the daycare");
      }
    }
    if (fused) rename(xy ? 0x16000 : 0x16a00, "a Kyurem fusion", separate);
  } else {
    const sm = variant === "sm";
    const nursery = sm ? 0x6b400 : 0x6ba00;
    for (const slot of [nursery, nursery + 233]) {
      if (out[slot]) rename(slot + 1, "the Pokémon Nursery");
    }
    for (let i = 0; fused && i < (sm ? 1 : 3); i++) {
      rename((sm ? 0x3e00 : 0x4000) + i * PK67_PARTY_SIZE, "a fusion", separate);
    }
    for (let i = 0; i < 93; i++) rename((sm ? 0x3b400 : 0x3b800) + 0x16 + i * 236, "Poké Pelago");
  }
}

export function patchGen67Save(
  payload: Uint8Array,
  parsed: ParsedSaveFile,
  patch: SaveEditPatch,
  ctx?: SaveWriteContext,
): {
  payload: Uint8Array;
  unsignedGen7Copy: boolean;
  checksums: SaveChecksumChange[];
  identityRemap: Record<string, string>;
} {
  const layout = requireGen67Layout(payload);
  if (parsed.generation !== layout.generation) {
    throw new SaveParseError(
      `Generation mismatch between parsed save (Gen ${parsed.generation}) and payload layout (Gen ${layout.generation}).`,
    );
  }
  if (parsed.gen67Variant && parsed.gen67Variant !== layout.variant) {
    throw new SaveParseError(
      `Variant mismatch between parsed save (${parsed.gen67Variant}) and payload layout (${layout.variant}).`,
    );
  }

  // PKHeX.Core/Saves/SAV7.cs GetFinalData re-signs after SetChecksums (Gen 6 uses
  // SaveFile.cs without signing). Encryption/MemeCrypto/MemeCrypto.cs SignInPlace
  // signs a SHA-256 of 0x140 (SM) / 0x150 (USUM) bytes at EOF - 0x200, storing
  // 0x80 bytes at 0x6BB00 / 0x6C100. SAV7SM.cs and SAV7USUM.cs clear that region
  // on load, so SAV_BEEF.cs ChecksumsValid only checks CRCs, not the signature.
  const unsignedGen7Copy = layout.generation === 7;
  if (unsignedGen7Copy && ctx?.allowUnsignedGen7Copy !== true) {
    throw new SaveParseError(
      "Choose an unsigned Gen 7 copy to export these edits. Re-export it in PKHeX before playing.",
    );
  }

  const pokemonEntries = Object.entries(patch.pokemonEdits ?? {});
  for (const [, edit] of pokemonEntries) {
    validateGen67PokemonEdit(edit, layout);
  }

  // Always a real copy: `slice()` on a Node Buffer returns a view that shares memory.
  const out = new Uint8Array(payload);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const checksums: SaveChecksumChange[] = [];
  const identityRemap: Record<string, string> = {};

  let partyTouched = false;
  let boxDataTouched = false;
  const status = layout.myStatus.offset;
  const rename = renameEncryptedTrainer(out, layout.generation, patch.trainerEdit?.name, {
    name: status + layout.statusOtOffset, id: status, gender: status + 5, version: status + 4,
  });
  let miscTouched = false;
  let itemsTouched = false;
  let boxDataValidated = false;
  let miscValidated = false;

  const ensureBoxDataValid = () => {
    if (boxDataValidated) return;
    if (!preValidateBlock(payload, new DataView(payload.buffer, payload.byteOffset, payload.byteLength), layout, layout.boxData)) {
      throw new SaveParseError("Gen 6/7 PC Box block checksum mismatch before editing.");
    }
    boxDataValidated = true;
  };

  const ensureMiscValid = () => {
    if (miscValidated) return;
    if (!preValidateBlock(payload, new DataView(payload.buffer, payload.byteOffset, payload.byteLength), layout, layout.misc)) {
      throw new SaveParseError("Gen 6/7 Misc block checksum mismatch before editing.");
    }
    miscValidated = true;
  };

  // 1. Pokémon Edits & Slot Moves
  if (pokemonEntries.length > 0) {
    const partyOff = layout.party.offset;
    const partyCountOff = partyOff + MAX_PARTY_SLOTS * PK67_PARTY_SIZE;
    let partyCount = Math.min(MAX_PARTY_SLOTS, out[partyCountOff]);

    type PendingEdit = {
      slotKey: string;
      src: PokemonSlotTarget;
      edit: PokemonSaveEdit;
    };

    const inPlaceEdits: PendingEdit[] = [];
    const boxToBoxMoves: (PendingEdit & {
      src: { isParty: false; boxIndex: number; boxSlot: number };
      dst: { isParty: false; boxIndex: number; boxSlot: number };
    })[] = [];
    const partyToBoxMoves: (PendingEdit & {
      src: { isParty: true; partySlot: number };
      dst: { isParty: false; boxIndex: number; boxSlot: number };
    })[] = [];
    const boxToPartyMoves: (PendingEdit & {
      src: { isParty: false; boxIndex: number; boxSlot: number };
      dst: { isParty: true; partySlot: number };
    })[] = [];
    const partyToPartyMoves: (PendingEdit & {
      src: { isParty: true; partySlot: number };
      dst: { isParty: true; partySlot: number };
    })[] = [];

    for (const [slotKey, edit] of pokemonEntries) {
      const src = parseSlotKey(slotKey, layout);
      const dst = edit.moveTo;
      if (!dst || sameSlot(src, dst)) {
        inPlaceEdits.push({ slotKey, src, edit });
      } else if (!src.isParty && !dst.isParty) {
        boxToBoxMoves.push({ slotKey, src, dst, edit });
      } else if (src.isParty && !dst.isParty) {
        partyToBoxMoves.push({ slotKey, src, dst, edit });
      } else if (!src.isParty && dst.isParty) {
        boxToPartyMoves.push({ slotKey, src, dst, edit });
      } else if (src.isParty && dst.isParty) {
        partyToPartyMoves.push({ slotKey, src, dst, edit });
      }
    }

    // 1a. In-place edits
    for (const { src, edit } of inPlaceEdits) {
      if (src.isParty) {
        if (src.partySlot >= partyCount) {
          throw new SaveParseError(`Party slot ${src.partySlot} is outside active party (${partyCount}).`);
        }
        const off = partyOff + src.partySlot * PK67_PARTY_SIZE;
        const patched = patchPk67Struct(
          out.subarray(off, off + PK67_PARTY_SIZE),
          true,
          true,
          edit,
          layout,
          ctx,
        );
        out.set(patched, off);
        partyTouched = true;
      } else {
        ensureBoxDataValid();
        const off = boxSlotByteOffset(layout, src.boxIndex, src.boxSlot);
        const patched = patchPk67Struct(
          out.subarray(off, off + PK67_STORED_SIZE),
          false,
          false,
          edit,
          layout,
          ctx,
        );
        out.set(patched, off);
        boxDataTouched = true;
      }
    }

    // 1b. Box -> Box moves
    for (const { src, dst, edit } of boxToBoxMoves) {
      ensureBoxDataValid();
      if (dst.boxIndex < 0 || dst.boxIndex >= layout.boxCount || dst.boxSlot < 0 || dst.boxSlot >= BOX_SLOTS) {
        throw new SaveParseError(`Invalid target box slot (${dst.boxIndex}:${dst.boxSlot}).`);
      }
      const srcOff = boxSlotByteOffset(layout, src.boxIndex, src.boxSlot);
      const dstOff = boxSlotByteOffset(layout, dst.boxIndex, dst.boxSlot);
      if (readPk6789Mon(out, dstOff, layout.generation, layout.maxSpeciesId, false, {}) !== null) {
        throw new SaveParseError(`Target PC box slot (${dst.boxIndex}:${dst.boxSlot}) is already occupied.`);
      }
      const patched = patchPk67Struct(
        out.subarray(srcOff, srcOff + PK67_STORED_SIZE),
        false,
        false,
        edit,
        layout,
        ctx,
      );
      out.set(patched, dstOff);
      out.fill(0, srcOff, srcOff + PK67_STORED_SIZE);
      boxDataTouched = true;
    }

    // 1c. Party -> Box moves (descending partySlot so shifting never invalidates earlier slots)
    partyToBoxMoves.sort((a, b) => b.src.partySlot - a.src.partySlot);
    for (const { src, dst, edit } of partyToBoxMoves) {
      ensureBoxDataValid();
      if (src.partySlot >= partyCount) {
        throw new SaveParseError(`Party slot ${src.partySlot} is outside active party (${partyCount}).`);
      }
      if (partyCount <= 1) {
        throw new SaveParseError("Cannot move the last remaining Pokémon out of the party.");
      }
      if (dst.boxIndex < 0 || dst.boxIndex >= layout.boxCount || dst.boxSlot < 0 || dst.boxSlot >= BOX_SLOTS) {
        throw new SaveParseError(`Invalid target box slot (${dst.boxIndex}:${dst.boxSlot}).`);
      }
      const dstOff = boxSlotByteOffset(layout, dst.boxIndex, dst.boxSlot);
      if (readPk6789Mon(out, dstOff, layout.generation, layout.maxSpeciesId, false, {}) !== null) {
        throw new SaveParseError(`Target PC box slot (${dst.boxIndex}:${dst.boxSlot}) is already occupied.`);
      }

      const srcOff = partyOff + src.partySlot * PK67_PARTY_SIZE;
      const patchedBoxMon = patchPk67Struct(
        out.subarray(srcOff, srcOff + PK67_PARTY_SIZE),
        true,
        false,
        edit,
        layout,
        ctx,
      );
      out.set(patchedBoxMon, dstOff);

      // Shift subsequent party slots left by 1
      for (let s = src.partySlot + 1; s < partyCount; s += 1) {
        const fromOff = partyOff + s * PK67_PARTY_SIZE;
        const toOff = partyOff + (s - 1) * PK67_PARTY_SIZE;
        out.copyWithin(toOff, fromOff, fromOff + PK67_PARTY_SIZE);
      }
      // Zero vacated trailing party slot
      const lastOff = partyOff + (partyCount - 1) * PK67_PARTY_SIZE;
      out.fill(0, lastOff, lastOff + PK67_PARTY_SIZE);

      partyCount -= 1;
      out[partyCountOff] = partyCount;
      partyTouched = true;
      boxDataTouched = true;
    }

    // 1d. Box -> Party moves
    for (const { src, edit } of boxToPartyMoves) {
      ensureBoxDataValid();
      if (partyCount >= MAX_PARTY_SLOTS) {
        throw new SaveParseError("Cannot move Pokémon to party: party already has 6 Pokémon.");
      }
      const srcOff = boxSlotByteOffset(layout, src.boxIndex, src.boxSlot);
      const patchedPartyMon = patchPk67Struct(
        out.subarray(srcOff, srcOff + PK67_STORED_SIZE),
        false,
        true,
        edit,
        layout,
        ctx,
      );
      const dstOff = partyOff + partyCount * PK67_PARTY_SIZE;
      out.set(patchedPartyMon, dstOff);
      out.fill(0, srcOff, srcOff + PK67_STORED_SIZE);

      partyCount += 1;
      out[partyCountOff] = partyCount;
      partyTouched = true;
      boxDataTouched = true;
    }

    // 1e. Party -> Party moves
    for (const { src, dst, edit } of partyToPartyMoves) {
      if (src.partySlot >= partyCount) {
        throw new SaveParseError(`Party slot ${src.partySlot} is outside active party (${partyCount}).`);
      }
      const targetIdx = Math.max(0, Math.min(partyCount - 1, dst.partySlot));
      const srcOff = partyOff + src.partySlot * PK67_PARTY_SIZE;
      const patched = patchPk67Struct(
        out.subarray(srcOff, srcOff + PK67_PARTY_SIZE),
        true,
        true,
        edit,
        layout,
        ctx,
      );
      if (targetIdx !== src.partySlot) {
        if (src.partySlot < targetIdx) {
          for (let s = src.partySlot + 1; s <= targetIdx; s += 1) {
            const fromOff = partyOff + s * PK67_PARTY_SIZE;
            const toOff = partyOff + (s - 1) * PK67_PARTY_SIZE;
            out.copyWithin(toOff, fromOff, fromOff + PK67_PARTY_SIZE);
          }
        } else {
          for (let s = src.partySlot - 1; s >= targetIdx; s -= 1) {
            const fromOff = partyOff + s * PK67_PARTY_SIZE;
            const toOff = partyOff + (s + 1) * PK67_PARTY_SIZE;
            out.copyWithin(toOff, fromOff, fromOff + PK67_PARTY_SIZE);
          }
        }
      }
      out.set(patched, partyOff + targetIdx * PK67_PARTY_SIZE);
      partyTouched = true;
    }
  }

  // 2. Bag Edits (MyItem block in-place single-slot count updates; never restructures pouches)
  if (patch.bagEdits && patch.bagEdits.length > 0) {
    const {
      spec: itemsSpec,
      pocketsById,
      snapshot: bagSnapshot,
    } = inspectBagItemsBlock(out, view, layout);
    if (!itemsSpec || !bagSnapshot.supported) {
      throw new SaveParseError(
        `Cannot edit Gen 6/7 bag inventory: Block ${layout.items.id} (MyItem) checksum or descriptor could not be verified.`,
      );
    }
    const maxItemId = layout.generation === 6 ? 800 : 960;
    const stackVariant = layout.generation === 6 ? "gen6" : "gen7";

    const editsByPocket = new Map<string, BagItemSaveEdit[]>();
    for (const edit of patch.bagEdits) {
      const list = editsByPocket.get(edit.pocketId) ?? [];
      list.push(edit);
      editsByPocket.set(edit.pocketId, list);
    }

    interface PlannedPocketWrite {
      inspected: Gen67PocketInspection;
      updates: Array<{ slot: Gen67RawBagSlot; itemId: number; newCount: number }>;
      inserts: Array<{ itemId: number; newCount: number }>;
      deletes: Set<number>;
    }

    // Validate every requested edit across all pockets before modifying any byte.
    const plannedWrites: PlannedPocketWrite[] = [];
    for (const [pocketId, pocketEdits] of editsByPocket.entries()) {
      const inspected = pocketsById.get(pocketId);
      if (!inspected) {
        throw new SaveParseError(`Unknown bag pocket "${pocketId}".`);
      }
      const { def, rawSlots, slotCountByItemId, emptySlotIndices, hasAnomaly } = inspected;
      const rule = getBagPocketStackRule(stackVariant, def.id);
      const requestedTotals = collectRequestedBagTotals(pocketEdits, maxItemId);
      if (requestedTotals.size === 0) continue;

      const slotsByItemId = new Map<number, Gen67RawBagSlot[]>();
      for (const slot of rawSlots) {
        const list = slotsByItemId.get(slot.itemId);
        if (list) list.push(slot);
        else slotsByItemId.set(slot.itemId, [slot]);
      }

      const updates: Array<{ slot: Gen67RawBagSlot; itemId: number; newCount: number }> = [];
      const inserts: Array<{ itemId: number; newCount: number }> = [];
      const deletes = new Set<number>();

      for (const [itemId, rawRequested] of requestedTotals.entries()) {
        if (!Number.isInteger(rawRequested)) {
          throw new SaveParseError(
            `Invalid item quantity for item #${itemId} in Gen ${layout.generation} ${def.label}.`,
          );
        }
        const matchingSlots = slotsByItemId.get(itemId);
        const totalSlotCount = slotCountByItemId.get(itemId) ?? 0;
        const requested = Math.max(0, rawRequested);

        if (!matchingSlots || matchingSlots.length === 0) {
          if (requested === 0) continue;
          if (totalSlotCount > 0) {
            throw new SaveParseError(
              `Cannot edit item #${itemId} in Gen ${layout.generation} ${def.label}: it occupies ${totalSlotCount} duplicate slot(s) and cannot be safely restructured.`,
            );
          }
          if (!def.canInsertNew) {
            throw new SaveParseError(
              def.insertDisabledReason ?? `Item #${itemId} has no editable stack. Obtain it in-game first.`,
            );
          }
          validateBagItem(layout.variant, def.id, itemId, requested);
          if (requested > rule.maxQty) {
            throw new SaveParseError(
              `Cannot set item #${itemId} to ${requested} in Gen ${layout.generation} ${def.label}: maximum quantity is ${rule.maxQty}.`,
            );
          }
          inserts.push({ itemId, newCount: requested });
          continue;
        }

        const currentTotal = matchingSlots.reduce((sum, s) => sum + s.count, 0);
        if (requested === currentTotal) continue;

        if (totalSlotCount > 1) {
          throw new SaveParseError(
            `Cannot edit item #${itemId} in Gen ${layout.generation} ${def.label}: it occupies ${totalSlotCount} duplicate slots and cannot be safely restructured.`,
          );
        }

        if (requested === 0) {
          if (!def.canInsertNew) {
            throw new SaveParseError(
              `Cannot remove item #${itemId} in Gen ${layout.generation} ${def.label}: in-place edits require quantity between 1 and ${rule.maxQty}.`,
            );
          }
          if (hasAnomaly) {
            throw new SaveParseError(
              `Cannot remove item #${itemId} in Gen ${layout.generation} ${def.label}: pocket contains duplicate or unrecognized slots and can only be edited in place.`,
            );
          }
          deletes.add(itemId);
          continue;
        }

        validateBagItem(layout.variant, def.id, itemId, requested);
        if (requested > rule.maxQty) {
          throw new SaveParseError(
            `Cannot set item #${itemId} to ${requested} in Gen ${layout.generation} ${def.label}: maximum quantity is ${rule.maxQty}.`,
          );
        }
        if (matchingSlots[0].count === requested) continue;
        updates.push({ slot: matchingSlots[0], itemId, newCount: requested });
      }

      if (deletes.size > 0) {
        const remainingCount = rawSlots.length - deletes.size + inserts.length;
        if (remainingCount > def.capacity) {
          throw new SaveParseError(
            `Bag pocket "${def.label}" is full (${def.capacity} slots).`,
          );
        }
      } else if (inserts.length > emptySlotIndices.length) {
        throw new SaveParseError(
          `Bag pocket "${def.label}" is full (${def.capacity} slots).`,
        );
      }

      if (updates.length > 0 || inserts.length > 0 || deletes.size > 0) {
        plannedWrites.push({ inspected, updates, inserts, deletes });
      }
    }

    const writeSlot = (pos: number, itemId: number, count: number, upperFlags: number) => {
      if (layout.generation === 6) {
        view.setUint16(pos, itemId, true);
        view.setUint16(pos + 2, count, true);
      } else {
        const word = ((upperFlags & 0xfff00000) | ((count & 0x3ff) << 10) | (itemId & 0x3ff)) >>> 0;
        view.setUint32(pos, word, true);
      }
    };

    for (const { inspected, updates, inserts, deletes } of plannedWrites) {
      const { def, rawSlots, emptySlotIndices } = inspected;
      const pocketBase = itemsSpec.offset + def.relOffset;

      if (deletes.size > 0) {
        const updatedCounts = new Map<number, number>(updates.map((u) => [u.itemId, u.newCount]));
        const nextSlots: Array<{ itemId: number; count: number; upperFlags: number }> = [];
        for (const slot of rawSlots) {
          if (deletes.has(slot.itemId)) continue;
          nextSlots.push({
            itemId: slot.itemId,
            count: updatedCounts.get(slot.itemId) ?? slot.count,
            upperFlags: slot.upperFlags,
          });
        }
        for (const ins of inserts) {
          nextSlots.push({ itemId: ins.itemId, count: ins.newCount, upperFlags: 0 });
        }
        for (let s = 0; s < def.capacity; s += 1) {
          const pos = pocketBase + s * 4;
          const entry = nextSlots[s];
          if (entry) {
            writeSlot(pos, entry.itemId, entry.count, entry.upperFlags);
          } else {
            view.setUint32(pos, 0, true);
          }
        }
      } else {
        for (const { slot, itemId, newCount } of updates) {
          const pos = pocketBase + slot.slotIndex * 4;
          if (layout.generation === 6) {
            view.setUint16(pos + 2, newCount, true);
          } else {
            writeSlot(pos, itemId, newCount, slot.upperFlags);
          }
        }
        inserts.forEach((ins, idx) => {
          const slotIndex = emptySlotIndices[idx];
          const pos = pocketBase + slotIndex * 4;
          writeSlot(pos, ins.itemId, ins.newCount, 0);
        });
      }
      itemsTouched = true;
    }

    if (itemsTouched) {
      updateBlockCrc(out, view, layout, itemsSpec, `Block ${itemsSpec.id} (MyItem)`, checksums);
    }
  }

  // 3. Trainer & Badges Edits
  if (patch.trainerEdit) {
    const { trainerEdit } = patch;
    if (trainerEdit.money !== undefined) {
      ensureMiscValid();
      const clampedMoney = Math.max(0, Math.min(MAX_GEN67_MONEY, Math.round(trainerEdit.money)));
      const moneyOff = layout.misc.offset + (layout.generation === 6 ? 0x08 : 0x04);
      view.setUint32(moneyOff, clampedMoney >>> 0, true);
      miscTouched = true;
    }

    if (trainerEdit.badges !== undefined) {
      ensureMiscValid();
      if (layout.generation === 6) {
        out[layout.misc.offset + 0x0c] = packBadgesByte(trainerEdit.badges, out[layout.misc.offset + 0x0c], 8);
      } else {
        let word = view.getUint32(layout.misc.offset + 0x08, true);
        const len = Math.min(4, trainerEdit.badges.length);
        for (let i = 0; i < len; i += 1) {
          const bit = 1 << (5 + i);
          if (trainerEdit.badges[i]) word |= bit;
          else word &= ~bit;
        }
        view.setUint32(layout.misc.offset + 0x08, word >>> 0, true);
      }
      miscTouched = true;
    }
  }

  // 4. Apply OT changes in final slots and update BEEF CRCs for modified blocks
  if (rename) {
    checkOtherDeposits(out, layout.variant, rename, hasFusedPokemon(parsed));
    const party = layout.party.offset;
    const count = Math.min(MAX_PARTY_SLOTS, out[party + MAX_PARTY_SLOTS * PK67_PARTY_SIZE]);
    for (let i = 0; i < count; i++) {
      if (rename(party + i * PK67_PARTY_SIZE)) partyTouched = true;
    }
    ensureBoxDataValid();
    for (let b = 0; b < layout.boxCount; b++) {
      for (let i = 0; i < BOX_SLOTS; i++) {
        if (rename(boxSlotByteOffset(layout, b, i))) boxDataTouched = true;
      }
    }

    updateBlockCrc(out, view, layout, layout.myStatus, `Block ${layout.myStatus.id} (MyStatus)`, checksums);
  }
  if (miscTouched) {
    updateBlockCrc(out, view, layout, layout.misc, `Block ${layout.misc.id} (Misc)`, checksums);
  }
  if (partyTouched) {
    updateBlockCrc(out, view, layout, layout.party, `Block ${layout.party.id} (Party)`, checksums);
  }
  if (boxDataTouched) {
    updateBlockCrc(out, view, layout, layout.boxData, `Block ${layout.boxData.id} (BoxData)`, checksums);
  }

  return {
    payload: out,
    unsignedGen7Copy,
    checksums,
    identityRemap,
  };
}
