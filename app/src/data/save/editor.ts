import { belongsInPocket, isMail, itemGame, monLabel, physicalPocket } from "./itemRules";
import type { GameBundle } from "../../types/bundle";
import type { ConfirmedSaveMatch, RunState } from "../../types/run";
import { parseSaveBuffer } from "./detect";
import { sha256HexSync } from "./hash";
import {
  isRomHackWriteGuarded,
  makeSlotKey,
  reattachFooter,
  splitEmulatorFooter,
} from "./editorHelpers";
import type {
  EditableSavePokemon,
  SaveEditorSnapshot,
  SaveEditPatch,
  SaveWriteContext,
  SaveWriteResult,
} from "./editorTypes";
import {
  applySaveSyncPlan,
  buildSaveSyncPlan,
  type SaveSyncOptions,
  type SaveSyncPlan,
} from "./reconcile";
import { detectGraveBoxIndex, SaveParseError } from "./types";
import { inspectGen12Save, patchGen12Save } from "./writerGen12";
import { inspectGen3Save, patchGen3Save } from "./writerGen3";
import { inspectGen45Save, patchGen45Save } from "./writerGen45";
import { inspectGen67Save, patchGen67Save } from "./writerGen67";

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return ab;
}

export function inspectSaveBufferForEditor(
  input: ArrayBuffer | Uint8Array,
  fileName: string,
  ctx?: SaveWriteContext,
): SaveEditorSnapshot {
  // Always a real copy: `slice()` on a Node Buffer returns a view that shares memory.
  const rawBytes = new Uint8Array(input instanceof Uint8Array ? input : input.slice(0));
  const parsed = parseSaveBuffer(toExactArrayBuffer(rawBytes), fileName);
  const { payload, footer } = splitEmulatorFooter(rawBytes);
  const readOnlyReason = isRomHackWriteGuarded(parsed, ctx);
  const writable = readOnlyReason === null;

  let details: Pick<SaveEditorSnapshot, "pokemon" | "bag" | "trainer">;
  if (parsed.generation === 1 || parsed.generation === 2) {
    details = inspectGen12Save(payload, parsed);
  } else if (parsed.generation === 3) {
    details = inspectGen3Save(payload, parsed);
  } else if (parsed.generation === 4 || parsed.generation === 5) {
    details = inspectGen45Save(payload, parsed);
  } else if (parsed.generation === 6 || parsed.generation === 7) {
    details = inspectGen67Save(payload, parsed);
  } else {
    const pokemon: EditableSavePokemon[] = [...parsed.party, ...parsed.boxes].map((mon) => ({
      ...mon,
      slotKey: makeSlotKey(mon),
      pid: 0,
      otid: parsed.trainerId,
      shiny: false,
      friendship: null,
      currentHp: null,
    }));
    details = {
      pokemon,
      bag: {
        supported: false,
        reason: readOnlyReason ?? "Bag editing is not available for Gen 8–9 saves.",
        pockets: [],
      },
      trainer: {
        name: parsed.trainerName,
        maxNameLength: 12,
        trainerId: parsed.trainerId,
        secretId: null,
        money: null,
        maxMoney: 9999999,
        coins: null,
        maxCoins: 0,
        badges: Array.from({ length: 8 }, (_, idx) => idx < parsed.badgeCount),
      },
    };
  }

  const game = itemGame(parsed.generation, parsed.gen67Variant, parsed.gameHint);
  if (game) {
    for (const pocket of details.bag.pockets) {
      pocket.itemGame = game;
      for (const item of pocket.items) {
        const id = parsed.gen67Variant ? physicalPocket(parsed.gen67Variant, item.slotIndex) : pocket.id;
        if (!belongsInPocket(game, id, item.itemId)) {
          // 3DS bags are edited in place, so their stacks cannot be taken out.
          item.removable = !item.readOnlyReason && !pocket.readOnlyReason && !parsed.gen67Variant;
          item.readOnlyReason ??= item.removable
            ? "Unrecognized item for this pocket. Keep it as it is, or remove it."
            : "Unrecognized item for this pocket. Original quantity preserved.";
        }
      }
    }
  }

  return {
    rawBytes,
    payloadLength: payload.length,
    footerBytes: footer,
    parsed,
    writable,
    readOnlyReason,
    ...details,
  };
}

