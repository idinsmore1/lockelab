/**
 * Synthetic Nintendo 3DS Generation 6 & 7 decrypted `main` save generator.
 *
 * Produces deterministic, self-contained, zero-real-data synthetic save buffers
 * for the four 3DS main save layouts supported by LockeLab:
 *   - `'x'`          (Gen 6, Pokémon X/Y, 0x65600 / 415,232 bytes)
 *   - `'omega-ruby'` (Gen 6, Pokémon Omega Ruby/Alpha Sapphire, 0x76000 / 483,328 bytes)
 *   - `'sun'`        (Gen 7, Pokémon Sun/Moon, 0x6BE00 / 441,856 bytes)
 *   - `'ultra-sun'`  (Gen 7, Pokémon Ultra Sun/Ultra Moon, 0x6CC00 / 445,440 bytes)
 *
 * Independent from production parser/editor code: all block layouts, PK6/PK7
 * serialization, LCRNG encryption, block shuffling, and CRC-16 routines are
 * implemented directly from public technical documentation.
 *
 * Authoritative public format references:
 * - PKHeX save handlers, block accessors, BEEF block descriptors, checksums, and PK6/PK7:
 *   - https://github.com/kwsch/PKHeX
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV6.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV6XY.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV6AO.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV7.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV7SM.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/SAV7USUM.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor6XY.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor6AO.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor7SM.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Access/SaveBlockAccessor7USUM.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Blocks/BlockInfo3DS.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/Saves/Util/Checksums.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/PKM/PK6.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/PKM/PK7.cs
 *   - https://github.com/kwsch/PKHeX/blob/master/PKHeX.Core/PKM/Util/PokeCrypto.cs
 * - FlagBrew PKSM-Core (secondary independent C++ reference for 3DS save layouts):
 *   - https://github.com/FlagBrew/PKSM-Core
 * - Bulbapedia Pokémon binary structure & encryption references:
 *   - https://bulbapedia.bulbagarden.net/wiki/Pok%C3%A9mon_data_structure
 *   - https://bulbapedia.bulbagarden.net/wiki/Encryption_constant
 *   - https://bulbapedia.bulbagarden.net/wiki/Personality_value
 * - 3dbrew Nintendo 3DS save container, encryption, and rollback protection references:
 *   - https://www.3dbrew.org/wiki/Savegames
 *   - https://www.3dbrew.org/wiki/DISA_and_DIFF
 *   - https://www.3dbrew.org/wiki/Anti_Savegame_Restore
 *
 * Unsupported signatures & known limitations:
 * 1. Decrypted `main` payload only: retail 3DS cartridge AES-CTR/CMAC layers and
 *    SD/NAND DISA/DIFF FAT containers (SHA-256 IVFC hash trees) are NOT generated.
 *    These buffers correspond to decrypted `main` files produced by Checkpoint/JKSM
 *    or emulators such as Citra and Azahar.
 * 2. No Anti-Savegame Restore (Secure Value) binding: real 3DS firmware validates a
 *    console-bound 64-bit Secure Value stored in NAND system save `0x00010011`.
 *    The timestamp/counter header at `fileSize - 0x200` holds deterministic synthetic
 *    values only and cannot be imported onto a retail console without clearing/updating
 *    the title's secure value.
 * 3. Core known blocks only: valid 8-byte BEEF descriptors (`length`, `id`, `crc16`)
 *    and CRCs are populated for the six verified core blocks in each layout (`MyItem`,
 *    `Misc`, `BoxLayout`, `MyStatus`, `Party`, `BoxData`) alongside the `0x42454546`
 *    (`BEEF`) footer magic at `fileSize - 0x1F0`. Remaining auxiliary 3DS blocks
 *    (Pokédex, EventWork, GameTime, Poké Amie/Refresh, Super Training, PSS/Festival
 *    Plaza, Poké Pelago, Hall of Fame, Battle Box, etc.) are zero-filled and do not
 *    carry BEEF descriptors; consequently, tools that validate every block ID in the
 *    full 37/55/58-block table (or retail console boot checks) will not treat these
 *    synthetic fixtures as complete retail saves.
 * 4. No online/cryptographic signatures: Battle Video, Global Link (PGL), GTS,
 *    Wonder Card, and Friend Safari cryptographic MACs/signatures are not computed.
 * 5. No real ROM or retail save data: all trainer, Pokémon, item, and box fields are
 *    synthetic deterministic constants.
 */

export type ThreeDSGame = "x" | "omega-ruby" | "sun" | "ultra-sun";

interface BlockDescriptor {
  readonly name: string;
  readonly id: number;
  readonly offset: number;
  readonly length: number;
}

interface SixStats {
  readonly hp: number;
  readonly attack: number;
  readonly defense: number;
  readonly speed: number;
  readonly spAtk: number;
  readonly spDef: number;
}

type GrowthRate = "medium" | "medium-slow" | "slow";

interface SyntheticMonSpec {
  readonly species: number;
  readonly level: number;
  readonly growthRate: GrowthRate;
  readonly baseStats: SixStats;
  readonly ec: number;
  readonly pid: number;
  readonly abilityId: number;
  readonly abilityNumber: 1 | 2 | 4;
  readonly nature: number;
  readonly genderBits: 0 | 1 | 2;
  readonly formIndex?: number;
  readonly heldItemId: number;
  readonly moves: readonly [number, number, number, number];
  readonly movePps: readonly [number, number, number, number];
  readonly ivs: SixStats;
  readonly evs: SixStats;
  readonly nickname: string;
  readonly friendship: number;
  readonly metLocationId: number;
  readonly metLevel: number;
  readonly ballId: number;
}

interface BagItemSpec {
  readonly pouchOffset: number;
  readonly itemId: number;
  readonly count: number;
  /** Gen 7 upper 12 metadata bits (bits 20..31: freeSpaceIndex / isNew). Ignored in Gen 6. */
  readonly gen7UpperFlags?: number;
}

