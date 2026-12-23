import { createElement, type FormEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameCatalogEntry } from "../types/bundle";
import type { RunState } from "../types/run";
import { CloudContext, type CloudState } from "./context";

const mockRuns: RunState[] = [];
const mockGuard = vi.fn((_event: FormEvent<HTMLFormElement>, _action: "link" | "unlink", _provider: string) => {});
const mockUseReauthentication = vi.fn(() => ({
  guard: mockGuard,
  dialog: createElement("div", { "data-testid": "reauth-dialog" }, "ReauthDialog"),
}));

vi.mock("../state/runStore", () => ({
  useRunStore: () => ({ runs: mockRuns }),
}));

vi.mock("./AccountActions", () => ({
  AccountDataControls: () => createElement("div", { "data-testid": "account-data-controls" }, "AccountDataControls"),
  useReauthentication: () => mockUseReauthentication(),
}));

vi.mock("./BackupControls", () => ({
  BackupControls: ({ accountId, run, initiallyOpen }: { accountId: string; run: RunState; initiallyOpen?: boolean }) =>
    createElement("div", { "data-open": initiallyOpen, "data-testid": `backup-controls:${accountId}:${run.id}` }, `BackupControls(${run.id})`),
}));

import { BackupNotice } from "./BackupNotice";
import { NewRunModal } from "../components/NewRunModal";
import {
  BackupSettingsDrawer,
  CloudPanel,
  CloudPrompts,
  NewRunCloudAccess,
  authFormAction,
  describeRunDifferences,
  formatRecoveryExpiry,
} from "./CloudPanel";
import { ProviderLogo, lastProvider, rememberProvider } from "./ProviderBrand";

function makeRun(overrides: Partial<RunState> = {}): RunState {
  return {
    id: "run-1",
    name: "Platinum Run 1",
    gameId: "platinum",
    createdAt: "2026-01-01T00:00:00.000Z",
    rules: ["first-encounter"],
    encounters: {
      "route-201": {
        locationId: "route-201",
        outcome: "caught",
        pokemonSlug: "starly",
        nickname: "Birb",
        level: 5,
        status: "party",
        deathNote: "",
        caughtAt: "2026-01-01T00:10:00.000Z",
      },
    },
    beatenTrainers: {
      roark: { beaten: true },
    },
    ...overrides,
  };
}

function makeCloud(overrides: Partial<CloudState> = {}): CloudState {
  return {
    accountId: null,
    providers: [],
    status: "Local only",
    busy: false,
    enrolled: [],
    deleted: [],
    conflicts: [],
    enable: vi.fn(),
    disable: vi.fn(),
    resolve: vi.fn(),
    restore: vi.fn(),
    purge: vi.fn(),
    refresh: vi.fn(),
    logout: vi.fn(),
    prompt: null,
    dismiss: vi.fn(),
    first: false,
    ...overrides,
  };
}

function renderWithCloud(node: ReturnType<typeof createElement>, cloud: CloudState | undefined): string {
  return renderToStaticMarkup(createElement(CloudContext.Provider, { value: cloud }, node));
}

