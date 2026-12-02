import { useEffect, type ReactElement } from "react";
import { ExternalLink, Scale, ShieldCheck, X } from "lucide-react";
import { GITHUB_REPO_URL } from "../data/feedback";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";

export type LegalSection = "credits" | "privacy";

export interface LegalModalProps {
  activeSection: LegalSection | null;
  onChangeSection: (section: LegalSection) => void;
  onClose: () => void;
}

interface AttributionEntry {
  name: string;
  url: string;
  role: string;
}

const ATTRIBUTIONS: AttributionEntry[] = [
  {
    name: "PokéAPI & PokeAPI/sprites",
    url: "https://pokeapi.co/",
    role: "Species stats, moves, abilities, items, type charts, evolutions, encounter tables, and Pokémon & item sprites.",
  },
  {
    name: "PokéSprite (msikma/pokesprite)",
    url: "https://github.com/msikma/pokesprite",
    role: "Compact PC box and party menu Pokémon icons used across the Roster, Sidebar, and route tables.",
  },
  {
    name: "@smogon/calc & Pokémon Showdown",
    url: "https://github.com/smogon/damage-calc",
    role: "Damage calculation engine, Showdown/PKHeX set import compatibility, and trainer portraits.",
  },
  {
    name: "Kingler Calc (VanillaNuzlockeCalc)",
    url: "https://www.kinglercalc.com/",
    role: "Trainer dataset format and bidirectional damage calculator workflow inspiration.",
  },
  {
    name: "Bulbagarden Archives",
    url: "https://archives.bulbagarden.net/",
    role: "VS battle-intro portraits for supported bosses and Gen 4 trainer overworld sprites.",
  },
  {
    name: "Wikimedia Commons",
    url: "https://commons.wikimedia.org/wiki/File:Pok%C3%A9_Ball_icon.svg",
    role: "Poké Ball SVG vector icon used for the site favicon.",
  },
  {
    name: "ROM Hack Creators",
    url: GITHUB_REPO_URL,
    role: "Community ROM hack developers whose work is supported by game patches (such as Drayano for Pokémon Renegade Platinum).",
  },
];

/**
 * Modal dialog presenting Catch'Em's Credits & Data Attribution and Privacy Policy.
 */
