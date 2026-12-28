import { useEffect, useState, type MouseEvent, type ReactElement } from "react";
import { ExternalLink } from "lucide-react";
import { GITHUB_REPO_URL } from "../data/feedback";
import { ModalShell } from "./ModalShell";

export type LegalSection = "credits" | "privacy" | "terms";

const ATTRIBUTIONS = [
  { name: "PokéAPI & PokeAPI/sprites", url: "https://pokeapi.co/", role: "Species stats, moves, abilities, items, type charts, evolutions, encounter tables, and Pokémon & item sprites." },
  { name: "PokéSprite (msikma/pokesprite)", url: "https://github.com/msikma/pokesprite", role: "Compact PC box and party menu Pokémon icons used across the Roster and route tables." },
  { name: "@smogon/calc & Pokémon Showdown", url: "https://github.com/smogon/damage-calc", role: "Damage calculation engine, Showdown/PKHeX set import compatibility, and trainer portraits." },
  { name: "Kingler Calc (VanillaNuzlockeCalc)", url: "https://www.kinglercalc.com/", role: "Trainer dataset format and bidirectional damage calculator workflow inspiration." },
  { name: "Bulbagarden Archives", url: "https://archives.bulbagarden.net/", role: "Core series game logos and Gen 4 trainer overworld sprites." },
  { name: "ROM Hack Creators", url: GITHUB_REPO_URL, role: "Community ROM hack developers whose work is supported by game patches (such as Drayano for Pokémon Renegade Platinum)." },
  { name: "Plus Jakarta Sans (Tokotype)", url: "https://github.com/tokotype/PlusJakartaSans", role: "Variable UI typeface used in the Lab UI Style (SIL Open Font License 1.1)." },
] as const;

const SECTION_META: Record<LegalSection, { tabLabel: string; title: string; subtitle: string; standaloneHref?: string }> = {
  credits: {
    tabLabel: "Credits",
    title: "Credits & Ownership",
    subtitle: "LockeLab — unofficial open-source Pokémon Nuzlocke tracker",
  },
  privacy: {
    tabLabel: "Privacy",
    title: "Privacy Policy",
    subtitle: "Last updated December 14, 2026",
    standaloneHref: "/privacy",
  },
  terms: {
    tabLabel: "Terms",
    title: "Terms of Service",
    subtitle: "Last updated December 14, 2026",
    standaloneHref: "/terms",
  },
};

const SECTIONS: readonly LegalSection[] = ["credits", "privacy", "terms"];

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0;
}

