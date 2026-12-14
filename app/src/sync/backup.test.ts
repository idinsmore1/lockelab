import { describe, expect, it } from "vitest";
import {
  ACCOUNT_BACKUP_LIMIT_BYTES,
  BackupTransferError,
  GLOBAL_BACKUP_LIMIT_BYTES,
  MAX_BACKUP_RAW_BYTES,
  backupInfo,
  compressGzip,
  decompressGzipBounded,
  detectBackupSaveFormat,
  downloadBackup,
  prepareBackupPayload,
  removeBackup,
  sha256Hex,
  uploadBackup,
} from "./backup";
import { crc16Ccitt, crc16Invert } from "../data/save/crypto";
import { GEN6_XY_SIZE, GEN7_USUM_SIZE } from "../data/save/gen67";

// ---------------------------------------------------------------------------
// Synthetic Gen 1–7 valid save builders (including emulator footers)
// ---------------------------------------------------------------------------

function encodeGen12Ascii(str: string, maxLen: number): Uint8Array {
  const out = new Uint8Array(maxLen).fill(0x50);
  for (let i = 0; i < Math.min(str.length, maxLen); i += 1) {
    const ch = str.charCodeAt(i);
    if (ch >= 65 && ch <= 90) out[i] = 0x80 + (ch - 65);
    else if (ch >= 97 && ch <= 122) out[i] = 0xa0 + (ch - 97);
  }
  return out;
}

function makeGen1YellowWithRtc(): Uint8Array {
  const bytes = new Uint8Array(0x802c);
  const view = new DataView(bytes.buffer);
  bytes.set(encodeGen12Ascii("ASH", 11), 0x2598);
  bytes[0x2602] = 0x07;
  view.setUint16(0x2605, 13579, false);
  bytes[0x29c3] = 0x54;
  bytes[0x2f2c] = 0;
  bytes[0x2f2d] = 0xff;
  for (let i = 0x8000; i < 0x802c; i += 1) bytes[i] = (i * 7 + 3) & 0xff;
  let sum = 0;
  for (let i = 0x2598; i < 0x3523; i += 1) sum = (sum + bytes[i]) & 0xff;
  bytes[0x3523] = (~sum) & 0xff;
  return bytes;
}

function makeGen2CrystalWithRtc(): Uint8Array {
  const bytes = new Uint8Array(0x8030);
  const view = new DataView(bytes.buffer);
  view.setUint16(0x2009, 44444, false);
  bytes.set(encodeGen12Ascii("KRIS", 11), 0x200b);
  bytes[0x2865] = 0;
  bytes[0x2866] = 0xff;
  for (let i = 0x8000; i < 0x8030; i += 1) bytes[i] = (i * 11 + 5) & 0xff;
  let sum = 0;
  for (let i = 0x2009; i <= 0x2b82; i += 1) sum = (sum + bytes[i]) & 0xffff;
  view.setUint16(0x2d0d, sum, true);
  return bytes;
}

function makeGen3EmeraldWithFooter(): Uint8Array {
  const bytes = new Uint8Array(0x20010);
  const view = new DataView(bytes.buffer);
  const sectionLengths = [
    3884, 3968, 3968, 3968, 3848, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 3968, 2000,
  ];
  view.setUint16(0x000a, 12345, true);
  view.setUint32(0x00ac, 0x12345678, true);
  view.setUint8(0x0891, 0xff);
  for (let s = 0; s < 14; s += 1) {
    const off = s * 0x1000;
    let sum = 0;
    for (let i = 0; i < sectionLengths[s]; i += 4) {
      sum = (sum + view.getUint32(off + i, true)) >>> 0;
    }
    const chk = ((sum & 0xffff) + (sum >>> 16)) & 0xffff;
    view.setUint16(off + 0xff4, s, true);
    view.setUint16(off + 0xff6, chk, true);
    view.setUint32(off + 0xff8, 0x08012025, true);
    view.setUint32(off + 0xffc, 1, true);
  }
  for (let i = 0x20000; i < 0x20010; i += 1) bytes[i] = (i * 13 + 9) & 0xff;
  return bytes;
}

