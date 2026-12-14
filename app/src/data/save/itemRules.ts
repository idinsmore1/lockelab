import type { PokemonSaveEdit } from "./editorTypes";
import { SaveParseError, type Gen67Variant } from "./types";

// Mail needs a message in addition to the held item. GSC indexes sPartyMail by party
// position, GBA stores a mail index outside BoxPokemon, and PK4/5 have party-only mail.
// pret pokegold/pokecrystal constants/item_constants.asm, engine/pokemon/switchpartymons.asm
// pret pokeruby/pokeemerald/pokefirered include/constants/items.h, src/mail_data.c
// pret pokediamond/pokeheartgold include/constants/items.h, pokeplatinum generated/items.txt,
// src/pokemon.c. PKHeX PKM/PK5.cs (HeldMail), Resources/text/items/text_Items_en.txt.
export function isMail(gen: number, id: number): boolean {
  if (gen === 2) return id === 0x9e || (id >= 0xb5 && id <= 0xbd);
  if (gen === 3) return id >= 121 && id <= 132;
  return (gen === 4 || gen === 5) && id >= 137 && id <= 148;
}

// Names a Pokémon in a message that may cover several edits at once.
export function monLabel(mon: { nickname?: string; isParty: boolean; partySlot?: number; boxIndex?: number; boxSlot?: number }): string {
  if (mon.nickname) return mon.nickname;
  return mon.isParty ? `the Pokémon in party slot ${(mon.partySlot ?? 0) + 1}`
    : `the Pokémon in Box ${(mon.boxIndex ?? 0) + 1}, slot ${(mon.boxSlot ?? 0) + 1}`;
}

export function validateHeldItem(gen: number, current: number, edit: PokemonSaveEdit, game = itemGame(gen)): void {
  const next = edit.heldItemId;
  const changed = next !== undefined && next !== current;
  if (isMail(gen, current) && (changed || edit.moveTo?.isParty === false)) {
    throw new SaveParseError("Take this Pokémon’s Mail in-game before changing its item or depositing it.");
  }
  if (!changed) return;
  if (!Number.isInteger(next) || next < 0 || next > (gen === 2 ? 255 : 65535)) {
    throw new SaveParseError("Invalid held item ID. Choose an item from the list.");
  }
  if (isMail(gen, next)) {
    throw new SaveParseError("Give Mail in-game so the Pokémon receives the message too.");
  }
  if (next !== 0 && !canHoldItem(gen, game, next)) {
    throw new SaveParseError(`Held item #${next} cannot be given in this game. Choose a listed item or None.`);
  }
}

// Only pockets the editor can write, plus items that can be held. Numeric IDs
// are local to a generation. A maximum ID alone admits gaps and key items.
function range(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, i) => i + first);
}

// pret pokered/pokeyellow constants/item_constants.asm. Exclude placeholders,
// badges, Safari actions, the Pokédex flag and elevator floors (PKHeX ItemStorage1).
const rby = {
  items: [...range(1, 6), ...range(10, 20), ...range(29, 43), ...range(45, 49),
    ...range(51, 58), ...range(60, 83), ...range(196, 250)],
};

// pret pokegold and pokecrystal data/items/attributes.asm + constants/item_constants.asm.
// Skip unused slots, contest-only Park Balls and the two gaps in the TM numbering.
const gsc = {
  items: [3, ...range(8, 24), ...range(26, 44), ...range(46, 49), 51, 52, 53, 57, 60,
    ...range(62, 65), ...range(72, 89), ...range(91, 99), ...range(101, 114), 117, 118, 119,
    ...range(121, 126), 131, 132, 138, 139, 140, 143, 144, 146, 150, 151, 152, 156, 158,
    163, 167, 168, 169, 170, 172, 173, 174, ...range(180, 189)],
  balls: [1, 2, 4, 5, 157, 159, 160, 161, 164, 165, 166],
  tms: [...range(191, 194), ...range(196, 219), ...range(221, 242)],
};

// pret pokeruby src/data/items_en.h, pokeemerald src/data/items.h, pokefirered
// src/data/items.json. The extra FRLG/Emerald IDs are all key items.
const gba = {
  items: [...range(13, 51), ...range(63, 71), ...range(73, 81), ...range(83, 86),
    ...range(93, 98), 103, 104, ...range(106, 111), ...range(121, 132),
    ...range(179, 225), ...range(254, 258)],
  balls: range(1, 12),
  berries: range(133, 175),
  tms: range(289, 346),
};

