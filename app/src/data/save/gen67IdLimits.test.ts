import { describe, expect, it } from "vitest";
import {
  BLOCK_SHUFFLE_ORDERS,
  crc16Ccitt,
  crc16Invert,
  cryptGen45Words,
  decryptPk6789,
  sumUint16Words,
  unshuffleBlocks,
} from "./crypto";
import { parseSaveBuffer } from "./detect";
import { applySaveEdits, inspectSaveBufferForEditor } from "./editor";
import {
  buildSaveEditorCatalogs,
  encodeGen67String,
  getSaveEditorMaxSpeciesId,
  packIvWord,
} from "./editorHelpers";
import {
  GEN67_ID_LIMITS,
  GEN6_ORAS_SIZE,
  GEN6_XY_SIZE,
  GEN7_SM_SIZE,
  GEN7_USUM_SIZE,
  type Gen67Variant,
} from "./gen67";
import { SaveParseError } from "./types";
import { patchGen67Save } from "./writerGen67";

interface GamePairSpec {
  variant: Gen67Variant;
  label: string;
  generation: 6 | 7;
  fileSize: number;
  versionByte: number;
  statusOtOffset: number;
  myStatus: { id: number; offset: number; length: number };
  party: { id: number; offset: number; length: number };
  limits: {
    maxSpeciesId: number;
    maxItemId: number;
    maxMoveId: number;
    maxAbilityId: number;
  };
}

const GAME_PAIRS: readonly GamePairSpec[] = [
  {
    variant: "xy",
    label: "X/Y",
    generation: 6,
    fileSize: GEN6_XY_SIZE,
    versionByte: 24,
    statusOtOffset: 0x48,
    myStatus: { id: 17, offset: 0x14000, length: 0x170 },
    party: { id: 18, offset: 0x14200, length: 0x61c },
    limits: { maxSpeciesId: 721, maxItemId: 717, maxMoveId: 617, maxAbilityId: 188 },
  },
  {
    variant: "oras",
    label: "ORAS",
    generation: 6,
    fileSize: GEN6_ORAS_SIZE,
    versionByte: 27,
    statusOtOffset: 0x48,
    myStatus: { id: 17, offset: 0x14000, length: 0x170 },
    party: { id: 18, offset: 0x14200, length: 0x61c },
    limits: { maxSpeciesId: 721, maxItemId: 775, maxMoveId: 621, maxAbilityId: 191 },
  },
  {
    variant: "sm",
    label: "Sun/Moon",
    generation: 7,
    fileSize: GEN7_SM_SIZE,
    versionByte: 30,
    statusOtOffset: 0x38,
    myStatus: { id: 3, offset: 0x01200, length: 0x0c0 },
    party: { id: 4, offset: 0x01400, length: 0x61c },
    limits: { maxSpeciesId: 802, maxItemId: 920, maxMoveId: 719, maxAbilityId: 232 },
  },
  {
    variant: "usum",
    label: "USUM",
    generation: 7,
    fileSize: GEN7_USUM_SIZE,
    versionByte: 32,
    statusOtOffset: 0x38,
    myStatus: { id: 3, offset: 0x01400, length: 0x0c0 },
    party: { id: 4, offset: 0x01600, length: 0x61c },
    limits: { maxSpeciesId: 807, maxItemId: 959, maxMoveId: 728, maxAbilityId: 233 },
  },
];

// PKHeX ItemStorage6XY/6AO/7SM/7USUM.GetAllHeld minus Unreleased.
// Mega Glove (717) and Eon Flute (775) are not held items.
const MAX_HELD = { xy: 711, oras: 770, sm: 920, usum: 959 };

const TEST_EC = 0x12345678;
const TEST_PID = 0x87654321;
const TEST_OTID = ((22222 << 16) | 11111) >>> 0;

function blockCrcOffset(spec: GamePairSpec, blockId: number): number {
  return spec.fileSize - 0x200 + 0x14 + blockId * 8 + 6;
}

function computeCrc(spec: GamePairSpec, bytes: Uint8Array, offset: number, length: number): number {
  return spec.generation === 6
    ? crc16Ccitt(bytes, offset, length)
    : crc16Invert(bytes, offset, length);
}

