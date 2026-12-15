import { useMemo, useState, type FormEvent, type ReactElement } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { ModalShell } from "../components/ModalShell";
import { FOCUS_RING, StatusPill, ToggleSwitch, type StatusPillTone } from "../components/ui";
import { isSyncEligible } from "../data/catalog";
import { titleCaseSlug } from "../data/format";
import { useRunStore } from "../state/runStore";
import type { EncounterRecord, RunState } from "../types/run";
import { AccountDataControls, useReauthentication } from "./AccountActions";
import { BackupNotice } from "./BackupNotice";
import { BackupControls } from "./BackupControls";
import { BetaLabel, backupReminder } from "./CloudBeta";
import { useCloud, type CloudState } from "./context";
import {
  AUTH_PROVIDERS,
  ProviderLogo,
  ProviderSignInForm,
  lastProvider,
  type AuthProviderId,
} from "./ProviderBrand";

export { AUTH_PROVIDERS, type AuthProviderId } from "./ProviderBrand";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// Public build setting for staged rollouts. The Worker still checks credentials.
function visibleProviders() {
  const list = import.meta.env.VITE_AUTH_PROVIDERS as string | undefined;
  if (list === undefined) return AUTH_PROVIDERS;
  const enabled = new Set(list.split(",").map(id => id.trim()));
  return AUTH_PROVIDERS.filter(({ id }) => enabled.has(id));
}

export type AuthAction = "login" | "link" | "unlink";

type CloudConflict = CloudState["conflicts"][number];
type CloudDeletedRun = CloudState["deleted"][number];

function isCloudUiEnabled(): boolean {
  return import.meta.env.VITE_CLOUD_ENABLED === "true";
}

function isBackupsEnabled(): boolean {
  return import.meta.env.VITE_BACKUPS_ENABLED === "true";
}

function isLocalTestLoginEnabled(): boolean {
  return (import.meta.env.DEV || import.meta.env.MODE === "local-cloud") && import.meta.env.VITE_LOCAL_TEST_LOGIN === "true";
}

export function authFormAction(provider: AuthProviderId, action: AuthAction): string {
  return `/api/auth/${provider}/${action}`;
}

function toEpochMs(ts: number): number {
  return ts < 1e12 ? ts * 1000 : ts;
}

export function formatRecoveryExpiry(
  deletedAt: number | null,
  nowMs: number = Date.now(),
): { label: string; exact: string | null; expired: boolean } {
  if (deletedAt === null || !Number.isFinite(deletedAt)) {
    return { label: "7-day recovery window", exact: null, expired: false };
  }
  const expiresAt = toEpochMs(deletedAt) + SEVEN_DAYS_MS;
  const exact = new Date(expiresAt).toLocaleString();
  const remaining = expiresAt - nowMs;
  if (remaining <= 0) {
    return { label: "Expired", exact, expired: true };
  }
  const totalHours = Math.floor(remaining / (60 * 60 * 1000));
  if (totalHours < 1) {
    return { label: "Expires in <1h", exact, expired: false };
  }
  if (totalHours < 24) {
    return { label: `Expires in ${totalHours}h`, exact, expired: false };
  }
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return {
    label: hours > 0 ? `Expires in ${days}d ${hours}h` : `Expires in ${days}d`,
    exact,
    expired: false,
  };
}

function getAccountStatusBadge(
  status: string,
  busy: boolean,
  conflictCount: number,
): { label: string; tone: StatusPillTone } {
  if (/offline/i.test(status)) return { label: "Offline", tone: "amber" };
  if (/fail|paused|error/i.test(status)) {
    return { label: "Failed", tone: "rose" };
  }
  if (conflictCount > 0 || /review/i.test(status)) {
    return { label: "Review", tone: "amber" };
  }
  if (busy || /pending|syncing/i.test(status)) {
    return { label: "Pending", tone: "indigo" };
  }
  if (/synced/i.test(status)) {
    return { label: "Synced", tone: "emerald" };
  }
  return { label: "Local", tone: "slate" };
}

function getRunStatusBadge(
  run: RunState,
  enrolled: boolean,
  conflicted: boolean,
  status: string,
  busy: boolean,
): { label: string; tone: StatusPillTone } {
  if (!isSyncEligible(run.gameId)) {
    return { label: "Local only", tone: "slate" };
  }
  if (conflicted) {
    return { label: "Review", tone: "amber" };
  }
  if (!enrolled) {
    return { label: "Local", tone: "neutral" };
  }
  if (/offline/i.test(status)) return { label: "Offline", tone: "amber" };
  if (/fail|paused|error/i.test(status)) {
    return { label: "Failed", tone: "rose" };
  }
  if (busy || /pending|syncing/i.test(status)) {
    return { label: "Pending", tone: "indigo" };
  }
  return { label: "Synced", tone: "emerald" };
}

interface RunSummary {
  caught: number;
  party: number;
  box: number;
  dead: number;
  beatenTrainers: number;
  hasHallOfFame: boolean;
}

function summarizeRun(run: RunState): RunSummary {
  let caught = 0;
  let party = 0;
  let box = 0;
  let dead = 0;
  for (const enc of Object.values(run.encounters)) {
    if (enc.outcome === "caught") {
      caught += 1;
      if (enc.status === "party") party += 1;
      else if (enc.status === "box") box += 1;
      else if (enc.status === "dead") dead += 1;
    }
  }
  let beatenTrainers = 0;
  for (const tr of Object.values(run.beatenTrainers)) {
    if (tr.beaten) beatenTrainers += 1;
  }
  return { caught, party, box, dead, beatenTrainers, hasHallOfFame: Boolean(run.hallOfFame) };
}

