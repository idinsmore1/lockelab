import { readFileSync } from "node:fs";
import path from "node:path";
import type { GameBundle } from "../types/bundle.ts";
import { decodeGameBundle } from "./loader.ts";

const GAMES_DIR = path.resolve(__dirname, "../../../dist/games");

export function loadTestBundle(gameId: string): GameBundle {
  return decodeGameBundle(
    JSON.parse(readFileSync(path.join(GAMES_DIR, `${gameId}.json`), "utf8")),
  );
}