interface ThreeDSLayoutSpec {
  readonly game: ThreeDSGame;
  readonly generation: 6 | 7;
  readonly fileSize: number;
  readonly gameVersionByte: number;
  readonly boxCount: number;
  readonly statusOtOffset: number;
  readonly statusLanguageOffset: number;
  readonly moneyOffsetInMisc: number;
  readonly items: BlockDescriptor;
  readonly misc: BlockDescriptor;
  readonly boxLayout: BlockDescriptor;
  readonly myStatus: BlockDescriptor;
  readonly party: BlockDescriptor;
  readonly boxData: BlockDescriptor;
  readonly footerCounterLow: number;
  readonly footerCounterHigh: number;
  readonly trainer: {
    readonly name: string;
    readonly tid: number;
    readonly sid: number;
    readonly gender: 0 | 1;
    readonly money: number;
    /** Gen 6: 8-bit gym badge mask at Misc+0x0C. Gen 7: Trainer Passport u32 at Misc+0x08. */
    readonly badgeOrStampValue: number;
  };
  readonly bagItems: readonly BagItemSpec[];
  readonly partyMons: readonly SyntheticMonSpec[];
  readonly boxMons: readonly {
    readonly boxIndex: number;
    readonly boxSlot: number;
    readonly mon: SyntheticMonSpec;
  }[];
}

// ---------------------------------------------------------------------------
// Constants (PK6/PK7 & 3DS BEEF Footer)
// ---------------------------------------------------------------------------

/** Size of the trailing 3DS BEEF block-descriptor footer (512 bytes). */
const BEEF_FOOTER_SIZE = 0x200;
/** Offset of the little-endian 0x42454546 ("BEEF") magic inside the footer (fileSize - 0x1F0). */
const BEEF_MAGIC_REL_OFFSET = 0x10;
const BEEF_MAGIC_U32_LE = 0x42454546;
/** Offset of the 8-byte-per-block descriptor table inside the footer. */
const BEEF_TABLE_REL_OFFSET = 0x14;

/** Stored PK6/PK7 struct size (232 bytes = 8-byte header + 4 × 56-byte encrypted blocks). */
const PK67_STORED_SIZE = 0xe8;
/** Party PK6/PK7 struct size (260 bytes = 232-byte stored struct + 28-byte encrypted party tail). */
const PK67_PARTY_SIZE = 0x104;
const PK67_HEADER_SIZE = 0x08;
const PK67_BLOCK_SIZE = 56;
const PK67_BODY_SIZE = PK67_STORED_SIZE - PK67_HEADER_SIZE; // 224 bytes (0xE0)
const PK67_PARTY_TAIL_SIZE = PK67_PARTY_SIZE - PK67_STORED_SIZE; // 28 bytes (0x1C)
const MAX_PARTY_SLOTS = 6;
const BOX_SLOTS = 30;
/** Box name entry stride in Gen 6/7 BoxLayout: 17 UTF-16LE code units (34 bytes). */
const BOX_NAME_STRIDE = 0x22;
const BOX_NAME_CODE_UNITS = 17;
/** Trainer / nickname UTF-16LE buffer length in Gen 6/7: 12 chars + null terminator (26 bytes). */
const NAME_CODE_UNITS = 13;
/** Language ID 2 = English (canonical Gen 4–9 language enum). */
const LANGUAGE_ENGLISH = 2;
/** Console region ID 1 = Americas. */
const CONSOLE_REGION_AMERICAS = 1;

/**
 * Canonical 24 permutations of PKM sub-blocks A(0), B(1), C(2), D(3),
 * indexed by `((encryptionConstant >>> 13) & 0x1F) % 24`.
 * Entry `order[physicalSlot] = logicalBlock`.
 */
const BLOCK_SHUFFLE_ORDERS: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3], [0, 2, 3, 1], [0, 3, 1, 2], [0, 3, 2, 1],
  [1, 0, 2, 3], [1, 0, 3, 2], [1, 2, 0, 3], [1, 2, 3, 0], [1, 3, 0, 2], [1, 3, 2, 0],
  [2, 0, 1, 3], [2, 0, 3, 1], [2, 1, 0, 3], [2, 1, 3, 0], [2, 3, 0, 1], [2, 3, 1, 0],
  [3, 0, 1, 2], [3, 0, 2, 1], [3, 1, 0, 2], [3, 1, 2, 0], [3, 2, 0, 1], [3, 2, 1, 0],
];

// ---------------------------------------------------------------------------
// Standalone Checksums, Encryption & Encoding Primitives
// ---------------------------------------------------------------------------

/**
 * Gen 6 block CRC: CRC-16/CCITT-FALSE
 * (width=16, poly=0x1021, init=0xFFFF, refin=false, refout=false, xorout=0x0000).
 */