function buildPk67PartyMon(opts: {
  ec?: number;
  species?: number;
  heldItemId?: number;
  abilityId?: number;
  moves?: number[];
  movePps?: number[];
  formIndex?: number;
  nickname?: string;
  level?: number;
  exp?: number;
}): Uint8Array {
  const ec = opts.ec ?? TEST_EC;
  const buf = new Uint8Array(0x104);
  const view = new DataView(buf.buffer);
  view.setUint32(0x00, ec, true);
  view.setUint16(0x04, 0, true);

  const shift = ((ec >>> 13) & 0x1f) % 24;
  const order = BLOCK_SHUFFLE_ORDERS[shift];
  const physFor = (logical: number) => 0x08 + order.indexOf(logical) * 56;
  const aOff = physFor(0);
  const bOff = physFor(1);
  const dOff = physFor(3);

  view.setUint16(aOff + 0x00, opts.species ?? 25, true);
  view.setUint16(aOff + 0x02, opts.heldItemId ?? 0, true);
  view.setUint32(aOff + 0x04, TEST_OTID, true);
  view.setUint32(aOff + 0x08, opts.exp ?? 2500, true);
  view.setUint8(aOff + 0x0c, opts.abilityId ?? 9);
  view.setUint32(aOff + 0x10, TEST_PID, true);
  view.setUint8(aOff + 0x14, 3); // Adamant
  if (opts.formIndex) view.setUint8(aOff + 0x15, opts.formIndex << 3);

  encodeGen67String(view, bOff + 0x00, opts.nickname ?? "Pika", 13);
  const moves = opts.moves ?? [33, 98];
  const pps = opts.movePps ?? [35, 30];
  moves.forEach((m, idx) => {
    if (idx < 4) {
      view.setUint16(bOff + 0x1a + idx * 2, m, true);
      view.setUint8(bOff + 0x22 + idx, pps[idx] ?? 20);
    }
  });
  view.setUint32(
    bOff + 0x34,
    packIvWord({ hp: 10, attack: 12, defense: 14, speed: 16, sp_atk: 18, sp_def: 20 }, false, 0),
    true,
  );
  view.setUint8(dOff + 0x1a, 70);

  const csum = sumUint16Words(view, 0x08, 0xe0);
  view.setUint16(0x06, csum, true);
  cryptGen45Words(view, 0x08, 0xe0, ec);

  view.setUint8(0xec, opts.level ?? 15);
  view.setUint16(0xf0, 40, true);
  view.setUint16(0xf2, 40, true);
  cryptGen45Words(view, 0xe8, 0x1c, ec);
  return buf;
}

function buildSyntheticGen67Save(spec: GamePairSpec, partyMons: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(spec.fileSize);
  const view = new DataView(bytes.buffer);
  const bo = spec.fileSize - 0x200;

  // MyStatus
  view.setUint16(spec.myStatus.offset + 0x00, 11111, true);
  view.setUint16(spec.myStatus.offset + 0x02, 22222, true);
  bytes[spec.myStatus.offset + 0x04] = spec.versionByte;
  encodeGen67String(view, spec.myStatus.offset + spec.statusOtOffset, "Tester", 13);

  // Party
  bytes[spec.party.offset + 6 * 0x104] = partyMons.length;
  partyMons.forEach((mon, idx) => {
    bytes.set(mon, spec.party.offset + idx * 0x104);
  });

  for (const blk of [spec.myStatus, spec.party]) {
    const desc = bo + 0x14 + blk.id * 8;
    view.setUint32(desc, blk.length, true);
    view.setUint16(desc + 4, blk.id, true);
    view.setUint16(desc + 6, computeCrc(spec, bytes, blk.offset, blk.length), true);
  }
  return bytes;
}

function changedByteOffsets(before: Uint8Array, after: Uint8Array): number[] {
  expect(after.length).toBe(before.length);
  const diffs: number[] = [];
  for (let i = 0; i < before.length; i += 1) {
    if (before[i] !== after[i]) diffs.push(i);
  }
  return diffs;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return ab;
}

