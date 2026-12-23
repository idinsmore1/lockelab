import { validateHeldItem } from "./itemRules";
import type { StatSpread } from "../../types/bundle";
import {
  BLOCK_SHUFFLE_ORDERS,
  makeSaveIdentity,
  sumUint16Words,
  unpackIvWord,
  unshuffleBlocks,
} from "./crypto";
import {
  aggregateBagItems,
  applySingleStackDuplicateGuards,
  collectRequestedBagTotals,
  computeGen3PlusPartyStats,
  encodeGen3String,
  encodeTrainerName,
  expForLevel,
  findSingleStackDuplicateReason,
  getBagPocketStackRule,
  getItemIdToSlugMap,
  isPidShiny,
  makeSlotKey,
  NATIONAL_ID_TO_GEN3_SPECIES,
  packIvWord,
  parseSlotKey as parseGenericSlotKey,
  rebuildPocketSlots,
  reconcileEditedCurrentHp,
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
  SaveEditorSnapshot,
  SaveEditPatch,
  SaveTrainerSnapshot,
  SaveWriteContext,
} from "./editorTypes";
import {
  assembleGen3PcBuffer,
  assembleRadicalRedPcStream,
  cfruSaveBlock1ByteOffset,
  computeGen3SectionChecksum,
  detectGen3Variant,
  GEN3_BOX_COUNT,
  GEN3_BOX_SLOTS,
  gen3LargeBlockByteOffset,
  isEmptyGen3PokemonSlot,
  isRadicalRedGen3Save,
  isRunAndBunGen3Slot,
  readCfruGen3Slot,
  readGen3Slot as readRawGen3Slot,
  SECTION_DATA_LENGTHS,
  SECTIONS_PER_SLOT,
  SLOT_SIZE,
} from "./gen3";
import {
  RADICAL_RED_BADGE_FLAG,
  RADICAL_RED_BOX_SLOTS,
  RADICAL_RED_FLAGS_OFFSET,
  RADICAL_RED_MONEY_OFFSET,
  RADICAL_RED_PARTY_START_OFFSET,
  RADICAL_RED_PC_RECORD_SIZE,
  RADICAL_RED_SEC_KEY_OFFSET,
} from "./tables/radicalRed";
import { GEN3_SPECIES_TO_NATIONAL_ID } from "./tables/idTables";
import { levelFromExp } from "./tables/text";
import { SaveParseError, type ParsedSaveFile, type ParsedSavePokemon } from "./types";

type Gen3Variant = "rs" | "emerald" | "frlg";

function gen3StackRuleVariant(variant: Gen3Variant): BagStackRuleVariant {
  if (variant === "rs") return "gen3-rs";
  if (variant === "emerald") return "gen3-emerald";
  return "gen3-frlg";
}

interface Gen3PocketDef {
  id: string;
  label: string;
  offset: number;
  capacity: number;
}

interface Gen3VariantConfig {
  partyCount: number;
  partyData: number;
  moneyOffset: number;
  coinsOffset: number;
  flags: number;
  badgeFlag: number;
  pockets: readonly Gen3PocketDef[];
}

const VARIANT_CONFIG: Record<Gen3Variant, Gen3VariantConfig> = {
  rs: {
    partyCount: 0x0234,
    partyData: 0x0238,
    moneyOffset: 0x0490,
    coinsOffset: 0x0494,
    flags: 0x1220,
    badgeFlag: 0x807,
    pockets: [
      { id: "items", label: "Items", offset: 0x0560, capacity: 20 },
      { id: "balls", label: "Poké Balls", offset: 0x0600, capacity: 16 },
      { id: "tms", label: "TMs & HMs", offset: 0x0640, capacity: 64 },
      { id: "berries", label: "Berries", offset: 0x0740, capacity: 46 },
    ],
  },
  emerald: {
    partyCount: 0x0234,
    partyData: 0x0238,
    moneyOffset: 0x0490,
    coinsOffset: 0x0494,
    flags: 0x1270,
    badgeFlag: 0x867,
    pockets: [
      { id: "items", label: "Items", offset: 0x0560, capacity: 30 },
      { id: "balls", label: "Poké Balls", offset: 0x0650, capacity: 16 },
      { id: "tms", label: "TMs & HMs", offset: 0x0690, capacity: 64 },
      { id: "berries", label: "Berries", offset: 0x0790, capacity: 46 },
    ],
  },
  frlg: {
    partyCount: 0x0034,
    partyData: 0x0038,
    moneyOffset: 0x0290,
    coinsOffset: 0x0294,
    flags: 0x0ee0,
    badgeFlag: 0x820,
    pockets: [
      { id: "items", label: "Items", offset: 0x0310, capacity: 42 },
      { id: "balls", label: "Poké Balls", offset: 0x0430, capacity: 13 },
      { id: "tms", label: "TMs & HMs", offset: 0x0464, capacity: 58 },
      { id: "berries", label: "Berries", offset: 0x054c, capacity: 43 },
    ],
  },
};

const RUN_AND_BUN_INSPECT_CONFIG: Gen3VariantConfig = {
  partyCount: 0x0234,
  partyData: 0x0238,
  moneyOffset: 0x0490,
  coinsOffset: 0x0494,
  flags: 0x1614,
  badgeFlag: 0x867,
  pockets: [],
};

interface Gen3SlotInfo {
  slotName: "Slot A" | "Slot B";
  slotOffset: number;
  saveIndex: number;
  sections: Map<number, number>;
}

interface ResolvedGen3Layout {
  slot: Gen3SlotInfo;
  variant: Gen3Variant;
  isRunAndBun: boolean;
  cfg: Gen3VariantConfig;
  sec0: number;
  sec1: number;
  sec2: number;
  secKey32: number;
  secKey16: number;
}

function readGen3Slot(
  view: DataView,
  slotOffset: number,
  slotName: "Slot A" | "Slot B",
): Gen3SlotInfo | null {
  const raw = readRawGen3Slot(view, slotOffset);
  return raw ? { slotName, slotOffset, saveIndex: raw.saveIndex, sections: raw.sections } : null;
}

