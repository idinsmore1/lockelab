import { threeDS } from "../../../scripts/synthetic/three_ds";
import { describe, expect, it } from "vitest";
import { gb } from "../../../scripts/synthetic/gb";
import { gba } from "../../../scripts/synthetic/gba";
import { ds } from "../../../scripts/synthetic/ds";
import { applySaveEdits, inspectSaveBufferForEditor } from "./editor";
import { crc16Ccitt, crc16Invert } from "./crypto";
import { belongsInPocket } from "./itemRules";
import { buildSaveEditorCatalogs, getMaxEditableBagItemTotal, getSlugToItemIdMap } from "./editorHelpers";

function open(bytes: Uint8Array) {
  return inspectSaveBufferForEditor(bytes, "test.sav");
}

function hold(bytes: Uint8Array, heldItemId: number) {
  return applySaveEdits(open(bytes), { pokemonEdits: { "party:0": { heldItemId } } }, { allowUnsignedGen7Copy: true });
}

function checksumGbaSector(bytes: Uint8Array, sector: number) {
  const view = new DataView(bytes.buffer);
  let sum = 0;
  for (let i = sector; i < sector + 3968; i += 4) sum = (sum + view.getUint32(i, true)) >>> 0;
  view.setUint16(sector + 0xff6, sum + (sum >>> 16), true);
}

describe("Mail needs a separate message", () => {
  for (const [game, bytes, ids] of [
    ["Gold", gb("gold"), [0x9e, 0xb5, 0xbd]],
    ["Crystal", gb("crystal"), [0x9e, 0xb5, 0xbd]],
    ["Emerald", gba("emerald"), [121, 132]],
    ["Platinum", ds("platinum"), [137, 148]],
    ["Black", ds("black"), [137, 148]],
  ] as const) {
    it(`blocks Mail in the ${game} picker and writer`, () => {
      const catalog = buildSaveEditorCatalogs(open(bytes).parsed.generation);
      for (const id of ids) {
        expect(catalog.heldItems.some(item => item.id === id)).toBe(false);
        expect(() => hold(bytes, id)).toThrow(/Mail in-game/);
      }
      expect(() => hold(bytes, ids[0] + 0.1)).toThrow(/held item/i);
    });
  }

  it("does not shift a Crystal Mail holder away from its message", () => {
    const bytes = gb("crystal");
    const party = 0x2865;
    bytes.set([2, 25, 25, 0xff], party);
    bytes.copyWithin(party + 8 + 48, party + 8, party + 8 + 48);
    bytes[party + 8 + 48 + 1] = 0x9e; // Flower Mail on the second party member
    bytes.copyWithin(0x1209, 0x2009, 0x2b83);
    const sum = bytes.slice(0x2009, 0x2b83).reduce((a, b) => a + b, 0);
    for (const offset of [0x2d0d, 0x1f0d]) new DataView(bytes.buffer).setUint16(offset, sum, true);
    const snap = open(bytes);
    expect(snap.parsed.party[1].heldItemId).toBe(0x9e);
    const moveTo = { isParty: false, boxIndex: 0, boxSlot: 1 } as const;
    const first = snap.parsed.party[0].nickname;
    expect(first).not.toBe("");
    expect(() => applySaveEdits(snap, { pokemonEdits: { "party:0": { moveTo } } }))
      .toThrow(`Take Mail from the Pokémon in party slot 2 in-game before depositing ${first}.`);
    expect(() => applySaveEdits(snap, { pokemonEdits: { "party:0": { level: 30 }, "party:1": { heldItemId: 0 } } }))
      .toThrow("Take Mail from the Pokémon in party slot 2 in-game before changing its item");
    snap.parsed.party[1].nickname = "PENPAL";
    expect(() => applySaveEdits(snap, { pokemonEdits: { "party:1": { moveTo } } }))
      .toThrow("Take Mail from PENPAL in-game before changing its item or depositing it.");
    expect(hold(bytes, 146).reparsed.party[1].heldItemId).toBe(0x9e);
  });

  it("preserves existing Emerald Mail and refuses to detach its party-only index", () => {
    const bytes = gba("emerald");
    const view = new DataView(bytes.buffer);
    const sector = 26 * 4096;
    const mon = sector + 0x238;
    // Fixture uses GAEM order, with a zero held item. XOR Orange Mail into encrypted growth.
    view.setUint16(mon + 34, view.getUint16(mon + 34, true) ^ 121, true);
    view.setUint16(mon + 28, view.getUint16(mon + 28, true) + 121, true);
    checksumGbaSector(bytes, sector);
    const snap = open(bytes);
    expect(snap.parsed.party[0].heldItemId).toBe(121);
    expect(hold(bytes, 121).bytes).toEqual(bytes);
    expect(() => hold(bytes, 0)).toThrow(/Take .*Mail/);
    const moveTo = { isParty: false, boxIndex: 0, boxSlot: 1 } as const;
    expect(() => applySaveEdits(snap, { pokemonEdits: { "party:0": { moveTo } } })).toThrow(/Mail/);
    expect(applySaveEdits(snap, { trainerEdit: { money: 123 } }).reparsed.party[0].heldItemId).toBe(121);
  });
});

