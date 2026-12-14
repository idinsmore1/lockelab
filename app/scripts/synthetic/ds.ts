/**
 * Deterministic synthetic raw 512 KiB (0x80000) Gen 4 & Gen 5 Nintendo DS save fixtures.
 * Callers handle DeSmuME `.dsv` footer wrapping when needed.
 *
 * Authoritative public format references:
 * - Gen 4 save layout (DP/Pt/HGSS dual-slot General + Storage blocks, 20 B / 16 B footers, CRC-16-CCITT):
 *   https://bulbapedia.bulbagarden.net/wiki/Save_data_structure_(Generation_IV)
 *   https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV4.cs
 * - Gen 4/5 Pokémon structure (136 B stored, 236 B PK4 / 220 B PK5 party, 4x32 B block shuffle,
 *   PRNG 0x41C64E6D * seed + 0x6073, 16-bit word sum) & character encodings:
 *   https://bulbapedia.bulbagarden.net/wiki/Pok%C3%A9mon_data_structure_(Generation_IV)
 *   https://bulbapedia.bulbagarden.net/wiki/Character_encoding_(Generation_IV)
 *   https://bulbapedia.bulbagarden.net/wiki/Character_encoding_(Generation_V%E2%80%93present)
 *   https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/PKM/PK4.cs
 *   https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/PKM/PK5.cs
 * - Gen 5 save layout (BW/B2W2 block offsets, inline CRCs at offset + length + 2, checksum mirror
 *   table at 0x23F00 / 0x25F00 with table CRC at +tableLength + 0x0E):
 *   https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV5.cs
 *   https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV5BW.cs
 *   https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV5B2W2.cs
 *   https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor5BW.cs
 *   https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor5B2W2.cs
 */

import { BLOCK_SHUFFLE_ORDERS, crc16Ccitt, cryptGen45Words, sumUint16Words } from "../../src/data/save/crypto";
import { computeGen3PlusPartyStats, encodeGen4String, encodeGen5String, packIvWord } from "../../src/data/save/editorHelpers";
import { GEN5_LAYOUTS, GEN5_MISC_BLOCK_INDEX, gen5ChecksumTableCrcOffset } from "../../src/data/save/gen5";
import type { BaseStats, StatSpread } from "../../src/types/bundle";

export type DsSyntheticGame = "diamond" | "platinum" | "heartgold" | "black" | "black-2";

const RAW_DS_SAVE_SIZE = 0x80000;
const GEN4_FOOTER_MAGIC = 0x20060623;
const IVS: StatSpread = { hp: 20, attack: 26, defense: 18, speed: 28, sp_atk: 14, sp_def: 16 };
const EVS: StatSpread = { hp: 12, attack: 24, defense: 8, speed: 28, sp_atk: 0, sp_def: 4 };

const stats = (hp: number, attack: number, defense: number, sp_atk: number, sp_def: number, speed: number): BaseStats =>
  ({ hp, attack, defense, sp_atk, sp_def, speed, bst: hp + attack + defense + sp_atk + sp_def + speed });

// Deterministic non-zero PID with exact Gen 4 nature (`pid % 25 === natureIndex`).
const makePid = (seed: number, natureIndex: number): number => (seed * 25 + natureIndex) >>> 0;

interface MonSpec {
  pid: number;
  species: number;
  level: number;
  exp: number;
  abilityId: number;
  natureIndex: number;
  heldItemId: number;
  moves: readonly (readonly [number, number])[];
  nickname: string;
  metLocationId: number;
  baseStats: BaseStats;
}

// Staravia (#397, Medium Slow): exact Lv. 21 threshold is 6458 EXP.
const STARAVIA_STATS = stats(55, 75, 50, 40, 40, 80);
const staravia = (seed: number, nickname: string, metLocationId: number): MonSpec => ({
  pid: makePid(seed, 13), species: 397, level: 21, exp: 6458, abilityId: 22, natureIndex: 13,
  heldItemId: 155, moves: [[17, 35], [98, 30], [33, 35]], nickname, metLocationId, baseStats: STARAVIA_STATS,
});

