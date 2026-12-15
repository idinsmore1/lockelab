import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { GameBundle } from "../types/bundle.ts";
import { decodeGameBundle } from "./loader.ts";

const GAMES_DIR = path.resolve(__dirname, "../../../dist/games");
const TEST_GAMES_DIR = path.resolve(__dirname, "../../../dist/test-games");

export function loadTestBundle(gameId: string): GameBundle {
  const fixturePath = path.join(TEST_GAMES_DIR, `${gameId}.json`);
  const filePath = existsSync(fixturePath) ? fixturePath : path.join(GAMES_DIR, `${gameId}.json`);
  return decodeGameBundle(
    JSON.parse(readFileSync(filePath, "utf8")),
  );
}