function resolveActiveGen3Layout(view: DataView, parsed?: ParsedSaveFile): ResolvedGen3Layout {
  const slotA = readGen3Slot(view, 0, "Slot A");
  const slotB = readGen3Slot(view, SLOT_SIZE, "Slot B");
  const activeSlot =
    slotA && slotB ? (slotB.saveIndex > slotA.saveIndex ? slotB : slotA) : (slotA ?? slotB);
  if (!activeSlot) {
    throw new SaveParseError(
      "Could not validate Gen 3 save sections. Make sure this is an in-game .sav file (not an emulator save state).",
    );
  }

  const sec0 = activeSlot.sections.get(0)!;
  const sec1 = activeSlot.sections.get(1)!;
  const sec2 = activeSlot.sections.get(2)!;
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  const isRunAndBun =
    parsed?.gameHint === "run-and-bun" || isRunAndBunGen3Slot(bytes, activeSlot.sections);
  const variant: Gen3Variant = isRunAndBun ? "emerald" : detectGen3Variant(bytes, sec0);
  const cfg = isRunAndBun ? RUN_AND_BUN_INSPECT_CONFIG : VARIANT_CONFIG[variant];

  const secKey32 = isRunAndBun
    ? view.getUint32(sec0 + 0x00a4, true)
    : variant === "rs"
      ? 0
      : variant === "emerald"
        ? view.getUint32(sec0 + 0x00ac, true)
        : view.getUint32(sec0 + 0x0f20, true);
  const secKey16 = secKey32 & 0xffff;

  return {
    slot: activeSlot,
    variant,
    isRunAndBun,
    cfg,
    sec0,
    sec1,
    sec2,
    secKey32,
    secKey16,
  };
}

function writePcBufferToSections(
  out: Uint8Array,
  sections: Map<number, number>,
  pcBuffer: Uint8Array,
): void {
  for (let s = 5, readPos = 0; s <= 13; s += 1) {
    const len = SECTION_DATA_LENGTHS[s];
    const secOff = sections.get(s)!;
    out.set(pcBuffer.subarray(readPos, readPos + len), secOff);
    readPos += len;
  }
}

function boxSlotOffset(boxIndex: number, boxSlot: number): number {
  return 4 + (boxIndex * GEN3_BOX_SLOTS + boxSlot) * 80;
}

function isBlankGen3Slot(bytes: Uint8Array, offset: number): boolean {
  return isEmptyGen3PokemonSlot(bytes, offset);
}

function inspectSingleGen3Pokemon(
  mon: ParsedSavePokemon,
  bytes: Uint8Array,
  offset: number,
  isParty: boolean,
): EditableSavePokemon {
  const structSize = isParty ? 100 : 80;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, structSize);
  const pid = view.getUint32(0x00, true);
  const otid = view.getUint32(0x04, true);
  const key = (pid ^ otid) >>> 0;

  const decView = new DataView(new ArrayBuffer(48));
  for (let i = 0; i < 48; i += 4) {
    decView.setUint32(i, (view.getUint32(0x20 + i, true) ^ key) >>> 0, true);
  }
  const [gOff, , , mOff] = unshuffleBlocks(pid % 24, 0, 12);

  return {
    ...mon,
    // Vanilla Gen 3 stores ability slot in IV32 bit 31 (PKHeX PK3.AbilityBit); Run & Bun resolves 3-slot abilityId directly.
    abilitySlot:
      mon.abilityId !== null ? mon.abilitySlot : unpackIvWord(decView.getUint32(mOff + 4, true)).abilityBit,
    slotKey: makeSlotKey(mon),
    pid,
    otid,
    shiny: isPidShiny(pid, otid, 3),
    friendship: decView.getUint8(gOff + 9),
    currentHp: isParty ? view.getUint16(0x56, true) : null,
  };
}

interface ReadGen3PocketResult {
  slots: RawBagSlotEntry[];
  readOnlyReason?: string;
}

function readRawGen3PocketSlots(
  view: DataView,
  layout: ResolvedGen3Layout,
  def: Gen3PocketDef,
): ReadGen3PocketResult | null {
  const slots: RawBagSlotEntry[] = [];
  let readOnlyReason: string | undefined;
  for (let slotIndex = 0; slotIndex < def.capacity; slotIndex += 1) {
    const slotOff = layout.sec1 + def.offset + slotIndex * 4;
    const itemId = view.getUint16(slotOff, true);
    if (itemId === 0) continue;
    const count = (view.getUint16(slotOff + 2, true) ^ layout.secKey16) & 0xffff;
    if (count > 999) return null;
    if (count === 0) {
      readOnlyReason ??= `Slot ${slotIndex + 1} holds item #${itemId} with quantity 0.`;
      continue;
    }
    slots.push({ itemId, count, slotIndex });
  }
  return readOnlyReason ? { slots, readOnlyReason } : { slots };
}

// pokefirered src/item.c AddBagItem increments existing stacks first. Inserting
// a new one also grants the container (and sets FLAG_SYS_GOT_BERRY_POUCH for
// berries). Leave story flags and key items to the game. SaveBlock1 offsets:
// include/global.h, include/constants/global.h and include/constants/items.h.
function missingContainer(view: DataView, layout: ResolvedGen3Layout, pocketId: string): string | undefined {
  if (layout.variant !== "frlg" || (pocketId !== "tms" && pocketId !== "berries")) return;
  const keyId = pocketId === "tms" ? 364 : 365;
  for (let i = 0; i < 30; i++) {
    const slot = layout.sec1 + 0x03b8 + 4 * i;
    if (view.getUint16(slot, true) !== keyId) continue;
    if ((view.getUint16(slot + 2, true) ^ layout.secKey16) >= 1) return;
    break; // CheckBagHasItem uses the first matching slot.
  }
  return pocketId === "tms"
    ? "Obtain the TM Case in-game before adding TMs or HMs."
    : "Obtain the Berry Pouch in-game before adding berries.";
}

