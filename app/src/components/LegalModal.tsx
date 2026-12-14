import type { ReactElement } from "react";
import { ExternalLink, Scale, ShieldCheck, type LucideIcon } from "lucide-react";
import { GITHUB_REPO_URL } from "../data/feedback";
import { ModalShell } from "./ModalShell";

export type LegalSection = "credits" | "privacy";

export interface LegalModalProps {
  activeSection: LegalSection | null;
  onChangeSection: (section: LegalSection) => void;
  onClose: () => void;
}

const ATTRIBUTIONS = [
  { name: "PokéAPI & PokeAPI/sprites", url: "https://pokeapi.co/", role: "Species stats, moves, abilities, items, type charts, evolutions, encounter tables, and Pokémon & item sprites." },
  { name: "PokéSprite (msikma/pokesprite)", url: "https://github.com/msikma/pokesprite", role: "Compact PC box and party menu Pokémon icons used across the Roster and route tables." },
  { name: "@smogon/calc & Pokémon Showdown", url: "https://github.com/smogon/damage-calc", role: "Damage calculation engine, Showdown/PKHeX set import compatibility, and trainer portraits." },
  { name: "Kingler Calc (VanillaNuzlockeCalc)", url: "https://www.kinglercalc.com/", role: "Trainer dataset format and bidirectional damage calculator workflow inspiration." },
  { name: "Bulbagarden Archives", url: "https://archives.bulbagarden.net/", role: "Core series game logos and Gen 4 trainer overworld sprites." },
  { name: "ROM Hack Creators", url: GITHUB_REPO_URL, role: "Community ROM hack developers whose work is supported by game patches (such as Drayano for Pokémon Renegade Platinum)." },
] as const;

const LEGAL_TABS: Array<{ id: LegalSection; label: string; Icon: LucideIcon }> = [
  { id: "credits", label: "Credits & Disclaimer", Icon: Scale },
  { id: "privacy", label: "Privacy Policy", Icon: ShieldCheck },
];

const CODE_CHIP = "rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800";

