import { memo, type MouseEvent, type ReactElement } from "react";
import { GITHUB_REPO_URL, KOFI_URL } from "../data/feedback";
import type { LegalSection } from "./LegalModal";

export interface FooterProps {
  onOpenLegal: (section?: LegalSection) => void;
  onOpenWhatsNew?: () => void;
  className?: string;
}

const LINK_CLS =
  "inline-flex items-center gap-1 font-medium text-slate-600 transition hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0;
}

function GitHubIcon(): ReactElement {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" className="h-3 w-3 shrink-0">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

export const Footer = memo(function Footer({ onOpenLegal, onOpenWhatsNew, className }: FooterProps): ReactElement {
  return (
    <footer
      className={
        className ??
        "ce-chrome-footer fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/90 bg-white pb-[env(safe-area-inset-bottom)] text-slate-500 md:sticky md:inset-x-auto md:bottom-0 md:z-20 md:bg-white/95 md:pb-0 md:backdrop-blur-md"
      }
    >
      <div className="mx-auto flex min-h-[calc(1.875rem-1px)] w-full max-w-[1440px] flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-1.5 text-[10px] leading-tight sm:px-5 md:min-h-0 md:flex-nowrap md:gap-4 md:py-2 md:text-[11px]">
        <div className="order-1 flex shrink-0 items-center gap-2 sm:gap-2.5">
          <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLS}>
            <GitHubIcon />
            <span><span className="hidden sm:inline">Maintained by </span>idinsmore1</span>
          </a>
          <a
            href={KOFI_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center rounded transition opacity-90 hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label="Support me on Ko-fi"
          >
            <img
              src="/kofi-button.svg"
              alt="Support me on Ko-fi"
              className="h-4 w-auto md:h-5"
            />
          </a>
        </div>

        <p className="hidden min-w-0 flex-1 text-center text-[9.5px] leading-[1.25] text-slate-400 xl:order-2 xl:block">
          Unofficial fan project, not affiliated with Nintendo, Creatures Inc., GAME FREAK inc., or The Pokémon Company.{" "}
          <span className="2xl:whitespace-nowrap">Pokémon images &amp; names © 1995–2026 Nintendo / Creatures Inc. / GAME FREAK inc. TM</span>
        </p>

        <div className="order-2 flex shrink-0 items-center gap-x-1.5 text-slate-500 sm:gap-x-2 md:order-3">
          <span className="hidden md:inline">© 2026 LockeLab</span>
          <span aria-hidden="true" className="hidden text-slate-300 md:inline">·</span>
          <LegalLinks onOpenLegal={onOpenLegal} />
          <span aria-hidden="true" className="text-slate-300">·</span>
          <button type="button" onClick={() => onOpenLegal("credits")} className={`${LINK_CLS} cursor-pointer`}>Credits</button>
          {onOpenWhatsNew && (
            <>
              <span aria-hidden="true" className="hidden text-slate-300 sm:inline">·</span>
              <button type="button" onClick={onOpenWhatsNew} className={`${LINK_CLS} hidden cursor-pointer sm:inline-flex`}>What’s New</button>
            </>
          )}
        </div>
      </div>
    </footer>
  );
});

export function LegalLinks({ onOpenLegal }: { onOpenLegal?: (section: LegalSection) => void }): ReactElement {
  const handleLegalClick = (section: LegalSection) => (event: MouseEvent<HTMLAnchorElement>): void => {
    if (!onOpenLegal || !isPlainLeftClick(event)) return;
    event.preventDefault();
    onOpenLegal(section);
  };
  return (
    <>
      <a href="/privacy" target="_blank" rel="noopener" onClick={handleLegalClick("privacy")} className={LINK_CLS}>Privacy</a>
      <span aria-hidden="true" className="text-slate-300">·</span>
      <a href="/terms" target="_blank" rel="noopener" onClick={handleLegalClick("terms")} className={LINK_CLS}>Terms</a>
    </>
  );
}