describe("Gen 6–7 per-game ID limits (PKHeX SAV6XY / SAV6AO / SAV7SM / SAV7USUM)", () => {
  it("matches PKHeX Legal constants for all four 3DS game pairs", () => {
    expect(GEN67_ID_LIMITS).toEqual({
      xy: { maxSpeciesId: 721, maxItemId: 717, maxMoveId: 617, maxAbilityId: 188 },
      oras: { maxSpeciesId: 721, maxItemId: 775, maxMoveId: 621, maxAbilityId: 191 },
      sm: { maxSpeciesId: 802, maxItemId: 920, maxMoveId: 719, maxAbilityId: 232 },
      usum: { maxSpeciesId: 807, maxItemId: 959, maxMoveId: 728, maxAbilityId: 233 },
    });
  });

  describe.each(GAME_PAIRS)("$label ($variant) writer enforcement", (spec) => {
    const ctx = spec.generation === 7 ? { allowUnsignedGen7Copy: true } as const : undefined;
    const monOff = spec.party.offset;
    const [aOff, bOff] = unshuffleBlocks(((TEST_EC >>> 13) & 0x1f) % 24, 0x08, 56);
    const partyCrcOff = blockCrcOffset(spec, spec.party.id);
    const monCrcRange = [monOff + 0x06, monOff + 0x07];
    const blockCrcRange = [partyCrcOff, partyCrcOff + 1];

    it("accepts held item at max byte-exactly and rejects max + 1 without modifying any byte", () => {
      const payload = buildSyntheticGen67Save(spec, [buildPk67PartyMon({})]);
      const parsed = parseSaveBuffer(toArrayBuffer(payload), "main");
      expect(parsed.gen67Variant).toBe(spec.variant);

      const original = payload.slice();
      const ok = patchGen67Save(payload, parsed, {
        pokemonEdits: { "party:0": { heldItemId: MAX_HELD[spec.variant] } },
      }, ctx);

      const allowed = new Set([monOff + aOff + 0x02, monOff + aOff + 0x03, ...monCrcRange, ...blockCrcRange]);
      const diffs = changedByteOffsets(original, ok.payload);
      expect(diffs.length).toBeGreaterThan(0);
      expect(diffs.every((off) => allowed.has(off))).toBe(true);
      expect(parseSaveBuffer(toArrayBuffer(ok.payload), "main").party[0].heldItemId).toBe(
        MAX_HELD[spec.variant],
      );

      // max + 1 rejected before modifying any byte
      const beforeReject = payload.slice();
      expect(() =>
        patchGen67Save(payload, parsed, {
          pokemonEdits: { "party:0": { heldItemId: spec.limits.maxItemId + 1 } },
        }, ctx),
      ).toThrow(SaveParseError);
      expect(changedByteOffsets(beforeReject, payload)).toEqual([]);

      // Gen 8–9 item id (reproduced bug: 1885) also rejected
      expect(() =>
        patchGen67Save(payload, parsed, {
          pokemonEdits: { "party:0": { heldItemId: 1885 } },
        }, ctx),
      ).toThrow(SaveParseError);
      expect(changedByteOffsets(beforeReject, payload)).toEqual([]);
    });

    it("accepts move at max byte-exactly and rejects max + 1 without modifying any byte", () => {
      const payload = buildSyntheticGen67Save(spec, [
        buildPk67PartyMon({ moves: [33, 98], movePps: [35, 30] }),
      ]);
      const parsed = parseSaveBuffer(toArrayBuffer(payload), "main");

      const original = payload.slice();
      const ok = patchGen67Save(payload, parsed, {
        pokemonEdits: { "party:0": { moveIds: [spec.limits.maxMoveId, 98] } },
      }, ctx);

      const allowed = new Set([
        monOff + bOff + 0x1a,
        monOff + bOff + 0x1b,
        monOff + bOff + 0x22, // slot 0 PP updated from 35 -> default 20
        ...monCrcRange,
        ...blockCrcRange,
      ]);
      const diffs = changedByteOffsets(original, ok.payload);
      expect(diffs.length).toBeGreaterThan(0);
      expect(diffs.every((off) => allowed.has(off))).toBe(true);
      expect(parseSaveBuffer(toArrayBuffer(ok.payload), "main").party[0].moveIds).toEqual([
        spec.limits.maxMoveId,
        98,
      ]);

      const beforeReject = payload.slice();
      expect(() =>
        patchGen67Save(payload, parsed, {
          pokemonEdits: { "party:0": { moveIds: [spec.limits.maxMoveId + 1, 98] } },
        }, ctx),
      ).toThrow(SaveParseError);
      expect(changedByteOffsets(beforeReject, payload)).toEqual([]);
    });

    it("accepts ability at max byte-exactly and rejects max + 1 without modifying any byte", () => {
      const payload = buildSyntheticGen67Save(spec, [buildPk67PartyMon({ abilityId: 9 })]);
      const parsed = parseSaveBuffer(toArrayBuffer(payload), "main");

      const original = payload.slice();
      const ok = patchGen67Save(payload, parsed, {
        pokemonEdits: { "party:0": { abilityId: spec.limits.maxAbilityId } },
      }, ctx);

      const allowed = new Set([monOff + aOff + 0x0c, ...monCrcRange, ...blockCrcRange]);
      const diffs = changedByteOffsets(original, ok.payload);
      expect(diffs.length).toBeGreaterThan(0);
      expect(diffs.every((off) => allowed.has(off))).toBe(true);
      expect(parseSaveBuffer(toArrayBuffer(ok.payload), "main").party[0].abilityId).toBe(
        spec.limits.maxAbilityId,
      );

      const beforeReject = payload.slice();
      expect(() =>
        patchGen67Save(payload, parsed, {
          pokemonEdits: { "party:0": { abilityId: spec.limits.maxAbilityId + 1 } },
        }, ctx),
      ).toThrow(SaveParseError);
      expect(changedByteOffsets(beforeReject, payload)).toEqual([]);
    });

    it("accepts species at max byte-exactly on form 0, rejects max + 1, and conservatively rejects species changes on alternate forms", () => {
      const payload = buildSyntheticGen67Save(spec, [buildPk67PartyMon({ species: 25, formIndex: 0 })]);
      const parsed = parseSaveBuffer(toArrayBuffer(payload), "main");

      const original = payload.slice();
      const ok = patchGen67Save(payload, parsed, {
        pokemonEdits: { "party:0": { speciesId: spec.limits.maxSpeciesId } },
      }, ctx);
      const allowed = new Set([monOff + aOff + 0x00, monOff + aOff + 0x01, ...monCrcRange, ...blockCrcRange]);
      const diffs = changedByteOffsets(original, ok.payload);
      expect(diffs.length).toBeGreaterThan(0);
      expect(diffs.every((off) => allowed.has(off))).toBe(true);
      expect(parseSaveBuffer(toArrayBuffer(ok.payload), "main").party[0].speciesNationalId).toBe(
        spec.limits.maxSpeciesId,
      );

      // max + 1 must throw rather than silently clamping
      const beforeReject = payload.slice();
      expect(() =>
        patchGen67Save(payload, parsed, {
          pokemonEdits: { "party:0": { speciesId: spec.limits.maxSpeciesId + 1 } },
        }, ctx),
      ).toThrow(SaveParseError);
      expect(changedByteOffsets(beforeReject, payload)).toEqual([]);

      // Non-zero formIndex: refuse species change conservatively, allow unrelated edits
      const altFormSave = buildSyntheticGen67Save(spec, [
        buildPk67PartyMon({ species: 25, formIndex: 2 }),
      ]);
      const altParsed = parseSaveBuffer(toArrayBuffer(altFormSave), "main");
      const altBefore = altFormSave.slice();
      expect(() =>
        patchGen67Save(altFormSave, altParsed, {
          pokemonEdits: { "party:0": { speciesId: 26 } },
        }, ctx),
      ).toThrow(SaveParseError);
      expect(changedByteOffsets(altBefore, altFormSave)).toEqual([]);

      const altNick = patchGen67Save(altFormSave, altParsed, {
        pokemonEdits: { "party:0": { nickname: "Cap" } },
      }, ctx);
      expect(parseSaveBuffer(toArrayBuffer(altNick.payload), "main").party[0]).toMatchObject({
        speciesNationalId: 25,
        formIndex: 2,
        nickname: "Cap",
      });
    });
  });

  it("leaves pre-existing out-of-range item, move, and ability byte-identical during unrelated edits while still rejecting new out-of-range edits", () => {
    const xySpec = GAME_PAIRS[0];
    const outOfRangeItem = 1885;
    const outOfRangeMove = 618;
    const outOfRangeAbility = 189;

    const payload = buildSyntheticGen67Save(xySpec, [
      buildPk67PartyMon({
        species: 656,
        heldItemId: outOfRangeItem,
        moves: [outOfRangeMove, 33],
        movePps: [15, 35],
        abilityId: outOfRangeAbility,
        nickname: "Kero",
        level: 15,
      }),
    ]);
    const snap = inspectSaveBufferForEditor(toArrayBuffer(payload), "main");
    expect(snap.pokemon[0]).toMatchObject({
      heldItemId: outOfRangeItem,
      moveIds: [outOfRangeMove, 33],
      abilityId: outOfRangeAbility,
    });

    // 1. Unrelated edit (nickname + level) succeeds and leaves out-of-range fields byte-identical
    const unrelated = applySaveEdits(snap, {
      pokemonEdits: { "party:0": { nickname: "Froggy", level: 25 } },
    });
    const repeated = applySaveEdits(snap, {
      pokemonEdits: { "party:0": { nickname: "Froggy", level: 25, heldItemId: outOfRangeItem } },
    });
    expect(changedByteOffsets(unrelated.bytes, repeated.bytes)).toEqual([]);
    const beforeDec = decryptPk6789(payload, xySpec.party.offset, 0x104, 0xe8, 56)!;
    const afterDec = decryptPk6789(unrelated.bytes, xySpec.party.offset, 0x104, 0xe8, 56)!;
    const [aOff, bOff] = beforeDec.blockOffsets;

    expect(afterDec.view.getUint16(aOff + 0x02, true)).toBe(outOfRangeItem);
    expect(afterDec.view.getUint8(aOff + 0x0c)).toBe(outOfRangeAbility);
    expect(afterDec.view.getUint16(bOff + 0x1a, true)).toBe(outOfRangeMove);
    expect(afterDec.view.getUint8(bOff + 0x22)).toBe(15); // slot 0 PP preserved
    expect(unrelated.reparsed.party[0]).toMatchObject({
      nickname: "Froggy",
      level: 25,
      heldItemId: outOfRangeItem,
      moveIds: [outOfRangeMove, 33],
      abilityId: outOfRangeAbility,
    });

    // 2. Editing move slot 2 while leaving untouched out-of-range move in slot 1 succeeds without fixing up slot 1
    const moveSlot2 = applySaveEdits(snap, {
      pokemonEdits: { "party:0": { moveIds: [outOfRangeMove, 98] } },
    });
    const slot2Dec = decryptPk6789(moveSlot2.bytes, xySpec.party.offset, 0x104, 0xe8, 56)!;
    expect(slot2Dec.view.getUint16(bOff + 0x1a, true)).toBe(outOfRangeMove);
    expect(slot2Dec.view.getUint8(bOff + 0x22)).toBe(15);
    expect(slot2Dec.view.getUint16(bOff + 0x1c, true)).toBe(98);

    // 3. Setting a new out-of-range value on the same save is rejected without altering snapshot bytes
    const rawBefore = snap.rawBytes.slice();
    expect(() =>
      applySaveEdits(snap, { pokemonEdits: { "party:0": { heldItemId: 718 } } }),
    ).toThrow(SaveParseError);
    expect(() =>
      applySaveEdits(snap, { pokemonEdits: { "party:0": { moveIds: [outOfRangeMove, 619] } } }),
    ).toThrow(SaveParseError);
    expect(() =>
      applySaveEdits(snap, { pokemonEdits: { "party:0": { abilityId: 190 } } }),
    ).toThrow(SaveParseError);
    expect(changedByteOffsets(rawBefore, snap.rawBytes)).toEqual([]);
  });

  it("lets an already-known out-of-range move shift slots when an earlier move is cleared, while still rejecting new out-of-range moves", () => {
    const xySpec = GAME_PAIRS[0];
    const outOfRangeMove = 618;
    const payload = buildSyntheticGen67Save(xySpec, [
      buildPk67PartyMon({
        species: 656,
        moves: [33, outOfRangeMove, 98, 42],
        movePps: [35, 15, 30, 20],
        nickname: "Kero",
        level: 15,
      }),
    ]);
    const snap = inspectSaveBufferForEditor(toArrayBuffer(payload), "main");

    // Clearing slot 1 makes the editor send the remaining moves compacted: [618, 98, 42].
    const cleared = applySaveEdits(snap, {
      pokemonEdits: { "party:0": { moveIds: [outOfRangeMove, 98, 42] } },
    });
    const dec = decryptPk6789(cleared.bytes, xySpec.party.offset, 0x104, 0xe8, 56)!;
    const bOff = dec.blockOffsets[1];
    expect([0, 1, 2, 3].map((i) => dec.view.getUint16(bOff + 0x1a + i * 2, true))).toEqual([
      outOfRangeMove,
      98,
      42,
      0,
    ]);

    // A move the Pokémon does not already know is still checked against the game's maximum.
    expect(() =>
      applySaveEdits(snap, { pokemonEdits: { "party:0": { moveIds: [619, 98, 42] } } }),
    ).toThrow(SaveParseError);
  });

  it("never modifies the caller's bytes when a patch is rejected, even for a Node Buffer input", () => {
    const smSpec = GAME_PAIRS[2];
    const payload = Buffer.from(
      buildSyntheticGen67Save(smSpec, [
        buildPk67PartyMon({ ec: 0x11111111, species: 722, nickname: "Rowlet" }),
        buildPk67PartyMon({ ec: 0x22222222, species: 725, nickname: "Litten" }),
      ]),
    );
    const parsed = parseSaveBuffer(toArrayBuffer(payload), "main");
    const before = new Uint8Array(payload);

    expect(() =>
      patchGen67Save(payload, parsed, {
        pokemonEdits: {
          "party:0": { nickname: "Dartrix" },
          "party:1": { moveIds: [742] },
        },
      }, { allowUnsignedGen7Copy: true }),
    ).toThrow(SaveParseError);
    expect(changedByteOffsets(before, payload)).toEqual([]);
  });

  it("rejects an entire multi-Pokémon patch before modifying any byte if a later slot has an out-of-range ID", () => {
    const smSpec = GAME_PAIRS[2];
    const payload = buildSyntheticGen67Save(smSpec, [
      buildPk67PartyMon({ ec: 0x11111111, species: 722, nickname: "Rowlet" }),
      buildPk67PartyMon({ ec: 0x22222222, species: 725, nickname: "Litten" }),
    ]);
    const parsed = parseSaveBuffer(toArrayBuffer(payload), "main");
    const before = payload.slice();

    expect(() =>
      patchGen67Save(payload, parsed, {
        pokemonEdits: {
          "party:0": { nickname: "Dartrix" },
          "party:1": { moveIds: [742] }, // LGPE move (reproduced bug on Sun/Moon)
        },
      }, { allowUnsignedGen7Copy: true }),
    ).toThrow(SaveParseError);
    expect(changedByteOffsets(before, payload)).toEqual([]);
  });

  it("rejects wraparound, zero, and negative IDs instead of silently clamping or masking", () => {
    const xySpec = GAME_PAIRS[0];
    const payload = buildSyntheticGen67Save(xySpec, [buildPk67PartyMon({})]);
    const parsed = parseSaveBuffer(toArrayBuffer(payload), "main");
    const before = payload.slice();

    for (const badEdit of [
      { abilityId: 257 }, // previously masked with & 0xff to ability 1
      { abilityId: 0 },
      { heldItemId: -1 },
      { moveIds: [-1] },
      { speciesId: 0 },
    ]) {
      expect(() =>
        patchGen67Save(payload, parsed, { pokemonEdits: { "party:0": badEdit } }),
      ).toThrow(SaveParseError);
      expect(changedByteOffsets(before, payload)).toEqual([]);
    }
  });
});