function encodePk45(
  gen: 4 | 5, extendedGen4MetLoc: boolean, isParty: boolean,
  otid: number, otName: string, originGame: number, mon: MonSpec,
): Uint8Array {
  const size = isParty ? (gen === 4 ? 236 : 220) : 136;
  const buf = new Uint8Array(size);
  const view = new DataView(buf.buffer);
  const pid = mon.pid >>> 0;
  view.setUint32(0x00, pid, true);

  const order = BLOCK_SHUFFLE_ORDERS[((pid >>> 13) & 0x1f) % 24];
  const phys = (logical: number) => 0x08 + order.indexOf(logical) * 32;
  const [aOff, bOff, cOff, dOff] = [phys(0), phys(1), phys(2), phys(3)];

  // Block A: species, held item, OTID, EXP, friendship, ability, language (2 = EN), EVs
  view.setUint16(aOff + 0x00, mon.species, true);
  view.setUint16(aOff + 0x02, mon.heldItemId, true);
  view.setUint32(aOff + 0x04, otid >>> 0, true);
  view.setUint32(aOff + 0x08, mon.exp >>> 0, true);
  view.setUint8(aOff + 0x0c, 70);
  view.setUint8(aOff + 0x0d, mon.abilityId);
  view.setUint8(aOff + 0x0f, 2);
  buf.set([EVS.hp, EVS.attack, EVS.defense, EVS.speed, EVS.sp_atk, EVS.sp_def], aOff + 0x10);

  // Block B: moves, PP, IVs + isNicknamed bit31, Gen 5 nature
  mon.moves.forEach(([moveId, pp], i) => {
    view.setUint16(bOff + i * 2, moveId, true);
    view.setUint8(bOff + 0x08 + i, pp);
  });
  view.setUint32(bOff + 0x10, packIvWord(IVS, false, 1), true);
  if (gen === 5) view.setUint8(bOff + 0x19, mon.natureIndex);

  // Block C & D: nickname, origin game, OT name, met location (Pt/HGSS @ 0x46, DP/Gen5 @ 0x80)
  const writeStr = gen === 4 ? encodeGen4String : encodeGen5String;
  writeStr(view, cOff, mon.nickname, 11);
  view.setUint8(cOff + 0x17, originGame);
  writeStr(view, dOff, otName, 8);
  view.setUint16(gen === 4 && extendedGen4MetLoc ? bOff + 0x1e : dOff + 0x18, mon.metLocationId, true);

  const checksum = sumUint16Words(view, 0x08, 0x80);
  view.setUint16(0x06, checksum, true);
  cryptGen45Words(view, 0x08, 0x80, checksum);

  if (isParty) {
    const s = computeGen3PlusPartyStats(mon.baseStats, IVS, EVS, mon.level, gen === 5 ? mon.natureIndex : pid % 25, mon.species)!;
    view.setUint8(0x8c, mon.level);
    [s.maxHp, s.maxHp, s.attack, s.defense, s.speed, s.spAtk, s.spDef].forEach((v, i) => view.setUint16(0x8e + i * 2, v, true));
    cryptGen45Words(view, 0x88, size - 0x88, pid);
  }
  return buf;
}

interface Gen4Config {
  extendedMetLoc: boolean; originGame: number;
  generalSize: number; footerSize: 16 | 20; storageOffset: number; storageSize: number;
  trainerNameOffset: number; trainerIdOffset: number; badgesOffset: number; kantoBadgesOffset: number | null;
  partyCountOffset: number; partyDataOffset: number;
  bagBase: number; medicineRel: number; ballsRel: number;
  boxDataOffset: number; boxStride: number; boxNamesOffset: number;
  trainerName: string; tid: number; sid: number; money: number; gender: 0 | 1;
  badges: number; kantoBadges?: number; playtime: readonly [number, number, number]; saveCounter: number;
  party: readonly MonSpec[]; boxed: MonSpec;
}