function inspectGen3Bag(
  view: DataView,
  layout: ResolvedGen3Layout,
): SaveBagSnapshot {
  if (layout.isRunAndBun) {
    return {
      supported: false,
      reason: "Bag editing is disabled for Pokémon Run & Bun saves.",
      pockets: [],
    };
  }
  const itemSlugMap = getItemIdToSlugMap(3);
  const stackVariant = gen3StackRuleVariant(layout.variant);
  const pockets: SaveBagPocket[] = [];

  for (const def of layout.cfg.pockets) {
    const pocketRead = readRawGen3PocketSlots(view, layout, def);
    if (!pocketRead) {
      return {
        supported: false,
        reason: "Could not verify Gen 3 bag security key.",
        pockets: [],
      };
    }
    const rule = getBagPocketStackRule(stackVariant, def.id);
    const { items, pocketReadOnlyReason: dupReadOnlyReason } = applySingleStackDuplicateGuards(
      aggregateBagItems(pocketRead.slots, itemSlugMap),
      rule.allowMultiStack,
    );
    const readOnlyReason = pocketRead.readOnlyReason ?? dupReadOnlyReason;
    const insertDisabledReason = missingContainer(view, layout, def.id);
    pockets.push({
      id: def.id,
      label: def.label,
      capacity: def.capacity,
      maxQty: rule.maxQty,
      allowMultiStack: rule.allowMultiStack,
      canInsertNew: !readOnlyReason && !insertDisabledReason,
      insertDisabledReason,
      ...(readOnlyReason ? { readOnlyReason } : {}),
      items,
    });
  }

  return {
    supported: true,
    pockets,
  };
}

function inspectGen3Trainer(
  bytes: Uint8Array,
  view: DataView,
  parsed: ParsedSaveFile,
  layout: ResolvedGen3Layout,
): SaveTrainerSnapshot {
  const trainerId = view.getUint16(layout.sec0 + 0x000a, true);
  const secretId = view.getUint16(layout.sec0 + 0x000c, true);
  const rawMoney = (view.getUint32(layout.sec1 + layout.cfg.moneyOffset, true) ^ layout.secKey32) >>> 0;
  const rawCoins = (view.getUint16(layout.sec1 + layout.cfg.coinsOffset, true) ^ layout.secKey16) & 0xffff;

  const badges: boolean[] = [];
  for (let i = 0; i < 8; i += 1) {
    const flag = layout.cfg.badgeFlag + i;
    const byteIdx = gen3LargeBlockByteOffset(layout.slot.sections, layout.cfg.flags + (flag >> 3));
    const set = byteIdx !== null && ((bytes[byteIdx] >> (flag & 7)) & 1) === 1;
    badges.push(set);
  }

  return {
    name: parsed.trainerName,
    maxNameLength: 7,
    trainerId,
    secretId,
    money: rawMoney,
    maxMoney: 999999,
    coins: rawCoins,
    maxCoins: 9999,
    badges,
  };
}

export function inspectGen3Save(
  payload: Uint8Array,
  parsed: ParsedSaveFile,
): Pick<SaveEditorSnapshot, "pokemon" | "bag" | "trainer"> {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  if (parsed.gameHint === "radical-red" || isRadicalRedGen3Save(payload)) {
    const cA = readCfruGen3Slot(view, 0);
    const cB = readCfruGen3Slot(view, SLOT_SIZE);
    const active =
      cA && cB
        ? (((cB.saveIndex - cA.saveIndex) >>> 0) > 0 && ((cB.saveIndex - cA.saveIndex) >>> 0) < 0x80000000 ? cB : cA)
        : (cA ?? cB);
    if (!active) {
      throw new SaveParseError("Could not validate Radical Red v4.1 (CFRU) save sections.");
    }
    const sec0 = active.sections.get(0)!;
    const sec1 = active.sections.get(1)!;
    const pcStream = assembleRadicalRedPcStream(payload, active.sections);
    const pokemon: EditableSavePokemon[] = [];
    for (const mon of parsed.party) {
      const off = sec1 + RADICAL_RED_PARTY_START_OFFSET + (mon.partySlot ?? 0) * 100;
      const monView = new DataView(payload.buffer, payload.byteOffset + off, 100);
      const pid = monView.getUint32(0x00, true);
      const otid = monView.getUint32(0x04, true);
      pokemon.push({
        ...mon,
        slotKey: makeSlotKey(mon),
        pid,
        otid,
        shiny: isPidShiny(pid, otid, 3),
        friendship: monView.getUint8(0x29),
        currentHp: monView.getUint16(0x56, true),
      });
    }
    if (pcStream) {
      for (const mon of parsed.boxes) {
        const off = ((mon.boxIndex ?? 0) * RADICAL_RED_BOX_SLOTS + (mon.boxSlot ?? 0)) * RADICAL_RED_PC_RECORD_SIZE;
        const monView = new DataView(pcStream.buffer, pcStream.byteOffset + off, RADICAL_RED_PC_RECORD_SIZE);
        const pid = monView.getUint32(0, true);
        const otid = monView.getUint32(4, true);
        pokemon.push({
          ...mon,
          slotKey: makeSlotKey(mon),
          pid,
          otid,
          shiny: isPidShiny(pid, otid, 3),
          friendship: monView.getUint8(37),
          currentHp: null,
        });
      }
    }
    const secKey32 = view.getUint32(sec0 + RADICAL_RED_SEC_KEY_OFFSET, true);
    const money = (view.getUint32(sec1 + RADICAL_RED_MONEY_OFFSET, true) ^ secKey32) >>> 0;
    const badges: boolean[] = [];
    for (let i = 0; i < 8; i += 1) {
      const flag = RADICAL_RED_BADGE_FLAG + i;
      const byteIdx = cfruSaveBlock1ByteOffset(active.sections, RADICAL_RED_FLAGS_OFFSET + (flag >> 3));
      badges.push(byteIdx !== null && ((payload[byteIdx] >> (flag & 7)) & 1) === 1);
    }
    return {
      pokemon,
      bag: {
        supported: false,
        reason: "Bag editing is disabled for Pokémon Radical Red saves.",
        pockets: [],
      },
      trainer: {
        name: parsed.trainerName,
        maxNameLength: 7,
        trainerId: view.getUint16(sec0 + 0x000a, true),
        secretId: view.getUint16(sec0 + 0x000c, true),
        money,
        maxMoney: 999999999,
        coins: null,
        maxCoins: 0,
        badges,
      },
    };
  }
  const layout = resolveActiveGen3Layout(view, parsed);
  const pcBuffer = assembleGen3PcBuffer(payload, layout.slot.sections);

  const pokemon: EditableSavePokemon[] = [];
  for (const mon of parsed.party) {
    const partySlot = mon.partySlot ?? 0;
    const offset = layout.sec1 + layout.cfg.partyData + partySlot * 100;
    pokemon.push(inspectSingleGen3Pokemon(mon, payload, offset, true));
  }
  for (const mon of parsed.boxes) {
    const boxIndex = mon.boxIndex ?? 0;
    const boxSlot = mon.boxSlot ?? 0;
    const offset = boxSlotOffset(boxIndex, boxSlot);
    pokemon.push(inspectSingleGen3Pokemon(mon, pcBuffer, offset, false));
  }

  return {
    pokemon,
    bag: inspectGen3Bag(view, layout),
    trainer: inspectGen3Trainer(payload, view, parsed, layout),
  };
}