describe("buildSaveEditorCatalogs & getSaveEditorMaxSpeciesId", () => {
  it.each(GAME_PAIRS)(
    "bounds $label ($variant) held items, moves, abilities, and species to its exact PKHeX maxima",
    (spec) => {
      const catalogs = buildSaveEditorCatalogs(spec.generation, {}, spec.variant);

      const itemIds = new Set(catalogs.heldItems.map((i) => i.id));
      const moveIds = new Set(catalogs.moves.map((m) => m.id));
      const abilityIds = new Set(catalogs.abilities.map((a) => a.id));

      expect(Math.max(...itemIds)).toBeLessThanOrEqual(spec.limits.maxItemId);
      expect(Math.max(...itemIds)).toBe(MAX_HELD[spec.variant]);
      expect(itemIds.has(spec.limits.maxItemId + 1)).toBe(false);
      expect(itemIds.has(1885)).toBe(false);
      expect(itemIds.has(2479)).toBe(false);

      expect(Math.max(...moveIds)).toBeLessThanOrEqual(spec.limits.maxMoveId);
      expect(moveIds.has(spec.limits.maxMoveId)).toBe(true);
      expect(moveIds.has(spec.limits.maxMoveId + 1)).toBe(false);
      expect(moveIds.has(742)).toBe(false);

      expect(Math.max(...abilityIds)).toBeLessThanOrEqual(spec.limits.maxAbilityId);
      expect(abilityIds.has(spec.limits.maxAbilityId)).toBe(true);
      expect(abilityIds.has(spec.limits.maxAbilityId + 1)).toBe(false);

      expect(getSaveEditorMaxSpeciesId(spec.generation, spec.variant)).toBe(spec.limits.maxSpeciesId);
    },
  );

  it("falls back conservatively to X/Y for Gen 6 and Sun/Moon for Gen 7 when gen67Variant is omitted", () => {
    const gen6 = buildSaveEditorCatalogs(6);
    expect(Math.max(...gen6.heldItems.map((i) => i.id))).toBe(711);
    expect(Math.max(...gen6.moves.map((m) => m.id))).toBe(617);
    expect(Math.max(...gen6.abilities.map((a) => a.id))).toBe(188);
    expect(getSaveEditorMaxSpeciesId(6)).toBe(721);

    const gen7 = buildSaveEditorCatalogs(7);
    expect(Math.max(...gen7.heldItems.map((i) => i.id))).toBe(920);
    expect(Math.max(...gen7.moves.map((m) => m.id))).toBe(719);
    expect(Math.max(...gen7.abilities.map((a) => a.id))).toBe(232);
    expect(getSaveEditorMaxSpeciesId(7)).toBe(802);
  });

  it("uses holdable items and preserves move, ability and species bounds in Gen 3–5", () => {
    expect(Math.max(...buildSaveEditorCatalogs(3).heldItems.map((i) => i.id))).toBe(338);
    expect(Math.max(...buildSaveEditorCatalogs(3).moves.map((m) => m.id))).toBe(354);
    expect(Math.max(...buildSaveEditorCatalogs(3).abilities.map((a) => a.id))).toBe(77);
    expect(getSaveEditorMaxSpeciesId(3)).toBe(386);

    expect(Math.max(...buildSaveEditorCatalogs(4).heldItems.map((i) => i.id))).toBe(419);
    expect(Math.max(...buildSaveEditorCatalogs(4).moves.map((m) => m.id))).toBe(467);
    expect(Math.max(...buildSaveEditorCatalogs(4).abilities.map((a) => a.id))).toBe(123);
    expect(getSaveEditorMaxSpeciesId(4)).toBe(493);

    expect(Math.max(...buildSaveEditorCatalogs(5).heldItems.map((i) => i.id))).toBe(591);
    expect(Math.max(...buildSaveEditorCatalogs(5).moves.map((m) => m.id))).toBe(559);
    expect(Math.max(...buildSaveEditorCatalogs(5).abilities.map((a) => a.id))).toBe(164);
    expect(getSaveEditorMaxSpeciesId(5)).toBe(649);
  });
});