function makeGen4PlatinumDsv(options?: { lateGameEntropy?: boolean; bagSalt?: number }): Uint8Array {
  const bytes = new Uint8Array(0x80000 + 122);
  const view = new DataView(bytes.buffer);
  view.setUint16(0x0078, 54321, true);
  view.setUint8(0x0082, 0x0f);
  view.setUint32(0x009c, 0, true);

  if (options?.lateGameEntropy) {
    let state = (0xdeadbeef ^ (options.bagSalt ?? 1)) >>> 0;
    for (let i = 0x20000; i < 0x70000; i += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      bytes[i] = (state >>> 24) & 0xff;
    }
  }
  if (options?.bagSalt !== undefined) {
    bytes[0x0640] = options.bagSalt & 0xff;
  }

  const genFooter = 0xcf2c - 20;
  view.setUint32(genFooter + 0x08, 0xcf2c, true);
  view.setUint32(genFooter + 0x0c, 0x20060623, true);
  view.setUint8(genFooter + 0x10, 0);
  view.setUint16(genFooter + 0x12, crc16Ccitt(bytes, 0, genFooter), true);
  const storageOff = 0xcf2c;
  const storFooter = storageOff + 0x121e4 - 20;
  view.setUint32(storFooter + 0x08, 0x121e4, true);
  view.setUint32(storFooter + 0x0c, 0x20060623, true);
  view.setUint8(storFooter + 0x10, 1);
  view.setUint16(storFooter + 0x12, crc16Ccitt(bytes, storageOff, 0x121e4 - 20), true);

  for (let i = 0x80000; i < bytes.length - 16; i += 1) {
    bytes[i] = (i * 3 + 1) & 0xff;
  }
  bytes.set(new TextEncoder().encode("|-DESMUME SAVE-|"), bytes.length - 16);
  return bytes;
}

function makeGen5Black2Sav(): Uint8Array {
  const bytes = new Uint8Array(0x80000);
  const view = new DataView(bytes.buffer);
  view.setUint16(0x19400 + 0x14, 22222, true);
  view.setUint32(0x18e00 + 0x04, 0, true);
  const partyCrc = crc16Ccitt(bytes, 0x18e00, 0x534);
  view.setUint16(0x18e00 + 0x534 + 2, partyCrc, true);
  view.setUint16(0x25f00 + 26 * 2, partyCrc, true);
  const trainerCrc = crc16Ccitt(bytes, 0x19400, 0x00b0);
  view.setUint16(0x19400 + 0x00b0 + 2, trainerCrc, true);
  view.setUint16(0x25f00 + 27 * 2, trainerCrc, true);
  view.setUint32(0x25f94 + 0x00, 1, true); // save_count
  view.setUint32(0x25f94 + 0x04, 0x25fa4, true); // B2W2 data_size
  view.setUint32(0x25f94 + 0x08, 0x31053527, true); // SAVE_MAGIC
  const infoCrc = crc16Ccitt(bytes, 0x25f00, 0x94);
  view.setUint16(0x25f00 + 0x94 + 0x0e, infoCrc, true);
  return bytes;
}

function makeGen6XyMain(): Uint8Array {
  const bytes = new Uint8Array(GEN6_XY_SIZE);
  const view = new DataView(bytes.buffer);
  view.setUint8(0x14000 + 0x04, 24);
  const setBlockCrc = (id: number, offset: number, length: number) => {
    const crc = crc16Ccitt(bytes, offset, length);
    view.setUint16(GEN6_XY_SIZE - 0x200 + 0x14 + id * 8 + 6, crc, true);
  };
  setBlockCrc(17, 0x14000, 0x00170);
  setBlockCrc(18, 0x14200, 0x0061c);
  return bytes;
}

function makeGen7UsumMain(): Uint8Array {
  const bytes = new Uint8Array(GEN7_USUM_SIZE);
  const view = new DataView(bytes.buffer);
  view.setUint8(0x01400 + 0x04, 32);
  const setBlockCrc = (id: number, offset: number, length: number) => {
    const crc = crc16Invert(bytes, offset, length);
    view.setUint16(GEN7_USUM_SIZE - 0x200 + 0x14 + id * 8 + 6, crc, true);
  };
  setBlockCrc(3, 0x01400, 0x000c0);
  setBlockCrc(4, 0x01600, 0x0061c);
  return bytes;
}