function parseSlotKey(slotKey: string): PokemonSlotTarget | null {
  return parseGenericSlotKey(slotKey, GEN3_BOX_COUNT, GEN3_BOX_SLOTS);
}

function clampByte(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

interface PatchedMonOutcome {
  structBytes: Uint8Array;
  speciesNationalId: number;
  level: number;
  natureIndex: number;
  ivs: StatSpread;
  evs: StatSpread;
  statsChanged: boolean;
  wasParty: boolean;
}

function patchGen3PokemonStruct(
  sourceBytes: Uint8Array,
  isParty: boolean,
  edit: PokemonSaveEdit,
  ctx: SaveWriteContext | undefined,
  identityRemap: Record<string, string>,
): PatchedMonOutcome {
  const structLen = isParty ? 100 : 80;
  const monBuf = sourceBytes.slice(0, structLen);
  const monView = new DataView(monBuf.buffer, monBuf.byteOffset, monBuf.byteLength);

  const oldPid = monView.getUint32(0x00, true);
  const otid = monView.getUint32(0x04, true);
  if (oldPid === 0 && otid === 0) {
    throw new SaveParseError("Cannot edit an empty Gen 3 Pokémon slot.");
  }

  const oldKey = (oldPid ^ otid) >>> 0;
  const decBuf = new Uint8Array(48);
  const decView = new DataView(decBuf.buffer);
  for (let i = 0; i < 48; i += 4) {
    decView.setUint32(i, (monView.getUint32(0x20 + i, true) ^ oldKey) >>> 0, true);
  }
  if (sumUint16Words(decView, 0, 48) !== monView.getUint16(0x1c, true)) {
    throw new SaveParseError("Gen 3 Pokémon substruct checksum mismatch prior to edit.");
  }

  const [oldG, oldA, oldE, oldM] = unshuffleBlocks(oldPid % 24, 0, 12);
  const blockG = decBuf.slice(oldG, oldG + 12);
  const blockA = decBuf.slice(oldA, oldA + 12);
  const blockE = decBuf.slice(oldE, oldE + 12);
  const blockM = decBuf.slice(oldM, oldM + 12);

  const gView = new DataView(blockG.buffer);
  validateHeldItem(3, gView.getUint16(2, true), edit);
  const aView = new DataView(blockA.buffer);
  const eView = new DataView(blockE.buffer);
  const mView = new DataView(blockM.buffer);

  const internalSpecies = gView.getUint16(0, true);
  if (internalSpecies === 0) {
    throw new SaveParseError("Cannot edit an empty Gen 3 Pokémon slot.");
  }
  let speciesNationalId = GEN3_SPECIES_TO_NATIONAL_ID[internalSpecies] ?? internalSpecies;
  let speciesChanged = false;
  if (edit.speciesId !== undefined) {
    const clampedNat = Math.max(1, Math.min(386, Math.round(edit.speciesId)));
    const nextInternal = NATIONAL_ID_TO_GEN3_SPECIES[clampedNat];
    if (nextInternal !== undefined && clampedNat !== speciesNationalId) {
      gView.setUint16(0, nextInternal, true);
      speciesNationalId = clampedNat;
      speciesChanged = true;
    }
  }
  const growthRate = ctx?.growthRateByNationalId?.[speciesNationalId] ?? "medium";

  const unpacked = unpackIvWord(mView.getUint32(4, true));
  let currentIvs: StatSpread = { ...unpacked.ivs };
  const isEgg = unpacked.isEgg;
  const existingBit31 = unpacked.abilityBit;

  let newPid = oldPid;
  const pidNeedsSolve =
    edit.natureIndex !== undefined || edit.shiny !== undefined || edit.abilitySlot !== undefined;

  if (pidNeedsSolve) {
    const targetNature = edit.natureIndex ?? (oldPid % 25);
    const targetShiny = edit.shiny ?? isPidShiny(oldPid, otid, 3);
    const targetGen3AbilitySlot: 0 | 1 =
      edit.abilitySlot !== undefined && edit.abilitySlot !== null
        ? edit.abilitySlot
        : ((oldPid & 1) as 0 | 1);
    newPid = solvePidForNatureAndShiny({
      currentPid: oldPid,
      otid,
      targetNature,
      targetShiny,
      gen: 3,
      targetGen3AbilitySlot,
    });
    if (newPid !== oldPid) {
      identityRemap[makeSaveIdentity(3, oldPid, otid)] = makeSaveIdentity(3, newPid, otid);
    }
  }

  if (edit.nickname !== undefined) {
    monBuf.set(encodeGen3String(edit.nickname, 10), 0x08);
  }

  if (edit.heldItemId !== undefined) {
    gView.setUint16(2, Math.max(0, Math.min(0xffff, Math.round(edit.heldItemId))), true);
  }

  let expChanged = false;
  let explicitLevel: number | undefined;
  if (edit.exp !== undefined) {
    const clampedExp = Math.max(0, Math.floor(edit.exp)) >>> 0;
    gView.setUint32(4, clampedExp, true);
    expChanged = true;
    if (edit.level !== undefined) {
      explicitLevel = clampByte(edit.level, 1, 100);
    }
  } else if (edit.level !== undefined) {
    explicitLevel = clampByte(edit.level, 1, 100);
    gView.setUint32(4, expForLevel(explicitLevel, growthRate) >>> 0, true);
    expChanged = true;
  }

  if (edit.friendship !== undefined) {
    gView.setUint8(9, clampByte(edit.friendship, 0, 255));
  }

  if (edit.moveIds !== undefined) {
    const ppBonuses = gView.getUint8(8);
    for (let m = 0; m < 4; m += 1) {
      const rawMove = edit.moveIds[m] ?? 0;
      const moveId = rawMove > 0 ? Math.min(0xffff, Math.round(rawMove)) : 0;
      aView.setUint16(m * 2, moveId, true);
      if (moveId === 0) {
        aView.setUint8(8 + m, 0);
      } else {
        const basePp = ctx?.movePpById?.[moveId] ?? 20;
        const ppUpCount = (ppBonuses >>> (m * 2)) & 0x3;
        const maxPp = basePp + Math.floor((basePp * ppUpCount) / 5);
        aView.setUint8(8 + m, clampByte(maxPp, 0, 255));
      }
    }
  }

  let evsChanged = false;
  if (edit.evs !== undefined) {
    eView.setUint8(0, clampByte(edit.evs.hp, 0, 255));
    eView.setUint8(1, clampByte(edit.evs.attack, 0, 255));
    eView.setUint8(2, clampByte(edit.evs.defense, 0, 255));
    eView.setUint8(3, clampByte(edit.evs.speed, 0, 255));
    eView.setUint8(4, clampByte(edit.evs.sp_atk, 0, 255));
    eView.setUint8(5, clampByte(edit.evs.sp_def, 0, 255));
    evsChanged = true;
  }
  const currentEvs: StatSpread = {
    hp: eView.getUint8(0),
    attack: eView.getUint8(1),
    defense: eView.getUint8(2),
    speed: eView.getUint8(3),
    sp_atk: eView.getUint8(4),
    sp_def: eView.getUint8(5),
  };

  let ivsChanged = false;
  if (edit.ivs !== undefined) {
    currentIvs = {
      hp: clampByte(edit.ivs.hp, 0, 31),
      attack: clampByte(edit.ivs.attack, 0, 31),
      defense: clampByte(edit.ivs.defense, 0, 31),
      speed: clampByte(edit.ivs.speed, 0, 31),
      sp_atk: clampByte(edit.ivs.sp_atk, 0, 31),
      sp_def: clampByte(edit.ivs.sp_def, 0, 31),
    };
    ivsChanged = true;
  }

  // Gen 3 stores the ability slot as an independent bit (IV32 bit 31, PKHeX PK3.AbilityBit); it is
  // NOT derived from the PID. Only change it when the user explicitly picks an ability slot.
  const nextBit31: 0 | 1 =
    edit.abilitySlot === 0 || edit.abilitySlot === 1 ? edit.abilitySlot : existingBit31;
  if (ivsChanged || pidNeedsSolve || nextBit31 !== existingBit31) {
    mView.setUint32(4, packIvWord(currentIvs, isEgg, nextBit31), true);
  }

  const logicalBlocks = [blockG, blockA, blockE, blockM] as const;
  const plainBuf = new Uint8Array(48);
  const order = BLOCK_SHUFFLE_ORDERS[newPid % 24];
  for (let physIdx = 0; physIdx < 4; physIdx += 1) {
    const logicalIdx = order[physIdx];
    plainBuf.set(logicalBlocks[logicalIdx], physIdx * 12);
  }

  const plainView = new DataView(plainBuf.buffer);
  const checksum = sumUint16Words(plainView, 0, 48);
  monView.setUint32(0x00, newPid, true);
  monView.setUint16(0x1c, checksum, true);

  const newKey = (newPid ^ otid) >>> 0;
  for (let i = 0; i < 48; i += 4) {
    monView.setUint32(0x20 + i, (plainView.getUint32(i, true) ^ newKey) >>> 0, true);
  }

  const updatedExp = gView.getUint32(4, true);
  const existingPartyLevel = isParty ? monView.getUint8(0x54) : 0;
  const resolvedLevel =
    explicitLevel ??
    (expChanged || !isParty || existingPartyLevel < 1 || existingPartyLevel > 100
      ? levelFromExp(updatedExp, growthRate)
      : existingPartyLevel);

  const natureChanged = (newPid % 25) !== (oldPid % 25);
  const statsChanged = speciesChanged || expChanged || ivsChanged || evsChanged || natureChanged;

  return {
    structBytes: monBuf,
    speciesNationalId,
    level: resolvedLevel,
    natureIndex: newPid % 25,
    ivs: currentIvs,
    evs: currentEvs,
    statsChanged,
    wasParty: isParty,
  };
}

/**
 * Gen 3 has no form field: Deoxys's forme (and so its stats) is fixed by the cartridge —
 * Normal in Ruby/Sapphire, Attack in FireRed, Defense in LeafGreen, Speed in Emerald.
 * FireRed and LeafGreen saves are indistinguishable, so that case relies on the run's base game.
 */
const GEN3_DEOXYS_BASE_STATS = {
  normal: { hp: 50, attack: 150, defense: 50, sp_atk: 150, sp_def: 50, speed: 150, bst: 600 },
  attack: { hp: 50, attack: 180, defense: 20, sp_atk: 180, sp_def: 20, speed: 150, bst: 600 },
  defense: { hp: 50, attack: 70, defense: 160, sp_atk: 70, sp_def: 160, speed: 90, bst: 600 },
  speed: { hp: 50, attack: 95, defense: 90, sp_atk: 95, sp_def: 90, speed: 180, bst: 600 },
} as const;

function gen3DeoxysBaseStats(variant: Gen3Variant, ctx: SaveWriteContext | undefined) {
  if (variant === "rs") return GEN3_DEOXYS_BASE_STATS.normal;
  if (variant === "emerald") return GEN3_DEOXYS_BASE_STATS.speed;
  if (ctx?.baseVersion === "firered") return GEN3_DEOXYS_BASE_STATS.attack;
  if (ctx?.baseVersion === "leafgreen") return GEN3_DEOXYS_BASE_STATS.defense;
  return null;
}

function finalizePartyMonBytes(
  outcome: PatchedMonOutcome,
  ctx: SaveWriteContext | undefined,
  variant: Gen3Variant,
): Uint8Array {
  const partyBuf = new Uint8Array(100);
  partyBuf.set(outcome.structBytes.subarray(0, outcome.wasParty ? 100 : 80), 0);
  const pView = new DataView(partyBuf.buffer);

  if (!outcome.wasParty) {
    pView.setUint32(0x50, 0, true); // status = healthy
    pView.setUint8(0x54, outcome.level);
    pView.setUint8(0x55, 0xff); // pokerus remaining
  } else if (outcome.statsChanged) {
    pView.setUint8(0x54, outcome.level);
  }

  if (!outcome.wasParty || outcome.statsChanged) {
    const oldCurHp = outcome.wasParty ? pView.getUint16(0x56, true) : 0;
    const oldMaxHp = outcome.wasParty ? pView.getUint16(0x58, true) : 0;
    const isDeoxys = outcome.speciesNationalId === 386;
    const deoxysStats = isDeoxys ? gen3DeoxysBaseStats(variant, ctx) : null;
    if (isDeoxys && !deoxysStats) {
      // FireRed vs LeafGreen unknown: never write stats for the wrong forme.
      if (!outcome.wasParty) {
        throw new SaveParseError(
          "Cannot move Deoxys into the party: its forme depends on whether this is FireRed or LeafGreen, which could not be determined. Move it in-game instead.",
        );
      }
      return partyBuf;
    }
    const baseStats = deoxysStats ?? ctx?.baseStatsByNationalId?.[outcome.speciesNationalId];
    const computed = computeGen3PlusPartyStats(
      baseStats,
      outcome.ivs,
      outcome.evs,
      outcome.level,
      outcome.natureIndex,
      outcome.speciesNationalId,
    );

    if (computed) {
      const nextCurHp = reconcileEditedCurrentHp(oldCurHp, oldMaxHp, computed.maxHp, outcome.wasParty);
      pView.setUint16(0x56, nextCurHp, true);
      pView.setUint16(0x58, computed.maxHp, true);
      pView.setUint16(0x5a, computed.attack, true);
      pView.setUint16(0x5c, computed.defense, true);
      pView.setUint16(0x5e, computed.speed, true);
      pView.setUint16(0x60, computed.spAtk, true);
      pView.setUint16(0x62, computed.spDef, true);
    } else if (!outcome.wasParty) {
      // Fallback stat approximation if no GameBundle base stats context was supplied
      const fallbackHp = Math.max(1, Math.floor((2 * 60 * outcome.level) / 100) + outcome.level + 10);
      const fallbackStat = Math.max(1, Math.floor((2 * 60 * outcome.level) / 100) + 5);
      pView.setUint16(0x56, fallbackHp, true);
      pView.setUint16(0x58, fallbackHp, true);
      pView.setUint16(0x5a, fallbackStat, true);
      pView.setUint16(0x5c, fallbackStat, true);
      pView.setUint16(0x5e, fallbackStat, true);
      pView.setUint16(0x60, fallbackStat, true);
      pView.setUint16(0x62, fallbackStat, true);
    }
  }

  return partyBuf;
}

function validateBoxTarget(target: Extract<PokemonSlotTarget, { isParty: false }>): void {
  if (
    !Number.isInteger(target.boxIndex) ||
    target.boxIndex < 0 ||
    target.boxIndex >= GEN3_BOX_COUNT ||
    !Number.isInteger(target.boxSlot) ||
    target.boxSlot < 0 ||
    target.boxSlot >= GEN3_BOX_SLOTS
  ) {
    throw new SaveParseError(
      `Invalid Gen 3 PC box target (${target.boxIndex}, ${target.boxSlot}).`,
    );
  }
}

function findFirstEmptyBoxSlot(
  pcBuffer: Uint8Array,
  preferredBoxIndex = 0,
): { boxIndex: number; boxSlot: number } {
  for (let offsetBox = 0; offsetBox < GEN3_BOX_COUNT; offsetBox += 1) {
    const b = (preferredBoxIndex + offsetBox) % GEN3_BOX_COUNT;
    for (let s = 0; s < GEN3_BOX_SLOTS; s += 1) {
      if (isBlankGen3Slot(pcBuffer, boxSlotOffset(b, s))) {
        return { boxIndex: b, boxSlot: s };
      }
    }
  }
  throw new SaveParseError("All Gen 3 PC box slots are full.");
}

function applyPokemonEdits(
  out: Uint8Array,
  view: DataView,
  pcBuffer: Uint8Array,
  layout: ResolvedGen3Layout,
  pokemonEdits: Record<string, PokemonSaveEdit>,
  ctx: SaveWriteContext | undefined,
  identityRemap: Record<string, string>,
): void {
  const entries = Object.entries(pokemonEdits);
  if (entries.length === 0) return;

  let partyCount = Math.min(6, view.getUint8(layout.sec1 + layout.cfg.partyCount));
  const partySlots: Uint8Array[] = [];
  for (let i = 0; i < partyCount; i += 1) {
    const off = layout.sec1 + layout.cfg.partyData + i * 100;
    partySlots.push(out.slice(off, off + 100));
  }

  // Track original party index -> current array index so multiple edits in one patch stay aligned
  const partyIndexMap = new Map<number, number>();
  for (let i = 0; i < partyCount; i += 1) partyIndexMap.set(i, i);

  for (const [slotKey, edit] of entries) {
    const loc = parseSlotKey(slotKey);
    if (!loc) {
      throw new SaveParseError(`Invalid Pokémon slot key "${slotKey}".`);
    }

    if (loc.isParty) {
      const currentPartyIdx = partyIndexMap.get(loc.partySlot);
      if (currentPartyIdx === undefined || currentPartyIdx >= partySlots.length) {
        throw new SaveParseError(`Party slot ${loc.partySlot} is out of range.`);
      }

      const outcome = patchGen3PokemonStruct(
        partySlots[currentPartyIdx],
        true,
        edit,
        ctx,
        identityRemap,
      );

      const moveTo = edit.moveTo;
      if (!moveTo || (moveTo.isParty && moveTo.partySlot === currentPartyIdx)) {
        partySlots[currentPartyIdx] = finalizePartyMonBytes(outcome, ctx, layout.variant);
      } else if (moveTo.isParty) {
        const clampedTarget = Math.max(0, Math.min(partySlots.length - 1, moveTo.partySlot));
        const updatedPartyMon = finalizePartyMonBytes(outcome, ctx, layout.variant);
        partySlots.splice(currentPartyIdx, 1);
        partySlots.splice(clampedTarget, 0, updatedPartyMon);
        // Remap remaining party indices
        for (const [origIdx, curIdx] of partyIndexMap.entries()) {
          if (origIdx === loc.partySlot) {
            partyIndexMap.set(origIdx, clampedTarget);
          } else if (currentPartyIdx < clampedTarget && curIdx > currentPartyIdx && curIdx <= clampedTarget) {
            partyIndexMap.set(origIdx, curIdx - 1);
          } else if (currentPartyIdx > clampedTarget && curIdx >= clampedTarget && curIdx < currentPartyIdx) {
            partyIndexMap.set(origIdx, curIdx + 1);
          }
        }
      } else {
        // Moving Party -> Box
        if (partySlots.length <= 1) {
          throw new SaveParseError("Cannot remove the last Pokémon from your party.");
        }
        validateBoxTarget(moveTo);
        let targetOff = boxSlotOffset(moveTo.boxIndex, moveTo.boxSlot);
        if (!isBlankGen3Slot(pcBuffer, targetOff)) {
          const fallback = findFirstEmptyBoxSlot(pcBuffer, moveTo.boxIndex);
          targetOff = boxSlotOffset(fallback.boxIndex, fallback.boxSlot);
        }
        pcBuffer.set(outcome.structBytes.subarray(0, 80), targetOff);
        partySlots.splice(currentPartyIdx, 1);
        partyIndexMap.delete(loc.partySlot);
        for (const [origIdx, curIdx] of partyIndexMap.entries()) {
          if (curIdx > currentPartyIdx) {
            partyIndexMap.set(origIdx, curIdx - 1);
          }
        }
      }
    } else {
      // Source is in PC Box
      const srcOff = boxSlotOffset(loc.boxIndex, loc.boxSlot);
      if (isBlankGen3Slot(pcBuffer, srcOff)) {
        throw new SaveParseError(
          `PC Box ${loc.boxIndex + 1} slot ${loc.boxSlot + 1} is empty.`,
        );
      }

      const outcome = patchGen3PokemonStruct(
        pcBuffer.subarray(srcOff, srcOff + 80),
        false,
        edit,
        ctx,
        identityRemap,
      );

      const moveTo = edit.moveTo;
      if (
        !moveTo ||
        (!moveTo.isParty && moveTo.boxIndex === loc.boxIndex && moveTo.boxSlot === loc.boxSlot)
      ) {
        pcBuffer.set(outcome.structBytes.subarray(0, 80), srcOff);
      } else if (!moveTo.isParty) {
        // Moving Box -> Box
        validateBoxTarget(moveTo);
        let dstOff = boxSlotOffset(moveTo.boxIndex, moveTo.boxSlot);
        if (dstOff !== srcOff && !isBlankGen3Slot(pcBuffer, dstOff)) {
          const fallback = findFirstEmptyBoxSlot(pcBuffer, moveTo.boxIndex);
          dstOff = boxSlotOffset(fallback.boxIndex, fallback.boxSlot);
        }
        pcBuffer.fill(0, srcOff, srcOff + 80);
        pcBuffer.set(outcome.structBytes.subarray(0, 80), dstOff);
      } else {
        // Moving Box -> Party
        if (partySlots.length >= 6) {
          throw new SaveParseError("Party is full (maximum 6 Pokémon).");
        }
        const newPartyMon = finalizePartyMonBytes(outcome, ctx, layout.variant);
        const insertIdx = Math.max(0, Math.min(partySlots.length, moveTo.partySlot));
        partySlots.splice(insertIdx, 0, newPartyMon);
        for (const [origIdx, curIdx] of partyIndexMap.entries()) {
          if (curIdx >= insertIdx) {
            partyIndexMap.set(origIdx, curIdx + 1);
          }
        }
        pcBuffer.fill(0, srcOff, srcOff + 80);
      }
    }
  }

  // Write partyCount and all 6 party slots (zeroing vacated trailing slots)
  partyCount = partySlots.length;
  if (partyCount < 1) {
    throw new SaveParseError("Cannot remove the last Pokémon from your party.");
  }
  view.setUint8(layout.sec1 + layout.cfg.partyCount, partyCount);
  for (let i = 0; i < 6; i += 1) {
    const slotOff = layout.sec1 + layout.cfg.partyData + i * 100;
    if (i < partyCount) {
      out.set(partySlots[i], slotOff);
    } else {
      out.fill(0, slotOff, slotOff + 100);
    }
  }
}

function applyGen3BagEdits(
  view: DataView,
  layout: ResolvedGen3Layout,
  bagEdits: NonNullable<SaveEditPatch["bagEdits"]>,
): void {
  if (bagEdits.length === 0) return;

  const editsByPocket = new Map<string, BagItemSaveEdit[]>();
  for (const edit of bagEdits) {
    if (!layout.cfg.pockets.some(p => p.id === edit.pocketId)) {
      throw new SaveParseError("Choose an editable bag pocket for this game.");
    }
    const list = editsByPocket.get(edit.pocketId);
    if (list) list.push(edit);
    else editsByPocket.set(edit.pocketId, [edit]);
  }

  for (const def of layout.cfg.pockets) {
    const pocketEdits = editsByPocket.get(def.id);
    if (!pocketEdits || pocketEdits.length === 0) continue;

    const requestedTotals = collectRequestedBagTotals(pocketEdits, 0xffff);
    if (requestedTotals.size === 0) continue;

    const pocketRead = readRawGen3PocketSlots(view, layout, def);
    if (!pocketRead) {
      throw new SaveParseError("Could not verify Gen 3 bag security key; refusing to modify bag.");
    }
    const rule = getBagPocketStackRule(gen3StackRuleVariant(layout.variant), def.id);
    const readOnlyReason =
      pocketRead.readOnlyReason ??
      findSingleStackDuplicateReason(pocketRead.slots, rule.allowMultiStack);
    if (readOnlyReason) {
      throw new SaveParseError(`Cannot edit bag pocket "${def.label}": ${readOnlyReason}`);
    }

    const { slots: nextSlots, changed } = rebuildPocketSlots(pocketRead.slots, requestedTotals, {
      pocket: { game: "gba", id: def.id },
      pocketLabel: def.label,
      capacity: def.capacity,
      maxQty: rule.maxQty,
      allowMultiStack: rule.allowMultiStack,
    });
    if (!changed) continue;

    const reason = missingContainer(view, layout, def.id);
    if (reason && nextSlots.some(next => !pocketRead.slots.some(slot => slot.itemId === next.itemId))) {
      throw new SaveParseError(reason);
    }

    // Write compacted items and zero remaining slots (still XOR-encrypted with secKey16).
    for (let i = 0; i < def.capacity; i += 1) {
      const slotOff = layout.sec1 + def.offset + i * 4;
      if (i < nextSlots.length) {
        const entry = nextSlots[i];
        view.setUint16(slotOff, entry.itemId & 0xffff, true);
        view.setUint16(slotOff + 2, ((entry.count & 0xffff) ^ layout.secKey16) & 0xffff, true);
      } else {
        view.setUint16(slotOff, 0, true);
        view.setUint16(slotOff + 2, layout.secKey16 & 0xffff, true);
      }
    }
  }
}

function applyGen3TrainerEdit(
  out: Uint8Array,
  view: DataView,
  layout: ResolvedGen3Layout,
  trainerEdit: NonNullable<SaveEditPatch["trainerEdit"]>,
): void {
  if (trainerEdit.money !== undefined) {
    const clampedMoney = Math.max(0, Math.min(999999, Math.floor(trainerEdit.money))) >>> 0;
    view.setUint32(
      layout.sec1 + layout.cfg.moneyOffset,
      (clampedMoney ^ layout.secKey32) >>> 0,
      true,
    );
  }

  if (trainerEdit.coins !== undefined) {
    const clampedCoins = Math.max(0, Math.min(9999, Math.floor(trainerEdit.coins))) & 0xffff;
    view.setUint16(
      layout.sec1 + layout.cfg.coinsOffset,
      (clampedCoins ^ layout.secKey16) & 0xffff,
      true,
    );
  }

  if (trainerEdit.badges !== undefined) {
    for (let i = 0; i < 8 && i < trainerEdit.badges.length; i += 1) {
      const flag = layout.cfg.badgeFlag + i;
      const byteIdx = gen3LargeBlockByteOffset(layout.slot.sections, layout.cfg.flags + (flag >> 3));
      if (byteIdx === null) continue;
      const mask = 1 << (flag & 7);
      if (trainerEdit.badges[i]) {
        out[byteIdx] |= mask;
      } else {
        out[byteIdx] &= ~mask;
      }
    }
  }
}

function renameGen3Trainer(
  out: Uint8Array,
  view: DataView,
  pc: Uint8Array,
  layout: ResolvedGen3Layout,
  name: Uint8Array,
): void {
  const { sec0, sec1, cfg, variant, slot } = layout;
  const id = view.getUint32(sec0 + 10, true);
  // pret/pokeruby pokemon_3.c, pokeemerald & pokefirered pokemon.c: IsOtherTrainer
  // checks the full ID, then compares up to the OT's EOS (even a shorter prefix).
  // These seven bytes are outside the encrypted, checksummed substructures.
  const rename = (bytes: Uint8Array, off: number) => {
    const mon = new DataView(bytes.buffer, bytes.byteOffset + off, 80);
    if (mon.getUint32(4, true) !== id || isBlankGen3Slot(bytes, off)) return;
    for (let i = 0; i < 7 && bytes[off + 20 + i] !== 0xff; i++) {
      if (bytes[off + 20 + i] !== out[sec0 + i]) return;
    }
    bytes.set(name.subarray(0, 7), off + 20);
  };
  for (let i = 0; i < Math.min(6, out[sec1 + cfg.partyCount]); i++) {
    rename(out, sec1 + cfg.partyData + 100 * i);
  }
  for (let b = 0; b < GEN3_BOX_COUNT; b++) {
    for (let i = 0; i < GEN3_BOX_SLOTS; i++) rename(pc, boxSlotOffset(b, i));
  }
  // pret include/global.h SaveBlock1: RS stores both BoxPokemon consecutively,
  // Emerald/FRLG interleave mail and steps. FRLG also has route5DayCareMon.
  const daycare = { rs: 0x2f9c, emerald: 0x3030, frlg: 0x2f80 }[variant];
  const offsets = [daycare, daycare + (variant === "rs" ? 80 : 140)];
  if (variant === "frlg") offsets.push(0x3c98);
  for (const off of offsets) rename(out, gen3LargeBlockByteOffset(slot.sections, off)!);
  out.set(name, sec0);
}

export function patchGen3Save(
  payload: Uint8Array,
  _parsed: ParsedSaveFile,
  patch: SaveEditPatch,
  ctx?: SaveWriteContext,
): {
  payload: Uint8Array;
  checksums: SaveChecksumChange[];
  identityRemap: Record<string, string>;
} {
  // Always a real copy: `slice()` on a Node Buffer returns a view that shares memory.
  if (_parsed.gameHint === "radical-red" || isRadicalRedGen3Save(payload)) {
    throw new SaveParseError(
      "ROM Hack Save Guard: Radical Red v4.1 uses a custom CFRU save layout. Writing vanilla Gen 3 structures is disabled to protect your save.",
    );
  }
  const out = new Uint8Array(payload);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const layout = resolveActiveGen3Layout(view, _parsed);
  if (_parsed.gameHint === "run-and-bun" || layout.isRunAndBun) {
    throw new SaveParseError(
      "ROM Hack Save Guard: run-and-bun uses a custom expanded GBA save layout (CFRU / pokeemerald-expansion). Editing is locked to read-only so your save cannot be corrupted.",
    );
  }
  const name = patch.trainerEdit?.name;
  const encoded = name === undefined ? null : encodeTrainerName(3, name);
  const pcBuffer = assembleGen3PcBuffer(out, layout.slot.sections);
  const identityRemap: Record<string, string> = {};

  const edits = patch.pokemonEdits;
  const hasEdits = edits && Object.keys(edits).length > 0;
  const renamed = encoded && encoded.some((b, i) => b !== out[layout.sec0 + i]);
  if (hasEdits) {
    applyPokemonEdits(out, view, pcBuffer, layout, edits, ctx, identityRemap);
  }
  if (renamed) renameGen3Trainer(out, view, pcBuffer, layout, encoded);
  if (renamed || hasEdits) {
    writePcBufferToSections(out, layout.slot.sections, pcBuffer);
  }

  if (patch.bagEdits && patch.bagEdits.length > 0) {
    applyGen3BagEdits(view, layout, patch.bagEdits);
  }

  if (patch.trainerEdit) {
    applyGen3TrainerEdit(out, view, layout, patch.trainerEdit);
  }

  const checksums: SaveChecksumChange[] = [];
  for (let sectionId = 0; sectionId < SECTIONS_PER_SLOT; sectionId += 1) {
    const secOff = layout.slot.sections.get(sectionId)!;
    const before = view.getUint16(secOff + 0xff6, true);
    const after = computeGen3SectionChecksum(view, secOff, sectionId);
    if (after !== before) {
      view.setUint16(secOff + 0xff6, after, true);
      checksums.push({
        block: `${layout.slot.slotName} · Section ${sectionId}`,
        before: toHex16(before),
        after: toHex16(after),
      });
    }
  }

  return {
    payload: out,
    checksums,
    identityRemap,
  };
}