// pret pokediamond files/itemtool/itemdata/item_data.json, pokeplatinum
// res/items/data/*.json and pokeheartgold files/itemtool/itemdata/item_data.csv.
// HGSS stores Apricorn and Seal data outside the bag. Its Johto balls can't
// be given to Pokémon (src/application/bag/bag_app_main.c, ItemIdIsNotJohtoBall).
const dp = {
  items: [...range(68, 111), 135, 136, ...range(213, 327)],
  balls: [1, 2, 3, 4, ...range(6, 16)],
  medicine: range(17, 54),
  battle: range(55, 67),
  berries: range(149, 212),
  tms: range(328, 427),
};
const platinum = { ...dp, items: [...dp.items, 112] };
const hgss = { ...platinum, balls: [...dp.balls, ...range(492, 500)] };

// PKHeX.Core/Items/ItemStorage5.cs, ItemStorage5BW.cs and ItemStorage5B2W2.cs.
// The two pairs differ in key items only. All machines are reusable from BW on.
const unova = {
  items: [...range(1, 16), ...range(55, 112), ...range(116, 119), ...range(135, 148),
    ...range(213, 327), ...range(492, 500), ...range(537, 564), 571, 572, 573, 575, 576, 577,
    ...range(580, 590)],
  medicine: [...range(17, 54), 134, 504, ...range(565, 570), 591],
  berries: range(149, 212),
  tms: [...range(328, 425), 618, 619, 620],
};

// PKHeX.Core/Items/ItemStorage6XY.cs and ItemStorage6AO.cs.
const common6 = [...range(1, 16), ...range(55, 64), ...range(68, 94), ...range(99, 110),
  112, ...range(116, 119), 135, 136, 213, 214, 215, ...range(217, 327), ...range(492, 499),
  ...range(537, 564), 571, 572, 573, 576, 577, ...range(580, 590), 639, 640, 644,
  ...range(646, 650), ...range(656, 685), 699, 704, 710, 711, 715];
const orasExtras = [534, 535, ...range(752, 764), ...range(767, 770)];
const xy = {
  items: [...common6, 65, 66, 67, 500, ...range(652, 655)],
  medicine: [...unova.medicine, 571, 645, 708, 709],
  berries: [...unova.berries, 686, 687, 688],
};
const oras = {
  items: [...common6, 500, ...range(652, 655), ...orasExtras],
  medicine: [...xy.medicine, 65, 66, 67],
  berries: xy.berries,
};

// PKHeX.Core/Items/ItemStorage7SM.cs and ItemStorage7USUM.cs. A Z-Crystal's
// held form has a different ID from the key form stored in the bag.
const sm = {
  items: [...common6, ...orasExtras, 111, 137, 795, 796, 844, 846, 849, 851,
    ...range(853, 856), ...range(879, 884), ...range(904, 920)],
  medicine: [...unova.medicine, 65, 66, 67, 645, 708, 709, 852],
  berries: xy.berries,
  keys: [216, 465, 466, 628, 629, 631, 632, 638, 705, 706, 765, 773, 797, 841, 842, 843,
    845, 847, 850, 857, 858, 860],
  tms: [...range(328, 419), 618, 619, 620, ...range(690, 694)],
  crystals: range(807, 835),
  heldCrystals: [...range(776, 794), ...range(798, 806), 836],
};
const usum = {
  ...sm,
  keys: [...sm.keys, 440, ...range(933, 948)],
  crystals: [...sm.crystals, ...range(927, 932)],
  heldCrystals: [...sm.heldCrystals, ...range(921, 926)],
  roto: range(949, 959),
};

const inventories = { rby, gsc, gba, dp, platinum, hgss, unova, xy, oras, sm, usum };
export type ItemGame = keyof typeof inventories;

export function itemGame(gen: number, variant?: Gen67Variant, gameHint?: string): ItemGame | undefined {
  if (gen === 1) return "rby";
  if (gen === 2) return "gsc";
  if (gen === 3) return "gba";
  if (gen === 4) return gameHint === "heartgold" ? "hgss" : gameHint === "platinum" ? "platinum" : "dp";
  if (gen === 5) return "unova";
  if (gen === 6 || gen === 7) return variant ?? (gen === 6 ? "xy" : "sm");
}