describe("holdable items in the detected game", () => {
  for (const [name, bytes, allowed, blocked] of [
    ["Gold", gb("gold"), 146, [7, 243]],
    ["Ruby", gba("ruby"), 338, [52, 339, 349, 376]],
    ["FireRed", gba("firered"), 200, [364, 375]],
    ["Emerald", gba("emerald"), 133, [346, 376]],
    ["Diamond", ds("diamond"), 111, [112, 420, 492, 536]],
    ["Platinum", ds("platinum"), 112, [492, 536]],
    ["HeartGold", ds("heartgold"), 112, [492, 536]],
    ["Black", ds("black"), 591, [328, 618, 638]],
    ["Black 2", ds("black-2"), 591, [328, 638]],
    ["X", threeDS("x"), 711, [715, 717, 770]],
    ["Omega Ruby", threeDS("omega-ruby"), 770, [775]],
    ["Sun", threeDS("sun"), 776, [807, 921]],
    ["Ultra Sun", threeDS("ultra-sun"), 921, [927]],
  ] as const) {
    it(`offers and writes only holdable items in ${name}`, () => {
      const { generation, gen67Variant, gameHint } = open(bytes).parsed;
      const catalog = buildSaveEditorCatalogs(generation, {}, gen67Variant, gameHint);
      const options = catalog.heldItems.map(item => item.id);
      expect(options).toContain(allowed);
      expect(hold(bytes, allowed).reparsed.party[0].heldItemId).toBe(allowed);
      for (const id of blocked) {
        expect(options).not.toContain(id);
        expect(() => hold(bytes, id)).toThrow(/held item/i);
      }
      expect(hold(bytes, 0).reparsed.party[0].heldItemId).toBe(0);
    });
  }
});

function bag(bytes: Uint8Array, pocketId: string, itemId: number, count = 1) {
  return applySaveEdits(open(bytes), { bagEdits: [{ pocketId, itemId, count }] }, { allowUnsignedGen7Copy: true });
}

function gen7Stack(game: "sun" | "ultra-sun", offset: number, id: number, count = 1) {
  const bytes = threeDS(game);
  const view = new DataView(bytes.buffer);
  view.setUint32(offset, (0xabc00000 | (count << 10) | id) >>> 0, true);
  view.setUint16(bytes.length - 0x200 + 0x1a, crc16Invert(bytes, 0, game === "sun" ? 0xde0 : 0xe28), true);
  return bytes;
}