describe("CloudPanel helpers", () => {
  it("builds same-origin auth form actions for all providers and verbs", () => {
    expect(authFormAction("google", "login")).toBe("/api/auth/google/login");
    expect(authFormAction("github", "link")).toBe("/api/auth/github/link");
    expect(authFormAction("discord", "unlink")).toBe("/api/auth/discord/unlink");
  });

  it("formats 7-day recovery expiry for ms, unix seconds, expired, and null", () => {
    const now = Date.UTC(2026, 6, 10, 12, 0, 0);
    const twoDaysAgoMs = now - 2 * 24 * 60 * 60 * 1000;
    expect(formatRecoveryExpiry(twoDaysAgoMs, now)).toMatchObject({ label: "Expires in 5d", expired: false });

    const sixDaysAgoSec = Math.floor((now - (6 * 24 + 20) * 60 * 60 * 1000) / 1000);
    expect(formatRecoveryExpiry(sixDaysAgoSec, now)).toMatchObject({ label: "Expires in 4h", expired: false });

    const eightDaysAgoMs = now - 8 * 24 * 60 * 60 * 1000;
    expect(formatRecoveryExpiry(eightDaysAgoMs, now)).toMatchObject({ label: "Expired", expired: true });

    expect(formatRecoveryExpiry(null, now)).toEqual({
      label: "7-day recovery window",
      exact: null,
      expired: false,
    });
  });

  it("describes meaningful differences between conflicting run snapshots", () => {
    const local = makeRun({ name: "Platinum Local" });
    const remote = makeRun({
      name: "Platinum Cloud",
      encounters: {
        "route-201": {
          ...local.encounters["route-201"],
          nickname: "Sky",
          level: 14,
        },
        "route-202": {
          locationId: "route-202",
          outcome: "caught",
          pokemonSlug: "shinx",
          nickname: "Spark",
          level: 4,
          status: "box",
          deathNote: "",
          caughtAt: "2026-01-01T00:20:00.000Z",
        },
      },
      beatenTrainers: { roark: { beaten: true }, gardenia: { beaten: true } },
    });

    const diffs = describeRunDifferences(local, remote);
    expect(diffs.some((d) => d.includes("Platinum Local") && d.includes("Platinum Cloud"))).toBe(true);
    expect(diffs.some((d) => d.includes("Birb") && d.includes("Sky"))).toBe(true);
    expect(diffs.some((d) => d.includes("Spark") && d.includes("only in cloud"))).toBe(true);
    expect(diffs.some((d) => d.includes("1 trainer victory marked beaten only in cloud"))).toBe(true);
  });
});

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("ProviderBrand helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders local official SVG marks for Google, Discord, and GitHub and null for unknown providers", () => {
    for (const provider of ["google", "Discord", "GITHUB"]) {
      const html = renderToStaticMarkup(createElement(ProviderLogo, { provider }));
      expect(html).toContain("<svg");
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain(`data-provider="${provider.toLowerCase()}"`);
      expect(html).not.toContain("<img");
      expect(html).not.toContain("http");
    }
    expect(renderToStaticMarkup(createElement(ProviderLogo, { provider: "unknown" }))).toBe("");
  });

  it("remembers and reads the last provider safely across normal, invalid, missing, and throwing storage", () => {
    const storage = makeMemoryStorage();
    vi.stubGlobal("localStorage", storage);

    expect(lastProvider()).toBeNull();
    rememberProvider("GitHub");
    expect(lastProvider()).toBe("github");
    rememberProvider("invalid-provider");
    expect(lastProvider()).toBe("github");
    rememberProvider("  discord ");
    expect(lastProvider()).toBe("discord");

    // Missing localStorage
    vi.stubGlobal("localStorage", undefined);
    expect(() => rememberProvider("google")).not.toThrow();
    expect(lastProvider()).toBeNull();

    // Throwing localStorage
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    });
    expect(() => rememberProvider("google")).not.toThrow();
    expect(lastProvider()).toBeNull();
  });
});

