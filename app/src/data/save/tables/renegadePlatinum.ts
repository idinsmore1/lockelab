import { GEN4_ITEM_ID_TO_SLUG, MOVE_ID_TO_SLUG } from "./idTables";

/**
 * 11 Gen 1–4 move IDs overwritten by later-gen moves in Pokémon Renegade Platinum
 * (verified against `data/games/renegade-platinum/moves.toml`).
 */
export const RENEGADE_PLATINUM_MOVE_OVERRIDES: Readonly<Record<number, string>> = {
  32: "drill-run", // replaces horn-drill
  66: "play-rough", // replaces submission
  132: "icicle-crash", // replaces constrict
  140: "draining-kiss", // replaces barrage
  239: "hurricane", // replaces twister
  295: "dazzling-gleam", // replaces luster-purge
  296: "disarming-voice", // replaces mist-ball
  328: "bulldoze", // replaces sand-tomb
  344: "wild-charge", // replaces volt-tackle
  362: "scald", // replaces brine
  461: "moonblast", // replaces lunar-dance
};

/**
 * 2 Gen 4 Key Item IDs repurposed as evolution items in Pokémon Renegade Platinum
 * (verified against `data/games/renegade-platinum/items.toml` and `GEN4_ITEM_ID_TO_SLUG`).
 */
export const RENEGADE_PLATINUM_ITEM_OVERRIDES: Readonly<Record<number, string>> = {
  429: "prism-scale", // replaces loot-sack
  457: "ice-stone", // replaces contest-pass
};

export const RENEGADE_PLATINUM_MOVE_ID_TO_SLUG: Readonly<Record<number, string>> = {
  ...MOVE_ID_TO_SLUG,
  ...RENEGADE_PLATINUM_MOVE_OVERRIDES,
};

export const RENEGADE_PLATINUM_ITEM_ID_TO_SLUG: Readonly<Record<number, string>> = {
  ...GEN4_ITEM_ID_TO_SLUG,
  ...RENEGADE_PLATINUM_ITEM_OVERRIDES,
};

export function isRenegadePlatinumGame(gameId?: string | null): boolean {
  return gameId === "renegade-platinum";
}