describe("bag pocket membership", () => {
  it("writes Gen 1 Rare Candy at $28, Max Repel at $39 and PP Up at $4F", () => {
    const ids = getSlugToItemIdMap(1);
    const result = bag(gb("yellow"), "items", ids["rare-candy"], 5);
    expect([...result.bytes.slice(0x25c9, 0x25cf)]).toEqual([2, 4, 5, 0x28, 5, 255]);
    expect(ids["max-repel"]).toBe(0x39);
    expect(ids["pp-up"]).toBe(0x4f);
  });

  it("names Gen 2 items by their pokecrystal IDs", () => {
    // pret pokecrystal constants/item_constants.asm. The app shows today's berry names.
    const ids = getSlugToItemIdMap(2);
    const expected: Record<string, number> = {
      "blue-apricorn": 0x59, "yellow-apricorn": 0x5c, "pink-bow": 0x68, "polkadot-bow": 0xaa,
      "silver-leaf": 0x3c, "gold-leaf": 0x4b, "berserk-gene": 0x98, "lure-ball": 0xa0,
      "normal-box": 0xa7, "gorgeous-box": 0xa8, "brick-piece": 0xb4, "flower-mail": 0x9e,
      "surf-mail": 0xb5, "mirage-mail": 0xbd, "tm01": 0xbf, "tm04": 0xc2, "tm05": 0xc4,
      "tm28": 0xdb, "tm29": 0xdd, "tm50": 0xf2, "hm01": 0xf3, "hm07": 0xf9,
      "rare-candy": 0x20, "sacred-ash": 0x9c, "up-grade": 0xac, "rainbow-wing": 0xb2,
    };
    expect(Object.fromEntries(Object.keys(expected).map(slug => [slug, ids[slug]]))).toEqual(expected);
    // Unused slots have no name, so nothing can be picked for them.
    const names = buildSaveEditorCatalogs(2).bagItems.map(item => item.id);
    for (const unused of [0x19, 0x2d, 0x5a, 0x99, 0xa2, 0xb3, 0xbe, 0xc3, 0xdc, 0xfa]) expect(names).not.toContain(unused);
    // Pink Bow, Berserk Gene and Lure Ball can be given to a Pokémon. Mail cannot.
    const held = buildSaveEditorCatalogs(2).heldItems.map(item => item.id);
    expect(held).toEqual(expect.arrayContaining([0x68, 0x98, 0xa0, 0xaa]));
    expect(held).not.toContain(0x9e);
    expect(hold(gb("crystal"), 0x68).reparsed.party[0].heldItemId).toBe(0x68);
  });

  for (const [name, bytes, pocketId, allowed, blocked] of [
    ["Red", gb("red"), "items", 0xc4, [0x2c, 0x32, 0xfb]],
    ["Crystal", gb("crystal"), "balls", 5, [18, 7]],
    ["Gold", gb("gold"), "items", 18, [5, 7, 191]],
    ["Ruby", gba("ruby"), "items", 121, [4, 52, 133, 349]],
    ["Emerald", gba("emerald"), "tms", 339, [13, 347]],
    ["Diamond", ds("diamond"), "items", 111, [112, 149, 492]],
    ["Platinum", ds("platinum"), "items", 112, [17, 137, 328]],
    ["HeartGold", ds("heartgold"), "balls", 492, [17, 485, 501]],
    ["Black", ds("black"), "tms", 618, [17, 426, 638]],
    ["Black 2", ds("black-2"), "medicine", 591, [4, 149, 638]],
    ["X", threeDS("x"), "medicine", 50, [4, 149, 770]],
    ["Omega Ruby", threeDS("omega-ruby"), "medicine", 50, [4, 149, 445]],
    ["Omega Ruby", threeDS("omega-ruby"), "items", 770, [17, 149, 445]],
    ["Sun", threeDS("sun"), "medicine", 50, [4, 149, 216]],
    ["Ultra Sun", threeDS("ultra-sun"), "roto", 949, [50, 149, 933]],
  ] as const) {
    it(`filters the Add options and validates edits for ${name} ${pocketId}`, () => {
      const snap = open(bytes);
      const pocket = snap.bag.pockets.find(p => p.id === pocketId)!;
      const options = buildSaveEditorCatalogs(snap.parsed.generation).bagItems
        .filter(item => belongsInPocket(pocket.itemGame!, pocketId, item.id)).map(item => item.id);
      expect(options).toContain(allowed);
      const saved = open(bag(bytes, pocketId, allowed).bytes);
      expect(saved.bag.pockets.find(p => p.id === pocketId)?.items.some(i => i.itemId === allowed)).toBe(true);
      for (const id of blocked) {
        expect(options).not.toContain(id);
        expect(() => bag(bytes, pocketId, id)).toThrow(/pocket/);
      }
      expect(() => bag(bytes, "unknown", allowed)).toThrow(/pocket/i);
    });
  }

  // PKHeX ItemStorage3RS/4/5.cs, Unreleased: Safari Ball, Berry Juice, Cherish Ball,
  // Sport and Park Balls, the Contest Scarves, Apricorn balls and the Dream Ball.
  for (const [name, bytes, pocketId, ids] of [
    ["Ruby", gba("ruby"), "balls", [5]],
    ["Emerald", gba("emerald"), "items", [44]],
    ["Diamond", ds("diamond"), "balls", [16]],
    ["Platinum", ds("platinum"), "balls", [16]],
    ["HeartGold", ds("heartgold"), "balls", [16, 499, 500]],
    ["Black", ds("black"), "items", [5, 16, 260, 264, 492, 500, 576]],
    ["Black 2", ds("black-2"), "items", [5, 16, 262, 499, 576]],
    ["X", threeDS("x"), "items", [5, 16, 492, 576, 715]],
    ["Omega Ruby", threeDS("omega-ruby"), "items", [5, 16, 492, 576, 715]],
    ["Sun", threeDS("sun"), "items", [5, 16, 64, 111, 499, 715]],
    ["Ultra Sun", threeDS("ultra-sun"), "items", [5, 16, 64, 111, 499, 715]],
  ] as const) {
    it(`does not offer or write items that were never released in ${name}`, () => {
      const snap = open(bytes);
      const pocket = snap.bag.pockets.find(p => p.id === pocketId)!;
      const options = buildSaveEditorCatalogs(snap.parsed.generation).bagItems
        .filter(item => belongsInPocket(pocket.itemGame!, pocketId, item.id)).map(item => item.id);
      for (const id of ids) {
        expect(options).not.toContain(id);
        expect(() => bag(bytes, pocketId, id)).toThrow(/pocket/);
      }
    });
  }

  it("lets the player take out a stack it does not recognise, and nothing else about it", () => {
    // An earlier LockeLab release wrote $2C here when asked for a Secret Key.
    const bytes = gb("red");
    bytes.set([2, 0x2c, 9, 0x14, 3, 0xff], 0x25c9);
    bytes[0x3523] = ~bytes.slice(0x2598, 0x3523).reduce((sum, b) => sum + b, 0) & 0xff;
    const snap = open(bytes);
    const items = snap.bag.pockets.find(p => p.id === "items")!.items;
    expect(items.map(i => [i.itemId, i.count])).toEqual([[0x2c, 9], [0x14, 3]]);
    expect(items[0]).toMatchObject({ removable: true, readOnlyReason: expect.stringMatching(/remove it/) });
    expect(items[1].readOnlyReason).toBeUndefined();
    expect(() => bag(bytes, "items", 0x2c, 5)).toThrow(/pocket/);
    expect(() => bag(bytes, "items", 0x2c, 10)).toThrow(/pocket/);
    const removed = bag(bytes, "items", 0x2c, 0);
    expect([...removed.bytes.slice(0x25c9, 0x25cd)]).toEqual([1, 0x14, 3, 0xff]);
    expect(open(removed.bytes).bag.pockets.find(p => p.id === "items")!.items.map(i => [i.itemId, i.count]))
      .toEqual([[0x14, 3]]);
  });

  it("leaves a misplaced stack byte-exact and permits an unrelated stack edit", () => {
    const bytes = gen7Stack("sun", 8, 17, 7); // Potion in Items instead of Medicine
    const snap = open(bytes);
    const itemsPocket = snap.bag.pockets.find(p => p.id === "items")!;
    expect(itemsPocket.items.find(i => i.itemId === 17)?.readOnlyReason).toMatch(/pocket/);
    expect(itemsPocket.items.find(i => i.itemId === 17)?.removable).toBe(true);
    expect(() => bag(bytes, "items", 17, 5)).toThrow(/pocket/);
    expect(() => bag(bytes, "items", 999, 5)).toThrow();
    expect(() => bag(bytes, "keys", 216, 1)).toThrow(/Obtain/);
    const result = applySaveEdits(snap, { bagEdits: [
      { pocketId: "items", itemId: 17, count: 7 },
      { pocketId: "items", itemId: 2, count: 12 },
    ] }, { allowUnsignedGen7Copy: true });
    expect(result.bytes.slice(8, 12)).toEqual(bytes.slice(8, 12));
    expect(open(result.bytes).bag.pockets.find(p => p.id === "items")?.items.find(i => i.itemId === 2)?.count).toBe(12);
    // Misplaced item in a clean Gen 7 pocket can also be removed cleanly
    const removed = bag(bytes, "items", 17, 0);
    expect(open(removed.bytes).bag.pockets.find(p => p.id === "items")?.items.find(i => i.itemId === 17)).toBeUndefined();
  });

  it("rejects ORAS-only items in the XY bag even at a valid Items offset", () => {
    const bytes = threeDS("x");
    const view = new DataView(bytes.buffer);
    view.setUint16(0x400, 770, true);
    view.setUint16(bytes.length - 0x200 + 0x22, crc16Ccitt(bytes, 0x400, 0xb88), true);
    expect(() => bag(bytes, "items", 770, 2)).toThrow(/pocket/);
    expect(bag(bytes, "medicine", 50, 2).bytes.slice(0x400, 0x404)).toEqual(bytes.slice(0x400, 0x404));
  });
});

