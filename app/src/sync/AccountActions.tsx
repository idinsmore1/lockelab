import { useEffect, useRef, useState, type FormEvent } from "react";
import { Download, ShieldCheck } from "lucide-react";
import { ModalShell } from "../components/ModalShell";
import { accountFetch } from "./accountFetch";
import { useCloud } from "./context";
import { providerLabel, ProviderLogo, lastProvider } from "./ProviderBrand";

const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer";

type Intent = { action: "link" | "unlink" | "delete" | "logout-others"; provider?: string };

export function useReauthentication() {
  const cloud = useCloud();
  const [intent, setIntent] = useState<Intent | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => { setIntent(null); setNotice(null); }, [cloud?.accountId]);
  const close = () => { setIntent(null); setNotice(null); };
  function guard(event: FormEvent, action: "link" | "unlink", provider: string) {
    if (cloud?.busy || !cloud?.accountId || cloud.status === "Pending" || cloud.status.startsWith("Local storage failed")) {
      event.preventDefault();
      setNotice("Finish saving your changes before changing sign-in methods.");
      return;
    }
    if ((cloud.freshUntil ?? 0) <= Date.now() + 5000) {
      event.preventDefault();
      setIntent({ action, provider });
    }
  }
  const last = lastProvider();
  const providers = cloud?.providers.filter(id => providerLabel(id)).sort((a,b) => Number(b === last) - Number(a === last)) ?? [];
  const dialog = notice ? (
    <ModalShell title="Please wait" titleId="reauth-notice-title" onClose={close} maxWidthClass="max-w-sm"
      escapeOptions={{ exclusive: true }} footer={<button className={button} type="button" onClick={close}>OK</button>}>
      <p role="alert" className="text-sm text-slate-700">{notice}</p>
    </ModalShell>
  ) : intent && cloud?.accountId ? (
    <ModalShell title="Confirm it’s you" titleId="reauth-title" onClose={close} maxWidthClass="max-w-sm"
      escapeOptions={{ exclusive: true }} footer={<button className={button} type="button" onClick={close}>Cancel</button>}>
      <div className="space-y-3 text-sm text-slate-700">
        <ShieldCheck className="h-6 w-6 text-indigo-600" aria-hidden="true" />
        <p>Verify this account with a connected sign-in method.</p>
        <p className="text-xs text-slate-600">{intent.action === "link"
          ? "You’ll continue to " + providerLabel(intent.provider!) + " to finish linking."
          : intent.action === "logout-others" ? "After verification, return to Manage account to sign out other devices."
          : "After verification, return to Manage account to confirm " + (intent.action === "delete" ? "deletion." : "unlinking.")}</p>
        {providers.map(id => (
          <form key={id} method="post" action={'/api/auth/' + id + '/reauth'}>
            <input type="hidden" name="accountId" value={cloud.accountId!} />
            {intent.action === "link" && <input type="hidden" name="linkProvider" value={intent.provider} />}
            <button type="submit" className={button + " w-full"} disabled={cloud.busy || cloud.status === "Pending"}>
              <ProviderLogo provider={id} /> Continue with {providerLabel(id)}
            </button>
          </form>
        ))}
      </div>
    </ModalShell>
  ) : null;
  return { guard, dialog, verify: (action: "delete" | "logout-others") => setIntent({ action }) };
}