export function LegalModal({
  initialSection = "credits",
  onClose,
}: {
  initialSection?: LegalSection;
  onClose: () => void;
}): ReactElement {
  const [section, setSection] = useState<LegalSection>(initialSection);
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const meta = SECTION_META[section];

  return (
    <ModalShell
      isOpen
      onClose={onClose}
      escapeOptions={{ preventDefault: true }}
      backdropClassName="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      maxWidthClass="max-w-2xl"
      titleId="legal-modal-title"
      title={meta.title}
      subtitle={meta.subtitle}
      closeLabel="Close dialog"
      subHeader={
        <div role="tablist" aria-label="Legal and credits sections" className="flex shrink-0 items-center gap-1 border-b border-slate-100 bg-slate-50/70 px-4 py-2 sm:px-6">
          {SECTIONS.map((key) => {
            const active = section === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSection(key)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  active
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                }`}
              >
                {SECTION_META[key].tabLabel}
              </button>
            );
          })}
        </div>
      }
      bodyClassName="flex-1 overflow-y-auto overscroll-contain px-4 py-4 text-sm leading-relaxed text-slate-700 sm:px-6 sm:py-5"
      footerClassName="flex shrink-0 items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-3"
      footer={
        <>
          <div>
            {meta.standaloneHref && (
              <a
                href={meta.standaloneHref}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 transition hover:text-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <span>Open standalone page</span>
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
          <button type="button" onClick={onClose} className="min-h-[40px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer">
            Close
          </button>
        </>
      }
    >
      {section === "credits" && (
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
                  <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900">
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
            <a href={GITHUB_REPO_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-700 hover:text-indigo-900">GitHub</a>.
          </p>
        </div>
      )}

      {section === "privacy" && (
        <div className="space-y-4 text-xs leading-relaxed text-slate-600">
          <p>Sign-in is completely optional. You can use LockeLab to track a Pokémon Nuzlocke run in your browser. When cloud features are available, you choose which eligible runs to sync and whether to back up emulator saves separately.</p>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">What stays on your device</h3>
            <p>LockeLab uses localStorage for guest runs, tabs, preferences and your last sign-in provider. It uses IndexedDB to keep each account’s synced runs, pending edits and queued backups separate. LockeLab does not encrypt this browser cache. Clearing site data can erase changes that exist only on this device.</p>
            <p><strong className="font-semibold text-slate-800">Local emulator save files.</strong> LockeLab can monitor a linked file while open on supported devices. You can turn off Auto-sync. LockeLab never writes cloud updates automatically into your save file and never deletes local emulator files. The Save Editor writes changes only when you save or download them.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Google sign-in and linked accounts</h3>
            <p>When you choose Google, LockeLab requests only the <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">openid</code> scope. Our server verifies Google’s signed identity token and stores the stable Google account identifier (<code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">sub</code>) with your LockeLab account in Cloudflare D1. We use it to recognize you when you sign in, link a provider or verify an account action. We do not request your Google email, profile, contacts or Drive files.</p>
            <p>Cloudflare processes this identifier for us as our hosting and database provider. We do not sell it, use it for advertising or send it to other sign-in providers. We keep the link until you unlink Google or delete your account. To remove your only sign-in method without deleting your account, link another method first.</p>
            <p>Discord uses the <code className="rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-800">identify</code> scope. GitHub uses public account information. For each provider we keep the stable user ID, never your password, email address or provider access tokens. Accounts are never merged automatically by email. Your provider may reuse an existing session during verification.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Cookies and security</h3>
            <p>First-party HttpOnly cookies protect the sign-in process and keep you signed in. They use Secure over HTTPS and SameSite=Lax. Temporary sign-in state expires after one use or ten minutes. Sessions expire after 30 days. To limit abuse, we temporarily count requests by IP address.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Cloud sync and optional backups</h3>
            <p>For eligible Generation 1–7 runs you choose to sync, Cloudflare D1 stores tracker data including encounters, notes, field locks, defeated trainers, metadata and a hash of the accepted save file. Excluded runs and Generation 8–9 runs stay local.</p>
            <p>Uploading the emulator file itself requires a separate choice for each synced run. Opening a verified current backup on another device enables updates there unless paused. A separate Cloudflare D1 database holds these files with a <strong className="font-semibold text-slate-800">2 MiB per-account allowance</strong> after compression. Removing a backup leaves your tracker run and local file intact.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Export, sign-out and deletion</h3>
            <p>Use Manage account to export active cloud runs. Download emulator backups separately. Signing out revokes your active server-side session and clears that account’s cached runs and queued backups from this browser. You can cancel to avoid losing unsynced edits. Session expiry or remote sign-out can leave offline copies on other devices. Clear site data there to remove them.</p>
            <p>Deleting a synced run starts a <strong className="font-semibold text-slate-800">7-day recovery window</strong>. The run and associated backup still count toward storage until restored or permanently deleted. You can delete them permanently sooner. After the window closes, they are scheduled for removal.</p>
            <p>Deleting your account in Manage account revokes access and removes sign-in links. Cloud runs, including those in recovery, and emulator backups are deleted without a recovery period. Cleanup may finish in the background. Local-only runs and emulator files remain on your devices.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Hosting, images and feedback</h3>
            <p>Cloudflare serves LockeLab and may collect site performance and traffic statistics through Web Analytics. We do not use advertising cookies. Your browser may fetch images from GitHub, Pokémon Showdown and Bulbagarden Archives. These services can receive request details such as your IP address and browser type.</p>
            <p>Opening Feedback sends your game, active tab, progress, page URL, window size and browser information to Google Forms to prefill the form. You can edit or clear the context before submitting. Reports and included context may become public GitHub issues. Uploaded screenshots stay in Google Drive.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Questions</h3>
            <p>Contact the maintainer through the <a href={`${GITHUB_REPO_URL}/issues`} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-700 hover:text-indigo-900">LockeLab issue tracker</a>. Issues are public. Keep account identifiers, personal details and save files out of your post.</p>
          </section>
        </div>
      )}

      {section === "terms" && (
        <div className="space-y-4 text-xs leading-relaxed text-slate-600">
          <p>These terms cover your use of LockeLab, an unofficial Pokémon Nuzlocke tracker, calculator and save editor. By using LockeLab, you agree to these terms.</p>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Your runs and files</h3>
            <p>You keep your rights to the content you create. Only import or upload files you have permission to use. When you choose cloud sync or backups, you allow LockeLab and its hosting provider to store, process and deliver that data to provide those features.</p>
            <p>Keep a separate copy of important saves before editing. Check the game and file before writing changes. Calculations, imports and edits can be inaccurate, especially for modified games.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Accounts and storage</h3>
            <p>You can track runs locally without an account. If you sign in, protect your linked accounts and sign out on shared devices. Review pending changes before signing out or clearing browser data.</p>
            <p>
              Cloud storage has limits. Syncing a tracker run does not automatically back up the emulator file. Export runs and download backups separately. See the{" "}
              <a
                href="/privacy"
                onClick={(event) => {
                  if (!isPlainLeftClick(event)) return;
                  event.preventDefault();
                  setSection("privacy");
                }}
                className="font-medium text-indigo-700 hover:text-indigo-900"
              >
                Privacy Policy
              </a>{" "}
              for details about storage, recovery windows and permanent account deletion.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Fair use of the service</h3>
            <p>Respect other users and their data. Do not try to access another person’s account, bypass storage or request limits, disrupt the service or upload harmful content. We may restrict access to protect users or the service from abuse.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Game assets and third parties</h3>
            <p>
              LockeLab is an independent fan project. Nintendo, Creatures Inc., GAME FREAK inc. and The Pokémon Company do not sponsor or endorse it. Pokémon names, images and other game materials belong to their respective owners. See{" "}
              <button type="button" onClick={() => setSection("credits")} className="cursor-pointer font-medium text-indigo-700 hover:text-indigo-900">
                Credits
              </button>{" "}
              for attributions.
            </p>
            <p>External services, including sign-in providers and feedback tools, have their own terms and privacy policies.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Availability and changes</h3>
            <p>LockeLab is provided as available. We cannot guarantee uninterrupted access, error-free results or recovery of lost data. Features and storage limits may change. We will post updated terms here with a revised date. These terms do not limit rights you have under applicable law.</p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">Questions</h3>
            <p>Contact the maintainer through the <a href={`${GITHUB_REPO_URL}/issues`} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-700 hover:text-indigo-900">LockeLab issue tracker</a>. Issues are public. Keep account identifiers, personal details and save files out of your post.</p>
          </section>
        </div>
      )}
    </ModalShell>
  );
}