describe("item-specific quantity limits", () => {
  for (const [name, bytes, pocketId, id] of [
    ["Red Bicycle", gb("red"), "items", 6],
    ["Yellow HM01", gb("yellow"), "items", 196],
    ["Ruby HM01", gba("ruby"), "tms", 339],
    ["Emerald HM08", gba("emerald"), "tms", 346],
    ["Diamond HM01", ds("diamond"), "tms", 420],
    ["Platinum HM08", ds("platinum"), "tms", 427],
    ["Sun TM01", gen7Stack("sun", 0x998, 328), "tms", 328],
    ["Sun Key Item", gen7Stack("sun", 0x6b8, 216), "keys", 216],
    ["Sun Normalium Z", gen7Stack("sun", 0xd68, 807), "crystals", 807],
    ["Ultra Sun TM100", gen7Stack("ultra-sun", 0x9c4, 694), "tms", 694],
    ["Ultra Sun Key Item", gen7Stack("ultra-sun", 0x6ac, 933), "keys", 933],
    ["Ultra Sun Z-Crystal", gen7Stack("ultra-sun", 0xd70, 932), "crystals", 932],
  ] as const) {
    it(`caps ${name} at one in both the UI and writer`, () => {
      const p = open(bytes).bag.pockets.find(p => p.id === pocketId)!;
      expect(getMaxEditableBagItemTotal(p, {}, id)).toBe(1);
      expect(() => bag(bytes, pocketId, id, 2)).toThrow(/at most 1|maximum quantity is 1/);
      expect(() => bag(bytes, pocketId, id, 1)).not.toThrow();
    });
  }

  it("allows two Z-Rings, preserves the packed flags and rejects three", () => {
    const bytes = gen7Stack("sun", 0x6b8, 797);
    const keysPocket = open(bytes).bag.pockets.find(p => p.id === "keys")!;
    expect(getMaxEditableBagItemTotal(keysPocket, {}, 797)).toBe(2);
    const result = bag(bytes, "keys", 797, 2);
    expect(new DataView(result.bytes.buffer).getUint32(0x6b8, true)).toBe(0xabc00b1d);
    expect(() => bag(bytes, "keys", 797, 3)).toThrow(/at most 2/);
  });

  it("keeps repeatable Rotom Powers and consumable TMs stackable", () => {
    expect(() => bag(gen7Stack("ultra-sun", 0xdfc, 949), "roto", 949, 999)).not.toThrow();
    expect(() => bag(gb("yellow"), "items", 201, 99)).not.toThrow();
    expect(() => bag(ds("platinum"), "tms", 419, 99)).not.toThrow();
  });
});

