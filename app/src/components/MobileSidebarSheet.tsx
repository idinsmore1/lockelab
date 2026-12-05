import type { ReactElement } from "react";
import { X } from "lucide-react";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { useEscapeKey } from "../hooks/useEscapeKey";
import { Sidebar, type SidebarProps } from "./Sidebar";

export interface MobileSidebarSheetProps extends SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Mobile bottom-sheet (< md) and tablet slide-over drawer (md–lg) hosting the
 * contextual Sidebar so Party, Box, Graveyard, Next Boss, Nearby, and Export/Import
 * are always one tap away instead of buried at the bottom of the page.
 */
export function MobileSidebarSheet({
  isOpen,
  onClose,
  onOpenTab,
  onEditPokemonSet,
  onOpenEncounterModal,
  onOpenCalc,
  ...sidebarProps
}: MobileSidebarSheetProps): ReactElement | null {
  useBodyScrollLock(isOpen);

  useEscapeKey(isOpen, onClose, { exclusive: true });

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-[1px] md:items-stretch md:justify-end lg:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mobile-sidebar-sheet-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="ce-sheet-enter flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-slate-100 text-slate-900 shadow-2xl md:h-[100dvh] md:max-h-none md:max-w-sm md:rounded-none md:border-t-0 md:border-l">
        {/* Mobile grab handle */}
        <div className="flex justify-center bg-white pt-2 pb-1 md:hidden">
          <span className="h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
        </div>

        {/* Sheet Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div>
            <h2
              id="mobile-sidebar-sheet-title"
              className="text-sm font-bold text-slate-900"
            >
              Team &amp; Run Info
            </h2>
            <p className="text-[11px] text-slate-500">
              Party, box, graveyard &amp; run backups
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Team and Run Info"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Sidebar Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <Sidebar
            {...sidebarProps}
            onOpenTab={(kind, slug, label) => {
              onOpenTab(kind, slug, label);
              onClose();
            }}
            onEditPokemonSet={
              onEditPokemonSet
                ? (locationId) => {
                    onClose();
                    onEditPokemonSet(locationId);
                  }
                : undefined
            }
            onOpenEncounterModal={
              onOpenEncounterModal
                ? (locationId) => {
                    onClose();
                    onOpenEncounterModal(locationId);
                  }
                : undefined
            }
            onOpenCalc={
              onOpenCalc
                ? () => {
                    onClose();
                    onOpenCalc();
                  }
                : undefined
            }
          />
        </div>
      </div>
    </div>
  );
}