export function applySaveEdits(
  snapshot: SaveEditorSnapshot,
  patch: SaveEditPatch,
  ctx?: SaveWriteContext,
): SaveWriteResult {
  const guardReason = !snapshot.writable
    ? (snapshot.readOnlyReason ?? "This save file is locked to read-only mode.")
    : isRomHackWriteGuarded(snapshot.parsed, ctx);
  if (guardReason) {
    throw new SaveParseError(guardReason);
  }

  const basePayload = snapshot.rawBytes.slice(0, snapshot.payloadLength);
  const gen = snapshot.parsed.generation;

  // Several Pokémon can change at once, so say which one holds the Mail.
  // The writers repeat this check on the bytes they are about to change.
  for (const mon of [...snapshot.parsed.party, ...snapshot.parsed.boxes]) {
    const edit = patch.pokemonEdits?.[makeSlotKey(mon)];
    if (!edit || !isMail(gen, mon.heldItemId)) continue;
    if ((edit.heldItemId !== undefined && edit.heldItemId !== mon.heldItemId) || edit.moveTo?.isParty === false) {
      throw new SaveParseError(
        `Take Mail from ${monLabel(mon)} in-game before changing its item or depositing it.`);
    }
  }

  const patched =
    gen === 1 || gen === 2
      ? patchGen12Save(basePayload, snapshot.parsed, patch, ctx)
      : gen === 3
        ? patchGen3Save(basePayload, snapshot.parsed, patch, ctx)
        : gen === 4 || gen === 5
          ? patchGen45Save(basePayload, snapshot.parsed, patch, ctx)
          : gen === 6 || gen === 7
            ? patchGen67Save(basePayload, snapshot.parsed, patch, ctx)
            : (() => {
                throw new SaveParseError(`Write support is not implemented for Generation ${gen}.`);
              })();

  const fullBytes = reattachFooter(patched.payload, snapshot.footerBytes);

  // Post-write self-verification gate: never return corrupted or truncated bytes.
  if (fullBytes.length !== snapshot.rawBytes.length) {
    throw new SaveParseError(
      `Save integrity check failed: output size (${fullBytes.length}) did not match original size (${snapshot.rawBytes.length}). Write aborted.`,
    );
  }
  for (let i = 0; i < snapshot.footerBytes.length; i += 1) {
    if (fullBytes[snapshot.payloadLength + i] !== snapshot.footerBytes[i]) {
      throw new SaveParseError(
        "Save integrity check failed: emulator footer bytes were altered. Write aborted.",
      );
    }
  }

  const reparsed = parseSaveBuffer(toExactArrayBuffer(fullBytes), snapshot.parsed.fileName);

  if (reparsed.nonVanillaLayout) {
    throw new SaveParseError(
      `Save integrity check failed: patched save contains data LockeLab cannot verify (${reparsed.nonVanillaLayout.reason}). Write aborted to protect your save.`,
    );
  }
  if (
    snapshot.parsed.occupiedPokemonSlots !== undefined &&
    reparsed.occupiedPokemonSlots !== undefined &&
    reparsed.occupiedPokemonSlots !== snapshot.parsed.occupiedPokemonSlots
  ) {
    throw new SaveParseError(
      `Save integrity check failed: expected ${snapshot.parsed.occupiedPokemonSlots} occupied Pokémon slots after patching, but re-parse found ${reparsed.occupiedPokemonSlots}. Write aborted to protect your save.`,
    );
  }

  const originalTotalMons = snapshot.parsed.party.length + snapshot.parsed.boxes.length;
  const reparsedTotalMons = reparsed.party.length + reparsed.boxes.length;
  if (reparsedTotalMons !== originalTotalMons) {
    throw new SaveParseError(
      `Save integrity check failed: expected ${originalTotalMons} Pokémon after patching, but re-parse found ${reparsedTotalMons}. Write aborted to protect your save.`,
    );
  }
  if (snapshot.parsed.party.length > 0 && reparsed.party.length === 0) {
    throw new SaveParseError(
      "Save integrity check failed: party cannot be empty after patching. Write aborted.",
    );
  }

  return {
    bytes: fullBytes,
    unsignedGen7Copy: gen === 7,
    reparsed,
    checksums: patched.checksums,
    identityRemap: patched.identityRemap,
  };
}

export function syncEditedSaveToRun(
  run: RunState,
  writeResult: SaveWriteResult,
  bundle: GameBundle,
  options?: Partial<SaveSyncOptions>,
): { updatedRun: RunState; plan: SaveSyncPlan; baseRun: RunState } {
  if (writeResult.unsignedGen7Copy !== false) {
    throw new SaveParseError("An unsigned Gen 7 copy cannot be synced to a run.");
  }
  const remapEntries = Object.entries(writeResult.identityRemap);
  let baseRun = run;
  if (remapEntries.length > 0) {
    const remap = new Map(remapEntries);
    const nextEncounters = { ...run.encounters };
    let encChanged = false;
    for (const [locId, rec] of Object.entries(nextEncounters)) {
      if (rec.saveIdentity && remap.has(rec.saveIdentity)) {
        nextEncounters[locId] = { ...rec, saveIdentity: remap.get(rec.saveIdentity) };
        encChanged = true;
      }
    }

    let nextConfirmed = run.confirmedSaveMatches;
    let confChanged = false;
    if (run.confirmedSaveMatches) {
      const remappedConfirmed: Record<string, ConfirmedSaveMatch> = {};
      for (const [key, match] of Object.entries(run.confirmedSaveMatches)) {
        const mappedKey = remap.get(key) ?? key;
        const mappedId = remap.get(match.saveIdentity) ?? match.saveIdentity;
        if (mappedKey !== key || mappedId !== match.saveIdentity) confChanged = true;
        remappedConfirmed[mappedKey] = { ...match, saveIdentity: mappedId };
      }
      if (confChanged) nextConfirmed = remappedConfirmed;
    }

    if (encChanged || confChanged) {
      baseRun = {
        ...run,
        ...(encChanged ? { encounters: nextEncounters } : {}),
        ...(confChanged ? { confirmedSaveMatches: nextConfirmed } : {}),
      };
    }
  }

  const graveBox =
    options?.graveBoxIndex !== undefined
      ? options.graveBoxIndex
      : detectGraveBoxIndex(writeResult.reparsed);

  const fingerprint = options?.fingerprint ?? {
    hash: sha256HexSync(writeResult.bytes),
    byteLength: writeResult.bytes.byteLength,
    fileName: writeResult.reparsed.fileName,
  };

  const plan = buildSaveSyncPlan(writeResult.reparsed, bundle, baseRun, {
    syncBadges: options?.syncBadges ?? true,
    includeBoxes: options?.includeBoxes ?? true,
    graveBoxIndex: graveBox,
    source: options?.source ?? "editor",
    fingerprint,
  });
  const updatedRun = applySaveSyncPlan(baseRun, plan, { fingerprint }, bundle);
  return { updatedRun, plan, baseRun };
}
