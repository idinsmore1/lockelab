import type { BaseStats } from "../../types/bundle";
import {
  crc16Ccitt,
  crc16Invert,
  cryptGen45Words,
  decryptPk6789,
  readEvs6,
  readPk6789Mon,
  sumUint16Words,
  unpackIvWord,
  unshuffleBlocks,
} from "./crypto";
import {
  adjustPidForShinyOnly,
  computeGen3PlusPartyStats,
  resolvePartyBaseStats,
  encodeGen67String,
  expForLevel,
  getItemIdToSlugMap,
  isPidShiny,
  makeSlotKey,
  packIvWord,
  toHex16,
} from "./editorHelpers";
import type {
  EditableSavePokemon,
  PokemonSaveEdit,
  PokemonSlotTarget,
  SaveBagItemEntry,
  SaveBagSnapshot,
  SaveChecksumChange,
  SaveEditorSnapshot,
  SaveEditPatch,
  SaveTrainerSnapshot,
  SaveWriteContext,
} from "./editorTypes";
import {
  GEN6_ORAS_SIZE,
  GEN6_XY_SIZE,
  GEN7_SM_SIZE,
  GEN7_USUM_SIZE,
} from "./gen67";
import { decodeGen5String, levelFromExp } from "./tables/text";
import { SaveParseError, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

const PK67_STORED_SIZE = 0xe8;
const PK67_PARTY_SIZE = 0x104;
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

interface BlockSpec {
  id: number;
  offset: number;
  length: number;
}

interface Gen67Layout {
  generation: 6 | 7;
  variant: "xy" | "oras" | "sm" | "usum";
  fileSize: number;
  maxSpeciesId: number;
  boxCount: number;
  statusOtOffset: number;
  myStatus: BlockSpec;
  party: BlockSpec;
  misc: BlockSpec;
  boxLayout: BlockSpec;
  boxData: BlockSpec;
  /**
   * MyItem (bag) block. Gen 6: block 1 @ 0x400 (XY len 0xB88, ORAS len 0xB90) — block 0 is Puff.
   * Gen 7: block 0 @ 0x0 (length taken from the verified BEEF descriptor).
   * Source: PKHeX SaveBlockAccessor6XY / 6AO / 7SM / 7USUM.
   */
  items: BlockSpec;
  /**
   * Byte ranges (relative to the items block) whose stacks may be edited. Gen 6 limits this to the
   * Items / Medicine / Berries pouches (PKHeX PlayerBag6XY / PlayerBag6AO, max 999); Key Items and
   * TMs/HMs (max 1) are not offered. null = scan the whole block (Gen 7 legacy behaviour).
   */
  editableItemRanges: ReadonlyArray<readonly [number, number]> | null;
}

const GEN67_LAYOUTS: readonly Gen67Layout[] = [
  {
    generation: 6,
    variant: "xy",
    fileSize: GEN6_XY_SIZE,
    maxSpeciesId: 721,
    boxCount: 31,
    statusOtOffset: 0x48,
    misc: { id: 11, offset: 0x04200, length: 0x00140 },
    boxLayout: { id: 12, offset: 0x04400, length: 0x00440 },
    myStatus: { id: 17, offset: 0x14000, length: 0x00170 },
    party: { id: 18, offset: 0x14200, length: 0x0061c },
    boxData: { id: 53, offset: 0x22600, length: 0x34ad0 },
    items: { id: 1, offset: 0x00400, length: 0x00b88 },
    editableItemRanges: [[0x000, 0x640], [0x968, 0xa68], [0xa68, 0xb88]],
  },
  {
    generation: 6,
    variant: "oras",
    fileSize: GEN6_ORAS_SIZE,
    maxSpeciesId: 721,
    boxCount: 31,
    statusOtOffset: 0x48,
    misc: { id: 11, offset: 0x04200, length: 0x00130 },
    boxLayout: { id: 12, offset: 0x04400, length: 0x00440 },
    myStatus: { id: 17, offset: 0x14000, length: 0x00170 },
    party: { id: 18, offset: 0x14200, length: 0x0061c },
    boxData: { id: 56, offset: 0x33000, length: 0x34ad0 },
    items: { id: 1, offset: 0x00400, length: 0x00b90 },
    editableItemRanges: [[0x000, 0x640], [0x970, 0xa70], [0xa70, 0xb90]],
  },
  {
    generation: 7,
    variant: "sm",
    fileSize: GEN7_SM_SIZE,
    maxSpeciesId: 802,
    boxCount: 32,
    statusOtOffset: 0x38,
    myStatus: { id: 3, offset: 0x01200, length: 0x000c0 },
    party: { id: 4, offset: 0x01400, length: 0x0061c },
    misc: { id: 9, offset: 0x04000, length: 0x00200 },
    boxLayout: { id: 13, offset: 0x04800, length: 0x005e6 },
    boxData: { id: 14, offset: 0x04e00, length: 0x36600 },
    items: { id: 0, offset: 0x00000, length: 0x00de0 },
    editableItemRanges: null,
  },
  {
    generation: 7,
    variant: "usum",
    fileSize: GEN7_USUM_SIZE,
    maxSpeciesId: 807,
    boxCount: 32,
    statusOtOffset: 0x38,
    myStatus: { id: 3, offset: 0x01400, length: 0x000c0 },
    party: { id: 4, offset: 0x01600, length: 0x0061c },
    misc: { id: 9, offset: 0x04400, length: 0x001fc },
    boxLayout: { id: 13, offset: 0x04c00, length: 0x005e6 },
    boxData: { id: 14, offset: 0x05200, length: 0x36600 },
    items: { id: 0, offset: 0x00000, length: 0x00e28 },
    editableItemRanges: null,
  },
];

function blockDescriptorOffset(layout: Gen67Layout, blockId: number): number {
  return layout.fileSize - 0x200 + 0x14 + blockId * 8;
}

function computeBlockCrc(bytes: Uint8Array, layout: Gen67Layout, block: BlockSpec): number {
  return layout.generation === 6
    ? crc16Ccitt(bytes, block.offset, block.length)
    : crc16Invert(bytes, block.offset, block.length);
}

function validateExactBlockCrc(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen67Layout,
  block: BlockSpec,
): boolean {
  const crcOff = blockDescriptorOffset(layout, block.id) + 6;
  if (crcOff + 2 > bytes.length || block.offset + block.length > bytes.length) return false;
  return view.getUint16(crcOff, true) === computeBlockCrc(bytes, layout, block);
}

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

function inspectBagItemsBlock(
  bytes: Uint8Array,
  view: DataView,
  layout: Gen67Layout,
): { spec: BlockSpec | null; snapshot: SaveBagSnapshot } {
  const spec = resolveItemsBlockSpec(bytes, view, layout);
  if (!spec) {
    return {
      spec: null,
      snapshot: {
        supported: false,
        reason: `Bag block (Block ${layout.items.id}) descriptor or checksum was not verified in this save buffer.`,
        pockets: [],
      },
    };
  }

  const itemSlugs = getItemIdToSlugMap(layout.generation);
  const maxItemId = layout.generation === 6 ? 800 : 960;
  const existingItems: SaveBagItemEntry[] = [];
  const ranges = layout.editableItemRanges ?? [[0, spec.length] as const];

  for (const [rangeStart, rangeEnd] of ranges) {
    for (let rel = rangeStart; rel <= Math.min(rangeEnd, spec.length) - 4; rel += 4) {
      const pos = spec.offset + rel;
      let itemId = 0;
      let count = 0;
      if (layout.generation === 6) {
        itemId = view.getUint16(pos, true);
        count = view.getUint16(pos + 2, true);
      } else {
        const word = view.getUint32(pos, true);
        itemId = word & 0x3ff;
        count = (word >>> 10) & 0x3ff;
      }

      if (itemId > 0 && itemId <= maxItemId && count > 0 && count <= 999) {
        existingItems.push({
          itemId,
          slug: itemSlugs[itemId] ?? null,
          count,
          // Slot index is relative to the start of the items block.
          slotIndex: rel >>> 2,
        });
      }
    }
  }

  return {
    spec,
    snapshot: {
      supported: true,
      pockets: [
        {
          id: "bag",
          label: "Bag Inventory (Existing Stacks)",
          capacity: existingItems.length,
          maxQty: 999,
          canInsertNew: false,
          items: existingItems,
        },
      ],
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
    const badgeByte = bytes[layout.misc.offset + 0x0c];
    badges = Array.from({ length: 8 }, (_, i) => ((badgeByte >>> i) & 1) === 1);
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
  const parts = slotKey.split(":");
  if (parts[0] === "party" && parts.length === 2) {
    const partySlot = Number(parts[1]);
    if (
      !Number.isInteger(partySlot) ||
      partySlot < 0 ||
      partySlot >= MAX_PARTY_SLOTS
    ) {
      throw new SaveParseError(`Invalid party slot key: ${slotKey}`);
    }
    return { isParty: true, partySlot };
  }
  if (parts[0] === "box" && parts.length === 3) {
    const boxIndex = Number(parts[1]);
    const boxSlot = Number(parts[2]);
    if (
      !Number.isInteger(boxIndex) ||
      !Number.isInteger(boxSlot) ||
      boxIndex < 0 ||
      boxIndex >= layout.boxCount ||
      boxSlot < 0 ||
      boxSlot >= BOX_SLOTS
    ) {
      throw new SaveParseError(`Invalid PC box slot key: ${slotKey}`);
    }
    return { isParty: false, boxIndex, boxSlot };
  }
  throw new SaveParseError(`Unrecognized Pokémon slot key: ${slotKey}`);
}

function sameSlot(a: PokemonSlotTarget, b: PokemonSlotTarget): boolean {
  if (a.isParty && b.isParty) return a.partySlot === b.partySlot;
  if (!a.isParty && !b.isParty) {
    return a.boxIndex === b.boxIndex && a.boxSlot === b.boxSlot;
  }
  return false;
}

function boxSlotByteOffset(layout: Gen67Layout, boxIndex: number, boxSlot: number): number {
  return layout.boxData.offset + (boxIndex * BOX_SLOTS + boxSlot) * PK67_STORED_SIZE;
}

function patchPk67Struct(
  encryptedInput: Uint8Array,
  wasParty: boolean,
  targetIsParty: boolean,
  edit: PokemonSaveEdit,
  layout: Gen67Layout,
  ctx?: SaveWriteContext,
): Uint8Array {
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
  if (speciesId < 1 || speciesId > layout.maxSpeciesId) {
    throw new SaveParseError(`Invalid PK6/PK7 species ID (${speciesId}).`);
  }
  if (edit.speciesId !== undefined) {
    const nextSpecies = Math.max(1, Math.min(layout.maxSpeciesId, Math.round(edit.speciesId)));
    if (nextSpecies !== speciesId) {
      speciesId = nextSpecies;
      monView.setUint16(aOff + 0x00, speciesId, true);
    }
  }
  const otid = monView.getUint32(aOff + 0x04, true);
  const growthRate = ctx?.growthRateByNationalId?.[speciesId] ?? "medium";

  if (edit.heldItemId !== undefined) {
    const clampedItem = Math.max(0, Math.min(0xffff, Math.round(edit.heldItemId)));
    monView.setUint16(aOff + 0x02, clampedItem, true);
  }

  if (edit.exp !== undefined) {
    const clampedExp = Math.max(0, Math.floor(edit.exp)) >>> 0;
    monView.setUint32(aOff + 0x08, clampedExp, true);
  } else if (edit.level !== undefined) {
    const clampedLv = Math.max(1, Math.min(100, Math.round(edit.level)));
    const newExp = expForLevel(clampedLv, growthRate) >>> 0;
    monView.setUint32(aOff + 0x08, newExp, true);
  }

  if (edit.abilityId != null && edit.abilityId > 0) {
    monView.setUint8(aOff + 0x0c, edit.abilityId & 0xff);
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

  if (edit.moveIds !== undefined) {
    const filteredMoves = edit.moveIds
      .map((m) => Math.max(0, Math.min(0xffff, Math.round(m))))
      .filter((m) => m > 0)
      .slice(0, 4);

    for (let i = 0; i < 4; i += 1) {
      const prevMove = monView.getUint16(bOff + 0x1a + i * 2, true);
      const nextMove = filteredMoves[i] ?? 0;
      monView.setUint16(bOff + 0x1a + i * 2, nextMove, true);
      if (nextMove === 0) {
        monView.setUint8(bOff + 0x22 + i, 0);
        monView.setUint8(bOff + 0x26 + i, 0);
      } else if (nextMove !== prevMove) {
        const defaultPp = Math.max(1, Math.min(255, ctx?.movePpById?.[nextMove] ?? 20));
        monView.setUint8(bOff + 0x22 + i, defaultPp);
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

    // PK6/PK7 form index: byte 0x1D bits 3-7 (block A +0x15). Alternate forms must use their own
    // base stats; if those are unknown, keep the stored party stats instead of writing wrong ones.
    const formIndex = (monView.getUint8(aOff + 0x15) >>> 3) & 0x1f;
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
      let nextCurHp: number;
      if (!wasParty || prevMaxHp === 0) {
        nextCurHp = stats.maxHp;
      } else if (prevCurHp === 0) {
        nextCurHp = 0;
      } else if (prevCurHp >= prevMaxHp) {
        nextCurHp = stats.maxHp;
      } else {
        const hpDelta = Math.max(0, stats.maxHp - prevMaxHp);
        nextCurHp = Math.min(stats.maxHp, Math.max(1, prevCurHp + hpDelta));
      }

      monView.setUint16(0xf0, nextCurHp, true);
      monView.setUint16(0xf2, stats.maxHp, true);
      monView.setUint16(0xf4, stats.attack, true);
      monView.setUint16(0xf6, stats.defense, true);
      monView.setUint16(0xf8, stats.speed, true);
      monView.setUint16(0xfa, stats.spAtk, true);
      monView.setUint16(0xfc, stats.spDef, true);
    }
  }

  const newMonCrc = sumUint16Words(monView, 0x08, PK67_ENCRYPTED_BODY_LEN);
  monView.setUint16(0x06, newMonCrc, true);

  cryptGen45Words(monView, 0x08, PK67_ENCRYPTED_BODY_LEN, ec);
  if (targetIsParty) {
    cryptGen45Words(monView, PK67_STORED_SIZE, PK67_PARTY_TAIL_LEN, ec);
  }

  return monBytes;
}

export function patchGen67Save(
  payload: Uint8Array,
  parsed: ParsedSaveFile,
  patch: SaveEditPatch,
  ctx?: SaveWriteContext,
): {
  payload: Uint8Array;
  checksums: SaveChecksumChange[];
  identityRemap: Record<string, string>;
} {
  const layout = requireGen67Layout(payload);
  if (parsed.generation !== layout.generation) {
    throw new SaveParseError(
      `Generation mismatch between parsed save (Gen ${parsed.generation}) and payload layout (Gen ${layout.generation}).`,
    );
  }

  const out = payload.slice();
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const checksums: SaveChecksumChange[] = [];
  const identityRemap: Record<string, string> = {};

  let partyTouched = false;
  let boxDataTouched = false;
  let myStatusTouched = false;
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
  const pokemonEntries = Object.entries(patch.pokemonEdits ?? {});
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

  // 2. Bag Edits (MyItem block in-place stack count updates)
  if (patch.bagEdits && patch.bagEdits.length > 0) {
    const { spec: itemsSpec, snapshot: bagSnapshot } = inspectBagItemsBlock(out, view, layout);
    if (!itemsSpec || !bagSnapshot.supported) {
      throw new SaveParseError(
        `Cannot edit Gen 6/7 bag inventory: Block ${layout.items.id} (MyItem) checksum or descriptor could not be verified.`,
      );
    }
    const existingItems = bagSnapshot.pockets[0]?.items ?? [];
    for (const edit of patch.bagEdits) {
      if (edit.pocketId && edit.pocketId !== "bag") continue;
      const newCount = Math.max(1, Math.min(999, Math.round(edit.count)));
      const matchingSlots = existingItems.filter((entry) => entry.itemId === edit.itemId);
      for (const slot of matchingSlots) {
        const pos = itemsSpec.offset + slot.slotIndex * 4;
        if (layout.generation === 6) {
          view.setUint16(pos + 2, newCount, true);
        } else {
          const oldWord = view.getUint32(pos, true);
          const nextWord =
            ((oldWord & 0xfff00000) | ((newCount & 0x3ff) << 10) | (edit.itemId & 0x3ff)) >>> 0;
          view.setUint32(pos, nextWord, true);
        }
        itemsTouched = true;
      }
    }
    if (itemsTouched) {
      updateBlockCrc(out, view, layout, itemsSpec, `Block ${itemsSpec.id} (MyItem)`, checksums);
    }
  }

  // 3. Trainer & Badges Edits
  if (patch.trainerEdit) {
    const { trainerEdit } = patch;
    if (trainerEdit.name !== undefined) {
      encodeGen67String(
        view,
        layout.myStatus.offset + layout.statusOtOffset,
        trainerEdit.name,
        MAX_GEN67_NAME_WORDS,
      );
      myStatusTouched = true;
    }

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
        let mask = out[layout.misc.offset + 0x0c];
        const len = Math.min(8, trainerEdit.badges.length);
        for (let i = 0; i < len; i += 1) {
          if (trainerEdit.badges[i]) mask |= 1 << i;
          else mask &= ~(1 << i);
        }
        out[layout.misc.offset + 0x0c] = mask & 0xff;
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

  // 4. Update BEEF CRCs for all modified blocks
  if (myStatusTouched) {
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
    checksums,
    identityRemap,
  };
}
