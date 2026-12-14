import { belongsInPocket, validateHeldItem, type ItemGame } from "./itemRules";
import {
  BLOCK_SHUFFLE_ORDERS,
  crc16Ccitt,
  cryptGen45Words,
  encryptStoredPokemon,
  makeSaveIdentity,
  readPk45Mon,
  sumUint16Words,
  unpackIvWord,
  unshuffleBlocks,
} from "./crypto";
import {
  adjustPidForShinyOnly,
  aggregateBagItems,
  applySingleStackDuplicateGuards,
  collectRequestedBagTotals,
  computeGen3PlusPartyStats,
  resolvePartyBaseStats,
  encodeGen4String,
  encodeGen5String,
  expForLevel,
  findSingleStackDuplicateReason,
  getBagPocketStackRule,
  getItemIdToSlugMap,
  isPidShiny,
  makeSlotKey,
  packIvWord,
  rebuildPocketSlots,
  solvePidForNatureAndShiny,
  toHex16,
  type BagStackRuleVariant,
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
  SaveEditPatch,
  SaveEditorSnapshot,
  SaveTrainerSnapshot,
  SaveWriteContext,
  TrainerSaveEdit,
} from "./editorTypes";
import { detectGen4Layout } from "./gen4";
import { detectGen5Variant, GEN5_LAYOUTS, GEN5_MISC_BLOCK_INDEX, gen5ChecksumTableCrcOffset } from "./gen5";
import { decodeGen4String, decodeGen5String, levelFromExp } from "./tables/text";
import { hasFusedPokemon, renameEncryptedTrainer, type RenameOt } from "./trainerRename";
import { SaveParseError, type ParsedSaveFile } from "./types";

// ---------------------------------------------------------------------------
// Bag Pocket Definitions
// ---------------------------------------------------------------------------

interface PocketDef {
  id: string;
  label: string;
  relOffset: number;
  capacity: number;
}

const GEN4_DP_PT_POCKETS: readonly PocketDef[] = [
  { id: "items", label: "Items", relOffset: 0x000, capacity: 165 },
  { id: "tms", label: "TMs & HMs", relOffset: 0x35c, capacity: 100 },
  { id: "medicine", label: "Medicine", relOffset: 0x51c, capacity: 40 },
  { id: "berries", label: "Berries", relOffset: 0x5bc, capacity: 64 },
  { id: "balls", label: "Poké Balls", relOffset: 0x6bc, capacity: 15 },
];

const GEN4_HGSS_POCKETS: readonly PocketDef[] = [
  { id: "items", label: "Items", relOffset: 0x000, capacity: 165 },
  { id: "medicine", label: "Medicine", relOffset: 0x520, capacity: 40 },
  { id: "berries", label: "Berries", relOffset: 0x5c0, capacity: 64 },
  { id: "balls", label: "Poké Balls", relOffset: 0x6c0, capacity: 24 },
];

const GEN5_POCKETS: readonly PocketDef[] = [
  { id: "items", label: "Items", relOffset: 0x000, capacity: 310 },
  { id: "tms", label: "TMs & HMs", relOffset: 0x624, capacity: 109 },
  { id: "medicine", label: "Medicine", relOffset: 0x7d8, capacity: 48 },
  { id: "berries", label: "Berries", relOffset: 0x898, capacity: 64 },
];

const GEN4_HGSS_BOX_MODIFIED_FLAGS_OFFSET = 0x12004;
const GEN4_HGSS_BOX_ALL_MODIFIED = 0x3ffff; // 18 boxes, BOX_ALL_MODIFIED_FLAG in pret/pokeheartgold

const GEN5_INVENTORY_OFFSET = 0x18400;
const GEN5_PARTY_OFFSET = 0x18e00;
const GEN5_PARTY_LEN = 0x0534;
const GEN5_TRAINER_OFFSET = 0x19400;

function getGen4BagBase(variant: "dp" | "platinum" | "hgss"): number {
  if (variant === "dp") return 0x0624;
  if (variant === "platinum") return 0x0630;
  return 0x0644;
}

function getGen4PocketDefs(variant: "dp" | "platinum" | "hgss"): readonly PocketDef[] {
  return variant === "hgss" ? GEN4_HGSS_POCKETS : GEN4_DP_PT_POCKETS;
}

function getGen4StackRuleVariant(variant: "dp" | "platinum" | "hgss"): BagStackRuleVariant {
  return variant === "hgss" ? "gen4-hgss" : "gen4-dp-pt";
}

// ---------------------------------------------------------------------------
// Badge & Bit Helpers
// ---------------------------------------------------------------------------

function unpackBadgesByte(byte: number): boolean[] {
  const out: boolean[] = [];
  for (let i = 0; i < 8; i += 1) {
    out.push(((byte >>> i) & 1) === 1);
  }
  return out;
}

function packBadgesByte(badges: readonly boolean[]): number {
  let byte = 0;
  for (let i = 0; i < 8; i += 1) {
    if (badges[i]) byte |= 1 << i;
  }
  return byte & 0xff;
}

