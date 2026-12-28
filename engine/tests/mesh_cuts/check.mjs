import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const names = ["ground","one","two","plain","normal","cold","hidden","feather","opaque","restored","physical","cascade","clipped"];
const args = process.argv.slice(2);
assert.ok(args.length >= 2, "at least one renderer output required");
const sets = [];
const distance = (a,b,k) => Math.abs(a[k]-b[k])+Math.abs(a[k+1]-b[k+1])+Math.abs(a[k+2]-b[k+2]);
for (let i=0;i<args.length;i+=2) {
  const s = names.map(n=>readFileSync(`${args[i]}/${n}.raw`));
  assert.deepEqual(s[2],s[4],"repeat melt image");
  let hole=0, heat=0, separated=0, shadow=0, missingTop=0;
  for (let y=0;y<360;y++) for (let x=0;x<640;x++) {
    const k=(y*640+x)*4;
    if (x>285&&x<350&&y>130&&y<200 && distance(s[5],s[0],k)<15 && distance(s[1],s[0],k)>30) hole++;
    if (x>270&&x<370&&y>120&&y<220 && s[2][k+2]-s[1][k+2]>40) heat++;
    if (x<260&&x>130&&y<145 && distance(s[3],s[0],k)>35) separated++;
    if ((x<255||x>385||y>265||y<75) && distance(s[5],s[1],k)>15) shadow++;
  }
  for(let y=90;y<130;y++) for(let x=290;x<350;x++) { const k=(y*640+x)*4; if(distance(s[3],s[0],k)<15 && distance(s[1],s[0],k)>30) missingTop++; }
  console.log(args[i+1],{hole,heat,separated,shadow,missingTop});
  assert.ok(missingTop>500,"stump upper half is clipped");
  assert.ok(hole>30,"see background through bore");
  assert.ok(heat>100,"hot rim");
  assert.ok(separated>500,"displaced upper half");
  assert.ok(shadow>10,"shadow changes through bore");
  let mask=0, visible=0, middle=0, retained=0;
  for (let k=0;k<s[1].length;k+=4) {
    if (distance(s[1],s[0],k)<45) continue;
    if (distance(s[6],s[0],k)<9) {
      mask++;
      if (distance(s[7],s[6],k)<10) middle++;
      if (distance(s[7],s[1],k)<10) visible++;
    } else if (distance(s[6],s[1],k)<9) retained++;
  }
  console.log(args[i+1], {mask, middle, visible, retained});
  assert.ok(mask>1000 && middle>0.12*mask && visible>0.12*mask,"hidden and dithered surfaces");
  assert.ok(retained>10,"hidden surface still casts a shadow");
  assert.deepEqual(s[8],s[1],"visible beyond fade");
  assert.deepEqual(s[9],s[1],"no fade leakage after reuse");
  let relit=0, outer=0, clipped=0;
  for (let k=0;k<s[1].length;k+=4) {
    if (distance(s[1],s[10],k)>15) relit++;
    if (distance(s[10],s[11],k)>15) outer++;
    if (distance(s[11],s[12],k)>30) clipped++;
  }
  console.log(args[i+1], {relit, outer, clipped});
  assert.ok(relit>5000 && outer>100 && clipped>5000, "physical light, outer shadow and clip distance");
  sets.push(s);
}
for (const s of sets.slice(1)) for (const n of [2,3,6,7,10,11,12]) {
  let error=0;
  for(let k=0;k<s[n].length;k+=4) error+=distance(s[n],sets[0][n],k);
  const mean=error/(640*360*3);
  console.log(`frame ${n} mean error ${mean}`);
  assert.ok(mean<3,"mesh backend parity");
}
