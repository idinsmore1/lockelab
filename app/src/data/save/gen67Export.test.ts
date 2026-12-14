import { describe, expect, it } from "vitest";
import { threeDS } from "../../../scripts/synthetic/three_ds";
import { createNewRun } from "../../state/runStore";
import { loadTestBundle } from "../testBundle";
import { bytesEqual } from "./hash";
import {
  applySaveEdits,
  buildSaveWriteContext,
  inspectSaveBufferForEditor,
  SaveParseError,
  syncEditedSaveToRun,
} from "./index";
import { patchGen67Save } from "./writerGen67";

const patch = { trainerEdit: { money: 1_234_567 } };
const unsigned = { allowUnsignedGen7Copy: true } as const;

// The only changed fields in the pre-guard writer's output (db0b88fc) for these fixtures.
const layouts = {
  x: { money: 0x4208, crc: 0x65472, value: 0xbd48 },
  "omega-ruby": { money: 0x4208, crc: 0x75e72, value: 0x9546 },
  sun: { money: 0x4004, crc: 0x6bc62, value: 0xc9be },
  "ultra-sun": { money: 0x4404, crc: 0x6ca62, value: 0x173c },
};

function expectedBytes(game: keyof typeof layouts) {
  const expected = threeDS(game);
  const view = new DataView(expected.buffer);
  const { money, crc, value } = layouts[game];
  view.setUint32(money, patch.trainerEdit.money, true);
  view.setUint16(crc, value, true);
  return expected;
}

describe.each(["sun", "ultra-sun"] as const)("%s unsigned exports", (game) => {
  const bundle = loadTestBundle(game);
  const ctx = buildSaveWriteContext(bundle);

  it("rejects direct and normal editor writes without touching the input", () => {
    const original = threeDS(game);
    const snap = inspectSaveBufferForEditor(original, "main", ctx);
    expect(() => patchGen67Save(snap.rawBytes, snap.parsed, patch)).toThrow(SaveParseError);
    expect(bytesEqual(snap.rawBytes, original)).toBe(true);
    expect(() => applySaveEdits(snap, patch, ctx)).toThrow(/unsigned Gen 7 copy/i);
    expect(bytesEqual(snap.rawBytes, original)).toBe(true);
  });

  it("flags an explicit copy and preserves the previous output byte for byte", () => {
    const original = threeDS(game);
    const snap = inspectSaveBufferForEditor(original, "main", ctx);
    const direct = patchGen67Save(snap.rawBytes, snap.parsed, patch, unsigned);
    const copy = applySaveEdits(snap, patch, { ...ctx, ...unsigned });
    const expected = expectedBytes(game);
    expect(bytesEqual(direct.payload, expected)).toBe(true);
    expect(bytesEqual(copy.bytes, expected)).toBe(true);
    expect(bytesEqual(snap.rawBytes, original)).toBe(true);
    expect(direct.unsignedGen7Copy).toBe(true);
    expect(copy.unsignedGen7Copy).toBe(true);
  });

  it("refuses to sync an explicitly exported copy into the run", () => {
    const snap = inspectSaveBufferForEditor(threeDS(game), "main", ctx);
    const copy = applySaveEdits(snap, patch, { ...ctx, ...unsigned });
    const run = createNewRun(game, "Test", []);
    expect(() => syncEditedSaveToRun(run, copy, bundle)).toThrow(SaveParseError);
  });
});

it.each(["x", "omega-ruby"] as const)("keeps %s exports byte-identical and unflagged with either context", (game) => {
  const ctx = buildSaveWriteContext(loadTestBundle(game));
  const snap = inspectSaveBufferForEditor(threeDS(game), "main", ctx);
  const expected = expectedBytes(game);
  for (const options of [ctx, { ...ctx, ...unsigned }]) {
    const direct = patchGen67Save(snap.rawBytes, snap.parsed, patch, options);
    const result = applySaveEdits(snap, patch, options);
    expect(bytesEqual(direct.payload, expected)).toBe(true);
    expect(bytesEqual(result.bytes, expected)).toBe(true);
    expect(direct.unsignedGen7Copy).toBe(false);
    expect(result.unsignedGen7Copy).toBe(false);
  }
});
