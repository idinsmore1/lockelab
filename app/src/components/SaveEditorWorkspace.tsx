import { cloudSaveMessages, type CloudSaveState } from "../sync/useCloudSave";
import { SaveSyncReviewPanel, createInitialSaveSyncDecisions, validateSaveSyncDecisions } from "./SaveSyncReviewModal";
import type { SaveSyncDecisions } from "../data/save";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MutableRefObject,
  type ReactElement,
} from "react";
import {
  AlertTriangle,
  Award,
  Backpack,
  Check,
  Download,
  FileUp,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Skull,
  Sparkles,
  Upload,
  User,
} from "lucide-react";
import type { DerivedDexIndex } from "../data/dex";
import { getNextEvolutions } from "../data/evolutions";
import { titleCaseSlug } from "../data/format";
import type {
  BagItemSaveEdit,
  EditableSavePokemon,
  ParsedSaveFile,
  PokemonSaveEdit,
  SaveChecksumChange,
  SaveEditorSnapshot,
  SaveEditPatch,
  SaveWriteResult,
  SupportedSaveGeneration,
  TrainerSaveEdit,
} from "../data/save";
import { computeSha256Hex } from "../data/save/hash";
import type { AcceptedSaveRecord } from "../data/save/lifecycle";
import { NATURE_INDEX_TO_SLUG, savedPokemonLevel } from "../data/save/tables/text";
import {
  ABILITY_ID_TO_SLUG,
  MOVE_ID_TO_SLUG,
} from "../data/save/tables/idTables";
import { STAT_KEYS, STAT_SHORT_LABELS, type StatKey } from "../data/stats";
import {
  downloadBinarySaveFile,
  makeBackupSaveFileName,
  pickerFailureMessage,
  type FileSystemFileHandleLike,
  type StagedPickedSaveFile,
} from "../hooks/useSaveFileHandle";
import { useSettingsStore } from "../state/settingsStore";
import type { GameBundle, PokemonEntry, StatSpread } from "../types/bundle";
import type { RunState, TabKind } from "../types/run";
import { ModalShell } from "./ModalShell";
import { ItemSprite } from "./ItemSprite";
import { PokemonSprite } from "./PokemonSprite";
import { SaveFileGuide } from "./SaveFileGuide";
import { TypeBadge } from "./TypeBadge";
import { Card, FOCUS_RING } from "./ui";

export interface EditorDraftController {
  downloadDraftCopy: () => boolean;
  discardDraftAndLoadLatest: () => void;
}

export type EditorLinkAction =
  | { kind: "keep" }
  | { kind: "clear" }
  | { kind: "set"; handle: FileSystemFileHandleLike };

export interface EditorCommitPayload {
  separateRun?: RunState;
  mode: "write-linked" | "download-active" | "open-file";
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
  parsed: ParsedSaveFile;
  linkAction: EditorLinkAction;
  updatedRun: RunState | null;
  summaryLabel: string | null;
  markEditorHandled: boolean;
}

export interface SaveEditorWorkspaceProps {
  bundle: GameBundle;
  dexIndex: DerivedDexIndex;
  run: RunState;
  acceptedSave: AcceptedSaveRecord | null;
  cloudSave?: CloudSaveState;
  levelCap: number | null;
  levelCapTrainerName: string | null;
  canUseNativePicker: boolean;
  canWriteLinkedFile: boolean;
  linkedFileName: string | null;
  onPickNativeCandidate: () => Promise<StagedPickedSaveFile | null>;
  onDropSaveCandidate: (dataTransfer: DataTransfer | null | undefined) => Promise<StagedPickedSaveFile | null>;
  onReadLinkedFile: () => Promise<File | null>;
  onWriteLinkedFile: (bytes: Uint8Array) => Promise<boolean>;
  onCommitEditorSave: (payload: EditorCommitPayload) => void;
  onDraftStateChange?: (hasDraft: boolean) => void;
  draftControllerRef?: MutableRefObject<EditorDraftController | null>;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}

type EditorSubTab = "pokemon" | "bag" | "trainer";
type RosterFilter = "party" | "boxes" | "grave";

const NATURE_MOD_STATS: ReadonlyArray<StatKey> = [
  "attack",
  "defense",
  "speed",
  "sp_atk",
  "sp_def",
];

const EV_BERRIES = [
  "pomeg-berry",
  "kelpsy-berry",
  "qualot-berry",
  "hondew-berry",
  "grepa-berry",
  "tamato-berry",
] as const;

const SLUG_TO_ABILITY_ID: Readonly<Record<string, number>> = (() => {
  const out: Record<string, number> = {};
  for (const [idStr, slug] of Object.entries(ABILITY_ID_TO_SLUG)) {
    if (out[slug] === undefined) out[slug] = Number(idStr);
  }
  return out;
})();

function maxSpeciesForGen(gen: SupportedSaveGeneration): number {
  if (gen === 1) return 151;
  if (gen === 2) return 251;
  if (gen === 3) return 386;
  if (gen === 4) return 493;
  if (gen === 5) return 649;
  if (gen === 6) return 721;
  if (gen === 7) return 807;
  return 1025;
}

function getNatureStatSummary(natureIdx: number): {
  label: string;
  up: StatKey | null;
  down: StatKey | null;
} {
  const slug = NATURE_INDEX_TO_SLUG[natureIdx] ?? "hardy";
  const name = titleCaseSlug(slug);
  const inc = Math.floor(natureIdx / 5);
  const dec = natureIdx % 5;
  if (inc === dec) return { label: `${name} (Neutral)`, up: null, down: null };
  const up = NATURE_MOD_STATS[inc] ?? null;
  const down = NATURE_MOD_STATS[dec] ?? null;
  return {
    label: `${name} (+${up ? STAT_SHORT_LABELS[up] : ""}/-${down ? STAT_SHORT_LABELS[down] : ""})`,
    up,
    down,
  };
}

function sumEvs(evs: StatSpread): number {
  return evs.hp + evs.attack + evs.defense + evs.sp_atk + evs.sp_def + evs.speed;
}

function computeDisplayStat(
  gen: SupportedSaveGeneration,
  base: PokemonEntry["base_stats"] | undefined,
  ivs: StatSpread,
  evs: StatSpread,
  level: number,
  natureIdx: number | null,
  stat: StatKey,
  speciesNationalId: number,
): number | null {
  if (!base) return null;
  const lv = Math.max(1, Math.min(100, Math.round(level)));
  if (gen <= 2) {
    const dv = Math.max(0, Math.min(15, Math.floor(ivs[stat] / 2)));
    const evBonus = Math.min(63, Math.floor(evs[stat] / 4));
    if (stat === "hp") {
      return Math.floor((((base.hp + dv) * 2 + evBonus) * lv) / 100) + lv + 10;
    }
    return Math.floor((((base[stat] + dv) * 2 + evBonus) * lv) / 100) + 5;
  }
  if (stat === "hp") {
    if (speciesNationalId === 292) return 1;
    return Math.floor(((2 * base.hp + ivs.hp + Math.floor(evs.hp / 4)) * lv) / 100) + lv + 10;
  }
  const raw =
    Math.floor(((2 * base[stat] + ivs[stat] + Math.floor(evs[stat] / 4)) * lv) / 100) + 5;
  if (natureIdx === null || natureIdx < 0 || natureIdx >= 25) return raw;
  const { up, down } = getNatureStatSummary(natureIdx);
  if (up === stat) return Math.floor(raw * 1.1);
  if (down === stat) return Math.floor(raw * 0.9);
  return raw;
}

function formatBytesSize(len: number): string {
  if (len >= 1024 * 1024) return `${(len / (1024 * 1024)).toFixed(2)} MB`;
  return `${(len / 1024).toFixed(len % 1024 === 0 ? 0 : 1)} KB`;
}