export function LegalModal({
  activeSection,
  onChangeSection,
  onClose,
}: LegalModalProps): ReactElement | null {
  useBodyScrollLock(activeSection !== null);
  useEffect(() => {
    if (!activeSection) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeSection, onClose]);

  if (!activeSection) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div className="ce-sheet-enter flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-xl sm:max-h-[88dvh] sm:rounded-2xl">
        <div className="flex justify-center pt-2 pb-0.5 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
        </div>
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-100 px-4 py-3.5 sm:px-6 sm:py-4">
          <div>
            <h2
              id="legal-modal-title"
              className="text-lg font-semibold text-slate-900"
            >
              {activeSection === "credits"
                ? "Credits & Ownership"
                : "Privacy Policy"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Catch&apos;Em — unofficial open-source Pokémon Nuzlocke tracker
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Section tabs */}
        <div
          role="tablist"
          aria-label="Legal and attribution sections"
          className="flex shrink-0 gap-1 border-b border-slate-100 bg-slate-50/70 px-4 py-2 sm:px-6"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === "credits"}
            onClick={() => onChangeSection("credits")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              activeSection === "credits"
                ? "bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200"
                : "text-slate-600 hover:bg-white/60 hover:text-slate-900"
            }`}
          >
            <Scale className="h-3.5 w-3.5" />
            <span>Credits &amp; Disclaimer</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === "privacy"}
            onClick={() => onChangeSection("privacy")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              activeSection === "privacy"
                ? "bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200"
                : "text-slate-600 hover:bg-white/60 hover:text-slate-900"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Privacy Policy</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 text-sm leading-relaxed text-slate-700 sm:px-6 sm:py-5">
          {activeSection === "credits" ? (
            <div className="space-y-5">
              <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
                <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">
                  Trademark &amp; Non-Affiliation Disclaimer
                </h3>
                <p className="mt-1.5">
                  Catch&apos;Em is an unofficial, non-commercial fan project and
                  is not affiliated with, endorsed, or sponsored by Nintendo,
                  Creatures Inc., GAME FREAK inc., or The Pokémon Company.
                </p>
                <p className="mt-2">
                  Pokémon, Pokémon character names, sprites, and related game
                  materials are trademarks and copyrights of Nintendo, Creatures
                  Inc., and GAME FREAK inc. (© 1995–2026 Nintendo / Creatures
                  Inc. / GAME FREAK inc. TM).
                </p>
              </section>

              <section>
                <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">
                  Data &amp; Community Attributions
                </h3>
                <ul className="mt-2.5 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {ATTRIBUTIONS.map((item) => (
                    <li key={item.name} className="px-4 py-3">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900 hover:underline"
                      >
                        <span>{item.name}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {item.role}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="text-xs text-slate-500">
                <p>
                  Built with React, TypeScript, Vite, Tailwind CSS, and Lucide
                  icons. Source code is maintained on{" "}
                  <a
                    href={GITHUB_REPO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-indigo-700 hover:underline"
                  >
                    GitHub
                  </a>
                  .
                </p>
              </section>
            </div>
          ) : (
            <div className="space-y-4 text-xs leading-relaxed text-slate-600">
              <section>
                <h3 className="text-sm font-semibold text-slate-900">
                  No Accounts, Cookies, or Tracking
                </h3>
                <p className="mt-1">
                  Catch&apos;Em is a static client-side web application. No user
                  account or login is required, and the app does not use
                  advertising cookies, third-party analytics, or behavioral
                  tracking scripts.
                </p>
              </section>

              <section>
                <h3 className="text-sm font-semibold text-slate-900">
                  Local Browser Storage
                </h3>
                <p className="mt-1">
                  Your Nuzlocke runs, caught Pokémon, encounter notes, defeated
                  trainers, open workspace tabs, and keyboard tour dismissal
                  state are saved strictly inside your browser&apos;s{" "}
                  <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">
                    localStorage
                  </code>{" "}
                  (keys{" "}
                  <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">
                    catchem:runs:v1
                  </code>
                  ,{" "}
                  <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">
                    catchem:tabs:v1:*
                  </code>
                  , and{" "}
                  <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">
                    catchem:shortcuts-tour-seen:v1
                  </code>
                  ). None of your run data is sent to or stored on a Catch&apos;Em
                  server. You can export your runs as JSON backups or clear your
                  browser storage at any time.
                </p>
              </section>

              <section>
                <h3 className="text-sm font-semibold text-slate-900">
                  Third-Party Requests
                </h3>
                <p className="mt-1">
                  To display game assets and handle optional links, your browser
                  requests static resources from:
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  <li>
                    Static game JSON bundles served from this site&apos;s host.
                  </li>
                  <li>
                    Pokémon, item, and trainer sprite images hosted by{" "}
                    <span className="font-medium text-slate-800">
                      GitHub (PokeAPI/sprites &amp; PokéSprite)
                    </span>
                    ,{" "}
                    <span className="font-medium text-slate-800">
                      Pokémon Showdown
                    </span>
                    , and{" "}
                    <span className="font-medium text-slate-800">
                      Bulbagarden Archives
                    </span>
                    .
                  </li>
                  <li>
                    <span className="font-medium text-slate-800">GitHub</span>,
                    only if you click the Feedback or repository links (which
                    open in a new tab).
                  </li>
                </ul>
                <p className="mt-2">
                  Those external hosts may log standard HTTP request metadata
                  (such as IP address and user agent) under their own privacy
                  policies.
                </p>
              </section>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-slate-100 bg-slate-50/60 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] sm:min-h-0 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
