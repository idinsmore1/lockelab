import { encodeGen12String } from "./editorHelpers";

export function buildYellowSave(opts: {
  pikachuLevel: number;
  potionCount: number;
  moneyHundreds: number;
  badges?: number;
  trainerName?: string;
}): Uint8Array {
  const bytes = new Uint8Array(0x802c);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 0x2c; i += 1) bytes[0x8000 + i] = (0xa0 + i) & 0xff;

  bytes.set(encodeGen12String(opts.trainerName ?? "ASH", 11), 0x2598);
  bytes[0x25c9] = 1;
  bytes[0x25ca] = 0x14; // Potion
  bytes[0x25cb] = opts.potionCount;
  bytes[0x25cc] = 0xff;

  // Money BCD (e.g. 30 -> 3000 -> 0x00 0x30 0x00)
  const d1 = Math.floor(opts.moneyHundreds / 10) % 10;
  const d0 = opts.moneyHundreds % 10;
  bytes[0x25f3] = 0x00;
  bytes[0x25f4] = (d1 << 4) | d0;
  bytes[0x25f5] = 0x00;

  bytes[0x2602] = opts.badges ?? 0b00000011; // 2 badges default
  view.setUint16(0x2605, 13579, false);
  bytes[0x284c] = 0x80;
  bytes[0x29c3] = 0x54;

  const pOff = 0x2f2c;
  bytes[pOff] = 1;
  bytes[pOff + 1] = 0x54;
  bytes[pOff + 2] = 0xff;
  const entryOff = pOff + 8;
  bytes[entryOff + 0x00] = 0x54;
  view.setUint16(entryOff + 0x01, 42, false);
  bytes[entryOff + 0x03] = opts.pikachuLevel;
  bytes[entryOff + 0x08] = 84;
  bytes[entryOff + 0x09] = 98;
  view.setUint16(entryOff + 0x0c, 13579, false);
  const exp = opts.pikachuLevel * opts.pikachuLevel * opts.pikachuLevel;
  bytes[entryOff + 0x0e] = (exp >> 16) & 0xff;
  bytes[entryOff + 0x0f] = (exp >> 8) & 0xff;
  bytes[entryOff + 0x10] = exp & 0xff;
  view.setUint16(entryOff + 0x1b, 0x9888, false);
  bytes[entryOff + 0x1d] = 30;
  bytes[entryOff + 0x21] = opts.pikachuLevel;
  view.setUint16(entryOff + 0x22, 42, false);
  const otStart = entryOff + 6 * 44;
  const nickStart = otStart + 6 * 11;
  bytes.set(encodeGen12String(opts.trainerName ?? "ASH", 11), otStart);
  bytes.set(encodeGen12String("Sparky", 11), nickStart);

  let sum = 0;
  for (let i = 0x2598; i < 0x3523; i += 1) sum = (sum + bytes[i]!) & 0xff;
  bytes[0x3523] = (~sum) & 0xff;
  return bytes;
}
