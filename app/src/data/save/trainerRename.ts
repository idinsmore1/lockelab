import { decryptPk45, decryptPk6789, encryptStoredPokemon } from "./crypto";
import { encodeTrainerName } from "./editorHelpers";
import { SaveParseError, type ParsedSaveFile } from "./types";

export type RenameOt = (offset: number, unsupportedLocation?: string, advice?: string) => boolean;

/**
 * A fusion keeps the absorbed Pokémon in a side slot. Nothing confirms the game clears that slot
 * on separation, so it is only trusted while a fused form is in the party or PC: Kyurem (#646)
 * forms 1-2, Necrozma (#800) forms 1-3. Otherwise stale bytes would block renaming for good.
 */
export function hasFusedPokemon(parsed: ParsedSaveFile): boolean {
  return [...parsed.party, ...parsed.boxes].some(
    mon => (mon.speciesNationalId === 646 || mon.speciesNationalId === 800) && mon.formIndex > 0,
  );
}

// pret/pokediamond sub_0206A9AC, pokeplatinum BattleSystem_TrainerIsOT and
// pokeheartgold ov12_02256854 compare ID32, gender and the terminated name.
// PKHeX PK5.BelongsTo (Gen 5) and G6PKM.BelongsTo (Gen 6/7) also require
// the origin version. Compare codes directly, ignoring trash after the terminator.
export function renameEncryptedTrainer(
  out: Uint8Array,
  gen: 4 | 5 | 6 | 7,
  name: string | undefined,
  offsets: { name: number; id: number; gender: number; version?: number },
): RenameOt | undefined {
  if (name === undefined) return;
  const encoded = encodeTrainerName(gen, name);
  const old = new DataView(out.slice(offsets.name, offsets.name + encoded.length).buffer);
  const id = new DataView(out.buffer, out.byteOffset).getUint32(offsets.id, true);
  const gender = out[offsets.gender];
  const version = offsets.version === undefined ? undefined : out[offsets.version];
  const ds = gen <= 5;
  const end = ds ? 0xffff : 0;
  const matches = (view: DataView, start: number) => {
    for (let i = 0; i < encoded.length; i += 2) {
      const a = old.getUint16(i, true);
      const b = view.getUint16(start + i, true);
      if (gen === 5 && (a === 0 || a === end)) return b === 0 || b === end;
      if (a !== b) return false;
      if (a === end) break;
    }
    return true;
  };
  if (matches(new DataView(encoded.buffer), 0)) return;
  out.set(encoded, offsets.name);

  // Scan final slots, decrypting only the stored portion. Never run species,
  // move, stat or form editing logic for a name-only change.
  return (offset, unsupportedLocation, advice = "Return it to the party or PC first.") => {
    const dec = ds ? decryptPk45(out, offset) : decryptPk6789(out, offset, 232, 232, 56);
    if (!dec) return false;
    const { view, blockOffsets: [a, , c, d] } = dec;
    if (!view.getUint16(a, true) || view.getUint32(a + 4, true) !== id) return false;
    if ((view.getUint8(d + (ds ? 0x1c : 0x2d)) >>> 7) !== gender) return false;
    if (version !== undefined && view.getUint8(ds ? c + 0x17 : d + 0x2f) !== version) return false;
    if (!matches(view, d)) return false;
    if (unsupportedLocation) {
      throw new SaveParseError(
        `Cannot rename the trainer while an owned Pokémon is in ${unsupportedLocation}. ${advice}`,
      );
    }
    const bytes = new Uint8Array(view.buffer);
    bytes.set(encoded, d);
    encryptStoredPokemon(view, gen);
    out.set(bytes, offset);
    return true;
  };
}
