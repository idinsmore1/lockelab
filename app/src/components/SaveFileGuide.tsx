import { useEffect, useId, useMemo, useState, type DragEvent, type ReactElement, type ReactNode } from "react";
import { ChevronDown, ChevronRight, FileUp, FolderSearch, HelpCircle, Info, RefreshCw, Upload, X } from "lucide-react";
import {
  FALLBACK_EMULATOR_ID,
  GUIDE_OS_OPTIONS,
  detectGuideOs,
  getEmulatorGuideEntry,
  getEmulatorsForGuide,
  resolveSaveGuideGame,
  type GuideOs,
  type GuideTextSegment,
  type SaveFileGuideGame,
} from "../data/saveGuide";
import { FOCUS_RING } from "./ui";

export type { SaveFileGuideGame };

export interface SaveFileGuideProps {
  game: SaveFileGuideGame;
  className?: string;
  defaultOpen?: boolean;
  initialOs?: GuideOs;
}

function renderSegments(segments: readonly GuideTextSegment[]): ReactElement[] {
  return segments.map((seg, index) => {
    if (typeof seg === "string") return <span key={index}>{seg}</span>;
    if ("strong" in seg) {
      return (
        <strong key={index} className="font-semibold text-slate-900">
          {seg.strong}
        </strong>
      );
    }
    return (
      <code
        key={index}
        className="rounded bg-slate-200/75 px-1 py-0.5 font-mono text-[11px] text-slate-900"
      >
        {seg.code}
      </code>
    );
  });
}

