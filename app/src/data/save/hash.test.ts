import { describe, expect, it } from "vitest";
import { bytesEqual, computeSha256Hex, sha256HexSync } from "./hash";

const enc = new TextEncoder();

describe("save hashing utilities", () => {
  it("matches NIST FIPS 180-4 SHA-256 test vectors in pure-TS sync fallback", () => {
    expect(sha256HexSync(new Uint8Array(0))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256HexSync(enc.encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(
      sha256HexSync(enc.encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")),
    ).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });

  it("computeSha256Hex agrees with sha256HexSync across binary payloads including 512 KiB saves", async () => {
    const buf = new Uint8Array(524_410); // Platinum .dsv size with 122-byte footer
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = (i * 31 + 7) & 0xff;
    }
    const asyncHash = await computeSha256Hex(buf);
    const syncHash = sha256HexSync(buf);
    expect(asyncHash).toBe(syncHash);
    expect(asyncHash).toHaveLength(64);
  });

  it("bytesEqual detects single-byte differences including trailing emulator footer bytes", () => {
    const a = new Uint8Array([1, 2, 3, 4, 5]);
    const b = new Uint8Array([1, 2, 3, 4, 5]);
    const c = new Uint8Array([1, 2, 3, 4, 6]);
    const d = new Uint8Array([1, 2, 3, 4]);

    expect(bytesEqual(a, b)).toBe(true);
    expect(bytesEqual(a, c)).toBe(false);
    expect(bytesEqual(a, d)).toBe(false);
  });
});