function isRangeAllZero(bytes: Uint8Array, offset: number, length: number): boolean {
  const end = Math.min(bytes.length, offset + length);
  for (let i = offset; i < end; i += 1) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Gen 5 Block Discovery & Checksum Helpers
// ---------------------------------------------------------------------------

interface Gen5MiscInfo {
  offset: number;
  length: number | null;
  mirrorIndex?: number;
  crcValidOrSynthetic: boolean;
}

// Misc block (index 52): money @ +0x00, badge flags @ +0x04. BW 0x21200 / B2W2 0x21100.
function resolveGen5MiscBlock(
  bytes: Uint8Array,
  view: DataView,
  variant: "bw" | "b2w2",
): Gen5MiscInfo {
  const { miscOffset: offset, miscLength: length } = GEN5_LAYOUTS[variant];
  const storedCrc = view.getUint16(offset + length + 2, true);
  const valid = storedCrc === crc16Ccitt(bytes, offset, length);
  const syntheticZero = storedCrc === 0 && isRangeAllZero(bytes, offset + 8, length - 8);
  return {
    offset,
    length: valid || syntheticZero ? length : null,
    mirrorIndex: GEN5_MISC_BLOCK_INDEX,
    crcValidOrSynthetic: valid || syntheticZero,
  };
}

function isGen5InventorySupported(bytes: Uint8Array, view: DataView, inventoryLen: number): boolean {
  if (GEN5_INVENTORY_OFFSET + inventoryLen + 4 > bytes.length) return false;
  const stored = view.getUint16(GEN5_INVENTORY_OFFSET + inventoryLen + 2, true);
  if (stored === crc16Ccitt(bytes, GEN5_INVENTORY_OFFSET, inventoryLen)) return true;
  return stored === 0 && isRangeAllZero(bytes, GEN5_INVENTORY_OFFSET, inventoryLen);
}

function updateGen5BlockChecksum(
  out: Uint8Array,
  view: DataView,
  infoOff: number,
  infoLen: number,
  label: string,
  offset: number,
  length: number,
  knownMirrorIndex?: number,
  checksums?: SaveChecksumChange[],
): void {
  const crcOff = offset + length + 2;
  const oldInlineCrc = view.getUint16(crcOff, true);
  const newCrc = crc16Ccitt(out, offset, length);
  view.setUint16(crcOff, newCrc, true);

  if (
    knownMirrorIndex !== undefined &&
    infoOff + knownMirrorIndex * 2 + 2 <= infoOff + infoLen
  ) {
    view.setUint16(infoOff + knownMirrorIndex * 2, newCrc, true);
  } else if (oldInlineCrc !== 0) {
    let matchPos = -1;
    let matchCount = 0;
    for (let pos = infoOff; pos <= infoOff + infoLen - 2; pos += 2) {
      if (view.getUint16(pos, true) === oldInlineCrc) {
        matchPos = pos;
        matchCount += 1;
      }
    }
    if (matchCount === 1 && matchPos >= 0) {
      view.setUint16(matchPos, newCrc, true);
    }
  }

  if (checksums) {
    checksums.push({
      block: label,
      before: toHex16(oldInlineCrc),
      after: toHex16(newCrc),
    });
  }
}

// ---------------------------------------------------------------------------
// Bag Reading & Patching Helpers
// ---------------------------------------------------------------------------

interface ReadGen45PocketResult {
  slots: RawBagSlotEntry[];
  readOnlyReason?: string;
}

function readRawGen45PocketSlots(
  view: DataView,
  pocketOff: number,
  capacity: number,
): ReadGen45PocketResult {
  const slots: RawBagSlotEntry[] = [];
  let readOnlyReason: string | undefined;
  for (let s = 0; s < capacity; s += 1) {
    const slotOff = pocketOff + s * 4;
    const itemId = view.getUint16(slotOff, true);
    const count = view.getUint16(slotOff + 2, true);
    if (itemId === 0 && count === 0) continue;
    if (itemId > 0 && count === 0) {
      readOnlyReason ??= `Slot ${s + 1} holds item #${itemId} with quantity 0.`;
      continue;
    }
    if (itemId === 0 && count > 0) {
      readOnlyReason ??= `Slot ${s + 1} holds item #0 with non-zero quantity (${count}).`;
      continue;
    }
    slots.push({ itemId, count, slotIndex: s });
  }
  return readOnlyReason ? { slots, readOnlyReason } : { slots };
}

function readBagPockets(
  view: DataView,
  baseOffset: number,
  defs: readonly PocketDef[],
  gen: 4 | 5,
  stackVariant: BagStackRuleVariant,
): SaveBagPocket[] {
  const slugMap = getItemIdToSlugMap(gen);
  return defs.map((def) => {
    const pocketRead = readRawGen45PocketSlots(view, baseOffset + def.relOffset, def.capacity);
    const rule = getBagPocketStackRule(stackVariant, def.id);
    const { items, pocketReadOnlyReason: dupReadOnlyReason } = applySingleStackDuplicateGuards(
      aggregateBagItems(pocketRead.slots, slugMap),
      rule.allowMultiStack,
    );
    const readOnlyReason = pocketRead.readOnlyReason ?? dupReadOnlyReason;
    return {
      id: def.id,
      label: def.label,
      capacity: def.capacity,
      maxQty: rule.maxQty,
      allowMultiStack: rule.allowMultiStack,
      canInsertNew: !readOnlyReason,
      ...(readOnlyReason ? { readOnlyReason } : {}),
      items,
    };
  });
}

function applyBagEditsToPockets(
  view: DataView,
  baseOffset: number,
  defs: readonly PocketDef[],
  game: "dp" | "platinum" | "hgss" | "unova",
  edits: readonly BagItemSaveEdit[],
): boolean {
  const stackVariant = game === "unova" ? "gen5" : getGen4StackRuleVariant(game);
  let touched = false;
  const editsByPocket = new Map<string, BagItemSaveEdit[]>();
  for (const edit of edits) {
    const list = editsByPocket.get(edit.pocketId) ?? [];
    list.push(edit);
    editsByPocket.set(edit.pocketId, list);
  }

  for (const [pocketId, pocketEdits] of editsByPocket.entries()) {
    const def = defs.find((d) => d.id === pocketId);
    if (!def) {
      throw new SaveParseError(`Unknown bag pocket "${pocketId}".`);
    }
    const requestedTotals = collectRequestedBagTotals(pocketEdits, 0xffff);
    if (requestedTotals.size === 0) continue;

    const pocketOff = baseOffset + def.relOffset;
    const pocketRead = readRawGen45PocketSlots(view, pocketOff, def.capacity);
    const rule = getBagPocketStackRule(stackVariant, def.id);
    const readOnlyReason =
      pocketRead.readOnlyReason ??
      findSingleStackDuplicateReason(pocketRead.slots, rule.allowMultiStack);
    if (readOnlyReason) {
      throw new SaveParseError(`Cannot edit bag pocket "${def.label}": ${readOnlyReason}`);
    }

    const { slots: nextSlots, changed } = rebuildPocketSlots(pocketRead.slots, requestedTotals, {
      pocket: { game, id: def.id },
      pocketLabel: def.label,
      capacity: def.capacity,
      maxQty: rule.maxQty,
      allowMultiStack: rule.allowMultiStack,
    });
    if (!changed) continue;

    // Gen 4 sorts the Berry and TM/HM pockets by ID whenever an item is added
    // (pokeplatinum src/bag.c Bag_TryAddItem, pokeheartgold src/bag.c Bag_AddItem).
    // Sinnoh's Berry Tag screen relies on it: it browses by ID but moves the bag
    // cursor one row at a time (pokeplatinum src/applications/berry_tag.c).
    // Match the games on insertion. Never reorder unrecognized stacks.
    if (game !== "unova" && (def.id === "berries" || def.id === "tms") &&
        nextSlots.every(slot => belongsInPocket(game, def.id, slot.itemId)) &&
        nextSlots.some(next => !pocketRead.slots.some(slot => slot.itemId === next.itemId))) {
      nextSlots.sort((a, b) => a.itemId - b.itemId);
    }

    // Write back compacted entries followed by zeroed slots
    for (let s = 0; s < def.capacity; s += 1) {
      const slotOff = pocketOff + s * 4;
      if (s < nextSlots.length) {
        view.setUint16(slotOff, nextSlots[s].itemId, true);
        view.setUint16(slotOff + 2, nextSlots[s].count, true);
      } else {
        view.setUint16(slotOff, 0, true);
        view.setUint16(slotOff + 2, 0, true);
      }
    }
    touched = true;
  }

  return touched;
}

// ---------------------------------------------------------------------------
// PK4 / PK5 Decryption, Inspection & Surgical Patching
// ---------------------------------------------------------------------------

type SlotLocation =
  | { isParty: true; partySlot: number }
  | { isParty: false; boxIndex: number; boxSlot: number };

function inspectPk45Mon(
  bytes: Uint8Array,
  offset: number,
  gen: 4 | 5,
  loc: SlotLocation,
): EditableSavePokemon | null {
  const parsedMon = readPk45Mon(
    bytes,
    offset,
    gen,
    loc.isParty,
    loc.isParty ? { partySlot: loc.partySlot } : { boxIndex: loc.boxIndex, boxSlot: loc.boxSlot },
  );
  if (!parsedMon || parsedMon.isEgg) return null;

  const size = loc.isParty ? (gen === 4 ? 236 : 220) : 136;
  const monBuf = bytes.slice(offset, offset + size);
  const view = new DataView(monBuf.buffer, monBuf.byteOffset, monBuf.byteLength);
  const pid = view.getUint32(0x00, true);
  const storedCrc = view.getUint16(0x06, true);

  cryptGen45Words(view, 0x08, 0x80, storedCrc);
  if (loc.isParty) {
    cryptGen45Words(view, 0x88, size - 0x88, pid);
  }

  const [aOff] = unshuffleBlocks(((pid >>> 13) & 0x1f) % 24, 0x08, 32);
  const otid = view.getUint32(aOff + 0x04, true);
  const friendship = view.getUint8(aOff + 0x0c);
  const currentHp = loc.isParty ? view.getUint16(0x8e, true) : null;

  return {
    ...parsedMon,
    slotKey: makeSlotKey(parsedMon),
    pid,
    otid,
    shiny: isPidShiny(pid, otid, gen),
    friendship,
    currentHp,
  };
}

interface DecryptedPk45 {
  pid: number;
  sanity: number;
  blockA: Uint8Array;
  blockB: Uint8Array;
  blockC: Uint8Array;
  blockD: Uint8Array;
  partyTail: Uint8Array | null;
}

function decryptPk45Struct(
  bytes: Uint8Array,
  offset: number,
  gen: 4 | 5,
  isParty: boolean,
): DecryptedPk45 {
  const size = isParty ? (gen === 4 ? 236 : 220) : 136;
  if (offset + size > bytes.length) {
    throw new SaveParseError("Pokémon slot offset is outside save buffer.");
  }
  const monBuf = bytes.slice(offset, offset + size);
  const view = new DataView(monBuf.buffer, monBuf.byteOffset, monBuf.byteLength);
  const pid = view.getUint32(0x00, true);
  const sanity = view.getUint16(0x04, true);
  const storedCrc = view.getUint16(0x06, true);

  if (pid === 0 && storedCrc === 0) {
    throw new SaveParseError("Cannot edit an empty Pokémon slot.");
  }

  cryptGen45Words(view, 0x08, 0x80, storedCrc);
  if (sumUint16Words(view, 0x08, 0x80) !== storedCrc) {
    throw new SaveParseError("Pokémon data checksum mismatch during decryption.");
  }
  if (isParty) {
    cryptGen45Words(view, 0x88, size - 0x88, pid);
  }

  const [aOff, bOff, cOff, dOff] = unshuffleBlocks(((pid >>> 13) & 0x1f) % 24, 0x08, 32);
  return {
    pid,
    sanity,
    blockA: monBuf.slice(aOff, aOff + 32),
    blockB: monBuf.slice(bOff, bOff + 32),
    blockC: monBuf.slice(cOff, cOff + 32),
    blockD: monBuf.slice(dOff, dOff + 32),
    partyTail: isParty ? monBuf.slice(0x88, size) : null,
  };
}

function applyEditsAndSerializePk45(
  dec: DecryptedPk45,
  gen: 4 | 5,
  targetIsParty: boolean,
  edit: PokemonSaveEdit | undefined,
  ctx: SaveWriteContext | undefined,
  identityRemap: Record<string, string>,
): Uint8Array {
  const partySize = gen === 4 ? 236 : 220;
  const targetSize = targetIsParty ? partySize : 136;

  const blockA = dec.blockA.slice();
  const blockB = dec.blockB.slice();
  const blockC = dec.blockC.slice();
  const blockD = dec.blockD.slice();

  const viewA = new DataView(blockA.buffer, blockA.byteOffset, blockA.byteLength);
  const viewB = new DataView(blockB.buffer, blockB.byteOffset, blockB.byteLength);
  const viewC = new DataView(blockC.buffer, blockC.byteOffset, blockC.byteLength);

  let speciesId = viewA.getUint16(0x00, true);
  const otid = viewA.getUint32(0x04, true);
  const oldPid = dec.pid;
  let newPid = oldPid;

  if (edit) {
    // Species (e.g. trade/item evolution)
    if (edit.speciesId !== undefined) {
      const maxSpecies = gen === 4 ? 493 : 649;
      const nextSpecies = Math.max(1, Math.min(maxSpecies, Math.round(edit.speciesId)));
      if (nextSpecies !== speciesId) {
        speciesId = nextSpecies;
        viewA.setUint16(0x00, speciesId, true);
      }
    }
    // Nature & Shiny
    if (gen === 4) {
      if (edit.natureIndex !== undefined || edit.shiny !== undefined) {
        const targetNature = edit.natureIndex ?? oldPid % 25;
        const targetShiny = edit.shiny ?? isPidShiny(oldPid, otid, 4);
        newPid = solvePidForNatureAndShiny({
          currentPid: oldPid,
          otid,
          targetNature,
          targetShiny,
          gen: 4,
        });
      }
    } else {
      if (edit.natureIndex !== undefined) {
        const clampedNat = ((edit.natureIndex % 25) + 25) % 25;
        viewB.setUint8(0x19, clampedNat);
      }
      if (edit.shiny !== undefined) {
        newPid = adjustPidForShinyOnly(oldPid, otid, edit.shiny, 5);
      }
    }

    if (newPid !== oldPid) {
      identityRemap[makeSaveIdentity(gen, oldPid, otid)] = makeSaveIdentity(gen, newPid, otid);
    }

    // Held Item
    if (edit.heldItemId !== undefined) {
      viewA.setUint16(0x02, Math.max(0, edit.heldItemId) & 0xffff, true);
    }

    // Level & EXP
    const growthRate = ctx?.growthRateByNationalId?.[speciesId] ?? "medium";
    if (edit.exp !== undefined) {
      viewA.setUint32(0x08, Math.max(0, Math.floor(edit.exp)) >>> 0, true);
    } else if (edit.level !== undefined) {
      const clampedLv = Math.max(1, Math.min(100, Math.round(edit.level)));
      viewA.setUint32(0x08, expForLevel(clampedLv, growthRate) >>> 0, true);
    }

    // Friendship
    if (edit.friendship !== undefined) {
      viewA.setUint8(0x0c, Math.max(0, Math.min(255, Math.round(edit.friendship))));
    }

    // Ability
    if (edit.abilityId != null && edit.abilityId > 0) {
      viewA.setUint8(0x0d, edit.abilityId & 0xff);
    }

    // EVs
    if (edit.evs !== undefined) {
      const clampEv = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
      viewA.setUint8(0x10, clampEv(edit.evs.hp));
      viewA.setUint8(0x11, clampEv(edit.evs.attack));
      viewA.setUint8(0x12, clampEv(edit.evs.defense));
      viewA.setUint8(0x13, clampEv(edit.evs.speed));
      viewA.setUint8(0x14, clampEv(edit.evs.sp_atk));
      viewA.setUint8(0x15, clampEv(edit.evs.sp_def));
    }

    // Moves & PP
    if (edit.moveIds !== undefined) {
      const oldMoves = [
        viewB.getUint16(0x00, true),
        viewB.getUint16(0x02, true),
        viewB.getUint16(0x04, true),
        viewB.getUint16(0x06, true),
      ];
      const oldPps = [
        viewB.getUint8(0x08),
        viewB.getUint8(0x09),
        viewB.getUint8(0x0a),
        viewB.getUint8(0x0b),
      ];
      for (let m = 0; m < 4; m += 1) {
        const moveId = edit.moveIds[m] && edit.moveIds[m] > 0 ? edit.moveIds[m] & 0xffff : 0;
        viewB.setUint16(m * 2, moveId, true);
        if (moveId === 0) {
          viewB.setUint8(0x08 + m, 0);
        } else if (moveId !== oldMoves[m] || oldPps[m] === 0) {
          const pp = ctx?.movePpById?.[moveId] ?? 20;
          viewB.setUint8(0x08 + m, Math.max(1, Math.min(255, pp)));
        } else {
          viewB.setUint8(0x08 + m, oldPps[m]);
        }
      }
    }

    // IVs & Nickname bit31 (isNicknamed)
    const curIvWord = viewB.getUint32(0x10, true);
    const unpacked = unpackIvWord(curIvWord);
    let bit31: 0 | 1 = unpacked.abilityBit;
    if (edit.nickname !== undefined) {
      if (gen === 4) {
        encodeGen4String(viewC, 0x00, edit.nickname, 11);
      } else {
        encodeGen5String(viewC, 0x00, edit.nickname, 11);
      }
      if (edit.nickname.trim().length > 0) {
        bit31 = 1;
      }
    }
    if (edit.ivs !== undefined || edit.nickname !== undefined) {
      const nextIvs = edit.ivs ?? unpacked.ivs;
      viewB.setUint32(0x10, packIvWord(nextIvs, unpacked.isEgg, bit31), true);
    }
  }

  // Assemble output buffer
  const out = new Uint8Array(targetSize);
  const monView = new DataView(out.buffer, out.byteOffset, out.byteLength);
  monView.setUint32(0x00, newPid >>> 0, true);
  monView.setUint16(0x04, dec.sanity, true);

  // Re-shuffle logical blocks [A, B, C, D] according to newPid
  const logicalBlocks = [blockA, blockB, blockC, blockD];
  const shift = ((newPid >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  for (let p = 0; p < 4; p += 1) {
    out.set(logicalBlocks[order[p]], 0x08 + p * 32);
  }

  // Party tail (unencrypted update before encryption)
  if (targetIsParty) {
    const tailLen = targetSize - 0x88;
    if (dec.partyTail && dec.partyTail.length === tailLen) {
      out.set(dec.partyTail, 0x88);
    }

    const growthRate = ctx?.growthRateByNationalId?.[speciesId] ?? "medium";
    const finalExp = viewA.getUint32(0x08, true);
    const oldLevel = dec.partyTail ? dec.partyTail[0x8c - 0x88] : 0;
    const oldMaxHp =
      dec.partyTail && dec.partyTail.length >= 0x92 - 0x88
        ? new DataView(dec.partyTail.buffer, dec.partyTail.byteOffset, dec.partyTail.byteLength).getUint16(
            0x90 - 0x88,
            true,
          )
        : 0;
    const oldCurHp =
      dec.partyTail && dec.partyTail.length >= 0x90 - 0x88
        ? new DataView(dec.partyTail.buffer, dec.partyTail.byteOffset, dec.partyTail.byteLength).getUint16(
            0x8e - 0x88,
            true,
          )
        : 0;

    let finalLevel: number;
    if (edit?.level !== undefined) {
      finalLevel = Math.max(1, Math.min(100, Math.round(edit.level)));
    } else if (edit?.exp !== undefined || !dec.partyTail || oldLevel < 1 || oldLevel > 100) {
      finalLevel = levelFromExp(finalExp, growthRate);
    } else {
      finalLevel = oldLevel;
    }

    monView.setUint8(0x8c, finalLevel);

    const finalIvs = unpackIvWord(viewB.getUint32(0x10, true)).ivs;
    const finalEvs = {
      hp: viewA.getUint8(0x10),
      attack: viewA.getUint8(0x11),
      defense: viewA.getUint8(0x12),
      speed: viewA.getUint8(0x13),
      sp_atk: viewA.getUint8(0x14),
      sp_def: viewA.getUint8(0x15),
    };
    const rawNat = gen === 5 ? viewB.getUint8(0x19) : 255;
    const finalNature = rawNat < 25 ? rawNat : newPid % 25;

    // PK4/PK5 form index: byte 0x40 bits 3-7 (block B +0x18). Alternate forms (Rotom-Wash,
    // Giratina-Origin, Therian, ...) must use their own base stats, never the default form's.
    const formIndex = (viewB.getUint8(0x18) >>> 3) & 0x1f;
    const resolvedBase = resolvePartyBaseStats(ctx, speciesId, formIndex);
    if (resolvedBase.formUnresolved && !dec.partyTail) {
      throw new SaveParseError(
        `Cannot move this Pokémon (species #${speciesId}, form ${formIndex}) into the party: its form's base stats are unknown, so its party stats cannot be computed safely. Move it in-game instead.`,
      );
    }
    const computed = computeGen3PlusPartyStats(
      resolvedBase.stats,
      finalIvs,
      finalEvs,
      finalLevel,
      finalNature,
      speciesId,
    );

    if (computed) {
      let nextCurHp: number;
      if (!dec.partyTail || oldMaxHp === 0) {
        nextCurHp = computed.maxHp;
      } else if (oldCurHp >= oldMaxHp) {
        nextCurHp = computed.maxHp;
      } else {
        const delta = computed.maxHp - oldMaxHp;
        nextCurHp = Math.max(
          oldCurHp > 0 ? 1 : 0,
          Math.min(computed.maxHp, oldCurHp + Math.max(0, delta)),
        );
      }
      monView.setUint16(0x8e, nextCurHp, true);
      monView.setUint16(0x90, computed.maxHp, true);
      monView.setUint16(0x92, computed.attack, true);
      monView.setUint16(0x94, computed.defense, true);
      monView.setUint16(0x96, computed.speed, true);
      monView.setUint16(0x98, computed.spAtk, true);
      monView.setUint16(0x9a, computed.spDef, true);
    } else if (!dec.partyTail) {
      // Fallback reasonable non-zero HP if no bundle baseStats provided when moving Box -> Party
      const fallbackHp = Math.max(10, finalLevel * 3);
      monView.setUint16(0x8e, fallbackHp, true);
      monView.setUint16(0x90, fallbackHp, true);
    }
  }

  // Compute checksum & encrypt
  encryptStoredPokemon(monView, gen);
  if (targetIsParty) {
    cryptGen45Words(monView, 0x88, targetSize - 0x88, newPid);
  }

  return out;
}

// ---------------------------------------------------------------------------
// Slot Key Parsing & Storage Coordinate Helpers
// ---------------------------------------------------------------------------

function parseSlotKey(slotKey: string): SlotLocation {
  const parts = slotKey.split(":");
  if (parts[0] === "party" && parts.length === 2) {
    const partySlot = Number(parts[1]);
    if (Number.isInteger(partySlot) && partySlot >= 0 && partySlot < 6) {
      return { isParty: true, partySlot };
    }
  } else if (parts[0] === "box" && parts.length === 3) {
    const boxIndex = Number(parts[1]);
    const boxSlot = Number(parts[2]);
    if (
      Number.isInteger(boxIndex) &&
      boxIndex >= 0 &&
      Number.isInteger(boxSlot) &&
      boxSlot >= 0 &&
      boxSlot < 30
    ) {
      return { isParty: false, boxIndex, boxSlot };
    }
  }
  throw new SaveParseError(`Invalid Pokémon slot key "${slotKey}".`);
}

function isSameSlot(a: SlotLocation, b: PokemonSlotTarget): boolean {
  if (a.isParty && b.isParty) return a.partySlot === b.partySlot;
  if (!a.isParty && !b.isParty) return a.boxIndex === b.boxIndex && a.boxSlot === b.boxSlot;
  return false;
}

function isBoxSlotOccupied(bytes: Uint8Array, view: DataView, offset: number): boolean {
  if (offset + 136 > bytes.length) return false;
  const pid = view.getUint32(offset + 0x00, true);
  const crc = view.getUint16(offset + 0x06, true);
  return !(pid === 0 && crc === 0);
}

// ---------------------------------------------------------------------------
// Shared Pokemon Patching Engine for Gen 4 & Gen 5
// ---------------------------------------------------------------------------

interface StorageGeometry {
  itemGame: ItemGame;
  gen: 4 | 5;
  partyCountOffset: number;
  partyDataOffset: number;
  partyMonSize: number;
  boxCount: number;
  boxSlotOffset: (boxIndex: number, boxSlot: number) => number;
}

function applyPokemonEdits(
  out: Uint8Array,
  view: DataView,
  geom: StorageGeometry,
  pokemonEdits: Record<string, PokemonSaveEdit>,
  ctx: SaveWriteContext | undefined,
  identityRemap: Record<string, string>,
  rename: RenameOt | undefined,
): { partyTouched: boolean; touchedBoxes: Set<number> } {
  let partyTouched = false;
  const touchedBoxes = new Set<number>();

  const entries = Object.entries(pokemonEdits);

  // Sort party -> box moves from highest partySlot descending so shifting left
  // does not invalidate lower party slot indices if multiple edits exist.
  entries.sort(([keyA, editA], [keyB, editB]) => {
    const locA = parseSlotKey(keyA);
    const locB = parseSlotKey(keyB);
    const moveOutA = locA.isParty && editA.moveTo && !editA.moveTo.isParty;
    const moveOutB = locB.isParty && editB.moveTo && !editB.moveTo.isParty;
    if (moveOutA && moveOutB && locA.isParty && locB.isParty) {
      return locB.partySlot - locA.partySlot;
    }
    if (moveOutA !== moveOutB) return moveOutA ? 1 : -1;
    return 0;
  });

  for (const [slotKey, edit] of entries) {
    const src = parseSlotKey(slotKey);
    const partyCount = Math.min(6, view.getUint32(geom.partyCountOffset, true));

    if (src.isParty) {
      if (src.partySlot >= partyCount) {
        throw new SaveParseError(
          `Party slot ${src.partySlot} does not exist (party count is ${partyCount}).`,
        );
      }
    } else if (src.boxIndex >= geom.boxCount) {
      throw new SaveParseError(
        `Box index ${src.boxIndex} is out of range (0..${geom.boxCount - 1}).`,
      );
    }

    const srcOffset = src.isParty
      ? geom.partyDataOffset + src.partySlot * geom.partyMonSize
      : geom.boxSlotOffset(src.boxIndex, src.boxSlot);

    const decrypted = decryptPk45Struct(out, srcOffset, geom.gen, src.isParty);
    const heldItem = decrypted.blockA[2] | (decrypted.blockA[3] << 8);
    validateHeldItem(geom.gen, heldItem, edit, geom.itemGame);
    const moveTo = edit.moveTo && !isSameSlot(src, edit.moveTo) ? edit.moveTo : undefined;

    if (!moveTo) {
      // In-place surgical patch
      const encoded = applyEditsAndSerializePk45(
        decrypted,
        geom.gen,
        src.isParty,
        edit,
        ctx,
        identityRemap,
      );
      out.set(encoded, srcOffset);
      if (src.isParty) partyTouched = true;
      else touchedBoxes.add(src.boxIndex);
      continue;
    }

    // Relocation requested
    if (src.isParty && !moveTo.isParty) {
      // Party -> Box
      if (partyCount <= 1) {
        throw new SaveParseError("Cannot move the last Pokémon out of the party.");
      }
      if (
        moveTo.boxIndex < 0 ||
        moveTo.boxIndex >= geom.boxCount ||
        moveTo.boxSlot < 0 ||
        moveTo.boxSlot >= 30
      ) {
        throw new SaveParseError("Target box slot is out of range.");
      }
      const dstOff = geom.boxSlotOffset(moveTo.boxIndex, moveTo.boxSlot);
      if (isBoxSlotOccupied(out, view, dstOff)) {
        throw new SaveParseError(
          `Target Box ${moveTo.boxIndex + 1} slot ${moveTo.boxSlot + 1} is already occupied.`,
        );
      }

      const boxedBytes = applyEditsAndSerializePk45(
        decrypted,
        geom.gen,
        false,
        edit,
        ctx,
        identityRemap,
      );
      out.set(boxedBytes, dstOff);

      // Shift subsequent party slots left & zero vacated trailing slot
      for (let i = src.partySlot; i < partyCount - 1; i += 1) {
        const nextOff = geom.partyDataOffset + (i + 1) * geom.partyMonSize;
        const curOff = geom.partyDataOffset + i * geom.partyMonSize;
        out.set(out.subarray(nextOff, nextOff + geom.partyMonSize), curOff);
      }
      const tailSlotOff = geom.partyDataOffset + (partyCount - 1) * geom.partyMonSize;
      out.fill(0, tailSlotOff, tailSlotOff + geom.partyMonSize);
      view.setUint32(geom.partyCountOffset, partyCount - 1, true);

      partyTouched = true;
      touchedBoxes.add(moveTo.boxIndex);
    } else if (!src.isParty && !moveTo.isParty) {
      // Box -> Box
      if (
        moveTo.boxIndex < 0 ||
        moveTo.boxIndex >= geom.boxCount ||
        moveTo.boxSlot < 0 ||
        moveTo.boxSlot >= 30
      ) {
        throw new SaveParseError("Target box slot is out of range.");
      }
      const dstOff = geom.boxSlotOffset(moveTo.boxIndex, moveTo.boxSlot);
      if (isBoxSlotOccupied(out, view, dstOff)) {
        throw new SaveParseError(
          `Target Box ${moveTo.boxIndex + 1} slot ${moveTo.boxSlot + 1} is already occupied.`,
        );
      }

      const boxedBytes = applyEditsAndSerializePk45(
        decrypted,
        geom.gen,
        false,
        edit,
        ctx,
        identityRemap,
      );
      out.set(boxedBytes, dstOff);
      out.fill(0, srcOffset, srcOffset + 136);

      touchedBoxes.add(src.boxIndex);
      touchedBoxes.add(moveTo.boxIndex);
    } else if (!src.isParty && moveTo.isParty) {
      // Box -> Party
      if (partyCount >= 6) {
        throw new SaveParseError("Cannot move Pokémon to party: party already has 6 Pokémon.");
      }
      const partyBytes = applyEditsAndSerializePk45(
        decrypted,
        geom.gen,
        true,
        edit,
        ctx,
        identityRemap,
      );
      const dstPartyOff = geom.partyDataOffset + partyCount * geom.partyMonSize;
      out.set(partyBytes, dstPartyOff);
      out.fill(0, srcOffset, srcOffset + 136);
      view.setUint32(geom.partyCountOffset, partyCount + 1, true);

      partyTouched = true;
      touchedBoxes.add(src.boxIndex);
    } else if (src.isParty && moveTo.isParty) {
      // Party -> Party reorder/swap
      if (moveTo.partySlot < 0 || moveTo.partySlot >= partyCount) {
        throw new SaveParseError(`Target party slot ${moveTo.partySlot} is out of range.`);
      }
      const updatedSrcBytes = applyEditsAndSerializePk45(
        decrypted,
        geom.gen,
        true,
        edit,
        ctx,
        identityRemap,
      );
      const dstOff = geom.partyDataOffset + moveTo.partySlot * geom.partyMonSize;
      const otherBytes = out.slice(dstOff, dstOff + geom.partyMonSize);
      out.set(updatedSrcBytes, dstOff);
      out.set(otherBytes, srcOffset);
      partyTouched = true;
    }
  }

  if (rename) {
    const count = Math.min(6, view.getUint32(geom.partyCountOffset, true));
    for (let i = 0; i < count; i++) {
      if (rename(geom.partyDataOffset + i * geom.partyMonSize)) partyTouched = true;
    }
    for (let b = 0; b < geom.boxCount; b++) {
      for (let i = 0; i < 30; i++) {
        if (rename(geom.boxSlotOffset(b, i))) touchedBoxes.add(b);
      }
    }
  }
  return { partyTouched, touchedBoxes };
}

// ---------------------------------------------------------------------------
// Public API: inspectGen45Save
// ---------------------------------------------------------------------------

export function inspectGen45Save(
  payload: Uint8Array,
  parsed: ParsedSaveFile,
): Pick<SaveEditorSnapshot, "pokemon" | "bag" | "trainer"> {
  if (parsed.generation === 4) {
    const detected = detectGen4Layout(payload);
    if (!detected) {
      throw new SaveParseError("Could not validate Gen 4 active save blocks.");
    }
    const { layout, generalOffset, storageOffset } = detected;
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);

    // Pokemon
    const pokemon: EditableSavePokemon[] = [];
    const partyCount = Math.min(6, view.getUint32(generalOffset + layout.partyCountOffset, true));
    for (let i = 0; i < partyCount; i += 1) {
      const mon = inspectPk45Mon(
        payload,
        generalOffset + layout.partyDataOffset + i * 236,
        4,
        { isParty: true, partySlot: i },
      );
      if (mon) pokemon.push(mon);
    }
    for (let b = 0; b < 18; b += 1) {
      for (let s = 0; s < 30; s += 1) {
        const mon = inspectPk45Mon(
          payload,
          storageOffset + layout.boxDataOffset + b * layout.boxStride + s * 136,
          4,
          { isParty: false, boxIndex: b, boxSlot: s },
        );
        if (mon) pokemon.push(mon);
      }
    }

    // Bag
    const bagBase = generalOffset + getGen4BagBase(layout.variant);
    const pocketDefs = getGen4PocketDefs(layout.variant);
    const bag: SaveBagSnapshot = {
      supported: true,
      pockets: readBagPockets(view, bagBase, pocketDefs, 4, getGen4StackRuleVariant(layout.variant)),
    };

    // Trainer
    const trainer: SaveTrainerSnapshot = {
      name: decodeGen4String(view, generalOffset + layout.trainerNameOffset, 8),
      maxNameLength: 7,
      trainerId: view.getUint16(generalOffset + layout.trainerIdOffset, true),
      secretId: view.getUint16(generalOffset + layout.trainerIdOffset + 2, true),
      money: Math.min(999999, view.getUint32(generalOffset + layout.trainerIdOffset + 4, true)),
      maxMoney: 999999,
      coins: null,
      maxCoins: 0,
      badges: unpackBadgesByte(payload[generalOffset + layout.badgesOffset]),
      kantoBadges:
        layout.kantoBadgesOffset !== null
          ? unpackBadgesByte(payload[generalOffset + layout.kantoBadgesOffset])
          : undefined,
    };

    return { pokemon, bag, trainer };
  }

  if (parsed.generation === 5) {
    const variant = detectGen5Variant(payload);
    if (!variant) {
      throw new SaveParseError("Could not validate Gen 5 save checksums.");
    }
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);

    // Pokemon
    const pokemon: EditableSavePokemon[] = [];
    const partyCount = Math.min(6, view.getUint32(GEN5_PARTY_OFFSET + 0x04, true));
    for (let i = 0; i < partyCount; i += 1) {
      const mon = inspectPk45Mon(payload, GEN5_PARTY_OFFSET + 0x08 + i * 220, 5, {
        isParty: true,
        partySlot: i,
      });
      if (mon) pokemon.push(mon);
    }
    for (let b = 0; b < 24; b += 1) {
      for (let s = 0; s < 30; s += 1) {
        const mon = inspectPk45Mon(payload, 0x00400 + b * 0x1000 + s * 136, 5, {
          isParty: false,
          boxIndex: b,
          boxSlot: s,
        });
        if (mon) pokemon.push(mon);
      }
    }

    // Bag
    const bagSupported = isGen5InventorySupported(payload, view, GEN5_LAYOUTS[variant].inventoryLength);
    const bag: SaveBagSnapshot = bagSupported
      ? {
          supported: true,
          pockets: readBagPockets(view, GEN5_INVENTORY_OFFSET, GEN5_POCKETS, 5, "gen5"),
        }
      : {
          supported: false,
          reason: "Gen 5 inventory block checksum could not be verified.",
          pockets: [],
        };

    // Trainer & Misc
    const misc = resolveGen5MiscBlock(payload, view, variant);
    const trainer: SaveTrainerSnapshot = {
      name: decodeGen5String(view, GEN5_TRAINER_OFFSET + 0x04, 8),
      maxNameLength: 7,
      trainerId: view.getUint16(GEN5_TRAINER_OFFSET + 0x14, true),
      secretId: view.getUint16(GEN5_TRAINER_OFFSET + 0x16, true),
      money: misc.crcValidOrSynthetic
        ? Math.min(9999999, view.getUint32(misc.offset + 0x00, true))
        : null,
      maxMoney: 9999999,
      coins: null,
      maxCoins: 0,
      badges: unpackBadgesByte(payload[misc.offset + 0x04]),
    };

    return { pokemon, bag, trainer };
  }

  throw new SaveParseError(
    `inspectGen45Save only supports Generation 4 and 5 saves (received Gen ${parsed.generation}).`,
  );
}

// ---------------------------------------------------------------------------
// Public API: patchGen45Save
// ---------------------------------------------------------------------------

function applyGen4TrainerEdit(
  out: Uint8Array,
  view: DataView,
  generalOffset: number,
  layout: NonNullable<ReturnType<typeof detectGen4Layout>>["layout"],
  trainerEdit: TrainerSaveEdit,
): boolean {
  let touched = false;
  if (trainerEdit.money !== undefined) {
    const clamped = Math.max(0, Math.min(999999, Math.floor(trainerEdit.money)));
    view.setUint32(generalOffset + layout.trainerIdOffset + 4, clamped >>> 0, true);
    touched = true;
  }
  if (trainerEdit.badges !== undefined) {
    out[generalOffset + layout.badgesOffset] = packBadgesByte(trainerEdit.badges);
    touched = true;
  }
  if (trainerEdit.kantoBadges !== undefined && layout.kantoBadgesOffset !== null) {
    out[generalOffset + layout.kantoBadgesOffset] = packBadgesByte(trainerEdit.kantoBadges);
    touched = true;
  }
  return touched;
}

export function patchGen45Save(
  payload: Uint8Array,
  parsed: ParsedSaveFile,
  patch: SaveEditPatch,
  ctx?: SaveWriteContext,
): {
  payload: Uint8Array;
  checksums: SaveChecksumChange[];
  identityRemap: Record<string, string>;
} {
  // Always a real copy: `slice()` on a Node Buffer returns a view that shares memory.
  const out = new Uint8Array(payload);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const checksums: SaveChecksumChange[] = [];
  const identityRemap: Record<string, string> = {};

  if (parsed.generation === 4) {
    const detected = detectGen4Layout(out);
    if (!detected) {
      throw new SaveParseError("Could not validate Gen 4 active save blocks.");
    }
    const { layout, generalOffset, storageOffset } = detected;

    const id = generalOffset + layout.trainerIdOffset;
    const rename = renameEncryptedTrainer(out, 4, patch.trainerEdit?.name, {
      name: generalOffset + layout.trainerNameOffset, id, gender: id + 8,
    });
    let generalTouched = !!rename;
    if (rename) {
      // pret DaycareMon begins with BoxPokemon, then mail and steps (236 bytes).
      // Save table GlobalTrade follows the padded special encounter/roamer data.
      const [daycare, gts] = {
        dp: [0x141c, 0x73e8], platinum: [0x1654, 0x8080], hgss: [0x15fc, 0x6910],
      }[layout.variant];
      rename(generalOffset + daycare);
      rename(generalOffset + daycare + 236);
      if (view.getUint16(generalOffset + gts + 236, true)) rename(generalOffset + gts, "the GTS");
      // pret Pokewalker_SetBoxMon, PKHeX SAV4HGSS.WalkerPair.
      if (layout.variant === "hgss") rename(generalOffset + 0xe5e0, "the Pokéwalker");
    }
    let storageTouched = false;
    const touchedBoxes = new Set<number>();

    if (rename || patch.pokemonEdits) {
      const res = applyPokemonEdits(
        out,
        view,
        {
          gen: 4,
          itemGame: layout.variant,
          partyCountOffset: generalOffset + layout.partyCountOffset,
          partyDataOffset: generalOffset + layout.partyDataOffset,
          partyMonSize: 236,
          boxCount: 18,
          boxSlotOffset: (b, s) =>
            storageOffset + layout.boxDataOffset + b * layout.boxStride + s * 136,
        },
        patch.pokemonEdits ?? {},
        ctx,
        identityRemap,
        rename,
      );
      if (res.partyTouched) generalTouched = true;
      if (res.touchedBoxes.size > 0) {
        for (const boxIndex of res.touchedBoxes) touchedBoxes.add(boxIndex);
        storageTouched = true;
      }
    }

    if (patch.bagEdits && patch.bagEdits.length > 0) {
      const bagBase = generalOffset + getGen4BagBase(layout.variant);
      const pocketDefs = getGen4PocketDefs(layout.variant);
      if (applyBagEditsToPockets(view, bagBase, pocketDefs, layout.variant, patch.bagEdits)) {
        generalTouched = true;
      }
    }

    if (patch.trainerEdit) {
      if (applyGen4TrainerEdit(out, view, generalOffset, layout, patch.trainerEdit)) {
        generalTouched = true;
      }
    }

    // Recompute active General & Storage block footers ONLY (leave inactive +0x40000 untouched)
    if (generalTouched) {
      const dataLen = layout.generalSize - layout.footerSize;
      const crcOff = generalOffset + layout.generalSize - 2;
      const before = view.getUint16(crcOff, true);
      const after = crc16Ccitt(out, generalOffset, dataLen);
      view.setUint16(crcOff, after, true);
      checksums.push({
        block: "Gen 4 General Block",
        before: toHex16(before),
        after: toHex16(after),
      });
    }

    if (storageTouched) {
      // HGSS copies only the boxes flagged in PCStorage.boxModifiedFlag (u32 @ +0x12004, bit
      // `1 << boxIndex`) to the other save half on its next save, but checksums all of storage
      // (pret/pokeheartgold Save_CalcPCBoxModifiedFlags / Save_WritePCBoxes). Flag every box, as
      // PKHeX does (SAV4HGSS FlagsBoxContentChanged): flagging only the boxes touched here would
      // leave the next save invalid if an earlier edit changed another box without flagging it.
      if (layout.variant === "hgss" && touchedBoxes.size > 0) {
        view.setUint32(
          storageOffset + GEN4_HGSS_BOX_MODIFIED_FLAGS_OFFSET,
          GEN4_HGSS_BOX_ALL_MODIFIED,
          true,
        );
      }
      const dataLen = layout.storageSize - layout.footerSize;
      const crcOff = storageOffset + layout.storageSize - 2;
      const before = view.getUint16(crcOff, true);
      const after = crc16Ccitt(out, storageOffset, dataLen);
      view.setUint16(crcOff, after, true);
      checksums.push({
        block: "Gen 4 Storage Block",
        before: toHex16(before),
        after: toHex16(after),
      });
    }

    return { payload: out, checksums, identityRemap };
  }

  if (parsed.generation === 5) {
    const variant = detectGen5Variant(out);
    if (!variant) {
      throw new SaveParseError("Could not validate Gen 5 save checksums.");
    }

    const gen5Layout = GEN5_LAYOUTS[variant];
    const infoOff = gen5Layout.checksumTableOffset;
    const infoLen = gen5Layout.checksumTableLength;

    // Resolve Misc block BEFORE applying edits so we capture valid block length & old CRC
    const miscBefore = resolveGen5MiscBlock(out, view, variant);

    let partyTouched = false;
    const touchedBoxes = new Set<number>();
    let inventoryTouched = false;
    const rename = renameEncryptedTrainer(out, 5, patch.trainerEdit?.name, {
      name: GEN5_TRAINER_OFFSET + 4, id: GEN5_TRAINER_OFFSET + 0x14,
      gender: GEN5_TRAINER_OFFSET + 0x21, version: GEN5_TRAINER_OFFSET + 0x1f,
    });
    const trainerTouched = !!rename;
    if (rename) {
      // PKHeX SaveBlockAccessor5BW/B2W2, Daycare5, BattleBox5 and GetExtraSlots5.
      // These blocks have independent checksums and may be linked to online data.
      const bw = variant === "bw";
      for (let i = 0; i < 2; i++) {
        const slot = (bw ? 0x20e00 : 0x20d00) + i * 228;
        if (view.getUint32(slot, true) === 1) rename(slot + 4, "the daycare");
      }
      for (let i = 0; i < 6; i++) rename((bw ? 0x20a00 : 0x20900) + i * 136, "the Battle Box");
      // The GTS slot is not checked: Gen 4 keeps the Pokémon's bytes after it comes back and only
      // clears a "listed" flag (pret/pokeplatinum network_handler.c). No such flag is confirmed for
      // Gen 5, so a past deposit would block renaming for good.
      if (out[0x1d300 + 0x1a3]) rename(0x1d308, "the Pokémon Global Link");
      if (!bw && hasFusedPokemon(parsed)) {
        rename(0x1fa04, "a Kyurem fusion", "Separate the fused Pokémon in-game first.");
      }
    }
    let miscTouched = false;

    if (rename || patch.pokemonEdits) {
      const res = applyPokemonEdits(
        out,
        view,
        {
          gen: 5,
          itemGame: "unova",
          partyCountOffset: GEN5_PARTY_OFFSET + 0x04,
          partyDataOffset: GEN5_PARTY_OFFSET + 0x08,
          partyMonSize: 220,
          boxCount: 24,
          boxSlotOffset: (b, s) => 0x00400 + b * 0x1000 + s * 136,
        },
        patch.pokemonEdits ?? {},
        ctx,
        identityRemap,
        rename,
      );
      if (res.partyTouched) partyTouched = true;
      for (const b of res.touchedBoxes) touchedBoxes.add(b);
    }

    if (patch.bagEdits && patch.bagEdits.length > 0) {
      if (!isGen5InventorySupported(payload, new DataView(payload.buffer, payload.byteOffset, payload.byteLength), gen5Layout.inventoryLength)) {
        throw new SaveParseError("Gen 5 inventory block checksum could not be verified for writing.");
      }
      if (applyBagEditsToPockets(view, GEN5_INVENTORY_OFFSET, GEN5_POCKETS, "unova", patch.bagEdits)) {
        inventoryTouched = true;
      }
    }

    if (patch.trainerEdit) {
      if (patch.trainerEdit.money !== undefined) {
        if (!miscBefore.crcValidOrSynthetic) {
          throw new SaveParseError("Gen 5 misc/money block checksum could not be verified for writing.");
        }
        const clamped = Math.max(0, Math.min(9999999, Math.floor(patch.trainerEdit.money)));
        view.setUint32(miscBefore.offset + 0x00, clamped >>> 0, true);
        miscTouched = true;
      }
      if (patch.trainerEdit.badges !== undefined) {
        if (!miscBefore.crcValidOrSynthetic) {
          throw new SaveParseError("Gen 5 misc/badge block checksum could not be verified for writing.");
        }
        out[miscBefore.offset + 0x04] = packBadgesByte(patch.trainerEdit.badges);
        miscTouched = true;
      }
    }

    // Update each modified Gen 5 block CRC + Checksum Info mirror slot
    const sortedBoxes = Array.from(touchedBoxes).sort((a, b) => a - b);
    for (const b of sortedBoxes) {
      updateGen5BlockChecksum(
        out,
        view,
        infoOff,
        infoLen,
        `Gen 5 Box ${b + 1}`,
        0x00400 + b * 0x1000,
        0x0ff0,
        1 + b,
        checksums,
      );
    }

    if (inventoryTouched) {
      updateGen5BlockChecksum(
        out,
        view,
        infoOff,
        infoLen,
        "Gen 5 Inventory",
        GEN5_INVENTORY_OFFSET,
        gen5Layout.inventoryLength,
        25,
        checksums,
      );
    }

    if (partyTouched) {
      updateGen5BlockChecksum(
        out,
        view,
        infoOff,
        infoLen,
        "Gen 5 Party",
        GEN5_PARTY_OFFSET,
        GEN5_PARTY_LEN,
        26,
        checksums,
      );
    }

    if (trainerTouched) {
      updateGen5BlockChecksum(
        out,
        view,
        infoOff,
        infoLen,
        "Gen 5 Trainer Data",
        GEN5_TRAINER_OFFSET,
        gen5Layout.trainerLength,
        27,
        checksums,
      );
    }

    if (miscTouched && miscBefore.length !== null) {
      updateGen5BlockChecksum(
        out,
        view,
        infoOff,
        infoLen,
        "Gen 5 Misc / Badges",
        miscBefore.offset,
        miscBefore.length,
        miscBefore.mirrorIndex,
        checksums,
      );
    }

    // Finally recompute the Checksum Info Block CRC itself if any block was updated
    if (checksums.length > 0) {
      const infoCrcOff = gen5ChecksumTableCrcOffset(gen5Layout);
      const beforeInfoCrc = view.getUint16(infoCrcOff, true);
      const afterInfoCrc = crc16Ccitt(out, infoOff, infoLen);
      view.setUint16(infoCrcOff, afterInfoCrc, true);
      checksums.push({
        block: "Gen 5 Checksum Info Table",
        before: toHex16(beforeInfoCrc),
        after: toHex16(afterInfoCrc),
      });
    }

    return { payload: out, checksums, identityRemap };
  }

  throw new SaveParseError(
    `patchGen45Save only supports Generation 4 and 5 saves (received Gen ${parsed.generation}).`,
  );
}
