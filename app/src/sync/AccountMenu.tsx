import { useEffect, useRef, useState } from "react";
import { CircleUserRound, Cloud, LogOut, RefreshCw, Settings2 } from "lucide-react";
import { usePopoverDismiss } from "../hooks/usePopoverDismiss";
import { useCloud } from "./context";
import { providerLabel, lastProvider, ProviderLogo } from "./ProviderBrand";

const row = "flex min-h-[40px] w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm transition hover:bg-slate-100 lab:hover:bg-[var(--ce-well)] disabled:opacity-50 sm:min-h-0";

export function AccountMenu({ onOpen, className }: {
  onOpen: (view: "account" | "backups") => void;
  className: string;
}) {
  const cloud = useCloud();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [cloud?.accountId]);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  usePopoverDismiss(open, container, () => setOpen(false), trigger);
  if (!cloud) return null;
  const signedIn = !!cloud.accountId;
  const last = lastProvider();
  const provider = last && cloud.providers.includes(last) ? last : cloud.providers.length === 1 ? cloud.providers[0] : null;
  const label = signedIn ? "Account" : "Sign in";
  const ready = !cloud.busy && cloud.status === "Synced";
  const status = cloud.busy ? "Syncing…" : ready ? "All changes synced" : cloud.status;
  const manage = (view: "account" | "backups") => { setOpen(false); onOpen(view); };
  return (
    <div ref={container} className="relative">
      <button type="button" ref={trigger} className={className} title={signedIn ? label + " · " + status : label}
        aria-label={label} aria-expanded={signedIn ? open : undefined}
        onClick={() => signedIn ? setOpen(!open) : manage("account")}>
        <span className="relative"><CircleUserRound size={17} aria-hidden="true" />
          {signedIn && <span className={'absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-1 ring-[var(--ce-header-bg)] ' + (ready ? "bg-emerald-400" : "bg-amber-400")} />}
        </span>
        <span className="hidden xl:inline">{label}</span>
      </button>
      {signedIn && open && (
        <div className="ce-floating absolute -right-10 top-full z-30 mt-2 w-60 max-w-[90vw] rounded-xl p-1.5 lab:rounded-[var(--ce-radius-popover)] sm:right-0">
          <div className="mb-1 border-b border-slate-200 px-3 py-2 lab:border-[var(--ce-border)]">
            <div className="flex items-center gap-2 text-sm font-semibold">
              {provider ? <><ProviderLogo provider={provider} />Signed in with {providerLabel(provider)}</> : "Signed in"}
            </div>
            <p role="status" className="mt-1 text-xs text-slate-600 lab:text-[var(--ce-text-muted)]">{status}</p>
          </div>
          <button type="button" className={row} disabled={cloud.busy} onClick={cloud.refresh}><RefreshCw size={15}/> Sync now</button>
          <button type="button" className={row} onClick={() => manage("account")}><Settings2 size={15}/> Manage account</button>
          {import.meta.env.VITE_BACKUPS_ENABLED === "true" &&
            <button type="button" className={row} onClick={() => manage("backups")}><Cloud size={15}/> Manage backups</button>}
          <button type="button" className={row} disabled={cloud.busy} onClick={() => { setOpen(false); cloud.logout(); }}><LogOut size={15}/> Sign out</button>
        </div>
      )}
    </div>
  );
}
