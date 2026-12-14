// Only synthetic inputs. Never read a user's files or overwrite a previous export.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { applySaveEdits, inspectSaveBufferForEditor } from "../src/data/save/editor";
import { savedPokemonLevel, levelFromExp } from "../src/data/save/tables/text";
import { verifySaveBytes } from "./check_save";
import { applySaveSyncPlan, buildSaveSyncPlan } from "../src/data/save/reconcile";
import type { RunState } from "../src/types/run";
import { gb } from "./synthetic/gb";
import { gba } from "./synthetic/gba";
import { threeDS } from "./synthetic/three_ds";
import { ds, platinumDeposit } from "./synthetic/ds";

const folder = process.argv.includes("--export") ? mkdtempSync(join(import.meta.dir, "../../dist/synthetic-saves-")) : null;
const manifest: string[] = [
  "LockeLab synthetic import fixtures ONLY. Never overwrite a real save with these files.",
  "Incomplete game state. No emulator boot, playability or cartridge compatibility guarantee.",
  "Use a new disposable tracker run matching each folder. Skip cloud sync for testing.",
  "For the Platinum regression, import platinum.dsv first, then platinum-after-deposit.dsv.",
  "Staravia stays level 21 in the box. Re-import the earlier file to check rollback review.",
  "For Gen 6/7 use the extensionless main file in the corresponding folder. Gen 7 samples are unsigned.",
  "", "Game/file | trainer money | party and box (National Dex, level) | SHA-256",
];
function dsv(raw: Uint8Array) {
  const data = new Uint8Array(raw.length + 122);
  data.set(raw);
  const text = new TextEncoder();
  data.set(text.encode("|<--Snip above here to create a raw sav by excluding this DeSmuME savedata footer:"), raw.length);
  const view = new DataView(data.buffer);
  [raw.length, raw.length, 6, 3, raw.length, 0].forEach((n, i) => view.setUint32(raw.length + 82 + 4 * i, n, true));
  data.set(text.encode("|-DESMUME SAVE-|"), data.length - 16);
  return data;
}

let count = 0;
async function sample(game: string, file: string, bytes: Uint8Array, money: number, expected: number[][], footer = 0, parties = expected.length - 1) {
  const { snap, bundle, ctx } = await verifySaveBytes(game, bytes, file, ++count);
  assert.equal(snap.trainer.money, money, game);
  assert.equal(snap.footerBytes.length, footer, game);
  assert.equal(snap.writable, true, game);
  assert.equal(snap.parsed.party.length, parties, game);
  assert.equal(snap.parsed.boxes.length, expected.length - parties, game);
  assert.equal(new Set(snap.pokemon.map(p => p.saveIdentity)).size, expected.length);
  const levels = snap.pokemon.map(mon => {
    const species = Object.values(bundle.pokemon).find(p => p.species_id === mon.speciesNationalId);
    assert(species, game + " species missing");
    const level = savedPokemonLevel(mon, species);
    assert.equal(levelFromExp(mon.exp, species.growth_rate), level, game + " EXP mismatch");
    return [mon.speciesNationalId, level];
  });
  assert.deepEqual(levels, expected, game);
  if (snap.parsed.party[0]?.speciesNationalId === 397) {
    const moved = applySaveEdits(snap, {
      pokemonEdits: { "party:0": { moveTo: { isParty: false, boxIndex: 0, boxSlot: 1 } } },
    }, ctx);
    const reopened = inspectSaveBufferForEditor(moved.bytes, file, ctx);
    const staravia = reopened.parsed.boxes.find(m => m.saveIdentity === snap.parsed.party[0].saveIdentity);
    assert(staravia, game + " lost Staravia");
    assert.equal(staravia.exp, 6458);
    assert.equal(savedPokemonLevel(staravia, bundle.pokemon.staravia), 21);
    assert.deepEqual(reopened.footerBytes, snap.footerBytes);
  }
  if (snap.parsed.generation === 3) {
    const damaged = bytes.slice();
    damaged[25 * 4096] ^= 1; // newest slot's section zero
    const recovered = inspectSaveBufferForEditor(damaged, file, ctx);
    assert.equal(recovered.trainer.money, 9000);
    assert.equal(recovered.parsed.saveCounter, 10);
    damaged[10 * 4096] ^= 1;
    assert.throws(() => inspectSaveBufferForEditor(damaged, file, ctx));
  }
  const empty: RunState = { id: "fixture", gameId: game, name: "QA", createdAt: "2026-01-01T00:00:00Z",
    rules: [], encounters: {}, beatenTrainers: {} };
  const hash = createHash("sha256").update(bytes).digest("hex");
  const options = { syncBadges: true, graveBoxIndex: null, includeBoxes: true,
    fingerprint: { hash, fileName: file, byteLength: bytes.length } };
  const tracked = applySaveSyncPlan(empty, buildSaveSyncPlan(snap.parsed, bundle, empty, options), {}, bundle);
  assert.equal(tracked.lastSave?.hash, hash);
  assert(buildSaveSyncPlan(snap.parsed, bundle, tracked, options).assessment.isDuplicateFile);
  for (const [i, mon] of snap.pokemon.entries()) {
    const encounter = Object.values(tracked.encounters).find(e => e.saveIdentity === mon.saveIdentity);
    assert.equal(encounter?.level, expected[i][1], game + " tracker level");
    assert.equal(encounter?.status, mon.isParty ? "party" : "box", game + " tracker position");
  }
  if (folder) {
    mkdirSync(join(folder, game), { recursive: true });
    writeFileSync(join(folder, game, file), bytes, { flag: "wx" });
    manifest.push([game + "/" + file, money, JSON.stringify(levels), hash].join(" | "));
  }
  return { tracked, parsed: snap.parsed, bundle, options };
}