function formatEncounterShort(enc: EncounterRecord): string {
  const species = enc.pokemonSlug ? titleCaseSlug(enc.pokemonSlug) : "Unknown";
  const label = enc.nickname.trim() ? `${enc.nickname.trim()} (${species})` : species;
  const lvl = enc.level !== null ? ` Lv.${enc.level}` : "";
  return enc.outcome === "caught" ? `${label}${lvl} [${enc.status}]` : enc.outcome;
}

function encountersDiffer(a: EncounterRecord, b: EncounterRecord): boolean {
  if (
    a.outcome !== b.outcome ||
    a.pokemonSlug !== b.pokemonSlug ||
    a.nickname !== b.nickname ||
    a.level !== b.level ||
    a.status !== b.status ||
    a.deathNote !== b.deathNote ||
    (a.ability ?? null) !== (b.ability ?? null) ||
    (a.nature ?? null) !== (b.nature ?? null) ||
    (a.heldItem ?? null) !== (b.heldItem ?? null)
  ) {
    return true;
  }
  const movesA = a.moves ?? [];
  const movesB = b.moves ?? [];
  if (movesA.length !== movesB.length) return true;
  return movesA.some((m, idx) => m !== movesB[idx]);
}

export function describeRunDifferences(local: RunState, remote: RunState): string[] {
  const diffs: string[] = [];
  if (local.name !== remote.name) {
    diffs.push(`Run name: "${local.name}" on this device vs "${remote.name}" in cloud.`);
  }

  const allLocations = new Set([...Object.keys(local.encounters), ...Object.keys(remote.encounters)]);
  for (const loc of allLocations) {
    const l = local.encounters[loc];
    const r = remote.encounters[loc];
    const locName = titleCaseSlug(loc);
    if (l && !r) {
      diffs.push(`${locName}: ${formatEncounterShort(l)} only on this device.`);
    } else if (!l && r) {
      diffs.push(`${locName}: ${formatEncounterShort(r)} only in cloud.`);
    } else if (l && r && encountersDiffer(l, r)) {
      diffs.push(`${locName}: ${formatEncounterShort(l)} on this device vs ${formatEncounterShort(r)} in cloud.`);
    }
  }

  const allTrainers = new Set([...Object.keys(local.beatenTrainers), ...Object.keys(remote.beatenTrainers)]);
  let localOnlyTrainers = 0;
  let remoteOnlyTrainers = 0;
  for (const id of allTrainers) {
    const lBeaten = Boolean(local.beatenTrainers[id]?.beaten);
    const rBeaten = Boolean(remote.beatenTrainers[id]?.beaten);
    if (lBeaten && !rBeaten) localOnlyTrainers += 1;
    else if (!lBeaten && rBeaten) remoteOnlyTrainers += 1;
  }
  if (localOnlyTrainers > 0) {
    diffs.push(
      `${localOnlyTrainers} trainer ${localOnlyTrainers === 1 ? "victory" : "victories"} marked beaten only on this device.`,
    );
  }
  if (remoteOnlyTrainers > 0) {
    diffs.push(
      `${remoteOnlyTrainers} trainer ${remoteOnlyTrainers === 1 ? "victory" : "victories"} marked beaten only in cloud.`,
    );
  }

  if (Boolean(local.hallOfFame) !== Boolean(remote.hallOfFame)) {
    diffs.push(
      local.hallOfFame
        ? "Hall of Fame recorded on this device but not in cloud."
        : "Hall of Fame recorded in cloud but not on this device.",
    );
  }

  const localOrder = (local.partyOrder ?? []).join(",");
  const remoteOrder = (remote.partyOrder ?? []).join(",");
  if (localOrder !== remoteOrder) {
    diffs.push("Party order differs between this device and cloud.");
  }

  if (diffs.length === 0) {
    diffs.push("Tracker fields match; differences may involve save revisions or metadata.");
  }
  return diffs;
}

function AuthActionForm({
  accountId,
  provider,
  action,
  label,
  ariaLabel,
  disabled = false,
  title,
  onSubmit,
  className,
}: {
  accountId: string;
  provider: AuthProviderId;
  action: "link" | "unlink";
  label: string;
  ariaLabel?: string;
  disabled?: boolean;
  title?: string;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  className: string;
}): ReactElement {
  return (
    <form
      method="post"
      action={authFormAction(provider, action)}
      onSubmit={onSubmit}
      className="inline-flex shrink-0"
    >
      <button type="submit" disabled={disabled} title={title} aria-label={ariaLabel} className={className}>
        {label}
      </button>
      <input type="hidden" name="accountId" value={accountId} />
    </form>
  );
}