// PKHeX.Core/Legality/Restrictions/ItemRestrictions.cs uses GetAllHeld minus
// each generation's Unreleased list (ItemStorage3RS/4/5/6XY/7SM.cs).
const unreleased: Record<number, number[]> = {
  3: [5, 44],
  4: [5, 16, 147, 499, 500],
  5: [5, 16, ...range(260, 264), ...range(492, 500), 576],
  6: [5, 16, ...range(492, 500), ...range(548, 563), 576, 584, 585, ...range(587, 590), 715],
  7: [5, 16, ...range(64, 71), 103, 111, 164, 166, 167, ...range(175, 183), 215,
    ...range(260, 264), 499, ...range(548, 563), 576, 584, 585, ...range(587, 590), 699, 715],
};

export function canHoldItem(gen: number, game: ItemGame | undefined, id: number): boolean {
  if (!game || game === "rby" || isMail(gen, id) || unreleased[gen]?.includes(id)) return false;
  if (game === "hgss" && id >= 492 && id <= 500) return false;
  return Object.entries(inventories[game]).some(([pocket, ids]) => {
    if (pocket === "keys" || pocket === "crystals") return false;
    if (pocket === "tms" && (gen >= 5 || (gen === 4 && id >= 420) || (gen === 3 && id >= 339))) return false;
    return ids.includes(id);
  });
}

// PKHeX.Core/Items/Bags/PlayerBag6XY, PlayerBag6AO, PlayerBag7SM and
// PlayerBag7USUM. Offsets are relative to MyItem. Gen 6 key items and machines
// stay outside the editor. The UI groups all editable 3DS slots into one "bag".
const pouchStarts: Record<Gen67Variant, readonly [number, string][]> = {
  xy: [[0, "items"], [0x640, ""], [0x968, "medicine"], [0xa68, "berries"]],
  oras: [[0, "items"], [0x640, ""], [0x970, "medicine"], [0xa70, "berries"]],
  sm: [[0, "items"], [0x6b8, "keys"], [0x998, "tms"], [0xb48, "medicine"],
    [0xc48, "berries"], [0xd68, "crystals"]],
  usum: [[0, "items"], [0x6ac, "keys"], [0x9c4, "tms"], [0xb74, "medicine"],
    [0xc64, "berries"], [0xd70, "crystals"], [0xdfc, "roto"]],
};

export function physicalPocket(game: Gen67Variant, slotIndex: number): string {
  let pocket = "";
  for (const [offset, name] of pouchStarts[game]) {
    if (slotIndex * 4 < offset) break;
    pocket = name;
  }
  return pocket;
}

// PKHeX ItemStorage3RS/4/5.IsLegal rejects the Unreleased list in every pocket.
const unreleasedInBag: Partial<Record<ItemGame, number[]>> = {
  gba: unreleased[3], dp: unreleased[4], platinum: unreleased[4], hgss: unreleased[4], unova: unreleased[5],
};

export function belongsInPocket(game: ItemGame, pocket: string, id: number): boolean {
  if (unreleasedInBag[game]?.includes(id)) return false;
  const pockets: Record<string, number[]> = inventories[game];
  return Object.hasOwn(pockets, pocket) && pockets[pocket].includes(id);
}

// Per-item exceptions to the pocket's ordinary stacking rules. Gen 1 treats
// HMs as key items (pokered/pokeyellow engine/items/item_effects.asm, IsKeyItem_
// and data/items/key_items.asm). GBA/DS HMs are unique even where TMs stack:
// pret item tables above (importance/prevent_toss), PKHeX PlayerBag3*/4*.GetMaxCount.
// PlayerBag7SM/7USUM.GetMaxCount permits a second Z-Ring during the story.
export function itemQuantityLimit(game: ItemGame | undefined, id: number): number {
  if (game === "rby" && ([5, 6, 31, 41, 42, 43, 45, 48, 63, 64, 69, 70, 71, 72, 73, 74,
    76, 77, 78].includes(id) || (id >= 196 && id <= 200))) return 1;
  if (game === "gba" && id >= 339 && id <= 346) return 1;
  if ((game === "dp" || game === "platinum" || game === "hgss") && id >= 420 && id <= 427) return 1;
  if (game === "sm" || game === "usum") {
    if (id === 797) return 2;
    const { keys, tms, crystals } = inventories[game];
    if (keys.includes(id) || tms.includes(id) || crystals.includes(id)) return 1;
  }
  return Infinity;
}

export function validateBagItem(game: ItemGame, pocket: string, id: number, count: number): void {
  if (!belongsInPocket(game, pocket, id)) {
    throw new SaveParseError(`Item #${id} does not belong in this pocket in this game. Choose a listed item or leave the original quantity unchanged.`);
  }
  const limit = itemQuantityLimit(game, id);
  if (count > limit) {
    throw new SaveParseError(`Set item #${id} to at most ${limit} in this game, or keep its original quantity.`);
  }
}