export function AccountDataControls({ verify }: { verify: (action: "delete" | "logout-others") => void }) {
  const cloud = useCloud();
  const owner = cloud?.accountId;
  const [confirm, setConfirm] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const request = useRef<AbortController | null>(null);
  const [file, setFile] = useState<{ href: string; name: string } | null>(null);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.href); }, [file]);
  useEffect(() => {
    setConfirm(false);
    setFile(null);
    setPhrase("");
    setMessage("");
    setWorking(false);
    return () => request.current?.abort();
  }, [owner]);
  if (!cloud || !owner) return null;
  const disabled = working || cloud.busy;
  async function logoutOthers(id: string) {
    if ((cloud?.freshUntil ?? 0) <= Date.now() + 5000) return verify("logout-others");
    const controller = new AbortController();
    request.current = controller;
    setWorking(true);
    setMessage("");
    try {
      const response = await accountFetch(id, "/api/auth/logout-others", { method: "POST", signal: controller.signal });
      const body = await response.json();
      if (controller.signal.aborted) return;
      if (response.status === 403 && body.error === "reauth_required") return verify("logout-others");
      if (!response.ok || body.ok !== true) throw new Error();
      setMessage("Signed out other devices. This browser is still signed in.");
    } catch {
      if (!controller.signal.aborted) setMessage("Couldn’t sign out other devices. Check your connection and try again.");
    } finally {
      if (!controller.signal.aborted) setWorking(false);
    }
  }
  async function download(id: string) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setWorking(true);
    setFile(null);
    setMessage("Preparing export…");
    try {
      const { exportCloudRuns } = await import("./accountData");
      const offline = await cloud?.pendingRuns?.();
      const blob = await exportCloudRuns(id, controller.signal, offline);
      if (controller.signal.aborted) return;
      if (!blob) return setMessage("No active runs in the cloud.");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "lockelab-cloud-runs-" + new Date().toISOString().slice(0,10) + ".json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setFile({ href: link.href, name: link.download });
      setMessage("Export ready. Check your downloads.");
    } catch {
      if (!controller.signal.aborted) setMessage("Export failed. Sync now and try again.");
    } finally {
      if (!controller.signal.aborted) setWorking(false);
    }
  }
  return (
    <section className="space-y-2 border-t border-slate-200 pt-4 text-xs text-slate-600">
      <h4 className="font-semibold text-slate-800">Your cloud data</h4>
      <p>Export active cloud runs and unsynced changes on this device as JSON. If versions differ, the file includes both. Download emulator files separately under Emulator backup.</p>
      <button type="button" className={button} disabled={disabled} onClick={() => void download(owner)}>
        <Download size={14} aria-hidden="true" /> Export synced runs
      </button>
      {file && <a href={file.href} download={file.name} className="block font-semibold text-indigo-700 hover:text-indigo-900">Download JSON again</a>}
      {cloud.providers.length > 0 && <div className="space-y-1 pt-2">
        <button type="button" className={button} disabled={disabled || cloud.status === "Pending" || cloud.status.startsWith("Local storage failed")}
          onClick={() => void logoutOthers(owner)}>Sign out other devices</button>
        <p>This browser stays signed in. Other devices keep their offline data.</p>
      </div>}
      {cloud.deleteAccount && cloud.providers.length > 0 && (confirm ? (
        <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-red-900">
          <p><strong>Permanently delete your LockeLab account?</strong> This removes linked sign-ins, synced runs, runs in recovery and cloud backups across all devices. There is no recovery period. Local-only runs and emulator files stay on your device.</p>
          <label className="block">Type DELETE to confirm
            <input value={phrase} onChange={e => setPhrase(e.target.value)} autoComplete="off"
              className="mt-1 block w-full rounded-md border border-red-200 bg-white px-2 py-1 text-base text-slate-900" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={working} onClick={() => { setPhrase(""); setConfirm(false); }}>Cancel</button>
            <button type="button" disabled={disabled || phrase !== "DELETE"}
              className="min-h-10 rounded-lg bg-red-700 px-3 font-semibold text-white disabled:opacity-50 cursor-pointer"
              onClick={async () => {
                setWorking(true);
                setPhrase("");
                try {
                  const result = await cloud.deleteAccount!();
                  if (typeof result === "object") {
                    const names = result.pending.map(name => `“${name}”`).join(", ");
                    setMessage(`Deletion paused. ${names || "Some runs"} ${result.pending.length === 1 ? "has" : "have"} changes that are not in the cloud yet. ` +
                      "Sync now, finish any review, or turn off sync for those runs to keep them on this device. Then delete your account.");
                  } else if (result === "reauth") {
                    setConfirm(false);
                    setMessage("Deletion paused. Verify your account and confirm again.");
                    verify("delete");
                  }
                } catch { setMessage("Couldn’t confirm deletion. Check your connection and account status before retrying."); }
                finally { setWorking(false); }
              }}>Permanently delete</button>
          </div>
        </div>
      ) : (
        <button type="button" className="block min-h-10 cursor-pointer font-semibold text-red-700 hover:text-red-900"
          disabled={disabled} onClick={() => {
            if ((cloud.freshUntil ?? 0) <= Date.now() + 5000) verify("delete");
            else setConfirm(true);
          }}>Delete cloud account</button>
      ))}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