describe("FireRed and LeafGreen containers", () => {
  for (const [pocketId, item, keyId, label] of [
    ["berries", 133, 365, "Berry Pouch"],
    ["tms", 289, 364, "TM Case"],
  ] as const) {
    it(`requires the ${label} for new stacks and never adds it silently`, () => {
      const bytes = gba("firered");
      const sector = 26 * 4096;
      const keySlot = sector + 0x3b8 + 29 * 4;
      const view = new DataView(bytes.buffer);
      const original = bytes.slice();
      const pocket = open(bytes).bag.pockets.find(p => p.id === pocketId)!;
      expect(pocket.canInsertNew).toBe(false);
      expect(pocket.insertDisabledReason).toContain(label);
      expect(() => bag(bytes, pocketId, item)).toThrow(label);
      expect(bytes.every((b, i) => b === original[i])).toBe(true);
      view.setUint16(keySlot, keyId, true);
      view.setUint16(keySlot + 2, 0x5678, true); // encrypted zero
      checksumGbaSector(bytes, sector);
      expect(() => bag(bytes, pocketId, item)).toThrow(label);
      view.setUint16(keySlot + 2, 0x5679, true); // encrypted one
      checksumGbaSector(bytes, sector);
      expect(open(bytes).bag.pockets.find(p => p.id === pocketId)?.canInsertNew).toBe(true);
      const edited = bag(bytes, pocketId, item);
      expect(edited.bytes.slice(sector + 0x3b8, sector + 0x430)).toEqual(bytes.slice(sector + 0x3b8, sector + 0x430));
      expect(open(edited.bytes).bag.pockets.find(p => p.id === pocketId)?.items[0].itemId).toBe(item);
      if (pocketId === "tms") expect(() => bag(bytes, pocketId, 339, 2)).toThrow(/at most 1/);
    });
  }
});

