import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type ReactElement } from "react";
import { AlertTriangle, Award, Check, FileUp, HardDrive, RefreshCw, ShieldCheck, Skull, Upload } from "lucide-react";
import type { ParsedSaveFile, SaveSyncPlan } from "../data/save";
import { titleCaseSlug } from "../data/format";
import type { GameBundle } from "../types/bundle";
import { BUNDLE_STARTER_LOCATION_ID, STARTER_LOCATION_ID, type RunState } from "../types/run";
import { ModalShell } from "./ModalShell";
import { PokemonSprite } from "./PokemonSprite";
import { FOCUS_RING } from "./ui";

export interface SaveImportModalProps {
  isOpen: boolean; bundle: GameBundle; run: RunState; initialFile?: File | null;
  canUseNativePicker: boolean; onPickNativeFile: () => Promise<File | null>;
  onDropSaveFile: (dataTransfer: DataTransfer | null | undefined) => Promise<File | null>;
  onApplySync: (updatedRun: RunState, summaryLabel: string) => void; onClose: () => void;
}

const DIFF_BADGE_CLS: Record<string, string> = { added: "bg-emerald-100 text-emerald-800", updated: "bg-indigo-100 text-indigo-800", unchanged: "bg-slate-100 text-slate-500" };
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export function SaveImportModal({
  isOpen, bundle, run, initialFile = null, canUseNativePicker, onPickNativeFile, onDropSaveFile, onApplySync, onClose,
}: SaveImportModalProps): ReactElement | null {
  const [parsed, setParsed] = useState<ParsedSaveFile | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [syncBadges, setSyncBadges] = useState(true);
  const [includeBoxes, setIncludeBoxes] = useState(true);
  const [graveBoxIndex, setGraveBoxIndex] = useState<number | null>(null);
  const [locationOverrides, setLocationOverrides] = useState<Record<string, string>>({});
  const saveModuleRef = useRef<typeof import("../data/save") | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const ensureSaveModule = useCallback(async () => (saveModuleRef.current ??= await import("../data/save")), []);

  const handleFile = useCallback(async (file: File): Promise<void> => {
    setIsParsing(true);
    setError(null);
    try {
      const mod = await ensureSaveModule();
      // Reject oversized/empty files before reading them fully into memory.
      const sizeError = mod.getSaveFileSizeError(file.size, file.name);
      if (sizeError) throw new Error(sizeError);
      const result = mod.parseSaveBuffer(await file.arrayBuffer(), file.name);
      setParsed(result);
      setLocationOverrides({});
      const grave = result.boxMeta.find((b) => /\b(dead|grave|graveyard|rip|fainted|fallen)\b/i.test(b.name));
      setGraveBoxIndex(grave ? grave.index : null);
    } catch (err: unknown) {
      setParsed(null);
      setError(err instanceof Error ? err.message : "Failed to parse save file. Make sure this is a valid Gen 1–9 battery or decrypted save file.");
    } finally {
      setIsParsing(false);
    }
  }, [ensureSaveModule]);

  useEffect(() => {
    if (!isOpen) {
      setParsed(null); setError(null); setLocationOverrides({}); setGraveBoxIndex(null); setIsDragging(false);
      return;
    }
    if (initialFile) void handleFile(initialFile);
  }, [isOpen, initialFile, handleFile]);

  const syncPlan: SaveSyncPlan | null = useMemo(
    () => (parsed && saveModuleRef.current ? saveModuleRef.current.buildSaveSyncPlan(parsed, bundle, run, { syncBadges, includeBoxes, graveBoxIndex }) : null),
    [parsed, bundle, run, syncBadges, includeBoxes, graveBoxIndex],
  );

  const availableLocations = useMemo(
    () => Object.entries(bundle.locations)
      .filter(([id]) => id !== BUNDLE_STARTER_LOCATION_ID)
      .sort(([, a], [, b]) => (a.story_order ?? 9999) - (b.story_order ?? 9999) || a.name.localeCompare(b.name))
      .map(([id, loc]) => ({ id, name: loc.name })),
    [bundle.locations],
  );

  const handleChooseFileClick = async (): Promise<void> => {
    if (canUseNativePicker) {
      try { const file = await onPickNativeFile(); if (file) await handleFile(file); return; }
      catch { /* fallback to input */ }
    }
    fileInputRef.current?.click();
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setIsDragging(false);
    void onDropSaveFile(e.dataTransfer).then((file) => {
      if (file) void handleFile(file);
    });
  };

  const handleConfirmSync = (): void => {
    const mod = saveModuleRef.current;
    if (!syncPlan || !mod || !parsed) return;
    const updatedRun = mod.applySaveSyncPlan(run, syncPlan, locationOverrides);
    const totalSynced = syncPlan.addedCount + syncPlan.updatedCount;
    const progressParts: string[] = [];
    if (syncPlan.badgesToMark.length > 0) progressParts.push(`${syncPlan.badgesToMark.length} badge(s)`);
    if (syncPlan.storyBossesToMark.length > 0) progressParts.push(`${syncPlan.storyBossesToMark.length} prior boss(es)`);
    const progressSuffix = progressParts.length > 0 ? ` + ${progressParts.join(", ")}` : "";
    const summaryLabel = totalSynced > 0
      ? `Synced ${totalSynced} Pokémon${progressSuffix} from ${parsed.fileName}`
      : progressParts.length > 0 ? `Synced ${progressParts.join(" & ")} from ${parsed.fileName}` : `Synced ${parsed.fileName}`;
    onApplySync(updatedRun, summaryLabel);
    onClose();
  };

  const hasChanges = Boolean(syncPlan && (syncPlan.addedCount > 0 || syncPlan.updatedCount > 0 || syncPlan.badgesToMark.length > 0 || syncPlan.storyBossesToMark.length > 0));

  return (
    <ModalShell
      isOpen={isOpen} onClose={onClose} titleId="save-import-modal-title" title="Sync Native Save File"
      subtitle="Import Gen 1–9 battery or decrypted save files directly into your run & damage calculator."
      maxWidthClass="max-w-2xl" escapeOptions={{ exclusive: true }}
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" /><span>Parsed 100% locally in your browser</span>
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className={`rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}>Cancel</button>
            {syncPlan && (
              <button type="button" disabled={!hasChanges} onClick={handleConfirmSync} className={`inline-flex items-center gap-1.5 rounded-lg bg-[var(--ce-accent)] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[var(--ce-accent-hover)] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}>
                <Check className="h-3.5 w-3.5" aria-hidden="true" /><span>Apply Sync</span>
              </button>
            )}
          </div>
        </div>
      }
    >
      <input
        ref={fileInputRef} type="file" className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void handleFile(f); }}
      />

      {!parsed ? (
        <div className="space-y-4">
          <div
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${isDragging ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)]" : "border-slate-300 bg-slate-50/70 hover:border-slate-400"}`}
          >
            <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ce-accent-soft)] text-[var(--ce-accent)]">
              {isParsing ? <RefreshCw className="h-6 w-6 animate-spin" aria-hidden="true" /> : <FileUp className="h-6 w-6" aria-hidden="true" />}
            </div>
            <p className="text-sm font-semibold text-slate-900">{isParsing ? "Reading save file…" : "Drop your save file here"}</p>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Supports Gen 1–2 (RBY, GSC), Gen 3–5 (GBA/DS .sav/.dsv/.srm &amp; Drayano hacks), Gen 6–7 (3DS decrypted <code>main</code>), and Gen 8–9 (Switch SwSh, BDSP <code>SaveData.bin</code>, SV <code>main</code>).
            </p>
            <button type="button" disabled={isParsing} onClick={() => void handleChooseFileClick()} className={`mt-4 inline-flex items-center gap-2 rounded-xl bg-[var(--ce-accent)] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[var(--ce-accent-hover)] disabled:opacity-60 cursor-pointer ${FOCUS_RING}`}>
              <Upload className="h-4 w-4" aria-hidden="true" /><span>Choose Save File</span>
            </button>
            {canUseNativePicker && <p className="mt-2.5 text-[11px] text-slate-400">Dropping or choosing a save file remembers it for one-click Re-sync &amp; direct editing this session.</p>}
          </div>

          {error && (
            <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" /><span>{error}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <HardDrive className="h-4 w-4 shrink-0 text-[var(--ce-accent)]" aria-hidden="true" />
              <div>
                <div className="text-xs font-semibold text-slate-900">{parsed.gameHintLabel}{parsed.trainerName ? ` · ${parsed.trainerName}` : ""}</div>
                <div className="text-[11px] text-slate-500">{parsed.fileName} · {parsed.party.length} party · {parsed.boxes.length} boxed · {plural(parsed.badgeCount, "badge")}</div>
              </div>
            </div>
            <button type="button" onClick={() => void handleChooseFileClick()} className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}>
              <RefreshCw className="h-3 w-3" aria-hidden="true" /><span>Pick another</span>
            </button>
          </div>

          {parsed.generation !== bundle.meta.generation && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>This save looks like <strong>Gen {parsed.generation}</strong>, while your active run is <strong>{bundle.meta.name}</strong> (Gen {bundle.meta.generation}). You can still review and sync matching species.</span>
            </div>
          )}

          {syncPlan?.warnings.map((warning) => (
            <div key={warning} role="alert" className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>{warning}</span>
            </div>
          ))}

          <div className="grid gap-2.5 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3">
            {[
              { checked: syncBadges, set: setSyncBadges, label: `Sync Badges & Prior Bosses (${parsed.badgeCount})` },
              { checked: includeBoxes, set: setIncludeBoxes, label: `Include PC Boxes (${parsed.boxes.length})` },
            ].map((opt) => (
              <label key={opt.label} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={opt.checked} onChange={(e) => opt.set(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                <span className="font-medium">{opt.label}</span>
              </label>
            ))}
            <div className="flex items-center gap-1.5 text-xs text-slate-700">
              <Skull className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <select aria-label="Grave Box" value={graveBoxIndex === null ? "" : String(graveBoxIndex)} onChange={(e) => setGraveBoxIndex(e.target.value === "" ? null : Number(e.target.value))} className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none">
                <option value="">Grave Box: None</option>
                {parsed.boxMeta.map((b) => <option key={b.index} value={b.index}>Grave: {b.name}</option>)}
              </select>
            </div>
          </div>

          {syncPlan && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-emerald-800">+{syncPlan.addedCount} new</span>
                <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-indigo-800">~{syncPlan.updatedCount} updated</span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-600">{syncPlan.unchangedCount} unchanged</span>
                {syncPlan.badgesToMark.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-amber-900">
                    <Award className="h-3 w-3" aria-hidden="true" /><span>+{plural(syncPlan.badgesToMark.length, "badge")}</span>
                  </span>
                )}
                {syncPlan.storyBossesToMark.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100/80 px-2.5 py-0.5 text-amber-900">
                    <span>+{syncPlan.storyBossesToMark.length} prior {syncPlan.storyBossesToMark.length === 1 ? "boss" : "bosses"}</span>
                  </span>
                )}
              </div>

              {syncPlan.items.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">No matching Pokémon found in this save file.</div>
              ) : (
                <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                  {syncPlan.items.map((item) => {
                    const pokemon = item.record.pokemonSlug ? bundle.pokemon[item.record.pokemonSlug] : null;
                    if (!pokemon) return null;
                    const currentLocId = locationOverrides[item.id] ?? item.record.locationId;
                    const locLabel = currentLocId === STARTER_LOCATION_ID ? "Starter" : bundle.locations[currentLocId]?.name ?? item.customLocationName ?? titleCaseSlug(currentLocId);
                    return (
                      <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <PokemonSprite meta={bundle.meta} pokemon={pokemon} size={36} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-semibold text-slate-900">{item.record.nickname || pokemon.display_name}</span>
                              {item.record.nickname && <span className="text-[11px] text-slate-400">({pokemon.display_name})</span>}
                              <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${DIFF_BADGE_CLS[item.kind] ?? DIFF_BADGE_CLS.unchanged}`}>{item.kind}</span>
                              {item.record.status === "dead" && <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 uppercase">Dead</span>}
                            </div>
                            <div className="truncate text-[11px] text-slate-500">
                              Lv. {item.record.level ?? "?"}
                              {item.record.nature ? ` · ${titleCaseSlug(item.record.nature)}` : ""}
                              {item.record.ability ? ` · ${titleCaseSlug(item.record.ability)}` : ""}
                              {item.changes.length > 0 && item.kind === "updated" ? ` · ${item.changes.join(", ")}` : ""}
                            </div>
                          </div>
                        </div>
                        {item.kind === "added" ? (
                          <select aria-label={`Location for ${item.record.nickname || pokemon.display_name}`} value={currentLocId} onChange={(e) => setLocationOverrides((p) => ({ ...p, [item.id]: e.target.value }))} className="max-w-[170px] truncate rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 focus:border-indigo-500 focus:outline-none">
                            {item.needsCustomLocation && <option value={item.record.locationId}>{item.customLocationName ?? "Custom location"}</option>}
                            <option value={STARTER_LOCATION_ID}>Starter</option>
                            {availableLocations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
                          </select>
                        ) : <span className="shrink-0 text-[11px] text-slate-400">{locLabel}</span>}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </ModalShell>
  );
}
