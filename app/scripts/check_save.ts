// Opt-in, local-only QA. Work one file at a time and never write a save or print player data.
import { basename } from "node:path";
import { openSync, closeSync, fstatSync, readSync } from "node:fs";
import { loadTestBundle } from "../src/data/testBundle";
import { applySaveEdits, inspectSaveBufferForEditor } from "../src/data/save/editor";
import { buildSaveWriteContext } from "../src/data/save/editorHelpers";
import { bytesEqual } from "../src/data/save/hash";
import { getSaveGameMismatchWarning } from "../src/data/save/reconcile";
import { MAX_BACKUP_RAW_BYTES, prepareBackupPayload, decompressGzipBounded } from "../src/sync/backup";

function readSave(path: string) {
  const fd = openSync(path, "r");
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 1 || stat.size > MAX_BACKUP_RAW_BYTES) throw new Error("Invalid file size");
    const bytes = new Uint8Array(stat.size);
    if (readSync(fd, bytes) !== stat.size) throw new Error("Incomplete read");
    return bytes;
  } finally { closeSync(fd); }
}
export async function verifySaveBytes(game: string, bytes: Uint8Array, name: string, index: number) {
  const bundle = loadTestBundle(game);
  const ctx = buildSaveWriteContext(bundle);
  const prepared = await prepareBackupPayload(bytes, name);
  const restored = prepared.encoding === "gzip"
    ? await decompressGzipBounded(prepared.payload, bytes.length) : prepared.payload;
  if (!bytesEqual(bytes, restored)) throw new Error("Restored file differs");
  const snap = inspectSaveBufferForEditor(restored, name, ctx);
  if (snap.parsed.generation !== bundle.meta.generation || getSaveGameMismatchWarning(snap.parsed, bundle)) {
    throw new Error("Check the game ID against the save");
  }
  let editor = "read-only";
  if (snap.writable && snap.trainer.money !== null) {
    const money = snap.trainer.money === 0 ? 1 : snap.trainer.money - 1;
    const edited = applySaveEdits(snap, { trainerEdit: { money } },
      snap.parsed.generation === 7 ? { ...ctx, allowUnsignedGen7Copy: true } : ctx);
    if (edited.unsignedGen7Copy !== (snap.parsed.generation === 7)) {
      throw new Error("Incorrect unsigned copy flag");
    }
    const reopened = inspectSaveBufferForEditor(edited.bytes, name, ctx);
    if (reopened.trainer.money !== money || !bytesEqual(snap.footerBytes, reopened.footerBytes) ||
        JSON.stringify(snap.pokemon) !== JSON.stringify(reopened.pokemon)) {
      throw new Error("Money edit failed or changed unrelated data");
    }
    editor = (edited.unsignedGen7Copy ? "unsigned copy, " : "") + "money edit and reopen passed";
  }
  console.log("Sample %d (%s) %d → %d bytes, %s, byte-exact restore, %s", index, game,
    bytes.length, prepared.storedBytes, prepared.encoding, editor);
  return { snap, bundle, ctx };
}
if (import.meta.main) {
  const [game, ...paths] = process.argv.slice(2);
  if (!game || !/^[a-z0-9-]+$/.test(game) || !paths.length) {
    throw new Error("Usage: bun scripts/check_save.ts <game-id> <save-file> [more saves for the same game]");
  }
  for (const [i, path] of paths.entries()) {
    let stage = "reading the file";
    try {
      const bytes = readSave(path);
      stage = "checking the format, game, backup and editor";
      await verifySaveBytes(game, bytes, basename(path), i + 1);
    } catch {
      console.error("Sample %d failed while %s", i + 1, stage);
      process.exitCode = 1;
    }
  }
}
