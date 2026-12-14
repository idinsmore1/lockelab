import type { ReactElement } from "react";
import { FOCUS_RING } from "../components/ui";

export const AUTH_PROVIDERS = [
  { id: "google", label: "Google" },
  { id: "discord", label: "Discord" },
  { id: "github", label: "GitHub" },
] as const;

export type AuthProviderId = (typeof AUTH_PROVIDERS)[number]["id"];

const PROVIDER_IDS = new Set<string>(AUTH_PROVIDERS.map((p) => p.id));
const LAST_PROVIDER_STORAGE_KEY = "lockelab:cloud:last-provider";

function normalizeProvider(provider: string): AuthProviderId | null {
  const normalized = provider.trim().toLowerCase();
  return PROVIDER_IDS.has(normalized) ? (normalized as AuthProviderId) : null;
}

export function providerLabel(provider: string): string | null {
  const id = normalizeProvider(provider);
  return AUTH_PROVIDERS.find((p) => p.id === id)?.label ?? null;
}

export function lastProvider(): string | null {
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") {
      return null;
    }
    const stored = localStorage.getItem(LAST_PROVIDER_STORAGE_KEY);
    return stored ? normalizeProvider(stored) : null;
  } catch {
    return null;
  }
}

export function forgetProvider(): void {
  try { localStorage.removeItem(LAST_PROVIDER_STORAGE_KEY); }
  catch { /* Browser storage is optional. */ }
}

export function rememberProvider(provider: string): void {
  const normalized = normalizeProvider(provider);
  if (!normalized) return;
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.setItem !== "function") {
      return;
    }
    localStorage.setItem(LAST_PROVIDER_STORAGE_KEY, normalized);
  } catch {
    // Unavailable browser storage must never break sign-in flows.
  }
}

export function ProviderLogo({
  provider,
  className = "h-[18px] w-[18px] shrink-0",
  tone = "brand",
}: {
  provider: string;
  className?: string;
  tone?: "brand" | "inverse";
}): ReactElement | null {
  const id = normalizeProvider(provider);
  if (id === "google") {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        data-provider="google"
        className={className}
      >
        <path
          fill="#4285F4"
          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        />
        <path
          fill="#34A853"
          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        />
        <path
          fill="#FBBC05"
          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        />
        <path
          fill="#EA4335"
          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        />
      </svg>
    );
  }
  if (id === "discord") {
    return (
      <svg
        viewBox="0 0 127.14 96.36"
        aria-hidden="true"
        focusable="false"
        data-provider="discord"
        className={className}
      >
        <path
          fill={tone === "inverse" ? "#FFFFFF" : "#5865F2"}
          d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.79,32.65-1.71,56.6.54,80.21h0A105.73,105.73,0,0,0,32.71,96.36,77.7,77.7,0,0,0,39.6,85.25a68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1A105.25,105.25,0,0,0,126.6,80.22h0C129.24,52.84,122.09,29.11,107.7,8.07ZM42.45,65.69C36.18,65.69,31,60,31,53s5-12.74,11.43-12.74S54,46,53.89,53,48.84,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.25,60,73.25,53s5-12.74,11.44-12.74S96.23,46,96.12,53,91.08,65.69,84.69,65.69Z"
        />
      </svg>
    );
  }
  if (id === "github") {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        data-provider="github"
        className={className}
      >
        <path
          fill={tone === "inverse" ? "#FFFFFF" : "currentColor"}
          d="M12 0.297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
        />
      </svg>
    );
  }
  return null;
}

const PROVIDER_BUTTON_CLASSES: Record<AuthProviderId, { button: string; logoTone: "brand" | "inverse" }> = {
  google: {
    button: "border-[#dadce0] bg-[#ffffff] text-[#1f1f1f] hover:border-[#c6c9ce] hover:bg-[#f8f9fa]",
    logoTone: "brand",
  },
  discord: {
    button: "border-[#4752c4] bg-[#5865f2] text-[#ffffff] hover:bg-[#4752c4]",
    logoTone: "inverse",
  },
  github: {
    button: "border-[#3d444d] bg-[#24292f] text-[#ffffff] hover:bg-[#1b1f23]",
    logoTone: "inverse",
  },
};

export function ProviderSignInForm({
  provider,
  label,
  action,
  disabled = false,
}: {
  provider: AuthProviderId;
  label: string;
  action: string;
  disabled?: boolean;
}): ReactElement {
  const style = PROVIDER_BUTTON_CLASSES[provider];
  return (
    <form method="post" action={action} className="flex w-full">
      <button
        type="submit"
        disabled={disabled}
        className={`inline-flex min-h-[42px] w-full items-center justify-center gap-2.5 rounded-lg border px-3.5 py-2 text-xs font-semibold whitespace-nowrap shadow-2xs transition disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${style.button} ${FOCUS_RING}`}
      >
        <ProviderLogo provider={provider} tone={style.logoTone} className="h-[18px] w-[18px] shrink-0" />
        <span>Continue with {label}</span>
      </button>
    </form>
  );
}