describe("Gen 4 keeps Berries and TMs in ID order, as the games do on every pickup", () => {
  for (const game of ["diamond", "platinum"] as const) {
    it(`inserts lower-numbered berries before higher IDs in ${game}`, () => {
      const before = bag(ds(game), "berries", 158, 4).bytes;
      const after = bag(before, "berries", 149, 3).bytes;
      const entries = open(after).bag.pockets.find(p => p.id === "berries")!.items;
      expect(entries.map(i => [i.slotIndex, i.itemId, i.count])).toEqual([[0, 149, 3], [1, 158, 4]]);
      const base = game === "diamond" ? 0x624 : 0x630;
      expect([...after.slice(base + 0x5bc, base + 0x5c4)]).toEqual([149, 0, 3, 0, 158, 0, 4, 0]);
    });
  }

  for (const [game, pocketId, high, low] of [
    ["heartgold", "berries", 158, 149],
    ["diamond", "tms", 400, 328],
    ["platinum", "tms", 420, 419],
  ] as const) {
    it(`inserts a lower-numbered item first in ${game} ${pocketId}`, () => {
      const start = ds(game);
      const kept = open(start).bag.pockets.find(p => p.id === pocketId)!.items.map(i => i.itemId);
      const after = bag(bag(start, pocketId, high, 1).bytes, pocketId, low, 1).bytes;
      const ids = open(after).bag.pockets.find(p => p.id === pocketId)!.items.map(i => i.itemId);
      expect(ids).toEqual([...new Set([...kept, high, low])].sort((a, b) => a - b));
      expect(ids.indexOf(low)).toBeLessThan(ids.indexOf(high));
    });
  }

  it("leaves other Gen 4 pockets and Unova in the order the player built", () => {
    for (const [bytes, pocketId, high, low] of [
      [ds("platinum"), "medicine", 30, 18],
      [ds("black"), "berries", 158, 149],
    ] as const) {
      const after = bag(bag(bytes, pocketId, high, 1).bytes, pocketId, low, 1).bytes;
      const ids = open(after).bag.pockets.find(p => p.id === pocketId)!.items.map(i => i.itemId);
      expect(ids.indexOf(high)).toBeLessThan(ids.indexOf(low));
    }
  });
});