export function SaveFileGuide({
  game,
  className,
  defaultOpen = false,
  initialOs,
}: SaveFileGuideProps): ReactElement {
  const panelId = useId();
  const moreId = useId();

  const resolvedGame = useMemo(() => resolveSaveGuideGame(game), [game]);
  const detectedOs = useMemo<GuideOs>(() => initialOs ?? detectGuideOs(), [initialOs]);

  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [selectedOs, setSelectedOs] = useState<GuideOs>(detectedOs);
  const [showMore, setShowMore] = useState(false);

  const emulatorOptions = useMemo(
    () => getEmulatorsForGuide(resolvedGame.consoleId, selectedOs),
    [resolvedGame.consoleId, selectedOs],
  );

  const [selectedEmulatorId, setSelectedEmulatorId] = useState<string>(
    () => emulatorOptions[0]?.id ?? FALLBACK_EMULATOR_ID,
  );

  const activeEmulatorId = emulatorOptions.some((opt) => opt.id === selectedEmulatorId)
    ? selectedEmulatorId
    : (emulatorOptions[0]?.id ?? FALLBACK_EMULATOR_ID);

  useEffect(() => {
    if (!emulatorOptions.some((opt) => opt.id === selectedEmulatorId)) {
      setSelectedEmulatorId(emulatorOptions[0]?.id ?? FALLBACK_EMULATOR_ID);
    }
  }, [emulatorOptions, selectedEmulatorId]);

  const entry = useMemo(
    () => getEmulatorGuideEntry(activeEmulatorId, resolvedGame.consoleId, selectedOs),
    [activeEmulatorId, resolvedGame.consoleId, selectedOs],
  );

  const handleSelectOs = (os: GuideOs): void => {
    setSelectedOs(os);
    setShowMore(false);
  };

  const handleSelectEmulator = (emulatorId: string): void => {
    setSelectedEmulatorId(emulatorId);
    setShowMore(false);
  };

  return (
    <div
      className={[
        isOpen ? "w-full max-w-lg basis-full text-left" : "inline-flex justify-center",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className={isOpen ? "flex justify-center" : undefined}>
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={panelId}
          onClick={() => setIsOpen((prev) => !prev)}
          className={`ce-btn-secondary gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold cursor-pointer lab:rounded-[var(--ce-radius-control)] ${FOCUS_RING}`}
        >
          <HelpCircle className="h-3.5 w-3.5 shrink-0 text-[var(--ce-accent)] lab:text-[var(--ce-accent-text)]" aria-hidden="true" />
          <span>Where’s my save file?</span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-slate-400 lab:text-[var(--ce-text-muted)] transition-transform ${isOpen ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>

      {isOpen && (
        <section
          id={panelId}
          role="region"
          aria-label={`Save file guide for ${resolvedGame.displayName}`}
          className="mt-3 rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <FolderSearch className="h-4 w-4 shrink-0 text-[var(--ce-accent)]" aria-hidden="true" />
              <span className="truncate text-xs font-semibold text-slate-900">
                Find your {resolvedGame.consoleLabel} save
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close save file guide"
              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 cursor-pointer ${FOCUS_RING}`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Operating system">
              <span className="mr-0.5 text-[11px] font-medium text-slate-500">OS</span>
              {GUIDE_OS_OPTIONS.map((opt) => {
                const active = opt.id === selectedOs;
                const isDetected = opt.id === detectedOs;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectOs(opt.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition cursor-pointer ${FOCUS_RING} ${
                      active
                        ? "bg-[var(--ce-accent)] text-white shadow-2xs"
                        : "border border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-white hover:text-slate-900"
                    }`}
                  >
                    {opt.label}
                    {isDetected && !active ? " ·" : ""}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Emulator">
              <span className="mr-0.5 text-[11px] font-medium text-slate-500">Emulator</span>
              {emulatorOptions.map((opt) => {
                const active = opt.id === activeEmulatorId;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectEmulator(opt.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition cursor-pointer ${FOCUS_RING} ${
                      active
                        ? "border border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] text-slate-900 ring-1 ring-[var(--ce-accent)]/30"
                        : "border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="mt-3 rounded-lg border border-indigo-200/80 bg-indigo-50/60 px-3 py-2.5 text-xs leading-relaxed text-slate-800">
            {renderSegments(entry.primaryInstruction)}
          </p>

          <div className="mt-2.5">
            <button
              type="button"
              aria-expanded={showMore}
              aria-controls={moreId}
              onClick={() => setShowMore((prev) => !prev)}
              className={`inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 transition hover:text-indigo-700 cursor-pointer ${FOCUS_RING}`}
            >
              <ChevronRight
                className={`h-3 w-3 shrink-0 transition-transform ${showMore ? "rotate-90" : ""}`}
                aria-hidden="true"
              />
              <span>Still can’t find it?</span>
            </button>

            {showMore && (
              <div
                id={moreId}
                className="mt-2 space-y-2 rounded-lg border border-slate-200/90 bg-slate-50/80 p-3 text-[11px] leading-relaxed text-slate-600"
              >
                {entry.exportCopyNote && (
                  <div className="flex items-start gap-1.5 rounded-md border border-amber-200/80 bg-amber-50/80 px-2.5 py-2 text-amber-900">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
                    <span>
                      <strong className="font-semibold">Separate copy:</strong> {entry.exportCopyNote}
                    </span>
                  </div>
                )}

                <div>
                  <span className="font-semibold text-slate-800">What to look for: </span>
                  {entry.filenameExamples.map((example, idx) => (
                    <span key={example}>
                      {idx > 0 ? ", " : ""}
                      <code className="rounded bg-slate-200/75 px-1 py-0.5 font-mono text-[10px] text-slate-900">
                        {example}
                      </code>
                    </span>
                  ))}
                </div>

                {entry.alternatePaths.length > 0 && (
                  <div>
                    <span className="font-semibold text-slate-800">Alternate locations: </span>
                    <span>{entry.alternatePaths.join(" · ")}</span>
                  </div>
                )}

                <div>
                  <span className="font-semibold text-slate-800">Custom folder: </span>
                  <span>{entry.customFolderTip}</span>
                </div>

                <div>
                  <span className="font-semibold text-slate-800">Save states vs. in-game saves: </span>
                  <span>{entry.saveStateTip}</span>
                </div>

                {activeEmulatorId !== FALLBACK_EMULATOR_ID && (
                  <div className="border-t border-slate-200/80 pt-2">
                    <button
                      type="button"
                      onClick={() => setSelectedEmulatorId(FALLBACK_EMULATOR_ID)}
                      className={`font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer ${FOCUS_RING}`}
                    >
                      Using an unlisted emulator? View general save locations
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

export interface SaveFileDropzoneProps {
  game: SaveFileGuideGame;
  isBusy: boolean;
  title: ReactNode;
  description: ReactNode;
  chooseLabel: string;
  onChooseFile: () => void;
  onDropFile: (dataTransfer: DataTransfer) => void;
  beforeChooseAction?: ReactNode;
  afterGuideAction?: ReactNode;
  footnote?: ReactNode;
  paddingClass?: string;
}

export function SaveFileDropzone({
  game,
  isBusy,
  title,
  description,
  chooseLabel,
  onChooseFile,
  onDropFile,
  beforeChooseAction,
  afterGuideAction,
  footnote,
  paddingClass = "py-10",
}: SaveFileDropzoneProps): ReactElement {
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setIsDragging(false);
    onDropFile(e.dataTransfer);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`ce-well flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 ${paddingClass} text-center transition lab:rounded-[var(--ce-radius-sheet)] ${
        isDragging
          ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)]"
          : "border-slate-300 hover:border-slate-400 lab:border-[var(--ce-border)] lab:hover:border-[var(--ce-accent-border)]"
      }`}
    >
      <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--ce-accent-soft)] text-[var(--ce-accent)] lab:rounded-xl lab:border lab:border-[var(--ce-accent-border)] lab:text-[var(--ce-accent-text)]">
        {isBusy ? (
          <RefreshCw className="h-6 w-6 animate-spin" aria-hidden="true" />
        ) : (
          <FileUp className="h-6 w-6" aria-hidden="true" />
        )}
      </div>
      {title}
      {description}
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {beforeChooseAction}
        <button
          type="button"
          disabled={isBusy}
          onClick={onChooseFile}
          className={`ce-btn-primary gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold disabled:opacity-60 cursor-pointer lab:rounded-[var(--ce-radius-control)] ${FOCUS_RING}`}
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          <span>{chooseLabel}</span>
        </button>
        <SaveFileGuide game={game} />
        {afterGuideAction}
      </div>
      {footnote}
    </div>
  );
}