export function LegalModal({ activeSection, onChangeSection, onClose }: LegalModalProps): ReactElement | null {
  if (!activeSection) return null;

  return (
    <ModalShell
      isOpen
      onClose={onClose}
      escapeOptions={{ preventDefault: true }}
      maxWidthClass="max-w-2xl"
      titleId="legal-modal-title"
      title={activeSection === "credits" ? "Credits & Ownership" : "Privacy Policy"}
      subtitle="LockeLab — unofficial open-source Pokémon Nuzlocke tracker"
      closeLabel="Close dialog"
      bodyClassName="flex-1 overflow-y-auto overscroll-contain px-4 py-4 text-sm leading-relaxed text-slate-700 sm:px-6 sm:py-5"
      subHeader={
        <div role="tablist" aria-label="Legal and attribution sections" className="flex shrink-0 gap-1 border-b border-slate-100 bg-slate-50/70 px-4 py-2 sm:px-6">
          {LEGAL_TABS.map(({ id, label, Icon }) => {
            const selected = activeSection === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onChangeSection(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  selected ? "bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200" : "text-slate-600 hover:bg-white/60 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      }
      footer={
        <button type="button" onClick={onClose} className="min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer">
          Close
        </button>
      }
    >
      {activeSection === "credits" ? (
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
      ) : (
        <div className="space-y-4 text-xs leading-relaxed text-slate-600">
          <section>
            <h3 className="text-sm font-semibold text-slate-900">Optional Sign-In, Cookies &amp; No Tracking</h3>
            <p className="mt-1">
              Sign-in is completely optional—you can track Nuzlocke runs locally without an account. LockeLab does not use advertising cookies, third-party analytics, or behavioral tracking scripts.
            </p>
            <p className="mt-2">
              When cloud sync is enabled and you choose to sign in or link an account with{" "}
              <span className="font-medium text-slate-800">Google</span>,{" "}
              <span className="font-medium text-slate-800">Discord</span>, or{" "}
              <span className="font-medium text-slate-800">GitHub</span>, LockeLab sets strictly necessary first-party{" "}
              <code className={CODE_CHIP}>HttpOnly</code> cookies (<code className={CODE_CHIP}>SameSite=Lax</code>,{" "}
              <code className={CODE_CHIP}>Secure</code> over HTTPS) solely to bind the sign-in flow and maintain your revocable session.
              LockeLab requests minimal identity permissions (<code className={CODE_CHIP}>openid</code> for Google,{" "}
              <code className={CODE_CHIP}>identify</code> for Discord, and public user ID only for GitHub) and stores only each provider&apos;s stable user ID linked to your LockeLab account—never your email address, password, or provider access tokens. Accounts are never merged automatically by email address. For account verification, Google, Discord and GitHub can reuse an existing session without asking for credentials again. To limit repeated sign-in attempts, the server temporarily counts requests by IP address in memory.
            </p>
          </section>
          <section>
            <h3 className="text-sm font-semibold text-slate-900">Local Browser Storage &amp; Emulator File Access</h3>
            <p className="mt-1">
              Guest runs, caught Pokémon, encounter notes, defeated trainers, open workspace tabs, appearance settings, and preferences are saved inside your browser&apos;s{" "}
              <code className={CODE_CHIP}>localStorage</code> (keys{" "}
              {["lockelab:runs:v1", "lockelab:tabs:v1:*", "lockelab:settings:v1", "lockelab:shortcuts-tour-seen:v1", "lockelab:cloud:*"].map((k, i) => (
                <span key={k}>{i > 0 ? (i === 4 ? ", and " : ", ") : ""}<code className={CODE_CHIP}>{k}</code></span>
              ))}
              ). If you sign in, synced runs, pending offline edits and queued emulator backups are cached in account-scoped{" "}
              <code className={CODE_CHIP}>IndexedDB</code> so they remain isolated from guest runs and other accounts on the same device.
            </p>
            <p className="mt-2">
              <span className="font-medium text-slate-800">Local emulator save files:</span>{" "}
              Save files you import or link for monitoring stay local unless you enable emulator backups. LockeLab watches linked emulator files locally by default while open on supported devices. You can turn Auto-sync off. LockeLab never writes cloud updates automatically into a local save file, and never deletes local emulator files. Any save file edits are only written when you explicitly save or download from the Save Editor. You can export your runs as JSON backups or clear browser storage at any time.
            </p>
          </section>
          <section>
            <h3 className="text-sm font-semibold text-slate-900">Cloud Sync &amp; Optional Save Backups</h3>
            <p className="mt-1">
              Cloud sync is opt-in per eligible Gen 1–7 run. Excluded runs and Gen 8–9 runs stay strictly in your browser and are never uploaded.
              For runs you enroll in sync, LockeLab stores validated tracker JSON (encounters, manual field locks, notes, defeated trainers, metadata, and the accepted save file hash) in{" "}
              <span className="font-medium text-slate-800">Cloudflare D1</span> under your account so you can continue across devices.
            </p>
            <p className="mt-2">
              <span className="font-medium text-slate-800">Optional emulator backups:</span>{" "}
              Emulator file backups require a separate opt-in per synced run. Opening a verified current backup on another device enables future updates there unless paused on that device. Backups are losslessly compressed (gzip when smaller) and stored in a separate Cloudflare D1 database, subject to a{" "}
              <span className="font-medium text-slate-800">2 MiB per-account allowance</span> (counted after compression, including backups of deleted runs awaiting expiry). Removing a cloud backup deletes only the cloud file without deleting your run or any local file.
            </p>
          </section>
          <section>
            <h3 className="text-sm font-semibold text-slate-900">Retention, Deletion &amp; Sign-Out</h3>
            <p className="mt-1">
              Deleting a synced run hides it across your devices and retains the cloud tracker record and any associated cloud backup in a{" "}
              <span className="font-medium text-slate-800">7-day recovery window</span> (both continue counting toward storage during recovery). You can restore them together before expiry or confirm permanent deletion sooner; after 7 days, both are permanently removed from LockeLab cloud storage.
            </p>
            <p className="mt-2">
              Manage account lets you export active cloud runs or permanently delete your LockeLab account. Account deletion revokes access and removes sign-in links, runs in recovery, active cloud runs and emulator backups without a recovery period. Local-only runs and emulator files stay on your devices. Offline copies can remain in other browsers until you clear their site data.
            </p>
            <p className="mt-2">
              This browser remembers your last sign-in provider to help you choose it next time. Signing out revokes your active server-side session and removes this account’s cached runs and queued backups from this browser. You can cancel before losing unsynced changes. Local-only runs and emulator files stay on your device. If your session expires or another device signs you out, your offline data stays in this browser until you sign in and sign out here. LockeLab does not encrypt this cache. Session records expire automatically after 30 days, and temporary sign-in state tokens expire after 10 minutes or upon first use.
            </p>
          </section>
          <section>
            <h3 className="text-sm font-semibold text-slate-900">Third-Party Services &amp; Requests</h3>
            <p className="mt-1">To serve game assets and handle optional sign-in or links, your browser may contact:</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              <li><span className="font-medium text-slate-800">Cloudflare Workers &amp; D1</span>, hosting this site, static game JSON bundles, and (only when opted in) your synced runs and save backups.</li>
              <li><span className="font-medium text-slate-800">Google</span>, <span className="font-medium text-slate-800">Discord</span>, or <span className="font-medium text-slate-800">GitHub</span>, when you actively initiate sign-in or account linking with that provider.</li>
              <li>Pokémon, item, and trainer sprite images hosted by <span className="font-medium text-slate-800">GitHub (PokeAPI/sprites &amp; PokéSprite)</span>, <span className="font-medium text-slate-800">Pokémon Showdown</span>, and <span className="font-medium text-slate-800">Bulbagarden Archives</span>.</li>
              <li>Opening Feedback sends your game, active tab, run progress, page URL, browser window size and browser information to <span className="font-medium text-slate-800">Google Forms</span> to fill in App Context. You can edit or clear that field before submitting. Your report and included context may appear in a public <span className="font-medium text-slate-800">GitHub</span> issue. Uploaded screenshots stay in Google Drive.</li>
              <li>Repository links open <span className="font-medium text-slate-800">GitHub</span> in a new tab.</li>
            </ul>
            <p className="mt-2">Those external hosts may log standard HTTP request metadata (such as IP address and user agent) under their own privacy policies.</p>
          </section>
        </div>
      )}
    </ModalShell>
  );
}
