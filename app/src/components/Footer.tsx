import type { ReactElement } from "react";
import { GITHUB_REPO_URL, KOFI_URL } from "../data/feedback";

export interface FooterProps {
  onOpenLegal: () => void;
}

const LINK_CLS =
  "inline-flex items-center gap-1 font-medium text-slate-600 underline-offset-2 transition hover:text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";

function GitHubIcon(): ReactElement {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor" className="h-3 w-3 shrink-0">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

export function Footer({ onOpenLegal }: FooterProps): ReactElement {
  return (
    <footer className="border-t border-slate-200/90 bg-white/95 pb-[calc(var(--ce-mobile-bottom-offset,4.75rem)+env(safe-area-inset-bottom))] text-slate-500 backdrop-blur-md md:sticky md:bottom-0 md:z-20 md:pb-0">
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-1.5 px-3 py-2 text-[10px] leading-snug sm:gap-1 sm:px-6 sm:py-2.5 sm:text-[11px]">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-3 sm:gap-y-1 text-slate-500">
          <div className="flex items-center justify-between gap-2 sm:justify-start">
            <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLS}>
              <GitHubIcon />
              <span>Maintained by idinsmore1</span>
            </a>
            <a
              href={KOFI_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center rounded transition opacity-90 hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              aria-label="Support me on Ko-fi"
            >
              <img
                src="https://ko-fi.com/img/githubbutton_sm.svg"
                alt="Support me on Ko-fi"
                className="h-5 w-auto"
              />
            </a>
          </div>
          <div className="flex items-center justify-between gap-x-2 sm:justify-end">
            <span>© 2026 LockeLab</span>
            <div className="flex items-center gap-x-2">
              <span aria-hidden="true" className="hidden text-slate-300 sm:inline">·</span>
              <LegalLinks />
              <span aria-hidden="true" className="text-slate-300">·</span>
              <button type="button" onClick={onOpenLegal} className={`${LINK_CLS} cursor-pointer`}>Credits</button>
            </div>
          </div>
        </div>
        <p className="text-[10px] leading-snug text-slate-400">
          Unofficial fan project, not affiliated with Nintendo, Creatures Inc., GAME FREAK inc., or The Pokémon Company.
          Pokémon images &amp; names © 1995–2026 Nintendo / Creatures Inc. / GAME FREAK inc. TM
        </p>
      </div>
    </footer>
  );
}

export function LegalLinks(): ReactElement {
  return (
    <>
      <a href="/privacy" target="_blank" rel="noopener" className={LINK_CLS}>Privacy</a>
      <span aria-hidden="true" className="text-slate-300">·</span>
      <a href="/terms" target="_blank" rel="noopener" className={LINK_CLS}>Terms</a>
    </>
  );
}
