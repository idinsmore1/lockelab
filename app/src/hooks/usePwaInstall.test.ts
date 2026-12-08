import { describe, expect, it } from "vitest";
import { detectIosSafari, detectStandaloneMode } from "./usePwaInstall";

describe("detectStandaloneMode", () => {
  it("returns true when navigator.standalone is true (iOS Safari PWA)", () => {
    expect(detectStandaloneMode(undefined, { standalone: true } as Navigator & { standalone?: boolean })).toBe(true);
  });

  it("returns true when matchMedia reports display-mode: standalone", () => {
    const fakeWindow = {
      matchMedia: (query: string) =>
        ({ matches: query === "(display-mode: standalone)" }) as MediaQueryList,
    };
    expect(detectStandaloneMode(fakeWindow, {} as Navigator)).toBe(true);
  });

  it("returns false in a regular browser tab", () => {
    const fakeWindow = {
      matchMedia: () => ({ matches: false }) as MediaQueryList,
    };
    expect(detectStandaloneMode(fakeWindow, {} as Navigator)).toBe(false);
  });
});

describe("detectIosSafari", () => {
  it("returns true for iPhone Safari", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    expect(detectIosSafari(ua, 5)).toBe(true);
  });

  it("returns true for iPadOS Safari reporting desktop Macintosh UA", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    expect(detectIosSafari(ua, 5)).toBe(true);
  });

  it("returns false for iOS Chrome (CriOS)", () => {
    const ua =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1";
    expect(detectIosSafari(ua, 5)).toBe(false);
  });

  it("returns false for macOS desktop Safari", () => {
    const ua =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    expect(detectIosSafari(ua, 0)).toBe(false);
  });
});