function LocalTestLoginForm({
  id,
  disabled = false,
  compact = false,
}: {
  id: string;
  disabled?: boolean;
  compact?: boolean;
}): ReactElement {
  return (
    <form
      method="post"
      action="/api/local/login"
      className={compact ? "flex w-full min-w-0 flex-wrap items-center gap-1.5 sm:w-auto" : "flex flex-col gap-2 sm:flex-row sm:items-end"}
    >
      <div className={compact ? "flex min-w-0 flex-1 items-center gap-1.5 sm:flex-none" : "min-w-0 flex-1 space-y-1"}>
        <label
          htmlFor={id}
          className={compact ? "text-xs font-medium text-slate-700" : "block text-xs font-medium text-slate-700"}
        >
          Pairing PIN
        </label>
        <input
          id={id}
          name="code"
          type="password"
          inputMode="numeric"
          pattern="[0-9]{4}"
          maxLength={4}
          required
          autoComplete="off"
          disabled={disabled}
          placeholder="4 digits"
          className={`${compact ? "min-h-10 min-w-0 flex-1 px-2.5 py-1 sm:min-h-0 sm:w-40 sm:flex-none" : "min-h-10 w-full px-3 py-2 sm:min-h-0"} rounded-lg border border-slate-200 bg-white text-base sm:text-xs text-slate-900 placeholder:text-slate-400 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
        />
      </div>
      <button
        type="submit"
        disabled={disabled}
        className={`${compact ? "min-h-[32px] px-2.5 py-1 sm:min-h-0" : "min-h-[38px] px-3.5 py-2 sm:min-h-0"} inline-flex shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
      >
        Sign in
      </button>
    </form>
  );
}

function RunSnapshotBox({ heading, run }: { heading: string; run: RunState }): ReactElement {
  const summary = summarizeRun(run);
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{heading}</div>
      <div className="mt-1 truncate text-xs font-semibold text-slate-900">{run.name}</div>
      <div className="text-[11px] text-slate-500">{titleCaseSlug(run.gameId)}</div>
      <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-slate-600">
        <div>
          <dt className="inline text-slate-400">Caught: </dt>
          <dd className="inline font-semibold text-slate-800">{summary.caught}</dd>
        </div>
        <div>
          <dt className="inline text-slate-400">Party: </dt>
          <dd className="inline font-semibold text-slate-800">{summary.party}</dd>
        </div>
        <div>
          <dt className="inline text-slate-400">Box / Dead: </dt>
          <dd className="inline font-semibold text-slate-800">
            {summary.box} / {summary.dead}
          </dd>
        </div>
        <div>
          <dt className="inline text-slate-400">Trainers: </dt>
          <dd className="inline font-semibold text-slate-800">{summary.beatenTrainers}</dd>
        </div>
      </dl>
    </div>
  );
}