export function SaveEditorWorkspace({
  bundle,
  dexIndex,
  run,
  acceptedSave,
  cloudSave,
  levelCap,
  levelCapTrainerName,
  canUseNativePicker,
  canWriteLinkedFile,
  linkedFileName,
  onPickNativeCandidate,
  onDropSaveCandidate,
  onReadLinkedFile,
  onWriteLinkedFile,
  onCommitEditorSave,
  onDraftStateChange,
  draftControllerRef,
  onOpenTab,
}: SaveEditorWorkspaceProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const saveModRef = useRef<typeof import("../data/save") | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadRequestIdRef = useRef(0);
  const runIdRef = useRef(run.id);
  runIdRef.current = run.id;

  const [snapshot, setSnapshot] = useState<SaveEditorSnapshot | null>(null);
  const [loadedMeta, setLoadedMeta] = useState<{
    runId: string;
    revision: number;
    sha256: string;
  } | null>(null);
  const [pendingIncomingSave, setPendingIncomingSave] = useState<AcceptedSaveRecord | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [subTab, setSubTab] = useState<EditorSubTab>("pokemon");
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>("party");
  const [selectedBoxIndex, setSelectedBoxIndex] = useState<number | "all">("all");
  const [graveBoxIndex, setGraveBoxIndex] = useState<number>(0);
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [activePocketId, setActivePocketId] = useState<string>("");
  const [addItemSlug, setAddItemSlug] = useState<string>("");

  // Pending surgical edits
  const [pokemonEdits, setPokemonEdits] = useState<Record<string, PokemonSaveEdit>>({});
  const [bagCounts, setBagCounts] = useState<Record<string, Record<number, number>>>({});
  const [trainerEdit, setTrainerEdit] = useState<TrainerSaveEdit>({});

  // Export & Safety Modal state
  const [autoBackup, setAutoBackup] = useState(true);
  const [syncToRunOnSave, setSyncToRunOnSave] = useState(true);
  const [exportPreview, setExportPreview] = useState<{
    result: SaveWriteResult;
    diffs: string[];
    baseRevision: number;
    baseSha256: string;
  } | null>(null);
  const [isWritingDisk, setIsWritingDisk] = useState(false);

  const ensureSaveMod = useCallback(
    async () => (saveModRef.current ??= await import("../data/save")),
    [],
  );

  // Map National Dex ID -> Bundle PokemonEntry (default form)
  const speciesMap = useMemo(() => {
    const byId = new Map<number, { slug: string; entry: PokemonEntry }>();
    for (const [slug, entry] of Object.entries(bundle.pokemon)) {
      if (entry.is_default_form || !byId.has(entry.species_id)) {
        byId.set(entry.species_id, { slug, entry });
      }
    }
    return byId;
  }, [bundle.pokemon]);

  const resetDraftEdits = useCallback((snap: SaveEditorSnapshot) => {
    setPokemonEdits({});
    const initialBag: Record<string, Record<number, number>> = {};
    for (const p of snap.bag.pockets) {
      initialBag[p.id] = {};
      for (const it of p.items) initialBag[p.id][it.itemId] = it.count;
    }
    setBagCounts(initialBag);
    setTrainerEdit({});
    setActivePocketId(snap.bag.pockets[0]?.id ?? "");
    const detectedGrave = snap.parsed.boxMeta.find((b) =>
      /\b(dead|grave|graveyard|rip|fainted|fallen)\b/i.test(b.name),
    );
    setGraveBoxIndex(
      detectedGrave?.index ?? -1,
    );
    setSelectedSlotKey(snap.pokemon[0]?.slotKey ?? null);
    setRosterFilter(snap.parsed.party.length > 0 ? "party" : "boxes");
  }, []);

  const loadAcceptedSaveRecord = useCallback(
    async (record: AcceptedSaveRecord, notice?: string) => {
      const reqId = (loadRequestIdRef.current += 1);
      const targetRunId = record.runId;
      const isStale = (): boolean =>
        reqId !== loadRequestIdRef.current || runIdRef.current !== targetRunId;

      setIsLoading(true);
      setError(null);
      try {
        const mod = await ensureSaveMod();
        if (isStale()) return;
        const ctx = mod.buildSaveWriteContext(bundle);
        const snap = mod.inspectSaveBufferForEditor(record.bytes, record.fileName, ctx);
        if (isStale()) return;
        setSnapshot(snap);
        setLoadedMeta({
          runId: record.runId,
          revision: record.revision,
          sha256: record.sha256,
        });
        setPendingIncomingSave(null);
        setExportPreview(null);
        resetDraftEdits(snap);
        if (notice) setStatusNotice(notice);
      } catch (err: unknown) {
        if (isStale()) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not inspect accepted save file for editing.",
        );
      } finally {
        if (reqId === loadRequestIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [bundle, ensureSaveMod, resetDraftEdits],
  );

  const loadPickedSaveFile = useCallback(
    async (file: File, linkAction: EditorLinkAction, restore?: { hash?: string; cancelled: () => boolean }) => {
      const reqId = (loadRequestIdRef.current += 1);
      const targetRunId = runIdRef.current;
      const isStale = (): boolean =>
        reqId !== loadRequestIdRef.current || runIdRef.current !== targetRunId || Boolean(restore?.cancelled());

      setIsLoading(true);
      setError(null);
      setStatusNotice(null);
      try {
        const mod = await ensureSaveMod();
        if (isStale()) return;
        const sizeError = mod.getSaveFileSizeError(file.size, file.name);
        if (sizeError) throw new Error(sizeError);
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isStale()) return;
        const ctx = mod.buildSaveWriteContext(bundle);
        const snap = mod.inspectSaveBufferForEditor(bytes, file.name, ctx);
        const sha256 = await computeSha256Hex(bytes);
        if (isStale()) return;
        if (restore?.hash && restore.hash !== sha256) {
          setError("Your linked file has changed. Review it in Sync Save before editing.");
          return;
        }
        if (acceptedSave && acceptedSave.sha256 !== sha256 &&
            !window.confirm("Use this save in the editor? This replaces the active file link. Unsaved editor changes will be discarded.")) return;
        setSnapshot(snap);
        setLoadedMeta({
          runId: targetRunId,
          revision: (acceptedSave?.revision ?? 0) + 1,
          sha256,
        });
        setPendingIncomingSave(null);
        setExportPreview(null);
        resetDraftEdits(snap);
        onCommitEditorSave({
          mode: "open-file",
          fileName: file.name,
          bytes,
          sha256,
          parsed: snap.parsed,
          linkAction,
          updatedRun: null,
          summaryLabel: null,
          markEditorHandled: false,
        });
      } catch (err: unknown) {
        if (isStale()) return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not parse save file. Make sure this is an in-game battery or decrypted save file.",
        );
      } finally {
        if (reqId === loadRequestIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [acceptedSave?.revision, bundle, ensureSaveMod, onCommitEditorSave, resetDraftEdits],
  );

  const hasPendingEditsRef = useRef(false);
  const loadedMetaRef = useRef(loadedMeta);
  loadedMetaRef.current = loadedMeta;
  const acceptedSaveRef = useRef(acceptedSave);
  acceptedSaveRef.current = acceptedSave;

  // Subscribe to accepted-save revision changes for the active run.
  useEffect(() => {
    if (!acceptedSave && loadedMetaRef.current) {
      setExportPreview(null);
      if (!hasPendingEditsRef.current) {
        setSnapshot(null);
        setLoadedMeta(null);
      }
      return;
    }
    if (!acceptedSave || acceptedSave.runId !== run.id) return;
    const loaded = loadedMetaRef.current;
    const alreadyMatches =
      loaded !== null &&
      loaded.runId === acceptedSave.runId &&
      loaded.revision === acceptedSave.revision &&
      loaded.sha256 === acceptedSave.sha256;
    if (alreadyMatches) {
      setPendingIncomingSave(null);
      return;
    }

    // Invalidate any export preview built from an older revision immediately.
    setExportPreview((prev) =>
      prev && (prev.baseRevision !== acceptedSave.revision || prev.baseSha256 !== acceptedSave.sha256)
        ? null
        : prev,
    );

    // Preserve unsaved drafts instead of silently clobbering user edits.
    if (hasPendingEditsRef.current && loaded && loaded.runId === acceptedSave.runId) {
      setPendingIncomingSave(acceptedSave);
      return;
    }

    // Refresh clean editor to the exact accepted save bytes.
    const sameBytesAsLoaded = Boolean(loaded && loaded.runId === acceptedSave.runId && loaded.sha256 === acceptedSave.sha256);
    if (sameBytesAsLoaded) {
      setLoadedMeta({
        runId: acceptedSave.runId,
        revision: acceptedSave.revision,
        sha256: acceptedSave.sha256,
      });
      setPendingIncomingSave(null);
      return;
    }

    void loadAcceptedSaveRecord(
      acceptedSave,
      loaded ? `Refreshed Save Editor to "${acceptedSave.fileName}" (rev ${acceptedSave.revision}).` : undefined,
    );
  }, [acceptedSave, loadAcceptedSaveRecord, run.id]);

  // If no accepted save exists in memory yet, fall back to reading the linked file once on mount.
  useEffect(() => {
    if (acceptedSave || !linkedFileName || snapshot) return;
    let cancelled = false;
    void onReadLinkedFile().then(
      (file) => {
        if (!cancelled && file && !acceptedSaveRef.current) {
          void loadPickedSaveFile(file, { kind: "keep" }, {
            hash: run.lastSave?.hash,
            cancelled: () => cancelled || Boolean(acceptedSaveRef.current),
          });
        }
      },
      (err: unknown) => {
        if (!cancelled) {
          setError(`Could not read the linked save file${err instanceof Error ? `: ${err.message}` : "."}`);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [acceptedSave, linkedFileName, loadPickedSaveFile, onReadLinkedFile, run.lastSave?.hash, snapshot]);

  useEffect(() => {
    if (!statusNotice) return;
    const t = window.setTimeout(() => setStatusNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [statusNotice]);

  const handleChooseFile = async (manual = false): Promise<void> => {
    if (
      diffLines.length > 0 &&
      !window.confirm("Discard your pending save edits and open a different file?")
    ) {
      return;
    }
    setPickerError(null);
    if (canUseNativePicker && !manual) {
      try {
        const picked = await onPickNativeCandidate();
        if (picked) {
          await loadPickedSaveFile(
            picked.file,
            picked.handle ? { kind: "set", handle: picked.handle } : { kind: "clear" },
          );
        }
        // null = user cancelled the native picker; don't pop a second file dialog.
        return;
      } catch (err) {
        setPickerError(pickerFailureMessage(err));
        return;
      }
    }
    fileInputRef.current?.click();
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setIsDragging(false);
    if (
      diffLines.length > 0 &&
      !window.confirm("Discard your pending save edits and open the dropped file?")
    ) {
      return;
    }
    const targetRunId = runIdRef.current;
    void onDropSaveCandidate(e.dataTransfer).then((picked) => {
      if (picked && runIdRef.current === targetRunId) {
        void loadPickedSaveFile(
          picked.file,
          picked.handle ? { kind: "set", handle: picked.handle } : { kind: "clear" },
        );
      }
    });
  };

  // Resolve effective state of a Pokemon combining base snapshot + pending edit
  const getEffectiveMon = useCallback(
    (mon: EditableSavePokemon) => {
      const edit = pokemonEdits[mon.slotKey];
      const effectiveSpeciesId = edit?.speciesId ?? mon.speciesNationalId;
      const sp = speciesMap.get(effectiveSpeciesId);
      const baseLevel = savedPokemonLevel(mon, sp?.entry);
      const targetContainer = edit?.moveTo
        ? edit.moveTo.isParty
          ? { isParty: true as const, boxIndex: undefined }
          : { isParty: false as const, boxIndex: edit.moveTo.boxIndex }
        : { isParty: mon.isParty, boxIndex: mon.boxIndex };

      return {
        mon,
        edit,
        speciesNationalId: effectiveSpeciesId,
        speciesSlug: sp?.slug ?? null,
        speciesEntry: sp?.entry ?? null,
        spriteTarget: sp?.entry ?? {
          id: effectiveSpeciesId,
          species_slug: `pokemon-${effectiveSpeciesId}`,
          display_name: `#${effectiveSpeciesId}`,
        },
        displaySpeciesName: sp?.entry.display_name ?? `Pokémon #${effectiveSpeciesId}`,
        nickname: edit?.nickname ?? mon.nickname,
        level: edit?.level ?? baseLevel,
        natureIndex: edit?.natureIndex ?? mon.natureIndex,
        abilityId: edit?.abilityId !== undefined ? edit.abilityId : mon.abilityId,
        abilitySlot: edit?.abilitySlot !== undefined ? edit.abilitySlot : mon.abilitySlot,
        heldItemId: edit?.heldItemId ?? mon.heldItemId,
        moveIds: edit?.moveIds ?? mon.moveIds,
        ivs: edit?.ivs ?? mon.ivs,
        evs: edit?.evs ?? mon.evs,
        shiny: edit?.shiny ?? mon.shiny,
        friendship: edit?.friendship ?? mon.friendship,
        isParty: targetContainer.isParty,
        boxIndex: targetContainer.boxIndex,
        isDirty: Boolean(edit && Object.keys(edit).length > 0),
      };
    },
    [pokemonEdits, speciesMap],
  );

  const effectivePokemon = useMemo(
    () => (snapshot ? snapshot.pokemon.map(getEffectiveMon) : []),
    [getEffectiveMon, snapshot],
  );

  const gen = snapshot?.parsed.generation ?? 4;
  const writable = Boolean(snapshot?.writable);

  const itemMaps = useMemo(() => {
    const mod = saveModRef.current;
    if (!mod || !snapshot) {
      return {
        idToSlug: {} as Readonly<Record<number, string>>,
        slugToId: {} as Readonly<Record<string, number>>,
      };
    }
    return {
      idToSlug: mod.getItemIdToSlugMap(snapshot.parsed.generation),
      slugToId: mod.getSlugToItemIdMap(snapshot.parsed.generation),
    };
  }, [snapshot]);

  const getItemDisplayName = useCallback(
    (itemId: number): string => {
      if (itemId <= 0) return "None";
      const slug = itemMaps.idToSlug[itemId];
      if (!slug) return `Item #${itemId}`;
      return bundle.items[slug]?.name ?? titleCaseSlug(slug);
    },
    [bundle.items, itemMaps.idToSlug],
  );

  // Build sorted option catalogs for Held Items, Moves, and Abilities valid in this save generation
  const editorCatalogs = useMemo(() => {
    const mod = saveModRef.current;
    if (!mod || !snapshot) {
      return {
        heldItems: [] as Array<{ id: number; slug: string; name: string }>,
        moves: [] as Array<{ id: number; slug: string; name: string }>,
        abilities: [] as Array<{ id: number; slug: string; name: string }>,
      };
    }
    const maxMoveId =
      gen === 1 ? 165 : gen === 2 ? 251 : gen === 3 ? 354 : gen === 4 ? 467 : gen === 5 ? 559 : gen === 6 ? 621 : 742;
    const maxAbilId =
      gen <= 2 ? 0 : gen === 3 ? 77 : gen === 4 ? 123 : gen === 5 ? 164 : gen === 6 ? 191 : 233;

    const heldItems = Object.entries(itemMaps.idToSlug)
      .map(([idStr, slug]) => ({
        id: Number(idStr),
        slug,
        name: bundle.items[slug]?.name ?? titleCaseSlug(slug),
      }))
      .filter((it) => it.id > 0 && !/^hm0\d$/i.test(it.slug))
      .sort((a, b) => a.name.localeCompare(b.name));

    const moves = Object.entries(MOVE_ID_TO_SLUG)
      .map(([idStr, slug]) => ({
        id: Number(idStr),
        slug,
        name: bundle.moves[slug]?.name ?? titleCaseSlug(slug),
      }))
      .filter((mv) => mv.id >= 1 && mv.id <= maxMoveId && !mv.slug.includes("--"))
      .sort((a, b) => a.name.localeCompare(b.name));

    const abilities = Object.entries(ABILITY_ID_TO_SLUG)
      .map(([idStr, slug]) => ({
        id: Number(idStr),
        slug,
        name: bundle.abilities[slug]?.name ?? titleCaseSlug(slug),
      }))
      .filter((ab) => ab.id >= 1 && ab.id <= maxAbilId)
      .sort((a, b) => a.name.localeCompare(b.name));

    return { heldItems, moves, abilities };
  }, [bundle.abilities, bundle.items, bundle.moves, gen, itemMaps.idToSlug, snapshot]);

  useEffect(() => {
    if (!addItemSlug && editorCatalogs.heldItems.length > 0) {
      const preferred =
        editorCatalogs.heldItems.find((i) => i.slug === "leftovers") ?? editorCatalogs.heldItems[0];
      if (preferred) setAddItemSlug(preferred.slug);
    }
  }, [addItemSlug, editorCatalogs.heldItems]);

  // Build full SaveEditPatch and human-readable diff summary
  const { currentPatch, diffLines } = useMemo(() => {
    if (!snapshot) return { currentPatch: {} as SaveEditPatch, diffLines: [] as string[] };
    const diffs: string[] = [];
    const cleanedMonEdits: Record<string, PokemonSaveEdit> = {};

    for (const eff of effectivePokemon) {
      const { mon, edit } = eff;
      if (!edit || Object.keys(edit).length === 0) continue;
      const origLv = savedPokemonLevel(mon, eff.speciesEntry);
      // Only send fields that actually differ from the save: e.g. dragging the level slider
      // away and back must not rewrite EXP to the level floor or recompute stats.
      const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const changedEdit: PokemonSaveEdit = { ...edit };
      if (changedEdit.speciesId === mon.speciesNationalId) delete changedEdit.speciesId;
      if (changedEdit.nickname === mon.nickname) delete changedEdit.nickname;
      if (changedEdit.level === origLv) delete changedEdit.level;
      if (changedEdit.natureIndex === mon.natureIndex) delete changedEdit.natureIndex;
      if (changedEdit.abilityId === mon.abilityId) delete changedEdit.abilityId;
      if (changedEdit.abilitySlot === mon.abilitySlot) delete changedEdit.abilitySlot;
      if (changedEdit.heldItemId === mon.heldItemId) delete changedEdit.heldItemId;
      if (changedEdit.shiny === mon.shiny) delete changedEdit.shiny;
      if (changedEdit.friendship === mon.friendship) delete changedEdit.friendship;
      if (changedEdit.moveIds !== undefined && sameJson(changedEdit.moveIds, mon.moveIds)) delete changedEdit.moveIds;
      if (changedEdit.ivs !== undefined && sameJson(changedEdit.ivs, mon.ivs)) delete changedEdit.ivs;
      if (changedEdit.evs !== undefined && sameJson(changedEdit.evs, mon.evs)) delete changedEdit.evs;
      if (Object.keys(changedEdit).length === 0) continue;
      cleanedMonEdits[mon.slotKey] = changedEdit;
      const label = `${mon.nickname || eff.displaySpeciesName} (${eff.displaySpeciesName})`;
      if (edit.speciesId !== undefined && edit.speciesId !== mon.speciesNationalId) {
        const fromSp = speciesMap.get(mon.speciesNationalId)?.entry.display_name ?? `#${mon.speciesNationalId}`;
        diffs.push(`${mon.nickname || fromSp}: Evolve ${fromSp} → ${eff.displaySpeciesName}`);
      }
      if (edit.nickname !== undefined && edit.nickname !== mon.nickname) {
        diffs.push(`${label}: Nickname "${mon.nickname}" → "${edit.nickname}"`);
      }
      if (edit.level !== undefined && edit.level !== origLv) {
        diffs.push(`${label}: Lv ${origLv} → Lv ${edit.level}`);
      }
      if (edit.natureIndex !== undefined && edit.natureIndex !== mon.natureIndex) {
        const fromNat = mon.natureIndex !== null ? titleCaseSlug(NATURE_INDEX_TO_SLUG[mon.natureIndex] ?? "") : "—";
        const toNat = titleCaseSlug(NATURE_INDEX_TO_SLUG[edit.natureIndex] ?? "");
        diffs.push(`${label}: Nature ${fromNat} → ${toNat}`);
      }
      if (edit.abilityId !== undefined && edit.abilityId !== mon.abilityId && edit.abilityId !== null) {
        const toAb = ABILITY_ID_TO_SLUG[edit.abilityId]
          ? titleCaseSlug(ABILITY_ID_TO_SLUG[edit.abilityId])
          : `#${edit.abilityId}`;
        diffs.push(`${label}: Ability → ${toAb}`);
      }
      if (edit.abilitySlot !== undefined && edit.abilitySlot !== mon.abilitySlot && edit.abilitySlot !== null) {
        const abSlug = eff.speciesEntry?.abilities[edit.abilitySlot];
        diffs.push(`${label}: Ability → ${abSlug ? (bundle.abilities[abSlug]?.name ?? titleCaseSlug(abSlug)) : `Slot ${edit.abilitySlot + 1}`}`);
      }
      if (edit.heldItemId !== undefined && edit.heldItemId !== mon.heldItemId) {
        diffs.push(`${label}: Held Item ${getItemDisplayName(mon.heldItemId)} → ${getItemDisplayName(edit.heldItemId)}`);
      }
      if (edit.shiny !== undefined && edit.shiny !== mon.shiny) {
        diffs.push(`${label}: Shiny → ${edit.shiny ? "Yes ★" : "Normal"}`);
      }
      if (edit.friendship !== undefined && edit.friendship !== mon.friendship) {
        diffs.push(`${label}: Friendship ${mon.friendship ?? "—"} → ${edit.friendship}`);
      }
      if (edit.moveIds !== undefined && JSON.stringify(edit.moveIds) !== JSON.stringify(mon.moveIds)) {
        const mvNames = edit.moveIds.map((id) => {
          const s = MOVE_ID_TO_SLUG[id];
          return s ? (bundle.moves[s]?.name ?? titleCaseSlug(s)) : `#${id}`;
        });
        diffs.push(`${label}: Moves → ${mvNames.join(", ") || "—"}`);
      }
      if (edit.ivs !== undefined && JSON.stringify(edit.ivs) !== JSON.stringify(mon.ivs)) {
        diffs.push(`${label}: IVs updated (${STAT_KEYS.map((k) => edit.ivs![k]).join("/")})`);
      }
      if (edit.evs !== undefined && JSON.stringify(edit.evs) !== JSON.stringify(mon.evs)) {
        diffs.push(`${label}: EVs updated (${sumEvs(edit.evs)} total)`);
      }
      if (edit.moveTo !== undefined) {
        const dest = edit.moveTo.isParty
          ? "Active Party"
          : (snapshot.parsed.boxMeta[edit.moveTo.boxIndex]?.name ?? `Box ${edit.moveTo.boxIndex + 1}`);
        diffs.push(`${label}: Relocated → ${dest}`);
      }
    }

    const bagEdits: BagItemSaveEdit[] = [];
    for (const pocket of snapshot.bag.pockets) {
      const origMap = new Map(pocket.items.map((i) => [i.itemId, i.count]));
      const curPocket = bagCounts[pocket.id] ?? {};
      const allIds = new Set<number>([...origMap.keys(), ...Object.keys(curPocket).map(Number)]);
      for (const itemId of allIds) {
        const before = origMap.get(itemId) ?? 0;
        const after = curPocket[itemId] ?? 0;
        if (before !== after) {
          bagEdits.push({ pocketId: pocket.id, itemId, count: after });
          diffs.push(`Bag (${pocket.label}): ${getItemDisplayName(itemId)} ×${before} → ×${after}`);
        }
      }
    }

    const cleanedTrainer: TrainerSaveEdit = {};
    if (trainerEdit.name !== undefined && trainerEdit.name !== snapshot.trainer.name) {
      cleanedTrainer.name = trainerEdit.name;
      diffs.push(`Trainer Name: "${snapshot.trainer.name}" → "${trainerEdit.name}"`);
    }
    if (trainerEdit.money !== undefined && trainerEdit.money !== snapshot.trainer.money) {
      cleanedTrainer.money = trainerEdit.money;
      diffs.push(`Money: ₽${(snapshot.trainer.money ?? 0).toLocaleString()} → ₽${trainerEdit.money.toLocaleString()}`);
    }
    if (trainerEdit.coins !== undefined && trainerEdit.coins !== snapshot.trainer.coins) {
      cleanedTrainer.coins = trainerEdit.coins;
      diffs.push(`Coins: ${(snapshot.trainer.coins ?? 0).toLocaleString()} → ${trainerEdit.coins.toLocaleString()}`);
    }
    if (
      trainerEdit.badges !== undefined &&
      JSON.stringify(trainerEdit.badges) !== JSON.stringify(snapshot.trainer.badges)
    ) {
      cleanedTrainer.badges = trainerEdit.badges;
      diffs.push(`Badges: ${trainerEdit.badges.filter(Boolean).length}/${trainerEdit.badges.length} active`);
    }
    if (
      trainerEdit.kantoBadges !== undefined &&
      JSON.stringify(trainerEdit.kantoBadges) !== JSON.stringify(snapshot.trainer.kantoBadges)
    ) {
      cleanedTrainer.kantoBadges = trainerEdit.kantoBadges;
      diffs.push(`Kanto Badges: ${trainerEdit.kantoBadges.filter(Boolean).length}/8 active`);
    }

    const patch: SaveEditPatch = {
      ...(Object.keys(cleanedMonEdits).length > 0 ? { pokemonEdits: cleanedMonEdits } : {}),
      ...(bagEdits.length > 0 ? { bagEdits } : {}),
      ...(Object.keys(cleanedTrainer).length > 0 ? { trainerEdit: cleanedTrainer } : {}),
    };
    return { currentPatch: patch, diffLines: diffs };
  }, [
    bagCounts,
    bundle.abilities,
    bundle.moves,
    effectivePokemon,
    getItemDisplayName,
    snapshot,
    trainerEdit,
  ]);

  const updateMonEdit = useCallback(
    (slotKey: string, updater: (prev: PokemonSaveEdit) => PokemonSaveEdit) => {
      setPokemonEdits((prev) => {
        const next = updater(prev[slotKey] ?? {});
        return { ...prev, [slotKey]: next };
      });
    },
    [],
  );

  // Find next unoccupied slot in target PC box (accounting for snapshot boxes + pending moveTo targets)
  const findFreeBoxSlot = useCallback(
    (targetBoxIdx: number): number | null => {
      if (!snapshot) return null;
      const boxCap = snapshot.parsed.generation <= 2 ? 20 : 30;
      const used = new Set<number>();
      for (const eff of effectivePokemon) {
        if (!eff.isParty && eff.boxIndex === targetBoxIdx) {
          const slot = eff.edit?.moveTo && !eff.edit.moveTo.isParty
            ? eff.edit.moveTo.boxSlot
            : (eff.mon.boxSlot ?? 0);
          used.add(slot);
        }
      }
      for (let s = 0; s < boxCap; s += 1) {
        if (!used.has(s)) return s;
      }
      return null;
    },
    [effectivePokemon, snapshot],
  );

  const partyEffectiveCount = useMemo(
    () => effectivePokemon.filter((p) => p.isParty).length,
    [effectivePokemon],
  );
  const graveEffectiveCount = useMemo(
    () => effectivePokemon.filter((p) => !p.isParty && p.boxIndex === graveBoxIndex).length,
    [effectivePokemon, graveBoxIndex],
  );
  const boxesEffectiveCount = useMemo(
    () => effectivePokemon.filter((p) => !p.isParty && p.boxIndex !== graveBoxIndex).length,
    [effectivePokemon, graveBoxIndex],
  );

  const visibleRoster = useMemo(() => {
    if (rosterFilter === "party") return effectivePokemon.filter((p) => p.isParty);
    if (rosterFilter === "grave") {
      return effectivePokemon.filter((p) => !p.isParty && p.boxIndex === graveBoxIndex);
    }
    return effectivePokemon.filter(
      (p) =>
        !p.isParty &&
        p.boxIndex !== graveBoxIndex &&
        (selectedBoxIndex === "all" || p.boxIndex === selectedBoxIndex),
    );
  }, [effectivePokemon, graveBoxIndex, rosterFilter, selectedBoxIndex]);

  const selectedEff = useMemo(
    () =>
      effectivePokemon.find((p) => p.mon.slotKey === selectedSlotKey) ??
      visibleRoster[0] ??
      effectivePokemon[0] ??
      null,
    [effectivePokemon, selectedSlotKey, visibleRoster],
  );

  const handleMoveToGraveOrRestore = (eff: ReturnType<typeof getEffectiveMon>): void => {
    if (!snapshot || !writable) return;
    setError(null);
    const inGrave = !eff.isParty && eff.boxIndex === graveBoxIndex;
    if (inGrave) {
      // Restore to Box 1 (or first non-grave box with space)
      const fallbackBox = snapshot.parsed.boxMeta.find((b) => b.index !== graveBoxIndex)?.index ?? 0;
      const freeSlot = findFreeBoxSlot(fallbackBox);
      if (freeSlot === null) {
        setError(`Target box is full.`);
        return;
      }
      updateMonEdit(eff.mon.slotKey, (prev) => ({
        ...prev,
        moveTo: { isParty: false, boxIndex: fallbackBox, boxSlot: freeSlot },
      }));
      setStatusNotice(`Queued ${eff.nickname || eff.displaySpeciesName} to restore to ${snapshot.parsed.boxMeta[fallbackBox]?.name ?? "Box 1"}.`);
      return;
    }
    if (eff.isParty && partyEffectiveCount <= 1) {
      setError("Your party must keep at least 1 Pokémon.");
      return;
    }
    if (graveBoxIndex < 0) {
      setError("Select a grave box in the Grave tab before moving a Pokémon there.");
      return;
    }
    const freeSlot = findFreeBoxSlot(graveBoxIndex);
    if (freeSlot === null) {
      setError("Selected Grave box is full.");
      return;
    }
    updateMonEdit(eff.mon.slotKey, (prev) => ({
      ...prev,
      moveTo: { isParty: false, boxIndex: graveBoxIndex, boxSlot: freeSlot },
    }));
    setStatusNotice(
      `Queued ${eff.nickname || eff.displaySpeciesName} to move to ${snapshot.parsed.boxMeta[graveBoxIndex]?.name ?? "Grave"}.`,
    );
  };

  const handleTogglePartyDeposit = (eff: ReturnType<typeof getEffectiveMon>): void => {
    if (!snapshot || !writable) return;
    setError(null);
    if (eff.isParty) {
      if (partyEffectiveCount <= 1) {
        setError("Your party must keep at least 1 Pokémon.");
        return;
      }
      const targetBox = snapshot.parsed.boxMeta.find((b) => b.index !== graveBoxIndex)?.index ?? 0;
      const freeSlot = findFreeBoxSlot(targetBox);
      if (freeSlot === null) {
        setError("Target PC box is full.");
        return;
      }
      updateMonEdit(eff.mon.slotKey, (prev) => ({
        ...prev,
        moveTo: { isParty: false, boxIndex: targetBox, boxSlot: freeSlot },
      }));
    } else {
      if (partyEffectiveCount >= 6) {
        setError("Your party already has 6 Pokémon — deposit one first.");
        return;
      }
      updateMonEdit(eff.mon.slotKey, (prev) => ({
        ...prev,
        moveTo: { isParty: true, partySlot: partyEffectiveCount },
      }));
    }
  };

  // Smart Nuzlocke QoL Bag injector across Gen 1-7
  const injectBagSlug = useCallback(
    (slug: string, delta: number, preferredPockets: string[]) => {
      if (!snapshot || !writable || !snapshot.bag.supported) return;
      const itemId = itemMaps.slugToId[slug];
      if (!itemId) {
        setError(`"${titleCaseSlug(slug)}" is not available in Generation ${snapshot.parsed.generation}.`);
        return;
      }
      // First check if item already exists in any pocket
      let targetPocket = snapshot.bag.pockets.find(
        (p) => (bagCounts[p.id]?.[itemId] ?? 0) > 0 || p.items.some((i) => i.itemId === itemId),
      );
      if (!targetPocket) {
        for (const pref of preferredPockets) {
          const found = snapshot.bag.pockets.find((p) => p.id === pref && p.canInsertNew);
          if (found) {
            targetPocket = found;
            break;
          }
        }
      }
      if (!targetPocket) {
        targetPocket = snapshot.bag.pockets.find((p) => p.canInsertNew);
      }
      if (!targetPocket) {
        setError(
          `In Gen ${snapshot.parsed.generation} saves, "${titleCaseSlug(slug)}" must already have at least 1 stack in your bag to adjust its quantity.`,
        );
        return;
      }
      setError(null);
      const pocketId = targetPocket.id;
      const maxQty = targetPocket.maxQty;
      setBagCounts((prev) => {
        const cur = prev[pocketId]?.[itemId] ?? 0;
        return {
          ...prev,
          [pocketId]: { ...(prev[pocketId] ?? {}), [itemId]: Math.min(maxQty, cur + delta) },
        };
      });
      setActivePocketId(pocketId);
      setStatusNotice(`Added +${delta} ${getItemDisplayName(itemId)} to ${targetPocket.label}.`);
    },
    [bagCounts, getItemDisplayName, itemMaps.slugToId, snapshot, writable],
  );

  const hasPendingEdits = Boolean(snapshot && diffLines.length > 0);
  hasPendingEditsRef.current = hasPendingEdits;

  useEffect(() => {
    onDraftStateChange?.(hasPendingEdits);
  }, [hasPendingEdits, onDraftStateChange]);

  // Invalidate any stale export preview whenever the underlying snapshot or pending patch changes.
  useEffect(() => {
    setExportPreview(null);
  }, [currentPatch, snapshot]);

  const isDraftStaleAgainstActive = Boolean(
    (!acceptedSave && loadedMeta) || acceptedSave &&
      loadedMeta &&
      loadedMeta.runId === acceptedSave.runId &&
      (loadedMeta.revision !== acceptedSave.revision || loadedMeta.sha256 !== acceptedSave.sha256),
  );

  const handleDownloadDraftCopy = useCallback((): boolean => {
    const mod = saveModRef.current;
    if (!snapshot || !mod) return false;
    setError(null);
    try {
      const ctx = mod.buildSaveWriteContext(bundle);
      const result = mod.applySaveEdits(snapshot, currentPatch, ctx);
      const draftName = snapshot.parsed.fileName.replace(/(\.[^.]+)$/, ".draft$1");
      downloadBinarySaveFile(
        draftName === snapshot.parsed.fileName ? `${snapshot.parsed.fileName}.draft` : draftName,
        result.bytes,
      );
      setStatusNotice(
        `Downloaded draft copy "${draftName}". Active run, incoming save, and linked file were left unchanged.`,
      );
      return true;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not export draft copy.");
      return false;
    }
  }, [bundle, currentPatch, snapshot]);

  const handleDiscardDraftAndLoadLatest = useCallback((): void => {
    const target = pendingIncomingSave ?? acceptedSaveRef.current;
    if (target && target.runId === runIdRef.current) {
      void loadAcceptedSaveRecord(
        target,
        `Discarded draft edits and loaded "${target.fileName}" (rev ${target.revision}).`,
      );
      return;
    }
    if (snapshot) {
      resetDraftEdits(snapshot);
      setPendingIncomingSave(null);
      setExportPreview(null);
    }
  }, [loadAcceptedSaveRecord, pendingIncomingSave, resetDraftEdits, snapshot]);

  useEffect(() => {
    if (!draftControllerRef) return;
    draftControllerRef.current = {
      downloadDraftCopy: handleDownloadDraftCopy,
      discardDraftAndLoadLatest: handleDiscardDraftAndLoadLatest,
    };
    return () => {
      draftControllerRef.current = null;
    };
  }, [draftControllerRef, handleDiscardDraftAndLoadLatest, handleDownloadDraftCopy]);

  const handleOpenExportPreview = (): void => {
    const mod = saveModRef.current;
    if (!snapshot || !mod) return;
    setError(null);
    try {
      const ctx = mod.buildSaveWriteContext(bundle);
      const result = mod.applySaveEdits(snapshot, currentPatch, ctx);
      setExportPreview({
        result,
        diffs: diffLines,
        baseRevision: loadedMeta?.revision ?? acceptedSave?.revision ?? 0,
        baseSha256: loadedMeta?.sha256 ?? "",
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Save verification failed — write aborted.");
    }
  };

  const handleDownloadOriginalBackup = (): void => {
    if (!snapshot) return;
    const bakName = makeBackupSaveFileName(snapshot.parsed.fileName);
    downloadBinarySaveFile(bakName, snapshot.rawBytes);
    setStatusNotice(`Downloaded untouched backup "${bakName}".`);
  };

  // Gen 7 needs a new save signature after checksum changes. Keep the original recoverable.
  const copyOnly = snapshot?.parsed.generation === 7;
  const review = useMemo(() => {
    if (copyOnly || !exportPreview || !syncToRunOnSave) return null;
    return saveModRef.current?.syncEditedSaveToRun(run, exportPreview.result, bundle, {
      graveBoxIndex: graveBoxIndex < 0 ? null : graveBoxIndex,
    }) ?? null;
  }, [copyOnly, exportPreview, run, bundle, graveBoxIndex, syncToRunOnSave]);
  const [selection, setSelection] = useState<{review: typeof review; decisions: SaveSyncDecisions}>();
  const decisions = selection && selection.review === review ? selection.decisions :
    review ? createInitialSaveSyncDecisions(review.plan, run.name) : {};
  const validation = review ? validateSaveSyncDecisions(review.plan, decisions) : {valid:true,error:null};
  const blocked = !validation.valid || decisions.rollbackAction === "keep-current";
  const finalizeAfterCommit = useCallback(
    async (
      result: SaveWriteResult,
      mode: "write-linked" | "download-active",
      actionLabel: string,
    ) => {
      const mod = saveModRef.current;
      if (!mod || !snapshot) return;
      const sha256 = await computeSha256Hex(result.bytes);
      let updatedRun: RunState | null = null;
      let summaryLabel: string | null = null;

      const resolved = review ? mod.applySaveSyncDecisions(review.baseRun, review.plan, decisions, bundle) : null;
      if (resolved) {
        updatedRun = resolved.action === "applied" ? resolved.updatedRun : null;
        summaryLabel = resolved.summaryLabel || "Synced edited save";
      }

      const ctx = mod.buildSaveWriteContext(bundle);
      const refreshed = mod.inspectSaveBufferForEditor(
        result.bytes,
        snapshot.parsed.fileName,
        ctx,
      );
      setSnapshot(refreshed);
      setLoadedMeta({
        runId: run.id,
        revision: (acceptedSave?.revision ?? 0) + 1,
        sha256,
      });
      setPendingIncomingSave(null);
      resetDraftEdits(refreshed);
      setExportPreview(null);
      setStatusNotice(actionLabel);

      onCommitEditorSave({
        mode,
        separateRun: resolved?.separateRun,
        fileName: snapshot.parsed.fileName,
        bytes: result.bytes,
        sha256,
        parsed: result.reparsed,
        linkAction: { kind: "keep" },
        updatedRun,
        summaryLabel,
        markEditorHandled: true,
      });
    },
    [acceptedSave?.revision, bundle, review, decisions, onCommitEditorSave, resetDraftEdits, run, snapshot],
  );

  /** "Download a copy": leaves active run, accepted save, linked file, monitoring, and backup unchanged. */
  const handleConfirmDownloadCopy = (): void => {
    if (!snapshot || !exportPreview) return;
    if (autoBackup) {
      downloadBinarySaveFile(
        makeBackupSaveFileName(snapshot.parsed.fileName),
        snapshot.rawBytes,
      );
      window.setTimeout(() => {
        downloadBinarySaveFile(snapshot.parsed.fileName, exportPreview.result.bytes);
      }, 150);
    } else {
      downloadBinarySaveFile(snapshot.parsed.fileName, exportPreview.result.bytes);
    }
    setExportPreview(null);
    setStatusNotice(
      `Downloaded a separate copy of "${snapshot.parsed.fileName}". Active run and linked file were left unchanged.`,
    );
  };

  /** "Download and use as active save": updates tracker/accepted save and pauses watching the old linked file. */
  const handleConfirmDownloadActive = async (): Promise<void> => {
    if (copyOnly || !snapshot || !exportPreview) return;
    if (autoBackup) {
      downloadBinarySaveFile(
        makeBackupSaveFileName(snapshot.parsed.fileName),
        snapshot.rawBytes,
      );
      window.setTimeout(() => {
        downloadBinarySaveFile(snapshot.parsed.fileName, exportPreview.result.bytes);
      }, 150);
    } else {
      downloadBinarySaveFile(snapshot.parsed.fileName, exportPreview.result.bytes);
    }
    await finalizeAfterCommit(
      exportPreview.result,
      "download-active",
      autoBackup
        ? `Downloaded backup .bak + active save "${snapshot.parsed.fileName}".`
        : `Downloaded "${snapshot.parsed.fileName}" and set it as active save.`,
    );
  };

  const handleConfirmWriteLinked = async (): Promise<void> => {
    if (copyOnly || !snapshot || !exportPreview || !canWriteLinkedFile) return;
    setIsWritingDisk(true);
    setError(null);
    try {
      // Block stale writes if a newer accepted save revision arrived while editing/previewing.
      if (
        isDraftStaleAgainstActive ||
        (acceptedSave &&
          (exportPreview.baseRevision !== acceptedSave.revision ||
            exportPreview.baseSha256 !== acceptedSave.sha256))
      ) {
        setExportPreview(null);
        throw new Error(
          "A newer save was accepted for this run while you were editing. Write aborted — download a draft copy or reload the incoming save first.",
        );
      }

      // Refuse to overwrite the linked file unless it still holds exactly the bytes this
      // patch was built from. Otherwise we would clobber a different save (the user loaded
      // file A via drag-drop / file input / Import modal re-link while the handle points at
      // file B) or newer in-game progress written by the emulator since loading.
      const linkedFile = await onReadLinkedFile();
      const linkedBytes = linkedFile && linkedFile.size === snapshot.rawBytes.byteLength ? new Uint8Array(await linkedFile.arrayBuffer()) : null;
      const sameAsLoaded =
        linkedBytes !== null &&
        linkedBytes.length === snapshot.rawBytes.length &&
        linkedBytes.every((b, i) => b === snapshot.rawBytes[i]);
      if (!sameAsLoaded) {
        throw new Error(
          `The linked file "${linkedFileName ?? "save"}" no longer matches the save loaded in the editor (a different file is linked, or it changed on disk). Nothing was written — reload the linked file or download a copy instead.`,
        );
      }
      if (autoBackup) {
        downloadBinarySaveFile(
          makeBackupSaveFileName(snapshot.parsed.fileName),
          snapshot.rawBytes,
        );
      }
      const ok = await onWriteLinkedFile(exportPreview.result.bytes);
      if (!ok) {
        throw new Error("Could not write directly to linked file — use Download instead.");
      }
      await finalizeAfterCommit(
        exportPreview.result,
        "write-linked",
        `Wrote verified changes directly to "${linkedFileName ?? snapshot.parsed.fileName}".`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to write to linked save file.");
    } finally {
      setIsWritingDisk(false);
    }
  };

  const fileInputEl = (
    <>
      {pickerError && (
        <p role="alert" className="text-sm text-amber-900">
          {pickerError}{" "}
          <button type="button" className="font-semibold underline" onClick={() => void handleChooseFile(true)}>
            Import a copy
          </button>
        </p>
      )}
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void loadPickedSaveFile(f, { kind: "clear" });
        }}
      />
    </>
  );

  if (!snapshot && cloudSave === "loading") {
    return <p role="status" className="py-8 text-center text-sm text-slate-600">{cloudSaveMessages.loading}</p>;
  }

  // Empty state before a save is loaded
  if (!snapshot) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {fileInputEl}
        {cloudSave && <p role="status" className="text-sm text-slate-700">{cloudSaveMessages[cloudSave]}</p>}
        <Card compact={isCompact} className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition ${
              isDragging
                ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)]"
                : "border-slate-300 bg-slate-50/70 hover:border-slate-400"
            }`}
          >
            <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ce-accent-soft)] text-[var(--ce-accent)]">
              {isLoading ? (
                <RefreshCw className="h-6 w-6 animate-spin" aria-hidden="true" />
              ) : (
                <FileUp className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <h1 className="text-base font-bold text-slate-900">
              {isLoading ? "Validating save checksums…" : "Open a Save File in the Save Editor"}
            </h1>
            <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
              Surgically edit Party &amp; PC Box Pokémon, Rare Candies, Bag items, EVs/IVs, movesets, and badges across{" "}
              <strong className="font-semibold text-slate-700">Generations 1–7</strong> (RBY, GSC, GBA, DS/Drayano hacks, and decrypted 3DS{" "}
              <code className="rounded bg-slate-200/70 px-1 py-0.5">main</code> saves). All edits run 100% locally with pre-write checksum &amp; re-parse verification.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={isLoading}
                onClick={() => void handleChooseFile()}
                className={`inline-flex items-center gap-2 rounded-xl bg-[var(--ce-accent)] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] disabled:opacity-60 cursor-pointer ${FOCUS_RING}`}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Choose Save File</span>
              </button>
              <SaveFileGuide game={bundle} />
              {linkedFileName && (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() =>
                    void onReadLinkedFile().then(
                      (f) => {
                        if (f) void loadPickedSaveFile(f, { kind: "keep" });
                      },
                      (err: unknown) => setError(`Could not read the linked save file${err instanceof Error ? `: ${err.message}` : "."}`),
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
                >
                  <HardDrive className="h-4 w-4 text-[var(--ce-accent)]" aria-hidden="true" />
                  <span>Load Linked ({linkedFileName})</span>
                </button>
              )}
            </div>
          </div>

          {pendingIncomingSave && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-semibold">
                Newer active save accepted ({pendingIncomingSave.fileName}) while you have unsaved edits
              </div>
              <p className="mt-0.5 text-[11px] text-amber-900">
                Your draft is preserved and direct linked writes are blocked until you load the incoming save.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleDownloadDraftCopy()}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 transition hover:bg-amber-100/70 ${FOCUS_RING}`}
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>Download draft copy</span>
            </button>
            <button
              type="button"
              onClick={handleDiscardDraftAndLoadLatest}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
            >
              <span>Discard edits &amp; load incoming</span>
            </button>
            <button
              type="button"
              onClick={() => setPendingIncomingSave(null)}
              className={`rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              Keep editing draft
            </button>
          </div>
        </div>
      )}

      {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-800"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </Card>
      </div>
    );
  }

  const activePocket =
    snapshot.bag.pockets.find((p) => p.id === activePocketId) ?? snapshot.bag.pockets[0] ?? null;
  const activeTrainerName = trainerEdit.name ?? snapshot.trainer.name;
  const activeTrainerMoney = trainerEdit.money ?? snapshot.trainer.money;
  const activeTrainerCoins = trainerEdit.coins ?? snapshot.trainer.coins;
  const activeBadges = trainerEdit.badges ?? snapshot.trainer.badges;
  const activeKantoBadges = trainerEdit.kantoBadges ?? snapshot.trainer.kantoBadges;

  return (
    <div className="space-y-4">
      {fileInputEl}

      {/* Save File Context & Safety Action Strip */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-800">
              <span
                className={`h-2 w-2 rounded-full ${writable ? "bg-emerald-500" : "bg-amber-500"}`}
              />
              <span className="font-mono font-semibold truncate max-w-[180px] sm:max-w-[240px]">
                {snapshot.parsed.fileName}
              </span>
              <span className="text-slate-500">
                {acceptedSave?.source === "cloud-backup" && loadedMeta?.sha256 === acceptedSave.sha256 && "Cloud backup · "}{formatBytesSize(snapshot.rawBytes.length)} · {snapshot.parsed.gameHintLabel}
              </span>
            </span>

            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              <span>Checksums OK</span>
            </span>

            <button
              type="button"
              onClick={() => void handleChooseFile()}
              className={`rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 cursor-pointer ${FOCUS_RING}`}
            >
              Switch File
            </button>

            {diffLines.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800 tabular-nums">
                {diffLines.length} pending {diffLines.length === 1 ? "edit" : "edits"}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoBackup}
                onChange={(e) => setAutoBackup(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>
                Auto-backup <code className="font-mono text-[11px]">.bak</code>
              </span>
            </label>

            <button
              type="button"
              onClick={handleDownloadOriginalBackup}
              title="Download an untouched copy of the loaded save file"
              className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              <span className="hidden sm:inline">Backup .bak</span>
            </button>

            <button
              type="button"
              disabled={diffLines.length === 0}
              onClick={() => resetDraftEdits(snapshot)}
              className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer ${FOCUS_RING}`}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Revert</span>
            </button>

            <button
              type="button"
              disabled={!writable}
              onClick={handleOpenExportPreview}
              className={`inline-flex items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-3 py-1.5 font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export .sav</span>
            </button>
          </div>
        </div>

        {copyOnly && (
          <p role="note" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            Gen 7 edits are copy-only. LockeLab cannot sign edited files, so the game may reject them.
            Keep your original save.
          </p>
        )}
        {/* ROM Hack Save Guard / Read-Only Protection Banner */}
        {!writable && snapshot.readOnlyReason && (
          <div className="flex items-start gap-2.5 border-t border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 sm:px-4">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span>{snapshot.readOnlyReason}</span>
          </div>
        )}

        {gen !== bundle.meta.generation && writable && (
          <div className="flex items-start gap-2 border-t border-indigo-100 bg-indigo-50/70 px-3.5 py-2 text-xs text-indigo-900 sm:px-4">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" aria-hidden="true" />
            <span>
              Loaded save is <strong>Gen {gen}</strong> ({snapshot.parsed.gameHintLabel}), while your active run is{" "}
              <strong>{bundle.meta.name}</strong> (Gen {bundle.meta.generation}). Save edits still follow exact Gen {gen} binary rules.
            </span>
          </div>
        )}
      </div>

      {pendingIncomingSave && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-semibold">
                Newer active save accepted ({pendingIncomingSave.fileName}) while you have unsaved edits
              </div>
              <p className="mt-0.5 text-[11px] text-amber-900">
                Your draft is preserved and direct linked writes are blocked until you load the incoming save.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleDownloadDraftCopy()}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 transition hover:bg-amber-100/70 ${FOCUS_RING}`}
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>Download draft copy</span>
            </button>
            <button
              type="button"
              onClick={handleDiscardDraftAndLoadLatest}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
            >
              <span>Discard edits &amp; load incoming</span>
            </button>
            <button
              type="button"
              onClick={() => setPendingIncomingSave(null)}
              className={`rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              Keep editing draft
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="font-semibold text-red-700 hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900"
        >
          <Check className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Sub-Navigation: Party & Boxes | Bag & Nuzlocke QoL | Trainer & Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
          {(
            [
              ["pokemon", "Party & Boxes", Sparkles],
              ["bag", "Bag & Nuzlocke QoL", Backpack],
              ["trainer", "Trainer & Badges", User],
            ] as const
          ).map(([id, label, Icon]) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                  active
                    ? "bg-[var(--ce-accent)] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-200/60 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        <span className="text-[11px] text-slate-500">
          Surgical in-place patch mode · Unknown save bytes &amp; backup slots preserved
        </span>
      </div>

      {/* SUB-TAB 1: PARTY & BOXES */}
      {subTab === "pokemon" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
          {/* Left Roster Column */}
          <aside className="space-y-3 lg:col-span-4">
            <Card compact={isCompact} className="space-y-3">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    ["party", `Party (${partyEffectiveCount})`],
                    ["boxes", `Boxes (${boxesEffectiveCount})`],
                    ["grave", `Grave (${graveEffectiveCount})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setRosterFilter(id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                      rosterFilter === id
                        ? "bg-[var(--ce-accent)] text-white"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {rosterFilter === "boxes" && snapshot.parsed.boxMeta.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500 font-medium">Filter Box</span>
                  <select
                    value={selectedBoxIndex}
                    onChange={(e) =>
                      setSelectedBoxIndex(e.target.value === "all" ? "all" : Number(e.target.value))
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                  >
                    <option value="all">All Non-Grave Boxes</option>
                    {snapshot.parsed.boxMeta
                      .filter((b) => b.index !== graveBoxIndex)
                      .map((b) => (
                        <option key={b.index} value={b.index}>
                          {b.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {rosterFilter === "grave" && snapshot.parsed.boxMeta.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
                    <Skull className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    <span>Grave Box</span>
                  </span>
                  <select
                    value={graveBoxIndex}
                    onChange={(e) => setGraveBoxIndex(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                  >
                    <option value={-1}>None</option>
                    {snapshot.parsed.boxMeta.map((b) => (
                      <option key={b.index} value={b.index}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="max-h-[540px] space-y-1.5 overflow-y-auto pr-0.5">
                {visibleRoster.length === 0 ? (
                  <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-6 text-center text-xs text-slate-500">
                    No Pokémon in this section.
                  </p>
                ) : (
                  visibleRoster.map((eff) => {
                    const active = eff.mon.slotKey === selectedEff?.mon.slotKey;
                    const natName =
                      eff.natureIndex !== null
                        ? titleCaseSlug(NATURE_INDEX_TO_SLUG[eff.natureIndex] ?? "")
                        : null;
                    const itemLabel =
                      eff.heldItemId > 0 ? getItemDisplayName(eff.heldItemId) : "No item";
                    const boxLabel =
                      !eff.isParty && eff.boxIndex !== undefined
                        ? (snapshot.parsed.boxMeta[eff.boxIndex]?.name ?? `Box ${eff.boxIndex + 1}`)
                        : null;

                    return (
                      <button
                        key={eff.mon.slotKey}
                        type="button"
                        onClick={() => setSelectedSlotKey(eff.mon.slotKey)}
                        className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition cursor-pointer ${FOCUS_RING} ${
                          active
                            ? "border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600/20"
                            : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-100/80">
                          <PokemonSprite
                            meta={bundle.meta}
                            pokemon={eff.spriteTarget}
                            size={40}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-bold text-slate-900">
                              {eff.nickname || eff.displaySpeciesName}
                            </span>
                            {eff.nickname && eff.nickname !== eff.displaySpeciesName && (
                              <span className="truncate text-[11px] text-slate-500">
                                {eff.displaySpeciesName}
                              </span>
                            )}
                            {eff.shiny && (
                              <span className="text-xs text-amber-500" title="Shiny">
                                ★
                              </span>
                            )}
                            {eff.isDirty && (
                              <span
                                className="h-2 w-2 shrink-0 rounded-full bg-indigo-600"
                                title="Modified"
                              />
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500">
                            {[natName, gen >= 2 ? itemLabel : null, boxLabel]
                              .filter(Boolean)
                              .join(" · ") || "Gen 1 Stat EXP"}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums">
                          Lv {eff.level}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </Card>

            <Card compact className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between font-semibold text-slate-800">
                <span>Tracker &amp; Calc Sync</span>
                <span className="text-emerald-600">Undoable</span>
              </div>
              <p className="leading-relaxed text-slate-500">
                When you export or write your <code className="font-mono">.sav</code>, LockeLab can sync edited levels, natures, items, moves, IVs/EVs, and Grave deaths straight into your run.
              </p>
            </Card>
          </aside>

          {/* Right Selected Pokémon Editor */}
          <div className="lg:col-span-8">
            {!selectedEff ? (
              <Card>
                <p className="py-8 text-center text-sm text-slate-500">
                  No Pokémon found in this save file.
                </p>
              </Card>
            ) : (
              <PokemonEditorPanel
                key={selectedEff.mon.slotKey}
                bundle={bundle}
                gen={gen}
                writable={writable}
                eff={selectedEff}
                levelCap={levelCap}
                levelCapTrainerName={levelCapTrainerName}
                graveBoxIndex={graveBoxIndex}
                graveBoxName={snapshot.parsed.boxMeta[graveBoxIndex]?.name ?? "Grave"}
                boxMeta={snapshot.parsed.boxMeta}
                catalogs={editorCatalogs}
                getItemDisplayName={getItemDisplayName}
                onUpdateEdit={(updater) => updateMonEdit(selectedEff.mon.slotKey, updater)}
                onTogglePartyDeposit={() => handleTogglePartyDeposit(selectedEff)}
                onMoveToGraveOrRestore={() => handleMoveToGraveOrRestore(selectedEff)}
                onOpenTab={onOpenTab}
              />
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: BAG & NUZLOCKE QOL */}
      {subTab === "bag" && (
        <div className="space-y-4">
          <Card compact={isCompact} className="space-y-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Nuzlocke QoL Quick Inject</h2>
              <p className="text-xs text-slate-500">
                Common hardcore Nuzlocke time-savers — modifies bag pocket quantities in place and recalculates block checksums.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <button
                type="button"
                disabled={!writable || !snapshot.bag.supported}
                onClick={() => injectBagSlug("rare-candy", 99, ["medicine", "items", "bag"])}
                className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <ItemSprite itemSlug="rare-candy" itemName="Rare Candy" size={24} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">+99 Rare Candies</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {levelCap ? `Skip wild grinding to Lv ${levelCap} cap` : "Skip wild level grinding"}
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={!writable || !snapshot.bag.supported}
                onClick={() => injectBagSlug("max-repel", 99, ["items", "bag"])}
                className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <ItemSprite itemSlug="max-repel" itemName="Max Repel" size={24} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">+99 Max Repels</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Clean repel manipulation &amp; routing
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={!writable || !snapshot.bag.supported || gen <= 2}
                onClick={() => injectBagSlug("heart-scale", 50, ["items", "bag"])}
                className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <ItemSprite itemSlug="heart-scale" itemName="Heart Scale" size={24} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">+50 Heart Scales</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {gen <= 2 ? "Introduced in Gen 3" : "Unlimited Move Reminder access"}
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={!writable || !snapshot.bag.supported || gen <= 2}
                onClick={() => {
                  for (const berry of EV_BERRIES) {
                    injectBagSlug(berry, 50, ["berries", "bag"]);
                  }
                }}
                className={`flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/40 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <ItemSprite itemSlug="pomeg-berry" itemName="EV-Reducing Berries" size={24} className="mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">+50 EV-Reducing Berries</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {gen <= 2 ? "Introduced in Gen 3" : "Pomeg through Tamato EV reset set"}
                  </div>
                </div>
              </button>
            </div>
          </Card>

          <Card compact={isCompact} className="space-y-3">
            {!snapshot.bag.supported ? (
              <p className="py-4 text-center text-xs text-slate-500">
                {snapshot.bag.reason ?? "Bag pocket editing is not available for this save layout."}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
                    {snapshot.bag.pockets.map((p) => {
                      const count = Object.values(bagCounts[p.id] ?? {}).filter((q) => q > 0).length;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setActivePocketId(p.id)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                            activePocket?.id === p.id
                              ? "bg-[var(--ce-accent)] text-white"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          }`}
                        >
                          {p.label} ({count}/{p.capacity})
                        </button>
                      );
                    })}
                  </div>

                  {activePocket?.canInsertNew && writable && (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={addItemSlug}
                        onChange={(e) => setAddItemSlug(e.target.value)}
                        className="max-w-[210px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                      >
                        {editorCatalogs.heldItems.map((it) => (
                          <option key={it.id} value={it.slug}>
                            {it.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          if (!activePocket || !addItemSlug) return;
                          const itemId = itemMaps.slugToId[addItemSlug];
                          if (!itemId) return;
                          setBagCounts((prev) => ({
                            ...prev,
                            [activePocket.id]: {
                              ...(prev[activePocket.id] ?? {}),
                              [itemId]: Math.min(
                                activePocket.maxQty,
                                (prev[activePocket.id]?.[itemId] ?? 0) + 1,
                              ),
                            },
                          }));
                        }}
                        className={`rounded-lg bg-[var(--ce-accent)] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] cursor-pointer ${FOCUS_RING}`}
                      >
                        + Add to {activePocket.label}
                      </button>
                    </div>
                  )}
                </div>

                {activePocket && !activePocket.canInsertNew && (
                  <p className="text-[11px] text-slate-500">
                    3DS Block 0 safe mode: edits quantities of item stacks already in your bag in-place (up to ×999). You can also assign any item directly as a Pokémon&apos;s Held Item.
                  </p>
                )}

                {activePocket && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {Object.entries(bagCounts[activePocket.id] ?? {})
                      .map(([idStr, qty]) => ({ itemId: Number(idStr), qty }))
                      .filter(
                        ({ itemId, qty }) =>
                          qty > 0 || activePocket.items.some((i) => i.itemId === itemId),
                      )
                      .map(({ itemId, qty }) => {
                        const itemName = getItemDisplayName(itemId);
                        const itemSlug = itemMaps.idToSlug[itemId];
                        return (
                        <div
                          key={itemId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <ItemSprite
                              itemSlug={itemSlug}
                              itemName={itemName}
                              size={24}
                              reserveSpace
                            />
                            <span className="truncate font-medium text-slate-800">
                              {itemName}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <span className="text-slate-400">×</span>
                            <input
                              type="number"
                              min={activePocket.canInsertNew ? 0 : 1}
                              max={activePocket.maxQty}
                              disabled={!writable}
                              value={qty}
                              onChange={(e) => {
                                const minVal = activePocket.canInsertNew ? 0 : 1;
                                const nextQty = Math.max(
                                  minVal,
                                  Math.min(activePocket.maxQty, Number(e.target.value) || 0),
                                );
                                setBagCounts((prev) => ({
                                  ...prev,
                                  [activePocket.id]: {
                                    ...(prev[activePocket.id] ?? {}),
                                    [itemId]: nextQty,
                                  },
                                }));
                              }}
                              className="w-18 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900 tabular-nums disabled:opacity-60"
                            />
                          </div>
                        </div>
                        );
                      })}
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
      )}

      {/* SUB-TAB 3: TRAINER & BADGES */}
      {subTab === "trainer" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card compact={isCompact} title="Trainer Profile" className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-slate-600">
                  Trainer Name (max {snapshot.trainer.maxNameLength})
                </span>
                <input
                  type="text"
                  maxLength={snapshot.trainer.maxNameLength}
                  disabled={!writable}
                  value={activeTrainerName}
                  onChange={(e) =>
                    setTrainerEdit((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60"
                />
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-600">Trainer ID / Secret ID</span>
                <input
                  type="text"
                  disabled
                  value={
                    snapshot.trainer.secretId !== null
                      ? `${snapshot.trainer.trainerId} / ${snapshot.trainer.secretId}`
                      : String(snapshot.trainer.trainerId)
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-500"
                />
              </label>

              {activeTrainerMoney !== null && (
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Money (₽)</span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={snapshot.trainer.maxMoney}
                      disabled={!writable}
                      value={activeTrainerMoney}
                      onChange={(e) =>
                        setTrainerEdit((prev) => ({
                          ...prev,
                          money: Math.max(
                            0,
                            Math.min(snapshot.trainer.maxMoney, Number(e.target.value) || 0),
                          ),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 tabular-nums disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={!writable}
                      onClick={() =>
                        setTrainerEdit((prev) => ({ ...prev, money: snapshot.trainer.maxMoney }))
                      }
                      className={`shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                    >
                      Max
                    </button>
                  </div>
                </label>
              )}

              {activeTrainerCoins !== null && (
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Game Corner Coins</span>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={snapshot.trainer.maxCoins}
                      disabled={!writable}
                      value={activeTrainerCoins}
                      onChange={(e) =>
                        setTrainerEdit((prev) => ({
                          ...prev,
                          coins: Math.max(
                            0,
                            Math.min(snapshot.trainer.maxCoins, Number(e.target.value) || 0),
                          ),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 tabular-nums disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={!writable}
                      onClick={() =>
                        setTrainerEdit((prev) => ({ ...prev, coins: snapshot.trainer.maxCoins }))
                      }
                      className={`shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                    >
                      Max
                    </button>
                  </div>
                </label>
              )}
            </div>
          </Card>

          <Card
            compact={isCompact}
            title={gen === 7 ? "Island Grand Trial Stamps" : "Gym Badges"}
            headerRight={
              <span className="text-xs font-semibold text-slate-500 tabular-nums">
                {activeBadges.filter(Boolean).length} / {activeBadges.length} earned
              </span>
            }
            className="space-y-4"
          >
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {activeBadges.map((earned, idx) => {
                const matchingLeader =
                  gen === bundle.meta.generation ? dexIndex.gymLeaders[idx]?.trainer : undefined;
                const badgeTitle =
                  gen === 7 ? `Grand Trial ${idx + 1}` : `Badge ${idx + 1}`;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!writable}
                    onClick={() => {
                      const next = [...activeBadges];
                      next[idx] = !next[idx];
                      setTrainerEdit((prev) => ({ ...prev, badges: next }));
                    }}
                    className={`rounded-xl border p-2.5 text-left transition cursor-pointer disabled:cursor-not-allowed ${FOCUS_RING} ${
                      earned
                        ? "border-indigo-600 bg-indigo-50/70 text-indigo-950"
                        : "border-slate-200 bg-slate-50/60 text-slate-500 hover:bg-slate-100"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span>{badgeTitle}</span>
                      <Award
                        className={`h-3.5 w-3.5 ${earned ? "text-amber-500" : "text-slate-300"}`}
                        aria-hidden="true"
                      />
                    </div>
                    {matchingLeader && (
                      <div className="mt-0.5 truncate text-[11px] opacity-80">
                        {matchingLeader.name}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {activeKantoBadges && (
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">Kanto Badges</span>
                  <span className="text-slate-500 tabular-nums">
                    {activeKantoBadges.filter(Boolean).length} / 8 earned
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {activeKantoBadges.map((earned, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={!writable}
                      onClick={() => {
                        const next = [...activeKantoBadges];
                        next[idx] = !next[idx];
                        setTrainerEdit((prev) => ({ ...prev, kantoBadges: next }));
                      }}
                      className={`rounded-xl border p-2 text-left text-xs font-semibold transition cursor-pointer disabled:cursor-not-allowed ${FOCUS_RING} ${
                        earned
                          ? "border-indigo-600 bg-indigo-50/70 text-indigo-950"
                          : "border-slate-200 bg-slate-50/60 text-slate-500 hover:bg-slate-100"
                      }`}
                    >
                      Kanto #{idx + 1} {earned ? "✓" : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Export & Checksum Verification Modal */}
      <ModalShell
        isOpen={exportPreview !== null}
        onClose={() => setExportPreview(null)}
        titleId="save-editor-export-title"
        title={copyOnly ? "Gen 7 copy preview" : "Verified Save Patch Preview"}
        subtitle={copyOnly ? "Only a separate copy is available." : "Review your changes before saving."}
        maxWidthClass="max-w-xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            {!copyOnly && <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={syncToRunOnSave}
                onChange={(e) => setSyncToRunOnSave(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Also sync edits to LockeLab run</span>
            </label>}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setExportPreview(null)}
                className={`rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
              >
                Cancel
              </button>
              {!copyOnly && canWriteLinkedFile && !isDraftStaleAgainstActive && (
                <button
                  type="button"
                  disabled={isWritingDisk || blocked || decisions.rollbackAction === "create-separate-run"}
                  onClick={() => void handleConfirmWriteLinked()}
                  className={`inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                >
                  <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isWritingDisk ? "Writing…" : "Write to Linked File"}</span>
                </button>
              )}
              <button
                type="button"
                disabled={isWritingDisk}
                onClick={handleConfirmDownloadCopy}
                title="Download a separate patched file without changing your active run, linked file, or monitoring"
                className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download a copy</span>
              </button>
              {!copyOnly && <button
                type="button"
                disabled={isWritingDisk || blocked || isDraftStaleAgainstActive}
                onClick={() => void handleConfirmDownloadActive()}
                title="Download the patched save, update your active save/run, and pause watching the old linked file"
                className={`inline-flex items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--ce-accent-hover)] disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download &amp; use as active save</span>
              </button>}
            </div>
          </div>
        }
      >
        {review?.plan.requiresReview && <SaveSyncReviewPanel bundle={bundle} run={review.baseRun} plan={review.plan}
          decisions={decisions} onChangeDecisions={next => setSelection({ review, decisions: next })}
          validationError={validation.error} />}
        {exportPreview && (
          <div className="space-y-4 text-xs">
            {pendingIncomingSave && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-semibold">
                Newer active save accepted ({pendingIncomingSave.fileName}) while you have unsaved edits
              </div>
              <p className="mt-0.5 text-[11px] text-amber-900">
                Your draft is preserved and direct linked writes are blocked until you load the incoming save.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleDownloadDraftCopy()}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 transition hover:bg-amber-100/70 ${FOCUS_RING}`}
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>Download draft copy</span>
            </button>
            <button
              type="button"
              onClick={handleDiscardDraftAndLoadLatest}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--ce-accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] ${FOCUS_RING}`}
            >
              <span>Discard edits &amp; load incoming</span>
            </button>
            <button
              type="button"
              onClick={() => setPendingIncomingSave(null)}
              className={`rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              Keep editing draft
            </button>
          </div>
        </div>
      )}

      {error && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-red-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
            {copyOnly ? (
              <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
                This copy has no updated Gen 7 signature. The game may reject it. Keep your original file
                and backup until you verify the copy in-game.
              </p>
            ) : <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>
                <strong>Integrity Verified:</strong> Output size (
                {exportPreview.result.bytes.length.toLocaleString()} bytes),{" "}
                {exportPreview.result.reparsed.party.length +
                  exportPreview.result.reparsed.boxes.length}{" "}
                Pokémon structs, emulator footers, and all block checksums re-parsed cleanly.
              </span>
            </div>}

            <div className="space-y-1.5">
              <div className="font-semibold text-slate-700">
                Pending Surgical Edits ({exportPreview.diffs.length})
              </div>
              {exportPreview.diffs.length === 0 ? (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-500">
                  No field changes — exporting produces an unmodified, checksum-verified copy.
                </p>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
                  {exportPreview.diffs.map((line, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-800"
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-600" />
                      <span>{line}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {exportPreview.result.checksums.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-700">Recalculated Checksums</div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-800 space-y-1">
                  {exportPreview.result.checksums.map((c: SaveChecksumChange, i: number) => (
                    <div key={i} className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 truncate">{c.block}</span>
                      <span className="font-semibold text-emerald-700 shrink-0">
                        {c.before} → {c.after}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </ModalShell>
    </div>
  );
}

interface PokemonEditorPanelProps {
  bundle: GameBundle;
  gen: SupportedSaveGeneration;
  writable: boolean;
  eff: {
    mon: EditableSavePokemon;
    edit: PokemonSaveEdit | undefined;
    speciesNationalId: number;
    speciesSlug: string | null;
    speciesEntry: PokemonEntry | null;
    spriteTarget: Pick<PokemonEntry, "id" | "species_slug" | "display_name">;
    displaySpeciesName: string;
    nickname: string;
    level: number;
    natureIndex: number | null;
    abilityId: number | null;
    abilitySlot: 0 | 1 | null;
    heldItemId: number;
    moveIds: number[];
    ivs: StatSpread;
    evs: StatSpread;
    shiny: boolean;
    friendship: number | null;
    isParty: boolean;
    boxIndex: number | undefined;
  };
  levelCap: number | null;
  levelCapTrainerName: string | null;
  graveBoxIndex: number;
  graveBoxName: string;
  boxMeta: Array<{ index: number; name: string }>;
  catalogs: {
    heldItems: Array<{ id: number; slug: string; name: string }>;
    moves: Array<{ id: number; slug: string; name: string }>;
    abilities: Array<{ id: number; slug: string; name: string }>;
  };
  getItemDisplayName: (id: number) => string;
  onUpdateEdit: (updater: (prev: PokemonSaveEdit) => PokemonSaveEdit) => void;
  onTogglePartyDeposit: () => void;
  onMoveToGraveOrRestore: () => void;
  onOpenTab: (kind: TabKind, slug: string, label: string) => void;
}

function PokemonEditorPanel({
  bundle,
  gen,
  writable,
  eff,
  levelCap,
  levelCapTrainerName,
  graveBoxIndex,
  graveBoxName,
  boxMeta,
  catalogs,
  getItemDisplayName,
  onUpdateEdit,
  onTogglePartyDeposit,
  onMoveToGraveOrRestore,
  onOpenTab,
}: PokemonEditorPanelProps): ReactElement {
  const { isCompact } = useSettingsStore();
  const maxNickLen = gen >= 6 ? 12 : 10;
  const totalEvs = sumEvs(eff.evs);
  const inGrave = !eff.isParty && eff.boxIndex === graveBoxIndex;
  const containerLabel = eff.isParty
    ? "Active Party"
    : inGrave
      ? `Graveyard (${graveBoxName})`
      : (boxMeta[eff.boxIndex ?? 0]?.name ?? `Box ${(eff.boxIndex ?? 0) + 1}`);

  const natSummary =
    eff.natureIndex !== null ? getNatureStatSummary(eff.natureIndex) : { label: "Neutral", up: null, down: null };

  // Build prioritized move list (species learnset first, then all generation moves)
  const { learnsetMoves, otherMoves } = useMemo(() => {
    const ls = eff.speciesEntry?.learnset;
    const learnSlugs = new Set<string>(
      ls
        ? [
            ...ls.level_up.map((m) => m.move),
            ...ls.machine,
            ...ls.tutor,
            ...ls.egg,
          ]
        : [],
    );
    const learn: Array<{ id: number; name: string }> = [];
    const other: Array<{ id: number; name: string }> = [];
    for (const mv of catalogs.moves) {
      if (learnSlugs.has(mv.slug)) learn.push({ id: mv.id, name: mv.name });
      else other.push({ id: mv.id, name: mv.name });
    }
    return { learnsetMoves: learn, otherMoves: other };
  }, [catalogs.moves, eff.speciesEntry]);

  const speciesAbilitySlugs = useMemo(
    () => new Set(eff.speciesEntry?.abilities ?? []),
    [eff.speciesEntry],
  );

  const handleIvChange = (stat: StatKey, rawVal: number): void => {
    const maxIv = gen <= 2 ? 30 : 31;
    const stepVal = gen <= 2 ? Math.floor(Math.max(0, Math.min(maxIv, rawVal)) / 2) * 2 : Math.max(0, Math.min(31, Math.round(rawVal)));
    const nextIvs: StatSpread = { ...eff.ivs, [stat]: stepVal };
    if (gen <= 2 && (stat === "sp_atk" || stat === "sp_def")) {
      nextIvs.sp_atk = stepVal;
      nextIvs.sp_def = stepVal;
    }
    onUpdateEdit((prev) => ({ ...prev, ivs: nextIvs }));
  };

  const handleEvChange = (stat: StatKey, rawVal: number): void => {
    const clamped = Math.max(0, Math.min(252, Math.round(rawVal)));
    if (gen <= 2) {
      const nextEvs: StatSpread = { ...eff.evs, [stat]: clamped };
      if (stat === "sp_atk" || stat === "sp_def") {
        nextEvs.sp_atk = clamped;
        nextEvs.sp_def = clamped;
      }
      onUpdateEdit((prev) => ({ ...prev, evs: nextEvs }));
      return;
    }
    const others = totalEvs - eff.evs[stat];
    const allowed = Math.min(clamped, Math.max(0, 510 - others));
    onUpdateEdit((prev) => ({ ...prev, evs: { ...eff.evs, [stat]: allowed } }));
  };

  const handleMoveSlotChange = (slotIdx: number, moveId: number): void => {
    const slots: [number, number, number, number] = [
      eff.moveIds[0] ?? 0,
      eff.moveIds[1] ?? 0,
      eff.moveIds[2] ?? 0,
      eff.moveIds[3] ?? 0,
    ];
    slots[slotIdx] = moveId;
    const compacted = slots.filter((id) => id > 0);
    onUpdateEdit((prev) => ({ ...prev, moveIds: compacted }));
  };

  const [evolveMenuOpen, setEvolveMenuOpen] = useState(false);
  const evolveMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setEvolveMenuOpen(false);
  }, [eff.mon.slotKey, eff.speciesNationalId]);

  useEffect(() => {
    if (!evolveMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (evolveMenuRef.current && !evolveMenuRef.current.contains(e.target as Node)) {
        setEvolveMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [evolveMenuOpen]);

  const nextEvolutions = useMemo(() => {
    if (!eff.speciesSlug) return [];
    const maxSp = maxSpeciesForGen(gen);
    return getNextEvolutions(bundle, eff.speciesSlug).filter(
      (opt) => opt.pokemon.species_id >= 1 && opt.pokemon.species_id <= maxSp,
    );
  }, [bundle, eff.speciesSlug, gen]);

  const handleEvolveTo = (target: PokemonEntry): void => {
    setEvolveMenuOpen(false);
    const prevSpecies = eff.speciesEntry;
    const prevName = prevSpecies?.display_name ?? "";
    const curNick = eff.nickname.trim();
    const matchesPreEvoName =
      curNick.length > 0 &&
      prevName.length > 0 &&
      curNick.toLowerCase() === prevName.toLowerCase();
    const isAllCaps = matchesPreEvoName && curNick === curNick.toUpperCase();
    const nextNick = matchesPreEvoName
      ? (isAllCaps ? target.display_name.toUpperCase() : target.display_name).slice(0, maxNickLen)
      : undefined;

    let nextAbilityId: number | undefined;
    if (gen >= 4 && target.abilities.length > 0) {
      let slotIdx = eff.abilitySlot ?? 0;
      if (prevSpecies && eff.abilityId != null) {
        const curAbSlug = ABILITY_ID_TO_SLUG[eff.abilityId];
        const foundIdx = curAbSlug ? prevSpecies.abilities.indexOf(curAbSlug) : -1;
        if (foundIdx >= 0) slotIdx = foundIdx as 0 | 1;
      }
      const targetAbSlug = target.abilities[slotIdx] ?? target.abilities[0];
      const mappedId = targetAbSlug ? SLUG_TO_ABILITY_ID[targetAbSlug] : undefined;
      if (mappedId !== undefined) nextAbilityId = mappedId;
    }

    onUpdateEdit((prev) => ({
      ...prev,
      speciesId: target.species_id,
      ...(nextNick !== undefined ? { nickname: nextNick } : {}),
      ...(nextAbilityId !== undefined ? { abilityId: nextAbilityId } : {}),
    }));
  };

  return (
    <Card compact={isCompact} className="space-y-5">
      {/* Header with prominent Pokémon Sprite */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            disabled={!eff.speciesSlug}
            onClick={() =>
              eff.speciesSlug &&
              onOpenTab("pokemon", eff.speciesSlug, eff.displaySpeciesName)
            }
            title={
              eff.speciesSlug
                ? `View ${eff.displaySpeciesName} Pokédex entry`
                : eff.displaySpeciesName
            }
            className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 shadow-2xs transition ${
              eff.speciesSlug ? "hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer" : ""
            } ${FOCUS_RING}`}
          >
            <PokemonSprite
              meta={bundle.meta}
              pokemon={eff.spriteTarget}
              size={56}
            />
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-lg font-extrabold tracking-tight text-slate-900">
                {eff.nickname || eff.displaySpeciesName}
              </h2>
              <span className="text-xs font-medium text-slate-500">
                {eff.displaySpeciesName} · #{eff.speciesNationalId}
              </span>
              {eff.speciesEntry?.types.map((t) => (
                <TypeBadge key={t} type={t} />
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {containerLabel} ·{" "}
              <span className="font-mono">
                {gen <= 2
                  ? `DV 0x${eff.mon.pid.toString(16).toUpperCase().padStart(4, "0")}`
                  : `PID 0x${(eff.mon.pid >>> 0).toString(16).toUpperCase().padStart(8, "0")}`}
              </span>{" "}
              · OTID {eff.mon.otid & 0xffff}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {nextEvolutions.length === 1 && (
            <button
              type="button"
              disabled={!writable}
              onClick={() => handleEvolveTo(nextEvolutions[0].pokemon)}
              title={
                nextEvolutions[0].conditions.length > 0
                  ? `Evolve into ${nextEvolutions[0].pokemon.display_name} (${nextEvolutions[0].conditions.join(" / ")})`
                  : `Evolve into ${nextEvolutions[0].pokemon.display_name}`
              }
              className={`inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Evolve → {nextEvolutions[0].pokemon.display_name}</span>
            </button>
          )}
          {nextEvolutions.length > 1 && (
            <div ref={evolveMenuRef} className="relative">
              <button
                type="button"
                disabled={!writable}
                aria-expanded={evolveMenuOpen}
                aria-haspopup="menu"
                onClick={() => setEvolveMenuOpen((o) => !o)}
                className={`inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Evolve</span>
              </button>
              {evolveMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-30 mt-1.5 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
                >
                  <div className="px-3 py-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Choose Evolution
                  </div>
                  {nextEvolutions.map((opt) => (
                    <button
                      key={opt.slug}
                      type="button"
                      role="menuitem"
                      onClick={() => handleEvolveTo(opt.pokemon)}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-1.5 text-left text-xs text-slate-700 transition hover:bg-amber-50 hover:text-slate-900"
                    >
                      <PokemonSprite meta={bundle.meta} pokemon={opt.pokemon} size={24} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{opt.pokemon.display_name}</div>
                        {opt.conditions.length > 0 && (
                          <div className="truncate text-[10px] text-slate-500">
                            {opt.conditions.join(" / ")}
                          </div>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {levelCap !== null && (
            <button
              type="button"
              disabled={!writable || eff.level === levelCap}
              onClick={() => onUpdateEdit((prev) => ({ ...prev, level: levelCap }))}
              title={
                levelCapTrainerName
                  ? `Set level to ${levelCapTrainerName}'s cap (${levelCap})`
                  : `Set level to ${levelCap}`
              }
              className={`rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Match Cap (Lv {levelCap})
            </button>
          )}

          {gen >= 2 && (
            <button
              type="button"
              disabled={!writable}
              onClick={() => onUpdateEdit((prev) => ({ ...prev, shiny: !eff.shiny }))}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING} ${
                eff.shiny
                  ? "border-amber-300 bg-amber-50 text-amber-800"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              ★ {eff.shiny ? "Shiny" : "Normal"}
            </button>
          )}

          <button
            type="button"
            disabled={!writable}
            onClick={onTogglePartyDeposit}
            className={`rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
          >
            {eff.isParty ? "Deposit to Box" : "Move to Party"}
          </button>

          <button
            type="button"
            disabled={!writable}
            onClick={onMoveToGraveOrRestore}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING} ${
              inGrave
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                : "border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
            }`}
          >
            <Skull className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{inGrave ? "Restore to Box" : "Move to Grave"}</span>
          </button>
        </div>
      </div>

      {/* Core Fields: Nickname, Level, Nature, Held Item */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <label className="space-y-1">
          <span className="font-medium text-slate-600">Nickname (max {maxNickLen})</span>
          <input
            type="text"
            maxLength={maxNickLen}
            disabled={!writable}
            value={eff.nickname}
            onChange={(e) => onUpdateEdit((prev) => ({ ...prev, nickname: e.target.value }))}
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60"
          />
        </label>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label htmlFor="save-ed-level" className="font-medium text-slate-600">
              Level
            </label>
            <input
              id="save-ed-level"
              type="number"
              min={1}
              max={100}
              disabled={!writable}
              value={eff.level}
              onChange={(e) =>
                onUpdateEdit((prev) => ({
                  ...prev,
                  level: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                }))
              }
              className="w-14 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-right text-xs font-bold text-slate-900 tabular-nums"
            />
          </div>
          <input
            type="range"
            min={1}
            max={100}
            disabled={!writable}
            value={eff.level}
            onChange={(e) =>
              onUpdateEdit((prev) => ({ ...prev, level: Number(e.target.value) }))
            }
            className="w-full accent-indigo-600"
          />
        </div>

        <label className="space-y-1">
          <span className="font-medium text-slate-600">Nature</span>
          {gen <= 2 ? (
            <input
              type="text"
              disabled
              value="None (Gen 1–2)"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400"
            />
          ) : (
            <select
              disabled={!writable}
              value={eff.natureIndex ?? 0}
              onChange={(e) =>
                onUpdateEdit((prev) => ({ ...prev, natureIndex: Number(e.target.value) }))
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60"
            >
              {NATURE_INDEX_TO_SLUG.map((_, idx) => (
                <option key={idx} value={idx}>
                  {getNatureStatSummary(idx).label}
                </option>
              ))}
            </select>
          )}
        </label>

        <label className="space-y-1">
          <span className="font-medium text-slate-600">Held Item</span>
          {gen === 1 ? (
            <input
              type="text"
              disabled
              value="None (Gen 1)"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400"
            />
          ) : (
            <select
              disabled={!writable}
              value={eff.heldItemId}
              onChange={(e) =>
                onUpdateEdit((prev) => ({ ...prev, heldItemId: Number(e.target.value) }))
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60"
            >
              <option value={0}>None</option>
              {eff.heldItemId > 0 &&
                !catalogs.heldItems.some((i) => i.id === eff.heldItemId) && (
                  <option value={eff.heldItemId}>
                    {getItemDisplayName(eff.heldItemId)}
                  </option>
                )}
              {catalogs.heldItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name}
                </option>
              ))}
            </select>
          )}
        </label>
      </div>

      {/* Ability, Friendship, and 4 Moves */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-12 text-xs">
        <div className="space-y-3 md:col-span-4">
          <label className="block space-y-1">
            <span className="font-medium text-slate-600">Ability</span>
            {gen <= 2 ? (
              <input
                type="text"
                disabled
                value="None (Gen 1–2)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-400"
              />
            ) : gen === 3 ? (
              <select
                disabled={!writable}
                value={eff.abilitySlot ?? 0}
                onChange={(e) =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    abilitySlot: Number(e.target.value) as 0 | 1,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60"
              >
                {[0, 1].map((slot) => {
                  const slug = eff.speciesEntry?.abilities[slot] ?? eff.speciesEntry?.abilities[0];
                  const label = slug
                    ? `${bundle.abilities[slug]?.name ?? titleCaseSlug(slug)} (Slot ${slot + 1})`
                    : `Ability Slot ${slot + 1}`;
                  return (
                    <option key={slot} value={slot}>
                      {label}
                    </option>
                  );
                })}
              </select>
            ) : (
              <select
                disabled={!writable}
                value={eff.abilityId ?? ""}
                onChange={(e) =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    abilityId: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60"
              >
                {speciesAbilitySlugs.size > 0 && (
                  <optgroup label="Species Abilities">
                    {catalogs.abilities
                      .filter((a) => speciesAbilitySlugs.has(a.slug))
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </optgroup>
                )}
                <optgroup label="All Abilities">
                  {catalogs.abilities
                    .filter((a) => !speciesAbilitySlugs.has(a.slug))
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </optgroup>
              </select>
            )}
          </label>

          {gen >= 2 && eff.friendship !== null && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-600">Friendship</span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {eff.friendship} / 255
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={255}
                disabled={!writable}
                value={eff.friendship}
                onChange={(e) =>
                  onUpdateEdit((prev) => ({ ...prev, friendship: Number(e.target.value) }))
                }
                className="w-full accent-indigo-600"
              />
            </div>
          )}
        </div>

        <div className="space-y-1 md:col-span-8">
          <span className="block font-medium text-slate-600">Moveset (4 slots)</span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[0, 1, 2, 3].map((slotIdx) => {
              const curMoveId = eff.moveIds[slotIdx] ?? 0;
              const curMoveKnown =
                curMoveId === 0 ||
                learnsetMoves.some((m) => m.id === curMoveId) ||
                otherMoves.some((m) => m.id === curMoveId);
              return (
                <select
                  key={slotIdx}
                  aria-label={`Move slot ${slotIdx + 1}`}
                  disabled={!writable}
                  value={curMoveId}
                  onChange={(e) => handleMoveSlotChange(slotIdx, Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 disabled:opacity-60"
                >
                  <option value={0}>— Empty —</option>
                  {!curMoveKnown && (
                    <option value={curMoveId}>
                      {MOVE_ID_TO_SLUG[curMoveId]
                        ? titleCaseSlug(MOVE_ID_TO_SLUG[curMoveId])
                        : `Move #${curMoveId}`}
                    </option>
                  )}
                  {learnsetMoves.length > 0 && (
                    <optgroup label="Species Learnset">
                      {learnsetMoves.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="All Moves">
                    {otherMoves.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              );
            })}
          </div>
        </div>
      </div>

      {/* IVs, EVs & Live Calculated Stats */}
      <div className="space-y-2.5 border-t border-slate-100 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-900">
              {gen <= 2 ? "DVs (IVs) & Stat EXP" : "IVs & EVs"}
            </span>
            {gen >= 3 ? (
              <span className="text-slate-500 tabular-nums">
                EV Total:{" "}
                <strong className={totalEvs >= 510 ? "text-amber-700" : "text-slate-900"}>
                  {totalEvs}
                </strong>{" "}
                / 510
              </span>
            ) : (
              <span className="text-[11px] text-slate-500">
                Gen {gen} DVs map to even IVs (0–30); Special links SpA &amp; SpD
              </span>
            )}
          </div>

          {writable && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const maxIv = gen <= 2 ? 30 : 31;
                  onUpdateEdit((prev) => ({
                    ...prev,
                    ivs: {
                      hp: maxIv,
                      attack: maxIv,
                      defense: maxIv,
                      sp_atk: maxIv,
                      sp_def: maxIv,
                      speed: maxIv,
                    },
                  }));
                }}
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                {gen <= 2 ? "Max DVs (30)" : "31 IVs"}
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    evs: { hp: 4, attack: 252, defense: 0, sp_atk: 0, sp_def: 0, speed: 252 },
                  }))
                }
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                252 Atk/Spe
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    evs: {
                      hp: 4,
                      attack: 0,
                      defense: 0,
                      sp_atk: 252,
                      sp_def: gen <= 2 ? 252 : 0,
                      speed: 252,
                    },
                  }))
                }
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                252 SpA/Spe
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    evs: { hp: 252, attack: 0, defense: 128, sp_atk: 0, sp_def: 128, speed: 0 },
                  }))
                }
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                252 HP/Bulk
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateEdit((prev) => ({
                    ...prev,
                    evs: { hp: 0, attack: 0, defense: 0, sp_atk: 0, sp_def: 0, speed: 0 },
                  }))
                }
                className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                Clear EVs
              </button>
            </div>
          )}
        </div>

        {gen >= 3 && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full bg-[var(--ce-accent)] transition-all"
              style={{ width: `${Math.min(100, (totalEvs / 510) * 100)}%` }}
            />
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-500">
                <th className="py-1.5 pr-2 font-medium">Stat</th>
                <th className="py-1.5 px-2 text-right font-medium">Base</th>
                <th className="py-1.5 px-2 font-medium">
                  {gen <= 2 ? "IV (0–30 even)" : "IV (0–31)"}
                </th>
                <th className="py-1.5 px-2 font-medium">EV (0–252)</th>
                <th className="py-1.5 pl-2 text-right font-medium">Final</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {STAT_KEYS.map((stat) => {
                const isUp = natSummary.up === stat;
                const isDown = natSummary.down === stat;
                const finalStat = computeDisplayStat(
                  gen,
                  eff.speciesEntry?.base_stats,
                  eff.ivs,
                  eff.evs,
                  eff.level,
                  eff.natureIndex,
                  stat,
                  eff.mon.speciesNationalId,
                );
                const gen12DerivedHpIv = gen <= 2 && stat === "hp";
                return (
                  <tr key={stat}>
                    <td
                      className={`py-1.5 pr-2 font-semibold ${
                        isUp
                          ? "text-emerald-700"
                          : isDown
                            ? "text-rose-700"
                            : "text-slate-800"
                      }`}
                    >
                      {STAT_SHORT_LABELS[stat]}
                      {isUp ? " +" : isDown ? " −" : ""}
                    </td>
                    <td className="py-1.5 px-2 text-right text-slate-500 tabular-nums">
                      {eff.speciesEntry?.base_stats[stat] ?? "—"}
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        min={0}
                        max={gen <= 2 ? 30 : 31}
                        step={gen <= 2 ? 2 : 1}
                        disabled={!writable || gen12DerivedHpIv}
                        title={
                          gen12DerivedHpIv
                            ? "In Gen 1–2, HP DV is derived from the lowest bit of Atk/Def/Spe/Spc DVs"
                            : undefined
                        }
                        value={eff.ivs[stat]}
                        onChange={(e) => handleIvChange(stat, Number(e.target.value))}
                        className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-900 tabular-nums disabled:bg-slate-50 disabled:text-slate-400"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min={0}
                          max={252}
                          step={4}
                          disabled={!writable}
                          value={eff.evs[stat]}
                          onChange={(e) => handleEvChange(stat, Number(e.target.value))}
                          className="w-24 sm:w-32 accent-indigo-600"
                        />
                        <input
                          type="number"
                          min={0}
                          max={252}
                          disabled={!writable}
                          value={eff.evs[stat]}
                          onChange={(e) => handleEvChange(stat, Number(e.target.value))}
                          className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-900 tabular-nums disabled:opacity-60"
                        />
                      </div>
                    </td>
                    <td className="py-1.5 pl-2 text-right font-bold text-slate-900 tabular-nums">
                      {finalStat ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Card>
  );
}
