// International cartridges. Build the byte layouts independently of the app's codecs.
export function gb(game: "red" | "yellow" | "gold" | "crystal", rtc: 0 | 44 | 48 = 0) {
  const first = game === "red" || game === "yellow";
  const crystal = game === "crystal";
  const data = new Uint8Array(0x8000 + rtc);
  const view = new DataView(data.buffer);
  const sum = (start: number, end: number) => data.subarray(start, end).reduce((n, b) => n + b, 0);
  function name(offset: number, value: string) {
    data.fill(0x50, offset, offset + 11);
    data.set([...value].map(c => c.charCodeAt(0) - 65 + 0x80), offset);
  }
  function list(offset: number, party: boolean) {
    const capacity = party ? 6 : 20;
    const stride = first ? (party ? 44 : 33) : (party ? 48 : 32);
    const species = first ? (party ? 0x54 : 0x24) : (party ? 25 : 16);
    data.set([1, species, 0xff], offset);
    const entry = offset + capacity + 2;
    data[entry] = species;
    data[entry + (first ? 8 : 2)] = party ? 84 : 33;
    view.setUint16(entry + (first ? 12 : 6), 4242);
    view.setUint16(entry + (first ? 15 : 9), party ? 8000 : 560);
    view.setUint16(entry + (first ? 27 : 21), party ? 0x9876 : 0x4567);
    data[entry + (first ? 29 : 23)] = 30;
    data[entry + (first ? 3 : 31)] = party ? 20 : 10;
    if (party) {
      if (first) data[entry + 33] = 20;
      view.setUint16(entry + (first ? 1 : 34), 45);
      view.setUint16(entry + (first ? 34 : 36), 45);
    }
    const ot = entry + stride * capacity;
    name(ot, "TEST");
    name(ot + 11 * capacity, party ? "SPARK" : "WING");
  }
  name(first ? 0x2598 : 0x200b, "TEST");
  view.setUint16(first ? 0x2605 : 0x2009, 4242);
  list(first ? 0x2f2c : crystal ? 0x2865 : 0x288a, true);
  const current = first ? 0x30c0 : crystal ? 0x2d10 : 0x2d6c;
  list(current, false);
  const stride = first ? 1122 : 1104;
  for (const bank of [0x4000, 0x6000]) {
    for (let i = 0; i < (first ? 6 : 7); i++) data[bank + i * stride + 1] = 0xff;
    if (bank === 0x4000) data.copyWithin(bank, current, current + stride);
    if (first) {
      const end = bank + 6 * stride;
      data[end] = ~sum(bank, end);
      for (let i = 0; i < 6; i++) data[end + 1 + i] = ~sum(bank + i * stride, bank + (i + 1) * stride);
    }
  }
  if (first) {
    data.set([0x01, 0x23, 0x45], 0x25f3);
    data.set([1, 4, 5, 0xff], 0x25c9);
    data[0x2602] = 3;
    data[0x29c3] = game === "yellow" ? 0x54 : 0x99;
    data[0x284c] = 0x80;
    data[0x3523] = ~sum(0x2598, 0x3523);
  } else {
    const money = crystal ? 0x23dc : 0x23db;
    data.set([0, 0x30, 0x39], money);
    view.setUint16(money + 7, 2345);
    data[money + 9] = 3;
    for (const pocket of [0x241f, 0x2449, 0x2464]) data[pocket + Number(crystal) + 1] = 0xff;
    const checksum = sum(0x2009, crystal ? 0x2b83 : 0x2d69);
    const mirrors = crystal ? [[0x2009, 0x2b83, 0x1209]] : [
      [0x2009, 0x222f, 0x15c7], [0x222f, 0x23d9, 0x3d69], [0x23d9, 0x2856, 0x0c6b],
      [0x2856, 0x288a, 0x7e39], [0x288a, 0x2d69, 0x10e8],
    ];
    for (const [start, end, dest] of mirrors) data.copyWithin(dest, start, end);
    view.setUint16(crystal ? 0x2d0d : 0x2d69, checksum, true);
    view.setUint16(crystal ? 0x1f0d : 0x7e6d, checksum, true);
  }
  if (rtc) {
    [12, 34, 8, 1, 0, 12, 34, 8, 1, 0, 1700000000].forEach((n, i) => view.setUint32(0x8000 + i * 4, n, true));
  }
  return data;
}
