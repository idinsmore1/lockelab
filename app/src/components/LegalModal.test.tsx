import { readFileSync } from "node:fs";
import { Footer } from "./Footer";
import { NewRunModal } from "./NewRunModal";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LegalModal } from "./LegalModal";

describe("Public legal pages", () => {
  it("explains optional sign-in, cloud storage, 7-day retention, and local emulator access", () => {
    const html = readFileSync(new URL("../../privacy.html", import.meta.url), "utf8");
    expect(html).toContain("<h1>Privacy Policy</h1>");
    expect(html).toContain("stable Google account identifier");
    // Optional sign-in, minimal scopes, strictly necessary cookies, no email merging
    expect(html).toContain("Sign-in is completely optional");
    expect(html).toContain("Google");
    expect(html).toContain("Discord");
    expect(html).toContain("GitHub");
    expect(html).toContain("HttpOnly");
    expect(html).toContain("openid");
    expect(html).toContain("identify");
    expect(html).toContain("never merged automatically by email");

    // Local browser storage & local emulator file guarantees
    expect(html).toContain("localStorage");
    expect(html).toContain("IndexedDB");
    expect(html).toContain("Local emulator save files");
    expect(html).toContain("never writes cloud updates automatically");
    expect(html).toContain("never deletes local emulator files");

    // Cloud sync, 2 MiB backup allowance, and 7-day recovery/retention
    expect(html).toContain("Cloudflare D1");
    expect(html).toContain("2 MiB per-account allowance");
    expect(html).toContain("7-day recovery window");
    expect(html).toContain("Signing out revokes your active server-side session");
  });

  it("links to both documents before and after creating a run", () => {
    const footer = renderToStaticMarkup(<Footer onOpenLegal={() => {}} />);
    const firstRun = renderToStaticMarkup(
      <NewRunModal isOpen canClose={false} catalog={[]} existingRuns={[]}
        onCreateRun={() => {}} onImportRunFile={() => {}} onClose={() => {}} />,
    );
    for (const html of [footer, firstRun]) {
      expect(html).toContain('href="/privacy"');
      expect(html).toContain('href="/terms"');
    }
    const terms = readFileSync(new URL("../../terms.html", import.meta.url), "utf8");
    expect(terms).toContain("<h1>Terms of Service</h1>");
    expect(terms).toContain('href="/privacy"');
  });

  it("assigns the swipe View Transition chrome class only to the default shell footer", () => {
    const shellFooter = renderToStaticMarkup(<Footer onOpenLegal={() => {}} />);
    const modalFooter = renderToStaticMarkup(
      <NewRunModal isOpen canClose={false} catalog={[]} existingRuns={[]}
        onCreateRun={() => {}} onImportRunFile={() => {}} onClose={() => {}} />,
    );
    expect(shellFooter).toContain("ce-chrome-footer");
    expect(modalFooter).not.toContain("ce-chrome-footer");
  });

  it("keeps credits, privacy, and terms accessible in the legal modal", () => {
    expect(renderToStaticMarkup(<LegalModal onClose={() => {}} />)).toContain("Credits &amp; Ownership");
    const privacyModal = renderToStaticMarkup(<LegalModal initialSection="privacy" onClose={() => {}} />);
    expect(privacyModal).toContain("Privacy Policy");
    expect(privacyModal).toContain("Sign-in is completely optional");
    expect(privacyModal).toContain('href="/privacy"');
    const termsModal = renderToStaticMarkup(<LegalModal initialSection="terms" onClose={() => {}} />);
    expect(termsModal).toContain("Terms of Service");
    expect(termsModal).toContain('href="/terms"');
  });
});