const GEN4_CONFIGS: Readonly<Record<"diamond" | "platinum" | "heartgold", Gen4Config>> = {
  diamond: {
    extendedMetLoc: false, originGame: 10,
    generalSize: 0xc100, footerSize: 20, storageOffset: 0xc100, storageSize: 0x121e0,
    trainerNameOffset: 0x0064, trainerIdOffset: 0x0074, badgesOffset: 0x007e, kantoBadgesOffset: null,
    partyCountOffset: 0x0094, partyDataOffset: 0x0098, bagBase: 0x0624, medicineRel: 0x51c, ballsRel: 0x6bc,
    boxDataOffset: 0x0004, boxStride: 30 * 136, boxNamesOffset: 0x11ee4,
    trainerName: "Lucas", tid: 41201, sid: 14021, money: 14800, gender: 0,
    badges: 0b00000111, playtime: [6, 24, 15], saveCounter: 12,
    party: [
      staravia(0x104101, "Aero", 17),
      { pid: makePid(0x104102, 3), species: 387, level: 18, exp: 3798, abilityId: 65, natureIndex: 3, heldItemId: 0, moves: [[75, 25], [33, 35]], nickname: "Twig", metLocationId: 16, baseStats: stats(55, 68, 64, 45, 55, 31) },
    ],
    boxed: { pid: makePid(0x104103, 18), species: 399, level: 10, exp: 1000, abilityId: 86, natureIndex: 18, heldItemId: 0, moves: [[33, 35]], nickname: "Doof", metLocationId: 18, baseStats: stats(59, 45, 40, 35, 40, 31) },
  },
  platinum: {
    extendedMetLoc: true, originGame: 12,
    generalSize: 0xcf2c, footerSize: 20, storageOffset: 0xcf2c, storageSize: 0x121e4,
    trainerNameOffset: 0x0068, trainerIdOffset: 0x0078, badgesOffset: 0x0082, kantoBadgesOffset: null,
    partyCountOffset: 0x009c, partyDataOffset: 0x00a0, bagBase: 0x0630, medicineRel: 0x51c, ballsRel: 0x6bc,
    boxDataOffset: 0x0004, boxStride: 30 * 136, boxNamesOffset: 0x11ee4,
    trainerName: "Dawn", tid: 42301, sid: 24031, money: 18500, gender: 1,
    badges: 0b00001111, playtime: [9, 12, 40], saveCounter: 18,
    party: [
      staravia(0x104201, "Stratos", 17),
      { pid: makePid(0x104202, 14), species: 390, level: 18, exp: 3798, abilityId: 66, natureIndex: 14, heldItemId: 0, moves: [[52, 25], [10, 35]], nickname: "Ember", metLocationId: 16, baseStats: stats(44, 58, 44, 58, 44, 61) },
    ],
    boxed: { pid: makePid(0x104203, 3), species: 403, level: 10, exp: 560, abilityId: 22, natureIndex: 3, heldItemId: 0, moves: [[33, 35], [43, 30]], nickname: "Spark", metLocationId: 18, baseStats: stats(45, 65, 34, 40, 34, 45) },
  },
  heartgold: {
    extendedMetLoc: true, originGame: 7,
    generalSize: 0xf628, footerSize: 16, storageOffset: 0xf700, storageSize: 0x12310,
    trainerNameOffset: 0x0064, trainerIdOffset: 0x0074, badgesOffset: 0x007e, kantoBadgesOffset: 0x0083,
    partyCountOffset: 0x0094, partyDataOffset: 0x0098, bagBase: 0x0644, medicineRel: 0x520, ballsRel: 0x6c0,
    boxDataOffset: 0x0000, boxStride: 0x1000, boxNamesOffset: 0x12008,
    trainerName: "Ethan", tid: 43401, sid: 34041, money: 22400, gender: 0,
    badges: 0b00011111, kantoBadges: 0b00000001, playtime: [12, 45, 5], saveCounter: 25,
    party: [
      staravia(0x104301, "Gale", 177),
      { pid: makePid(0x104302, 10), species: 155, level: 18, exp: 3798, abilityId: 66, natureIndex: 10, heldItemId: 0, moves: [[52, 25], [33, 35]], nickname: "Cinder", metLocationId: 126, baseStats: stats(39, 52, 43, 60, 50, 65) },
    ],
    boxed: { pid: makePid(0x104303, 13), species: 16, level: 10, exp: 560, abilityId: 51, natureIndex: 13, heldItemId: 0, moves: [[16, 35], [33, 35]], nickname: "Pip", metLocationId: 178, baseStats: stats(40, 45, 40, 35, 35, 56) },
  },
};