function ConflictCard({
  conflict,
  busy,
  onResolve,
}: {
  conflict: CloudConflict;
  busy: boolean;
  onResolve: (id: string, choice: "local" | "remote" | "copy") => void;
}): ReactElement {
  const { local, remote } = conflict;
  const bothPresent = Boolean(local && remote);
  const deletedRemotely = Boolean(local && !remote);
  const diffs = useMemo(() => (local && remote ? describeRunDifferences(local, remote) : []), [local, remote]);
  const shownDiffs = diffs.slice(0, 8);
  const hiddenDiffCount = Math.max(0, diffs.length - shownDiffs.length);
  const title = local?.name ?? remote?.name ?? conflict.id;

  return (
    <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-slate-900">{title}</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
            {deletedRemotely
              ? "This run was deleted or expired in the cloud while this device had unsynced changes. Your run will not be recreated automatically—save your unsynced progress as a separate run or accept the deletion."
              : bothPresent
                ? "Changes on this device and in the cloud conflict. Both versions stay intact until you choose how to resolve them."
                : "Cloud has a version of this run that differs from this device. Choose how to proceed."}
          </p>
        </div>
      </div>

      <div className={`grid gap-2 ${bothPresent ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}>
        {local && <RunSnapshotBox heading="This device (Local)" run={local} />}
        {remote && <RunSnapshotBox heading="Cloud (Remote)" run={remote} />}
      </div>

      {bothPresent && shownDiffs.length > 0 && (
        <div className="rounded-lg border border-amber-200/80 bg-white px-3 py-2">
          <div className="text-[11px] font-semibold text-slate-700">Differences</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-slate-600">
            {shownDiffs.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {hiddenDiffCount > 0 && (
            <p className="mt-1 text-[11px] text-slate-500">
              …and {hiddenDiffCount} more {hiddenDiffCount === 1 ? "difference" : "differences"}.
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {deletedRemotely ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => onResolve(conflict.id, "copy")}
              className={`min-h-[36px] sm:min-h-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Save as separate run
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onResolve(conflict.id, "remote")}
              className={`min-h-[36px] sm:min-h-0 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Accept deletion
            </button>
            {conflict.remoteRevision !== null && (<button
              type="button"
              disabled={busy}
              onClick={() => onResolve(conflict.id, "local")}
              className={`min-h-[36px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Keep this device
            </button>)}
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => onResolve(conflict.id, "local")}
              className={`min-h-[36px] sm:min-h-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Keep this device
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onResolve(conflict.id, "remote")}
              className={`min-h-[36px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Use cloud version
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onResolve(conflict.id, "copy")}
              className={`min-h-[36px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Keep both as separate run
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function RecoveryList({
  deleted,
  busy,
  onRestore,
  onPurge,
  compact = false,
}: {
  deleted: CloudDeletedRun[];
  busy: boolean;
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
  compact?: boolean;
}): ReactElement {
  const [confirmPurge, setConfirmPurge] = useState<CloudDeletedRun | null>(null);

  if (deleted.length === 0) {
    return (
      <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
        No deleted cloud runs in recovery. Deleted synced runs stay recoverable here for 7 days.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {deleted.map((item) => {
        const expiry = formatRecoveryExpiry(item.deletedAt);
        // Background sync replaces these objects. Keep the question open for the same deletion.
        const confirming = confirmPurge?.id === item.id && confirmPurge.deletedAt === item.deletedAt;
        return (
          <div
            key={item.id}
            className={`rounded-xl border border-slate-200 bg-white ${compact ? "p-2.5" : "p-3"}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs font-semibold text-slate-900">{item.id}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                  <StatusPill tone={expiry.expired ? "rose" : "amber"} size="xs">
                    {expiry.label}
                  </StatusPill>
                  {expiry.exact && <span>({expiry.exact})</span>}
                </div>
              </div>
              {!confirming && (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRestore(item.id)}
                    className={`inline-flex min-h-[34px] sm:min-h-0 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    <span>Restore</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmPurge(item)}
                    className={`inline-flex min-h-[34px] sm:min-h-0 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>Delete permanently</span>
                  </button>
                </div>
              )}
            </div>
            {confirming && (
              <div
                role="alert"
                className="mt-2.5 space-y-2 rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 text-[11px] text-rose-800"
              >
                <p className="leading-relaxed">
                  Permanently delete this cloud run and its associated cloud backup across all devices? This cannot be
                  undone. Local emulator files on your device are never deleted.
                </p>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmPurge(null)}
                    className={`min-h-[32px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setConfirmPurge(null);
                      onPurge(item.id);
                    }}
                    className={`min-h-[32px] sm:min-h-0 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                  >
                    Confirm permanent delete
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RunBackupSettings({ run, cloud, focused = false }: {
  run: RunState;
  cloud: CloudState;
  focused?: boolean;
}) {
  const isEnrolled = cloud.enrolled.includes(run.id);
  const badge = getRunStatusBadge(run, isEnrolled, cloud.conflicts.some(c => c.id === run.id), cloud.status, cloud.busy);
  if (!cloud.accountId) return null;
  return (
    <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-slate-900">{run.name}</span>
            <StatusPill tone={badge.tone} size="xs">
              {badge.label}
            </StatusPill>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {titleCaseSlug(run.gameId)} ·{" "}
            {isEnrolled
              ? "Synced with your account across devices."
              : focused ? "Enable cloud sync for this run to access emulator backups." : "Local only on this device."}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ToggleSwitch
            checked={isEnrolled}
            ariaLabel={`${isEnrolled ? "Disable" : "Enable"} cloud sync for ${run.name}`}
            onChange={(next) => {
              if (cloud.busy) return;
              if (next) cloud.enable([run.id]);
              else cloud.disable(run.id);
            }}
          />
        </div>
      </div>
      {isEnrolled && <BackupControls accountId={cloud.accountId} run={run} initiallyOpen={focused} />}
    </div>
  );
}

export function BackupSettingsDrawer({ runIds, onClose }: { runIds: string[]; onClose: () => void }) {
  const cloud = useCloud();
  const { runs } = useRunStore();
  const [selected, setSelected] = useState(runIds[0]);
  const choices = runs.filter(r => runIds.includes(r.id) && isSyncEligible(r.gameId));
  const run = choices.find(r => r.id === selected) ?? choices[0];
  if (!cloud?.accountId) return null;
  return (
    <ModalShell
      isOpen variant="drawer" onClose={onClose} escapeOptions={{ exclusive: true }}
      titleId="backup-settings-title" title="Runs &amp; Emulator Backups"
      subtitle="Account"
      footer={<button type="button" onClick={onClose} className={`min-h-10 cursor-pointer rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white ${FOCUS_RING}`}>Done</button>}
    >
      {choices.length > 1 && (
        <label className="block text-xs font-semibold">
          Run
          <select className="mt-1 block w-full rounded-lg border border-slate-200 bg-white p-2 text-base"
            value={run?.id} onChange={e => setSelected(e.target.value)}>
            {choices.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
      )}
      {run ? <RunBackupSettings key={run.id} run={run} cloud={cloud} focused /> : <p>This run is no longer available.</p>}
      {cloud.status !== "Synced" && <p role="status" className="text-xs text-slate-600">{cloud.status}</p>}
    </ModalShell>
  );
}

/**
 * Cloud sync controls for the account drawer.
 * Covers sign-in, provider linking/unlinking, per-run sync enrollment,
 * BackupControls mounting for enrolled runs, conflict review, and 7-day recovery.
 */
export function CloudPanel(): ReactElement | null {
  const cloud = useCloud();
  if (!isCloudUiEnabled() || !cloud) return null;
  return cloud.accountId ? <CloudPanelBody cloud={cloud} /> : <CloudPanelSignedOut cloud={cloud} />;
}

function CloudPanelSignedOut({ cloud }: { cloud: CloudState }): ReactElement {
  const localTestLogin = isLocalTestLoginEnabled();
  const backupsEnabled = isBackupsEnabled();
  const providers = visibleProviders();
  const remembered = lastProvider();
  const lastUsedProvider = providers.find((p) => p.id === remembered) ?? null;

  return (
    <section className="space-y-3 border-t border-slate-200 pt-5" aria-label="Cloud Sync">
      <div>
        <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">Cloud Sync &amp; Account <BetaLabel /></h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Sign-in is optional. Keep tracking locally, or sign in to sync eligible Gen 1–7 runs across devices.
        </p>
      </div>

      {localTestLogin ? (
        <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <Cloud className="h-4 w-4 text-[var(--ce-accent)]" aria-hidden="true" />
              <span>Sign in to local test account</span>
            </div>
            <StatusPill tone="amber" size="xs">
              Local test account
            </StatusPill>
          </div>
          <p className="text-[11px] leading-relaxed text-amber-900">
            Disposable local shared test account for development. Use the PIN printed by{" "}
            <code className="rounded bg-amber-100/80 px-1 py-0.5 font-mono text-[10px] text-slate-800">
              bun run dev:cloud
            </code>
            .
          </p>
          <LocalTestLoginForm id="cloud-panel-local-login-code" disabled={cloud.busy} />
          <p className="text-[11px] leading-relaxed text-slate-500">
            Only runs you opt in leave this device.
            {backupsEnabled
              ? " Emulator save backups require a separate opt-in (2 MiB allowance per account)."
              : ""}{" "}
            Deleted cloud runs remain recoverable for 7 days and local emulator files are never modified or deleted.
          </p>
        </div>
      ) : (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <Cloud className="h-4 w-4 text-[var(--ce-accent)]" aria-hidden="true" />
              <span>Sign in to sync runs</span>
            </div>
            {lastUsedProvider && (
              <StatusPill tone="slate" size="xs">
                Last used: {lastUsedProvider.label}
              </StatusPill>
            )}
          </div>
          <div role="group" aria-label="Sign-in providers" className="grid grid-cols-1 gap-2">
            {providers.map(({ id, label }) => (
              <ProviderSignInForm
                key={id}
                provider={id}
                label={label}
                action={authFormAction(id, "login")}
                disabled={cloud.busy}
              />
            ))}
          </div>
          {providers.length > 1 && (
            <p className="text-[11px] leading-relaxed text-slate-600">
              Already have an account? Sign in with a linked provider—signing in with an unlinked provider creates a
              separate account.
            </p>
          )}
          <p className="text-[11px] leading-relaxed text-slate-500">
            Only runs you opt in leave this device.
            {backupsEnabled
              ? " Emulator save backups require a separate opt-in (2 MiB allowance per account)."
              : ""}{" "}
            Deleted cloud runs remain recoverable for 7 days and local emulator files are never modified or deleted.
          </p>
        </div>
      )}
    </section>
  );
}

function CloudPanelBody({ cloud }: { cloud: CloudState }): ReactElement {
  const { runs } = useRunStore();
  const { guard, dialog, verify } = useReauthentication();
  const localTestLogin = isLocalTestLoginEnabled();
  const backupsEnabled = isBackupsEnabled();
  const providers = visibleProviders();
  const remembered = lastProvider();

  const linkedProviders = useMemo(
    () => new Set(cloud.providers.map((p) => p.toLowerCase())),
    [cloud.providers],
  );
  const eligibleRuns = useMemo(() => runs.filter((r) => isSyncEligible(r.gameId)), [runs]);
  const ineligibleRuns = useMemo(() => runs.filter((r) => !isSyncEligible(r.gameId)), [runs]);

  const canUnlink = linkedProviders.size > 1;

  const accountBadge = getAccountStatusBadge(cloud.status, cloud.busy, cloud.conflicts.length);

  return (
    <section className="space-y-4 border-t border-slate-200 pt-5" aria-label="Cloud Sync">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">Cloud Sync &amp; Account <BetaLabel /></h3>
          <p className="mt-0.5 text-xs text-slate-500">
            {localTestLogin
              ? "Manage synced runs, optional save backups, and 7-day recovery for the local test account."
              : "Manage linked sign-in methods, synced runs, optional save backups, and 7-day recovery."}
          </p>
        </div>
        <StatusPill tone={accountBadge.tone} size="xs">
          {accountBadge.label}
        </StatusPill>
      </div>

      {localTestLogin && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
          <span>
            Signed in to the <strong className="font-semibold">disposable local shared test account</strong>.
          </span>
          <StatusPill tone="amber" size="xs">
            Local test account
          </StatusPill>
        </div>
      )}

      {/* Sync status bar & account actions */}
      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div role="status" className="text-xs font-semibold text-slate-900">
              {cloud.status || "Signed in"}
            </div>
            <div className="text-[11px] text-slate-500">
              {cloud.enrolled.length} synced {cloud.enrolled.length === 1 ? "run" : "runs"} · Local guest runs stay
              separate on sign-out.
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={cloud.busy}
              onClick={cloud.refresh}
              className={`inline-flex min-h-[34px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${cloud.busy ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>{cloud.busy ? "Syncing…" : "Sync now"}</span>
            </button>
            <button
              type="button"
              disabled={cloud.busy}
              onClick={cloud.logout}
              className={`inline-flex min-h-[34px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </div>

      {/* Linked providers */}
      {!localTestLogin && (
        <div className="space-y-2.5">
          <div>
            <h4 className="text-xs font-semibold text-slate-800">Linked Sign-In Methods</h4>
            <p className="text-[11px] text-slate-500">
              Link another provider while signed in to access the same runs
              {backupsEnabled ? " and backup allowance" : ""}. At least one method must remain linked. Unlinking signs out other devices.
            </p>
          </div>
          <div
            role="note"
            className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2 text-[11px] leading-relaxed text-amber-900"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              Signing in with an unlinked provider creates a separate account instead of merging into this one. Link
              other providers here first so they share this account.
            </span>
          </div>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {providers.map(({ id, label }) => {
              const isLinked = linkedProviders.has(id);
              const isLastUsed = isLinked && remembered === id;
              return (
                <div key={id} className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-900">
                      <ProviderLogo provider={id} className="h-4 w-4 shrink-0" />
                    </span>
                    <span className="text-xs font-semibold text-slate-900">{label}</span>
                    {isLinked && (
                      <StatusPill tone="emerald" size="xs">
                        Connected
                      </StatusPill>
                    )}
                    {isLastUsed && (
                      <StatusPill tone="indigo" size="xs">
                        Last used
                      </StatusPill>
                    )}
                  </div>
                  {isLinked ? (
                    <AuthActionForm
                      accountId={cloud.accountId!}
                      provider={id}
                      action="unlink"
                      label="Unlink"
                      ariaLabel={`Unlink ${label}`}
                      disabled={cloud.busy || !canUnlink}
                      title={canUnlink ? `Unlink ${label}` : "Keep at least one sign-in method linked"}
                      onSubmit={(event) => guard(event, "unlink", id)}
                      className={`min-h-[34px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                    />
                  ) : (
                    <AuthActionForm
                      accountId={cloud.accountId!}
                      provider={id}
                      action="link"
                      label="Link"
                      ariaLabel={`Link ${label}`}
                      disabled={cloud.busy}
                      onSubmit={(event) => guard(event, "link", id)}
                      className={`min-h-[34px] sm:min-h-0 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Active sync conflicts */}
      {cloud.conflicts.length > 0 && (
        <div className="space-y-2" role="region" aria-label="Sync conflicts">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {cloud.conflicts.length} sync {cloud.conflicts.length === 1 ? "conflict" : "conflicts"} to review
            </span>
          </div>
          {cloud.conflicts.map((conflict) => (
            <ConflictCard key={conflict.id} conflict={conflict} busy={cloud.busy} onResolve={cloud.resolve} />
          ))}
        </div>
      )}

      {/* Per-run sync enrollment & backups */}
      <div className="space-y-2">
        <div>
          <h4 className="text-xs font-semibold text-slate-800">Runs &amp; Emulator Backups</h4>
          <p className="text-[11px] text-slate-500">
            Choose which Gen 1–7 runs sync across devices. Save backups are enabled separately per synced run—removing a
            backup never deletes its run.
          </p>
        </div>

        {runs.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
            No runs on this device yet.
          </p>
        ) : (
          <div className="space-y-2">
            {eligibleRuns.map(run => <RunBackupSettings key={run.id} run={run} cloud={cloud} />)}

            {ineligibleRuns.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                  <CloudOff className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <span>Local-only runs (Gen 8–9 not eligible for cloud sync)</span>
                </div>
                <ul className="space-y-1">
                  {ineligibleRuns.map((run) => (
                    <li key={run.id} className="flex items-center justify-between gap-2 text-xs text-slate-600">
                      <span className="truncate">
                        {run.name} <span className="text-[11px] text-slate-400">({titleCaseSlug(run.gameId)})</span>
                      </span>
                      <StatusPill tone="slate" size="xs">
                        Local only
                      </StatusPill>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 7-day recovery */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-slate-800">Deleted Runs (7-Day Recovery)</h4>
            <p className="text-[11px] text-slate-500">
              Deleting a synced run hides it on all devices for 7 days and keeps its cloud backup recoverable together.
              Local emulator files are never deleted.
            </p>
          </div>
          {cloud.deleted.length > 0 && (
            <StatusPill tone="amber" size="xs">
              {cloud.deleted.length}
            </StatusPill>
          )}
        </div>
        <RecoveryList deleted={cloud.deleted} busy={cloud.busy} onRestore={cloud.restore} onPurge={cloud.purge} />
      </div>

      <AccountDataControls verify={verify} />
      {dialog}
    </section>
  );
}

/**
 * Compact sign-in and 7-day recovery access strip for NewRunModal.
 * Intended to be rendered in ModalShell's `subHeader` (outside the run-creation <form>)
 * so same-origin auth POST forms are never nested inside another <form>.
 */
export function NewRunCloudAccess(): ReactElement | null {
  const cloud = useCloud();
  if (!isCloudUiEnabled() || !cloud) return null;
  return <NewRunCloudAccessBody cloud={cloud} />;
}

function NewRunCloudAccessBody({ cloud }: { cloud: CloudState }): ReactElement {
  const [showRecovery, setShowRecovery] = useState(false);
  const localTestLogin = isLocalTestLoginEnabled();

  if (!cloud.accountId) {
    if (localTestLogin) {
      return (
        <div className="border-b border-amber-200/80 bg-amber-50/60 px-4 py-2.5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-800">
                <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--ce-accent)]" aria-hidden="true" />
                <span className="font-semibold">Local test sign-in</span>
                <StatusPill tone="amber" size="xs">
                  Local test account
                </StatusPill>
              </div>
              <p className="text-[11px] text-amber-900">
                Disposable local shared test account — use the PIN printed by{" "}
                <code className="rounded bg-amber-100/80 px-1 py-0.5 font-mono text-[10px] text-slate-800">
                  bun run dev:cloud
                </code>
                .
              </p>
            </div>
            <LocalTestLoginForm id="new-run-local-login-code" disabled={cloud.busy} compact />
          </div>
        </div>
      );
    }

    const providers = visibleProviders();
    const remembered = lastProvider();
    const lastUsedProvider = providers.find((p) => p.id === remembered) ?? null;

    return (
      <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-3 sm:px-6">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-700">
              <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--ce-accent)]" aria-hidden="true" />
              <span>Sign in to load your synced runs.</span>
              <BetaLabel />
            </div>
            {lastUsedProvider && (
              <StatusPill tone="slate" size="xs">
                Last used: {lastUsedProvider.label}
              </StatusPill>
            )}
          </div>
          <div
            role="group"
            aria-label="Sign-in providers"
            className="grid grid-cols-1 gap-2 sm:grid-flow-col sm:auto-cols-fr"
          >
            {providers.map(({ id, label }) => (
              <ProviderSignInForm
                key={id}
                provider={id}
                label={label}
                action={authFormAction(id, "login")}
                disabled={cloud.busy}
              />
            ))}
          </div>
          {providers.length > 1 && <p className="text-[11px] text-slate-600">Use your usual sign-in method to access the same account.</p>}
        </div>
      </div>
    );
  }

  const badge = getAccountStatusBadge(cloud.status, cloud.busy, cloud.conflicts.length);

  return (
    <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-2.5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
          <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--ce-accent)]" aria-hidden="true" />
          <span className="font-medium text-slate-800">Cloud Sync</span>
          <BetaLabel />
          {localTestLogin && (
            <StatusPill tone="amber" size="xs">
              Local test account
            </StatusPill>
          )}
          <StatusPill tone={badge.tone} size="xs">
            {badge.label}
          </StatusPill>
          {cloud.conflicts.length > 0 && (
            <StatusPill tone="amber" size="xs">
              {cloud.conflicts.length} {cloud.conflicts.length === 1 ? "conflict" : "conflicts"}
            </StatusPill>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={cloud.busy}
            onClick={cloud.refresh}
            className={`inline-flex min-h-[32px] sm:min-h-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
          >
            <RefreshCw className={`h-3 w-3 ${cloud.busy ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Sync</span>
          </button>
          <button
            type="button"
            aria-expanded={showRecovery}
            onClick={() => setShowRecovery((prev) => !prev)}
            className={`inline-flex min-h-[32px] sm:min-h-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${FOCUS_RING} ${
              cloud.deleted.length > 0
                ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Recover deleted ({cloud.deleted.length})</span>
            {showRecovery ? (
              <ChevronUp className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {localTestLogin && (
        <p className="mt-1 text-[11px] text-amber-800">
          Signed in to the disposable local shared test account.
        </p>
      )}

      {showRecovery && (
        <div className="mt-2.5 max-h-56 overflow-y-auto pr-0.5">
          <RecoveryList
            deleted={cloud.deleted}
            busy={cloud.busy}
            onRestore={cloud.restore}
            onPurge={cloud.purge}
            compact
          />
        </div>
      )}
    </div>
  );
}

/**
 * Global cloud prompts mounted by parent (App):
 * - First sign-in eligible run selector (explicit per-run opt-in, unchecked by default)
 * - New-run opt-in reminder ("Local only" / "Enable sync" + "Don't show again")
 * - Conflict resolution modal (with minimize pill so player can inspect tracker first)
 */
export function CloudPrompts(): ReactElement | null {
  const cloud = useCloud();
  if (!isCloudUiEnabled() || !cloud || !cloud.accountId) return null;
  return <CloudPromptsBody cloud={cloud} />;
}

function CloudPromptsBody({ cloud }: { cloud: CloudState }): ReactElement | null {
  const [selectionState, setSelectionState] = useState<{ key: string; ids: Set<string> }>({
    key: "",
    ids: new Set(),
  });
  const [suppressState, setSuppressState] = useState<{ key: string; value: boolean }>({
    key: "",
    value: false,
  });
  const [minimizedConflictKey, setMinimizedConflictKey] = useState<string | null>(null);
  const backupsEnabled = isBackupsEnabled();

  const eligiblePromptRuns = useMemo(
    () => (cloud.prompt ?? []).filter((r) => isSyncEligible(r.gameId)),
    [cloud.prompt],
  );
  const promptKey = useMemo(
    () => `${cloud.first ? "first" : "new"}:${eligiblePromptRuns.map((r) => r.id).join("|")}`,
    [cloud.first, eligiblePromptRuns],
  );
  const conflictKey = useMemo(
    () => cloud.conflicts.map((c) => c.id).join("|"),
    [cloud.conflicts],
  );

  const [backupIds, setBackupIds] = useState<string[] | null>(null);
  if (backupIds) return <BackupSettingsDrawer runIds={backupIds} onClose={() => setBackupIds(null)} />;
  const openBackups = () => setBackupIds(eligiblePromptRuns.map(run => run.id));

  // 1. First sign-in selector or new-run opt-in reminder
  if (eligiblePromptRuns.length > 0) {
    if (cloud.first) {
      const selectedIds =
        selectionState.key === promptKey
          ? selectionState.ids
          : new Set<string>();

      const setSelected = (next: Set<string>): void => {
        setSelectionState({ key: promptKey, ids: next });
      };

      const toggleRun = (id: string): void => {
        const next = new Set(selectedIds);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setSelected(next);
      };

      const handleConfirm = (): void => {
        if (selectedIds.size === 0) {
          cloud.dismiss(false);
          return;
        }
        cloud.enable(Array.from(selectedIds));
      };

      return (
        <ModalShell
          isOpen
          onClose={() => cloud.dismiss(false)}
          maxWidthClass="max-w-lg"
          titleId="cloud-first-signin-title"
          title="Choose runs to sync"
          subtitle="Runs stay local until you opt them in. Check any Gen 1–7 runs you want to sync across devices."
          closeLabel="Local only"
          footer={
            <>
              <button
                type="button"
                onClick={() => cloud.dismiss(false)}
                className={`min-h-[38px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
              >
                Local only
              </button>
              <button
                type="button"
                disabled={cloud.busy || selectedIds.size === 0}
                onClick={handleConfirm}
                className={`min-h-[38px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
              >
                Sync selected ({selectedIds.size})
              </button>
            </>
          }
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700">
                Eligible Gen 1–7 local runs ({eligiblePromptRuns.length})
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSelected(new Set(eligiblePromptRuns.map((r) => r.id)))}
                  className="font-medium text-indigo-700 hover:text-indigo-900 cursor-pointer"
                >
                  Select all
                </button>
                <span className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Deselect all
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {eligiblePromptRuns.map((run) => {
                const checked = selectedIds.has(run.id);
                return (
                  <label
                    key={run.id}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 transition ${
                      checked
                        ? "border-indigo-200 bg-indigo-50/50"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRun(run.id)}
                        className="h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-slate-900">{run.name}</span>
                        <span className="block text-[11px] text-slate-500">{titleCaseSlug(run.gameId)}</span>
                      </span>
                    </span>
                    <StatusPill tone={checked ? "indigo" : "neutral"} size="xs">
                      {checked ? "Will sync" : "Local only"}
                    </StatusPill>
                  </label>
                );
              })}
            </div>

            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] leading-relaxed text-slate-600">
              <p>
                <strong className="font-semibold text-slate-800">Local by default:</strong> Unchecked runs stay on this
                device only. Change sync for each run in Account → Manage account.
              </p>
              {backupsEnabled && (
                <p>
                  <strong className="font-semibold text-slate-800">Optional save backups:</strong> Emulator save file
                  backups are off by default and enabled separately per synced run (2 MiB allowance per account). Local
                  emulator files are never modified or deleted. {backupReminder}
                </p>
              )}
              <p>
                <strong className="font-semibold text-slate-800">7-day recovery:</strong> Deleted synced runs remain
                recoverable for 7 days in Account → Manage account.
              </p>
            </div>
            <BackupNotice onOpen={openBackups} />
          </div>
        </ModalShell>
      );
    }

    // New-run opt-in reminder
    const dontShowAgain = suppressState.key === promptKey ? suppressState.value : false;
    const setDontShowAgain = (value: boolean): void => {
      setSuppressState({ key: promptKey, value });
    };

    const handleEnableNewRuns = (): void => {
      cloud.enable(eligiblePromptRuns.map((r) => r.id));
      if (dontShowAgain) {
        cloud.dismiss(true);
      }
    };

    return (
      <ModalShell
        isOpen
        onClose={() => cloud.dismiss(dontShowAgain)}
        maxWidthClass="max-w-md"
        titleId="cloud-new-run-prompt-title"
        title="Enable cloud sync for this run?"
        subtitle="New runs start local even while signed in."
        closeLabel="Local only"
        footer={
          <>
            <button
              type="button"
              onClick={() => cloud.dismiss(dontShowAgain)}
              className={`min-h-[38px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
            >
              Local only
            </button>
            <button
              type="button"
              disabled={cloud.busy}
              onClick={handleEnableNewRuns}
              className={`min-h-[38px] sm:min-h-0 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Enable sync
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            {eligiblePromptRuns.map((run) => (
              <div
                key={run.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
              >
                <span className="truncate text-xs font-semibold text-slate-900">{run.name}</span>
                <span className="shrink-0 text-[11px] text-slate-500">{titleCaseSlug(run.gameId)}</span>
              </div>
            ))}
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Syncing keeps tracker progress updated across your devices. Save file backups are off by default.
          </p>
          <BackupNotice onOpen={openBackups} />

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-indigo-700 focus:ring-indigo-500"
            />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-slate-900">Don&apos;t show again</span>
              <span className="block text-[11px] text-slate-500">
                Future new runs will stay local. Enable sync anytime in Account → Manage account.
              </span>
            </span>
          </label>
        </div>
      </ModalShell>
    );
  }

  // 2. Conflict resolution prompt
  if (cloud.conflicts.length > 0) {
    const activeConflict = cloud.conflicts[0];
    const isMinimized = minimizedConflictKey === conflictKey;

    if (isMinimized) {
      return (
        <div className="fixed right-4 bottom-[calc(var(--ce-mobile-bottom-offset,4.75rem)+env(safe-area-inset-bottom))] z-[54] md:bottom-4">
          <button
            type="button"
            onClick={() => setMinimizedConflictKey(null)}
            className={`inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 shadow-lg transition hover:bg-amber-100 cursor-pointer ${FOCUS_RING}`}
          >
            <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
            <span>
              Review sync {cloud.conflicts.length === 1 ? "conflict" : `conflicts (${cloud.conflicts.length})`}
            </span>
          </button>
        </div>
      );
    }

    return (
      <ModalShell
        isOpen
        onClose={() => setMinimizedConflictKey(conflictKey)}
        maxWidthClass="max-w-xl"
        titleId="cloud-conflict-modal-title"
        eyebrow={
          cloud.conflicts.length > 1 ? `Conflict 1 of ${cloud.conflicts.length}` : "Cloud Sync Conflict"
        }
        title="Review conflicting run changes"
        subtitle="Tracker data and cloud backups stay unchanged until you pick an option."
        closeLabel="Decide later"
        footer={
          <button
            type="button"
            onClick={() => setMinimizedConflictKey(conflictKey)}
            className={`min-h-[38px] sm:min-h-0 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
          >
            Decide later
          </button>
        }
      >
        <ConflictCard conflict={activeConflict} busy={cloud.busy} onResolve={cloud.resolve} />
      </ModalShell>
    );
  }

  return null;
}
