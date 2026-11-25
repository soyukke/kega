// 撮った絵 (640x360 の BGRA の raw。hills・bowls・mirrored) を確かめる: node check.mjs <dir> <名前> [<dir> <名前>]...
// hills: 粗い楕円体に滑らかな法線を付けた丘を、低いカメラから霧の中に遠く並べた絵。どの host でも、丘の輪郭に沿って
// 上と下の画素より暗い 1 画素の線が出ない (表の面の法線を視線で裏返すと、輪郭の画素が日の当たらない面に塗られて線になる)。
// bowls: 口の開いた碗を、左は片面、右は両面で置いて上から見た絵。片面の碗の内側 (裏の面) は描かず地面が見え、
// 両面の碗の内側は碗の色で塗る。mirrored: 同じ碗を x で鏡に写して置いた絵 (碗は左右対称なので bowls と同じ絵になる)。
// Web (three.js) の絵があればそれを基準にして、ほかの host の色が揃うかも見る。
import { readFileSync } from "node:fs";

const W = 640;
const REGIONS = {
  hills: { near: [200, 165, 330, 185], far: [480, 180, 600, 200] },
  bowls: { one: [140, 105, 230, 140], two: [400, 105, 500, 140] },
};
const read = (dir, name) => readFileSync(`${dir}/${name}.raw`);
const mean = (bytes, [x0, y0, x1, y1]) => {
  const sum = [0, 0, 0];
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) for (let c = 0; c < 3; c += 1) sum[c] += bytes[(y * W + x) * 4 + 2 - c];
  return sum.map((v) => v / ((x1 - x0) * (y1 - y0)));
};
const light = (bytes, x, y) => (bytes[(y * W + x) * 4] + bytes[(y * W + x) * 4 + 1] + bytes[(y * W + x) * 4 + 2]) / 3;
const thinDark = (bytes) => {
  let count = 0;
  for (let y = 120; y < 240; y += 1) for (let x = 2; x < W - 2; x += 1) {
    if (light(bytes, x, y) + 30 < Math.min(light(bytes, x, y - 2), light(bytes, x, y + 2))) count += 1;
  }
  return count;
};
const apart = (a, b) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
const problems = [];
const args = process.argv.slice(2);
const pictures = [];
for (let i = 0; i < args.length; i += 2) pictures.push({ label: args[i + 1], hills: read(args[i], "hills"), bowls: read(args[i], "bowls"), mirrored: read(args[i], "mirrored") });
for (const { label, hills, bowls, mirrored } of pictures) {
  const lines = thinDark(hills);
  if (lines > 25) problems.push(`${label}: 丘の輪郭に暗い線がある (上下より暗い画素 ${lines})`);
  const one = mean(bowls, REGIONS.bowls.one);
  const two = mean(bowls, REGIONS.bowls.two);
  if (one[0] - one[2] < 60) problems.push(`${label}: 片面の碗の内側 (裏の面) が描かれている (赤 - 青 ${(one[0] - one[2]).toFixed(1)})`);
  if (two[2] - two[0] < 60) problems.push(`${label}: 両面の碗の内側が描かれていない (青 - 赤 ${(two[2] - two[0]).toFixed(1)})`);
  for (const [part, region] of Object.entries(REGIONS.bowls)) {
    const off = apart(mean(mirrored, region), mean(bowls, region));
    if (off > 6) problems.push(`${label}: 鏡に写した碗の ${part} の色が写さない碗と ${off.toFixed(1)} 違う`);
  }
  console.log(`${label}: 丘の輪郭の暗い画素 ${lines}、片面の碗の内側の赤 - 青 ${(one[0] - one[2]).toFixed(0)}、両面の碗の内側の青 - 赤 ${(two[2] - two[0]).toFixed(0)}`);
}
const reference = pictures.find((p) => p.label === "chrome") ?? pictures[0];
for (const picture of pictures) {
  if (picture === reference) continue;
  const seen = [];
  for (const name of ["hills", "bowls"]) {
    for (const [part, region] of Object.entries(REGIONS[name])) {
      const off = apart(mean(picture[name], region), mean(reference[name], region));
      seen.push(`${part} ${off.toFixed(1)}`);
      if (off > 10) problems.push(`${picture.label}: ${name} の ${part} の色が ${reference.label} と ${off.toFixed(1)} 違う`);
    }
  }
  console.log(`${picture.label} と ${reference.label}: 色の差 ${seen.join("・")}`);
}
if (problems.length > 0) {
  for (const p of problems) console.error(`far_hill: ${p}`);
  process.exit(1);
}