describe("CloudPanel, CloudPrompts, and NewRunCloudAccess", () => {
  beforeEach(() => {
    mockRuns.length = 0;
    mockGuard.mockClear();
    mockUseReauthentication.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("renders nothing when VITE_CLOUD_ENABLED is not 'true' or context is undefined", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "false");
    const cloud = makeCloud({ accountId: "acct-1", providers: ["google"] });
    expect(renderWithCloud(createElement(CloudPanel), cloud)).toBe("");
    expect(renderWithCloud(createElement(CloudPrompts), cloud)).toBe("");
    expect(renderWithCloud(createElement(NewRunCloudAccess), cloud)).toBe("");

    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    expect(renderWithCloud(createElement(CloudPanel), undefined)).toBe("");
    expect(renderWithCloud(createElement(CloudPrompts), undefined)).toBe("");
    expect(renderWithCloud(createElement(NewRunCloudAccess), undefined)).toBe("");
  });

  it("offers only configured login and linking methods during a GitHub rollout", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubEnv("VITE_AUTH_PROVIDERS", "github");
    for (const component of [CloudPanel, NewRunCloudAccess]) {
      const html = renderWithCloud(createElement(component), makeCloud());
      expect(html).toContain('/api/auth/github/login');
      expect(html).not.toMatch(/auth\/(google|discord)\//);
    }
    const linked = renderWithCloud(createElement(CloudPanel), makeCloud({ accountId: "acct", providers: ["github"] }));
    expect(linked).not.toMatch(/auth\/(google|discord)\//);
  });

  it("renders equal-prominence branded SVG login POST forms for Google, Discord, and GitHub when signed out", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    const cloud = makeCloud({ accountId: null });

    const panelHtml = renderWithCloud(createElement(CloudPanel), cloud);
    const newRunHtml = renderWithCloud(createElement(NewRunCloudAccess), cloud);

    for (const html of [panelHtml, newRunHtml]) {
      expect(html).not.toContain(">Beta<");
      expect(html).toContain('role="group" aria-label="Sign-in providers"');
      expect(html).toContain('action="/api/auth/google/login" method="post"');
      expect(html).toContain('action="/api/auth/discord/login" method="post"');
      expect(html).toContain('action="/api/auth/github/login" method="post"');
      expect(html).toContain("Continue with Google");
      expect(html).toContain("Continue with Discord");
      expect(html).toContain("Continue with GitHub");
      expect(html).toContain('data-provider="google"');
      expect(html).toContain('data-provider="discord"');
      expect(html).toContain('data-provider="github"');
      expect(html.match(/min-h-\[42px\]/g)?.length).toBe(3);
      expect(html).not.toContain("<img");
    }

    expect(panelHtml).toContain("signing in with an unlinked provider creates a separate account");
    expect(panelHtml).not.toContain('data-testid="account-data-controls"');
    expect(panelHtml).not.toContain('data-testid="reauth-dialog"');
    expect(mockUseReauthentication).not.toHaveBeenCalled();

    expect(renderWithCloud(createElement(CloudPrompts), cloud)).toBe("");
  });

  it("shows last-used hint on signed-out sign-in forms only when remembered provider is visible", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubGlobal("localStorage", makeMemoryStorage());
    rememberProvider("discord");

    const cloud = makeCloud({ accountId: null });
    expect(renderWithCloud(createElement(CloudPanel), cloud)).toContain("Last used: Discord");
    expect(renderWithCloud(createElement(NewRunCloudAccess), cloud)).toContain("Last used: Discord");

    vi.stubEnv("VITE_AUTH_PROVIDERS", "github");
    expect(renderWithCloud(createElement(CloudPanel), cloud)).not.toContain("Last used: Discord");
    expect(renderWithCloud(createElement(NewRunCloudAccess), cloud)).not.toContain("Last used: Discord");
  });

  it("renders enrolled runs with BackupControls, filters ineligible Gen 8-9 runs, shows linked method rows, AccountDataControls, and mounts reauth dialog once", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubGlobal("localStorage", makeMemoryStorage());
    rememberProvider("google");
    const enrolledRun = makeRun({ id: "run-plat", name: "Platinum Synced", gameId: "platinum" });
    const romHackRun = makeRun({ id: "run-rr", name: "Radical Red Local", gameId: "radical-red" });
    const gen9Run = makeRun({ id: "run-sv", name: "Scarlet Local", gameId: "scarlet" });
    mockRuns.push(enrolledRun, romHackRun, gen9Run);

    const cloud = makeCloud({
      accountId: "acct-42",
      providers: ["google"],
      status: "Synced",
      enrolled: ["run-plat"],
      deleted: [{ id: "run-old", deletedAt: Date.now() - 24 * 60 * 60 * 1000 }],
    });

    const html = renderWithCloud(createElement(CloudPanel), cloud);
    expect(html).not.toContain(">Beta<");
    const headings = Array.from(html.matchAll(/<h4[^>]*>(.*?)<\/h4>/g), match => match[1]);
    expect(headings.slice(0, 3)).toEqual([
      "Linked Sign-In Methods",
      "Runs &amp; Emulator Backups",
      "Deleted Runs (7-Day Recovery)",
    ]);
    expect(html).toContain("Platinum Synced");
    expect(html).toContain('data-testid="backup-controls:acct-42:run-plat"');
    expect(html).toContain("Radical Red Local");
    expect(html).toContain('aria-label="Enable cloud sync for Radical Red Local"');
    expect(html).not.toContain('data-testid="backup-controls:acct-42:run-rr"');
    expect(html).toContain("Scarlet Local");
    expect(html).toContain("Gen 8–9 not eligible for cloud sync");
    expect(html).not.toContain('aria-label="Enable cloud sync for Scarlet Local"');
    expect(html).not.toContain('data-testid="backup-controls:acct-42:run-sv"');

    // Linked method rows: official logos, Connected + Last used badges, separate-account warning, Link/Unlink forms
    expect(html).toContain('data-provider="google"');
    expect(html).toContain('data-provider="discord"');
    expect(html).toContain('data-provider="github"');
    expect(html).toContain("Connected");
    expect(html).toContain("Last used");
    expect(html).toContain("Signing in with an unlinked provider creates a separate account");

    // Only one linked provider -> unlink button disabled; others offer link
    expect(html).toMatch(/action="\/api\/auth\/google\/unlink"[^>]*><button[^>]*disabled=""[^>]*>Unlink<\/button>/);
    expect(html).toMatch(/action="\/api\/auth\/discord\/link"[^>]*><button[^>]*aria-label="Link Discord"[^>]*>Link<\/button>/);
    expect(html).toMatch(/action="\/api\/auth\/github\/link"[^>]*><button[^>]*aria-label="Link GitHub"[^>]*>Link<\/button>/);

    expect(html.match(/name="accountId" value="acct-42"/g)).toHaveLength(3);

    // 7-day recovery entry
    expect(html).toContain("run-old");
    expect(html).toContain("Restore");
    expect(html).toContain("Delete permanently");

    // AccountDataControls rendered and reauth dialog mounted once
    expect(html).toContain('data-testid="account-data-controls"');
    expect(html.match(/data-testid="reauth-dialog"/g)?.length).toBe(1);
    expect(mockUseReauthentication).toHaveBeenCalledTimes(1);
  });

  it("does not show Last used badge on an unlinked provider row", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubGlobal("localStorage", makeMemoryStorage());
    rememberProvider("discord");

    const cloud = makeCloud({
      accountId: "acct-42",
      providers: ["google"],
      status: "Synced",
    });

    const html = renderWithCloud(createElement(CloudPanel), cloud);
    expect(html).toContain("Connected");
    expect(html).not.toContain("Last used");
  });

  it("enables unlink when multiple providers are linked", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    const cloud = makeCloud({
      accountId: "acct-42",
      providers: ["google", "github"],
      status: "Synced",
    });

    const html = renderWithCloud(createElement(CloudPanel), cloud);
    expect(html).toContain('action="/api/auth/google/unlink"');
    expect(html).toContain('action="/api/auth/github/unlink"');
    expect(html).not.toMatch(/action="\/api\/auth\/google\/unlink"[^>]*><button[^>]*disabled=""/);
  });

  it("renders first sign-in onboarding with unchecked explicit per-run opt-in, Local only, recovery, and flag-gated backup quota", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubEnv("VITE_BACKUPS_ENABLED", "false");
    const eligible = makeRun({ id: "run-1", name: "FireRed Run", gameId: "firered" });
    const ineligible = makeRun({ id: "run-2", name: "Violet Run", gameId: "violet" });
    const cloud = makeCloud({
      accountId: "acct-1",
      providers: ["google"],
      first: true,
      prompt: [eligible, ineligible],
    });

    const withoutBackups = renderWithCloud(createElement(CloudPrompts), cloud);
    expect(withoutBackups).toContain("Choose runs to sync");
    expect(withoutBackups).toContain("FireRed Run");
    expect(withoutBackups).not.toContain("Violet Run");
    expect(withoutBackups).not.toContain('checked=""');
    expect(withoutBackups).toContain("Local only");
    expect(withoutBackups).toMatch(/<button[^>]*disabled=""[^>]*>Sync selected \(0\)<\/button>/);
    expect(withoutBackups).toContain("7-day recovery");
    expect(withoutBackups).not.toContain("2 MiB allowance per account");

    vi.stubEnv("VITE_BACKUPS_ENABLED", "true");
    const withBackups = renderWithCloud(createElement(CloudPrompts), cloud);
    expect(withBackups).not.toContain('checked=""');
    expect(withBackups).toContain("2 MiB allowance per account");
    expect(withBackups).toContain("7-day recovery");
    expect(withBackups).toContain("Synced saves can be backed up to the cloud with your permission.");
  });

  it("targets the requested run and opens backup controls only after sync enrollment", () => {
    const run = makeRun({ id: "target", name: "Active Platinum" });
    mockRuns.push(makeRun({ id: "other", name: "Other Platinum" }), run);
    const drawer = createElement(BackupSettingsDrawer, { runIds: [run.id], onClose: vi.fn() });
    const cloud = makeCloud({ accountId: "acct-1", enrolled: ["other"] });
    const local = renderWithCloud(drawer, cloud);
    expect(local).toContain("Enable cloud sync for Active Platinum");
    expect(local).not.toContain("Other Platinum");
    expect(local).not.toContain("backup-controls:");
    const synced = renderWithCloud(drawer, { ...cloud, enrolled: ["other", run.id] });
    expect(synced).toContain('data-testid="backup-controls:acct-1:target"');
    expect(synced).toContain('data-open="true"');
    expect(synced).not.toContain("Other Platinum");
    expect(cloud.enable).not.toHaveBeenCalled();
  });

  it("explains separate backup consent only when available and not already enabled", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubEnv("VITE_BACKUPS_ENABLED", "true");
    const run = makeRun();
    const cloud = makeCloud({ accountId: "acct-1", prompt: [run] });
    const notice = createElement(BackupNotice, { onOpen: vi.fn(), run });
    for (const first of [true, false]) {
      const html = renderWithCloud(createElement(CloudPrompts), { ...cloud, first });
      expect(html).toContain("Synced saves can be backed up to the cloud with your permission.");
      expect(html).toContain("Runs &amp; Emulator Backups");
      expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>Runs &amp; Emulator Backups<\/button>/);
    }
    expect(renderWithCloud(notice, { ...cloud, enrolled: [] })).toContain("Enable this option");
    expect(renderWithCloud(notice, { ...cloud, accountId: null })).toBe("");
    expect(renderWithCloud(createElement(BackupNotice, { onOpen: vi.fn(), run: makeRun({ gameId: "sword" }) }), cloud)).toBe("");
    vi.stubGlobal("localStorage", { getItem: () => "0" });
    try {
      expect(renderWithCloud(notice, { ...cloud, enrolled: [run.id] })).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
    vi.stubEnv("VITE_BACKUPS_ENABLED", "false");
    expect(renderWithCloud(notice, { ...cloud, enrolled: [] })).toBe("");
  });

  it("renders new-run opt-in reminder with Local only, Enable sync, and Don't show again", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    const newRun = makeRun({ id: "run-new", name: "HeartGold Run", gameId: "heartgold" });
    const cloud = makeCloud({
      accountId: "acct-1",
      providers: ["discord"],
      first: false,
      prompt: [newRun],
    });

    const html = renderWithCloud(createElement(CloudPrompts), cloud);
    expect(html).toContain("Enable cloud sync for this run?");
    expect(html).toContain("HeartGold Run");
    expect(html).toContain("Local only");
    expect(html).toContain("Enable sync");
    expect(html).toContain("Don&#x27;t show again");
  });

  it("renders conflict modal with differences and resolution options, including remote deletion case", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    const local = makeRun({ id: "run-c", name: "Emerald Local" });
    const remote = makeRun({ id: "run-c", name: "Emerald Cloud" });

    const bothHtml = renderWithCloud(
      createElement(CloudPrompts),
      makeCloud({
        accountId: "acct-1",
        providers: ["google"],
        status: "Review changes",
        conflicts: [{ id: "run-c", local, remote }],
      }),
    );
    expect(bothHtml).toContain("Review conflicting run changes");
    expect(bothHtml).toContain("Emerald Local");
    expect(bothHtml).toContain("Emerald Cloud");
    expect(bothHtml).toContain("Keep this device");
    expect(bothHtml).toContain("Use cloud version");
    expect(bothHtml).toContain("Keep both as separate run");

    const deletedHtml = renderWithCloud(
      createElement(CloudPrompts),
      makeCloud({
        accountId: "acct-1",
        providers: ["google"],
        status: "Review changes",
        conflicts: [{ id: "run-c", local, remote: null }],
      }),
    );
    expect(deletedHtml).toContain("deleted or expired in the cloud");
    expect(deletedHtml).toContain("Save as separate run");
    expect(deletedHtml).toContain("Accept deletion");
  });

  it("renders recovery access in NewRunCloudAccess when signed in", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    const cloud = makeCloud({
      accountId: "acct-1",
      providers: ["github"],
      status: "Synced",
      deleted: [{ id: "run-deleted-1", deletedAt: Date.now() }],
    });

    const html = renderWithCloud(createElement(NewRunCloudAccess), cloud);
    expect(html).toContain("Cloud Sync");
    expect(html).toContain("Recover deleted (1)");
  });

  it("mounts NewRunCloudAccess outside NewRunModal's run-creation form and gates it behind VITE_CLOUD_ENABLED", () => {
    const sampleCatalog: GameCatalogEntry[] = [
      {
        id: "platinum",
        bundle_file: "platinum.json",
        name: "Pokémon Platinum",
        generation: 4,
        mechanics_generation: 4,
        region: "sinnoh",
        extends: null,
      },
    ];
    const modalProps = {
      isOpen: true,
      catalog: sampleCatalog,
      existingRuns: [],
      canClose: false,
      onCreateRun: vi.fn(),
      onImportRunFile: vi.fn(),
      onClose: vi.fn(),
    };

    vi.stubEnv("VITE_CLOUD_ENABLED", "false");
    const disabledHtml = renderWithCloud(createElement(NewRunModal, modalProps), makeCloud({ accountId: null }));
    expect(disabledHtml).not.toContain("/api/auth/google/login");

    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    const enabledHtml = renderWithCloud(createElement(NewRunModal, modalProps), makeCloud({ accountId: null }));
    const authFormIdx = enabledHtml.indexOf('action="/api/auth/google/login"');
    const createFormIdx = enabledHtml.indexOf('<form id="new-run-form"');
    expect(authFormIdx).toBeGreaterThan(-1);
    expect(createFormIdx).toBeGreaterThan(authFormIdx);
    expect(enabledHtml.slice(0, createFormIdx).match(/<\/form>/g)).toHaveLength(3);
    expect(enabledHtml).toContain('form="new-run-form"');
  });

  it("replaces OAuth forms with local test login POST form in both signed-out prompts when local test login is enabled in DEV", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_LOCAL_TEST_LOGIN", "true");
    const cloud = makeCloud({ accountId: null });

    for (const html of [
      renderWithCloud(createElement(CloudPanel), cloud),
      renderWithCloud(createElement(NewRunCloudAccess), cloud),
    ]) {
      expect(html).not.toContain("/api/auth/google/login");
      expect(html).not.toContain("/api/auth/discord/login");
      expect(html).not.toContain("/api/auth/github/login");
      expect(html).toContain('action="/api/local/login" method="post"');
      expect(html).toMatch(/<label[^>]*for="([^"]+)"[^>]*>[^<]+<\/label>/);
      const labelFor = html.match(/<label[^>]*for="([^"]+)"/)?.[1];
      expect(labelFor).toBeTruthy();
      expect(html).toContain(`id="${labelFor}"`);
      expect(html).toMatch(/<input[^>]*type="password"[^>]*name="code"|<input[^>]*name="code"[^>]*type="password"/);
      expect(html).toContain('type="submit"');
      expect(html).toMatch(/inputmode="numeric"/i);
      expect(html).toMatch(/maxlength="4"/i);
      expect(html).toContain('pattern="[0-9]{4}"');
      expect(html).toContain("bun run dev:cloud");
      expect(html).toMatch(/disposable local shared test account/i);
    }
  });

  it("hides provider management and indicates disposable local shared test account when signed in during local test mode", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_LOCAL_TEST_LOGIN", "true");
    const cloud = makeCloud({
      accountId: "local-test-acct",
      providers: ["google"],
      status: "Synced",
      deleted: [{ id: "run-del", deletedAt: Date.now() }],
    });

    const panelHtml = renderWithCloud(createElement(CloudPanel), cloud);
    expect(panelHtml).toMatch(/disposable local shared test account/i);
    expect(panelHtml).not.toContain("Linked Sign-In Methods");
    expect(panelHtml).not.toContain("/api/auth/google/unlink");
    expect(panelHtml).not.toContain("/api/auth/discord/link");
    expect(panelHtml).not.toContain("/api/auth/github/link");
    expect(panelHtml).toContain("Sign out");
    expect(panelHtml).toContain("Deleted Runs (7-Day Recovery)");

    const newRunHtml = renderWithCloud(createElement(NewRunCloudAccess), cloud);
    expect(newRunHtml).toMatch(/disposable local shared test account/i);
    expect(newRunHtml).toContain("Recover deleted (1)");
  });

  it("gates local test login strictly behind DEV even when VITE_LOCAL_TEST_LOGIN is 'true'", () => {
    vi.stubEnv("VITE_CLOUD_ENABLED", "true");
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_LOCAL_TEST_LOGIN", "true");

    const signedOutPanel = renderWithCloud(createElement(CloudPanel), makeCloud({ accountId: null }));
    expect(signedOutPanel).not.toContain("/api/local/login");
    expect(signedOutPanel).toContain('action="/api/auth/google/login" method="post"');

    const signedOutNewRun = renderWithCloud(createElement(NewRunCloudAccess), makeCloud({ accountId: null }));
    expect(signedOutNewRun).not.toContain("/api/local/login");
    expect(signedOutNewRun).toContain('action="/api/auth/google/login" method="post"');

    const signedInPanel = renderWithCloud(
      createElement(CloudPanel),
      makeCloud({ accountId: "acct-1", providers: ["google"], status: "Synced" }),
    );
    expect(signedInPanel).toContain("Linked Sign-In Methods");
    expect(signedInPanel).not.toMatch(/disposable local shared test account/i);
  });
});
