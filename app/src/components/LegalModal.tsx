import type { ReactElement } from "react";
import { ExternalLink } from "lucide-react";
import { GITHUB_REPO_URL } from "../data/feedback";
import { ModalShell } from "./ModalShell";

const ATTRIBUTIONS = [
  { name: "PokéAPI & PokeAPI/sprites", url: "https://pokeapi.co/", role: "Species stats, moves, abilities, items, type charts, evolutions, encounter tables, and Pokémon & item sprites." },
  { name: "PokéSprite (msikma/pokesprite)", url: "https://github.com/msikma/pokesprite", role: "Compact PC box and party menu Pokémon icons used across the Roster, Sidebar, and route tables." },
  { name: "@smogon/calc & Pokémon Showdown", url: "https://github.com/smogon/damage-calc", role: "Damage calculation engine, Showdown/PKHeX set import compatibility, and trainer portraits." },
  { name: "Kingler Calc (VanillaNuzlockeCalc)", url: "https://www.kinglercalc.com/", role: "Trainer dataset format and bidirectional damage calculator workflow inspiration." },
  { name: "Bulbagarden Archives", url: "https://archives.bulbagarden.net/", role: "Core series game logos and Gen 4 trainer overworld sprites." },
  { name: "ROM Hack Creators", url: GITHUB_REPO_URL, role: "Community ROM hack developers whose work is supported by game patches (such as Drayano for Pokémon Renegade Platinum)." },
] as const;

export function LegalModal({ onClose }: { onClose: () => void }): ReactElement {
  return (
    <ModalShell
      isOpen
      onClose={onClose}
      escapeOptions={{ preventDefault: true }}
      maxWidthClass="max-w-2xl"
      titleId="legal-modal-title"
      title="Credits & Ownership"
      subtitle="LockeLab — unofficial open-source Pokémon Nuzlocke tracker"
      closeLabel="Close dialog"
      bodyClassName="flex-1 overflow-y-auto overscroll-contain px-4 py-4 text-sm leading-relaxed text-slate-700 sm:px-6 sm:py-5"
      footer={
        <button type="button" onClick={onClose} className="min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer">
          Close
        </button>
      }
    >
      <div className="space-y-5">
        <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
          <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Trademark &amp; Non-Affiliation Disclaimer</h3>
          <p className="mt-1.5">LockeLab is an unofficial, non-commercial fan project and is not affiliated with, endorsed, or sponsored by Nintendo, Creatures Inc., GAME FREAK inc., or The Pokémon Company.</p>
          <p className="mt-2">Pokémon, Pokémon character names, sprites, and related game materials are trademarks and copyrights of Nintendo, Creatures Inc., and GAME FREAK inc. (© 1995–2026 Nintendo / Creatures Inc. / GAME FREAK inc. TM).</p>
        </section>
        <section>
          <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Data &amp; Community Attributions</h3>
          <ul className="mt-2.5 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {ATTRIBUTIONS.map((item) => (
              <li key={item.name} className="px-4 py-3">
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900 hover:underline">
                  <span>{item.name}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
                <p className="mt-0.5 text-xs text-slate-600">{item.role}</p>
              </li>
            ))}
          </ul>
        </section>
        <p className="text-xs text-slate-500">
          Built with React, TypeScript, Vite, Tailwind CSS, and Lucide icons. Source code is maintained on{" "}
          <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-700 hover:underline">GitHub</a>.
        </p>
      </div>
    </ModalShell>
  );
}
