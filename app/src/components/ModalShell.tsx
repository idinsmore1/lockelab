import { useCallback, useEffect, useRef, type FormEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { useEscapeKey, type EscapeKeyOptions } from "../hooks/useEscapeKey";
import { useSheetSwipeDismiss } from "../hooks/useSheetSwipeDismiss";

const FOCUSABLE_SELECTOR = [
  "a[href]", "button:not([disabled])", 'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])", "textarea:not([disabled])", '[tabindex]:not([tabindex="-1"])',
].join(", ");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.closest("[hidden], [inert], [aria-hidden='true']")) return false;
    if (typeof window === "undefined") return true;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

export interface OverlayBackdropProps {
  isOpen?: boolean;
  onClose: () => void;
  canClose?: boolean;
  closeOnEscape?: boolean;
  escapeOptions?: EscapeKeyOptions;
  backdropClassName?: string;
  backdropRef?: RefObject<HTMLDivElement | null>;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  children: ReactNode;
}

export function OverlayBackdrop({
  isOpen = true,
  onClose,
  canClose = true,
  closeOnEscape = true,
  escapeOptions,
  backdropClassName = "ce-scrim fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4 sm:backdrop-blur-[1px]",
  backdropRef,
  ariaLabel,
  ariaLabelledBy,
  children,
}: OverlayBackdropProps): ReactElement | null {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const prevActiveRef = useRef<HTMLElement | null>(null);
  const pointerDownOnBackdropRef = useRef(false);

  const assignDialogRef = useCallback(
    (node: HTMLDivElement | null) => {
      dialogRef.current = node;
      if (backdropRef) backdropRef.current = node;
    },
    [backdropRef],
  );

  useBodyScrollLock(isOpen);
  useEscapeKey(isOpen && canClose && closeOnEscape, onClose, escapeOptions);

  useEffect(() => {
    if (!isOpen) return;
    const container = dialogRef.current;
    if (!container) return;
    prevActiveRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!container.contains(document.activeElement)) container.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Tab") return;
      // A nested confirmation (for example, account verification) owns focus.
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs[dialogs.length - 1] !== container) return;
      const focusable = getFocusableElements(container);
      if (focusable.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!active || !container.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (active === first || active === container)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const prev = prevActiveRef.current;
      prevActiveRef.current = null;
      if (prev) {
        requestAnimationFrame(() => {
          if (prev.isConnected && (!document.activeElement || document.activeElement === document.body || container.contains(document.activeElement))) {
            prev.focus({ preventScroll: true });
          }
        });
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;
  const dialog = (
    <div
      ref={assignDialogRef}
      tabIndex={-1}
      className={`${backdropClassName} outline-none`}
      onPointerDown={(e) => {
        pointerDownOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const startedOnBackdrop = pointerDownOnBackdropRef.current;
        pointerDownOnBackdropRef.current = false;
        if (canClose && startedOnBackdrop && e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
    >
      {children}
    </div>
  );
  return typeof document !== "undefined" ? createPortal(dialog, document.body) : dialog;
}

export interface ModalShellProps {
  isOpen?: boolean;
  onClose: () => void;
  canClose?: boolean;
  swipeToDismiss?: boolean;
  closeOnEscape?: boolean;
  escapeOptions?: EscapeKeyOptions;
  variant?: "modal" | "drawer";
  tone?: "light" | "dark";
  maxWidthClass?: string;
  panelClassName?: string;
  backdropClassName?: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  eyebrow?: ReactNode;
  titleId?: string;
  ariaLabel?: string;
  closeLabel?: string;
  header?: ReactNode;
  headerContent?: ReactNode;
  headerClassName?: string;
  subHeader?: ReactNode;
  bodyClassName?: string;
  footer?: ReactNode;
  footerClassName?: string;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  afterPanel?: ReactNode;
  children: ReactNode;
}

export function ModalShell({
  isOpen = true,
  onClose,
  canClose = true,
  swipeToDismiss = true,
  closeOnEscape = true,
  escapeOptions,
  variant = "modal",
  tone = "light",
  maxWidthClass,
  panelClassName,
  backdropClassName,
  title,
  subtitle,
  eyebrow,
  titleId,
  ariaLabel,
  closeLabel = "Close modal",
  header,
  headerContent,
  headerClassName,
  subHeader,
  bodyClassName,
  footer,
  footerClassName,
  onSubmit,
  afterPanel,
  children,
}: ModalShellProps): ReactElement | null {
  const isDrawer = variant === "drawer";
  const isDark = tone === "dark";
  const width = maxWidthClass ?? (isDrawer ? "max-w-md" : "max-w-lg");
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useSheetSwipeDismiss({
    panelRef,
    backdropRef,
    scrollRef,
    enabled: isOpen && swipeToDismiss,
    canClose,
    maxViewportWidth: 640,
    onClose,
  });

  const basePanel = isDrawer
    ? `ce-floating ce-sheet-enter flex max-h-[90dvh] w-full ${width} flex-col overflow-hidden rounded-t-2xl rounded-b-none sm:h-[100dvh] sm:max-h-none sm:rounded-none sm:border-y-0 sm:border-r-0 sm:border-l`
    : isDark
      ? `ce-floating ce-sheet-enter relative flex max-h-[90dvh] w-full ${width} flex-col overflow-hidden rounded-t-2xl rounded-b-none sm:rounded-2xl sm:backdrop-blur-md`
      : `ce-floating ce-sheet-enter flex max-h-[92dvh] w-full ${width} flex-col overflow-hidden rounded-t-2xl rounded-b-none sm:max-h-[90dvh] sm:rounded-2xl`;

  const resolvedPanelClassName = panelClassName ? `${basePanel} ${panelClassName}` : basePanel;

  const resolvedHeaderClass = headerClassName ?? (isDrawer
    ? "ce-modal-header flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ce-border)] px-4 py-3 sm:px-5 sm:pt-[calc(0.875rem+env(safe-area-inset-top))] sm:pb-3.5"
    : isDark
      ? "ce-modal-header flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ce-border)] px-5 py-4 sm:px-6"
      : "ce-modal-header flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 lab:border-[var(--ce-border)] px-4 py-3.5 sm:px-6 sm:py-4");

  const resolvedBodyClass = bodyClassName ?? (isDrawer
    ? "flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5"
    : "flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5");

  const resolvedFooterClass = footerClassName ?? (isDrawer
    ? "ce-well ce-modal-footer flex shrink-0 items-center justify-between gap-3 rounded-none border-0 border-t border-[var(--ce-border)] px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5"
    : isDark
      ? "ce-well ce-modal-footer flex shrink-0 flex-col items-center justify-between gap-3 rounded-none border-0 border-t border-[var(--ce-border)] px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:flex-row sm:rounded-b-2xl sm:px-6 sm:py-4"
      : "ce-well ce-modal-footer flex shrink-0 items-center justify-end gap-2 rounded-none border-0 border-t border-slate-100 lab:border-[var(--ce-border)] px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-3");

  const closeBtnClass =
    "ce-modal-close inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent p-1.5 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 lab:focus-visible:ring-[var(--ce-accent)] sm:h-8 sm:w-8 sm:min-h-0 sm:min-w-0";

  const content = (
    <>
      <div ref={scrollRef} className={resolvedBodyClass}>{children}</div>
      {footer && <div className={resolvedFooterClass}>{footer}</div>}
    </>
  );

  const panelBody = (
    <>
      {swipeToDismiss && (
        <div
          data-sheet-drag-handle
          className="ce-chrome-no-select flex shrink-0 touch-none justify-center pt-2.5 pb-1 sm:hidden"
        >
          <span className="ce-modal-handle h-1 w-10 rounded-full bg-slate-300 lab:bg-[var(--ce-border)]" aria-hidden="true" />
        </div>
      )}
      {header ? (
        <div data-sheet-drag-handle className="shrink-0 touch-none sm:touch-auto">
          {header}
        </div>
      ) : (
        <div data-sheet-drag-handle className={`${resolvedHeaderClass} ce-chrome-no-select touch-none sm:touch-auto`}>
          {headerContent ?? (
            <div className="min-w-0">
              {eyebrow && <p className="text-xs font-medium uppercase tracking-wide text-slate-400 lab:text-[var(--ce-text-muted)]">{eyebrow}</p>}
              {title && (
                <h2
                  id={titleId}
                  className={
                    isDrawer
                      ? "ce-modal-title text-sm font-bold text-slate-900 lab:text-[var(--ce-text)]"
                      : isDark
                        ? "ce-modal-title text-lg font-semibold"
                        : `ce-modal-title ${eyebrow ? "mt-0.5 truncate " : ""}text-lg font-semibold text-slate-900 lab:text-[var(--ce-text)]`
                  }
                >
                  {title}
                </h2>
              )}
              {subtitle && (
                <p
                  className={
                    isDrawer
                      ? "ce-modal-subtitle text-xs text-slate-500 lab:text-[var(--ce-text-muted)]"
                      : isDark
                        ? "ce-modal-subtitle text-xs"
                        : "ce-modal-subtitle mt-0.5 text-xs text-slate-500 lab:text-[var(--ce-text-muted)]"
                  }
                >
                  {subtitle}
                </p>
              )}
            </div>
          )}
          {canClose && (
            <button type="button" onClick={onClose} className={closeBtnClass} aria-label={closeLabel}>
              <X className={isDark ? "h-5 w-5" : "h-4 w-4"} />
            </button>
          )}
        </div>
      )}
      {subHeader}
      {onSubmit ? <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">{content}</form> : content}
    </>
  );

  return (
    <OverlayBackdrop
      isOpen={isOpen}
      onClose={onClose}
      canClose={canClose}
      closeOnEscape={closeOnEscape}
      escapeOptions={escapeOptions}
      backdropRef={backdropRef}
      backdropClassName={
        backdropClassName ??
        (isDrawer
          ? "ce-scrim fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end sm:backdrop-blur-[1px]"
          : "ce-scrim fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4 sm:backdrop-blur-[1px]")
      }
      ariaLabel={ariaLabel}
      ariaLabelledBy={titleId}
    >
      {isDrawer ? (
        <aside
          ref={(el) => { panelRef.current = el; }}
          data-modal-variant="drawer"
          data-modal-tone={isDark ? "dark" : undefined}
          className={resolvedPanelClassName}
        >
          {panelBody}
        </aside>
      ) : (
        <div
          ref={(el) => { panelRef.current = el; }}
          data-modal-variant="modal"
          data-modal-tone={isDark ? "dark" : undefined}
          className={resolvedPanelClassName}
        >
          {panelBody}
        </div>
      )}
      {afterPanel}
    </OverlayBackdrop>
  );
}