function writeGen4Footer(
  bytes: Uint8Array, view: DataView, offset: number, blockSize: number, footerSize: 16 | 20, saveCounter: number, blockType: 0 | 1,
): void {
  const dataLen = blockSize - footerSize;
  const f = offset + dataLen;
  if (footerSize === 20) {
    view.setUint32(f + 0x00, saveCounter, true);
    view.setUint32(f + 0x04, saveCounter, true);
    view.setUint32(f + 0x08, blockSize, true);
    view.setUint32(f + 0x0c, GEN4_FOOTER_MAGIC, true);
    view.setUint16(f + 0x10, blockType, true);
  } else {
    view.setUint32(f + 0x00, saveCounter, true);
    view.setUint32(f + 0x04, blockSize, true);
    view.setUint32(f + 0x08, GEN4_FOOTER_MAGIC, true);
    view.setUint16(f + 0x0c, blockType, true);
  }
  view.setUint16(offset + blockSize - 2, crc16Ccitt(bytes, offset, dataLen), true);
}

function buildGen4Save(cfg: Gen4Config, deposit = false): Uint8Array {
  const bytes = new Uint8Array(RAW_DS_SAVE_SIZE);
  const view = new DataView(bytes.buffer);
  const otid = ((cfg.sid << 16) | cfg.tid) >>> 0;

  // Populate active slot A (0x00000) and older backup slot B (0x40000)
  for (const [slotOff, counter, money] of [[0x40000, cfg.saveCounter - 1, cfg.money - 1000], [0x00000, cfg.saveCounter, cfg.money]] as const) {
    encodeGen4String(view, slotOff + cfg.trainerNameOffset, cfg.trainerName, 8);
    view.setUint16(slotOff + cfg.trainerIdOffset + 0x00, cfg.tid, true);
    view.setUint16(slotOff + cfg.trainerIdOffset + 0x02, cfg.sid, true);
    view.setUint32(slotOff + cfg.trainerIdOffset + 0x04, money, true);
    view.setUint8(slotOff + cfg.trainerIdOffset + 0x08, cfg.gender);
    view.setUint8(slotOff + cfg.badgesOffset, cfg.badges);
    if (cfg.kantoBadgesOffset !== null && cfg.kantoBadges !== undefined) view.setUint8(slotOff + cfg.kantoBadgesOffset, cfg.kantoBadges);
    view.setUint16(slotOff + cfg.trainerIdOffset + 0x12, cfg.playtime[0], true);
    view.setUint8(slotOff + cfg.trainerIdOffset + 0x14, cfg.playtime[1]);
    view.setUint8(slotOff + cfg.trainerIdOffset + 0x15, cfg.playtime[2]);

    // Bag: 5x Potion (medicine), 10x Poké Ball (balls)
    view.setUint16(slotOff + cfg.bagBase + cfg.medicineRel, 17, true);
    view.setUint16(slotOff + cfg.bagBase + cfg.medicineRel + 2, 5, true);
    view.setUint16(slotOff + cfg.bagBase + cfg.ballsRel, 4, true);
    view.setUint16(slotOff + cfg.bagBase + cfg.ballsRel + 2, 10, true);

    const moved = deposit && slotOff === 0;
    const party = moved ? cfg.party.slice(1) : cfg.party;
    view.setUint32(slotOff + cfg.partyCountOffset, party.length, true);
    party.forEach((mon, i) =>
      bytes.set(encodePk45(4, cfg.extendedMetLoc, true, otid, cfg.trainerName, cfg.originGame, mon), slotOff + cfg.partyDataOffset + i * 236),
    );

    const stor = slotOff + cfg.storageOffset;
    bytes.set(encodePk45(4, cfg.extendedMetLoc, false, otid, cfg.trainerName, cfg.originGame, cfg.boxed), stor + cfg.boxDataOffset);
    if (moved) {
      bytes.set(encodePk45(4, cfg.extendedMetLoc, false, otid, cfg.trainerName, cfg.originGame, cfg.party[0]), stor + cfg.boxDataOffset + 136);
    }
    for (let b = 0; b < 18; b += 1) encodeGen4String(view, stor + cfg.boxNamesOffset + b * 40, `Box ${b + 1}`, 20);

    writeGen4Footer(bytes, view, slotOff, cfg.generalSize, cfg.footerSize, counter, 0);
    writeGen4Footer(bytes, view, stor, cfg.storageSize, cfg.footerSize, counter, 1);
  }
  return bytes;
}