it("uses the Ultra Sun/Moon Medicine and Berries offsets and preserves upper bits on write", () => {
  const bytes = threeDS("ultra-sun");
  const view = new DataView(bytes.buffer);
  // PKHeX PlayerBag7USUM, not the Sun/Moon layout.
  expect(view.getUint32(0xb74, true)).toBe((3 << 10) | 23);
  expect(view.getUint32(0xb78, true)).toBe(0x40400000 | (6 << 10) | 50);
  expect(view.getUint32(0xc64, true)).toBe((4 << 10) | 157);
  expect(open(bytes).bag.pockets.every(p => p.items.every(i => !i.readOnlyReason))).toBe(true);
  const result = bag(bytes, "medicine", 50, 99);
  const expected = bytes.slice();
  const output = new DataView(expected.buffer);
  output.setUint32(0xb78, 0x40400000 | (99 << 10) | 50, true);
  output.setUint16(0x6ca1a, crc16Invert(expected, 0, 0xe28), true);
  expect(result.bytes.every((b, i) => b === expected[i])).toBe(true);
});

describe("Gen 6 and Gen 7 per-pocket bag editing", () => {
  it("inserts Rare Candies into an empty Alpha Sapphire / ORAS Medicine pouch and removes them cleanly", () => {
    const bytes = threeDS("omega-ruby");
    const view = new DataView(bytes.buffer);
    // Clear the entire Medicine pouch (MyItem 0x400 + 0x970, 64 slots) to simulate a fresh save right after picking a starter
    bytes.fill(0, 0x400 + 0x970, 0x400 + 0xa70);
    view.setUint16(bytes.length - 0x200 + 0x14 + 1 * 8 + 6, crc16Ccitt(bytes, 0x400, 0xb90), true);

    const snap = open(bytes);
    const med = snap.bag.pockets.find(p => p.id === "medicine")!;
    expect(med.canInsertNew).toBe(true);
    expect(med.capacity).toBe(64);
    expect(med.items).toEqual([]);

    const added = bag(bytes, "medicine", 50, 99);
    const addedView = new DataView(added.bytes.buffer, added.bytes.byteOffset, added.bytes.byteLength);
    expect(addedView.getUint16(0x400 + 0x970, true)).toBe(50);
    expect(addedView.getUint16(0x400 + 0x972, true)).toBe(99);
    expect(open(added.bytes).bag.pockets.find(p => p.id === "medicine")?.items).toEqual([
      expect.objectContaining({ itemId: 50, slug: "rare-candy", count: 99, slotIndex: 0 }),
    ]);

    const removed = bag(added.bytes, "medicine", 50, 0);
    expect(open(removed.bytes).bag.pockets.find(p => p.id === "medicine")?.items).toEqual([]);
    expect(new DataView(removed.bytes.buffer).getUint32(0x400 + 0x970, true)).toBe(0);
  });

  it("inserts Rare Candies into an empty XY Medicine pouch at +0x968", () => {
    const bytes = threeDS("x");
    const view = new DataView(bytes.buffer);
    bytes.fill(0, 0x400 + 0x968, 0x400 + 0xa68);
    view.setUint16(bytes.length - 0x200 + 0x14 + 1 * 8 + 6, crc16Ccitt(bytes, 0x400, 0xb88), true);

    const added = bag(bytes, "medicine", 50, 99);
    const outView = new DataView(added.bytes.buffer, added.bytes.byteOffset, added.bytes.byteLength);
    expect(outView.getUint16(0x400 + 0x968, true)).toBe(50);
    expect(outView.getUint16(0x400 + 0x96a, true)).toBe(99);
    expect(outView.getUint16(bytes.length - 0x200 + 0x14 + 1 * 8 + 6, true)).toBe(
      crc16Ccitt(added.bytes, 0x400, 0xb88),
    );
  });

  it("compacts Gen 7 Ultra Sun Medicine on removal while preserving upper 12 flag bits on shifted neighbours", () => {
    const bytes = threeDS("ultra-sun");
    // In threeDS("ultra-sun"), Medicine has Full Restore (#23) x3 at 0xB74 and Rare Candy (#50) x6 with flags 0x40400000 at 0xB78
    const snap = open(bytes);
    const result = applySaveEdits(snap, {
      bagEdits: [
        { pocketId: "medicine", itemId: 23, count: 0 }, // remove slot 0
        { pocketId: "medicine", itemId: 17, count: 15 }, // insert Potion
      ],
    }, { allowUnsignedGen7Copy: true });
    const outView = new DataView(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength);
    expect(outView.getUint32(0xb74, true)).toBe((0x40400000 | (6 << 10) | 50) >>> 0);
    expect(outView.getUint32(0xb78, true)).toBe(((15 << 10) | 17) >>> 0);
    expect(outView.getUint32(0xb7c, true)).toBe(0);
    expect(outView.getUint16(0x6ca1a, true)).toBe(crc16Invert(result.bytes, 0, 0xe28));
  });

  it("rejects inserting into a full Gen 6 Medicine pouch without mutating bytes", () => {
    const bytes = threeDS("omega-ruby");
    const view = new DataView(bytes.buffer);
    // Fill all 64 Medicine slots (0x970..0xA70)
    for (let s = 0; s < 64; s += 1) {
      view.setUint16(0x400 + 0x970 + s * 4, 17 + s, true);
      view.setUint16(0x400 + 0x970 + s * 4 + 2, 1, true);
    }
    view.setUint16(bytes.length - 0x200 + 0x14 + 1 * 8 + 6, crc16Ccitt(bytes, 0x400, 0xb90), true);
    expect(() => bag(bytes, "medicine", 708, 5)).toThrow(/full/);
  });

  it("keeps single-slot neighbours editable in place when a Gen 6 pouch has duplicate slots, and refuses compaction/removal", () => {
    const bytes = threeDS("omega-ruby");
    const view = new DataView(bytes.buffer);
    // Put duplicate Potion (#17) at slots 0 and 2, Antidote (#18) at slot 1
    bytes.fill(0, 0x400 + 0x970, 0x400 + 0xa70);
    view.setUint16(0x400 + 0x970 + 0, 17, true);
    view.setUint16(0x400 + 0x970 + 2, 5, true);
    view.setUint16(0x400 + 0x970 + 4, 18, true);
    view.setUint16(0x400 + 0x970 + 6, 3, true);
    view.setUint16(0x400 + 0x970 + 8, 17, true);
    view.setUint16(0x400 + 0x970 + 10, 2, true);
    view.setUint16(bytes.length - 0x200 + 0x14 + 1 * 8 + 6, crc16Ccitt(bytes, 0x400, 0xb90), true);

    const snap = open(bytes);
    const med = snap.bag.pockets.find(p => p.id === "medicine")!;
    expect(med.items.find(i => i.itemId === 17)?.readOnlyReason).toMatch(/duplicate/);
    expect(() => bag(bytes, "medicine", 17, 10)).toThrow(/duplicate/);
    expect(() => bag(bytes, "medicine", 18, 0)).toThrow(/duplicate or unrecognized/);
    // Neighbour in-place edit succeeds
    const edited = bag(bytes, "medicine", 18, 9);
    expect(new DataView(edited.bytes.buffer).getUint16(0x400 + 0x970 + 6, true)).toBe(9);
    // Inserting a new Rare Candy into slot 3 also succeeds without disturbing slots 0..2
    const inserted = bag(bytes, "medicine", 50, 99);
    const insView = new DataView(inserted.bytes.buffer);
    expect(insView.getUint16(0x400 + 0x970 + 12, true)).toBe(50);
    expect(insView.getUint16(0x400 + 0x970 + 14, true)).toBe(99);
  });
});
