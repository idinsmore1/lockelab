import type { ReactElement } from "react";
import { GITHUB_REPO_URL } from "../data/feedback";
import type { LegalSection } from "./LegalModal";

export interface FooterProps {
  onOpenLegal: (section: LegalSection) => void;
}

/**
 * Compact site-wide footer displaying ownership disclaimers, copyright, and links to Privacy Policy, Credits, and GitHub.
 */
export function Footer({ onOpenLegal }: FooterProps): ReactElement {
  return (
    <footer className="border-t border-slate-200/90 bg-white/70 pb-[calc(4.75rem+env(safe-area-inset-bottom))] text-slate-500 md:pb-0">
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-2 px-4 py-4 text-[11px] leading-relaxed sm:px-6">
        <p>
          Catch&apos;Em is an unofficial fan project, not affiliated with,
          endorsed, or sponsored by Nintendo, Creatures Inc., GAME FREAK inc., or
          The Pokémon Company. Pokémon and Pokémon character names are
          trademarks of Nintendo.
        </p>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-slate-500">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>All site code &amp; design © 2026 Catch&apos;Em.</span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <button
              type="button"
              onClick={() => onOpenLegal("privacy")}
              className="font-medium text-slate-600 underline-offset-2 transition hover:text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer"
            >
              Privacy Policy
            </button>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <button
              type="button"
              onClick={() => onOpenLegal("credits")}
              className="font-medium text-slate-600 underline-offset-2 transition hover:text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer"
            >
              Credits
            </button>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-slate-600 underline-offset-2 transition hover:text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              GitHub
            </a>
          </div>

          <span className="text-slate-400">
            Pokémon images &amp; names © 1995–2026 Nintendo / Creatures Inc. /
            GAME FREAK inc. TM
          </span>
        </div>
      </div>
    </footer>
  );
}