const classic = [[25, 20], [16, 10]];
for (const game of ["red", "yellow", "gold", "crystal"] as const) {
  await sample(game, game + ".sav", gb(game), 12345, classic);
  if (game === "gold" || game === "crystal") {
    const rtc = game === "gold" ? 44 : 48;
    await sample(game, game + "-rtc.srm", gb(game, rtc), 12345, classic, rtc);
  }
}
for (const game of ["ruby", "emerald", "firered"] as const) {
  await sample(game, game + ".sav", gba(game), 12345, classic);
}
// Sentinel bytes exercise preservation of the supported 16-byte GBA trailer.
const extended = new Uint8Array(0x20010);
extended.set(gba("emerald"));
extended.set(Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i), 0x20000);
await sample("emerald", "emerald-trailer.srm", extended, 12345, classic, 16);

const nds = {
  diamond: [14800, 387, 399], platinum: [18500, 390, 403], heartgold: [22400, 155, 16],
  black: [31500, 495, 506], "black-2": [42750, 501, 179],
};
for (const game of Object.keys(nds) as (keyof typeof nds)[]) {
  const [money, party, box] = nds[game];
  const expected = [[397, 21], [party, 18], [box, 10]];
  const raw = ds(game);
  await sample(game, game + ".sav", raw, money, expected);
  const before = await sample(game, game + ".dsv", dsv(raw), money, expected, 122);
  if (game === "platinum") {
    const after = await sample(game, "platinum-after-deposit.dsv", dsv(platinumDeposit()), money,
      [[390, 18], [403, 10], [397, 21]], 122, 1);
    const plan = buildSaveSyncPlan(after.parsed, before.bundle, before.tracked, after.options);
    assert(!plan.assessment.isPossibleRollback);
    const updated = applySaveSyncPlan(before.tracked, plan, {}, before.bundle);
    const old = Object.values(before.tracked.encounters).find(e => e.saveIdentity === before.parsed.party[0].saveIdentity)!;
    const moved = Object.values(updated.encounters).find(e => e.encounterId === old.encounterId);
    assert.equal(moved?.status, "box");
    assert.equal(moved?.level, 21);
    assert.equal(Object.keys(updated.encounters).length, 3);
    const rollback = buildSaveSyncPlan(before.parsed, before.bundle, updated, before.options);
    assert(rollback.assessment.isPossibleRollback && rollback.requiresReview);
  }
}
await sample("x", "main", threeDS("x"), 24500, [[657, 24], [662, 22], [25, 15]]);
await sample("omega-ruby", "main", threeDS("omega-ruby"), 31200, [[259, 26], [277, 24], [280, 12]]);
await sample("sun", "main", threeDS("sun"), 42800, [[723, 25], [745, 26], [736, 14]]);
await sample("ultra-sun", "main", threeDS("ultra-sun"), 58600, [[726, 28], [701, 27], [686, 18]]);
if (folder) writeFileSync(join(folder, "README.txt"), manifest.join("\n") + "\n");
console.log(count + " synthetic saves verified.", folder ?? "No files written.");