interface Gen5Config {
  variant: "bw" | "b2w2"; originGame: number;
  trainerName: string; tid: number; sid: number; money: number; gender: 0 | 1;
  badges: number; playtime: readonly [number, number, number];
  party: readonly MonSpec[]; boxed: MonSpec;
}

const GEN5_CONFIGS: Readonly<Record<"black" | "black-2", Gen5Config>> = {
  black: {
    variant: "bw", originGame: 21, trainerName: "Hilbert", tid: 51201, sid: 15021, money: 31500, gender: 0,
    badges: 0b00000111, playtime: [7, 30, 20],
    party: [
      staravia(0x105101, "Zephyr", 14),
      { pid: makePid(0x105102, 10), species: 495, level: 18, exp: 3798, abilityId: 65, natureIndex: 10, heldItemId: 0, moves: [[22, 15], [33, 35]], nickname: "Ivy", metLocationId: 4, baseStats: stats(45, 45, 55, 45, 55, 63) },
    ],
    boxed: { pid: makePid(0x105103, 3), species: 506, level: 10, exp: 560, abilityId: 53, natureIndex: 3, heldItemId: 0, moves: [[33, 35], [44, 25]], nickname: "Biscuit", metLocationId: 15, baseStats: stats(45, 60, 45, 25, 45, 55) },
  },
  "black-2": {
    variant: "b2w2", originGame: 23, trainerName: "Rosa", tid: 52301, sid: 25031, money: 42750, gender: 1,
    badges: 0b00001111, playtime: [11, 5, 50],
    party: [
      staravia(0x105201, "Skye", 124),
      { pid: makePid(0x105202, 15), species: 501, level: 18, exp: 3798, abilityId: 67, natureIndex: 15, heldItemId: 0, moves: [[55, 25], [33, 35]], nickname: "Mizu", metLocationId: 117, baseStats: stats(55, 55, 45, 63, 45, 45) },
    ],
    boxed: { pid: makePid(0x105203, 15), species: 179, level: 10, exp: 560, abilityId: 9, natureIndex: 15, heldItemId: 0, moves: [[33, 35], [84, 30]], nickname: "Woolly", metLocationId: 125, baseStats: stats(55, 40, 40, 65, 45, 35) },
  },
};

