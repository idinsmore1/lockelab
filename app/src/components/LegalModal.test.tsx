import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LegalModal } from "./LegalModal";

describe("LegalModal privacy notice", () => {
  it("explains optional sign-in, cloud storage, 7-day retention, and local emulator access", () => {
    const html = renderToStaticMarkup(
      createElement(LegalModal, {
        activeSection: "privacy",
        onChangeSection: () => {},
        onClose: () => {},
      }),
    );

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

  it("renders nothing when closed", () => {
    const html = renderToStaticMarkup(
      createElement(LegalModal, {
        activeSection: null,
        onChangeSection: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toBe("");
  });
});