// ---------------------------------------------------------------------------
// In-memory protocol-faithful mock backup server for browser client tests
// ---------------------------------------------------------------------------

interface StoredEntry {
  runId: string;
  revision: number;
  fileName: string;
  format: string;
  encoding: "gzip" | "identity";
  originalBytes: number;
  storedBytes: number;
  sha256: string;
  uploadedAt: number;
  data: Uint8Array;
}

function createMockBackupServer() {
  const backups = new Map<string, StoredEntry>();
  const watermarks = new Map<string, number>();
  let usedBytes = 0;
  let globalBytes = 0;
  let acceptedHash: string | null = null;
  let lastRequestHeaders: Headers | null = null;

  const metaFor = (entry: StoredEntry) => ({
    runId: entry.runId,
    revision: entry.revision,
    fileName: entry.fileName,
    format: entry.format,
    encoding: entry.encoding,
    originalBytes: entry.originalBytes,
    storedBytes: entry.storedBytes,
    sha256: entry.sha256,
    uploadedAt: entry.uploadedAt,
    isCurrent: acceptedHash !== null && entry.sha256 === acceptedHash,
    acceptedHash,
  });

  const headersFor = (entry: StoredEntry) => {
    const meta = metaFor(entry);
    const h = new Headers({
      "Cache-Control": "no-store",
      "Content-Type": "application/octet-stream",
      "Content-Length": String(meta.storedBytes),
      "X-Backup-Revision": String(meta.revision),
      "X-Backup-Filename": encodeURIComponent(meta.fileName),
      "X-Backup-Format": meta.format,
      "X-Backup-Encoding": meta.encoding,
      "X-Backup-Original-Bytes": String(meta.originalBytes),
      "X-Backup-Stored-Bytes": String(meta.storedBytes),
      "X-Backup-Sha256": meta.sha256,
      "X-Backup-Uploaded-At": String(meta.uploadedAt),
      "X-Backup-Current": meta.isCurrent ? "true" : "false",
      "X-Backup-Usage-Bytes": String(usedBytes),
      "X-Backup-Limit-Bytes": String(ACCOUNT_BACKUP_LIMIT_BYTES),
    });
    if (acceptedHash !== null) h.set("X-Backup-Accepted-Hash", acceptedHash);
    return h;
  };

  const mockFetch: typeof fetch = async (input, init) => {
    const urlStr =
      typeof input === "string"
        ? input.startsWith("http")
          ? input
          : `https://lockelab.app${input}`
        : input instanceof URL
          ? input.toString()
          : input.url;
    const req = new Request(urlStr, init);
    lastRequestHeaders = new Headers(req.headers);
    const match = new URL(req.url).pathname.match(/^\/api\/runs\/([^/]+)\/backup$/);
    if (!match) return new Response("Not Found", { status: 404 });
    const runId = decodeURIComponent(match[1]);

    if (req.method === "HEAD") {
      const entry = backups.get(runId);
      if (!entry) {
        return new Response(null, {
          status: 404,
          headers: {
            "Cache-Control": "no-store",
            "X-Backup-Usage-Bytes": String(usedBytes),
            "X-Backup-Limit-Bytes": String(ACCOUNT_BACKUP_LIMIT_BYTES),
          },
        });
      }
      return new Response(null, { status: 200, headers: headersFor(entry) });
    }

    if (req.method === "GET") {
      const entry = backups.get(runId);
      if (!entry) {
        return new Response(
          JSON.stringify({ error: "not_found", message: "No backup exists for this run." }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      const copy = new Uint8Array(entry.data.byteLength);
      copy.set(entry.data);
      return new Response(copy.buffer, { status: 200, headers: headersFor(entry) });
    }

    if (req.method === "PUT") {
      const revision = Number(req.headers.get("X-Backup-Revision"));
      const fileName = decodeURIComponent(req.headers.get("X-Backup-Filename") ?? "");
      const format = req.headers.get("X-Backup-Format") ?? "";
      const encoding = (req.headers.get("X-Backup-Encoding") ?? "identity") as "gzip" | "identity";
      const originalBytes = Number(req.headers.get("X-Backup-Original-Bytes"));
      const sha256 = (req.headers.get("X-Backup-Sha256") ?? "").toLowerCase();
      const body = new Uint8Array(await req.arrayBuffer());
      const existing = backups.get(runId);
      const watermark = watermarks.get(runId);

      if (watermark !== undefined && revision <= watermark) {
        if (
          existing &&
          existing.revision === revision &&
          existing.sha256 === sha256 &&
          existing.originalBytes === originalBytes &&
          existing.fileName === fileName &&
          existing.format === format
        ) {
          return new Response(
            JSON.stringify({
              backup: metaFor(existing),
              usage: { usedBytes, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            error: "stale_revision",
            message: "A newer or equal backup revision has already been processed.",
            currentRevision: watermark,
            backup: existing ? metaFor(existing) : null,
            usage: { usedBytes, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }

      const oldBytes = existing?.storedBytes ?? 0;
      const nextUsed = usedBytes - oldBytes + body.byteLength;
      const nextGlobal = globalBytes - oldBytes + body.byteLength;
      if (nextUsed > ACCOUNT_BACKUP_LIMIT_BYTES) {
        return new Response(
          JSON.stringify({
            error: "account_quota_exceeded",
            message: "Account 2 MiB backup allowance exceeded.",
            backup: existing ? metaFor(existing) : null,
            usage: { usedBytes, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
          }),
          { status: 507, headers: { "Content-Type": "application/json" } },
        );
      }
      if (nextGlobal > GLOBAL_BACKUP_LIMIT_BYTES) {
        return new Response(
          JSON.stringify({
            error: "global_quota_exceeded",
            message: "Global backup capacity exhausted.",
            backup: existing ? metaFor(existing) : null,
            usage: { usedBytes, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
          }),
          { status: 507, headers: { "Content-Type": "application/json" } },
        );
      }

      const entry: StoredEntry = {
        runId,
        revision,
        fileName,
        format,
        encoding,
        originalBytes,
        storedBytes: body.byteLength,
        sha256,
        uploadedAt: Date.now(),
        data: body,
      };
      backups.set(runId, entry);
      watermarks.set(runId, revision);
      usedBytes = nextUsed;
      globalBytes = nextGlobal;

      return new Response(
        JSON.stringify({
          backup: metaFor(entry),
          usage: { usedBytes, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (req.method === "DELETE") {
      const revision = Number(req.headers.get("X-Backup-Revision"));
      const existing = backups.get(runId);
      const watermark = watermarks.get(runId);
      if (watermark !== undefined && revision < watermark) {
        return new Response(
          JSON.stringify({
            error: "stale_revision",
            message: "Cannot delete backup with stale revision.",
            currentRevision: watermark,
            backup: existing ? metaFor(existing) : null,
            usage: { usedBytes, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        );
      }
      let deleted = false;
      if (existing) {
        usedBytes -= existing.storedBytes;
        globalBytes -= existing.storedBytes;
        backups.delete(runId);
        deleted = true;
      }
      watermarks.set(runId, revision);
      return new Response(
        JSON.stringify({
          deleted,
          revision,
          usage: { usedBytes, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(null, { status: 405 });
  };

  return {
    fetch: mockFetch,
    setAcceptedHash(next: string | null) {
      acceptedHash = next;
    },
    setGlobalBytes(next: number) {
      globalBytes = next;
    },
    getLastRequestHeaders() {
      return lastRequestHeaders;
    },
  };
}

describe("src/sync/backup.ts (Phase 8 browser transfer library)", () => {
  it("round-trips Gen 1–7 saves including emulator footers byte-for-byte with gzip compression", async () => {
    const fixtures: Array<{
      runId: string;
      fileName: string;
      expectedFormat: string;
      bytes: Uint8Array;
    }> = [
      { runId: "gen1", fileName: "Yellow.sav", expectedFormat: "gen1-rtc", bytes: makeGen1YellowWithRtc() },
      { runId: "gen2", fileName: "Crystal.sav", expectedFormat: "gen2-rtc", bytes: makeGen2CrystalWithRtc() },
      { runId: "gen3", fileName: "Emerald.sav", expectedFormat: "gen3-sav-footer", bytes: makeGen3EmeraldWithFooter() },
      { runId: "gen4-early", fileName: "Pokémon Platinum.dsv", expectedFormat: "gen4-dsv", bytes: makeGen4PlatinumDsv() },
      {
        runId: "gen4-late",
        fileName: "Platinum_Late.dsv",
        expectedFormat: "gen4-dsv",
        bytes: makeGen4PlatinumDsv({ lateGameEntropy: true, bagSalt: 9 }),
      },
      { runId: "gen5", fileName: "Black2.sav", expectedFormat: "gen5-sav", bytes: makeGen5Black2Sav() },
      { runId: "gen6", fileName: "main", expectedFormat: "gen6-main", bytes: makeGen6XyMain() },
      { runId: "gen7", fileName: "main", expectedFormat: "gen7-main", bytes: makeGen7UsumMain() },
    ];

    const server = createMockBackupServer();

    for (const fixture of fixtures) {
      const expectedSha = await sha256Hex(fixture.bytes);
      server.setAcceptedHash(expectedSha);

      expect(await backupInfo(fixture.runId, { fetch: server.fetch })).toBeNull();

      const uploaded = await uploadBackup(
        fixture.runId,
        fixture.bytes,
        fixture.fileName,
        1,
        { fetch: server.fetch, headers: { "X-CSRF-Token": "tok-123" } },
      );
      expect(server.getLastRequestHeaders()?.get("X-CSRF-Token")).toBe("tok-123");
      expect(uploaded.backup.format).toBe(fixture.expectedFormat);
      expect(uploaded.backup.fileName).toBe(fixture.fileName);
      expect(uploaded.backup.originalBytes).toBe(fixture.bytes.byteLength);
      expect(uploaded.backup.sha256).toBe(expectedSha);
      expect(uploaded.backup.isCurrent).toBe(true);
      expect(uploaded.backup.encoding).toBe("gzip");
      expect(uploaded.backup.storedBytes).toBeLessThan(fixture.bytes.byteLength);
      expect(uploaded.compressionRatio).toBeLessThan(1);

      const info = await backupInfo(fixture.runId, { fetch: server.fetch });
      expect(info).not.toBeNull();
      expect(info?.sha256).toBe(expectedSha);
      expect(info?.isCurrent).toBe(true);

      const downloaded = await downloadBackup(fixture.runId, { fetch: server.fetch });
      expect(downloaded.bytes.byteLength).toBe(fixture.bytes.byteLength);
      const mismatch = downloaded.bytes.findIndex((byte, i) => byte !== fixture.bytes[i]);
      expect(mismatch, `${fixture.runId} first differing byte`).toBe(-1);
      expect(downloaded.info.fileName).toBe(fixture.fileName);
      expect(downloaded.info.sha256).toBe(expectedSha);

      const removed = await removeBackup(fixture.runId, 1, { fetch: server.fetch });
      expect(removed.deleted).toBe(true);
      expect(removed.usage.usedBytes).toBe(0);
    }
  });

  it("handles inventory-only save changes, acceptedHash divergence, and stale retries", async () => {
    const server = createMockBackupServer();
    const save1 = makeGen4PlatinumDsv({ bagSalt: 1 });
    const save2 = makeGen4PlatinumDsv({ bagSalt: 2 });
    const sha1 = await sha256Hex(save1);
    const sha2 = await sha256Hex(save2);
    expect(sha1).not.toBe(sha2);

    server.setAcceptedHash(sha1);
    const up1 = await uploadBackup("run-inv", save1, "platinum.dsv", 1, { fetch: server.fetch });
    expect(up1.backup.isCurrent).toBe(true);

    server.setAcceptedHash(sha2);
    const divergedInfo = await backupInfo("run-inv", { fetch: server.fetch });
    expect(divergedInfo?.isCurrent).toBe(false);
    expect(divergedInfo?.sha256).toBe(sha1);
    expect(divergedInfo?.acceptedHash).toBe(sha2);

    const up2 = await uploadBackup("run-inv", save2, "platinum.dsv", 2, { fetch: server.fetch });
    expect(up2.backup.isCurrent).toBe(true);
    expect(up2.backup.revision).toBe(2);

    await expect(
      uploadBackup("run-inv", save1, "platinum.dsv", 1, { fetch: server.fetch }),
    ).rejects.toMatchObject({
      name: "BackupTransferError",
      code: "stale_revision",
      status: 409,
      retryable: false,
      currentRevision: 2,
    });

    await expect(
      removeBackup("run-inv", 1, { fetch: server.fetch }),
    ).rejects.toMatchObject({
      code: "stale_revision",
      status: 409,
      currentRevision: 2,
    });
    expect((await downloadBackup("run-inv", { fetch: server.fetch })).bytes).toEqual(save2);
  });

  it("falls back to identity encoding when CompressionStream is unavailable", async () => {
    const originalCS = globalThis.CompressionStream;
    // @ts-expect-error simulating browser without CompressionStream
    globalThis.CompressionStream = undefined;
    try {
      const save = makeGen1YellowWithRtc();
      const prepared = await prepareBackupPayload(save, "yellow.sav");
      expect(prepared.encoding).toBe("identity");
      expect(prepared.storedBytes).toBe(save.byteLength);
      expect(prepared.payload).toEqual(save);

      const server = createMockBackupServer();
      const up = await uploadBackup("run-id", save, "yellow.sav", 1, { fetch: server.fetch });
      expect(up.backup.encoding).toBe("identity");
      const dl = await downloadBackup("run-id", { fetch: server.fetch });
      expect(dl.bytes).toEqual(save);
    } finally {
      globalThis.CompressionStream = originalCS;
    }
  });

  it("surfaces account_quota_exceeded and global_quota_exceeded with retained prior backup", async () => {
    const server = createMockBackupServer();
    const originalCS = globalThis.CompressionStream;
    // @ts-expect-error force raw storage to hit exact 2 MiB boundary with 4 DeSmuME saves
    globalThis.CompressionStream = undefined;
    try {
      const dsv = makeGen4PlatinumDsv({ bagSalt: 1 });
      expect(dsv.byteLength).toBe(524_410);
      for (let i = 1; i <= 3; i += 1) {
        await uploadBackup(`r${i}`, dsv, `plat${i}.dsv`, 1, { fetch: server.fetch });
      }

      await expect(
        uploadBackup("r4", dsv, "plat4.dsv", 1, { fetch: server.fetch }),
      ).rejects.toMatchObject({
        code: "account_quota_exceeded",
        status: 507,
        retryable: false,
        usage: { usedBytes: 3 * 524_410, limitBytes: ACCOUNT_BACKUP_LIMIT_BYTES },
      });

      server.setGlobalBytes(GLOBAL_BACKUP_LIMIT_BYTES);
      await expect(
        uploadBackup("r-global", makeGen1YellowWithRtc(), "yellow.sav", 1, { fetch: server.fetch }),
      ).rejects.toMatchObject({
        code: "global_quota_exceeded",
        status: 507,
        retryable: false,
      });
    } finally {
      globalThis.CompressionStream = originalCS;
    }
  });

  it("validates save formats, sizes, filenames, and rejects save states and invalid inputs", async () => {
    expect(() => detectBackupSaveFormat(new Uint8Array(0), "empty.sav")).toThrow(BackupTransferError);
    expect(() =>
      detectBackupSaveFormat(new Uint8Array(MAX_BACKUP_RAW_BYTES + 1), "huge.sav"),
    ).toThrow(expect.objectContaining({ code: "file_too_large" }));
    expect(() => detectBackupSaveFormat(new Uint8Array(0x80000), "platinum.dst")).toThrow(
      expect.objectContaining({ code: "invalid_save" }),
    );
    expect(() => detectBackupSaveFormat(new Uint8Array(1024), "random.sav")).toThrow(
      expect.objectContaining({ code: "invalid_save" }),
    );
    expect(() => detectBackupSaveFormat(makeGen1YellowWithRtc(), "../evil.sav")).toThrow(
      expect.objectContaining({ code: "invalid_request" }),
    );
    await expect(
      uploadBackup("run-1", makeGen1YellowWithRtc(), "yellow.sav", -1),
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("detects corrupted downloads, decompression bombs, truncated streams, and SHA-256 mismatches", async () => {
    const validSave = makeGen1YellowWithRtc();
    const validSha = await sha256Hex(validSave);
    const validGzip = (await compressGzip(validSave))!;

    const makeDownloadHeaders = (overrides: Record<string, string> = {}) =>
      new Headers({
        "Content-Type": "application/octet-stream",
        "X-Backup-Revision": "1",
        "X-Backup-Filename": encodeURIComponent("yellow.sav"),
        "X-Backup-Format": "gen1-rtc",
        "X-Backup-Encoding": "gzip",
        "X-Backup-Original-Bytes": String(validSave.byteLength),
        "X-Backup-Stored-Bytes": String(validGzip.byteLength),
        "X-Backup-Sha256": validSha,
        "X-Backup-Uploaded-At": String(Date.now()),
        "X-Backup-Current": "true",
        "X-Backup-Usage-Bytes": String(validGzip.byteLength),
        "X-Backup-Limit-Bytes": String(ACCOUNT_BACKUP_LIMIT_BYTES),
        ...overrides,
      });

    // 1. Decompression bomb (2 MiB zeros gzipped into ~2 KiB claiming originalBytes = 32 KiB)
    const bombPayload = (await compressGzip(new Uint8Array(2 * 1024 * 1024)))!;
    await expect(decompressGzipBounded(bombPayload, 32_768)).rejects.toThrow(/exceeded/i);

    const bombFetch: typeof fetch = async () =>
      new Response(new Uint8Array(bombPayload), {
        status: 200,
        headers: makeDownloadHeaders({
          "X-Backup-Stored-Bytes": String(bombPayload.byteLength),
        }),
      });
    await expect(downloadBackup("r-bomb", { fetch: bombFetch })).rejects.toMatchObject({
      code: "corrupted_data",
      retryable: false,
    });

    // 2. Truncated stream
    const truncatedFetch: typeof fetch = async () =>
      new Response(validGzip.slice(0, 10), {
        status: 200,
        headers: makeDownloadHeaders(),
      });
    await expect(downloadBackup("r-trunc", { fetch: truncatedFetch })).rejects.toMatchObject({
      code: "corrupted_data",
    });

    // 3. SHA-256 mismatch
    const tampered = new Uint8Array(validSave);
    tampered[0] ^= 0xff;
    const tamperedGzip = (await compressGzip(tampered))!;
    const tamperedFetch: typeof fetch = async () =>
      new Response(new Uint8Array(tamperedGzip), {
        status: 200,
        headers: makeDownloadHeaders({
          "X-Backup-Stored-Bytes": String(tamperedGzip.byteLength),
          "X-Backup-Sha256": validSha,
        }),
      });
    await expect(downloadBackup("r-tamper", { fetch: tamperedFetch })).rejects.toMatchObject({
      code: "corrupted_data",
    });

    // 4. Corrupted gzip bytes
    const corruptFetch: typeof fetch = async () =>
      new Response(
        new Uint8Array([0x1f, 0x8b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]),
        {
          status: 200,
          headers: makeDownloadHeaders({ "X-Backup-Stored-Bytes": "18" }),
        },
      );
    await expect(downloadBackup("r-corrupt", { fetch: corruptFetch })).rejects.toMatchObject({
      code: "corrupted_data",
    });
  });

  it("classifies network errors, 5xx errors, auth errors, and AbortSignal properly", async () => {
    const offlineFetch: typeof fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(backupInfo("r1", { fetch: offlineFetch })).rejects.toMatchObject({
      code: "network_error",
      retryable: true,
    });

    const unavailableFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "server_error", message: "Temporarily down" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    await expect(
      uploadBackup("r1", makeGen1YellowWithRtc(), "yellow.sav", 1, { fetch: unavailableFetch }),
    ).rejects.toMatchObject({
      code: "server_error",
      status: 503,
      retryable: true,
    });

    const unauthFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: "unauthorized", message: "Sign in required" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    await expect(backupInfo("r1", { fetch: unauthFetch })).rejects.toMatchObject({
      code: "unauthorized",
      status: 401,
      retryable: false,
    });

    const controller = new AbortController();
    controller.abort(new DOMException("Cancelled", "AbortError"));
    const abortFetch: typeof fetch = async (_u, init) => {
      throw init?.signal?.reason ?? new DOMException("Cancelled", "AbortError");
    };
    await expect(
      backupInfo("r1", { fetch: abortFetch, signal: controller.signal }),
    ).rejects.toThrow(/Cancelled/);
  });
});
