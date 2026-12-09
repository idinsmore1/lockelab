import { useRef, type ReactElement } from "react";
import { ChevronRight, FilePenLine, X } from "lucide-react";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";
import { OverlayBackdrop } from "./ModalShell";
import { Sidebar, type SidebarProps } from "./Sidebar";
import type { WorkspaceMode } from "./TopBar";

export interface MobileSidebarSheetProps extends SidebarProps {
  isOpen: boolean;
  workspaceMode?: WorkspaceMode;
  onGoToEditor?: () => void;
  onClose: () => void;
}

export function MobileSidebarSheet({
  isOpen,
  workspaceMode,
  onGoToEditor,
  onClose,
  onOpenTab,
  onEditPokemonSet,
  onOpenEncounterModal,
  onOpenCalc,
  ...sidebarProps
}: MobileSidebarSheetProps): ReactElement | null {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useSheetSwipeDismiss({
    panelRef,
    backdropRef,
    scrollRef,
    enabled: isOpen,
    canClose: true,
    maxViewportWidth: 768,
    onClose,
  });

  const closeAfter = <T extends unknown[]>(fn?: (...args: T) => void) =>
    fn ? (...args: T) => { onClose(); fn(...args); } : undefined;

  const isEditorActive = workspaceMode === "editor";

  return (
    <OverlayBackdrop
      isOpen={isOpen}
      onClose={onClose}
      escapeOptions={{ exclusive: true }}
      backdropRef={backdropRef}
      backdropClassName="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-[1px] md:items-stretch md:justify-end lg:hidden"
      ariaLabelledBy="mobile-sidebar-sheet-title"
    >
      <div
        ref={panelRef}
        className="ce-sheet-enter flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-slate-100 text-slate-900 shadow-2xl md:h-[100dvh] md:max-h-none md:max-w-sm md:rounded-none md:border-t-0 md:border-l"
      >
        <div
          data-sheet-drag-handle
          className="ce-chrome-no-select flex shrink-0 touch-none justify-center bg-white pt-2.5 pb-1 md:hidden"
        >
          <span className="h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
        </div>
        <div
          data-sheet-drag-handle
          className="ce-chrome-no-select flex shrink-0 touch-none items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 md:touch-auto"
        >
          <div>
            <h2 id="mobile-sidebar-sheet-title" className="text-sm font-bold text-slate-900">Team &amp; Run Info</h2>
            <p className="text-[11px] text-slate-500">Party, box, graveyard &amp; run tools</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Team and Run Info"
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div
          ref={scrollRef}
          className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-3.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        >
          {onGoToEditor && (
            <button
              type="button"
              onClick={() => { onClose(); onGoToEditor(); }}
              className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left shadow-xs transition md:hidden ${
                isEditorActive
                  ? "border-[var(--ce-accent)] bg-[var(--ce-accent-soft)] ring-1 ring-[var(--ce-accent)]"
                  : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                  isEditorActive ? "bg-[var(--ce-accent)] text-white" : "bg-indigo-50 text-indigo-600"
                }`}>
                  <FilePenLine className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <span>Save Editor</span>
                    {isEditorActive && (
                      <span className="rounded-full bg-[var(--ce-accent)] px-1.5 py-0.5 text-[10px] font-bold text-white uppercase">
                        Active
                      </span>
                    )}
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    Inspect, edit &amp; sync Pokémon .sav files
                  </span>
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            </button>
          )}
          <Sidebar
            {...sidebarProps}
            onOpenTab={(kind, slug, label) => { onOpenTab(kind, slug, label); onClose(); }}
            onEditPokemonSet={closeAfter(onEditPokemonSet)}
            onOpenEncounterModal={closeAfter(onOpenEncounterModal)}
            onOpenCalc={closeAfter(onOpenCalc)}
          />
        </div>
      </div>
    </OverlayBackdrop>
  );
}
