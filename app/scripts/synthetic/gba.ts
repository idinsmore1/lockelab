// Both slots populated, with sector rotation and an older fallback copy.
export function gba(game: "ruby" | "emerald" | "firered") {
  const data = new Uint8Array(0x20000);
  const view = new DataView(data.buffer);
  const fr = game === "firered";
  const key = game === "ruby" ? 0 : 0x12345678;
  function name(pos: number, str: string, length: number) {
    data.fill(255, pos, pos + length);
    data.set([...str].map(c => c.charCodeAt(0) - 65 + 0xbb), pos);
  }
  function pokemon(pos: number, party: boolean) {
    const pid = party ? 120 : 144; // PID % 24 == 0 gives growth, attacks, EVs, misc.
    const owner = 0x12341092;
    view.setUint32(pos, pid, true);
    view.setUint32(pos + 4, owner, true);
    name(pos + 8, party ? "SPARK" : "WING", 10);
    data.set([2, 2], pos + 18);
    name(pos + 20, "TEST", 7);
    const core = pos + 32;
    view.setUint16(core, party ? 25 : 16, true);
    view.setUint32(core + 4, party ? 8000 : 560, true);
    data[core + 9] = 70;
    data[core + 12] = party ? 84 : 33;
    data[core + 20] = 30;
    view.setUint32(core + 40, 0x12345678, true);
    let sum = 0;
    for (let i = 0; i < 48; i += 2) sum += view.getUint16(core + i, true);
    view.setUint16(pos + 28, sum, true);
    for (let i = 0; i < 48; i += 4) view.setUint32(core + i, view.getUint32(core + i, true) ^ pid ^ owner, true);
    if (party) data.set([20, 0, 45, 0, 45, 0], pos + 84);
  }
  for (const counter of [10, 11]) {
    const sector = (id: number) => ((counter % 2) * 14 + (id + counter) % 14) * 4096;
    const trainer = sector(0);
    name(trainer, "TEST", 8);
    view.setUint32(trainer + 10, 0x12341092, true);
    view.setUint16(trainer + 14, counter, true);
    view.setUint32(trainer + 0xac, fr ? 1 : key, true);
    if (fr) view.setUint32(trainer + 0xf20, key, true);
    if (game === "emerald") data[trainer + 0x891] = 1;
    const team = sector(1) + (fr ? 0x34 : 0x234);
    data[team] = 1;
    pokemon(team + 4, true);
    pokemon(sector(5) + 4, false);
    const money = team + 604;
    view.setUint32(money, (counter === 11 ? 12345 : 9000) ^ key, true);
    view.setUint16(money + 4, 2345 ^ key, true);
    for (let id = 0; id < 14; id++) {
      const pos = sector(id);
      const length = id === 0 ? 3884 : id === 4 ? 3848 : id === 13 ? 2000 : 3968;
      let sum = 0;
      for (let i = 0; i < length; i += 4) sum = (sum + view.getUint32(pos + i, true)) >>> 0;
      view.setUint16(pos + 0xff4, id, true);
      view.setUint16(pos + 0xff6, (sum & 65535) + (sum >>> 16), true);
      view.setUint32(pos + 0xff8, 0x08012025, true);
      view.setUint32(pos + 0xffc, counter, true);
    }
  }
  return data;
}