function buildGen5Save(cfg: Gen5Config): Uint8Array {
  const bytes = new Uint8Array(RAW_DS_SAVE_SIZE);
  const view = new DataView(bytes.buffer);
  const layout = GEN5_LAYOUTS[cfg.variant];
  const otid = ((cfg.sid << 16) | cfg.tid) >>> 0;

  // Block 0 (Box names), Block 1 (PC Box 1 slot 0), Block 25 (Inventory), Block 26 (Party), Block 27 (Trainer), Block 52 (Misc)
  for (let b = 0; b < 24; b += 1) encodeGen5String(view, 0x00004 + b * 40, `Box ${b + 1}`, 20);
  bytes.set(encodePk45(5, false, false, otid, cfg.trainerName, cfg.originGame, cfg.boxed), 0x00400);

  view.setUint16(0x18400 + 0x000, 4, true);
  view.setUint16(0x18400 + 0x002, 10, true);
  view.setUint16(0x18400 + 0x7d8, 17, true);
  view.setUint16(0x18400 + 0x7da, 5, true);

  view.setUint32(0x18e00 + 0x04, cfg.party.length, true);
  cfg.party.forEach((mon, i) =>
    bytes.set(encodePk45(5, false, true, otid, cfg.trainerName, cfg.originGame, mon), 0x18e00 + 0x08 + i * 220),
  );

  encodeGen5String(view, 0x19400 + 0x04, cfg.trainerName, 8);
  view.setUint16(0x19400 + 0x14, cfg.tid, true);
  view.setUint16(0x19400 + 0x16, cfg.sid, true);
  view.setUint8(0x19400 + 0x21, cfg.gender);
  view.setUint16(0x19400 + 0x24, cfg.playtime[0], true);
  view.setUint8(0x19400 + 0x26, cfg.playtime[1]);
  view.setUint8(0x19400 + 0x27, cfg.playtime[2]);

  view.setUint32(layout.miscOffset + 0x00, cfg.money, true);
  view.setUint8(layout.miscOffset + 0x04, cfg.badges);

  const blocks: readonly (readonly [number, number, number])[] = [
    [0x00000, 0x03e0, 0],
    ...Array.from({ length: 24 }, (_, b) => [0x00400 + b * 0x1000, 0x0ff0, 1 + b] as const),
    [0x18400, layout.inventoryLength, 25],
    [0x18e00, 0x0534, 26],
    [0x19400, layout.trainerLength, 27],
    [layout.miscOffset, layout.miscLength, GEN5_MISC_BLOCK_INDEX],
  ];
  for (const [off, len, idx] of blocks) {
    const crc = crc16Ccitt(bytes, off, len);
    view.setUint16(off + len + 2, crc, true);
    view.setUint16(layout.checksumTableOffset + idx * 2, crc, true);
  }
  const footerOff = layout.checksumTableOffset + layout.checksumTableLength;
  view.setUint32(footerOff + 0x00, 1, true); // save_count
  view.setUint32(footerOff + 0x04, footerOff + 0x10, true); // data_size (0x23F9C BW / 0x25FA4 B2W2)
  view.setUint32(footerOff + 0x08, 0x31053527, true); // SAVE_MAGIC
  view.setUint16(footerOff + 0x0c, 0, true); // pad
  view.setUint16(
    gen5ChecksumTableCrcOffset(layout),
    crc16Ccitt(bytes, layout.checksumTableOffset, layout.checksumTableLength),
    true,
  );
  return bytes;
}

export function ds(game: DsSyntheticGame): Uint8Array {
  return game === "black" || game === "black-2" ? buildGen5Save(GEN5_CONFIGS[game]) : buildGen4Save(GEN4_CONFIGS[game]);
}


// Same trainer, Pokémon and EXP as the first Platinum sample, one minute later.
export function platinumDeposit() {
  const cfg = GEN4_CONFIGS.platinum;
  const next = buildGen4Save({ ...cfg, saveCounter: cfg.saveCounter + 1,
    playtime: [cfg.playtime[0], cfg.playtime[1] + 1, cfg.playtime[2]] }, true);
  next.set(ds("platinum").subarray(0, 0x40000), 0x40000);
  return next;
}
