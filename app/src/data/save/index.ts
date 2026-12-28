import {
  applySaveEdits as applySaveEditsInternal,
  inspectSaveBufferForEditor as inspectSaveBufferForEditorInternal,
  syncEditedSaveToRun,
} from "./editor";
import type {
  SaveEditorSnapshot,
  SaveEditPatch,
  SaveWriteContext,
  SaveWriteResult,
} from "./editorTypes";
import type { ParsedSaveFile } from "./types";

export { getSaveFileSizeError, MAX_SAVE_FILE_BYTES, parseSaveBuffer } from "./detect";
export { GEN67_ID_LIMITS, type Gen67IdLimits } from "./gen67";
export {
  evaluateAutoSyncReview,
  readStableSaveFile,
  type AutoSyncReviewEvaluation,
  type StableReadOptions,
  type StableReadResult,
} from "./monitor";

/** Public editor entrypoint: requires `ctx` so run-level ROM hack guards cannot be omitted accidentally. */
export const inspectSaveBufferForEditor: (
  input: ArrayBuffer | Uint8Array,
  fileName: string,
  ctx: SaveWriteContext,
  preParsed?: ParsedSaveFile,
) => SaveEditorSnapshot = inspectSaveBufferForEditorInternal;

/** Public editor entrypoint: requires `ctx` so run-level ROM hack guards cannot be omitted accidentally. */
export const applySaveEdits: (
  snapshot: SaveEditorSnapshot,
  patch: SaveEditPatch,
  ctx: SaveWriteContext,
) => SaveWriteResult = applySaveEditsInternal;

export { syncEditedSaveToRun };
export {
  buildSaveEditorCatalogs,
  BAG_POCKET_STACK_RULES,
  buildSaveWriteContext,
  canPocketFitBagDraft,
  clampEditableBagItemTotal,
  countBagItemSlots,
  countPocketSlotsUsed,
  edgeExpForLevel,
  expForLevel,
  getAbilityIdToSlugMap,
  getBagPocketStackRule,
  getItemIdToSlugMap,
  getMoveIdToSlugMap,
  getSaveEditorMaxSpeciesId,
  getMaxEditableBagItemTotal,
  getSlugToItemIdMap,
  getSlugToMoveIdMap,
  isRomHackWriteGuarded,
  makeSlotKey,
  SLUG_TO_ABILITY_ID,
  SLUG_TO_MOVE_ID,
  SLUG_TO_NATURE_INDEX,
  type SaveEditorCatalogBundleNames,
  type SaveEditorCatalogEntry,
  type SaveEditorCatalogs,
  type BagPocketStackRule,
  type BagStackRuleVariant,
} from "./editorHelpers";
export type {
  BagItemSaveEdit,
  EditableSavePokemon,
  PokemonSaveEdit,
  PokemonSlotTarget,
  SaveBagItemEntry,
  SaveBagPocket,
  SaveBagSnapshot,
  SaveChecksumChange,
  SaveEditorSnapshot,
  SaveEditPatch,
  SaveTrainerSnapshot,
  SaveWriteContext,
  SaveWriteResult,
  TrainerSaveEdit,
} from "./editorTypes";
export {
  applySaveSyncDecisions,
  applySaveSyncPlan,
  assessSaveIdentityMismatch,
  buildAcceptedSaveFingerprint,
  buildSaveSyncPlan,
  createInitialSaveSyncDecisions,
  formatPlaytimeSeconds,
  formatSaveSyncSummaryLabel,
  getBaseSaveIdentity,
  getSaveGameMismatchWarning,
  needsRollbackChoice,
  planHasTrackerChanges,
  SAVE_PROGRESS_SIGNALS_BY_GEN,
  validateSaveSyncDecisions,
  type ApplySaveSyncResult,
  type GenerationSaveSignalSpec,
  type SaveIdentityMismatchAssessment,
  type SaveMatchConfidence,
  type SaveSyncBadgeItem,
  type SaveSyncBossItem,
  type SaveSyncDiffItem,
  type SaveSyncOptions,
  type SaveSyncPlan,
} from "./reconcile";
export {
  SaveParseError,
  type AmbiguousMatchCandidate,
  type AmbiguousSaveMatch,
  type Gen67Variant,
  type MissingPokemonResolution,
  type MissingSavePokemon,
  type NonVanillaSaveLayout,
  type NonVanillaSaveSlot,
  type NonVanillaSaveSlotReason,
  type ParsedSaveBox,
  type ParsedSaveFile,
  type ParsedSavePokemon,
  type SaveFileFingerprintInput,
  type SaveLocationTable,
  type SaveProgressAssessment,
  type SaveProgressComparison,
  type SaveProgressSignalStatus,
  type SaveReviewSeverity,
  type SaveRollbackDecision,
  type SaveSyncDecisions,
  type SaveSyncSource,
  type SupportedSaveGeneration,
} from "./types";
