import { describe, expect, it } from "vitest";
import { gb } from "../../../scripts/synthetic/gb";
import { gba } from "../../../scripts/synthetic/gba";
import { ds } from "../../../scripts/synthetic/ds";
import { threeDS } from "../../../scripts/synthetic/three_ds";
import { crc16Ccitt, crc16Invert, cryptGen45Words, hashOtBytes, sumUint16Words, unshuffleBlocks } from "./crypto";
import { applySaveEdits, inspectSaveBufferForEditor } from "./editor";
import { encodeGen12String, encodeGen3String, encodeGen4String, encodeGen5String, encodeGen67String } from "./editorHelpers";
import { detectGen4Layout } from "./gen4";
import { GEN5_LAYOUTS, gen5ChecksumTableCrcOffset } from "./gen5";
import { detectGen67Layout } from "./gen67";

const inspect = (bytes: Uint8Array) => inspectSaveBufferForEditor(bytes, "test.sav");
type Snapshot = ReturnType<typeof inspect>;
// Gen 7 output is an unsigned copy and has to be requested explicitly.
const copyCtx = (snap: Snapshot) => (snap.parsed.generation === 7 ? ({ allowUnsignedGen7Copy: true } as const) : undefined);
const rename = (bytes: Uint8Array) => {
  const snap = inspect(bytes);
  return applySaveEdits(snap, { trainerEdit: { name: "ROSE" } }, copyCtx(snap));
};
function exact(actual: Uint8Array, expected: Uint8Array) {
  expect(actual.length).toBe(expected.length);
  expect(actual.findIndex((byte, i) => byte !== expected[i]), "first unexpected byte").toBe(-1);
}