function crc16CcittFalse(bytes: Uint8Array, offset: number, length: number): number {
  let crc = 0xffff;
  const end = offset + length;
  for (let i = offset; i < end; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * Gen 7 block CRC: CRC-16/USB / PKHeX `Checksums.CRC16Invert`
 * (width=16, reflected poly=0xA001 [normal 0x8005], init=0xFFFF, refin=true, refout=true, xorout=0xFFFF).
 */
function crc16Invert(bytes: Uint8Array, offset: number, length: number): number {
  let crc = 0xffff;
  const end = offset + length;
  for (let i = offset; i < end; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
  }
  return (~crc) & 0xffff;
}

/**
 * Gen 4–7 Pokémon LCRNG XOR stream:
 * `seed = (seed * 0x41C64E6D + 0x6073) mod 2^32`, XORing each u16 LE word with `seed >>> 16`.
 */
function cryptLcrng16(view: DataView, byteOffset: number, byteLength: number, initialSeed: number): void {
  let seed = initialSeed >>> 0;
  const end = byteOffset + byteLength;
  for (let pos = byteOffset; pos < end; pos += 2) {
    seed = (Math.imul(seed, 0x41c64e6d) + 0x6073) >>> 0;
    const word = view.getUint16(pos, true) ^ (seed >>> 16);
    view.setUint16(pos, word, true);
  }
}

/** Simple 16-bit word sum modulo 2^16 over decrypted PK6/PK7 body (0x08..0xE7). */
function sumUint16Words(view: DataView, byteOffset: number, byteLength: number): number {
  let sum = 0;
  const end = byteOffset + byteLength;
  for (let pos = byteOffset; pos < end; pos += 2) {
    sum = (sum + view.getUint16(pos, true)) & 0xffff;
  }
  return sum;
}

/** Write a null-terminated UTF-16LE string into a fixed-width code-unit buffer. */
function writeUtf16LeString(view: DataView, byteOffset: number, text: string, maxCodeUnits: number): void {
  const limit = Math.min(text.length, Math.max(0, maxCodeUnits - 1));
  for (let i = 0; i < maxCodeUnits; i += 1) {
    const codeUnit = i < limit ? text.charCodeAt(i) : 0x0000;
    view.setUint16(byteOffset + i * 2, codeUnit, true);
  }
}

// ---------------------------------------------------------------------------
// Deterministic Pokémon Math & PK6/PK7 Serializer
// ---------------------------------------------------------------------------

function computeExpForLevel(level: number, rate: GrowthRate): number {
  const n = level;
  const n2 = n * n;
  const n3 = n2 * n;
  switch (rate) {
    case "medium":
      return n3;
    case "medium-slow":
      return Math.floor((6 * n3) / 5) - 15 * n2 + 100 * n - 140;
    case "slow":
      return Math.floor((5 * n3) / 4);
  }
}

function natureStatMultiplier(nature: number, statSlot: 0 | 1 | 2 | 3 | 4): [number, number] {
  const plus = Math.floor(nature / 5);
  const minus = nature % 5;
  if (plus === minus) return [10, 10];
  if (statSlot === plus) return [11, 10];
  if (statSlot === minus) return [9, 10];
  return [10, 10];
}

function computePartyStats(
  base: SixStats,
  ivs: SixStats,
  evs: SixStats,
  level: number,
  nature: number,
  species: number,
): SixStats {
  const hp =
    species === 292
      ? 1
      : Math.floor(((2 * base.hp + ivs.hp + Math.floor(evs.hp / 4)) * level) / 100) + level + 10;

  const calcOther = (b: number, iv: number, ev: number, slot: 0 | 1 | 2 | 3 | 4): number => {
    const raw = Math.floor(((2 * b + iv + Math.floor(ev / 4)) * level) / 100) + 5;
    const [num, den] = natureStatMultiplier(nature, slot);
    return Math.floor((raw * num) / den);
  };

  return {
    hp,
    attack: calcOther(base.attack, ivs.attack, evs.attack, 0),
    defense: calcOther(base.defense, ivs.defense, evs.defense, 1),
    speed: calcOther(base.speed, ivs.speed, evs.speed, 2),
    spAtk: calcOther(base.spAtk, ivs.spAtk, evs.spAtk, 3),
    spDef: calcOther(base.spDef, ivs.spDef, evs.spDef, 4),
  };
}

function packIvWord(ivs: SixStats, isEgg: boolean, isNicknamed: boolean): number {
  return (
    ((ivs.hp & 0x1f) |
      ((ivs.attack & 0x1f) << 5) |
      ((ivs.defense & 0x1f) << 10) |
      ((ivs.speed & 0x1f) << 15) |
      ((ivs.spAtk & 0x1f) << 20) |
      ((ivs.spDef & 0x1f) << 25) |
      (isEgg ? 1 << 30 : 0) |
      (isNicknamed ? 1 << 31 : 0)) >>>
    0
  );
}

/**
 * Serialize, shuffle, checksum, and LCRNG-encrypt a Gen 6/7 PK6/PK7 entity.
 * - Stored (Box) format: 232 bytes (0xE8)
 * - Party format: 260 bytes (0x104), including the 28-byte separately encrypted party tail
 */
function buildEncryptedPk67(
  mon: SyntheticMonSpec,
  trainer: { readonly name: string; readonly tid: number; readonly sid: number; readonly gender: 0 | 1 },
  gameVersionByte: number,
  isParty: boolean,
): Uint8Array {
  const size = isParty ? PK67_PARTY_SIZE : PK67_STORED_SIZE;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);

  // Unencrypted 8-byte header
  view.setUint32(0x00, mon.ec >>> 0, true);
  view.setUint16(0x04, 0x0000, true); // Sanity = 0 (valid non-corrupt entity)

  // Determine physical offsets for logical blocks A(0), B(1), C(2), D(3)
  const shift = ((mon.ec >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const blockOffset = (logical: 0 | 1 | 2 | 3): number =>
    PK67_HEADER_SIZE + order.indexOf(logical) * PK67_BLOCK_SIZE;

  const aOff = blockOffset(0);
  const bOff = blockOffset(1);
  const cOff = blockOffset(2);
  const dOff = blockOffset(3);

  const exp = computeExpForLevel(mon.level, mon.growthRate) >>> 0;

  // Block A (0x08..0x3F logical): core identity, stats, EVs
  view.setUint16(aOff + 0x00, mon.species, true);
  view.setUint16(aOff + 0x02, mon.heldItemId, true);
  view.setUint16(aOff + 0x04, trainer.tid, true);
  view.setUint16(aOff + 0x06, trainer.sid, true);
  view.setUint32(aOff + 0x08, exp, true);
  view.setUint8(aOff + 0x0c, mon.abilityId);
  view.setUint8(aOff + 0x0d, mon.abilityNumber);
  view.setUint32(aOff + 0x10, mon.pid >>> 0, true);
  view.setUint8(aOff + 0x14, mon.nature);
  const formFlags = (((mon.formIndex ?? 0) & 0x1f) << 3) | ((mon.genderBits & 0x03) << 1);
  view.setUint8(aOff + 0x15, formFlags);
  view.setUint8(aOff + 0x16, mon.evs.hp);
  view.setUint8(aOff + 0x17, mon.evs.attack);
  view.setUint8(aOff + 0x18, mon.evs.defense);
  view.setUint8(aOff + 0x19, mon.evs.speed);
  view.setUint8(aOff + 0x1a, mon.evs.spAtk);
  view.setUint8(aOff + 0x1b, mon.evs.spDef);

  // Block B (0x40..0x77 logical): nickname, moves, PP, packed IVs
  writeUtf16LeString(view, bOff + 0x00, mon.nickname, NAME_CODE_UNITS);
  for (let i = 0; i < 4; i += 1) {
    view.setUint16(bOff + 0x1a + i * 2, mon.moves[i], true);
    view.setUint8(bOff + 0x22 + i, mon.movePps[i]);
    view.setUint8(bOff + 0x26 + i, 0); // PP Ups
  }
  view.setUint32(bOff + 0x34, packIvWord(mon.ivs, false, mon.nickname.length > 0), true);

  // Block C (0x78..0xAF logical): CurrentHandler = 0 (original trainer)
  view.setUint8(cOff + 0x1b, 0);

  // Block D (0xB0..0xE7 logical): OT name, friendship, met info, origin metadata
  writeUtf16LeString(view, dOff + 0x00, trainer.name, NAME_CODE_UNITS);
  view.setUint8(dOff + 0x1a, mon.friendship);
  // Deterministic met date: 2026-01-15
  view.setUint8(dOff + 0x24, 26);
  view.setUint8(dOff + 0x25, 1);
  view.setUint8(dOff + 0x26, 15);
  view.setUint16(dOff + 0x2a, mon.metLocationId, true);
  view.setUint8(dOff + 0x2c, mon.ballId);
  view.setUint8(dOff + 0x2d, (mon.metLevel & 0x7f) | ((trainer.gender & 1) << 7));
  view.setUint8(dOff + 0x2e, 0); // EncounterType (Gen 6) / HyperTrainFlags (Gen 7)
  view.setUint8(dOff + 0x2f, gameVersionByte);
  view.setUint8(dOff + 0x32, CONSOLE_REGION_AMERICAS);
  view.setUint8(dOff + 0x33, LANGUAGE_ENGLISH);

  // Checksum over decrypted, shuffled 224-byte body (sum is block-order invariant)
  const checksum = sumUint16Words(view, PK67_HEADER_SIZE, PK67_BODY_SIZE);
  view.setUint16(0x06, checksum, true);

  // Encrypt 224-byte body with LCRNG seeded by EC
  cryptLcrng16(view, PK67_HEADER_SIZE, PK67_BODY_SIZE, mon.ec);

  // Populate and separately encrypt 28-byte party battle stats tail
  if (isParty) {
    const stats = computePartyStats(
      mon.baseStats,
      mon.ivs,
      mon.evs,
      mon.level,
      mon.nature,
      mon.species,
    );
    view.setUint32(0xe8, 0, true); // Status condition = healthy
    view.setUint8(0xec, mon.level);
    view.setUint16(0xf0, stats.hp, true); // Current HP = Max HP
    view.setUint16(0xf2, stats.hp, true); // Max HP
    view.setUint16(0xf4, stats.attack, true);
    view.setUint16(0xf6, stats.defense, true);
    view.setUint16(0xf8, stats.speed, true);
    view.setUint16(0xfa, stats.spAtk, true);
    view.setUint16(0xfc, stats.spDef, true);
    cryptLcrng16(view, PK67_STORED_SIZE, PK67_PARTY_TAIL_SIZE, mon.ec);
  }

  return out;
}

// ---------------------------------------------------------------------------
// Four Gen 6/7 Decrypted Main Save Layout Definitions
// ---------------------------------------------------------------------------

const LAYOUTS: Readonly<Record<ThreeDSGame, ThreeDSLayoutSpec>> = {
  /**
   * Pokémon X (Gen 6, SaveBlockAccessor6XY, fileSize = 0x65600)
   * GameVersion byte = 24 (X)
   * MyItem pouches: Items 0x000..0x640, Key 0x640..0x7C0, TM/HM 0x7C0..0x968,
   *                 Medicine 0x968..0xA68, Berries 0xA68..0xB88.
   */
  x: {
    game: "x",
    generation: 6,
    fileSize: 0x65600,
    gameVersionByte: 24,
    boxCount: 31,
    statusOtOffset: 0x48,
    statusLanguageOffset: 0x2d,
    moneyOffsetInMisc: 0x08,
    items: { name: "MyItem", id: 1, offset: 0x00400, length: 0x00b88 },
    misc: { name: "Misc", id: 11, offset: 0x04200, length: 0x00140 },
    boxLayout: { name: "BoxLayout", id: 12, offset: 0x04400, length: 0x00440 },
    myStatus: { name: "MyStatus", id: 17, offset: 0x14000, length: 0x00170 },
    party: { name: "Party", id: 18, offset: 0x14200, length: 0x0061c },
    boxData: { name: "BoxData", id: 53, offset: 0x22600, length: 0x34ad0 },
    footerCounterLow: 0x00000101,
    footerCounterHigh: 0x00000000,
    trainer: {
      name: "Calem",
      tid: 13579,
      sid: 24680,
      gender: 0,
      money: 24500,
      badgeOrStampValue: 0b0000_0111, // 3 Kalos Gym Badges
    },
    bagItems: [
      { pouchOffset: 0x000, itemId: 4, count: 10 }, // Poké Ball x10 (Items)
      { pouchOffset: 0x004, itemId: 78, count: 3 }, // Escape Rope x3 (Items)
      { pouchOffset: 0x968, itemId: 17, count: 5 }, // Potion x5 (Medicine)
      { pouchOffset: 0x96c, itemId: 50, count: 4 }, // Rare Candy x4 (Medicine)
      { pouchOffset: 0xa68, itemId: 155, count: 6 }, // Oran Berry x6 (Berries)
    ],
    partyMons: [
      {
        species: 657, // Frogadier
        level: 24,
        growthRate: "medium-slow",
        baseStats: { hp: 54, attack: 63, defense: 52, speed: 97, spAtk: 83, spDef: 56 },
        ec: 0x1a2b3c4d,
        pid: 0x24681357,
        abilityId: 67, // Torrent
        abilityNumber: 1,
        nature: 10, // Timid
        genderBits: 0,
        heldItemId: 243, // Mystic Water
        moves: [352, 98, 122, 496], // Water Pulse, Quick Attack, Lick, Round
        movePps: [20, 30, 30, 15],
        ivs: { hp: 24, attack: 14, defense: 20, speed: 30, spAtk: 28, spDef: 22 },
        evs: { hp: 4, attack: 0, defense: 0, speed: 52, spAtk: 48, spDef: 0 },
        nickname: "Kero",
        friendship: 140,
        metLocationId: 10, // Aquacorde Town
        metLevel: 5,
        ballId: 4,
      },
      {
        species: 662, // Fletchinder
        level: 22,
        growthRate: "medium-slow",
        baseStats: { hp: 62, attack: 73, defense: 55, speed: 84, spAtk: 56, spDef: 52 },
        ec: 0x2b3c4d5e,
        pid: 0x35792468,
        abilityId: 49, // Flame Body
        abilityNumber: 1,
        nature: 3, // Adamant
        genderBits: 1,
        heldItemId: 155, // Oran Berry
        moves: [488, 64, 98, 355], // Flame Charge, Peck, Quick Attack, Roost
        movePps: [20, 35, 30, 10],
        ivs: { hp: 21, attack: 29, defense: 18, speed: 27, spAtk: 11, spDef: 16 },
        evs: { hp: 0, attack: 40, defense: 0, speed: 44, spAtk: 0, spDef: 0 },
        nickname: "Ember",
        friendship: 115,
        metLocationId: 12, // Kalos Route 2
        metLevel: 3,
        ballId: 4,
      },
    ],
    boxMons: [
      {
        boxIndex: 0,
        boxSlot: 0,
        mon: {
          species: 25, // Pikachu
          level: 15,
          growthRate: "medium",
          baseStats: { hp: 35, attack: 55, defense: 40, speed: 90, spAtk: 50, spDef: 50 },
          ec: 0x3c4d5e6f,
          pid: 0x46803579,
          abilityId: 9, // Static
          abilityNumber: 1,
          nature: 15, // Modest
          genderBits: 0,
          heldItemId: 0,
          moves: [84, 98, 486, 86], // Thunder Shock, Quick Attack, Electro Ball, Thunder Wave
          movePps: [30, 30, 10, 20],
          ivs: { hp: 18, attack: 12, defense: 19, speed: 26, spAtk: 25, spDef: 20 },
          evs: { hp: 0, attack: 0, defense: 0, speed: 16, spAtk: 12, spDef: 0 },
          nickname: "Spark",
          friendship: 70,
          metLocationId: 14, // Santalune Forest
          metLevel: 4,
          ballId: 4,
        },
      },
    ],
  },

  /**
   * Pokémon Omega Ruby (Gen 6, SaveBlockAccessor6AO, fileSize = 0x76000)
   * GameVersion byte = 27 (Omega Ruby)
   * MyItem pouches: Items 0x000..0x640, Key 0x640..0x7C0, TM/HM 0x7C0..0x970,
   *                 Medicine 0x970..0xA70, Berries 0xA70..0xB90.
   */
  "omega-ruby": {
    game: "omega-ruby",
    generation: 6,
    fileSize: 0x76000,
    gameVersionByte: 27,
    boxCount: 31,
    statusOtOffset: 0x48,
    statusLanguageOffset: 0x2d,
    moneyOffsetInMisc: 0x08,
    items: { name: "MyItem", id: 1, offset: 0x00400, length: 0x00b90 },
    misc: { name: "Misc", id: 11, offset: 0x04200, length: 0x00130 },
    boxLayout: { name: "BoxLayout", id: 12, offset: 0x04400, length: 0x00440 },
    myStatus: { name: "MyStatus", id: 17, offset: 0x14000, length: 0x00170 },
    party: { name: "Party", id: 18, offset: 0x14200, length: 0x0061c },
    boxData: { name: "BoxData", id: 56, offset: 0x33000, length: 0x34ad0 },
    footerCounterLow: 0x00000102,
    footerCounterHigh: 0x00000000,
    trainer: {
      name: "Brendan",
      tid: 24681,
      sid: 35791,
      gender: 0,
      money: 31200,
      badgeOrStampValue: 0b0000_1111, // 4 Hoenn Gym Badges
    },
    bagItems: [
      { pouchOffset: 0x000, itemId: 3, count: 8 }, // Great Ball x8 (Items)
      { pouchOffset: 0x004, itemId: 76, count: 4 }, // Super Repel x4 (Items)
      { pouchOffset: 0x970, itemId: 26, count: 6 }, // Super Potion x6 (Medicine)
      { pouchOffset: 0x974, itemId: 50, count: 3 }, // Rare Candy x3 (Medicine)
      { pouchOffset: 0xa70, itemId: 158, count: 5 }, // Sitrus Berry x5 (Berries)
    ],
    partyMons: [
      {
        species: 259, // Marshtomp
        level: 26,
        growthRate: "medium-slow",
        baseStats: { hp: 70, attack: 85, defense: 70, speed: 50, spAtk: 60, spDef: 70 },
        ec: 0x4d5e6f70,
        pid: 0x51926374,
        abilityId: 67, // Torrent
        abilityNumber: 1,
        nature: 7, // Relaxed
        genderBits: 0,
        heldItemId: 237, // Soft Sand
        moves: [341, 55, 157, 117], // Mud Shot, Water Gun, Rock Slide, Bide
        movePps: [15, 25, 10, 10],
        ivs: { hp: 28, attack: 26, defense: 27, speed: 15, spAtk: 19, spDef: 24 },
        evs: { hp: 56, attack: 48, defense: 24, speed: 0, spAtk: 0, spDef: 0 },
        nickname: "Muddy",
        friendship: 155,
        metLocationId: 204, // Hoenn Route 101
        metLevel: 5,
        ballId: 4,
      },
      {
        species: 277, // Swellow
        level: 24,
        growthRate: "medium-slow",
        baseStats: { hp: 60, attack: 85, defense: 60, speed: 125, spAtk: 50, spDef: 50 },
        ec: 0x5e6f7081,
        pid: 0x62037485,
        abilityId: 62, // Guts
        abilityNumber: 1,
        nature: 13, // Jolly
        genderBits: 1,
        heldItemId: 158, // Sitrus Berry
        moves: [17, 98, 332, 283], // Wing Attack, Quick Attack, Aerial Ace, Endeavor
        movePps: [35, 30, 20, 5],
        ivs: { hp: 20, attack: 30, defense: 17, speed: 31, spAtk: 9, spDef: 18 },
        evs: { hp: 0, attack: 60, defense: 0, speed: 64, spAtk: 0, spDef: 0 },
        nickname: "Gale",
        friendship: 130,
        metLocationId: 282, // Petalburg Woods
        metLevel: 6,
        ballId: 3, // Great Ball
      },
    ],
    boxMons: [
      {
        boxIndex: 0,
        boxSlot: 0,
        mon: {
          species: 280, // Ralts
          level: 12,
          growthRate: "slow",
          baseStats: { hp: 28, attack: 25, defense: 25, speed: 40, spAtk: 45, spDef: 35 },
          ec: 0x6f708192,
          pid: 0x73148596,
          abilityId: 36, // Trace
          abilityNumber: 2,
          nature: 10, // Timid
          genderBits: 1,
          heldItemId: 0,
          moves: [93, 104, 100, 574], // Confusion, Double Team, Teleport, Disarming Voice
          movePps: [25, 15, 20, 15],
          ivs: { hp: 16, attack: 8, defense: 14, speed: 28, spAtk: 29, spDef: 23 },
          evs: { hp: 0, attack: 0, defense: 0, speed: 8, spAtk: 12, spDef: 0 },
          nickname: "Aether",
          friendship: 70,
          metLocationId: 206, // Hoenn Route 102
          metLevel: 4,
          ballId: 4,
        },
      },
    ],
  },

  /**
   * Pokémon Sun (Gen 7, SaveBlockAccessor7SM, fileSize = 0x6BE00)
   * GameVersion byte = 30 (Sun)
   * MyItem pouches (32-bit bitpacked): Items 0x000..0x6B8, Key 0x6B8..0x998,
   *                 TMs 0x998..0xB48, Medicine 0xB48..0xC48, Berries 0xC48..0xD68, Z-Crystals 0xD68..0xDE0.
   */
  sun: {
    game: "sun",
    generation: 7,
    fileSize: 0x6be00,
    gameVersionByte: 30,
    boxCount: 32,
    statusOtOffset: 0x38,
    statusLanguageOffset: 0x35,
    moneyOffsetInMisc: 0x04,
    items: { name: "MyItem", id: 0, offset: 0x00000, length: 0x00de0 },
    myStatus: { name: "MyStatus", id: 3, offset: 0x01200, length: 0x000c0 },
    party: { name: "Party", id: 4, offset: 0x01400, length: 0x0061c },
    misc: { name: "Misc", id: 9, offset: 0x04000, length: 0x00200 },
    boxLayout: { name: "BoxLayout", id: 13, offset: 0x04800, length: 0x005e6 },
    boxData: { name: "BoxData", id: 14, offset: 0x04e00, length: 0x36600 },
    footerCounterLow: 0x00000103,
    footerCounterHigh: 0x00000000,
    trainer: {
      name: "Sun",
      tid: 31415,
      sid: 27182,
      gender: 0,
      money: 42800,
      // Trainer Passport Stamps word at Misc+0x08: bits 5 & 6 = Melemele & Akala Grand Trials (2)
      badgeOrStampValue: (0b00110 << 4) | 0x01,
    },
    bagItems: [
      { pouchOffset: 0x000, itemId: 2, count: 6, gen7UpperFlags: 0x00100000 }, // Ultra Ball x6
      { pouchOffset: 0x004, itemId: 4, count: 12 }, // Poké Ball x12
      { pouchOffset: 0xb48, itemId: 25, count: 4 }, // Hyper Potion x4 (Medicine)
      { pouchOffset: 0xb4c, itemId: 50, count: 5, gen7UpperFlags: 0x40200000 }, // Rare Candy x5 (isNew + freeSpace)
      { pouchOffset: 0xc48, itemId: 158, count: 8 }, // Sitrus Berry x8 (Berries)
    ],
    partyMons: [
      {
        species: 723, // Dartrix
        level: 25,
        growthRate: "medium-slow",
        baseStats: { hp: 78, attack: 75, defense: 75, speed: 52, spAtk: 70, spDef: 70 },
        ec: 0x708192a3,
        pid: 0x842596a7,
        abilityId: 65, // Overgrow
        abilityNumber: 1,
        nature: 13, // Jolly
        genderBits: 0,
        heldItemId: 239, // Miracle Seed
        moves: [75, 365, 466, 235], // Razor Leaf, Pluck, Ominous Wind, Synthesis
        movePps: [25, 20, 5, 5],
        ivs: { hp: 25, attack: 29, defense: 22, speed: 27, spAtk: 15, spDef: 21 },
        evs: { hp: 32, attack: 52, defense: 0, speed: 44, spAtk: 0, spDef: 0 },
        nickname: "Quill",
        friendship: 145,
        metLocationId: 24, // Iki Town
        metLevel: 5,
        ballId: 4,
      },
      {
        species: 745, // Lycanroc (Midday Form)
        level: 26,
        growthRate: "medium",
        baseStats: { hp: 75, attack: 115, defense: 65, speed: 112, spAtk: 55, spDef: 65 },
        ec: 0x8192a3b4,
        pid: 0x9536a7b8,
        abilityId: 51, // Keen Eye
        abilityNumber: 1,
        nature: 3, // Adamant
        genderBits: 0,
        formIndex: 0,
        heldItemId: 238, // Hard Stone
        moves: [709, 44, 317, 98], // Accelerock, Bite, Rock Tomb, Quick Attack
        movePps: [20, 25, 15, 30],
        ivs: { hp: 22, attack: 31, defense: 19, speed: 29, spAtk: 10, spDef: 18 },
        evs: { hp: 4, attack: 64, defense: 0, speed: 56, spAtk: 0, spDef: 0 },
        nickname: "Sol",
        friendship: 120,
        metLocationId: 34, // Ten Carat Hill
        metLevel: 11,
        ballId: 2, // Ultra Ball
      },
    ],
    boxMons: [
      {
        boxIndex: 0,
        boxSlot: 0,
        mon: {
          species: 736, // Grubbin
          level: 14,
          growthRate: "medium",
          baseStats: { hp: 47, attack: 62, defense: 45, speed: 46, spAtk: 55, spDef: 45 },
          ec: 0x92a3b4c5,
          pid: 0xa647b8c9,
          abilityId: 68, // Swarm
          abilityNumber: 1,
          nature: 15, // Modest
          genderBits: 1,
          heldItemId: 0,
          moves: [81, 189, 44, 450], // String Shot, Mud-Slap, Bite, Bug Bite
          movePps: [40, 10, 25, 20],
          ivs: { hp: 19, attack: 13, defense: 21, speed: 17, spAtk: 27, spDef: 20 },
          evs: { hp: 0, attack: 0, defense: 8, speed: 0, spAtk: 16, spDef: 0 },
          nickname: "Volt",
          friendship: 70,
          metLocationId: 6, // Alola Route 1
          metLevel: 4,
          ballId: 4,
        },
      },
    ],
  },

  /**
   * Pokémon Ultra Sun (Gen 7, SaveBlockAccessor7USUM, fileSize = 0x6CC00)
   * GameVersion byte = 32 (Ultra Sun)
   * PKHeX PlayerBag7USUM MyItem pouches (32-bit bitpacked): Items 0x000..0x6AC, Key 0x6AC..0x9C4,
   *                 TMs 0x9C4..0xB74, Medicine 0xB74..0xC64, Berries 0xC64..0xD70,
   *                 Z-Crystals 0xD70..0xDFC, Rotom Powers 0xDFC..0xE28.
   */
  "ultra-sun": {
    game: "ultra-sun",
    generation: 7,
    fileSize: 0x6cc00,
    gameVersionByte: 32,
    boxCount: 32,
    statusOtOffset: 0x38,
    statusLanguageOffset: 0x35,
    moneyOffsetInMisc: 0x04,
    items: { name: "MyItem", id: 0, offset: 0x00000, length: 0x00e28 },
    myStatus: { name: "MyStatus", id: 3, offset: 0x01400, length: 0x000c0 },
    party: { name: "Party", id: 4, offset: 0x01600, length: 0x0061c },
    misc: { name: "Misc", id: 9, offset: 0x04400, length: 0x001fc },
    boxLayout: { name: "BoxLayout", id: 13, offset: 0x04c00, length: 0x005e6 },
    boxData: { name: "BoxData", id: 14, offset: 0x05200, length: 0x36600 },
    footerCounterLow: 0x00000104,
    footerCounterHigh: 0x00000000,
    trainer: {
      name: "Selene",
      tid: 42424,
      sid: 16180,
      gender: 1,
      money: 58600,
      // Trainer Passport Stamps word at Misc+0x08: bits 5, 6, 7 = Melemele, Akala, Ula'ula Grand Trials (3)
      badgeOrStampValue: (0b01110 << 4) | 0x03,
    },
    bagItems: [
      { pouchOffset: 0x000, itemId: 15, count: 7, gen7UpperFlags: 0x00300000 }, // Quick Ball x7
      { pouchOffset: 0x004, itemId: 13, count: 5 }, // Dusk Ball x5
      { pouchOffset: 0xb74, itemId: 23, count: 3 }, // Full Restore x3 (Medicine)
      { pouchOffset: 0xb78, itemId: 50, count: 6, gen7UpperFlags: 0x40400000 }, // Rare Candy x6
      { pouchOffset: 0xc64, itemId: 157, count: 4 }, // Lum Berry x4 (Berries)
    ],
    partyMons: [
      {
        species: 726, // Torracat
        level: 28,
        growthRate: "medium-slow",
        baseStats: { hp: 65, attack: 85, defense: 50, speed: 90, spAtk: 80, spDef: 50 },
        ec: 0xa3b4c5d6,
        pid: 0xb758c9da,
        abilityId: 66, // Blaze
        abilityNumber: 1,
        nature: 3, // Adamant
        genderBits: 0,
        heldItemId: 249, // Charcoal
        moves: [424, 44, 24, 122], // Fire Fang, Bite, Double Kick, Lick
        movePps: [15, 25, 30, 30],
        ivs: { hp: 23, attack: 30, defense: 18, speed: 28, spAtk: 16, spDef: 20 },
        evs: { hp: 16, attack: 72, defense: 0, speed: 60, spAtk: 0, spDef: 0 },
        nickname: "Blaze",
        friendship: 160,
        metLocationId: 6, // Alola Route 1
        metLevel: 5,
        ballId: 4,
      },
      {
        species: 701, // Hawlucha
        level: 27,
        growthRate: "medium",
        baseStats: { hp: 78, attack: 92, defense: 75, speed: 118, spAtk: 74, spDef: 63 },
        ec: 0xb4c5d6e7,
        pid: 0xc869daeb,
        abilityId: 84, // Unburden
        abilityNumber: 2,
        nature: 13, // Jolly
        genderBits: 1,
        heldItemId: 158, // Sitrus Berry
        moves: [560, 17, 280, 355], // Flying Press, Wing Attack, Brick Break, Roost
        movePps: [10, 35, 15, 10],
        ivs: { hp: 26, attack: 29, defense: 21, speed: 31, spAtk: 12, spDef: 19 },
        evs: { hp: 0, attack: 68, defense: 4, speed: 68, spAtk: 0, spDef: 0 },
        nickname: "Lucha",
        friendship: 125,
        metLocationId: 12, // Alola Route 2
        metLevel: 10,
        ballId: 15, // Quick Ball
      },
    ],
    boxMons: [
      {
        boxIndex: 0,
        boxSlot: 0,
        mon: {
          species: 686, // Inkay
          level: 18,
          growthRate: "medium",
          baseStats: { hp: 53, attack: 54, defense: 53, speed: 45, spAtk: 37, spDef: 46 },
          ec: 0xc5d6e7f8,
          pid: 0xd97aebfc,
          abilityId: 126, // Contrary
          abilityNumber: 1,
          nature: 23, // Careful
          genderBits: 0,
          heldItemId: 0,
          moves: [492, 60, 576, 115], // Foul Play, Psybeam, Topsy-Turvy, Reflect
          movePps: [15, 20, 20, 20],
          ivs: { hp: 27, attack: 24, defense: 22, speed: 14, spAtk: 11, spDef: 28 },
          evs: { hp: 20, attack: 12, defense: 0, speed: 0, spAtk: 0, spDef: 16 },
          nickname: "Topsy",
          friendship: 70,
          metLocationId: 6, // Alola Route 1 (Hau'oli Outskirts)
          metLevel: 7,
          ballId: 13, // Dusk Ball
        },
      },
    ],
  },
};

// ---------------------------------------------------------------------------
// Main Save Builder
// ---------------------------------------------------------------------------

/**
 * Generate a deterministic synthetic Gen 6 / Gen 7 decrypted 3DS `main` save file.
 *
 * @param game - One of `'x'`, `'omega-ruby'`, `'sun'`, or `'ultra-sun'`.
 * @returns Exact-sized decrypted `main` save buffer (`Uint8Array`) with populated
 *          MyItem, Misc, BoxLayout, MyStatus, Party, and BoxData blocks and valid
 *          BEEF descriptors + CRC-16 checksums.
 */
export function threeDS(game: ThreeDSGame): Uint8Array {
  const layout = LAYOUTS[game];
  if (!layout) {
    throw new Error(`Unsupported 3DS game layout: ${String(game)}`);
  }

  const bytes = new Uint8Array(layout.fileSize);
  const view = new DataView(bytes.buffer);

  // 1. MyItem (Bag pouches)
  for (const item of layout.bagItems) {
    const pos = layout.items.offset + item.pouchOffset;
    if (layout.generation === 6) {
      view.setUint16(pos, item.itemId, true);
      view.setUint16(pos + 2, item.count, true);
    } else {
      const upper = (item.gen7UpperFlags ?? 0) & 0xfff00000;
      const packed = (upper | ((item.count & 0x3ff) << 10) | (item.itemId & 0x3ff)) >>> 0;
      view.setUint32(pos, packed, true);
    }
  }

  // 2. Misc (Money + Badges / Grand Trial Stamps)
  view.setUint32(layout.misc.offset + layout.moneyOffsetInMisc, layout.trainer.money >>> 0, true);
  if (layout.generation === 6) {
    bytes[layout.misc.offset + 0x0c] = layout.trainer.badgeOrStampValue & 0xff;
  } else {
    view.setUint32(layout.misc.offset + 0x08, layout.trainer.badgeOrStampValue >>> 0, true);
  }

  // 3. BoxLayout (Box names, wallpapers, unlocked count, current box)
  for (let b = 0; b < layout.boxCount; b += 1) {
    writeUtf16LeString(
      view,
      layout.boxLayout.offset + b * BOX_NAME_STRIDE,
      `Box ${b + 1}`,
      BOX_NAME_CODE_UNITS,
    );
    bytes[layout.boxLayout.offset + layout.boxCount * BOX_NAME_STRIDE + b] = b & 0x0f;
  }
  if (layout.generation === 6) {
    // Gen 6 BoxLayout trailing metadata: BoxesUnlocked (+0x43D), CurrentBox (+0x43E)
    bytes[layout.boxLayout.offset + 0x43d] = layout.boxCount;
    bytes[layout.boxLayout.offset + 0x43e] = 0;
  }

  // 4. MyStatus (TID, SID, GameVersion, Gender, Language, Trainer Name)
  const statusOff = layout.myStatus.offset;
  view.setUint16(statusOff + 0x00, layout.trainer.tid, true);
  view.setUint16(statusOff + 0x02, layout.trainer.sid, true);
  bytes[statusOff + 0x04] = layout.gameVersionByte;
  bytes[statusOff + 0x05] = layout.trainer.gender;
  bytes[statusOff + layout.statusLanguageOffset] = LANGUAGE_ENGLISH;
  writeUtf16LeString(view, statusOff + layout.statusOtOffset, layout.trainer.name, NAME_CODE_UNITS);

  // 5. Party (up to 6 × 260-byte encrypted PK6/PK7 entries + party count at +0x618)
  const partyCount = Math.min(MAX_PARTY_SLOTS, layout.partyMons.length);
  for (let i = 0; i < partyCount; i += 1) {
    const encoded = buildEncryptedPk67(
      layout.partyMons[i],
      layout.trainer,
      layout.gameVersionByte,
      true,
    );
    bytes.set(encoded, layout.party.offset + i * PK67_PARTY_SIZE);
  }
  bytes[layout.party.offset + MAX_PARTY_SLOTS * PK67_PARTY_SIZE] = partyCount;

  // 6. BoxData (31/32 × 30 × 232-byte encrypted stored PK6/PK7 slots)
  for (const entry of layout.boxMons) {
    const encoded = buildEncryptedPk67(
      entry.mon,
      layout.trainer,
      layout.gameVersionByte,
      false,
    );
    const slotOffset =
      layout.boxData.offset + (entry.boxIndex * BOX_SLOTS + entry.boxSlot) * PK67_STORED_SIZE;
    bytes.set(encoded, slotOffset);
  }

  // 7. BEEF Footer (last 0x200 bytes): counter, 0x42454546 magic, and 8-byte block descriptors
  const footerOff = layout.fileSize - BEEF_FOOTER_SIZE;
  view.setUint32(footerOff + 0x00, layout.footerCounterLow >>> 0, true);
  view.setUint32(footerOff + 0x04, layout.footerCounterHigh >>> 0, true);
  view.setUint32(footerOff + BEEF_MAGIC_REL_OFFSET, BEEF_MAGIC_U32_LE, true);

  const knownBlocks: readonly BlockDescriptor[] = [
    layout.items,
    layout.misc,
    layout.boxLayout,
    layout.myStatus,
    layout.party,
    layout.boxData,
  ];
  const crcFn = layout.generation === 6 ? crc16CcittFalse : crc16Invert;

  for (const block of knownBlocks) {
    const descOff = footerOff + BEEF_TABLE_REL_OFFSET + block.id * 8;
    const crc = crcFn(bytes, block.offset, block.length);
    view.setUint32(descOff + 0x00, block.length >>> 0, true);
    view.setUint16(descOff + 0x04, block.id, true);
    view.setUint16(descOff + 0x06, crc, true);
  }

  return bytes;
}
