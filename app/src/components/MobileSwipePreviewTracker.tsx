import { memo, type ReactElement } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useTabSwipeNavigation,
  type UseTabSwipeNavigationOptions,
} from "../hooks/useTabSwipeNavigation";
import { renderDestinationIcon } from "./tabIcons";

export type MobileSwipePreviewTrackerProps = UseTabSwipeNavigationOptions;

/**
 * Leaf host for `useTabSwipeNavigation` and the floating swipe-preview badge.
 * Keeping preview state isolated here avoids re-rendering `WorkspaceShell`
 * mid-drag when the finger crosses axis-lock or commit thresholds.
 */
export const MobileSwipePreviewTracker = memo(function MobileSwipePreviewTracker(
  props: MobileSwipePreviewTrackerProps,
): ReactElement | null {
  const swipePreview = useTabSwipeNavigation(props);
  if (!swipePreview) return null;

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed top-1/2 z-40 -translate-y-1/2 md:hidden ${
        swipePreview.direction === "prev" ? "left-2.5" : "right-2.5"
      }`}
    >
      <div
        className={`flex max-w-[180px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-lg transition-colors ${
          swipePreview.ready
            ? "border-[var(--ce-accent)] bg-[var(--ce-accent)] text-white"
            : "border-slate-200 bg-white text-slate-800"
        }`}
      >
        {swipePreview.direction === "prev" && <ChevronLeft className="h-3.5 w-3.5 shrink-0" />}
        {renderDestinationIcon(swipePreview.target)}
        <span className="truncate">{swipePreview.target.label}</span>
        {swipePreview.direction === "next" && <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
      </div>
    </div>
  );
});
