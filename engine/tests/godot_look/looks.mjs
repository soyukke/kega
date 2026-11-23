// probe の probe_look (kizu の emit_look) から、場面ごとの Look の値の並びを受け取って JSON にする。
//   node engine/tests/godot_look/looks.mjs <dist> <場面の JSON> <出力の JSON>

import { readFileSync, writeFileSync } from "node:fs";
import { loadWasm } from "../wasm.mjs";

const [dist, input, output] = process.argv.slice(2);
let values = [];
const wasm = await loadWasm(dist, {
  give_look(host, at, high, low) {
    const bits = new DataView(new ArrayBuffer(8));
    bits.setUint32(0, high >>> 0);
    bits.setUint32(4, low >>> 0);
    values[at] = bits.getFloat64(0);
  },
});
const cases = JSON.parse(readFileSync(input, "utf8"));
for (const c of cases) {
  values = [];
  if (c.look.length > 35) wasm.probe_field_look(...c.look);
  else if (c.look.length > 16) wasm.probe_lit_look(...c.look);
  else wasm.probe_look(...c.look);
  c.values = values;
}
writeFileSync(output, JSON.stringify(cases));