describe("trainer rename", () => {
  // Whole-file SHA-256 for the same money edit at 11be7db, before OT rewriting.
  const baselines = [
    [() => gb("yellow", 44), "78a4f7112e7e3ae20c0e0c6b4e5b35361288b064da1f304bafa0d6ae430aa624"],
    [() => gb("crystal", 44), "9428a08b592d8d53dacae9bc8ff6b811bf3b7dd5a10ed81a3b78ff01640a0370"],
    [() => gba("firered"), "e06639843a22c66478f388e453a47183ef9b48b5db96f66367b69175b963b02d"],
    [() => ds("heartgold"), "60097887f9bfeb51efa510d37774594a2612c41d385579d3f9bd82a63a7ed117"],
    [() => ds("black"), "79a1b8558a75fd104b8a61c62531c394fb671df3eb709b6f308a108a551883e9"],
    [() => threeDS("x"), "eb78bcfa05700c48a70bd5d5d6e5eccf9e99b9b27f148db1cfa56121f5f2d8d3"],
    [() => threeDS("sun"), "9c6ff4e3637a1456994fdb626d84d960e6e1ee0ebcdc9e215d7356742304222e"],
  ] as const;
  baselines.forEach(([make, digest], i) => {
    it(`Gen ${i + 1} preserves a money-only edit and rejects a lossy rename atomically`, async () => {
      const bytes = make();
      const snap = inspect(bytes);
      const edited = applySaveEdits(snap, { trainerEdit: { money: 3210 } }, copyCtx(snap));
      const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(edited.bytes));
      expect(Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("")).toBe(digest);
      const name = i === 3 ? "TOO-LONG" : "A🔥";
      expect(() => applySaveEdits(snap, { trainerEdit: { name, money: 3210 } }, copyCtx(snap))).toThrow(/character/i);
      exact(snap.rawBytes, bytes);
    });
  });

  for (const game of ["yellow", "gold", "crystal"] as const) {
    it(`${game} checks full OT bytes and ID across packed lists, daycare and mirrors`, () => {
      const data = gb(game, 44);
      const first = game === "yellow";
      const crystal = game === "crystal";
      const trainer = first ? 0x2598 : 0x200b;
      const party = first ? 0x2f2c : crystal ? 0x2865 : 0x288a;
      const current = first ? 0x30c0 : crystal ? 0x2d10 : 0x2d6c;
      const partyOt = party + 8 + 6 * (first ? 44 : 48);
      const boxOt = 22 + 20 * (first ? 33 : 32);
      const size = first ? 1122 : 1104;
      const names = [trainer, partyOt, current + boxOt, 0x4000 + boxOt, 0x6000 + boxOt];
      data.copyWithin(0x6000, current, current + size);
      for (const dest of [0x4000 + size, 0x4000 + 2 * size]) {
        data.copyWithin(dest, current, current + size);
        if (dest === 0x4000 + size) data[dest + boxOt + 10] ^= 1; // Same displayed name, different padding.
        else data[dest + 22 + (first ? 12 : 6)] ^= 1;
      }
      // Current and banked lists may disagree. Add an egg to the current copy only.
      if (!first) {
        data.set([2, 16, 0xfd, 0xff], current);
        data.copyWithin(current + 54, current + 22, current + 54);
        data.copyWithin(current + boxOt + 11, trainer, trainer + 11);
        names.push(current + boxOt + 11);
      }
      const dc = first ? 0x2cf4 : crystal ? 0x2a83 : 0x2aa8;
      data[dc] = first ? 1 : 0x21; // Egg prepared but not yet ready.
      if (!first) data[dc + 55] = 1;
      for (const nick of first ? [dc + 1] : [dc + 1, dc + 58, dc + 112]) {
        data.copyWithin(nick + 11, trainer, trainer + 11);
        data.copyWithin(nick + 22, current + 22, current + 22 + (first ? 33 : 32));
        names.push(nick + 11);
      }
      // Give the first daycare Pokémon DVs no party or box Pokémon has, so only it carries this identity.
      const dayMon = dc + 1 + 22;
      data.set([0x12, 0x34], dayMon + (first ? 0x1b : 0x15));
      const dayId = (data[dayMon + (first ? 12 : 6)] << 8) | data[dayMon + (first ? 13 : 7)];
      const dayIdentity = (ot: Uint8Array) => `g${first ? 1 : 2}:${dayId}:1234:${hashOtBytes(ot)}`;
      const dayBefore = dayIdentity(data.slice(trainer, trainer + 11));
      const seal = (bytes: Uint8Array) => {
        const sum = (a: number, b: number) => bytes.subarray(a, b).reduce((s, v) => s + v, 0);
        if (first) {
          bytes[0x3523] = ~sum(trainer, 0x3523);
          for (const bank of [0x4000, 0x6000]) {
            const end = bank + 6 * size;
            bytes[end] = ~sum(bank, end);
            for (let i = 0; i < 6; i++) bytes[end + 1 + i] = ~sum(bank + i * size, bank + (i + 1) * size);
          }
        } else {
          const view = new DataView(bytes.buffer);
          const checksum = sum(0x2009, crystal ? 0x2b83 : 0x2d69);
          view.setUint16(crystal ? 0x2d0d : 0x2d69, checksum, true);
          view.setUint16(crystal ? 0x1f0d : 0x7e6d, checksum, true);
          if (crystal) bytes.copyWithin(0x1209, 0x2009, 0x2b83);
          else {
            bytes.copyWithin(0x15c7, 0x2009, 0x222f);
            bytes.copyWithin(0x10e8, 0x288a, 0x2d69);
          }
        }
      };
      seal(data);
      const expected = data.slice();
      for (const off of names) expected.set(encodeGen12String("ROSE", 11), off);
      seal(expected);
      const result = rename(data);
      exact(result.bytes, expected);
      expect(result.identityRemap[inspect(data).parsed.party[0].saveIdentity]).toBe(result.reparsed.party[0].saveIdentity);
      // The daycare Pokémon is not listed by the parser, so its tracker link is remapped from its own bytes.
      expect(result.identityRemap[dayBefore]).toBe(dayIdentity(encodeGen12String("ROSE", 11)));
    });
  }

  it("caps Gen 1-2 trainer names at the naming screen's 7 characters", () => {
    for (const game of ["yellow", "crystal"] as const) {
      const bytes = gb(game, 44);
      const snap = inspect(bytes);
      expect(snap.trainer?.maxNameLength).toBe(7);
      expect(() => applySaveEdits(snap, { trainerEdit: { name: "ABCDEFGH" } })).toThrow(/7 characters/);
      exact(snap.rawBytes, bytes);
      expect(applySaveEdits(snap, { trainerEdit: { name: "ABCDEFG" } }).reparsed.trainerName).toBe("ABCDEFG");
    }
  });

  it("uses six-byte OT names and four box checksums per Japanese Gen 1 bank", () => {
    const data = new Uint8Array(0x8000);
    const trainer = 0x2598;
    const lastBox = 0x6000 + 3 * 1382;
    const ot = lastBox + 32 + 30 * 33;
    data[0x2842] = 0x80;
    data.set([1, 0x54, 0xff], lastBox);
    data[lastBox + 32] = 0x54;
    data.set([4, 2], 0x25fb);
    data.set([4, 2], lastBox + 32 + 12);
    const prepare = (name: string) => {
      for (const offset of [trainer, ot]) data.set(encodeGen12String(name, 6), offset);
      const check = (a: number, b: number) => ~data.subarray(a, b).reduce((n, v) => n + v, 0);
      data[0x3594] = check(trainer, 0x3594);
      data[0x7598] = check(0x6000, 0x7598);
      data.fill(0xff, 0x7599, 0x759c);
      data[0x759c] = check(lastBox, 0x7598);
      return data.slice();
    };
    const original = prepare("TEST");
    exact(rename(original).bytes, prepare("ROSE"));
  });

  for (const game of ["ruby", "emerald", "firered"] as const) {
    it(`${game} changes only OT headers, trainer and active sector checksums`, () => {
      const bytes = gba(game);
      const sector = (id: number) => (14 + (11 + id) % 14) * 4096;
      const party = sector(1) + (game === "firered" ? 0x38 : 0x238);
      const box = sector(5) + 4;
      const dc = { ruby: 0x2f9c, emerald: 0x3030, firered: 0x2f80 }[game];
      const owned = [party, box];
      const deposits = [dc, dc + (game === "ruby" ? 80 : 140)];
      if (game === "firered") deposits.push(0x3c98);
      for (const offset of deposits) {
        const dest = sector(4) + offset - 3 * 3968;
        bytes.copyWithin(dest, box, box + 80);
        owned.push(dest);
      }
      bytes.copyWithin(box + 80, box, box + 80);
      bytes[box + 80 + 20] ^= 1; // Traded, same ID.
      // Same name and public ID, different SID. Update the XOR key accordingly.
      bytes.copyWithin(box + 160, box, box + 80);
      bytes[box + 160 + 6] ^= 1;
      for (let i = 34; i < 80; i += 4) bytes[box + 160 + i] ^= 1;
      bytes[box + 26] = 0xaa; // Ignore trash beyond EOS.
      const seal = (data: Uint8Array) => {
        const view = new DataView(data.buffer);
        for (const id of [0, 1, 4, 5]) {
          const length = id === 0 ? 3884 : id === 4 ? 3848 : 3968;
          let sum = 0;
          for (let i = 0; i < length; i += 4) sum = (sum + view.getUint32(sector(id) + i, true)) >>> 0;
          view.setUint16(sector(id) + 0xff6, (sum >>> 16) + (sum & 65535), true);
        }
      };
      seal(bytes);
      const expected = bytes.slice();
      expected.set(encodeGen3String("ROSE", 8), sector(0));
      for (const off of owned) expected.set(encodeGen3String("ROSE", 7), off + 20);
      seal(expected);
      exact(rename(bytes).bytes, expected);
    });
  }

  // Build expected encrypted cores directly. The tail, padding and all other fields
  // must survive exactly, including those an ordinary Pokémon edit might recalculate.
  function changeCore(
    bytes: Uint8Array, offset: number, gen: number,
    edit: (v: DataView, a: number, c: number, d: number) => void,
  ) {
    const ds = gen <= 5;
    const size = ds ? 136 : 232;
    const v = new DataView(bytes.buffer, offset, size);
    const pid = v.getUint32(0, true);
    const crc = v.getUint16(6, true);
    cryptGen45Words(v, 8, size - 8, ds ? crc : pid);
    expect(sumUint16Words(v, 8, size - 8)).toBe(crc);
    const [a, , c, d] = unshuffleBlocks(((pid >>> 13) & 31) % 24, 8, ds ? 32 : 56);
    edit(v, a, c, d);
    const next = sumUint16Words(v, 8, size - 8);
    v.setUint16(6, next, true);
    cryptGen45Words(v, 8, size - 8, ds ? next : pid);
  }

  function addTrades(bytes: Uint8Array, box: number, gen: number) {
    const size = gen <= 5 ? 136 : 232;
    // Each otherwise identical neighbor mismatches on exactly one ownership field.
    for (let i = 1; i <= (gen === 4 ? 4 : 5); i++) {
      const dest = box + i * size;
      bytes.copyWithin(dest, box, box + size);
      changeCore(bytes, dest, gen, (v, a, c, d) => {
        const field = [0, a + 4, a + 6, d, d + (gen <= 5 ? 0x1c : 0x2d), gen === 5 ? c + 0x17 : d + 0x2f][i];
        v.setUint8(field, v.getUint8(field) ^ (i === 4 ? 0x80 : 1));
      });
    }
  }

  for (const game of ["diamond", "platinum", "heartgold", "black", "black-2"] as const) {
    it(`${game} updates encrypted OT data and only the required active CRCs and flags`, () => {
      const data = ds(game);
      const g4 = detectGen4Layout(data);
      const gen = g4 ? 4 : 5;
      const party = g4?.layout.partyDataOffset ?? 0x18e08;
      const name = g4?.layout.trainerNameOffset ?? 0x19404;
      const box = g4 ? g4.storageOffset + g4.layout.boxDataOffset : 0x400;
      const owned = [party, party + (g4 ? 236 : 220), box];
      if (!g4) data[0x1941f] = game === "black" ? 21 : 23;
      const gender = data[g4 ? g4.layout.trainerIdOffset + 8 : 0x19421];
      for (const off of owned) {
        changeCore(data, off, gen, (v, _a, _c, d) => {
          v.setUint8(d + 0x1c, (gender << 7) | 12);
          if (game !== "black") v.setUint16(d + 14, 0xaaaa, true); // Trash after EOS
        });
      }
      addTrades(data, box, gen);
      if (g4) {
        const daycare = game === "diamond" ? 0x141c : game === "platinum" ? 0x1654 : 0x15fc;
        for (const slot of [daycare, daycare + 236]) {
          data.copyWithin(slot, box, box + 136);
          owned.push(slot);
        }
      }
      const seal = (bytes: Uint8Array) => {
        const v = new DataView(bytes.buffer);
        if (g4) {
          const { layout, storageOffset } = g4;
          for (const [off, len] of [[0, layout.generalSize], [storageOffset, layout.storageSize]]) {
            v.setUint16(off + len - 2, crc16Ccitt(bytes, off, len - layout.footerSize), true);
          }
        } else {
          const cfg = GEN5_LAYOUTS[game === "black" ? "bw" : "b2w2"];
          for (const [off, length, index] of [[box, 0xff0, 1], [0x18e00, 0x534, 26], [0x19400, cfg.trainerLength, 27]]) {
            const crc = crc16Ccitt(bytes, off, length);
            v.setUint16(off + length + 2, crc, true);
            v.setUint16(cfg.checksumTableOffset + index * 2, crc, true);
          }
          v.setUint16(gen5ChecksumTableCrcOffset(cfg), crc16Ccitt(bytes, cfg.checksumTableOffset, cfg.checksumTableLength), true);
        }
      };
      seal(data);
      const expected = data.slice();
      const encode = g4 ? encodeGen4String : encodeGen5String;
      const v = new DataView(expected.buffer);
      encode(v, name, "ROSE", 8);
      for (const off of owned) changeCore(expected, off, gen, (mon, _a, _c, d) => encode(mon, d, "ROSE", 8));
      if (game === "heartgold") v.setUint32(0xf700 + 0x12004, 0x3ffff, true);
      seal(expected);
      exact(rename(data).bytes, expected);

      if (g4) {
        const gts = game === "diamond" ? 0x73e8 : game === "platinum" ? 0x8080 : 0x6910;
        data.copyWithin(gts, box, box + 136);
        data[gts + 236] = 1;
        seal(data);
        expect(() => rename(data)).toThrow(/GTS/);
        if (game === "heartgold") {
          data[gts + 236] = 0;
          data.copyWithin(0xe5e0, box, box + 136);
          seal(data);
          expect(() => rename(data)).toThrow(/Pokéwalker/);
        }
      } else {
        // A Pokémon once offered on the GTS leaves its bytes behind. That must not block a rename.
        data.copyWithin(game === "black" ? 0x20500 : 0x20400, box, box + 136);
        expect(rename(data).reparsed.trainerName).toBe("ROSE");
        data.copyWithin(0x1d308, box, box + 136);
        expect(rename(data).reparsed.trainerName).toBe("ROSE"); // Global Link slot not marked as in use.
        data[0x1d300 + 0x1a3] = 1;
        expect(() => rename(data)).toThrow(/Global Link/);
        data[0x1d300 + 0x1a3] = 0;
        if (game === "black-2") {
          // The fusion slot only counts while a fused Kyurem is actually in the party or PC.
          data.copyWithin(0x1fa04, box, box + 136);
          expect(rename(data).reparsed.trainerName).toBe("ROSE");
          changeCore(data, box + 136, gen, (v, a, c, d) => {
            const b = 224 - a - c - d; // Four 32-byte blocks after the 8-byte header.
            v.setUint16(a, 646, true);
            v.setUint8(b + 0x18, (v.getUint8(b + 0x18) & 7) | (1 << 3)); // White Kyurem
          });
          seal(data);
          expect(() => rename(data)).toThrow(/Kyurem fusion.*Separate/);
          data.fill(0, 0x1fa04, 0x1fa04 + 136);
          expect(rename(data).reparsed.trainerName).toBe("ROSE");
        }
        const slot = game === "black" ? 0x20e00 : 0x20d00;
        data[slot] = 1;
        data.copyWithin(slot + 4, party, party + 220);
        expect(() => rename(data)).toThrow(/daycare/);
        data[slot] = 0;
        const battle = game === "black" ? 0x20a00 : 0x20900;
        data.copyWithin(battle + 5 * 136, box, box + 136);
        expect(() => rename(data)).toThrow(/Battle Box/);
      }
    });
  }

  for (const game of ["x", "omega-ruby", "sun", "ultra-sun"] as const) {
    it(`${game} preserves traded cores, party tails, existing IDs and BEEF descriptors`, () => {
      const data = threeDS(game);
      const { generation: gen, myStatus, statusOtOffset, party, boxData } = detectGen67Layout(data)!;
      const box = boxData.offset;
      const owned = [party.offset, party.offset + 260, box];
      changeCore(data, box, gen, (v, a, _c, d) => {
        v.setUint16(a + 2, 9999, true); // Existing out-of-range held item.
        v.setUint16(d + 24, 0xaaaa, true);
      });
      addTrades(data, box, gen);
      const seal = (bytes: Uint8Array) => {
        const v = new DataView(bytes.buffer);
        for (const { id, offset, length } of [myStatus, party, boxData]) {
          const crc = (gen === 6 ? crc16Ccitt : crc16Invert)(bytes, offset, length);
          v.setUint16(bytes.length - 0x200 + 0x14 + 8 * id + 6, crc, true);
        }
      };
      seal(data);
      const expected = data.slice();
      encodeGen67String(new DataView(expected.buffer), myStatus.offset + statusOtOffset, "ROSE", 13);
      for (const off of owned) changeCore(expected, off, gen, (v, _a, _c, d) => encodeGen67String(v, d, "ROSE", 13));
      seal(expected);
      exact(rename(data).bytes, expected);

      // Stale copies in the GTS, scripted-deposit and fusion slots must not block a rename.
      data.copyWithin({ x: 0x17800, "omega-ruby": 0x18200, sun: 0x3a00, "ultra-sun": 0x3c00 }[game], box, box + 232);
      if (gen === 6) data.copyWithin(game === "x" ? 0x1d890 : 0x1e8c4, box, box + 232);
      const fusion = { x: 0x16000, "omega-ruby": 0x16a00, sun: 0x3e00, "ultra-sun": 0x4000 + 2 * 260 }[game];
      data.copyWithin(fusion, box, box + 232);
      expect(rename(data).reparsed.trainerName).toBe("ROSE");
      // With a fused form in the PC the slot is live, and the rename is refused.
      const plain = data.slice(box + 232, box + 464);
      changeCore(data, box + 232, gen, (v, a) => {
        v.setUint16(a, gen === 6 ? 646 : 800, true);
        v.setUint8(a + 0x15, (v.getUint8(a + 0x15) & 7) | (1 << 3));
      });
      seal(data);
      expect(() => rename(data)).toThrow(/fusion.*Separate/);
      data.set(plain, box + 232);
      seal(data);
      expect(rename(data).reparsed.trainerName).toBe("ROSE");

      const dc = { x: 0x1b200, "omega-ruby": 0x1bdf0, sun: 0x6b400, "ultra-sun": 0x6ba00 }[game];
      const slot = dc + (gen === 6 ? 240 : 233);
      data[slot] = 1;
      const deposit = slot + (gen === 6 ? 8 : 1);
      data.copyWithin(deposit, box + 232, box + 464); // A trade must not block a rename.
      expect(rename(data).reparsed.trainerName).toBe("ROSE");
      data.copyWithin(deposit, box, box + 232);
      expect(() => rename(data)).toThrow(/daycare|Nursery/);
      data[slot] = 0;
      const extra = gen === 6 ? 0x4a00 : (game === "sun" ? 0x3b400 : 0x3b800) + 0x16 + 92 * 236;
      data.copyWithin(extra, box, box + 232);
      expect(() => rename(data)).toThrow(/Battle Box|Pelago/);
    });
  }

  it("composes a Gen 2 DV edit, box move and OT hash remap", () => {
    const snap = inspect(gb("crystal"));
    const result = applySaveEdits(snap, {
      trainerEdit: { name: "ROSE" },
      pokemonEdits: {
        "box:0:0": { shiny: true, moveTo: { isParty: false, boxIndex: 1, boxSlot: 0 } },
      },
    });
    const moved = result.reparsed.boxes.find(mon => mon.boxIndex === 1)!;
    expect(result.identityRemap[snap.parsed.boxes[0].saveIdentity]).toBe(moved.saveIdentity);
    exact(result.bytes.slice(0x4450 + 662, 0x4450 + 673), encodeGen12String("ROSE", 11));
  });

  it("renames at the final position after editing and depositing a party Pokémon", () => {
    const snap = inspect(threeDS("x"));
    const result = applySaveEdits(snap, {
      trainerEdit: { name: "ROSE" },
      pokemonEdits: {
        "party:0": { nickname: "SPARK", moveTo: { isParty: false, boxIndex: 30, boxSlot: 29 } },
      },
    });
    expect(result.reparsed.boxes.at(-1)?.nickname).toBe("SPARK");
    const offset = 0x22600 + 929 * 232;
    changeCore(result.bytes.slice(), offset, 6, (v, _a, _c, d) => {
      expect(v.getUint16(d, true)).toBe("R".charCodeAt(0));
    });
  });
});
