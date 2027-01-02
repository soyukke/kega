
const CSG_SURFACE = `
float csg_noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  float n = dot(i, vec3(1.0, 57.0, 113.0));
  vec4 a = vec4(n, n + 1.0, n + 57.0, n + 58.0);
  a -= floor(a / 289.0) * 289.0;
  a = (a * 34.0 + 1.0) * a;
  a -= floor(a / 289.0) * 289.0;
  a = fract(a / 41.0);
  vec4 b = vec4(n + 113.0, n + 114.0, n + 170.0, n + 171.0);
  b -= floor(b / 289.0) * 289.0;
  b = (b * 34.0 + 1.0) * b;
  b -= floor(b / 289.0) * 289.0;
  b = fract(b / 41.0);
  return mix(mix(mix(a.x, a.y, f.x), mix(a.z, a.w, f.x), f.y), mix(mix(b.x, b.y, f.x), mix(b.z, b.w, f.x), f.y), f.z);
}
float csg_fbm(vec3 p) { return csg_noise(p) * 0.57 + csg_noise(p * 2.03) * 0.29 + csg_noise(p * 4.07) * 0.14; }
vec3 csg_interior(vec3 p) {
  vec3 cell = abs(fract(p * 2.5 + 0.5) - 0.5);
  float steel = 1.0 - smoothstep(0.018, 0.045, min(cell.x, min(cell.y, cell.z)));
  float grain = 0.5 + 0.5 * sin(p.x * 83.0 + sin(p.z * 61.0)) * sin(p.y * 79.0);
  return mix(vec3(0.075, 0.063, 0.052) * (0.7 + grain * 0.6), vec3(0.018, 0.022, 0.026), steel);
}
vec4 csg_surface(vec3 p, vec4 plane, vec4 settings, vec4 caps[48]) {
  if (settings.x < 0.5 && settings.z < 0.5) { return vec4(0.0, 0.0, 0.0, 1.0); }
  float dark = 1.0;
  vec3 emission = vec3(0.0, 0.0, 0.0);
  float rough = (csg_fbm(p * 7.0) * 2.0 - 1.0);
  if (settings.x > 0.5) {
    float edge = dot(p, plane.xyz) - plane.w + rough * 0.006;
    if (edge < 0.0) { discard; }
    dark *= 1.0 - settings.y * (1.0 - smoothstep(0.0, 0.08, edge)) * 0.85;
  }
  for (int k = 0; k < 16; k++) {
    if (float(k) >= settings.z) { break; }
    vec4 a = caps[k * 3];
    if (a.w <= 0.0) { continue; }
    vec4 b = caps[k * 3 + 1];
    vec4 c = caps[k * 3 + 2];
    vec3 ab = b.xyz - a.xyz;
    float h = clamp(dot(p - a.xyz, ab) / max(dot(ab, ab), 0.00000001), 0.0, 1.0);
    float noise = rough * 0.65 + sin(p.x * 43.0 + p.y * 31.0) * sin(p.z * 37.0) * 0.35;
    float edge = length(p - a.xyz - ab * h) - a.w + noise * min(a.w * 0.08, c.x * 0.4);
    if (edge < 0.0) { discard; }
    float rim = 1.0 - smoothstep(0.0, c.x, edge);
    float heat = clamp(b.w, 0.0, 1.0);
    vec3 blackbody = mix(vec3(0.45, 0.008, 0.001), vec3(3.0, 0.28, 0.008), smoothstep(0.0, 0.4, heat));
    blackbody = mix(blackbody, vec3(12.0, 7.0, 2.5), smoothstep(0.4, 1.0, heat));
    emission += blackbody * heat * rim;
    dark *= 1.0 - rim * 0.6;
  }
  return vec4(emission, dark);
}
`;
function applyMeshCuts(copy, mesh) {
  if (!mesh.clip && !mesh.melts && !copy.csg) return;
  if (!copy.csg) {
    copy.csg = {
      cutInverse: { value: new THREE.Matrix4() },
      cutPlane: { value: new THREE.Vector4() },
      cutSettings: { value: new THREE.Vector4() },
      cutCapsules: { value: Array.from({length: 48}, () => new THREE.Vector4()) },
    };
    copy.object.traverse(node => {
      if (!node.isMesh) return;
      const material = node.material;
      const before = material.onBeforeCompile;
      const key = material.customProgramCacheKey.bind(material);
      material.customProgramCacheKey = () => key() + "/mesh-cuts" + (material.userData.kegaNearFade ? "/fade" : "");
      material.onBeforeCompile = shader => {
        before(shader);
        Object.assign(shader.uniforms, copy.csg);
        if (material.userData.kegaNearFade) fadeMeshShader(shader, material.userData.kegaNearFade);
        shader.vertexShader = "varying vec3 cutWorld;\n" + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\ncutWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
        shader.fragmentShader = "varying vec3 cutWorld; uniform mat4 cutInverse; uniform vec4 cutPlane; uniform vec4 cutSettings; uniform vec4 cutCapsules[48];\n" + CSG_SURFACE + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\nvec4 cut = csg_surface((cutInverse * vec4(cutWorld, 1.0)).xyz, cutPlane, cutSettings, cutCapsules);\nif (!gl_FrontFacing && (cutSettings.x > 0.5 || cutSettings.z > 0.5)) diffuseColor.rgb = csg_interior((cutInverse * vec4(cutWorld, 1.0)).xyz);\ndiffuseColor.rgb *= cut.a;");
        shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += cut.rgb;");
      };
      node.userData.cutOriginalSide = material.side;
      const depth = new THREE.MeshDepthMaterial({depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide});
      const distance = new THREE.MeshDistanceMaterial({side: THREE.DoubleSide});
      for (const shadow of [depth, distance]) {
        shadow.onBeforeCompile = shader => {
          Object.assign(shader.uniforms, copy.csg);
          shader.vertexShader = "varying vec3 cutWorld;\n" + shader.vertexShader;
          shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\ncutWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
          shader.fragmentShader = "varying vec3 cutWorld; uniform mat4 cutInverse; uniform vec4 cutPlane; uniform vec4 cutSettings; uniform vec4 cutCapsules[48];\n" + CSG_SURFACE + shader.fragmentShader;
          shader.fragmentShader = shader.fragmentShader.replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\ncsg_surface((cutInverse * vec4(cutWorld, 1.0)).xyz, cutPlane, cutSettings, cutCapsules);");
        };
        shadow.customProgramCacheKey = () => "mesh-cuts-shadow";
      }
      node.customDepthMaterial = depth;
      node.customDistanceMaterial = distance;
      material.needsUpdate = true;
    });
  }
  copy.object.traverse(node => {
    if (!node.isMesh) return;
    const side = mesh.clip || mesh.melts?.length ? THREE.DoubleSide : node.userData.cutOriginalSide;
    if (node.material.side !== side) { node.material.side = side; node.material.needsUpdate = true; }
  });
  const c = copy.csg;
  c.cutInverse.value.copy(copy.object.matrix).invert();
  c.cutPlane.value.set(...(mesh.clip?.slice(0,4) ?? [0,0,0,0]));
  c.cutSettings.value.set(mesh.clip ? 1 : 0, mesh.clip?.[4] ?? 0, Math.min(mesh.melts?.length ?? 0, 16), 0);
  c.cutCapsules.value.forEach(v => v.set(0,0,0,0));
  (mesh.melts ?? []).slice(0,16).forEach((m,i) => {
    c.cutCapsules.value[i*3].set(m[0],m[1],m[2],m[6]);
    c.cutCapsules.value[i*3+1].set(m[3],m[4],m[5],m[7]);
    c.cutCapsules.value[i*3+2].set(m[8],0,0,0);
  });
}
// 見た目: 空・光・材質・ポストエフェクト。kizu から来る形 (engine/kizu/engine/scene.kizu) を描く。
// 不透明な箱は材質ごとの InstancedMesh で、玉・円柱・輪・透ける形は使い回す Mesh で描く。
// 材質は汎用の 4 つ (無地・金属・ガラス・発光) と、ゲームが足す物 (createLook の materials)。ゲームは patterned で
// 世界の位置から決まる模様を付けられる (箱の大きさに関係なく同じ密度になり、毎回同じ絵になる)。

import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";

const M = 1 / 1000;
const CAPACITY = 4096;

// kizu の scene.kizu の material_* と同じ番号 (16 から先はゲームが足す)。
const PLAIN = 0;
const METAL = 1;
const GLASS = 2;
const GLOW = 3;

// 形の種類 (scene.kizu の shape_*)。
const BLOCK = 0;
const BALL = 1;
const CYLINDER = 2;
const RING = 3;
const OPAQUE = 1000;

// set_sky の映り込みを作り直す色の刻みと、覚えておく環境マップの数。
const SKY_STEP = 0.02;
const SKY_MAPS = 8;
// set_sun の映り込みを作り直す向きの刻み (度)。Look の向きからの差を丸める。
const SUN_STEP = 5;

// 光と空。kizu の Look (engine/kizu/engine/look.kizu) を look_values の順の数の列で受け取る (wasm の look が give_look で渡す)。
// sun: 太陽の高さと方角 (度)・色・強さ。ambient: 空と地面からの光。sky: 空の色 (天頂・地平線・地面)、太陽のにじみ (glow)、
// 太陽の玉の強さ (disk)、地平線から天頂への色の移り方 (curve)、雲 (clouds。amount が 0 なら出さない)。fog: 霞。exposure: 露出。
// bloom: 光のにじみ。shadow: 影の地図の大きさ・見ている所からの範囲 (m)・奥行き。
// finish: 仕上げ (変えない値なら掛けない)。skyLight: 空から届く光と映り込みの割合。occlusion: 物が込み合った所を暗くする (0 なら掛けない)。
// skyAmbient: 空から面に届く光に掛ける色 (線形。既定の白と 1 なら null)。skyReflect: 空の映り込みに掛ける強さ。
// reflect: 映り込みの絵 (Look の reflect_image。無ければ null)。turn は写真の横の向き (日の向きを絵の真ん中に合わせた割合)、share は面に届く光に写真を混ぜる割合。
// skyFill: 空から面に届く光を空の色から作る重み (Look の sky_source が空の色の時。上・横の天頂・横の地面・下。決め打ちの色なら null)。
// glow: にじみの重ね方 (mode 0 なら bloom を使い、1 ソフトライト・2 スクリーン・3 足し算は表示の色に重ねる)。levels は 1/2..1/128 の段の重み (正規化した後)。
// style 1 (Look の glow_style_godot) なら Godot 4 の作り方 (GodotGlowPass)。
export function lookOf(v) {
  const three = (at) => [v[at], v[at + 1], v[at + 2]];
  const finish = { vignette: v[38], saturation: v[36], contrast: v[37], lift: three(40) };
  const plain = finish.vignette === 0 && finish.saturation === 1 && finish.contrast === 1 && finish.lift.every((x) => x === 0);
  return {
    sun: { elevation: v[0], azimuth: v[1], color: v[2], intensity: v[3] },
    ambient: { sky: v[4], ground: v[5], intensity: v[6] },
    sky: {
      zenith: three(7),
      horizon: three(10),
      ground: three(13),
      glow: three(16),
      disk: v[19],
      curve: v[20],
      clouds: { amount: v[21], color: three(23), shade: three(26), scale: v[22] },
    },
    fog: { color: v[29], near: v[30], far: v[31], density: Math.max(v[48] ?? 0, 0), sky: Math.min(Math.max(v[49] ?? 0, 0), 1) },
    exposure: v[32],
    shadow: { size: v[33], range: v[34], far: v[35], outer: v[86] ?? 0, outerSize: v[87] ?? 0 },
    finish: plain ? null : finish,
    skyLight: v[39],
    occlusion: v[43] > 0 ? { strength: v[43], reach: v[44] } : null,
    bloom: { strength: v[45], radius: v[46], threshold: v[47] },
    skyAmbient: (v[50] ?? 1) === 1 && (v[51] ?? 0xffffff) === 0xffffff ? null : new THREE.Color(v[51]).multiplyScalar(v[50]),
    skyReflect: v[52] ?? 1,
    reflect: (v[88] ?? -1) >= 0 ? { image: v[88], turn: (v[1] + (v[89] ?? 0)) / 360 + 0.5, share: Math.min(Math.max(v[90] ?? 0, 0), 1) } : null,
    glow: { mode: Math.min(Math.max(v[53] ?? 0, 0), 3), intensity: v[54] ?? 0.8, bloom: v[55] ?? 0, threshold: v[56] ?? 1, scale: Math.max(v[57] ?? 2, 0.0001), levels: v[63] === undefined ? [0, 0, 1, 0, 1, 0, 0] : [0, 1, 2, 3, 4, 5, 6].map((k) => v[63 + k]), style: v[70] ?? 0, cap: v[91] > 0 ? Math.min(v[91], 16384) : 16384 },
    msaa: v[58] ?? 4,
    skyFill: (v[59] ?? 0) > 0 ? [v[59], v[60], v[61], v[62]] : null,
    white: (v[71] ?? 0) > 0 ? Math.max(v[71], 1) : 0,
    compat: (v[72] ?? 0) === 1,
    shade: (v[73] ?? 0) === 1 || v[73] === 2,
    sunPass: v[73] === 2,
    sunSpecular: v[74] ?? 1,
    near: Math.max(v[80] ?? 0, 0),
    canopy: Math.min(Math.max(v[81] ?? 0, 0), 1),
    canopyRange: Math.max(v[82] ?? 48, 1),
    clipNear: v[92] ?? 0.1,
    clipFar: v[85] ?? 1500,
    physical: v[73] === 3,
    heightFalloff: Math.max(v[83] ?? 0, 0),
    mie: Math.max(v[84] ?? 0, 0),
    procedural: (v[75] ?? 0) === 1 ? { groundHorizon: three(76), groundCurve: v[79] } : null,
  };
}

// tonemap_white: ACES の後で割る ACES(1.8 x 白) (Godot の ACES と同じ)。白の指定が無ければ 1 (割らない)。
const acesCurve = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const whiteDivisor = (spec) => (spec.white > 0 ? acesCurve(1.8 * spec.white) : 1);
const glslFloat = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
// 白の指定がある時だけ shader に足す割り算 (無ければ空にして、今までと同じ shader にする)。
const byWhite = (spec) => (whiteDivisor(spec) === 1 ? "" : ` / ${glslFloat(whiteDivisor(spec))}`);

// 霞: FogExp2 (Look の fog_density が 0 より大きい時) を「1 - exp(-濃さ × カメラからの距離)」にする (three.js の元は濃さと奥行きの 2 乗)。
// 距離は画素ごとに出す (頂点の距離を補間すると、大きな板の真ん中が遠く出る)。
const FOG_POSITION = "#if defined( USE_FOG ) && defined( FOG_EXP2 )\n\tvarying vec3 vFogPosition;\n#endif\n";
THREE.ShaderChunk.fog_pars_vertex = FOG_POSITION + THREE.ShaderChunk.fog_pars_vertex;
THREE.ShaderChunk.fog_pars_fragment = FOG_POSITION + THREE.ShaderChunk.fog_pars_fragment;
THREE.ShaderChunk.fog_vertex = THREE.ShaderChunk.fog_vertex + "\n#if defined( USE_FOG ) && defined( FOG_EXP2 )\n\tvFogPosition = mvPosition.xyz;\n#endif";
THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace("fogDensity * fogDensity * vFogDepth * vFogDepth", "fogDensity * length( vFogPosition )");
const FOG_FRAGMENT = THREE.ShaderChunk.fog_fragment;
const FOG_PARS_FRAGMENT = THREE.ShaderChunk.fog_pars_fragment;

// 日の向きと霞。Look の値は文字にして shader に埋め、替えたコマだけ uniform で上書きする。
// kegaSunWay は set_sun の向き (xyz) と映り込みの絵の横の向き (w) で、向きが 0 なら Look のまま。
// kegaSunTint (日の色) と kegaHaze (x 霞の始まり m・y が 1 なら使う) は、set_sun・set_env・set_sky のどれかを呼んだコマの光を受けない材質の霞。
// WHY: 霞は three.js の材質にも掛かる。three.js は材質ごとに uniform を写すが、ベクトルの型でない素の object は写さず同じ物を読む。
const SUN_PARS = `
#ifndef KEGA_SUN_WAY
#define KEGA_SUN_WAY
uniform vec4 kegaSunWay;
uniform vec3 kegaSunTint;
uniform vec2 kegaHaze;
#endif
`;
function sunUniforms() {
  const shared = { kegaSunWay: { value: { x: 0, y: 0, z: 0, w: 0 } }, kegaSunTint: { value: { x: 0, y: 0, z: 0 } }, kegaHaze: { value: { x: 0, y: 0 } } };
  for (const { uniforms } of [{ uniforms: THREE.UniformsLib.fog }, ...Object.values(THREE.ShaderLib)]) Object.assign(uniforms, shared);
  return shared;
}
const sunWay = (target, elevation, azimuth) => target.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elevation), THREE.MathUtils.degToRad(azimuth));

// 空から面に届く光 (環境マップの放射照度) と映り込み (環境マップの輝度) に、Look の sky_ambient・sky_reflect を掛ける。
// 掛ける値は 1 ページで変わらないので、文字にして chunk に埋める (既定の値なら元の chunk のまま)。
const LIGHTS_FRAGMENT_MAPS = THREE.ShaderChunk.lights_fragment_maps;
const LIGHTS_FRAGMENT_BEGIN = litLamps(THREE.ShaderChunk.lights_fragment_begin);
const LIGHTS_PARS_BEGIN = THREE.ShaderChunk.lights_pars_begin;
function glslNumber(x) {
  const text = Number(x).toPrecision(9);
  return text.includes(".") || text.includes("e") ? text : `${text}.0`;
}
// WHY: 灯りの数が変わると材質を全部作り直すので、ゲームは消えた灯りも残す。光の届かない点とスポットの計算は画素ごとに飛ばす。
function litLamps(chunk) {
  const sun = chunk.indexOf("#if ( NUM_DIR_LIGHTS > 0 )");
  return swapped(chunk.slice(0, sun), "\t\tRE_Direct(", "\t\tif ( directLight.visible ) RE_Direct(") + chunk.slice(sun);
}
function skyLightChunk(ambient, reflect, fill) {
  let chunk = LIGHTS_FRAGMENT_MAPS;
  if (ambient) chunk = chunk.replace("getIBLIrradiance( geometryNormal );", `getIBLIrradiance( geometryNormal ) * vec3( ${[ambient.r, ambient.g, ambient.b].map(glslNumber).join(", ")} );`);
  if (fill) chunk = chunk.replace("getIBLIrradiance( geometryNormal )", "kegaSkyIrradiance( geometryNormal )");
  if (reflect !== 1) {
    const r = glslNumber(reflect);
    chunk = chunk
      .replace("material.anisotropyB, material.anisotropy );", `material.anisotropyB, material.anisotropy ) * ${r};`)
      .replace("getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );", `getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * ${r};`)
      .replace("material.clearcoatRoughness );", `material.clearcoatRoughness ) * ${r};`);
  }
  return chunk;
}

// 空から面に届く光を空の色から作る (Look の sky_source が空の色の時): Mac・Windows の shader の sky_irradiance と同じ式。
// 空の色 (天頂・地平線・地面、sky_light を掛けた物) と重みは、場面に足した LightProbe の係数の 0..4 番で渡す (係数としては使わない)。
const SKY_FILL_PARS = `
#if defined( USE_LIGHT_PROBES )
vec3 kegaSkyIrradiance( const in vec3 normal ) {
	vec3 n = inverseTransformDirection( normal, viewMatrix );
	vec3 hor = lightProbe[ 1 ];
	vec3 top = hor + ( lightProbe[ 0 ] - hor ) * lightProbe[ 3 ].x;
	vec3 middle = hor + ( lightProbe[ 0 ] - hor ) * lightProbe[ 3 ].y + ( lightProbe[ 2 ] - hor ) * lightProbe[ 3 ].z;
	vec3 bottom = hor + ( lightProbe[ 2 ] - hor ) * lightProbe[ 4 ].x;
	return PI * ( n.y >= 0.0 ? mix( middle, top, n.y ) : mix( middle, bottom, - n.y ) );
}
#else
vec3 kegaSkyIrradiance( const in vec3 normal ) {
	return vec3( 0.0 );
}
#endif
`;
function skyFillChunks(fill) {
  THREE.ShaderChunk.lights_pars_begin = fill ? LIGHTS_PARS_BEGIN + SKY_FILL_PARS : LIGHTS_PARS_BEGIN;
  THREE.ShaderChunk.lights_fragment_begin = fill
    ? LIGHTS_FRAGMENT_BEGIN.replace("irradiance += getLightProbeIrradiance( lightProbe, geometryNormal );", "")
    : LIGHTS_FRAGMENT_BEGIN;
}
function setSkyFill(probe, fill, zenith, horizon, ground, light) {
  const c = probe.sh.coefficients;
  c[0].set(...zenith.map((v) => v * light));
  c[1].set(...horizon.map((v) => v * light));
  c[2].set(...ground.map((v) => v * light));
  c[3].set(fill[0], fill[1], fill[2]);
  c[4].set(fill[3], 0, 0);
}

// WHY: 風景写真 (Look の reflect_image) は環境マップの差し口で読む。画像を全部持つ材質は差し口を 16 まで使い切るので、新しく足せない。
const ENVMAP_PARS = THREE.ShaderChunk.envmap_physical_pars_fragment;
let mirrorReflect = null;
function swapped(text, from, to) {
  if (!text.includes(from)) throw new Error(`Missing shader text: ${from}`);
  return text.replaceAll(from, () => to);
}
const coatShade = (share) => (mirrorReflect === null ? "" : `\n#ifdef USE_CLEARCOAT\n\tclearcoatSpecularIndirect *= ${share};\n#endif`);
const mirrorPars = (spec) => `${SUN_PARS}
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
vec2 kegaMirrorSpot( vec3 d ) {
	float z = abs( d.z ) < 0.00001 ? 0.00001 : d.z;
	vec2 spot = vec2( fract( ${glslNumber(spec.reflect.turn - Math.floor(spec.reflect.turn))} - atan( d.x, z ) * 0.15915494 ), atan( length( vec2( d.x, z ) ), d.y ) * 0.31830989 );
	if ( kegaSunWay.xyz != vec3( 0.0 ) ) spot.x = fract( kegaSunWay.w - atan( d.x, z ) * 0.15915494 );
	return spot;
}
vec3 kegaMirrorPatch( vec3 cell, vec2 spot ) {
	float wide = float( textureSize( envMap, 0 ).x );
	vec2 inside = cell.z * wide * vec2( 1.0, 0.5 ) - 2.0;
	return textureLod( envMap, ( cell.xy * wide + 1.0 + spot * inside ) / vec2( wide, wide * 0.75 ), 0.0 ).rgb * envMapIntensity;
}
vec3 kegaMirrorCell( float k ) {
	if ( k < 0.5 ) return vec3( 0.0, 0.0, 1.0 );
	if ( k < 1.5 ) return vec3( 0.0, 0.5, 0.5 );
	return k < 3.5 ? vec3( k * 0.25, 0.5, 0.25 ) : vec3( k * 0.125, 0.625, 0.125 );
}
vec3 kegaMirrorSeen( vec3 d, float rough ) {
	vec3 dx = dFdx( d );
	vec3 dy = dFdy( d );
	float wide = sqrt( max( dot( dx, dx ), dot( dy, dy ) ) );
	float at = clamp( 7.0 + log2( max( max( rough * rough, 0.5 * wide ), 0.000001 ) ), 0.0, 7.0 );
	float low = min( floor( at ), 6.0 );
	vec2 spot = kegaMirrorSpot( d );
	return mix( kegaMirrorPatch( kegaMirrorCell( low ), spot ), kegaMirrorPatch( kegaMirrorCell( low + 1.0 ), spot ), at - low );
}
#else
vec3 kegaMirrorSeen( vec3 d, float rough ) {
	return vec3( 0.0 );
}
#endif
`;
function mirrorChunks(spec) {
  const chunks = THREE.ShaderChunk;
  const { share } = spec.reflect;
  mirrorReflect = spec.skyLight * spec.skyReflect;
  chunks.envmap_physical_pars_fragment = mirrorPars(spec) + swapped(
    swapped(ENVMAP_PARS, "vec4 envMapColor = textureCubeUV( envMap, worldNormal, 1.0 );\n\t\t\treturn PI * envMapColor.rgb * envMapIntensity;", "return PI * kegaMirrorPatch( vec3( 0.5, 0.6875, 0.125 ), kegaMirrorSpot( worldNormal ) );"),
    "vec4 envMapColor = textureCubeUV( envMap, reflectVec, roughness );\n\t\t\treturn envMapColor.rgb * envMapIntensity;",
    `return kegaMirrorSeen( reflectVec, roughness ) * ${glslNumber(spec.skyLight)};`,
  );
  chunks.lights_physical_pars_fragment = swapped(chunks.lights_physical_pars_fragment, "multiScattering * cosineWeightedIrradiance", "multiScattering * radiance");
  if (spec.canopy > 0) chunks.aomap_fragment = swapped(chunks.aomap_fragment, "reflectedLight.indirectSpecular *= kegaOpen;", `reflectedLight.indirectSpecular *= kegaOpen;${coatShade("kegaOpen")}`);
  if (spec.skyFill && share > 0) {
    chunks.lights_fragment_maps = swapped(chunks.lights_fragment_maps, "kegaSkyIrradiance( geometryNormal )", `mix( kegaSkyIrradiance( geometryNormal ), getIBLIrradiance( geometryNormal ), ${glslNumber(share)} )`);
  }
  if (spec.shade) {
    chunks.lights_fragment_maps = swapped(chunks.lights_fragment_maps, "kegaGodotRadiance( normalize( kegaToward ), sqrt( kegaRough ) * 5.0 )", "kegaMirrorSeen( normalize( kegaToward ), kegaRough )");
  }
}
const MIRROR_BAKE = `
uniform sampler2D raw;
uniform sampler2D envMap;
uniform vec3 blend;
#ifdef ENVMAP_TYPE_CUBE_UV
#include <cube_uv_reflection_fragment>
#endif
void main() {
  ivec2 at = ivec2( gl_FragCoord.xy );
  int wide = textureSize( raw, 0 ).x;
  ivec2 block = at / 8;
  ivec2 mark = block.y < wide / 16 ? ivec2( wide * 5 / 8, wide * 11 / 16 ) : ivec2( wide * 3 / 4, wide * 5 / 8 );
  float gain = exp2( floor( texelFetch( raw, mark + block, 0 ).r * 15.9375 + 0.5 ) - 8.0 );
  vec3 c = texelFetch( raw, at, 0 ).rgb;
  vec3 light = gain * mix( pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), c / 12.92, vec3( lessThanEqual( c, vec3( 0.04045 ) ) ) );
  ivec2 inside = at - ivec2( wide / 2, wide * 11 / 16 );
  if ( inside.x >= 0 && inside.y >= 0 && inside.x < wide / 8 && inside.y < wide / 16 ) {
    light *= blend.x;
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec2 spot = ( vec2( inside ) - 0.5 ) / ( float( wide ) * vec2( 0.125, 0.0625 ) - 2.0 );
      float turn = 6.2831853 * ( blend.z - spot.x );
      float low = 3.14159265 * spot.y;
      light = mix( textureCubeUV( envMap, vec3( sin( low ) * sin( turn ), cos( low ), sin( low ) * cos( turn ) ), 1.0 ).rgb, light, blend.y );
    #endif
  }
  gl_FragColor = vec4( light, 1.0 );
}`;
// 日を動かすコマの空の映り込み: 天頂と地平線の重み (weights の赤と緑) に空の色を掛け、その向きの日・地面・雲 (rest) に足す。色は丸めない。
function makeSkyBlend(renderer, weights) {
  const { width, height } = weights.image;
  const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, generateMipmaps: false, depthBuffer: false });
  target.texture.mapping = THREE.CubeUVReflectionMapping;
  const uniforms = { weights: { value: weights }, rest: { value: null }, zenith: { value: new THREE.Vector3() }, horizon: { value: new THREE.Vector3() } };
  const pass = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    vertexShader: "void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
    fragmentShader: `
uniform sampler2D weights;
uniform sampler2D rest;
uniform vec3 zenith;
uniform vec3 horizon;
void main() {
  ivec2 at = ivec2( gl_FragCoord.xy );
  vec2 share = texelFetch( weights, at, 0 ).rg;
  gl_FragColor = vec4( texelFetch( rest, at, 0 ).rgb + zenith * share.r + horizon * share.g, 1.0 );
}`,
  }));
  return (rest, zenith, horizon) => {
    uniforms.rest.value = rest;
    uniforms.zenith.value.set(...zenith);
    uniforms.horizon.value.set(...horizon);
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    pass.render(renderer);
    renderer.setRenderTarget(before);
    return target.texture;
  };
}
const mirrorFits = (wide, high) => [128, 256, 512, 1024, 2048].includes(wide) && wide * 3 === high * 4;
function makeMirror(renderer, spec, image, sky, turn) {
  const wide = image.naturalWidth ?? image.width;
  const raw = new THREE.Texture(image);
  raw.flipY = false;
  raw.generateMipmaps = false;
  raw.minFilter = raw.magFilter = THREE.NearestFilter;
  raw.needsUpdate = true;
  const target = new THREE.WebGLRenderTarget(wide, wide * 0.75, { type: THREE.HalfFloatType, generateMipmaps: false, depthBuffer: false });
  target.texture.mapping = THREE.CubeUVReflectionMapping;
  // WHY: three.js は環境マップの image の高さから段の数を出して shader に整数として書く。描く大きさは target の幅と高さで決まるので、ここは 2 の累乗の幅を渡す。
  target.texture.image.height = wide;
  const defines = {};
  if (sky) {
    const top = Math.log2(sky.image.height) - 2;
    Object.assign(defines, { ENVMAP_TYPE_CUBE_UV: "", CUBEUV_TEXEL_WIDTH: 1 / (3 * Math.max(2 ** top, 112)), CUBEUV_TEXEL_HEIGHT: 1 / sky.image.height, CUBEUV_MAX_MIP: glslFloat(top) });
  }
  const pass = new FullScreenQuad(new THREE.ShaderMaterial({
    defines,
    uniforms: { raw: { value: raw }, envMap: { value: sky }, blend: { value: new THREE.Vector3(spec.skyLight, spec.reflect.share, turn) } },
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    vertexShader: "void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
    fragmentShader: MIRROR_BAKE,
  }));
  const bake = () => {
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    pass.render(renderer);
    renderer.setRenderTarget(before);
  };
  bake();
  target.scissorTest = true;
  target.scissor.set(wide / 2, (wide * 11) / 16, wide / 8, wide / 16);
  return {
    image,
    texture: target.texture,
    mixSky(next, turn) {
      pass.material.uniforms.envMap.value = next;
      pass.material.uniforms.blend.value.z = turn;
      bake();
    },
    dispose() {
      raw.dispose();
      target.dispose();
      pass.material.dispose();
      pass.dispose();
    },
  };
}

// Look の shade_style_compatibility: Godot 4.6 の Compatibility の StandardMaterial3D と同じ式 (Mac・Windows の shade_godot と同じ)。
// 光は Burley の拡散と Godot の GGX、映り込みは Godot と同じく露出とトーンマップを掛けた空を cubemap の段の輪の平均で読む。
// 空の天頂・地平線 (set_sky) と露出 (set_env) は LightProbe の係数の 5・6・7 番で渡す (係数としては使わない)。ほかは文字にして埋める。
const LIGHTS_PHYSICAL_PARS = THREE.ShaderChunk.lights_physical_pars_fragment;
const godotLinear = (c) => c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878);
function godotTint(target, hex) {
  return target.setRGB(godotLinear(((hex >> 16) & 255) / 255), godotLinear(((hex >> 8) & 255) / 255), godotLinear((hex & 255) / 255));
}
// 影を落とす日 (Look の shade_style_compatibility_shadow): Godot の Compatibility は日を別の pass で描き、露出を掛けた sRGB の値で足す。
// 方向の光 (日) の分を kegaSun に分けておき、霞の後で足した値を光の強さに戻す (Mac・Windows の joined と同じ)。仕上げの pass が無い
// Compatibility (にじみも adjustment も無い) は pass ごとにトーンマップしてから足すので、足した表示の色を CompatPass が出すよう ACES を逆に解く。
const INTO = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
const BACK = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
function inverse3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [[(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det], [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det], [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det]];
}
const glslMat3 = (m) => `mat3( ${[0, 1, 2].map((col) => `vec3( ${[0, 1, 2].map((row) => glslNumber(m[row][col])).join(", ")} )`).join(", ")} )`;
function sunPassPars(spec) {
  const join = !spec.compat ? 0 : spec.glow.mode > 0 && spec.glow.intensity > 0 ? 1 : compatAdjusts(spec) ? 1 : 2;
  const limit = spec.compat ? (spec.glow.mode > 0 && spec.glow.intensity > 0 ? "4.0" : "1.0") : "1.0e9";
  return `
#define KEGA_SUN_PASS
vec3 kegaSun = vec3( 0.0 );
float kegaFogFactor = 0.0;
vec3 kegaSrgb( vec3 c ) { return max( 1.055 * pow( max( c, 0.0 ), vec3( 0.416666667 ) ) - 0.055, 0.0 ); }
vec3 kegaUnsrgb( vec3 s ) { return pow( ( max( s, 0.0 ) + 0.055 ) / 1.055, vec3( 2.4 ) ); }
vec3 kegaTone( vec3 c ) {
	vec3 v = ${glslMat3(INTO)} * ( c * 1.8 );
	v = ( v * ( v + 0.0245786 ) - 0.000090537 ) / ( v * ( 0.983729 * v + 0.4329510 ) + 0.238081 );
	return clamp( ${glslMat3(BACK)} * v / ${glslNumber(whiteDivisor(spec))}, 0.0, 1.0 );
}
vec3 kegaToneInverse( vec3 y ) {
	vec3 t = ${glslMat3(inverse3(BACK))} * ( y * ${glslNumber(whiteDivisor(spec))} );
	vec3 a = 1.0 - 0.983729 * t;
	vec3 b = 0.0245786 - 0.4329510 * t;
	vec3 c = - ( 0.000090537 + 0.238081 * t );
	vec3 v = ( - b + sqrt( max( b * b - 4.0 * a * c, 0.0 ) ) ) / ( 2.0 * a );
	return ${glslMat3(inverse3(INTO))} * v / 1.8;
}
vec3 kegaJoined( vec3 base, vec3 sun ) {
	float e = max( lightProbe[ 7 ].x / 1.08, 0.000001 );
#if ${join} == 2
	vec3 d = kegaSrgb( kegaTone( base * e ) ) + kegaSrgb( kegaTone( sun * e ) );
	return kegaToneInverse( kegaUnsrgb( min( d, 1.0 ) ) ) / e;
#else
	return kegaUnsrgb( min( kegaSrgb( base * e ) + kegaSrgb( sun * e ), ${limit} ) ) / e;
#endif
}
`;
}
const compatAdjusts = (spec) => spec.compat && spec.finish !== null && (spec.finish.saturation !== 1 || spec.finish.contrast !== 1);
const SUN_SPLIT_BEGIN = "#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )\n";
const SUN_SPLIT_END = "\t\tRE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );\n\t}\n\t#pragma unroll_loop_end\n#endif\n#if ( NUM_RECT_AREA_LIGHTS > 0 )";
// Look の sky_style_procedural: Godot 4.6 の Compatibility の ProceduralSkyMaterial (Mac・Windows の procedural_sky と同じ)。
// 天頂と地平線は zenith・horizon、日の色 x 強さは sunSky (sRGB の値)、ほかは文字にして埋める。
// sun は Look の日の向き。way は set_sun の向きを持つ uniform で、値が still なら Look のまま。
function proceduralSkyGlsl(spec, sun, way, still, zenith, horizon, sunSky) {
  const v3 = (a) => `vec3( ${a.map(glslNumber).join(", ")} )`;
  const p = spec.procedural;
  return `
	float kegaV = clamp( d.y, -1.0, 1.0 );
	if ( kegaV < 0.0 ) {
		color = mix( ${v3(spec.sky.ground)}, ${v3(p.groundHorizon)}, clamp( pow( 1.0 + kegaV, ${glslNumber(0.6 / Math.max(p.groundCurve, 0.0001))} ), 0.0, 1.0 ) );
	} else {
		color = mix( ${zenith}, ${horizon}, clamp( pow( 1.0 - kegaV, ${glslNumber(0.6 / Math.max(spec.sky.curve, 0.0001))} ), 0.0, 1.0 ) );
		float kegaToward = dot( ${v3([sun.x, sun.y, sun.z])}, d );
		if ( ${way} != ${still} ) kegaToward = dot( ${way}, d );
		if ( kegaToward > 0.8660254 ) color = mix( color, ${sunSky}, clamp( pow( ( kegaToward - 0.8660254 ) / ( 1.0 - 0.8660254 ), ${glslNumber(1.6 / Math.pow(0.15, 1.4))} ), 0.0, 1.0 ) );
	}
	color = color * ( color * ( color * 0.305306011 + 0.682171111 ) + 0.012522878 );`;
}
function sunSkyColor(color, power) {
  const energy = power / Math.PI;
  return [((color >> 16) & 255) / 255 * energy, ((color >> 8) & 255) / 255 * energy, (color & 255) / 255 * energy];
}
function godotShadePars(spec, sun) {
  const v3 = (a) => `vec3( ${a.map(glslNumber).join(", ")} )`;
  return `
${spec.sunPass ? sunPassPars(spec) : ""}${SUN_PARS}
float kegaAmount = 1.0;
float kegaMetal = 0.0;
float godotSchlick( const in float x ) {
	float m = 1.0 - x;
	float m2 = m * m;
	return m2 * m2 * m;
}
void RE_Direct_Godot( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	vec3 n = geometryNormal;
	vec3 v = geometryViewDir;
	vec3 l = directLight.direction;
	float cndl = max( dot( n, l ), 0.0 );
	float cndv = max( dot( n, v ), 0.0001 );
	vec3 h = normalize( v + l );
	float cndh = saturate( dot( n, h ) );
	float cldh = saturate( dot( l, h ) );
	float rough = material.roughness;
	float fd90 = 2.0 * cldh * cldh * rough - 0.5;
	reflectedLight.directDiffuse += directLight.color * material.diffuseColor * ( RECIPROCAL_PI * ( 1.0 + fd90 * godotSchlick( cndv ) ) * ( 1.0 + fd90 * godotSchlick( cndl ) ) * cndl );
	if ( rough > 0.0 ) {
		float a = rough * rough;
		float ah = cndh * a;
		float k = a / ( 1.0 - cndh * cndh + ah * ah );
		float g = 0.5 / mix( 2.0 * cndl * cndv, cndl + cndv, a );
		vec3 f0 = material.specularColor;
		vec3 f = f0 + ( saturate( 50.0 * f0.g ) - f0 ) * godotSchlick( cldh );
		reflectedLight.directSpecular += directLight.color * cndl * ( k * k * RECIPROCAL_PI ) * f * g * kegaAmount;
	}
	#ifdef USE_CLEARCOAT
		float dotNLcc = saturate( dot( geometryClearcoatNormal, l ) );
		clearcoatSpecularDirect += dotNLcc * directLight.color * BRDF_GGX_Clearcoat( l, v, geometryClearcoatNormal, material );
	#endif
}
void RE_IndirectSpecular_Godot( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	#ifdef USE_CLEARCOAT
		clearcoatSpecularIndirect += clearcoatRadiance * EnvironmentBRDF( geometryClearcoatNormal, geometryViewDir, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness );
	#endif
	vec2 fab = DFGApprox( geometryNormal, geometryViewDir, material.roughness );
	vec3 f0 = material.specularColor;
	reflectedLight.indirectSpecular += radiance * ( f0 * fab.x + clamp( 50.0 * f0.g, kegaMetal, 1.0 ) * fab.y );
	reflectedLight.indirectDiffuse += material.diffuseColor * irradiance * RECIPROCAL_PI;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Godot
#undef RE_IndirectSpecular
#define RE_IndirectSpecular RE_IndirectSpecular_Godot
#if defined( USE_LIGHT_PROBES )
vec3 kegaGodotFit( vec3 v ) {
	vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
	vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
	return a / b;
}
vec3 kegaGodotSky( vec3 d ) {
	const mat3 into = mat3( vec3( 0.59719, 0.07600, 0.02840 ), vec3( 0.35458, 0.90834, 0.13383 ), vec3( 0.04823, 0.01566, 0.83777 ) );
	const mat3 back = mat3( vec3( 1.60475, -0.10208, -0.00327 ), vec3( -0.53108, 1.10813, -0.07276 ), vec3( -0.07367, -0.00605, 1.07602 ) );
	float up = clamp( d.y, -1.0, 1.0 );
	vec3 color = up > 0.0 ? mix( lightProbe[ 6 ], lightProbe[ 5 ], pow( up, ${glslNumber(spec.sky.curve)} ) ) : mix( lightProbe[ 6 ], ${v3(spec.sky.ground)}, pow( - up, 0.4 ) );
	vec3 bare = color;
	color += ${v3(spec.sky.glow)} * pow( max( dot( d, ${v3([sun.x, sun.y, sun.z])} ), 0.0 ), 8.0 ) * 0.35;
	if ( kegaSunWay.xyz != vec3( 0.0 ) ) color = bare + ${v3(spec.sky.glow)} * pow( max( dot( d, kegaSunWay.xyz ), 0.0 ), 8.0 ) * 0.35;${spec.procedural ? proceduralSkyGlsl(spec, sun, "kegaSunWay.xyz", "vec3( 0.0 )", "lightProbe[ 5 ]", "lightProbe[ 6 ]", "lightProbe[ 8 ]") : ""}
	vec3 c = clamp( back * kegaGodotFit( into * ( color * ( lightProbe[ 7 ].x / 0.6 ) ) ) / ${glslNumber(whiteDivisor(spec))}, 0.0, 1.0 );
	c = max( 1.055 * pow( c, vec3( 0.416666667 ) ) - 0.055, 0.0 );
	return c * ( c * ( c * 0.305306011 + 0.682171111 ) + 0.012522878 );
}
vec3 kegaGodotLayer( vec3 d, int layer ) {
	if ( layer < 3 ) return kegaGodotSky( d );
	const float rings[ 8 ] = float[ 8 ]( 0.0638, 0.2419, 0.1941, 0.5833, 0.3588, 0.8869, 0.466, 1.055 );
	const float turns[ 6 ] = float[ 6 ]( 0.2617994, 1.3089969, 2.3561945, 3.4033920, 4.4505896, 5.4977871 );
	vec3 side = abs( d.y ) < 0.999 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 );
	vec3 t0 = normalize( cross( side, d ) );
	vec3 t1 = cross( d, t0 );
	vec3 sum = vec3( 0.0 );
	for ( int k = 0; k < 2; k ++ ) {
		float a = rings[ ( layer - 3 ) * 2 + k ];
		for ( int j = 0; j < 6; j ++ ) {
			sum += kegaGodotSky( d * cos( a ) + ( t0 * cos( turns[ j ] ) + t1 * sin( turns[ j ] ) ) * sin( a ) );
		}
	}
	return sum / 12.0;
}
vec3 kegaGodotRadiance( vec3 d, float lod ) {
	float at = clamp( lod, 0.0, 6.0 );
	float low = floor( at );
	vec3 c = kegaGodotLayer( d, int( low ) );
	if ( at > low ) c = mix( c, kegaGodotLayer( d, int( low ) + 1 ), at - low );
	return c;
}
#endif
`;
}
const GODOT_RADIANCE = `{
		vec3 kegaN = inverseTransformDirection( geometryNormal, viewMatrix );
		vec3 kegaV = inverseTransformDirection( geometryViewDir, viewMatrix );
		float kegaRough = material.roughness;
		vec3 kegaAmbient = ( irradiance + iblIrradiance ) * RECIPROCAL_PI;
		float kegaOcclusion = min( dot( kegaAmbient, vec3( 0.3, 0.59, 0.11 ) ) * 8.0, 1.0 );
		kegaOcclusion = max( min( ( 1.0 - kegaRough ) * kegaMetal * kegaOcclusion * 10.0, 1.0 ), kegaOcclusion );
		vec3 kegaToward = mix( reflect( - kegaV, kegaN ), kegaN, kegaRough * kegaRough );
		float kegaHorizon = min( 1.0 + dot( kegaToward, kegaN ), 1.0 );
		radiance += kegaGodotRadiance( normalize( kegaToward ), sqrt( kegaRough ) * 5.0 ) * ( kegaHorizon * kegaHorizon * kegaOcclusion * REFLECT );
	}`;
function godotShadeChunks(spec, sun) {
  THREE.ShaderChunk.lights_physical_pars_fragment = spec.shade ? LIGHTS_PHYSICAL_PARS + godotShadePars(spec, sun) : LIGHTS_PHYSICAL_PARS;
  THREE.ShaderChunk.fog_fragment = spec.shade && spec.sunPass
    ? FOG_FRAGMENT.replace("\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );\n#endif", "\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );\n\t#ifdef KEGA_SUN_PASS\n\tkegaFogFactor = fogFactor;\n\t#endif\n#endif\n#ifdef KEGA_SUN_PASS\n\tgl_FragColor.rgb = kegaJoined( gl_FragColor.rgb, kegaSun * ( 1.0 - kegaFogFactor ) );\n#endif")
    : FOG_FRAGMENT;
  if (!spec.shade) return;
  if (spec.sunPass) {
    THREE.ShaderChunk.lights_fragment_begin = swapped(
      swapped(THREE.ShaderChunk.lights_fragment_begin, SUN_SPLIT_BEGIN, `${SUN_SPLIT_BEGIN}\tvec3 kegaDiffuseBefore = reflectedLight.directDiffuse;\n\tvec3 kegaSpecularBefore = reflectedLight.directSpecular;\n`),
      SUN_SPLIT_END,
      SUN_SPLIT_END.replace("\n#endif\n#if ( NUM_RECT", "\n\tkegaSun = reflectedLight.directDiffuse - kegaDiffuseBefore + reflectedLight.directSpecular - kegaSpecularBefore;\n\treflectedLight.directDiffuse = kegaDiffuseBefore;\n\treflectedLight.directSpecular = kegaSpecularBefore;\n#endif\n#if ( NUM_RECT"),
    );
  }
  THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin
    .replace("IncidentLight directLight;", "IncidentLight directLight;\n#ifdef STANDARD\n\tmaterial.roughness = clamp( roughnessFactor, 0.0, 1.0 );\n\tkegaMetal = metalnessFactor;\n#endif")
    .replace("#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )\n", `#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )\n\tkegaAmount = ${glslNumber(spec.sunSpecular)};\n`);
  THREE.ShaderChunk.lights_fragment_maps = THREE.ShaderChunk.lights_fragment_maps.replace(
    /radiance \+= getIBLRadiance\( geometryViewDir, geometryNormal, material\.roughness \)[^;]*;/,
    GODOT_RADIANCE.replace("REFLECT", glslNumber(spec.skyLight * spec.skyReflect)),
  );
}

// 日の影と空の光を、木の多い場面に合わせる (Look の shadow_near・canopy)。Mac・Windows の shader の sun_reach・canopy_open と同じ式。
// 近くの影の地図と真上からの深さの地図は、強さ 0 の平行光の影として three.js に描かせ、順の番号で受け取る (0 日、1 近く、最後が真上)。
// どちらも 0 なら元の chunk のまま。
const AOMAP_FRAGMENT = THREE.ShaderChunk.aomap_fragment;
const SHADOWMAP_PARS_FRAGMENT = THREE.ShaderChunk.shadowmap_pars_fragment;
const CANOPY_SIZE = 256;
const SHADOW_CALL = "getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )";
const SUN_LOOP = "#pragma unroll_loop_start\n\tfor ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {";
const LOOP_END = "\n\t}\n\t#pragma unroll_loop_end";
// 平行光のループの中身を、日 (0 番) だけにする。ループの後ろは godotShadeChunks が書き足すので、中身の終わりはループの印で探す。
function sunAlone(chunk) {
  const from = chunk.indexOf(SUN_LOOP) + SUN_LOOP.length;
  const to = chunk.indexOf(LOOP_END, from);
  if (from < SUN_LOOP.length || to < 0) throw new Error("Missing shader text: the loop over directional lights");
  return `${chunk.slice(0, from)}\n\t\t#if UNROLLED_LOOP_INDEX == 0${chunk.slice(from, to)}\n\t\t#endif${chunk.slice(to)}`;
}
const SHADOW_MASK = THREE.ShaderChunk.shadowmask_pars_fragment;
const cascadeVisibility = (index) => `
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > ${index}
  float kegaCascade() {
    vec4 q = vDirectionalShadowCoord[0];
    vec3 offset = abs(q.xyz / q.w * 2.0 - 1.0);
    float extent = max(max(offset.x, offset.y), offset.z);
    float blend = smoothstep(0.69, 0.92, extent);
    float a = 1.0;
    float b = 1.0;
    if (blend < 1.0) {
      DirectionalLightShadow s = directionalLightShadows[0];
      a = getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowBias, s.shadowRadius, q);
    }
    if (blend > 0.0) {
      DirectionalLightShadow s = directionalLightShadows[${index}];
      b = getShadow(directionalShadowMap[${index}], s.shadowMapSize, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[${index}]);
    }
    return mix(a, b, blend);
  }
#endif
`;
function cascadeAccess(source) {
  const result = source.replace(/getShadow\( directionalShadowMap\[ i \],[^;]+?vDirectionalShadowCoord\[ i \] \)/,
    "(UNROLLED_LOOP_INDEX == 0 ? kegaCascade() : 1.0)");
  if (result === source) throw new Error("Missing directional shadow sampler");
  return result;
}
function physicalChunks(spec, sun) {
  THREE.ShaderChunk.shadowmask_pars_fragment = SHADOW_MASK;
  THREE.ShaderChunk.fog_pars_fragment = FOG_PARS_FRAGMENT;
  if (spec.physical) {
    THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
      /#if defined\( SHADOWMAP_TYPE_PCF \)[\s\S]*?#elif defined\( SHADOWMAP_TYPE_PCF_SOFT \)/,
      `#if defined( SHADOWMAP_TYPE_PCF )
        vec2 axis = vec2(1.0, 0.0);
        shadow = 0.0;
        for (int k = 0; k < 16; k++) {
          vec2 offset = axis * 2.25 * sqrt((float(k)+0.5)/16.0) / shadowMapSize;
          shadow += texture2DCompare(shadowMap, shadowCoord.xy + offset, shadowCoord.z);
          axis = mat2(-0.7373689,0.6754903,-0.6754903,-0.7373689)*axis;
        }
        vec2 border = abs(shadowCoord.xy*2.0-1.0);
        shadow = mix(shadow/16.0, 1.0, smoothstep(0.92,1.0,max(border.x,border.y)));
      #elif defined( SHADOWMAP_TYPE_PCF_SOFT )`);
  }
  if (spec.shadow.outer > 0 && spec.shadow.outer > spec.shadow.range) {
    const slot = 1 + Number(spec.near > 0) + Number(spec.canopy > 0);
    const chunks = THREE.ShaderChunk;
    const code = cascadeVisibility(slot);
    if (spec.near > 0) {
      chunks.shadowmap_pars_fragment = chunks.shadowmap_pars_fragment.replace("float kegaSunReach", code + "\nfloat kegaSunReach")
        .replace(/float far = getShadow\( directionalShadowMap\[ 0 \],[^;]+;/, "float far = kegaCascade();");
    } else {
      chunks.shadowmap_pars_fragment += code;
      chunks.lights_fragment_begin = cascadeAccess(chunks.lights_fragment_begin);
    }
    chunks.shadowmask_pars_fragment = cascadeAccess(SHADOW_MASK);
  }
  if (spec.heightFalloff === 0 && spec.mie === 0) return;
  const dir = sun.toArray().map(glslNumber).join(", ");
  const tint = new THREE.Color(spec.sun.color).multiplyScalar(spec.sun.intensity).toArray().map(glslNumber).join(", ");
  THREE.ShaderChunk.fog_pars_fragment = SUN_PARS + FOG_PARS_FRAGMENT;
  THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
    "gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );",
    `#ifdef FOG_EXP2
      vec3 fogRay = vFogPosition * mat3(viewMatrix);
      float fogSlope = clamp(fogRay.y * ${glslNumber(spec.heightFalloff)}, -12.0, 12.0);
      float optical = abs(fogSlope) < 0.001 ? 1.0-0.5*fogSlope : (1.0-exp(-fogSlope))/fogSlope;
      optical *= exp(clamp(-cameraPosition.y*${glslNumber(spec.heightFalloff)}, -12.0, 12.0));
      float mu = clamp(dot(normalize(fogRay), vec3(${dir})), -1.0, 1.0);
      #if defined( STANDARD ) && defined( USE_LIGHT_PROBES ) && NUM_DIR_LIGHTS > 0
        float hazeNear = lightProbe[4].y;
        vec3 hazeSun = directionalLights[0].color;
        bool hazeMoved = kegaSunWay.xyz != vec3(0.0);
      #else
        float hazeNear = ${glslNumber(spec.fog.near)};
        vec3 hazeSun = vec3(${tint});
        bool hazeMoved = kegaHaze.y > 0.0;
      #endif
      fogFactor = 1.0-exp(-fogDensity*max(length(fogRay)-hazeNear,0.0)*optical);
      vec3 hazeColor = fogColor + hazeSun*${glslNumber(spec.mie)}*0.05093/pow(1.36-1.2*mu,1.5);
      if (hazeMoved) {
        #if !( defined( STANDARD ) && defined( USE_LIGHT_PROBES ) && NUM_DIR_LIGHTS > 0 )
          hazeSun = kegaSunTint;
          fogFactor = 1.0-exp(-fogDensity*max(length(fogRay)-kegaHaze.x,0.0)*optical);
        #endif
        if (kegaSunWay.xyz != vec3(0.0)) mu = clamp(dot(normalize(fogRay), kegaSunWay.xyz), -1.0, 1.0);
        hazeColor = fogColor + hazeSun*${glslNumber(spec.mie)}*0.05093/pow(1.36-1.2*mu,1.5);
      }
      gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor, fogFactor);
    #else
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
    #endif`);
}

// WHY: 日の影の縁は 4x4 点の重み付きの平均で、影の地図を 1 点ずつ 16 回読んで比べると電話の GPU には重い。奥行きの絵なら GPU が 4 点をまとめて比べて混ぜるので、4 回読めば同じ値になる。
const SUN_DEPTH = `
		float getShadow( highp sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
			vec3 at = shadowCoord.xyz / shadowCoord.w;
			at.z += shadowBias;
			if ( at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0 || at.z > 1.0 ) return 1.0;
			vec2 f = fract( at.xy * shadowMapSize + 0.5 );
			vec2 w0 = 2.0 - f;
			vec2 w1 = 1.0 + f;
			vec2 p0 = at.xy + ( 1.0 / w0 - 1.0 - f ) / shadowMapSize;
			vec2 p1 = at.xy + ( 1.0 + f / w1 - f ) / shadowMapSize;
			return (
				w0.y * ( w0.x * textureLod( shadowMap, vec3( p0, at.z ), 0.0 ) + w1.x * textureLod( shadowMap, vec3( p1.x, p0.y, at.z ), 0.0 ) ) +
				w1.y * ( w0.x * textureLod( shadowMap, vec3( p0.x, p1.y, at.z ), 0.0 ) + w1.x * textureLod( shadowMap, vec3( p1, at.z ), 0.0 ) )
			) / 9.0;
		}`;
const sunByDepth = (spec) => !spec.physical && spec.near <= 0 && spec.canopy <= 0;
function comparedDepth(wide, high) {
  const depthTexture = new THREE.DepthTexture(wide, high);
  depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
  depthTexture.compareFunction = THREE.LessEqualCompare;
  return new THREE.WebGLRenderTarget(wide, high, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture });
}
// WHY: iOS のシミュレーターの WebKit は、奥行きの絵の比べ読みにいつも 0 を返し、エラーも出さないので、日なたまで影になる。名前では見分けられないので 1 画素で試す。
function comparesDepth(renderer) {
  const cast = comparedDepth(1, 1);
  const seen = new THREE.WebGLRenderTarget(1, 1);
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { deep: { value: cast.depthTexture } },
    vertexShader: "void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
    fragmentShader: "uniform highp sampler2DShadow deep; void main() { gl_FragColor = vec4( textureLod( deep, vec3( 0.5, 0.5, 0.25 ), 0.0 ), textureLod( deep, vec3( 0.5, 0.5, 0.75 ), 0.0 ), 0.0, 1.0 ); }",
    depthTest: false,
    depthWrite: false,
  }));
  const { depth } = renderer.state.buffers;
  const color = new Uint8Array(4);
  depth.setClear(0.5);
  renderer.setRenderTarget(cast);
  renderer.clear();
  depth.setClear(1);
  renderer.setRenderTarget(seen);
  quad.render(renderer);
  renderer.readRenderTargetPixels(seen, 0, 0, 1, 1, color);
  renderer.setRenderTarget(null);
  for (const each of [cast, seen, quad.material]) each.dispose();
  return color[0] > 200 && color[1] < 50;
}
function sunDepthChunks() {
  const chunks = THREE.ShaderChunk;
  for (const name of ["shadowmap_pars_fragment", "shadowmask_pars_fragment", "lights_fragment_begin"]) chunks[name] = swapped(chunks[name], "directionalShadowMap", "kegaSunDepth");
  const line = "uniform sampler2D kegaSunDepth[ NUM_DIR_LIGHT_SHADOWS ];";
  chunks.shadowmap_pars_fragment = swapped(chunks.shadowmap_pars_fragment, line, `${line.replace("sampler2D", "highp sampler2DShadow")}${SUN_DEPTH}`);
}
function shareSunDepth(lights) {
  const value = lights.map(({ shadow }) => {
    shadow.map = comparedDepth(shadow.mapSize.x, shadow.mapSize.y);
    shadow.camera.updateProjectionMatrix();
    return shadow.map.depthTexture;
  });
  for (const { uniforms } of [{ uniforms: THREE.UniformsLib }, ...Object.values(THREE.ShaderLib)]) (uniforms.lights ?? uniforms).kegaSunDepth = { value };
}

function nearSunGlsl(spec) {
  const deep = Math.max(spec.shadow.far - 1, 1);
  return `
float kegaSunReach( const in float facing ) {
  float far = getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
  vec3 q = vDirectionalShadowCoord[ 1 ].xyz;
  vec2 off = abs( q.xy * 2.0 - 1.0 );
  float rim = max( off.x, off.y );
  if ( rim >= 0.95 || q.z >= 1.0 ) return far;
  float turn = fract( 52.9829189 * fract( dot( floor( gl_FragCoord.xy ), vec2( 0.06711056, 0.00583715 ) ) ) ) * 6.2831853;
  float nl = clamp( facing, 0.05, 1.0 );
  float lean = min( sqrt( 1.0 - nl * nl ) / nl, 6.0 ) * ${glslNumber((2 * spec.near) / deep)};
  float bias = ${glslNumber(0.012 / deep)};
  float found = 0.0;
  float gap = 0.0;
  for ( int k = 0; k < 8; k ++ ) {
    float t = sqrt( ( float( k ) + 0.5 ) / 8.0 ) * ${glslNumber(0.05 / spec.near)};
    float a = float( k ) * 2.3999632 + turn;
    float d = unpackRGBAToDepth( texture2D( directionalShadowMap[ 1 ], q.xy + vec2( cos( a ), sin( a ) ) * t ) );
    if ( d < q.z - bias - lean * t ) { found += 1.0; gap += q.z - d; }
  }
  float spread = found > 0.0 ? clamp( gap / found * ${glslNumber(deep * 0.0046)}, 0.0, 0.1 ) * ${glslNumber(0.5 / spec.near)} : 0.0;
  spread = max( spread, ${glslNumber(0.75 / spec.shadow.size)} );
  float sum = 0.0;
  for ( int k = 0; k < 10; k ++ ) {
    float t = sqrt( ( float( k ) + 0.5 ) / 10.0 ) * spread;
    float a = float( k ) * 2.3999632 + turn;
    sum += texture2DCompare( directionalShadowMap[ 1 ], q.xy + vec2( cos( a ), sin( a ) ) * t, q.z - bias - lean * t );
  }
  return mix( sum / 10.0, far, smoothstep( 0.8, 0.95, rim ) );
}`;
}
function canopyGlsl(spec) {
  const at = spec.near > 0 ? 2 : 1;
  return `
#define KEGA_CANOPY
float kegaCanopyOpen() {
  vec3 q = vDirectionalShadowCoord[ ${at} ].xyz;
  vec2 off = abs( q.xy * 2.0 - 1.0 );
  float rim = max( off.x, off.y );
  if ( rim >= 0.9 ) return 1.0;
  float sum = 0.0;
  for ( int k = 0; k < 12; k ++ ) {
    float t = sqrt( ( float( k ) + 0.5 ) / 12.0 );
    float a = float( k ) * 2.3999632;
    sum += texture2DCompare( directionalShadowMap[ ${at} ], q.xy + vec2( cos( a ), sin( a ) ) * t * ${glslNumber(2 / spec.canopyRange)}, q.z - ( 0.9 + t * 4.0 ) / 240.0 );
  }
  return mix( 1.0 - ${glslNumber(spec.canopy)} * ( 1.0 - sum / 12.0 ), 1.0, smoothstep( 0.7, 0.9, rim ) );
}`;
}
function forestChunks(spec) {
  THREE.ShaderChunk.aomap_fragment = AOMAP_FRAGMENT;
  THREE.ShaderChunk.shadowmap_pars_fragment = SHADOWMAP_PARS_FRAGMENT;
  if (spec.near <= 0 && spec.canopy <= 0) return;
  const lights = (spec.near > 0 ? 1 : 0) + (spec.canopy > 0 ? 1 : 0) + 1;
  const guard = `#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS >= ${lights}`;
  THREE.ShaderChunk.shadowmap_pars_fragment = `${SHADOWMAP_PARS_FRAGMENT}\n${guard}${spec.near > 0 ? nearSunGlsl(spec) : ""}${spec.canopy > 0 ? canopyGlsl(spec) : ""}\n#endif`;
  if (spec.near > 0) THREE.ShaderChunk.lights_fragment_begin = swapped(THREE.ShaderChunk.lights_fragment_begin, SHADOW_CALL, "kegaSunReach( dot( geometryNormal, directLight.direction ) )");
  THREE.ShaderChunk.lights_fragment_begin = sunAlone(THREE.ShaderChunk.lights_fragment_begin);
  if (spec.canopy > 0) THREE.ShaderChunk.aomap_fragment = `${AOMAP_FRAGMENT}\n#ifdef KEGA_CANOPY\n\tfloat kegaOpen = kegaCanopyOpen();\n\treflectedLight.indirectDiffuse *= kegaOpen;\n\treflectedLight.indirectSpecular *= kegaOpen;\n#endif`;
}

// 画像で切り抜いた面 (glTF の alphaMode MASK) の描き方。Mac・Windows の leaf_cover・shade の through と同じ式。
// 縁は MSAA の覆う割合でならし、縮めた画像ほど濃くする。through (KHR_materials_diffuse_transmission) は裏から透ける光の割合で、
// 0 より大きい面は裏を向いても法線を返さない (まるく曲げた葉の法線をそのまま使う)。
const LEAF_CUT = `#ifdef USE_ALPHATEST
	vec2 kegaTexels = vec2( textureSize( map, 0 ) );
	vec2 kegaAcross = dFdx( vMapUv ) * kegaTexels;
	vec2 kegaDown = dFdy( vMapUv ) * kegaTexels;
	float kegaLod = max( 0.5 * log2( max( max( dot( kegaAcross, kegaAcross ), dot( kegaDown, kegaDown ) ), 0.000001 ) ), 0.0 );
	float kegaAlpha = diffuseColor.a * ( 1.0 + kegaLod * 0.25 );
	diffuseColor.a = saturate( ( kegaAlpha - alphaTest ) / max( fwidth( kegaAlpha ), 0.0001 ) + 0.5 );
	if ( diffuseColor.a < KEGA_LEAST ) discard;
#endif`;
function leafShader(shader, leaf) {
  const chunk = THREE.ShaderChunk;
  const swap = (from, to) => { shader.fragmentShader = shader.fragmentShader.replace(from, () => to); };
  if (leaf.cut) swap("#include <alphatest_fragment>", LEAF_CUT.replace("KEGA_LEAST", glslNumber(leaf.least)));
  if (leaf.cut) swap("#include <opaque_fragment>", "gl_FragColor = vec4( outgoingLight, diffuseColor.a );");
  if (!(leaf.through > 0)) return;
  const behind = /iblIrradiance \+= ([^;]*);/.exec(chunk.lights_fragment_maps)[1].replaceAll("geometryNormal", "- geometryNormal");
  swap("#include <normal_fragment_begin>", chunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0"));
  shader.uniforms.kegaThrough = { value: leaf.through };
  swap("#include <lights_physical_pars_fragment>", `uniform float kegaThrough;\n${chunk.lights_physical_pars_fragment.replaceAll("saturate( dot( normal, viewDir ) )", "saturate( abs( dot( normal, viewDir ) ) )")}`);
  swap("#include <lights_fragment_begin>", `vec3 kegaBack = material.diffuseColor * kegaThrough;
	material.diffuseColor -= kegaBack;
	${chunk.lights_fragment_begin.replace(/(#pragma unroll_loop_start\n\tfor \( int i = 0; i < NUM_DIR_LIGHTS;[^]*?)(\t\tRE_Direct\([^;]*;\n)/, "$1$2\t\treflectedLight.directDiffuse += kegaBack * RECIPROCAL_PI * directLight.color * saturate( - dot( geometryNormal, directLight.direction ) );\n")}`);
  swap("#include <aomap_fragment>", `vec3 kegaBehind = vec3( 0.0 );
	#if NUM_HEMI_LIGHTS > 0
		kegaBehind += getHemisphereLightIrradiance( hemisphereLights[ 0 ], - geometryNormal );
	#endif
	#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
		kegaBehind += ${behind};
	#endif
	reflectedLight.indirectDiffuse += kegaBack * RECIPROCAL_PI * kegaBehind;
	#include <aomap_fragment>`);
}

// 急な面へ横から貼る画像 (glb の材質の extras の walls) と、凹凸の深さのある画像 (extras の relief。金属粗さの画像の青が高さ)。
// 式は mac_gpu.kizu の steep_*・relief_* と同じ。
const LAID = `varying vec3 kegaSteepWorld;
uniform float kegaWalls;
#ifdef KEGA_RELIEF
uniform float kegaRelief;
uniform mat4 projectionMatrix;
vec2 kegaLaidUv, kegaLaidDx, kegaLaidDy;
void kegaReliefStart( vec2 uv, vec3 n ) {
	kegaLaidUv = uv;
	kegaLaidDx = dFdx( uv );
	kegaLaidDy = dFdy( uv );
	vec3 v = normalize( cameraPosition - kegaSteepWorld );
	vec3 q0 = dFdx( kegaSteepWorld );
	vec3 q1 = dFdy( kegaSteepWorld );
	float shown = 1.0 - smoothstep( 0.1, 0.35, min( length( q0 ), length( q1 ) ) / kegaRelief );
	vec3 q1perp = cross( q1, n );
	vec3 q0perp = cross( n, q0 );
	float area = dot( q0, q1perp );
	if ( shown <= 0.0 || abs( area ) < 0.0000000001 ) return;
	vec3 way = - v * ( kegaRelief * shown / ( area * max( dot( v, n ), 0.42 ) ) );
	vec2 run = kegaLaidDx * dot( q1perp, way ) + kegaLaidDy * dot( q0perp, way );
	vec2 size = vec2( textureSize( metalnessMap, 0 ) );
	vec2 a = kegaLaidDx * size;
	vec2 b = kegaLaidDy * size;
	float lod = max( 0.5 * log2( max( max( dot( a, a ), dot( b, b ) ), 0.000001 ) ) - 0.5, 0.0 );
	float at = 0.0;
	float gap = 1.0 - textureLod( metalnessMap, uv, lod ).b;
	kegaLaidUv = uv + run;
	for ( int k = 1; k <= 16; k ++ ) {
		float next = float( k ) / 16.0;
		float left = 1.0 - textureLod( metalnessMap, uv + run * next, lod ).b - next;
		if ( left <= 0.0 ) {
			for ( int close = 0; close < 2; close ++ ) {
				float between = mix( at, next, clamp( gap / max( gap - left, 0.0001 ), 0.2, 0.8 ) );
				float over = 1.0 - textureLod( metalnessMap, uv + run * between, lod ).b - between;
				if ( over > 0.0 ) { at = between; gap = over; } else { next = between; left = over; }
			}
			kegaLaidUv = uv + run * mix( at, next, gap / max( gap - left, 0.0001 ) );
			break;
		}
		at = next;
		gap = left;
	}
}
void kegaReliefEnd( float high, vec3 n ) {
	vec3 v = normalize( cameraPosition - kegaSteepWorld );
	vec4 c = projectionMatrix * viewMatrix * vec4( kegaSteepWorld - v * ( kegaRelief * ( 1.0 - high ) / max( dot( v, n ), 0.42 ) ), 1.0 );
	gl_FragDepth = max( gl_FragCoord.z, 0.5 * c.z / c.w + 0.5 );
}
#endif
vec3 kegaSteep = vec3( 0.0, 1.0, 0.0 );
vec3 kegaSteepSpot, kegaSteepDx, kegaSteepDy;
void kegaSteepStart( vec3 n ) {
	if ( kegaWalls <= 0.0 ) return;
	kegaSteepSpot = kegaSteepWorld / kegaWalls;
	kegaSteepDx = dFdx( kegaSteepSpot );
	kegaSteepDy = dFdy( kegaSteepSpot );
	vec3 w = abs( n ) * vec3( 1.0, 1.25, 1.0 );
	w = w * w * w;
	w = w * w;
	kegaSteep = w / max( w.x + w.y + w.z, 0.000001 );
}
vec4 kegaSteepX( sampler2D map ) { return textureGrad( map, vec2( kegaSteepSpot.z, - kegaSteepSpot.y ), vec2( kegaSteepDx.z, - kegaSteepDx.y ), vec2( kegaSteepDy.z, - kegaSteepDy.y ) ); }
vec4 kegaSteepZ( sampler2D map ) { return textureGrad( map, vec2( kegaSteepSpot.x, - kegaSteepSpot.y ), vec2( kegaSteepDx.x, - kegaSteepDx.y ), vec2( kegaSteepDy.x, - kegaSteepDy.y ) ); }
vec4 kegaSteepPick( sampler2D map, vec2 uv ) {
#ifdef KEGA_RELIEF
	vec4 above = textureGrad( map, kegaLaidUv, kegaLaidDx, kegaLaidDy );
#else
	vec4 above = texture2D( map, uv );
#endif
	if ( kegaSteep.y >= 0.996 ) return above;
	return above * kegaSteep.y + kegaSteepX( map ) * kegaSteep.x + kegaSteepZ( map ) * kegaSteep.z;
}
vec3 kegaSteepNormal( vec3 n, vec3 along, vec3 m, vec2 scale ) {
	vec3 t = normalize( along - n * dot( along, n ) + 0.000001 );
	vec3 b = vec3( 0.0, 1.0, 0.0 ) - n * n.y;
	b /= max( length( b ), 0.0001 );
	m = m * 2.0 - 1.0;
	return normalize( t * ( m.x * scale.x ) + b * ( m.y * scale.y ) + n * m.z );
}
`;
function laidShader(shader, walls, relief) {
  shader.uniforms.kegaWalls = { value: walls };
  shader.uniforms.kegaRelief = { value: relief };
  shader.vertexShader = "varying vec3 kegaSteepWorld;\n" + shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nkegaSteepWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
  const laid = (name) => THREE.ShaderChunk[name].replace(/texture2D\( (\w+Map|map), (\w+) \)/, "kegaSteepPick( $1, $2 )");
  const above = relief > 0 ? "textureGrad( normalMap, kegaLaidUv, kegaLaidDx, kegaLaidDy )" : "texture2D( normalMap, vNormalMapUv )";
  const swap = (from, to) => { shader.fragmentShader = shader.fragmentShader.replace(from, () => to); };
  swap("void main() {", `${relief > 0 ? "#define KEGA_RELIEF\n" : ""}${LAID}void main() {`);
  swap("#include <map_fragment>", `vec3 kegaFacing = inverseTransformDirection( normalize( vNormal ), viewMatrix );
#ifdef KEGA_RELIEF
	kegaFacing *= gl_FrontFacing ? 1.0 : - 1.0;
	kegaReliefStart( vMetalnessMapUv, kegaFacing );
#endif
kegaSteepStart( kegaFacing );\n${laid("map_fragment")}`);
  for (const name of ["roughnessmap_fragment", "metalnessmap_fragment", "aomap_fragment", "emissivemap_fragment"]) swap(`#include <${name}>`, name === "metalnessmap_fragment" && relief > 0 ? `${laid(name)}\nkegaReliefEnd( texelMetalness.b, kegaFacing );` : laid(name));
  swap("#include <normal_fragment_maps>", `${THREE.ShaderChunk.normal_fragment_maps.replaceAll("texture2D( normalMap, vNormalMapUv )", above)}
#ifdef USE_NORMALMAP_TANGENTSPACE
	if ( kegaSteep.y < 0.996 ) {
		vec3 kegaFace = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
		vec3 kegaLaid = inverseTransformDirection( normal, viewMatrix ) * kegaSteep.y
			+ kegaSteepNormal( kegaFace, vec3( 0.0, 0.0, 1.0 ), kegaSteepX( normalMap ).xyz, normalScale ) * kegaSteep.x
			+ kegaSteepNormal( kegaFace, vec3( 1.0, 0.0, 0.0 ), kegaSteepZ( normalMap ).xyz, normalScale ) * kegaSteep.z;
		normal = normalize( ( viewMatrix * vec4( normalize( kegaLaid ), 0.0 ) ).xyz );
	}
#endif`);
}

function setGodotSky(probe, zenith, horizon, exposure, sunSky = [0, 0, 0]) {
  const c = probe.sh.coefficients;
  c[5].set(...zenith);
  c[6].set(...horizon);
  c[7].set(exposure, 0, 0);
  c[8].set(...sunSky);
}

// メッシュの鏡面反射の強さ (kizu の set_mesh_specular) を正面の反射 (F0) に、斜めの反射の強さ (set_mesh_fresnel) を F90 に掛ける。
const SPECULAR_FRAGMENT = THREE.ShaderChunk.lights_physical_fragment
  .replaceAll("material.specularF90 = 1.0;", "material.specularF90 = mix( kegaFresnel, 1.0, metalnessFactor );")
  .replace("material.specularF90 = mix( specularIntensityFactor, 1.0, metalnessFactor );", "material.specularF90 = mix( specularIntensityFactor * kegaFresnel, 1.0, metalnessFactor );")
  .replace("* specularIntensityFactor, diffuseColor.rgb, metalnessFactor );", "* specularIntensityFactor * kegaSpecular, diffuseColor.rgb, metalnessFactor );")
  .replace("material.specularColor = mix( vec3( 0.04 ), diffuseColor.rgb, metalnessFactor );", "material.specularColor = mix( vec3( 0.04 ) * kegaSpecular, diffuseColor.rgb, metalnessFactor );");
function withSpecular(material, specular) {
  material.onBeforeCompile = (shader) => {
    codeShader(material, shader, specular);
    shader.uniforms.kegaSpecular = specular.f0;
    shader.uniforms.kegaFresnel = specular.f90;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float kegaSpecular;\nuniform float kegaFresnel;")
      .replace("#include <lights_physical_fragment>", SPECULAR_FRAGMENT);
  };
  material.customProgramCacheKey = () => `kega-specular${codeKey(material)}`;
  material.needsUpdate = true;
}

// コードで作った形の頂点の係数 (kizu の MeshData の頂点の 7・8 番目の数): 1 を足した値を、色 (地の色と光る色) と粗さに掛ける。
// 0 でない係数を持つ形だけ shader を差し替える (clone は onBeforeCompile を写さないので、写しには userData の印から付け直す)。
function factorShader(shader) {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec2 kegaFactor;\nvarying vec2 vKegaFactor;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvKegaFactor = kegaFactor;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying vec2 vKegaFactor;")
    .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= max( 1.0 + vKegaFactor.x, 0.0 );")
    .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp( roughnessFactor * max( 1.0 + vKegaFactor.y, 0.0 ), 0.0, 1.0 );")
    .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance *= max( 1.0 + vKegaFactor.x, 0.0 );");
}

// コードで作った形の画素ごとの細部 (kizu の MeshData の detail_*): 物体の座標の雑音の勾配で法線を傾け、値を粗さに足す。
// 格子の値は整数のハッシュで作るので、Mac・Windows の shader (mac_gpu.kizu・win_gpu.kizu の detail) と同じ模様になる。
// 模様が画素より細かくなる所は薄める (cells は 1 画素あたりの格子の数)。
const DETAIL_PARS = `uniform vec4 kegaDetail;
uniform mat3 normalMatrix;
varying vec3 vKegaPlace;
varying vec3 vKegaNormal;
vec4 kegaDetailValue;
float kegaHash( ivec3 i ) {
  uint h = uint( i.x ) * 0x8da6b343u + uint( i.y ) * 0xd8163841u + uint( i.z ) * 0xcb1ab31fu;
  h ^= h >> 15; h *= 0x2c1b3c6du; h ^= h >> 12; h *= 0x297a2d39u; h ^= h >> 15;
  return float( h >> 8 ) * ( 1.0 / 16777216.0 );
}
vec4 kegaNoise( vec3 x ) {
  vec3 cell = floor( x );
  ivec3 i = ivec3( cell );
  vec3 w = x - cell;
  vec3 s = w * w * w * ( w * ( w * 6.0 - 15.0 ) + 10.0 );
  vec3 ds = 30.0 * w * w * ( w * ( w - 2.0 ) + 1.0 );
  float a = kegaHash( i );
  float b = kegaHash( i + ivec3( 1, 0, 0 ) );
  float c = kegaHash( i + ivec3( 0, 1, 0 ) );
  float d = kegaHash( i + ivec3( 1, 1, 0 ) );
  float e = kegaHash( i + ivec3( 0, 0, 1 ) );
  float f = kegaHash( i + ivec3( 1, 0, 1 ) );
  float g = kegaHash( i + ivec3( 0, 1, 1 ) );
  float h = kegaHash( i + ivec3( 1, 1, 1 ) );
  float k1 = b - a, k2 = c - a, k3 = e - a, k4 = a - b - c + d, k5 = a - c - e + g, k6 = a - b - e + f, k7 = b - a + c - d + e - f - g + h;
  vec3 slope = ds * vec3( k1 + k4 * s.y + k6 * s.z + k7 * s.y * s.z, k2 + k5 * s.z + k4 * s.x + k7 * s.z * s.x, k3 + k6 * s.x + k5 * s.y + k7 * s.x * s.y );
  return vec4( slope, a + k1 * s.x + k2 * s.y + k3 * s.z + k4 * s.x * s.y + k5 * s.y * s.z + k6 * s.z * s.x + k7 * s.x * s.y * s.z );
}
vec4 kegaScratch( vec3 q, vec3 n, float cells, vec3 along, vec3 side, vec3 up, float shift ) {
  float la = dot( n, along );
  float ls = dot( n, side );
  float level = smoothstep( 0.35, 0.75, 1.0 - la * la ) * smoothstep( 0.35, 0.75, 1.0 - ls * ls );
  vec3 c = vec3( dot( q, along ) / 12.0, dot( q, side ), dot( q, up ) * 0.25 ) + shift;
  float row = floor( c.y );
  float depth = floor( c.z );
  float reach = c.x + kegaHash( ivec3( int( row ), int( depth ), 7 ) );
  float part = floor( reach );
  ivec3 id = ivec3( int( part ), int( row ), int( depth ) );
  float ha = kegaHash( id );
  float hb = kegaHash( id + ivec3( 101, 57, 23 ) );
  float hc = kegaHash( id + ivec3( 211, 131, 71 ) );
  float fu = reach - part;
  float fw = c.z - depth;
  float ends = smoothstep( 0.0, 0.08, fu - 0.45 * hc ) * smoothstep( 0.0, 0.08, 1.0 - 0.45 * fract( ha * 7.0 ) - fu ) * smoothstep( 0.0, 0.1, fw ) * smoothstep( 0.0, 0.1, 1.0 - fw );
  float width = max( 0.05, cells * 0.75 );
  float d = c.y - row - ( 0.15 + 0.7 * hb );
  float t = min( abs( d ) / width, 1.0 );
  float amount = ha < 0.4 ? level * ends * ( 1.0 - smoothstep( 0.2, 0.5, cells ) ) * 0.05 / width : 0.0;
  return vec4( side * ( 6.0 * t * ( 1.0 - t ) * sign( d ) * amount ), ( 1.0 - t * t * ( 3.0 - 2.0 * t ) ) * amount );
}
vec4 kegaDetailAt( vec3 p, vec3 n, vec4 d, float cells ) {
  float axis = floor( d.w * 0.25 + 0.125 );
  float kind = d.w - axis * 4.0;
  vec3 q = p * d.x;
  vec4 o = vec4( 0.0 );
  vec3 m0 = vec3( 2.0, 1.0, 2.0 ) / 3.0;
  vec3 m1 = vec3( - 2.0, 2.0, 1.0 ) / 3.0;
  vec3 m2 = vec3( 1.0, 2.0, - 2.0 ) / 3.0;
  if ( kind < 1.5 ) {
    vec3 stretch = vec3( 1.0 );
    if ( kind > 0.5 ) { stretch = vec3( axis < 0.5 ? 1.0 / 48.0 : 1.0, abs( axis - 1.0 ) < 0.5 ? 1.0 / 48.0 : 1.0, axis > 1.5 ? 1.0 / 48.0 : 1.0 ); }
    vec4 a = kegaNoise( q * stretch );
    vec3 turned = q * stretch;
    vec4 b = kegaNoise( vec3( dot( turned, m0 ), dot( turned, m1 ), dot( turned, m2 ) ) * 2.02 + 17.3 );
    vec3 back = m0 * b.x + m1 * b.y + m2 * b.z;
    float fa = 1.0 - smoothstep( 0.2, 0.5, cells );
    float fb = 0.5 * ( 1.0 - smoothstep( 0.2, 0.5, cells * 2.02 ) );
    o = vec4( ( a.xyz * fa + back * ( fb * 2.02 ) ) * stretch, ( ( a.w - 0.5 ) * fa + ( b.w - 0.5 ) * fb ) * ( 4.0 / 3.0 ) );
  } else {
    o = kegaScratch( q, n, cells, m0, m1, m2, 0.0 ) + kegaScratch( q, n, cells, m1, m2, m0, 5.3 ) + kegaScratch( q, n, cells, m2, m0, m1, 11.9 );
  }
  return vec4( o.xyz * d.y, o.w * d.z );
}`;
function detailShader(shader, detail) {
  shader.uniforms.kegaDetail = { value: new THREE.Vector4(...detail) };
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vKegaPlace;\nvarying vec3 vKegaNormal;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvKegaPlace = position;\nvKegaNormal = normal;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${DETAIL_PARS}`)
    .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nvec3 kegaFlat = normalize( vKegaNormal );\nkegaDetailValue = kegaDetailAt( vKegaPlace, kegaFlat, kegaDetail, max( length( dFdx( vKegaPlace ) ), length( dFdy( vKegaPlace ) ) ) * kegaDetail.x );\nroughnessFactor = clamp( roughnessFactor + kegaDetailValue.w, 0.0, 1.0 );")
    .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nkegaFlat = normalize( kegaFlat - ( kegaDetailValue.xyz - kegaFlat * dot( kegaDetailValue.xyz, kegaFlat ) ) );\nnormal = normalize( normalMatrix * kegaFlat );\n#ifdef DOUBLE_SIDED\nnormal *= faceDirection;\n#endif");
}
// 細部を先に、係数を後に差し替える (粗さは係数を掛けてから細部を足す。Mac・Windows と同じ順)。
const PBR_PARS = `
vec4 pbr_panel(vec3 p, vec3 n, float cells, float width) {
  vec3 offset = fract(p + 0.5) - 0.5;
  vec3 distance = abs(offset);
  vec3 t = clamp(distance / width, 0.0, 1.0);
  vec3 weight = max(1.0 - n * n, 0.0) * (1.0 - smoothstep(width * 0.5, width * 2.0, cells));
  vec3 mask = (1.0 - t * t * (3.0 - 2.0 * t)) * weight;
  vec3 slope = 6.0 * t * (1.0 - t) * sign(offset) * weight;
  return vec4(slope, clamp(mask.x + mask.y + mask.z, 0.0, 1.0));
}

float pbr_ao(vec3 dx, vec3 dy, vec3 nx, vec3 ny, float groove, float strength) {
  float curvature = -(dot(dx, nx) + dot(dy, ny)) / max(dot(dx, dx) + dot(dy, dy), 0.00000001);
  return 1.0 - strength * max(groove, 0.65 * smoothstep(0.5, 8.0, curvature));
}

float pbr_softbox(vec3 ray, vec3 direction, float size, float blur) {
  float spread = size + blur;
  return (size / spread) * exp((clamp(dot(ray, normalize(direction)), -1.0, 1.0) - 1.0) / spread);
}

vec3 pbr_reflection(vec3 ray, float rough) {
  float blur = rough * rough * 0.36;
  float key = pbr_softbox(ray, vec3(-0.65, 0.80, -0.45), 0.09, blur);
  float strip = pbr_softbox(ray, vec3(0.77, 0.20, -0.55), 0.022, blur);
  float rim = pbr_softbox(ray, vec3(0.15, 0.45, 0.88), 0.045, blur);
  return vec3(0.045, 0.052, 0.065)
       + key * vec3(2.8, 2.55, 2.23)
       + strip * vec3(1.45, 1.72, 2.25)
       + rim * vec3(2.5, 2.65, 2.95);
}

vec3 pbr_hemi(vec3 normal) {
  return mix(vec3(0.028, 0.024, 0.022), vec3(0.24, 0.26, 0.30), 0.5 + 0.5 * normal.y);
}
`;

function pbrShader(shader, material, specular) {
  const { kegaPbr: pbr, kegaDetail: detail } = material.userData;
  shader.uniforms.kegaPbr = { value: new THREE.Vector4(...pbr.slice(5, 9)) };
  shader.uniforms.kegaMaps = { value: new THREE.Vector4(...pbr.slice(9, 13)) };
  const varyings = "varying vec3 vPbrPosition;\nvarying vec3 vPbrNormal;";
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${varyings}`)
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPbrPosition = position;\nvPbrNormal = normal;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>
${varyings}
${detail ? "" : "uniform mat3 normalMatrix;"}
uniform vec4 kegaPbr;
uniform vec4 kegaMaps;
${PBR_PARS}`)
    .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
vec3 pbrNormal = normalize(vPbrNormal) * (gl_FrontFacing ? 1.0 : -1.0);
vec3 pbrDx = dFdx(vPbrPosition);
vec3 pbrDy = dFdy(vPbrPosition);
float pbrCells = max(length(pbrDx), length(pbrDy)) * kegaPbr.z;
vec4 panel = kegaPbr.z > 0.0 ? pbr_panel(vPbrPosition * kegaPbr.z, pbrNormal, pbrCells, kegaPbr.w) : vec4(0.0);
float pbrAo = pbr_ao(pbrDx, pbrDy, dFdx(pbrNormal), dFdy(pbrNormal), panel.w, kegaPbr.y);
diffuseColor.rgb *= 1.0 - panel.w * kegaMaps.x;
roughnessFactor = clamp(roughnessFactor + panel.w * kegaMaps.z, 0.06, 1.0);
metalnessFactor = clamp(metalnessFactor + panel.w * kegaMaps.w, 0.0, 1.0);`)
    .replace("#include <clearcoat_normal_fragment_begin>", `vec3 pbrSlope = panel.xyz - pbrNormal * dot(pbrNormal, panel.xyz);
normal = normalize(normal - kegaMaps.y * (normalMatrix * pbrSlope) / length(normalMatrix * pbrNormal));
#include <clearcoat_normal_fragment_begin>`)
    .replace("#include <aomap_fragment>", `#include <aomap_fragment>
vec3 pbrWorldNormal = inverseTransformDirection(normal, viewMatrix);
vec3 pbrRay = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
vec3 pbrF0 = mix(vec3(0.04) * ${specular ? "kegaSpecular" : "1.0"}, diffuseColor.rgb, metalnessFactor);
float pbrF90 = mix(${specular ? "kegaFresnel" : "1.0"}, 1.0, metalnessFactor);
vec3 pbrReflection = ${mirrorReflect === null ? "pbr_reflection(pbrRay, roughnessFactor) * EnvironmentBRDF(normal, geometryViewDir, pbrF0, pbrF90, roughnessFactor)" : "vec3(0.0)"};
vec3 pbrFill = pbr_hemi(pbrWorldNormal) * diffuseColor.rgb * (1.0 - metalnessFactor);
reflectedLight.indirectDiffuse = pbrAo * (reflectedLight.indirectDiffuse + kegaPbr.x * pbrFill);
reflectedLight.indirectSpecular = pbrAo * (reflectedLight.indirectSpecular + kegaPbr.x * pbrReflection);`);
}

const DIORAMA_VERTEX_PARS = /* glsl */ `
uniform vec4 kegaResA;
uniform vec4 kegaResB;
uniform vec4 kegaResC;
uniform vec3 kegaSway;
varying vec3 vKegaWorldPos;
vec3 kegaSwayOffset(vec3 wp, vec3 sway) {
  if (kegaResC.z < 0.5 || sway.x <= 0.0001) return vec3(0.0);
  float h = max(wp.y - sway.z, 0.0);
  if (h <= 0.0001) return vec3(0.0);
  float bend = sway.x * kegaResC.x * h * min(h * 0.55 + 0.45, 1.8);
  float t = kegaResA.x;
  float phase = kegaResA.y * 6.2831853;
  float freq = kegaResB.w;
  float w1 = sin(t * freq + wp.x * 0.72 + wp.z * 0.58);
  float w2 = sin(t * freq * 2.17 - wp.x * 1.15 + phase);
  float gust = 1.0 + 0.45 * kegaResA.z + 0.25 * kegaResA.w;
  float dx = (kegaResB.y * 0.35 + 0.65) * (w1 * 0.7 + w2 * 0.3) * bend * gust;
  float dz = (kegaResB.z * 0.35 + 0.45) * (w1 * 0.5 - w2 * 0.5) * bend * gust;
  float dy = -0.12 * abs(w1) * bend;
  return vec3(dx, dy, dz);
}
`;

const COAT_ENV = "kegaCoatEnv(R, rc) * 0.45 + mix(vec3(0.08, 0.09, 0.11), vec3(0.55, 0.65, 0.82), clamp(R.y * 0.5 + 0.5, 0.0, 1.0)) * 0.45";
const DIORAMA_FRAGMENT_PARS = /* glsl */ `
uniform vec4 kegaOptContact;
uniform int kegaContactCount;
uniform vec4 kegaContactPos[32];
uniform vec4 kegaContactMeta[32];
uniform vec4 kegaResA;
uniform vec4 kegaResB;
uniform vec4 kegaResC;
uniform vec3 kegaSunDir;
uniform vec3 kegaSunColor;
uniform vec4 kegaCoat;
uniform vec3 kegaSubColor;
uniform vec3 kegaSway;
varying vec3 vKegaWorldPos;
float kegaCoatSoftbox(vec3 ray, vec3 direction, float size, float blur) {
  float spread = size + blur;
  return (size / spread) * exp((clamp(dot(ray, normalize(direction)), -1.0, 1.0) - 1.0) / spread);
}
vec3 kegaCoatEnv(vec3 ray, float rough) {
  float blur = rough * rough * 0.36;
  float key = kegaCoatSoftbox(ray, vec3(-0.65, 0.80, -0.45), 0.09, blur);
  float strip = kegaCoatSoftbox(ray, vec3(0.77, 0.20, -0.55), 0.022, blur);
  float rim = kegaCoatSoftbox(ray, vec3(0.15, 0.45, 0.88), 0.045, blur);
  return vec3(0.045, 0.052, 0.065)
       + key * vec3(2.8, 2.55, 2.23)
       + strip * vec3(1.45, 1.72, 2.25)
       + rim * vec3(2.5, 2.65, 2.95);
}
float kegaContactAo(vec3 wp, vec3 wn) {
  float ao = 1.0;
  if (kegaOptContact.x > 0.001) {
    float dy = wp.y - kegaOptContact.z;
    float crevice = exp(-max(dy, 0.0) / max(kegaOptContact.y, 0.05)) * smoothstep(-0.05, 0.02, dy);
    float side = 1.0 - max(wn.y, 0.0);
    ao *= 1.0 - kegaOptContact.x * 0.55 * crevice * (0.35 + 0.65 * side);
  }
  float upMask = smoothstep(0.1, 0.5, wn.y);
  if (kegaContactCount > 0 && upMask > 0.001) {
    for (int i = 0; i < 32; i++) {
      if (i >= kegaContactCount) break;
      vec4 cp = kegaContactPos[i];
      vec4 cm = kegaContactMeta[i];
      float dy = wp.y - cp.y;
      if (dy < -0.08 || dy > cm.z * 1.6) continue;
      vec2 d = vec2((wp.x - cp.x) * cp.w, (wp.z - cp.z) * cm.x);
      float d2 = dot(d, d);
      if (d2 > 3.2) continue;
      float radial = exp(-d2 * 1.35) * smoothstep(3.2, 0.0, d2);
      float vert = exp(-max(dy, 0.0) / max(cm.z * 0.45, 0.02)) * smoothstep(-0.08, 0.01, dy);
      ao *= 1.0 - cm.y * radial * vert * upMask;
    }
  }
  return clamp(ao, 0.12, 1.0);
}
vec3 kegaCoatAndSub(vec3 baseRgb, vec3 N, vec3 V, vec3 L, vec3 sunCol, vec4 coat, vec3 subCol) {
  vec3 add = vec3(0.0);
  float ndv = max(dot(N, V), 0.001);
  float ndl = max(dot(N, L), 0.0);
  if (coat.x > 0.001) {
    float rc = clamp(coat.y, 0.04, 1.0);
    float a = rc * rc;
    float a2 = a * a;
    vec3 H = normalize(V + L);
    float ndh = max(dot(N, H), 0.0);
    float vdh = max(dot(V, H), 0.0);
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / (3.14159265 * denom * denom + 0.0001);
    float k = (rc + 1.0) * (rc + 1.0) * 0.125;
    float gv = ndv / (ndv * (1.0 - k) + k);
    float gl = ndl / (ndl * (1.0 - k) + k);
    float fcH = 0.04 + 0.96 * pow(1.0 - vdh, 5.0);
    float fcV = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    vec3 specDirect = sunCol * (D * gv * gl * fcH / (4.0 * ndv * max(ndl, 0.001) + 0.001)) * ndl;
    vec3 R = reflect(-V, N);
    vec3 envCoat = ${COAT_ENV};
    add += coat.x * (specDirect + envCoat * fcV);
  }
  if (coat.z > 0.001) {
    float rawNdl = dot(N, L);
    float wrap = max((rawNdl + 0.5) / 1.5, 0.0) - ndl;
    float back = pow(clamp(dot(V, -L + N * 0.45), 0.0, 1.0), 3.0) * 0.7;
    float rim = pow(1.0 - ndv, 2.6) * (0.3 + 0.7 * clamp(rawNdl * 0.5 + 0.5, 0.0, 1.0));
    add += coat.z * subCol * (0.35 + 0.65 * baseRgb) * (sunCol * (wrap * 0.65 + back * 0.65) + vec3(0.45, 0.38, 0.30) * rim * 0.65);
  }
  return add;
}
`;

function dioramaShader(shader, diorama) {
  Object.assign(shader.uniforms, diorama.shared, {
    kegaCoat: diorama.coat,
    kegaSubColor: diorama.subColor,
    kegaSway: diorama.sway,
  });
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${DIORAMA_VERTEX_PARS}`)
    .replace(
      "#include <project_vertex>",
      `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  mvPosition = batchingMatrix * mvPosition;
#endif
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
vec4 kegaWp = modelMatrix * mvPosition;
kegaWp.xyz += kegaSwayOffset( kegaWp.xyz, kegaSway );
vKegaWorldPos = kegaWp.xyz;
mvPosition = viewMatrix * kegaWp;
gl_Position = projectionMatrix * mvPosition;`,
    );
  if (diorama.lit) {
    const pars = mirrorReflect === null ? DIORAMA_FRAGMENT_PARS : `vec3 kegaMirrorSeen(vec3 d, float rough);\n${swapped(DIORAMA_FRAGMENT_PARS, COAT_ENV, `kegaMirrorSeen(R, rc) * ${glslNumber(mirrorReflect)}`)}`;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${pars}`)
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
totalEmissiveRadiance *= (1.0 + kegaSway.y * kegaResC.z * (0.55 * kegaResA.z + 0.35 * kegaResA.w + 0.22 * kegaResB.x));`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
vec3 kegaWn = normalize(inverseTransformDirection(normal, viewMatrix));
vec3 kegaWv = normalize(inverseTransformDirection(geometryViewDir, viewMatrix));
float kegaCao = kegaContactAo(vKegaWorldPos, kegaWn);
reflectedLight.indirectDiffuse *= kegaCao;
reflectedLight.indirectSpecular *= kegaCao;${coatShade("kegaCao")}
reflectedLight.directDiffuse *= mix(0.42, 1.0, kegaCao);
if (kegaCoat.x > 0.001 || kegaCoat.z > 0.001) {
  vec3 kegaCoatAdd = kegaCoatAndSub(diffuseColor.rgb, kegaWn, kegaWv, kegaSunDir, kegaSunColor, kegaCoat, kegaSubColor);
  float kegaFcV = 0.04 + 0.96 * pow(1.0 - max(dot(kegaWn, kegaWv), 0.001), 5.0);
  reflectedLight.directDiffuse *= (1.0 - 0.22 * kegaCoat.x * kegaFcV);
  reflectedLight.indirectDiffuse *= (1.0 - 0.22 * kegaCoat.x * kegaFcV);
  reflectedLight.directSpecular += kegaCoatAdd * kegaCao${mirrorReflect === null ? "" : "\n#ifdef KEGA_CANOPY\n* kegaOpen\n#endif\n#ifdef USE_AOMAP\n* ambientOcclusion\n#endif\n"};
}`,
      );
  } else {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform vec4 kegaResA;\nuniform vec4 kegaResB;\nuniform vec4 kegaResC;\nuniform vec3 kegaSway;\nvarying vec3 vKegaWorldPos;`)
      .replace(
        "#include <dithering_fragment>",
        `gl_FragColor.rgb *= (1.0 + kegaSway.y * kegaResC.z * (0.55 * kegaResA.z + 0.35 * kegaResA.w + 0.22 * kegaResB.x));\n#include <dithering_fragment>`,
      );
  }
}

const GAME_MATERIAL = "";
const GAME_SURFACE = "";
const GAME_POST = "";
const GAME_BEHIND = [];
const BEHIND_LAYER = 3;

const BEHIND_NONE = "#define behindAt(q) vec3(0.0)\n#define behindDepthAt(q) 1.0\n#define screenAt(v) vec3(0.0)\n";
const BEHIND_READS = `
  uniform sampler2D kegaBehind, kegaAhead;
  uniform vec4 kegaBehindLens;
  uniform vec2 kegaBehindSize;
  float texelDepth(vec2 q) {
    float d = texture2D(kegaAhead, q).r;
    float a = kegaBehindLens.z, b = kegaBehindLens.w;
    return d >= 0.99999 ? b : a * b / (b - d * (b - a));
  }
  vec2 behindSpot(vec2 q) { return clamp(vec2(q.x, 1.0 - q.y), 0.5 / kegaBehindSize, 1.0 - 0.5 / kegaBehindSize); }
  float behindDepthAt(vec2 q) { return texelDepth(behindSpot(q)); }
  vec3 behindAt(vec2 q) {
    vec3 color = texture2D(kegaBehind, behindSpot(q)).rgb;
    float depth = behindDepthAt(q);
    if (depth >= kegaBehindLens.w * 0.999) return color;
    float hazy = 0.0;
    #ifdef USE_FOG
      #ifdef FOG_EXP2
        vec2 ray = (clamp(q, 0.0, 1.0) * 2.0 - 1.0) * kegaBehindLens.xy;
        hazy = 1.0 - exp(-fogDensity * depth * sqrt(1.0 + dot(ray, ray)));
      #else
        hazy = smoothstep(fogNear, fogFar, depth);
      #endif
      hazy = min(hazy, 0.95);
      color = max(color - fogColor * hazy, 0.0) / (1.0 - hazy);
    #endif
    return color;
  }
  vec3 screenAt(vec3 v) {
    vec3 e = (viewMatrix * vec4(v, 1.0)).xyz;
    float w = max(-e.z, 0.0001);
    return vec3(0.5 + 0.5 * e.x / (w * kegaBehindLens.x), 0.5 - 0.5 * e.y / (w * kegaBehindLens.y), -e.z);
  }
`;

// WHY: 仕上げの段まで縁ならしの倍率の絵に描くと、電話の GPU は 1 段ごとに何倍もの画素を読み書きして間に合わない。倍率を持つのは 3D を描く stage だけにし、段は 1 倍の絵 2 枚を行き来する。
class Composer extends EffectComposer {
  constructor(renderer, stage, deep) {
    super(renderer, new THREE.WebGLRenderTarget(1, 1, { type: stage.texture.type, depthBuffer: false }));
    this.stage = stage;
    this.deep = deep;
  }
  setSize(width, height) {
    super.setSize(width, height);
    this.stage.setSize(this.renderTarget1.width, this.renderTarget1.height);
  }
  render() {
    const { renderer, stage, deep } = this;
    const before = renderer.getRenderTarget();
    const line = this.passes.filter(({ enabled }) => enabled);
    // WHY: three.js は奥行きも 1 倍へ写す。誰も読まない時は写させず、捨てさせる。
    renderer.properties.get(stage).__ignoreDepthValues = !deep;
    this.readBuffer = stage;
    for (const pass of line) {
      this.writeBuffer = pass.target ?? (this.readBuffer === this.renderTarget1 ? this.renderTarget2 : this.renderTarget1);
      pass.renderToScreen = pass === line.at(-1);
      pass.render(renderer, this.writeBuffer, this.readBuffer);
      if (pass.needsSwap) this.readBuffer = this.writeBuffer;
    }
    renderer.setRenderTarget(before);
  }
}

// WHY: 縁ならしの倍率が無いと、読む絵と描く絵が同じになって GPU が断る。その時だけ、別の絵へ写してから描き足す。
class BehindPass extends Pass {
  constructor(scene, view, depth, stage) {
    super();
    this.enabled = false;
    this.target = stage.samples > 0 ? stage : stage.clone();
    this.scene = scene;
    this.view = view;
    this.uniforms = {
      kegaBehind: { value: null }, kegaAhead: { value: null },
      kegaBehindLens: { value: new THREE.Vector4() }, kegaBehindSize: { value: new THREE.Vector2(1, 1) },
    };
    this.depth = depth;
    this.copy = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: "uniform sampler2D tDiffuse; void main() { gl_FragColor = texelFetch(tDiffuse, ivec2(gl_FragCoord.xy), 0); }",
    }));
  }
  setSize(width, height) {
    this.uniforms.kegaBehindSize.value.set(width, height);
    this.target.setSize(width, height);
  }
  render(renderer, writeBuffer, readBuffer) {
    const { scene, view, uniforms } = this;
    const high = Math.tan(THREE.MathUtils.degToRad(view.fov) / 2);
    const background = scene.background;
    const shadows = renderer.shadowMap.autoUpdate;
    const autoClear = renderer.autoClear;
    const layers = view.layers.mask;
    this.copy.material.uniforms.tDiffuse.value = readBuffer.texture;
    uniforms.kegaBehind.value = readBuffer.texture;
    uniforms.kegaAhead.value = this.depth.depthTexture;
    uniforms.kegaBehindLens.value.set(high * view.aspect, high, view.near, view.far);
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.setRenderTarget(writeBuffer);
    renderer.clear(false, true, false);
    if (readBuffer !== writeBuffer) this.copy.render(renderer);
    view.layers.set(BEHIND_LAYER);
    renderer.render(scene, view);
    view.layers.mask = layers;
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = shadows;
    scene.background = background;
    uniforms.kegaBehind.value = null;
    uniforms.kegaAhead.value = null;
  }
}

function surfaceShader(shader, game, late) {
  Object.assign(shader.uniforms, game);
  shader.vertexShader = "varying vec3 gameWorld;\nvarying vec2 gameUV;\n" + shader.vertexShader.replace(
    "#include <project_vertex>", "#include <project_vertex>\ngameUV = uv;\ngameWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
  shader.fragmentShader = `
    varying vec3 gameWorld;
    varying vec2 gameUV;
    uniform mat4 gameInverse;
    uniform int gameId;
    uniform vec4 gameParams;
  ` + shader.fragmentShader.replace("void main() {", `
    ${late ? BEHIND_READS : BEHIND_NONE}
    bool gameMaterial(int shaderId, vec4 p, vec3 localPos, vec3 worldPos, vec2 meshUV, vec3 viewDir,
                      inout vec3 baseColor, inout vec3 normalDir, inout float roughness,
                      inout float metallic, inout float materialAO) {
      ${GAME_MATERIAL}
      return false;
    }
    vec3 gameSurface(int shaderId, vec4 p, vec3 rgb, vec3 localPos, vec3 worldPos, vec2 meshUV, vec3 normalDir, vec3 viewDir) {
      ${GAME_SURFACE}
      return rgb;
    }
    void main() {
    ${late ? "vec3 gameAt = screenAt(gameWorld); if (texelDepth(gl_FragCoord.xy / kegaBehindSize) < gameAt.z * 0.998) discard;" : ""}
  `).replace("#include <lights_physical_fragment>", `
    float gameAO = 1.0;
    if (gameId > 0) {
      vec3 gameN = inverseTransformDirection(normal, viewMatrix);
      if (gameMaterial(gameId, gameParams, (gameInverse * vec4(gameWorld, 1.0)).xyz, gameWorld, gameUV,
                   normalize(cameraPosition-gameWorld), diffuseColor.rgb, gameN, roughnessFactor, metalnessFactor, gameAO)) {
        normal = normalize(mat3(viewMatrix)*gameN);
        diffuseColor.rgb = max(diffuseColor.rgb, vec3(0.0));
        roughnessFactor = clamp(roughnessFactor, 0.0525, 1.0);
        metalnessFactor = clamp(metalnessFactor, 0.0, 1.0);
      }
    }
    #include <lights_physical_fragment>`).replace("#include <aomap_fragment>", `
    #include <aomap_fragment>
    reflectedLight.indirectDiffuse *= clamp(gameAO, 0.0, 1.0);
    reflectedLight.indirectSpecular *= clamp(gameAO, 0.0, 1.0);${coatShade("clamp(gameAO, 0.0, 1.0)")}`).replace("#include <opaque_fragment>", `
    if (gameId > 0) outgoingLight = gameSurface(gameId, gameParams, outgoingLight,
      (gameInverse * vec4(gameWorld, 1.0)).xyz, gameWorld, gameUV,
      inverseTransformDirection(normal, viewMatrix), normalize(cameraPosition - gameWorld));
    #include <opaque_fragment>`);
}

const MESH_NEAR_FADE = `
  uniform vec3 kegaNearFade;
  void kegaFadeNear() {
    if (kegaNearFade.y > kegaNearFade.x) {
      float z = 1.0 / max(gl_FragCoord.w, 0.0000001);
      float threshold = fract(52.9829189 * fract(dot(floor(vec2(gl_FragCoord.x,kegaNearFade.z - gl_FragCoord.y)), vec2(0.06711056, 0.00583715))));
      if (smoothstep(kegaNearFade.x, kegaNearFade.y, z) <= threshold) discard;
    }
  }
`;

function fadeMeshShader(shader, uniform) {
  if (shader.uniforms.kegaNearFade) return;
  shader.uniforms.kegaNearFade = uniform;
  shader.fragmentShader = MESH_NEAR_FADE + shader.fragmentShader.replace(
    "#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nkegaFadeNear();"
  );
}

function nearFadeHeight(renderer) {
  return renderer.getRenderTarget()?.height ?? renderer.domElement.height;
}

function applyNearFade(copy, fade) {
  if (fade && !copy.nearFade) {
    copy.nearFade = { value: new THREE.Vector3() };
    copy.object.traverse(node => {
      if (!node.isMesh) return;
      node.userData.kegaNearFade = copy.nearFade;
      const before = node.onBeforeRender;
      node.onBeforeRender = function(renderer, ...args) {
        before.call(this, renderer, ...args);
        copy.nearFade.value.z = nearFadeHeight(renderer);
      };
      node.material.userData.kegaNearFade = copy.nearFade;
      if (!copy.csg && !copy.specular) withCode(node.material);
      node.material.needsUpdate = true;
    });
  }
  copy.nearFade?.value.set(fade?.[0] ?? 0, fade?.[1] ?? 0);
}

function gameMotionMaterial(leaf = null) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { kegaNearFade: { value: new THREE.Vector3() }, oldModel: { value: new THREE.Matrix4() }, moving: { value: false }, ...(leaf ? { map: { value: leaf.map }, cutoff: { value: leaf.alphaTest } } : {}) },
    side: leaf ? leaf.side : THREE.FrontSide,
    vertexShader: `
      #include <common>
      #include <morphtarget_pars_vertex>
      uniform mat4 oldModel;
      uniform bool moving;
      varying vec4 previousClip, nowClip;
      ${leaf ? "varying vec2 at;" : ""}
      void main() {
        ${leaf ? "at = uv;" : ""}
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <project_vertex>
        nowClip = gl_Position;
        previousClip = moving ? projectionMatrix * viewMatrix * oldModel * vec4(transformed, 1.0) : nowClip;
      }`,
    fragmentShader: `
      ${MESH_NEAR_FADE}
      varying vec4 previousClip, nowClip;
      ${leaf ? "varying vec2 at; uniform sampler2D map; uniform float cutoff;" : ""}
      void main() {
        kegaFadeNear();
        ${leaf ? "if (texture2D(map, at).a < cutoff) discard;" : ""}
        vec2 motion = previousClip.w > 0.0001 ?
          (previousClip.xy / previousClip.w - nowClip.xy / nowClip.w) * vec2(0.5, -0.5) : vec2(0.0);
        gl_FragColor = vec4(motion, 0.0, 1.0);
      }`,
  });
  mat.onBeforeRender = (renderer, scene, camera, geometry, object) => {
    const fade = object.userData.kegaNearFade?.value;
    mat.uniforms.kegaNearFade.value.set(fade?.x ?? 0, fade?.y ?? 0, nearFadeHeight(renderer));
    const prev = object.userData.gamePrevious;
    mat.uniforms.moving.value = !!prev;
    if (prev) mat.uniforms.oldModel.value.multiplyMatrices(prev, object.matrixWorld);
    mat.uniformsNeedUpdate = true;
  };
  return mat;
}

// WHY: 1 つの材質を、まとめ描きの有無やモーフの数が違う形で使い回すと、three.js は形が替わるたびにプログラムを選び直す。
class ByShape {
  constructor(make) {
    this.make = make;
    this.made = new Map();
  }
  of({ isInstancedMesh, instanceColor, geometry: { morphAttributes: { position, normal, color } } }) {
    const many = isInstancedMesh ? (instanceColor ? 2 : 1) : 0;
    const key = many + 3 * ((normal ? 1 : 0) + (color ? 2 : 0) + 4 * (position?.length ?? 0));
    if (!this.made.has(key)) this.made.set(key, this.make());
    return this.made.get(key);
  }
}

// 奥行きだけの描画。形の種類ごとの材質を着せ、切り抜きと近くで消える面は画像どおりの形で描く。
// 動きの絵は本描きと同じ順で描くので、ほかの形は overrideMaterial で描き、切り抜きと近くで消える面だけをここで重ねる。
const CUT_LAYER = 2;
const cutOf = ({ material, userData }) => material.userData?.kegaLeaf?.cut || userData.kegaNearFade?.value.y > 0;
class CutDepth {
  constructor() {
    this.nodes = [];
    this.plain = new ByShape(() => new THREE.MeshBasicMaterial({ colorWrite: false }));
    this.made = [new WeakMap(), new WeakMap()];
  }
  materialOf(node, moves) {
    if (!cutOf(node)) return this.plain.of(node);
    const source = node.material;
    const made = this.made[moves ? 1 : 0];
    if (!made.has(source)) {
      const leaf = source.userData.kegaLeaf?.cut ? source : null;
      const depth = gameMotionMaterial(leaf);
      depth.colorWrite = moves;
      depth.side = source.side;
      made.set(source, depth);
    }
    return made.get(source);
  }
  draw(renderer, scene, view, moves) {
    if (!this.nodes.length) return;
    const own = this.nodes.map((node) => node.material);
    const turns = this.nodes.map(({ userData }) => userData.turn);
    const autoClear = renderer.autoClear;
    const layers = view.layers.mask;
    this.nodes.forEach((node) => {
      node.userData.turn = undefined;
      node.layers.enable(CUT_LAYER);
      node.material = this.materialOf(node, moves);
    });
    renderer.autoClear = false;
    view.layers.set(CUT_LAYER);
    renderer.render(scene, view);
    view.layers.mask = layers;
    renderer.autoClear = autoClear;
    this.nodes.forEach((node, k) => {
      node.layers.disable(CUT_LAYER);
      node.material = own[k];
      node.userData.turn = turns[k];
    });
  }
}

function gamePass(optics) {
  return new ShaderPass(new THREE.ShaderMaterial({
    depthWrite: false, depthTest: false,
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: optics.depth.depthTexture }, tMotion: { value: optics.depth.texture },
      gameSize: { value: optics.bufSize }, gamePlanes: { value: new THREE.Vector3() },
      shaderId: { value: 0 }, gameParams: { value: new THREE.Vector4() }, hasMotion: { value: false },
    },
    vertexShader: `varying vec2 screenPos;
      void main() {
        screenPos = vec2(uv.x, 1.0 - uv.y);
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      varying vec2 screenPos;
      uniform sampler2D tDiffuse, tDepth, tMotion;
      uniform vec2 gameSize;
      uniform vec3 gamePlanes;
      uniform int shaderId;
      uniform vec4 gameParams;
      uniform bool hasMotion;
      vec2 coord(vec2 q) { return clamp(vec2(q.x, 1.0 - q.y), 0.5 / gameSize, 1.0 - 0.5 / gameSize); }
      vec3 colorAt(vec2 q) { return texture2D(tDiffuse, coord(q)).rgb; }
      float depthAt(vec2 q) {
        float d = texture2D(tDepth, coord(q)).r;
        float a = gamePlanes.x, b = gamePlanes.y;
        return d >= 0.99999 ? b : a * b / (b - d * (b - a));
      }
      void main() {
        vec4 p = gameParams;
        vec2 uv = screenPos;
        vec4 src = texture2D(tDiffuse, coord(uv));
        vec3 rgb = src.rgb;
        vec2 pixel = 1.0 / gameSize;
        vec2 motion = hasMotion ? texture2D(tMotion, coord(uv)).xy : vec2(0.0);
        float depth = depthAt(uv);
        float focal = gamePlanes.z;
        vec2 ray = (uv - 0.5) * vec2(gameSize.x / gameSize.y, -1.0) * (2.0 * focal);
        float dx = depthAt(uv + vec2(pixel.x, 0.0)) - depth;
        float dy = depthAt(uv + vec2(0.0, pixel.y)) - depth;
        float footprint = depth * 2.0 * focal * pixel.y;
        vec3 normalDir = normalize(vec3(dx, -dy, footprint + dot(ray, vec2(dx, -dy))));
        ${GAME_POST}
        gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), src.a);
      }`,
  }));
}

function reliefOf(material) {
  const flat = material.metalness > 0 || !material.metalnessMap || material.transparent || material.alphaTest > 0;
  return flat ? 0 : Math.min(Math.max(material.userData.relief ?? 0, 0), 0.5);
}
function laidPictures(material) {
  return material.userData.walls > 0 || reliefOf(material) > 0;
}
function codeShader(material, shader, specular) {
  if (material.userData.kegaNearFade) fadeMeshShader(shader, material.userData.kegaNearFade);
  if (material.userData.game) surfaceShader(shader, material.userData.game, material.userData.gameLate);
  if (material.userData.kegaPbr) pbrShader(shader, material, specular);
  if (material.userData.kegaDetail) detailShader(shader, material.userData.kegaDetail);
  if (material.userData.kegaFactors === true) factorShader(shader);
  if (material.userData.kegaDiorama) dioramaShader(shader, material.userData.kegaDiorama);
  if (material.userData.kegaLeaf) leafShader(shader, material.userData.kegaLeaf);
  if (laidPictures(material)) laidShader(shader, material.userData.walls ?? 0, reliefOf(material));
}
function codeKey(material) {
  const d = material.userData.kegaDiorama;
  const leaf = material.userData.kegaLeaf;
  return `${material.userData.kegaNearFade ? "-fade" : ""}${laidPictures(material) ? (reliefOf(material) > 0 ? "-relief" : "-steep") : ""}${leaf ? `-leaf${leaf.cut ? "-cut" : ""}${leaf.through > 0 ? "-through" : ""}` : ""}${material.userData.game ? (material.userData.gameLate ? "-behind" : "-game") : ""}${material.userData.kegaPbr ? "-pbr" : ""}${material.userData.kegaDetail ? "-detail" : ""}${material.userData.kegaFactors === true ? "-factors" : ""}${d ? (d.lit ? "-dio-lit" : "-dio-basic") : ""}`;
}
function withCode(material) {
  if (codeKey(material) === "") return material;
  material.onBeforeCompile = (shader) => codeShader(material, shader);
  material.customProgramCacheKey = () => `kega${codeKey(material)}`;
  return material;
}

const glowMended = (cap) => /* glsl */ `
  const float glowCap = ${glslFloat(cap)};
  vec3 mended(vec3 c) {
    uvec3 bits = floatBitsToUint(c);
    return mix(uintBitsToFloat(min(bits, uvec3(0x46800000u))), vec3(0.0), greaterThan(bits, uvec3(0x7f800000u)));
  }
  vec3 capped(vec3 c, float cap) {
    float top = max(c.r, max(c.g, c.b));
    return top > cap ? c * (cap / top) : c;
  }
  vec3 mendedAt(sampler2D map, vec2 uv) {
    vec3 c = texture2D(map, uv).rgb;
    if (all(lessThanEqual(floatBitsToUint(c), uvec3(floatBitsToUint(0.25 * glowCap))))) return c;
    ivec2 last = textureSize(map, 0) - 1;
    vec2 at = uv * vec2(last + 1) - 0.5;
    vec2 first = floor(at);
    c = vec3(0.0);
    for (int k = 0; k < 4; k++) {
      ivec2 go = ivec2(k & 1, k >> 1);
      vec2 w = mix(1.0 - (at - first), at - first, vec2(go));
      c += w.x * w.y * capped(mended(texelFetch(map, clamp(ivec2(first) + go, ivec2(0), last), 0).rgb), glowCap);
    }
    return c;
  }
`;

// WHY: 元のままの render は、にじみを元の絵に足すために、縁ならしの倍率の絵をもう一度読み書きする。光の絵だけを作り、足すのは仕上げの段に任せる。
class BloomPass extends UnrealBloomPass {
  constructor(...asked) {
    super(...asked);
    for (const target of [this.renderTargetBright, ...this.renderTargetsHorizontal, ...this.renderTargetsVertical]) target.depthBuffer = false;
  }
  get glow() {
    return this.renderTargetsHorizontal[0].texture;
  }
  draw(renderer, material, target) {
    this.fsQuad.material = material;
    renderer.setRenderTarget(target);
    this.fsQuad.render(renderer);
    return target.texture;
  }
  render(renderer, writeBuffer, readBuffer) {
    const { highPassUniforms: picked, compositeMaterial: sum } = this;
    picked.tDiffuse.value = readBuffer.texture;
    picked.luminosityThreshold.value = this.threshold;
    let light = this.draw(renderer, this.materialHighPassFilter, this.renderTargetBright);
    for (let i = 0; i < this.nMips; i += 1) {
      const blur = this.separableBlurMaterials[i];
      for (const [direction, target] of [[UnrealBloomPass.BlurDirectionX, this.renderTargetsHorizontal[i]], [UnrealBloomPass.BlurDirectionY, this.renderTargetsVertical[i]]]) {
        blur.uniforms.colorTexture.value = light;
        blur.uniforms.direction.value = direction;
        light = this.draw(renderer, blur, target);
      }
    }
    sum.uniforms.bloomStrength.value = this.strength;
    sum.uniforms.bloomRadius.value = this.radius;
    sum.uniforms.bloomTintColors.value = this.bloomTintColors;
    this.draw(renderer, sum, this.renderTargetsHorizontal[0]);
  }
}

function mendGlow(bloom, cap) {
  const filter = bloom.materialHighPassFilter;
  filter.fragmentShader = filter.fragmentShader
    .replace("void main()", `${glowMended(cap)}\nvoid main()`)
    .replace("texture2D( tDiffuse, vUv )", "vec4( mendedAt( tDiffuse, vUv ), 1.0 )");
}

// にじみを表示の色に重ねる (Look の glow_mode が 1..3): UnrealBloomPass の明るい所を選ぶ所を
// 「最も明るい成分がしきい値から幅 glow_scale で上がる割合と glow_bloom の大きい方」に替え、段を glow_levels の重みで足し
// (1/64・1/128 の段は重みがある時だけ足す)、元の絵には足さずに取っておく。GlowOverPass が表示の色にしてから重ねる。
function softGlow(bloom, glow) {
  const stages = glow.levels[6] > 0 ? 7 : glow.levels[5] > 0 ? 6 : 5;
  if (stages > bloom.nMips) widenGlow(bloom, stages);
  bloom.threshold = glow.threshold;
  bloom.radius = 0;
  bloom.materialHighPassFilter = new THREE.ShaderMaterial({
    uniforms: Object.assign(bloom.highPassUniforms, { glowScale: { value: glow.scale }, glowBloom: { value: glow.bloom } }),
    vertexShader: bloom.materialHighPassFilter.vertexShader,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float luminosityThreshold;
      uniform float glowScale;
      uniform float glowBloom;
      varying vec2 vUv;
      ${glowMended(glow.cap)}
      void main() {
        vec3 c = mendedAt(tDiffuse, vUv);
        float picked = max(smoothstep(luminosityThreshold, luminosityThreshold + glowScale, max(c.r, max(c.g, c.b))), glowBloom);
        gl_FragColor = vec4(min(c * picked, vec3(12.0)), 1.0);
      }`,
  });
  bloom.compositeMaterial.uniforms.bloomFactors.value = glow.levels.slice(0, bloom.nMips);
}

// UnrealBloomPass の段を 5 から stages まで増やす (半径は 3, 5, .. と 2 ずつ。Mac と Windows の blur_pass と同じ)。大きさは addPass の setSize が決める。
function widenGlow(bloom, stages) {
  for (let i = bloom.nMips; i < stages; i += 1) {
    for (const list of [bloom.renderTargetsHorizontal, bloom.renderTargetsVertical]) {
      list.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    }
    bloom.separableBlurMaterials.push(bloom.getSeperableBlurMaterial(3 + 2 * i));
  }
  bloom.nMips = stages;
  const textures = bloom.renderTargetsVertical.map((_, k) => `uniform sampler2D blurTexture${k + 1};`).join("\n");
  const sum = bloom.renderTargetsVertical.map((_, k) => `bloomFactors[${k}] * texture2D(blurTexture${k + 1}, vUv)`).join(" + ");
  const uniforms = { bloomStrength: { value: 1 }, bloomFactors: { value: null }, bloomTintColors: { value: null }, bloomRadius: { value: 0 } };
  bloom.renderTargetsVertical.forEach((target, k) => (uniforms[`blurTexture${k + 1}`] = { value: target.texture }));
  bloom.compositeMaterial.dispose();
  bloom.compositeMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: bloom.compositeMaterial.vertexShader,
    fragmentShader: `
      varying vec2 vUv;
      ${textures}
      uniform float bloomStrength;
      uniform float bloomFactors[${stages}];
      void main() {
        gl_FragColor = bloomStrength * (${sum});
      }`,
  });
}

class GlowOverPass extends Pass {
  constructor(bloom, mode, white = "") {
    super();
    this.bloom = bloom;
    this.material = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tGlow: { value: null }, exposure: { value: 1 }, mode: { value: mode } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tGlow;
        uniform float exposure;
        uniform float mode;
        varying vec2 vUv;
        vec3 fit(vec3 v) {
          vec3 a = v * (v + 0.0245786) - 0.000090537;
          vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
          return a / b;
        }
        vec3 aces(vec3 c) {
          const mat3 into = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
          const mat3 back = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
          return clamp(back * fit(into * (c * exposure / 0.6))${white}, 0.0, 1.0);
        }
        vec3 toSrgb(vec3 c) {
          return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
        }
        vec3 over(vec3 c, vec3 g) {
          c = clamp(c, 0.0, 1.0);
          if (mode > 2.5) return clamp(c + g, 0.0, 1.0);
          if (mode > 1.5) return max(c + g - c * g, 0.0);
          g = g * 0.5 + 0.5;
          vec3 low = c - (1.0 - 2.0 * g) * c * (1.0 - c);
          vec3 dark = c + (2.0 * g - 1.0) * (4.0 * c * (4.0 * c + 1.0) * (c - 1.0) + 7.0 * c);
          vec3 light = c + (2.0 * g - 1.0) * (sqrt(c) - c);
          return mix(mix(light, dark, vec3(lessThanEqual(c, vec3(0.25)))), low, vec3(lessThanEqual(g, vec3(0.5))));
        }
        void main() {
          vec4 base = texture2D(tDiffuse, vUv);
          gl_FragColor = vec4(over(base.rgb, toSrgb(aces(texture2D(tGlow, vUv).rgb))), base.a);
        }`,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }
  render(renderer, writeBuffer, readBuffer) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.material.uniforms.tGlow.value = this.bloom.glow;
    this.material.uniforms.exposure.value = renderer.toneMappingExposure;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }
}

const FULL_VERTEX = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

// 7 段のにじみを、重みの付いた段ごとにバイキュービックで拡大して足す (Mac と Windows の glow_cubic と同じ)。
const GLOW_GATHER = /* glsl */ `
  uniform sampler2D level0;
  uniform sampler2D level1;
  uniform sampler2D level2;
  uniform sampler2D level3;
  uniform sampler2D level4;
  uniform sampler2D level5;
  uniform sampler2D level6;
  uniform float weights[7];
  uniform float intensity;
  vec3 cubic(sampler2D map, float weight, vec2 uv) {
    if (weight <= 0.0) return vec3(0.0);
    vec2 size = vec2(textureSize(map, 0));
    vec2 st = uv * size + 0.5;
    vec2 n = floor(st);
    vec2 f = st - n;
    vec2 w0 = (f * (f * (-f + 3.0) - 3.0) + 1.0) / 6.0;
    vec2 w1 = (f * f * (3.0 * f - 6.0) + 4.0) / 6.0;
    vec2 w2 = (f * (f * (-3.0 * f + 3.0) + 3.0) + 1.0) / 6.0;
    vec2 w3 = f * f * f / 6.0;
    vec2 g0 = w0 + w1;
    vec2 g1 = w2 + w3;
    vec2 p0 = (n - 1.0 + w1 / g0 - 0.5) / size;
    vec2 p1 = (n + 1.0 + w3 / g1 - 0.5) / size;
    vec3 top = g0.x * texture2D(map, p0).rgb + g1.x * texture2D(map, vec2(p1.x, p0.y)).rgb;
    vec3 bottom = g0.x * texture2D(map, vec2(p0.x, p1.y)).rgb + g1.x * texture2D(map, p1).rgb;
    return weight * (g0.y * top + g1.y * bottom);
  }
  vec3 gather(vec2 uv) {
    return intensity * (cubic(level0, weights[0], uv) + cubic(level1, weights[1], uv) + cubic(level2, weights[2], uv) + cubic(level3, weights[3], uv)
      + cubic(level4, weights[4], uv) + cubic(level5, weights[5], uv) + cubic(level6, weights[6], uv));
  }
`;

// にじみ (Look の glow_style_godot): Godot 4 と同じに、1/2 から段ごとに半分へ縮めながら 9 タップの決まった核でぼかす。
// 1 段目は明るい点の重みを下げてぼかし、ぼかした後の色でしきい値を見る。スクリーンと足し算は、ここで露出を掛けた絵に重ねて
// 次の pass (仕上げ・OutputPass) へ渡す。ソフトライトは GodotGlowOverPass が表示の色に重ねる。
class GodotGlowPass extends Pass {
  constructor(glow, screenWhite = 1) {
    super();
    this.glow = glow;
    this.stages = Math.max(1, ...glow.levels.map((w, k) => (w > 0 ? k + 1 : 0)));
    this.across = [];
    this.down = [];
    for (let i = 0; i < 7; i += 1) {
      this.across.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
      this.down.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    }
    this.chain = new THREE.ShaderMaterial({
      uniforms: { source: { value: null }, way: { value: new THREE.Vector3() }, exposure: { value: 1 }, glowset: { value: new THREE.Vector3(glow.bloom, glow.threshold, glow.scale) } },
      vertexShader: FULL_VERTEX,
      fragmentShader: `
        uniform sampler2D source;
        uniform vec3 way;
        uniform float exposure;
        uniform vec3 glowset;
        varying vec2 vUv;
        ${glowMended(glow.cap)}
        void main() {
          const float taps[5] = float[5](0.2024, 0.1790, 0.1240, 0.0672, 0.0285);
          const vec3 luma = vec3(0.299, 0.587, 0.114) / 12.0;
          vec3 color = vec3(0.0);
          for (int i = -4; i <= 4; i++) {
            vec2 q = vUv + way.xy * float(i);
            vec3 c;
            if (way.z > 0.5 && way.z < 1.5) {
              c = mendedAt(source, q);
              c /= 1.0 + dot(c, luma);
            } else {
              c = texture2D(source, q).rgb;
            }
            color += c * taps[i < 0 ? -i : i];
          }
          if (way.z > 1.5) {
            color = color / (1.0 - dot(color, luma)) * exposure;
            color = min(color * max(smoothstep(glowset.y, glowset.y + glowset.z, max(color.r, max(color.g, color.b))), glowset.x), vec3(12.0));
          }
          gl_FragColor = vec4(color, 1.0);
        }`,
    });
    this.join = new THREE.ShaderMaterial({
      uniforms: Object.assign(godotGlowUniforms(this), { tDiffuse: { value: null }, exposure: { value: 1 }, mode: { value: glow.mode } }),
      vertexShader: FULL_VERTEX,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float exposure;
        uniform float mode;
        varying vec2 vUv;
        ${GLOW_GATHER}
        void main() {
          vec4 texel = texture2D(tDiffuse, vUv);
          vec3 s = texel.rgb * exposure;
          vec3 g = gather(vUv);
          ${screenWhite === 1 ? "vec3 m = mode > 2.5 ? s + g : s + clamp(g, 0.0, 1.0) - s * clamp(g, 0.0, 1.0);" : `vec3 m = mode > 2.5 ? s + g : s + clamp(g, 0.0, ${glslFloat(screenWhite)}) - s * clamp(g, 0.0, ${glslFloat(screenWhite)}) / ${glslFloat(screenWhite)};`}
          gl_FragColor = vec4(m / exposure, texel.a);
        }`,
    });
    this.quad = new FullScreenQuad(this.chain);
    this.needsSwap = glow.mode > 1;
  }
  setSize(width, height) {
    let w = width;
    let h = height;
    for (let i = 0; i < 7; i += 1) {
      w = Math.max(Math.floor(w / 2), 1);
      h = Math.max(Math.floor(h / 2), 1);
      this.across[i].setSize(w, h);
      this.down[i].setSize(w, h);
    }
  }
  render(renderer, writeBuffer, readBuffer) {
    const exposure = renderer.toneMappingExposure;
    const u = this.chain.uniforms;
    u.exposure.value = exposure;
    this.quad.material = this.chain;
    let from = readBuffer.texture;
    for (let i = 0; i < this.stages; i += 1) {
      const { width, height } = this.across[i];
      u.source.value = from;
      u.way.value.set(1 / width, 0, i === 0 ? 1 : 0);
      renderer.setRenderTarget(this.across[i]);
      this.quad.render(renderer);
      u.source.value = this.across[i].texture;
      u.way.value.set(0, 1 / height, i === 0 ? 2 : 0);
      renderer.setRenderTarget(this.down[i]);
      this.quad.render(renderer);
      from = this.down[i].texture;
    }
    if (!this.needsSwap) return;
    this.join.uniforms.tDiffuse.value = readBuffer.texture;
    this.join.uniforms.exposure.value = exposure;
    this.quad.material = this.join;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}

function godotGlowUniforms(pass) {
  const uniforms = { weights: { value: pass.glow.levels }, intensity: { value: pass.glow.intensity } };
  pass.down.forEach((target, k) => (uniforms[`level${k}`] = { value: target.texture }));
  return uniforms;
}

// ソフトライト (glow_style_godot): 表示の色 (線形) に、トーンマップしたにじみを Godot 4 と同じ式で重ねる。
class GodotGlowOverPass extends Pass {
  constructor(chain, white = "") {
    super();
    this.material = new THREE.ShaderMaterial({
      uniforms: Object.assign(godotGlowUniforms(chain), { tDiffuse: { value: null } }),
      vertexShader: FULL_VERTEX,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        varying vec2 vUv;
        ${GLOW_GATHER}
        vec3 fit(vec3 v) {
          vec3 a = v * (v + 0.0245786) - 0.000090537;
          vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
          return a / b;
        }
        vec3 aces(vec3 c) {
          const mat3 into = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
          const mat3 back = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
          return clamp(back * fit(into * (c / 0.6))${white}, 0.0, 1.0);
        }
        vec3 toSrgb(vec3 c) {
          return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
        }
        vec3 toLinear(vec3 c) {
          return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(0.04045))));
        }
        void main() {
          vec4 base = texture2D(tDiffuse, vUv);
          vec3 c = toLinear(clamp(base.rgb, 0.0, 1.0));
          vec3 g = clamp(aces(gather(vUv)), 0.0, 1.0);
          vec3 d = mix(sqrt(c), ((16.0 * c - 12.0) * c + 4.0) * c, vec3(lessThanEqual(c, vec3(0.25))));
          gl_FragColor = vec4(toSrgb(c + g * (d - c)), base.a);
        }`,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }
  render(renderer, writeBuffer, readBuffer) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }
}

// Look の post_style_compatibility: Godot 4 の Compatibility の描画と同じ仕上げ (OutputPass の代わり)。
// 3D の絵を Godot の 10 bit (x0.25) の sRGB の値 (整数 0..1023) にし、にじみがあれば 1/2 で明るい所を選び (4x4 の画素を Godot の
// 5 タップと同じ重みで)、1/16 まで縮めて 1/2 まで戻し (段も 10 bit の整数)、スクリーンで重ねて (白の sRGB の値で切る) 3 次の式で
// 線形に戻す。ACES (白で割る) で表示の色にし、Godot の sRGB の式で 10 bit にする。式は Mac と Windows の compat_* と同じ。
const COMPAT_COMMON = /* glsl */ `
  uniform float godotExposure;
  uniform float intensity;
  uniform vec3 glowset;
  uniform float srgbWhite;
  varying vec2 vUv;
  vec3 godotSrgb(vec3 c) { return max(1.055 * pow(max(c, 0.0), vec3(0.416666667)) - 0.055, 0.0); }
  vec3 godotLinear(vec3 c) { return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }
  vec3 tenBit(vec3 c) { return roundEven(clamp(c, 0.0, 1.0) * 1023.0) / 1023.0; }
  vec3 code(vec3 c) { return roundEven(clamp(0.25 * godotSrgb(c * godotExposure), 0.0, 1.0) * 1023.0); }
  vec3 fit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }
  vec3 aces(vec3 c) {
    const mat3 into = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
    const mat3 back = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
    return clamp(back * fit(into * (c * 1.8)) / WHITE, 0.0, 1.0);
  }
  // Godot の Compatibility の adjustment: sRGB の値で明暗の差を 0.5 のまわりに、鮮やかさを 3 色の平均のまわりに広げる。
  vec3 adjusted(vec3 c) {
  #ifdef ADJUST
    c = mix(vec3(0.5), c, CONTRAST);
    return mix(vec3(dot(c, vec3(1.0)) * (1.0 / 3.0)), c, SATURATION);
  #else
    return c;
  #endif
  }
  vec3 up(sampler2D map, vec2 uv, vec2 h) {
    vec3 c = texture2D(map, uv + vec2(-2.0 * h.x, 0.0)).rgb + texture2D(map, uv + vec2(2.0 * h.x, 0.0)).rgb;
    c += texture2D(map, uv + vec2(0.0, 2.0 * h.y)).rgb + texture2D(map, uv + vec2(0.0, -2.0 * h.y)).rgb;
    c += 2.0 * (texture2D(map, uv + h).rgb + texture2D(map, uv - h).rgb + texture2D(map, uv + vec2(h.x, -h.y)).rgb + texture2D(map, uv + vec2(-h.x, h.y)).rgb);
    return c;
  }
`;

// 足し算の形 (set_shape_blend の blend_add) を、Compatibility でにじみか adjustment がある時に Godot と同じ値で足す: Mac・Windows は
// その時の 2 枚目に 10 bit の sRGB の値 (にじみがあれば x0.25) を持ち、足し算もその値で足す (Godot の Compatibility が足すのと同じ)。
// Web の 3D の絵は線形の光なので、足し算の形だけを別の絵 (codes) に「濃さ x 形の色の値」で足し、CompatPass が絵の値に足す。
// 奥は RenderPass の奥行きの絵と比べる (足し算の形は奥行きを書かない)。
const ADD_LAYER = 1;
class AddCodesPass extends Pass {
  constructor(scene, view, scale, samples) {
    super();
    this.needsSwap = false;
    this.scene = scene;
    this.view = view;
    this.codes = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false, samples });
    this.uniforms = { kegaDepth: { value: null }, kegaExposure: { value: 1 }, kegaScale: { value: scale } };
    this.on = { value: 0 };
    this.count = 0;
    this.clearColor = new THREE.Color();
  }
  setSize(width, height) {
    this.codes.setSize(width, height);
  }
  render(renderer, writeBuffer, readBuffer) {
    this.on.value = this.count > 0 ? 1 : 0;
    if (this.count === 0) return;
    this.uniforms.kegaDepth.value = readBuffer.depthTexture;
    this.uniforms.kegaExposure.value = renderer.toneMappingExposure / (0.6 * 1.8);
    const { scene, view } = this;
    const background = scene.background;
    const shadows = renderer.shadowMap.autoUpdate;
    const autoClear = renderer.autoClear;
    renderer.getClearColor(this.clearColor);
    const clearAlpha = renderer.getClearAlpha();
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.codes);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    const layers = view.layers.mask;
    view.layers.set(ADD_LAYER);
    renderer.render(scene, view);
    view.layers.mask = layers;
    renderer.setClearColor(this.clearColor, clearAlpha);
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = shadows;
    scene.background = background;
  }
}
class CompatPass extends Pass {
  constructor(spec, adds) {
    super();
    this.glow = spec.glow.mode > 0 && spec.glow.intensity > 0;
    this.levels = [];
    this.ups = [];
    for (let i = 0; i < 4; i += 1) {
      this.levels.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
      this.ups.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    }
    const adjust = compatAdjusts(spec);
    const material = (main, extra = {}) =>
      new THREE.ShaderMaterial({
        defines: Object.assign({ WHITE: glslFloat(whiteDivisor(spec)) }, adjust ? { ADJUST: 1, SATURATION: glslFloat(spec.finish.saturation), CONTRAST: glslFloat(spec.finish.contrast) } : {}),
        uniforms: Object.assign(
          { source: { value: null }, glow: { value: null }, adds: { value: adds.codes.texture }, addsOn: adds.on, pixel: { value: new THREE.Vector2() }, godotExposure: { value: 1 }, intensity: { value: spec.glow.intensity }, glowset: { value: new THREE.Vector3(spec.glow.bloom, spec.glow.threshold, spec.glow.scale) }, srgbWhite: { value: 1.055 * Math.pow(Math.max(spec.white, 1), 1 / 2.4) - 0.055 } },
          extra,
        ),
        vertexShader: FULL_VERTEX,
        fragmentShader: `
          uniform sampler2D source;
          uniform sampler2D glow;
          uniform sampler2D adds;
          uniform float addsOn;
          uniform vec2 pixel;
          ${COMPAT_COMMON}
          ${glowMended(spec.glow.cap)}
          vec3 codeAt(ivec2 at) { return roundEven(code(mended(texelFetch(source, at, 0).rgb)) + addsOn * texelFetch(adds, at, 0).rgb); }
          void main() { ${main} }`,
      });
    this.filter = material(`
      ivec2 last = textureSize(source, 0) - 1;
      ivec2 at = ivec2(gl_FragCoord.xy) * 2;
      float cap = 269.81625 * pow(max(glowCap * godotExposure, 0.0), 0.416666667);
      vec3 sum = vec3(0.0);
      for (int y = -1; y <= 2; y++) {
        for (int x = -1; x <= 2; x++) {
          float w = (x == 0 || x == 1) && (y == 0 || y == 1) ? 1.25 : 0.25;
          sum += w * max(roundEven(capped(codeAt(clamp(at + ivec2(x, y), ivec2(0), last)) + 14.06625, cap) - 14.06625), 0.0);
        }
      }
      vec3 c = sum / 2046.0;
      c = min(c * max(smoothstep(glowset.y, glowset.y + glowset.z, max(c.r, max(c.g, c.b))), glowset.x), vec3(12.0));
      gl_FragColor = vec4(roundEven(clamp(0.25 * c, 0.0, 1.0) * 1023.0), 1.0);`);
    this.down = material(`
      vec2 uv = gl_FragCoord.xy * pixel;
      vec2 h = pixel * 0.5;
      vec3 c = texture2D(source, uv).rgb * 4.0 + texture2D(source, uv - h).rgb + texture2D(source, uv + h).rgb;
      c += texture2D(source, uv + vec2(h.x, -h.y)).rgb + texture2D(source, uv + vec2(-h.x, h.y)).rgb;
      gl_FragColor = vec4(roundEven(c / 8.0), 1.0);`);
    this.upward = material(`gl_FragColor = vec4(roundEven(up(source, gl_FragCoord.xy * pixel, pixel * 0.5) / 12.0), 1.0);`);
    this.join = material(`
      vec2 size = vec2(textureSize(source, 0));
      vec3 scene = texelFetch(source, ivec2(gl_FragCoord.xy), 0).rgb;
      #ifdef ADJUST
      if (intensity <= 0.0) { gl_FragColor = vec4(tenBit(adjusted(godotSrgb(aces(godotLinear(roundEven(roundEven(clamp(godotSrgb(scene * godotExposure), 0.0, 1.0) * 1023.0) + addsOn * texelFetch(adds, ivec2(gl_FragCoord.xy), 0).rgb) / 1023.0))))), 1.0); return; }
      #else
      if (intensity <= 0.0) { gl_FragColor = vec4(tenBit(godotSrgb(aces(scene * godotExposure))), 1.0); return; }
      #endif
      vec3 s = codeAt(ivec2(gl_FragCoord.xy)) / 255.75;
      vec3 g = clamp(up(glow, gl_FragCoord.xy / size, 0.5 / size) / 3069.0 * intensity, 0.0, srgbWhite);
      vec3 c = godotLinear(s + g - s * g / srgbWhite);
      gl_FragColor = vec4(tenBit(adjusted(godotSrgb(aces(max(c, 0.0))))), 1.0);`);
    if (!this.glow) this.join.uniforms.intensity.value = 0;
    this.quad = new FullScreenQuad(this.filter);
  }
  setSize(width, height) {
    let w = width;
    let h = height;
    for (let i = 0; i < 4; i += 1) {
      w = Math.max(Math.floor(w / 2), 1);
      h = Math.max(Math.floor(h / 2), 1);
      this.levels[i].setSize(w, h);
      this.ups[i].setSize(w, h);
    }
  }
  step(renderer, material, source, target) {
    material.uniforms.source.value = source;
    material.uniforms.pixel.value.set(1 / target.width, 1 / target.height);
    this.quad.material = material;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }
  render(renderer, writeBuffer, readBuffer) {
    const exposure = renderer.toneMappingExposure / (0.6 * 1.8);
    for (const material of [this.filter, this.join]) material.uniforms.godotExposure.value = exposure;
    if (this.glow) {
      this.step(renderer, this.filter, readBuffer.texture, this.levels[0]);
      for (let i = 1; i < 4; i += 1) this.step(renderer, this.down, this.levels[i - 1].texture, this.levels[i]);
      this.step(renderer, this.upward, this.levels[3].texture, this.ups[2]);
      this.step(renderer, this.upward, this.ups[2].texture, this.ups[1]);
      this.step(renderer, this.upward, this.ups[1].texture, this.levels[0]);
    }
    this.join.uniforms.source.value = readBuffer.texture;
    this.join.uniforms.glow.value = this.levels[0].texture;
    this.quad.material = this.join;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}

// 世界の位置と法線を fragment へ渡し、pattern で色・粗さ・発光を変える。
const NOISE = /* glsl */ `
  varying vec3 vWorld;
  varying vec3 vWorldNormal;
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
  }
`;

// 世界の位置 (vWorld) と法線 (vWorldNormal) から色・粗さ・発光を変える材質にする。pattern は GLSL の文で、
// diffuseColor・roughnessScale・metalAdd (金属らしさに足す量)・glow を書き換えてよい。noise2(vec2) と hash12(vec2) が使える。
export function patterned(material, pattern) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorld;\nvarying vec3 vWorldNormal;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        #ifdef USE_INSTANCING
          mat4 placed = modelMatrix * instanceMatrix;
        #else
          mat4 placed = modelMatrix;
        #endif
        vWorld = (placed * vec4(transformed, 1.0)).xyz;
        vWorldNormal = normalize(mat3(placed) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${NOISE}`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n float roughnessScale = 1.0; float metalAdd = 0.0; vec3 glow = vec3(0.0);")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${pattern}\n totalEmissiveRadiance += glow;`)
      .replace("#include <lights_physical_fragment>", "roughnessFactor *= roughnessScale;\n metalnessFactor = clamp(metalnessFactor + metalAdd, 0.0, 1.0);\n#include <lights_physical_fragment>");
  };
  // onBeforeCompile の中身は同じなので、模様ごとに別の program にする。
  material.onBeforeCompile.steady = true;
  material.customProgramCacheKey = () => pattern;
  return material;
}

// 材質の作り方: material (three.js の材質)、casts (並べた箱が影を落とす)、receives (影を受ける。箱は false と書かなければ受け、
// 玉・円柱などの単独の形は true と書いた時だけ受ける)、batched (不透明な箱を
// InstancedMesh でまとめて描く。透ける材質は false)、top (ほかの物に隠れない)、lit (false なら自分で光る物として、
// 単独の形でも影を落とさない)。
function engineMaterials() {
  return {
    [PLAIN]: { material: new THREE.MeshStandardMaterial({ roughness: 0.6 }), casts: true },
    [METAL]: { material: new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.85 }), casts: true },
    [GLASS]: { material: new THREE.MeshStandardMaterial({ roughness: 0.08, metalness: 0.8 }), casts: true },
    [GLOW]: { material: new THREE.MeshBasicMaterial({ toneMapped: false }), casts: false, lit: false },
  };
}

// 上は青、地平線は暖かい白、太陽の周りは明るくにじむ。カメラと一緒に動くので遠さは変わらない。
// 雲は向きから決まる模様 (時間で動かない) なので、同じカメラからは毎回同じ空になる。
// fog: 空に霞を掛ける割合と霞の色 (映り込みの空には掛けない)。
// procedural: Look の sky_style_procedural の時の地面の地平線と移り方 (sky_procedural の値。日の色 x 強さは sunSky)。
function makeSky(sun, spec, fog = null, procedural = null) {
  const clouds = spec.clouds;
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sun: { value: sun },
      zenith: { value: new THREE.Vector3(...spec.zenith) },
      horizon: { value: new THREE.Vector3(...spec.horizon) },
      ground: { value: new THREE.Vector3(...spec.ground) },
      glowColor: { value: new THREE.Vector3(...spec.glow) },
      disk: { value: spec.disk },
      curve: { value: spec.curve },
      cloudAmount: { value: clouds.amount },
      cloudColor: { value: new THREE.Vector3(...clouds.color) },
      cloudShade: { value: new THREE.Vector3(...clouds.shade) },
      cloudScale: { value: clouds.scale },
      fogTint: { value: fog ? fog.color : new THREE.Color() },
      fogSky: { value: fog ? fog.amount : 0 },
      sunSky: { value: new THREE.Vector3(...(procedural ? procedural.sunSky : [0, 0, 0])) },
    },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      uniform vec3 sun;
      uniform vec3 zenith;
      uniform vec3 horizon;
      uniform vec3 ground;
      uniform vec3 glowColor;
      uniform float disk;
      uniform float curve;
      uniform float cloudAmount;
      uniform vec3 cloudColor;
      uniform vec3 cloudShade;
      uniform float cloudScale;
      uniform vec3 fogTint;
      uniform float fogSky;
      uniform vec3 sunSky;
      varying vec3 vDirection;
      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int k = 0; k < 5; k++) {
          v += a * noise2(p);
          p = p * 2.03 + vec2(17.3, 9.1);
          a *= 0.5;
        }
        return v;
      }
      void main() {
        vec3 d = normalize(vDirection);
        vec3 s = normalize(sun);
        float up = clamp(d.y, -1.0, 1.0);
        vec3 color = up > 0.0 ? mix(horizon, zenith, pow(up, curve)) : mix(horizon, ground, pow(-up, 0.4));
        float glow = max(dot(d, s), 0.0);
        color += glowColor * pow(glow, 8.0) * 0.35;
        if (cloudAmount > 0.0 && up > 0.0) {
          vec2 plane = d.xz / (up + 0.12) * cloudScale;
          float shape = fbm(plane * 0.9 + vec2(3.7, 1.9));
          float edge = 0.72 - 0.42 * cloudAmount;
          float cover = smoothstep(edge, edge + 0.14, shape);
          float toward = fbm(plane * 0.9 + vec2(3.7, 1.9) + s.xz * 0.22);
          float lit = clamp(0.55 + (shape - toward) * 3.2, 0.0, 1.0);
          vec3 cloud = mix(cloudShade, cloudColor, lit) + glowColor * pow(glow, 5.0) * 0.5;
          color = mix(color, cloud, cover * smoothstep(0.0, 0.16, up));
        }
        color += glowColor * pow(glow, 600.0) * disk;${procedural ? `
        {
${proceduralSkyGlsl({ sky: { ...spec, curve: spec.curve }, procedural }, sun.clone().normalize(), "sun", `vec3( ${sun.toArray().map(glslNumber).join(", ")} )`, "zenith", "horizon", "sunSky").replace(/^/gm, "      ")}
        }` : ""}
        color = mix(color, fogTint, fogSky);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), material);
  mesh.frustumCulled = false;
  // WHY: 行列はこの後の描画で読むので、ここで直す (直さないと 1 つ前に描いたカメラの位置の空になり、2 つ目のカメラ (add_view) の後の絵がずれる)。
  mesh.onBeforeRender = (renderer, scene, camera) => {
    mesh.position.copy(camera.position);
    mesh.updateMatrixWorld();
  };
  return mesh;
}

// 仕上げ: 四隅を暗くし、暗い所に色を足す (光の計算の後、表示の色に直す前に掛ける)。
const FINISH_PARS = `
  uniform float vignette;
  uniform vec3 lift;
  vec3 finished(vec3 color, vec2 at) {
    color += lift * (1.0 - smoothstep(0.0, 0.5, dot(color, vec3(0.2126, 0.7152, 0.0722))));
    vec2 q = at - 0.5;
    return color * (1.0 - vignette * smoothstep(0.25, 0.85, dot(q, q) * 2.0));
  }`;
const finishUniforms = (spec) => ({ vignette: { value: spec.vignette ?? 0 }, lift: { value: new THREE.Vector3(...(spec.lift ?? [0, 0, 0])) } });
function finishPass(spec) {
  return new ShaderPass({
    uniforms: { tDiffuse: { value: null }, ...finishUniforms(spec) },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      varying vec2 vUv;
      ${FINISH_PARS}
      void main() {
        vec4 texel = texture2D(tDiffuse, vUv);
        gl_FragColor = vec4(finished(texel.rgb, vUv), texel.a);
      }`,
  });
}

const edged = (finish) => finish !== null && (finish.vignette !== 0 || finish.lift.some((x) => x !== 0));

function outputPass(finish, glow) {
  const pass = new OutputPass();
  const { material } = pass;
  const read = "gl_FragColor = texture2D( tDiffuse, vUv );";
  if (glow) {
    material.uniforms.tGlow = { value: glow };
    material.fragmentShader = swapped(material.fragmentShader, "void main() {", "uniform sampler2D tGlow;\nvoid main() {");
    material.fragmentShader = swapped(material.fragmentShader, read, `${read}\ngl_FragColor += texture2D( tGlow, vUv );`);
  }
  if (edged(finish)) {
    Object.assign(material.uniforms, finishUniforms(finish));
    material.fragmentShader = swapped(material.fragmentShader, "void main() {", `${FINISH_PARS}\nvoid main() {`);
    material.fragmentShader = swapped(material.fragmentShader, "// tone mapping", "gl_FragColor.rgb = finished( gl_FragColor.rgb, vUv );");
  }
  // WHY: 鮮やかさと明暗の差は、Mac・Windows の graded と同じく表示の色に直した後に掛ける (光の強さに掛けると、暗い所が 0 に切れて絵が変わる)。
  if (finish !== null && (finish.saturation !== 1 || finish.contrast !== 1)) {
    material.fragmentShader = material.fragmentShader.replace(/}\s*$/, `
      float luma = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      vec3 color = mix(vec3(luma), gl_FragColor.rgb, ${glslFloat(finish.saturation)});
      gl_FragColor.rgb = clamp((color - 0.18) * ${glslFloat(finish.contrast)} + 0.18, 0.0, 1.0);
    }`);
  }
  return pass;
}

// 物が込み合った所を暗くする: 奥行きだけを下描きし、まわりの物にどれだけ囲まれているかを出して、描いた絵に掛ける。
// 向きは 4x4 画素の模様で変え、掛ける時に 4x4 を平均してならす (乱数を使わないので毎回同じ絵になる)。
class OcclusionPass extends Pass {
  constructor(scene, view, spec, depthSource) {
    super();
    this.scene = scene;
    this.view = view;
    this.depthSource = depthSource;
    this.open = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const vertexShader = `
      void main() {
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`;
    this.measure = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: depthSource.depth.depthTexture },
        size: { value: new THREE.Vector2(1, 1) },
        lens: { value: new THREE.Vector4(1, 1, 0.1, 1500) },
        strength: { value: spec.strength },
        widest: { value: spec.reach },
      },
      vertexShader,
      fragmentShader: `
        uniform sampler2D tDepth;
        uniform vec2 size;
        uniform vec4 lens;
        uniform float strength;
        uniform float widest;
        vec3 eyePoint(vec2 pix, float d) {
          float z = lens.z * lens.w / (lens.w - d * (lens.w - lens.z));
          vec2 ndc = pix / size * 2.0 - 1.0;
          return vec3(ndc.x * lens.x * lens.y * z, ndc.y * lens.x * z, z);
        }
        vec3 eyeSeen(vec2 pix) {
          vec2 q = floor(clamp(pix, vec2(0.5), size - 0.5)) + 0.5;
          return eyePoint(q, texelFetch(tDepth, ivec2(q), 0).r);
        }
        void main() {
          vec2 pix = floor(gl_FragCoord.xy) + 0.5;
          float d = texelFetch(tDepth, ivec2(pix), 0).r;
          gl_FragColor = vec4(1.0);
          if (d >= 1.0) return;
          vec3 p = eyePoint(pix, d);
          vec3 a = eyeSeen(pix + vec2(1.0, 0.0)) - p;
          vec3 b = p - eyeSeen(pix - vec2(1.0, 0.0));
          vec3 c = eyeSeen(pix + vec2(0.0, 1.0)) - p;
          vec3 e = p - eyeSeen(pix - vec2(0.0, 1.0));
          bool first = pix.x - 1.0 < 0.0 || (pix.x + 1.0 < size.x && abs(a.z) < abs(b.z));
          bool upper = pix.y - 1.0 < 0.0 || (pix.y + 1.0 < size.y && abs(c.z) < abs(e.z));
          vec3 n = normalize(cross(upper ? c : e, first ? a : b));
          float reach = min(widest, 0.14 * lens.x * p.z);
          float span = reach * size.y * 0.5 / (lens.x * p.z);
          if (span < 2.0) return;
          int cell = (int(pix.x) & 3) + ((int(pix.y) & 3) << 2);
          float spin = float((cell * 7) & 15) * (6.2831853 / 16.0);
          float sum = 0.0;
          for (int k = 0; k < 16; k++) {
            float t = (float(k) + 0.5) / 16.0;
            float turn = t * 43.982297 + spin;
            vec2 q = pix + t * span * vec2(cos(turn), sin(turn));
            if (q.x < 0.0 || q.y < 0.0 || q.x >= size.x || q.y >= size.y) continue;
            vec3 v = eyeSeen(q) - p;
            float vv = dot(v, v);
            float f = max(reach * reach - vv, 0.0);
            sum += f * f * f * max((dot(v, n) - 0.01 * reach - 0.002 * p.z) / (vv + 0.0001 * reach * reach), 0.0);
          }
          gl_FragColor = vec4(max(1.0 - strength * 5.0 * reach / (16.0 * pow(reach, 6.0)) * sum, 0.3));
        }`,
    }));
    this.apply = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tOpen: { value: this.open.texture }, size: { value: new THREE.Vector2(1, 1) } },
      vertexShader,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform sampler2D tOpen;
        uniform vec2 size;
        void main() {
          vec2 pos = gl_FragCoord.xy;
          float sum = texture2D(tOpen, (pos + vec2(-1.5, -1.5)) / size).r + texture2D(tOpen, (pos + vec2(0.5, -1.5)) / size).r;
          sum += texture2D(tOpen, (pos + vec2(-1.5, 0.5)) / size).r + texture2D(tOpen, (pos + vec2(0.5, 0.5)) / size).r;
          vec4 texel = texture2D(tDiffuse, pos / size);
          gl_FragColor = vec4(texel.rgb * sum * 0.25, texel.a);
        }`,
    }));
  }
  setSize(width, height) {
    this.open.setSize(width, height);
    this.measure.material.uniforms.size.value.set(width, height);
    this.apply.material.uniforms.size.value.set(width, height);
  }
  render(renderer, writeBuffer, readBuffer) {
    const { view } = this;
    if (!this.depthSource.depthReady) {
      this.depthSource.renderDepth(renderer);
    }
    this.measure.material.uniforms.tDepth.value = this.depthSource.depth.depthTexture;
    this.measure.material.uniforms.lens.value.set(Math.tan(THREE.MathUtils.degToRad(view.fov) / 2), view.aspect, view.near, view.far);
    renderer.setRenderTarget(this.open);
    this.measure.render(renderer);
    this.apply.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.apply.render(renderer);
  }
}

// 空の色を k 倍にした設定 (映り込み用の環境マップを暗くする)。
function dimmedSky(sky, k) {
  const scaled = (c) => c.map((v) => v * k);
  return { ...sky, zenith: scaled(sky.zenith), horizon: scaled(sky.horizon), ground: scaled(sky.ground), glow: scaled(sky.glow), clouds: { ...sky.clouds, color: scaled(sky.clouds.color), shade: scaled(sky.clouds.shade) } };
}

// materials: ゲームが足す材質 ({ 番号: 作り方 }。番号は scene.kizu の material_custom、作り方は engineMaterials と同じ形)。
// 板の粒 1 つずつの値 (puffs.kizu の puff_one と同じ式)。v はまとまりの値 (scene.kizu の add_puffs が pf に書く順、mm)。
// out に 20 個 (位置・大きさ・伸ばす向き・模様のずれ・色 (線形)・濃さ・ぼけ・ちぎれ・経った秒・光・重ね方) を書き、見えるかを返す。
function puffUnit(n) {
  let a = (n ^ 61) ^ (n >>> 16);
  a = Math.imul(a, 9);
  a ^= a >>> 4;
  a = Math.imul(a, 0x27d4eb2d);
  a ^= a >>> 15;
  return (a >>> 0) / 4294967296;
}

const SRGB_LUT = Float64Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

function puffLinear(channel) {
  return SRGB_LUT[Math.max(0, Math.min(255, channel | 0))];
}

function puffRgb(color) {
  return [puffLinear(Math.trunc(color / 65536) % 256), puffLinear(Math.trunc(color / 256) % 256), puffLinear(color % 256)];
}

function puffFly(v, drag, gravity, t) {
  if (drag > 0.0001) {
    const e = Math.exp(-drag * t);
    const f = (1 - e) / drag;
    return [v[0] * f, v[1] * f + (gravity / drag) * (t - f), v[2] * f, v[0] * e, v[1] * e + (gravity / drag) * (1 - e), v[2] * e];
  }
  return [v[0] * t, v[1] * t + (gravity * t * t) / 2, v[2] * t, v[0], v[1] + gravity * t, v[2]];
}

function puffPath(start, v0, drag, gravity, t, floor, ground, bounce) {
  let at = [start[0], start[1], start[2]];
  let v = [v0[0], v0[1], v0[2]];
  let left = t;
  for (let hop = 0; hop < 5; hop += 1) {
    const step = puffFly(v, drag, gravity, left);
    if (!floor || at[1] < ground || at[1] + step[1] >= ground) return [at[0] + step[0], at[1] + step[1], at[2] + step[2], step[3], step[4], step[5]];
    let low = 0;
    let high = left;
    for (let n = 0; n < 24; n += 1) {
      const mid = (low + high) / 2;
      if (at[1] + puffFly(v, drag, gravity, mid)[1] >= ground) low = mid;
      else high = mid;
    }
    const hit = puffFly(v, drag, gravity, low);
    at = [at[0] + hit[0], ground, at[2] + hit[2]];
    left -= low;
    const up = -hit[4] * bounce;
    if (hop === 4 || up < 0.3) return [at[0], ground, at[2], 0, 0, 0];
    v = [hit[3] * 0.8, up, hit[5] * 0.8];
  }
  return [at[0], ground, at[2], 0, 0, 0];
}

// 筋の向きと大きさ: 今の速さの向き d (止まっていれば飛び出した向き) を縦の軸にし、横の 2 軸と、太さ・長さを返す (mac_gpu.kizu の streak_of と同じ式)。
function streakOf(v, launch, k, minLen, width) {
  const speed = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  const d = speed > 0.000001 ? [v[0] / speed, v[1] / speed, v[2] / speed] : launch;
  const helper = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let a = [helper[1] * d[2] - helper[2] * d[1], helper[2] * d[0] - helper[0] * d[2], helper[0] * d[1] - helper[1] * d[0]];
  const size = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  a = [a[0] / size, a[1] / size, a[2] / size];
  const c = [d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]];
  return [...a, ...d, ...c, Math.max(width, 0.0001), Math.max(minLen, speed * k, 0.0001)];
}

function puffRingRise(speed, drag, gravity, scaleR, vortex, t) {
  const tt = Math.max(t, 0.0);
  const risePath = puffFly([0, speed * 0.16, 0], drag * 0.85, Math.max(gravity, 0.0) * 0.44, tt);
  const vRise = vortex * 0.28 * scaleR * Math.pow(Math.min(tt, 4.5), 0.74);
  return Math.max(risePath[1], 0.0) + vRise;
}

function puffRingRadius(scaleR, t) {
  const tt = Math.max(t, 0.0);
  return scaleR * (0.46 + 0.80 * (1.0 - Math.exp(-1.85 * tt)) + 0.18 * Math.min(tt, 4.0));
}

function puffCurlVel(px, py, pz, t, invLen, amp, phase) {
  const qx = px * invLen;
  const qy = py * invLen;
  const qz = pz * invLen;
  const p0 = 0.6666666667 * qx + 0.3333333333 * qy + 0.6666666667 * qz + 1.15 * t + phase;
  const s0 = Math.sin(p0);
  const c0 = Math.cos(p0);
  const p1 = -1.2333333333 * qx + 1.2333333333 * qy + 0.6166666667 * qz - 1.75 * t + phase * 1.31 + 1.7;
  const s1 = Math.sin(p1);
  const c1 = Math.cos(p1);
  const vx = amp * (0.58 * (-0.4472135955 * s0 - 0.5962847940 * c0) + 0.42 * (0.7071067812 * s1 - 0.2357022604 * c1));
  const vy = amp * (0.58 * (0.8944271910 * s0 - 0.2981423970 * c0) + 0.42 * (0.7071067812 * s1 + 0.2357022604 * c1));
  const vz = amp * (0.58 * (0.7453559925 * c0) + 0.42 * (-0.9428090416 * c1));
  const vort = amp * invLen * (0.58 * (c0 - s0) + 0.56 * (c1 + s1));
  return [vx, vy, vz, vort];
}

function puffVortexVel(px, py, pz, sx, sy, sz, tGlob, speed, drag, gravity, scaleR, vortex, repeat, phase) {
  const dx = px - sx;
  const dz = pz - sz;
  const rho2 = dx * dx + dz * dz;
  const rho = Math.sqrt(rho2);
  let ux = 0.0;
  let uy = 0.0;
  let uz = 0.0;
  let omega = 0.0;
  if (!repeat) {
    const cy = sy + puffRingRise(speed, drag, gravity, scaleR, vortex, tGlob);
    const ringR = puffRingRadius(scaleR, tGlob);
    const rh = ringR * 0.7071067812;
    const rh2 = Math.max(rh * rh, 0.04);
    const hh = rh * 0.70;
    const hh2 = Math.max(hh * hh, 0.03);
    const dy = py - cy;
    const ee = Math.exp(-rho2 / (2.0 * rh2) - (dy * dy) / (2.0 * hh2));
    const gamma = vortex * scaleR * (1.38 / (1.0 + 0.30 * Math.max(tGlob, 0.0)));
    const uRad = gamma * (0.5 / hh2) * rho * dy * ee;
    const uUp = gamma * ee * (1.0 - rho2 / (2.0 * rh2));
    if (rho > 0.0001) {
      ux = (dx / rho) * uRad;
      uz = (dz / rho) * uRad;
    }
    uy = uUp;
    omega = gamma * rho * (3.0 / hh2 + 2.0 / rh2 - rho2 / (rh2 * rh2) - (dy * dy) / (hh2 * hh2)) * 0.25 * ee;
    const curlAmp = (vortex * scaleR * (0.44 + 0.32 * Math.min(tGlob, 1.5))) / (1.0 + 0.24 * Math.max(tGlob, 0.0));
    const cv = puffCurlVel(dx, py - sy, dz, tGlob, 1.05 / scaleR, curlAmp, phase);
    return [ux + cv[0], uy + cv[1], uz + cv[2], omega + cv[3]];
  }
  const colR = Math.max(scaleR * 0.72, 0.35);
  const colH = Math.max(py - sy, 0.0);
  const rh = colR * (0.72 + (0.16 * colH) / Math.max(scaleR, 0.5));
  const rh2 = Math.max(rh * rh, 0.04);
  const cellH = colR * 2.15;
  const shiftY = colH - tGlob * (0.72 * Math.max(speed, 0.6) + 0.42 * Math.max(gravity, 0.4));
  const cellOff = shiftY - Math.floor(shiftY / cellH + 0.5) * cellH;
  const ee = Math.exp(-(rho2 + cellOff * cellOff) / (2.0 * rh2));
  const gamma = vortex * scaleR * 1.15;
  const uRad = gamma * (0.52 / rh2) * rho * cellOff * ee;
  const uUp = gamma * ee * (0.55 - rho2 / (2.0 * rh2));
  if (rho > 0.0001) {
    ux = (dx / rho) * uRad;
    uz = (dz / rho) * uRad;
  }
  uy = uUp;
  omega = (gamma * rho * (4.0 * rh2 - rho2 - cellOff * cellOff) / (2.0 * rh2 * rh2)) * ee;
  const grow = 0.45 + 0.34 * Math.min(colH / Math.max(scaleR, 0.5), 4.0);
  const cv = puffCurlVel(dx, colH, dz, tGlob, 0.95 / scaleR, vortex * scaleR * grow, phase);
  return [ux + cv[0], uy + cv[1], uz + cv[2], omega + cv[3]];
}

function puffBalVel(v0, drag, gravity, t) {
  if (drag > 0.0001) {
    const e = Math.exp(-drag * t);
    return [v0[0] * e, v0[1] * e + (gravity / drag) * (1.0 - e), v0[2] * e];
  }
  return [v0[0], v0[1] + gravity * t, v0[2]];
}

function puffOne(v, i, out, colors = null) {
  const value = (k) => (v[k] ?? 0) / 1000;
  const count = v[1];
  const life = value(2);
  const flags = v[4];
  const age = value(31);
  const seed = v[32];
  const repeat = flags % 2 === 1;
  const hasFloor = Math.trunc(flags / 2) % 2 === 1;
  let h = seed * 131 + i * 7;
  const span = life * (0.75 + 0.25 * puffUnit(h + 5));
  let a;
  if (repeat) {
    const local = age + (span * (i + puffUnit(h + 6))) / count;
    const cycle = Math.floor(local / span);
    a = local - cycle * span;
    h += cycle * 977;
  } else {
    a = age - (value(3) * (i + puffUnit(h + 6))) / count;
    if (a < 0 || a >= span) return false;
  }
  const spread = value(6);
  const dir = [0, 1, 2].map((c) => value(28 + c) + (puffUnit(h + 1 + c) - 0.5) * 2 * spread);
  const length = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]) || 1;
  const speedBase = value(5);
  const speed = speedBase * (0.6 + 0.4 * puffUnit(h + 4));
  const v0 = dir.map((d) => (d / length) * speed);
  const start = [value(25), value(26), value(27)];
  const gravity = value(17);
  const drag = value(18);
  const floorY = value(20);
  const bounce = value(21);
  const swirl = value(19) * Math.min(a, 1);
  const turn = 6.283185307179586 * puffUnit(h + 7);
  const f = a / span;
  const size = (value(7) + (value(8) - value(7)) * f) * (0.75 + 0.5 * puffUnit(h + 9));
  let from = colors ? colors[0] : puffRgb(v[9]);
  let to = colors ? colors[1] : puffRgb(v[10]);
  let w = f * 2;
  if (f >= 0.5) {
    from = to;
    to = colors ? colors[2] : puffRgb(v[11]);
    w = f * 2 - 1;
  }
  const clamp = (x) => Math.min(Math.max(x, 0), 1);
  let alpha = value(12);
  if (value(13) > 0) alpha *= clamp(f / value(13));
  if (value(14) > 0) alpha *= clamp((1 - f) / value(14));
  const stretch = value(22);
  const glow = value(24);
  const vol = value(33);
  const heat = value(35);
  const cool = value(36);
  const corePower = value(37);
  const coreRadius = value(38);
  const vortex = value(39);
  const scaleR = Math.max(coreRadius, 0.5);
  let px = 0.0;
  let py = 0.0;
  let pz = 0.0;
  let vxOut = 0.0;
  let vyOut = 0.0;
  let vzOut = 0.0;
  let vortRot = 0.0;
  if (vortex > 0) {
    const seedPhase = puffUnit(seed * 97 + 13) * 6.283185307179586;
    const role = puffUnit(h + 13);
    const az = 6.283185307179586 * puffUnit(h + 14);
    let radInit = 0.0;
    let yInit = 0.0;
    let vInit = [v0[0], v0[1], v0[2]];
    if (repeat) {
      radInit = scaleR * 0.24 * Math.sqrt(puffUnit(h + 15));
      yInit = scaleR * 0.18 * puffUnit(h + 16);
    } else if (role < 0.28) {
      radInit = scaleR * 0.26 * Math.sqrt(puffUnit(h + 15));
      yInit = scaleR * 0.20 * puffUnit(h + 16);
      vInit = [v0[0] * 0.38, Math.max(v0[1] * 0.68, speedBase * 0.24), v0[2] * 0.38];
    } else if (role < 0.78) {
      radInit = scaleR * (0.20 + 0.30 * puffUnit(h + 15));
      yInit = scaleR * (0.06 + 0.32 * puffUnit(h + 16));
      vInit = [v0[0] * 0.96, v0[1] * 0.78, v0[2] * 0.96];
    } else {
      radInit = scaleR * (0.26 + 0.26 * puffUnit(h + 15));
      yInit = scaleR * (0.06 + 0.28 * puffUnit(h + 16));
      vInit = [v0[0] * 1.18, v0[1] * 0.88, v0[2] * 1.18];
    }
    px = start[0] + Math.cos(az) * radInit;
    py = start[1] + yInit;
    pz = start[2] + Math.sin(az) * radInit;
    const tBirth = age - a;
    const dt = a / 5.0;
    let lastVx = vInit[0];
    let lastVy = vInit[1];
    let lastVz = vInit[2];
    for (let step = 0; step < 5; step += 1) {
      const tm = (step + 0.5) * dt;
      const tgm = Math.max(tBirth + tm, 0.0);
      const bvm = puffBalVel(vInit, drag, gravity, tm);
      const fvm = puffVortexVel(px, py, pz, start[0], start[1], start[2], tgm, speedBase, drag, gravity, scaleR, vortex, repeat, seedPhase);
      let vxm = bvm[0] + fvm[0];
      let vym = bvm[1] + fvm[1];
      let vzm = bvm[2] + fvm[2];
      if (hasFloor) {
        const floorLim = floorY + size * 0.15;
        if (py + dt * vym < floorLim) {
          const rdx = px - start[0];
          const rdz = pz - start[2];
          const rr = Math.sqrt(rdx * rdx + rdz * rdz);
          const push = Math.max(-vym, 0.0) * 0.65;
          if (rr > 0.001) {
            vxm += (rdx / rr) * push;
            vzm += (rdz / rr) * push;
          }
          vym = Math.max((floorLim - py) / Math.max(dt, 0.001), 0.0);
        }
      }
      px += dt * vxm;
      py += dt * vym;
      pz += dt * vzm;
      vortRot += dt * fvm[3];
      lastVx = vxm;
      lastVy = vym;
      lastVz = vzm;
    }
    px += swirl * 0.45 * Math.sin(2.1 * a + turn);
    pz += swirl * 0.45 * Math.cos(1.7 * a + turn);
    if (hasFloor) {
      const floorMin = floorY + size * 0.14;
      if (py < floorMin) py = floorMin;
    }
    if (stretch > 0.0) {
      vxOut = lastVx * stretch;
      vyOut = lastVy * stretch;
      vzOut = lastVz * stretch;
    } else {
      const vlen = Math.sqrt(lastVx * lastVx + lastVy * lastVy + lastVz * lastVz);
      const maxFrac = v[0] === 1 ? 0.34 : 0.22;
      const shear = Math.min(vlen * 0.065 * (0.45 + 0.55 * vortex), size * maxFrac);
      if (vlen > 0.001 && shear > 0.001) {
        const sMul = shear / vlen;
        vxOut = lastVx * sMul;
        vyOut = lastVy * sMul;
        vzOut = lastVz * sMul;
        px += 0.5 * vxOut;
        py += 0.5 * vyOut;
        pz += 0.5 * vzOut;
      }
    }
  } else {
    const path = puffPath(start, v0, drag, gravity, a, hasFloor, floorY, bounce);
    px = path[0] + swirl * Math.sin(2.1 * a + turn);
    py = path[1];
    pz = path[2] + swirl * Math.cos(1.7 * a + turn);
    vxOut = path[3] * stretch;
    vyOut = path[4] * stretch;
    vzOut = path[5] * stretch;
  }
  const relX = px - start[0];
  const relZ = pz - start[2];
  const rXz = Math.sqrt(relX * relX + relZ * relZ);
  const rn = rXz / Math.max(scaleR * 1.15, 0.25);
  out[0] = px;
  out[1] = py;
  out[2] = pz;
  out[3] = Math.max(size, 0.001);
  out[4] = vxOut;
  out[5] = vyOut;
  out[6] = vzOut;
  for (let c = 0; c < 3; c += 1) {
    out[8 + c] = (from[c] + (to[c] - from[c]) * w) * glow;
  }
  out[7] = puffUnit(h + 10) * 37;
  out[11] = alpha;
  out[12] = value(15);
  out[13] = value(16);
  out[14] = a;
  out[15] = value(23);
  out[16] = v[0];
  if (heat > 0) {
    const cRate = Math.max(cool, 0.1);
    const radialKeep = 0.52 + 0.48 * Math.exp(-rn * rn * 0.52);
    out[17] = heat * Math.pow(Math.max(1.0 - f, 0.0), cRate) * radialKeep * (0.85 + 0.30 * puffUnit(h + 11));
  } else {
    out[17] = 0;
  }
  if (vol > 0 || heat > 0 || corePower > 0 || vortex > 0) {
    out[18] = f;
    const spinDir = i % 2 === 1 ? -1.0 : 1.0;
    out[19] = turn + spinDir * (0.28 + 0.38 * puffUnit(h + 12)) * a + spinDir * 0.42 * vortRot;
  } else {
    out[18] = 0;
    out[19] = 0;
  }
  return alpha > 0;
}

function puffGroupVol(v) {
  const value = (k) => (v[k] ?? 0) / 1000;
  const vol = value(33);
  const softDepth = value(34);
  const heat = value(35);
  const corePower = value(37);
  const coreRadius = value(38);
  const vortex = value(39);
  if (vol <= 0 && softDepth <= 0 && heat <= 0 && corePower <= 0) {
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  const flags = v[4];
  const repeat = flags % 2 === 1;
  const seed = v[32];
  const effRadius = Math.max(coreRadius, 0.5);
  const age = Math.max(value(31), 0.0);
  const gravity = value(17);
  const drag = value(18);
  const speed = value(5);
  let coreRise = effRadius * 0.85;
  let ringR = effRadius * 0.68;
  let plumeMode = 1.0;
  if (!repeat) {
    coreRise = puffRingRise(speed, drag, gravity, effRadius, vortex, age);
    ringR = puffRingRadius(effRadius, age);
    plumeMode = 0.0;
  }
  const seedOff = puffUnit(seed * 193 + 29) * 31.0;
  return [vol, softDepth, corePower, effRadius, value(25), value(26) + coreRise, value(27), age, vortex, ringR, plumeMode, seedOff];
}

// まとまりの見える粒を out に並べ、数を返す (ふつうの半透明なら奥から。puffs.kizu の puff_fill と同じ順)。
const puffSortRaw = new Float64Array(10240);
const puffSortFar = new Float64Array(512);
const puffSortOrder = new Int32Array(512);
const puffSortTmp = new Int32Array(512);
const puffSortOne = new Float64Array(20);

function sortIndicesDescJs(far, n, order) {
  for (let width = 1; width < n; width *= 2) {
    for (let left = 0; left < n; left += width * 2) {
      const mid = Math.min(left + width, n);
      const right = Math.min(left + width * 2, n);
      let i = left;
      let j = mid;
      let k = left;
      while (i < mid && j < right) {
        if (far[order[i]] >= far[order[j]]) {
          puffSortTmp[k++] = order[i++];
        } else {
          puffSortTmp[k++] = order[j++];
        }
      }
      while (i < mid) puffSortTmp[k++] = order[i++];
      while (j < right) puffSortTmp[k++] = order[j++];
      for (let m = left; m < right; m += 1) order[m] = puffSortTmp[m];
    }
  }
}

function puffFill(v, eye, front, out) {
  let n = 0;
  const sorted = v[0] === 0;
  const colors = [puffRgb(v[9]), puffRgb(v[10]), puffRgb(v[11])];
  const count = Math.min(v[1], 512);
  if (!sorted) {
    for (let i = 0; i < count; i += 1) {
      if (!puffOne(v, i, puffSortOne, colors)) continue;
      out.set(puffSortOne, n * 20);
      n += 1;
    }
    return n;
  }
  for (let i = 0; i < count; i += 1) {
    if (!puffOne(v, i, puffSortOne, colors)) continue;
    puffSortFar[n] = (puffSortOne[0] - eye[0]) * front[0] + (puffSortOne[1] - eye[1]) * front[1] + (puffSortOne[2] - eye[2]) * front[2];
    puffSortOrder[n] = n;
    puffSortRaw.set(puffSortOne, n * 20);
    n += 1;
  }
  if (n > 1) sortIndicesDescJs(puffSortFar, n, puffSortOrder);
  for (let j = 0; j < n; j += 1) {
    const src = puffSortOrder[j] * 20;
    out.set(puffSortRaw.subarray(src, src + 20), j * 20);
  }
  return n;
}

// 板の粒: カメラを向く板。pa: 位置・大きさ、pb: 伸ばす向き・模様のずれ、pc: 色 (線形)・濃さ、pd: 縁のぼけ・ちぎれ・経った秒・光を受ける割合。
// メッシュの光の殻 (kizu の set_mesh_aura)。式は mac_gpu.kizu・win_gpu.kizu の aura_* と同じ。auraColor は線形の色と強さ、
// auraGlow は幅 (m)・秒・模様・足し算、auraInverse はメッシュの置き方の逆に add_mesh の scale を掛けた物 (模様はメッシュの座標 × scale の m で決める)。
const AURA_VERTEX = /* glsl */ `
uniform vec4 auraGlow;
uniform mat4 auraInverse;
varying vec3 vAuraWorld;
varying vec3 vAuraNormal;
varying vec3 vAuraLocal;
void main() {
  vec3 world = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
  vec3 p = ( auraInverse * vec4( world, 1.0 ) ).xyz;
  mat3 r = mat3( modelMatrix );
  mat3 c = mat3( cross( r[ 1 ], r[ 2 ] ), cross( r[ 2 ], r[ 0 ] ), cross( r[ 0 ], r[ 1 ] ) );
  vec3 n = c * normal * ( dot( r[ 0 ], c[ 0 ] ) < 0.0 ? - 1.0 : 1.0 );
  n = length( n ) > 0.0 ? normalize( n ) : vec3( 0.0, 1.0, 0.0 );
  float reach = clamp( length( world - cameraPosition ) / 15.0, 0.1, 1.5 );
  float breath = 1.0 + 0.2 * sin( auraGlow.y * 2.5 + p.y * 2.0 );
  world += n * ( auraGlow.x * reach * breath );
  vec3 away = world - cameraPosition;
  world += ( length( away ) > 0.0 ? normalize( away ) : vec3( 0.0, 0.0, -1.0 ) ) * 0.4;
  vAuraWorld = world;
  vAuraNormal = n;
  vAuraLocal = p;
  gl_Position = projectionMatrix * viewMatrix * vec4( world, 1.0 );
}`;

const AURA_FRAGMENT = /* glsl */ `
uniform vec4 auraColor;
uniform vec4 auraGlow;
varying vec3 vAuraWorld;
varying vec3 vAuraNormal;
varying vec3 vAuraLocal;
float auraHash( ivec3 i ) {
  uint h = uint( i.x ) * 0x8da6b343u + uint( i.y ) * 0xd8163841u + uint( i.z ) * 0xcb1ab31fu;
  h ^= h >> 15; h *= 0x2c1b3c6du; h ^= h >> 12; h *= 0x297a2d39u; h ^= h >> 15;
  return float( h >> 8 ) * ( 1.0 / 16777216.0 );
}
vec3 auraLinear( vec3 c ) {
  return mix( pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), c / 12.92, vec3( lessThanEqual( c, vec3( 0.04045 ) ) ) );
}
float auraPattern( float mode, vec3 p, float t, inout vec3 color ) {
  if ( mode < 0.5 ) return 1.0;
  if ( mode < 1.5 ) {
    vec3 q = ( p - vec3( 0.0, 0.5 * t, 0.0 ) ) / 0.33;
    vec3 cell = floor( q );
    float lit = auraHash( ivec3( cell ) ) < 0.12 ? 1.0 : 0.0;
    return 0.35 + 2.0 * lit * ( 1.0 - smoothstep( 0.15, 0.45, length( q - cell - 0.5 ) ) );
  }
  if ( mode < 2.5 ) return 1.0 + 0.65 * sin( p.x * 6.0 + t * 2.3 ) * sin( p.y * 4.0 - t * 3.7 ) * sin( p.z * 6.0 + t * 3.1 );
  if ( mode < 3.5 ) {
    int k = int( floor( t * 10.0 ) );
    float on = auraHash( ivec3( k, 3, 11 ) ) < 0.5 ? 1.0 : 0.0;
    float v = fract( p.y * 1.5 - auraHash( ivec3( k, 5, 13 ) ) );
    return 0.4 + 2.0 * on * ( 1.0 - smoothstep( 0.0, 0.12, abs( v - 0.5 ) ) );
  }
  float h = fract( p.y * 0.8 - t * 0.5 );
  color = auraLinear( clamp( abs( fract( h + vec3( 0.0, 2.0 / 3.0, 1.0 / 3.0 ) ) * 6.0 - 3.0 ) - 1.0, 0.0, 1.0 ) );
  return 1.0;
}
void main() {
  float facing = dot( normalize( vAuraNormal ), normalize( cameraPosition - vAuraWorld ) );
  if ( facing > 0.0 ) discard;
  vec3 color = auraColor.rgb;
  float shape = auraPattern( auraGlow.z, vAuraLocal, auraGlow.y, color );
  float alpha = ( facing < 0.0 ? pow( -facing, 1.6 ) : 0.0 ) * auraColor.w * max( shape, 0.0 );
  if ( auraGlow.w > 0.5 ) {
    gl_FragColor = vec4( color * min( alpha, 4.0 ), 0.0 );
  } else {
    alpha = clamp( alpha, 0.0, 1.0 );
    gl_FragColor = vec4( color * alpha, alpha );
  }
}`;

const PUFF_VERTEX = /* glsl */ `
  attribute vec4 pa;
  attribute vec4 pb;
  attribute vec4 pc;
  attribute vec4 pd;
  attribute vec4 pe;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec4 vColor;
  varying vec4 vShape;
  varying float vGrain;
  varying vec4 vExtra;
  varying vec3 vRight;
  varying vec3 vUp;
  #include <fog_pars_vertex>
  void main() {
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    float sx = dot(pb.xyz, right);
    float sy = dot(pb.xyz, up);
    float len = length(vec2(sx, sy));
    vec3 ax = right;
    vec3 ay = up;
    float along = pa.w * 0.5;
    if (len > 0.0001) {
      ax = (right * sx + up * sy) / len;
      ay = (up * sx - right * sy) / len;
      along += len * 0.5;
    }
    vec3 world = pa.xyz - pb.xyz * 0.5 + ax * position.x * along + ay * position.y * pa.w * 0.5;
    vec4 mvPosition = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    vUv = position.xy;
    vWorld = world;
    vColor = pc;
    vShape = pd;
    vGrain = pb.w;
    vExtra = pe;
    vRight = right;
    vUp = up;
    #include <fog_vertex>
  }
`;

const PUFF_FRAGMENT = /* glsl */ `
  uniform vec3 puffLight;
  uniform float puffAdd;
  uniform vec4 puffVolA;
  uniform vec4 puffVolB;
  uniform vec4 puffVolC;
  uniform vec3 puffSunDir;
  uniform vec3 puffSunCol;
  uniform vec3 puffSkyCol;
  uniform vec3 puffGroundCol;
  uniform sampler2D puffDepth;
  uniform vec2 puffPlanes;
  uniform vec2 puffViewport;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec4 vColor;
  varying vec4 vShape;
  varying float vGrain;
  varying vec4 vExtra;
  varying vec3 vRight;
  varying vec3 vUp;
  #include <fog_pars_fragment>
  uint puffHash(uvec3 p) {
    uint h = (p.x * 0x8da6b343u) ^ (p.y * 0xd8163841u) ^ (p.z * 0xcb1ab31fu);
    h ^= h >> 16u;
    h *= 0x7feb352du;
    h ^= h >> 15u;
    h *= 0x846ca68bu;
    h ^= h >> 16u;
    return h;
  }
  float puffCorner(vec3 i) {
    return float(puffHash(uvec3(ivec3(i))) >> 8u) / 16777216.0;
  }
  float puffNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = p - i;
    vec3 w = f * f * (3.0 - 2.0 * f);
    float a = mix(puffCorner(i), puffCorner(i + vec3(1.0, 0.0, 0.0)), w.x);
    float b = mix(puffCorner(i + vec3(0.0, 1.0, 0.0)), puffCorner(i + vec3(1.0, 1.0, 0.0)), w.x);
    float c = mix(puffCorner(i + vec3(0.0, 0.0, 1.0)), puffCorner(i + vec3(1.0, 0.0, 1.0)), w.x);
    float d = mix(puffCorner(i + vec3(0.0, 1.0, 1.0)), puffCorner(i + vec3(1.0, 1.0, 1.0)), w.x);
    return mix(mix(a, b, w.y), mix(c, d, w.y), w.z);
  }
  float puffDensity(vec2 uv, vec4 shape, float grain) {
    float r = length(uv);
    float soft = clamp(shape.x, 0.01, 1.0);
    float d = 1.0 - smoothstep(1.0 - soft, 1.0, r);
    if (shape.y > 0.0) {
      vec3 p = vec3(uv * 1.4 + grain, shape.z * 0.8 + grain);
      float n = 0.5 * puffNoise(p) + 0.3 * puffNoise(p * 2.03 + vec3(5.2, 1.3, 7.1)) + 0.2 * puffNoise(p * 4.01 + vec3(2.7, 8.1, 3.3));
      d = clamp((d - shape.y * (1.0 - n)) / max(1.0 - 0.5 * shape.y, 0.05), 0.0, 1.0);
    }
    return d;
  }
  vec4 puffNoiseGrad(vec3 p) {
    vec3 i = floor(p);
    vec3 f = p - i;
    vec3 w = f * f * (3.0 - 2.0 * f);
    vec3 dw = 6.0 * f * (1.0 - f);
    float a000 = puffCorner(i);
    float a100 = puffCorner(i + vec3(1.0, 0.0, 0.0));
    float a010 = puffCorner(i + vec3(0.0, 1.0, 0.0));
    float a110 = puffCorner(i + vec3(1.0, 1.0, 0.0));
    float a001 = puffCorner(i + vec3(0.0, 0.0, 1.0));
    float a101 = puffCorner(i + vec3(1.0, 0.0, 1.0));
    float a011 = puffCorner(i + vec3(0.0, 1.0, 1.0));
    float a111 = puffCorner(i + vec3(1.0, 1.0, 1.0));
    float k0 = a000;
    float k1 = a100 - a000;
    float k2 = a010 - a000;
    float k3 = a001 - a000;
    float k4 = a000 - a100 - a010 + a110;
    float k5 = a000 - a010 - a001 + a011;
    float k6 = a000 - a100 - a001 + a101;
    float k7 = -a000 + a100 + a010 - a110 + a001 - a101 - a011 + a111;
    float val = k0 + k1 * w.x + k2 * w.y + k3 * w.z + k4 * w.x * w.y + k5 * w.y * w.z + k6 * w.z * w.x + k7 * w.x * w.y * w.z;
    vec3 grad = dw * vec3(k1 + k4 * w.y + k6 * w.z + k7 * w.y * w.z, k2 + k5 * w.z + k4 * w.x + k7 * w.z * w.x, k3 + k6 * w.x + k5 * w.y + k7 * w.x * w.y);
    return vec4(val, grad);
  }
  vec4 puffWorleyGrad(vec3 p) {
    vec3 b = floor(p - 0.5);
    float best = 0.0;
    vec3 bestG = vec3(0.0);
    float invR2 = 1.0 / (0.82 * 0.82);
    for (int oz = 0; oz <= 1; oz += 1) {
      for (int oy = 0; oy <= 1; oy += 1) {
        for (int ox = 0; ox <= 1; ox += 1) {
          vec3 cell = b + vec3(float(ox), float(oy), float(oz));
          uint h = puffHash(uvec3(ivec3(cell)));
          vec3 rnd = vec3(float(h & 255u), float((h >> 8u) & 255u), float((h >> 16u) & 255u)) * (1.0 / 255.0) - 0.5;
          vec3 feat = cell + 0.5 + rnd * 0.35;
          vec3 diff = p - feat;
          float u = max(0.0, 1.0 - dot(diff, diff) * invR2);
          float w = u * u;
          vec3 gw = (-4.0 * invR2 * u) * diff;
          float hh = max(0.16 - abs(best - w), 0.0) * (1.0 / 0.16);
          float wb = w > best ? (1.0 - 0.5 * hh) : (0.5 * hh);
          best = max(best, w) + 0.04 * hh * hh;
          bestG = mix(bestG, gw, wb);
        }
      }
    }
    return vec4(best, bestG);
  }
  vec3 puffBlackbody(float heat) {
    float h = max(heat, 0.0);
    if (h <= 0.001) return vec3(0.0);
    float r = smoothstep(0.0, 0.22, h);
    float g = pow(clamp((h - 0.08) / 0.92, 0.0, 1.35), 1.85);
    float b = pow(clamp((h - 0.38) / 0.72, 0.0, 1.35), 2.55);
    float rad = pow(min(h, 1.55), 2.5) * 3.8;
    return vec3(r, g * 0.88, b * 0.72) * rad;
  }
  float puffLinearZ(float d, vec2 pl) {
    return d >= 0.99999 ? pl.y : pl.x * pl.y / (pl.y - d * (pl.y - pl.x));
  }
  float puffSoftFade(float range) {
    vec2 suv = clamp(gl_FragCoord.xy / max(puffViewport, vec2(1.0)), vec2(0.0005), vec2(0.9995));
    float sceneD = texture2D(puffDepth, suv).r;
    float diff = puffLinearZ(sceneD, puffPlanes) - puffLinearZ(gl_FragCoord.z, puffPlanes);
    return smoothstep(0.0, range, max(diff, 0.0));
  }
  void main() {
    float r2 = dot(vUv, vUv);
    if (r2 >= 1.0) discard;
    bool isVol = puffVolA.x > 0.0001 || puffVolA.z > 0.0001 || vExtra.y > 0.0001;
    if (!isVol) {
      float a = puffDensity(vUv, vShape, vGrain) * vColor.a;
      if (puffVolA.y > 0.0001) a *= puffSoftFade(puffVolA.y);
      if (a < 0.004) discard;
      gl_FragColor = vec4(vColor.rgb * mix(vec3(1.0), puffLight, vShape.w), 1.0);
      #include <fog_fragment>
      gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - puffAdd));
      return;
    }
    float R0 = max(puffVolA.w, 0.35);
    vec3 rel = vWorld - puffVolB.xyz;
    float gt = puffVolB.w;
    float vort = puffVolC.x;
    float ringR = max(puffVolC.y, 0.25);
    bool isPlume = puffVolC.z > 0.5;
    float rho = length(rel.xz);
    vec2 radXz = rho > 0.001 ? rel.xz / rho : vec2(1.0, 0.0);
    vec3 flowDir = vec3(0.0, 1.0, 0.0);
    if (!isPlume) {
      float rh = ringR * 0.70710678;
      float rh2 = max(rh * rh, 0.04);
      float hh = rh * 0.70;
      float hh2 = max(hh * hh, 0.03);
      float ee = exp(-rho * rho / (2.0 * rh2) - rel.y * rel.y / (2.0 * hh2));
      float uRad = (0.5 / hh2) * rho * rel.y * ee;
      float uUp = ee * (1.0 - (rho * rho) / (2.0 * rh2));
      flowDir = vec3(radXz.x * uRad, uUp, radXz.y * uRad);
    }
    float tRoll = 1.10 * (1.0 - exp(-0.75 * gt)) + 0.14 * gt;
    vec3 seedVec = vec3(puffVolC.w * 1.37, puffVolC.w * 0.73, puffVolC.w * 2.11);
    float freq = 1.38 / R0;
    vec3 wp0 = rel * freq - flowDir * (vort * 0.34 * tRoll) - vec3(0.0, gt * (isPlume ? 1.18 : 0.40), 0.0) + seedVec;
    vec4 nA = puffNoiseGrad(wp0 * 0.90);
    vec3 azAxis = vec3(-radXz.y, 0.35, radXz.x);
    vec3 curl1 = cross(nA.yzw, azAxis);
    float r = sqrt(r2);
    float warpFade = max(1.0 - r2, 0.0);
    vec2 warpUv = vec2(dot(curl1, vRight), dot(curl1, vUp)) * (0.24 * warpFade);
    float rDistort = length(vUv + warpUv);
    float soft = clamp(vShape.x, 0.10, 1.0);
    float carrier = (1.0 - smoothstep(max(0.68 - soft * 0.62, 0.02), 0.96, rDistort)) * (1.0 - smoothstep(0.64, 0.99, r));
    if (carrier < 0.05) discard;
    vec3 wp1 = wp0 + curl1 * 0.36 + flowDir * ((nA.x - 0.5) * 0.36 * min(vort, 2.0));
    vec4 nB = puffNoiseGrad(wp1 * 2.15 + vec3(5.2, 1.3, 7.1) - vec3(0.0, gt * 0.62, 0.0));
    vec3 curl2 = cross(nB.yzw, vec3(0.32, 0.88, -0.35));
    vec3 wp2 = wp1 + curl2 * 0.20;
    vec4 W1 = puffWorleyGrad(wp2 * 1.42);
    float nC = puffNoise(wp2 * 5.45 + vec3(2.7, 8.1, 3.3) - vec3(0.0, gt * 1.35, 0.0));
    float hCaul = clamp(W1.x * 1.12, 0.0, 1.0);
    float bB = 1.0 - abs(2.0 * nB.x - 1.0);
    float bC = 1.0 - abs(2.0 * nC - 1.0);
    float hFbm = 0.54 * mix(nB.x, bB, 0.48) + 0.46 * mix(nC, bC, 0.46);
    float hBillow = clamp(0.30 * hCaul + 0.70 * hFbm, 0.0, 1.0);
    vec3 gBb = 4.0 * (1.0 - 2.0 * nB.x) * nB.yzw;
    vec3 nCaul = -(W1.yzw * 0.28 + mix(nB.yzw, gBb, 0.46) * 0.56 + nA.yzw * 0.24);
    float tear = clamp(vShape.y, 0.0, 1.0);
    float ageShred = vExtra.z * vExtra.z * 0.26;
    float edgeTurb = mix(hFbm, hBillow, smoothstep(0.08, 0.65, carrier));
    float carve = carrier - (tear * 0.84 + ageShred) * (0.94 - edgeTurb) + (edgeTurb - 0.44) * 0.38;
    float eroded = clamp(carve / max(1.0 - 0.52 * tear, 0.12), 0.0, 1.0);
    float density = smoothstep(0.0, 0.90, eroded) * (0.68 + 0.32 * smoothstep(0.16, 0.78, hFbm));
    float a = density * vColor.a;
    if (puffVolA.y > 0.0001) a *= puffSoftFade(puffVolA.y);
    if (a < 0.004) discard;
    vec3 toCam = normalize(cameraPosition - vWorld);
    float distCore = length(rel);
    vec3 macroVec = isPlume ? vec3(rel.x, 0.28 * R0, rel.z) : (rel + vec3(0.0, 0.22 * R0, 0.0));
    vec3 nMacro = length(macroVec) > 0.001 ? normalize(macroVec) : vec3(0.0, 1.0, 0.0);
    float volStr = clamp(puffVolA.x, 0.0, 2.0);
    vec3 N = normalize(nMacro * 1.12 + nCaul * (0.64 * volStr) + toCam * 0.24);
    float creviceAo = mix(0.32, 1.06, smoothstep(0.08, 0.86, hBillow));
    float macroSun = clamp(dot(nMacro, puffSunDir) * 0.5 + 0.5, 0.0, 1.0);
    float macroShadow = mix(0.30, 1.05, smoothstep(0.06, 0.92, macroSun));
    float sunWrap = clamp((dot(N, puffSunDir) + 0.65) / 1.65, 0.0, 1.0);
    float powder = 1.0 - exp(-density * 2.1);
    float sunFwd = pow(max(dot(-toCam, puffSunDir), 0.0), 3.0) * (1.0 - density * 0.55) * 0.55;
    vec3 sunLit = (puffSunCol / 3.14159265) * (sunWrap * macroShadow * (1.62 + 0.68 * powder) + sunFwd);
    float hemiT = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 hemiLit = mix(puffGroundCol, puffSkyCol, hemiT) * (1.12 / 3.14159265);
    vec3 smokeRgb = vColor.rgb * mix(vec3(1.0), (sunLit + hemiLit) * creviceAo, vShape.w);
    float dn = distCore / R0;
    float edgeDamp = smoothstep(0.05, 0.55, density);
    vec3 coreGlow = vec3(0.0);
    if (puffVolA.z > 0.001) {
      vec3 toCore = distCore > 0.001 ? -rel / distCore : vec3(0.0, -1.0, 0.0);
      float throat = exp(-(rho * rho) / max(ringR * ringR * 0.85, 0.15)) * smoothstep(-1.2 * R0, 0.7 * R0, rel.y) * smoothstep(1.8 * R0, 0.2 * R0, rel.y);
      float coreAtten = puffVolA.z * (1.0 / (1.0 + dn * dn * 1.75) + 0.30 * throat);
      float tau = 0.28 + 2.55 * pow(max(hBillow, 0.0001), 1.18);
      float trans = exp(-tau * 2.00) * edgeDamp;
      float coreNdl = clamp((dot(N, toCore) + 0.22) / 1.22, 0.0, 1.0);
      float coreFwd = pow(max(dot(toCam, -toCore), 0.0), 2.5);
      float energy = coreAtten * (trans * (0.55 + 1.42 * coreFwd) + coreNdl * (0.20 + 0.80 * trans) * 0.36 * edgeDamp);
      vec3 coreTint = mix(vec3(1.0, 0.48, 0.08), vec3(0.98, 0.15, 0.012), clamp(dn * 0.72, 0.0, 1.0));
      coreGlow = coreTint * energy;
    }
    vec3 fireEmit = vec3(0.0);
    if (vExtra.y > 0.001) {
      float coreProx = exp(-dn * dn * 0.48);
      float fissure = pow(clamp(1.0 - hBillow * 1.10, 0.0, 1.0), 1.78);
      float lick = pow(smoothstep(0.34, 0.84, bB * 0.54 + bC * 0.46), 1.42) * smoothstep(0.08, 0.80, 1.0 - hCaul * 0.52);
      float sootCrust = smoothstep(0.24, 0.76, hBillow) * (0.44 + 0.56 * (1.0 - clamp(vExtra.y, 0.0, 1.0)));
      float localHeat = max(vExtra.y * (0.14 + 1.18 * fissure + 0.78 * lick) * (0.30 + 0.78 * coreProx) - sootCrust * 0.54, 0.0);
      fireEmit = puffBlackbody(localHeat) * edgeDamp;
    }
    vec3 finalRgb = puffAdd > 0.5 ? ((vExtra.y > 0.001 ? fireEmit : vColor.rgb) + coreGlow) : (smokeRgb + coreGlow + fireEmit);
    gl_FragColor = vec4(finalRgb, 1.0);
    #include <fog_fragment>
    gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - puffAdd));
  }
`;

// 決定論ベクトル風場パーティクル (motes.kizu の mote_one / motes_fill と同じ式)。
function moteWrap(v) {
  return v - Math.floor(v);
}
function moteEdgeFade(u) {
  const d = Math.min(u, 1 - u);
  const t = Math.min(Math.max(d / 0.12, 0), 1);
  return t * t * (3 - 2 * t);
}
function moteOne(v, i, res, out, colors = null) {
  const val = (k) => v[k] / 1000;
  const blend = v[0];
  const colorA = v[2];
  const colorB = v[3];
  const sizeBase = val(4);
  const alphaBase = val(5);
  const glow = val(6);
  let wx = val(7);
  const wy = val(8);
  let wz = val(9);
  const amp = val(10);
  const freq = val(11);
  const speed = val(12);
  const twinkle = val(13);
  const streak = val(14);
  const soft = val(15);
  const cx = val(16);
  const cy = val(17);
  const cz = val(18);
  const ex = val(19);
  const ey = val(20);
  const ez = val(21);
  const t = val(22);
  const seed = v[23];
  let resBeat = 0;
  let resBass = 0;
  let resHigh = 0;
  if (res) {
    resBeat = res[2] / 1000;
    resBass = res[3] / 1000;
    resHigh = res[5] / 1000;
    wx += (res[6] / 1000) * 0.25;
    wz += (res[7] / 1000) * 0.25;
  }
  const h = seed * 131 + i * 17 + 1;
  const u0 = puffUnit(h + 1);
  const u1 = puffUnit(h + 2);
  const u2 = puffUnit(h + 3);
  const u3 = puffUnit(h + 4);
  const u4 = puffUnit(h + 5);
  const u5 = puffUnit(h + 6);
  const pace = 0.7 + 0.6 * u3;
  const ux = moteWrap(u0 + (wx * pace * t) / (2 * ex));
  const uy = moteWrap(u1 + (wy * pace * t) / (2 * ey));
  const uz = moteWrap(u2 + (wz * pace * t) / (2 * ez));
  const bx = cx + (ux - 0.5) * 2 * ex;
  const by = cy + (uy - 0.5) * 2 * ey;
  const bz = cz + (uz - 0.5) * 2 * ez;
  const phase = 6.283185307179586 * u4;
  const wt = t * speed;
  const gust = 1 + 0.35 * resBass;
  const a1 = freq * by + wt + phase;
  const a2 = freq * bz - wt * 0.83 + phase * 1.3;
  const a3 = freq * bx + wt * 0.71 - phase * 0.7;
  const dx = amp * gust * (Math.sin(a1) + 0.5 * Math.cos(a2));
  const dy = amp * gust * (0.75 * Math.sin(a2 + 1.1) + 0.4 * Math.cos(a3));
  const dz = amp * gust * (Math.sin(a3 + 2.2) + 0.5 * Math.cos(a1 - 0.9));
  const vx = wx * pace + amp * speed * gust * (Math.cos(a1) + 0.415 * Math.sin(a2));
  const vy = wy * pace + amp * speed * gust * (-0.6225 * Math.cos(a2 + 1.1) - 0.284 * Math.sin(a3));
  const vz = wz * pace + amp * speed * gust * (0.71 * Math.cos(a3 + 2.2) - 0.5 * Math.sin(a1 - 0.9));
  const fade = moteEdgeFade(ux) * moteEdgeFade(uy) * moteEdgeFade(uz);
  const pulse = 0.5 + 0.5 * Math.sin(t * (2.2 + 2.8 * u5) + phase + resBeat * 6.283185307179586);
  const shimmer = (1 - twinkle * 0.65 + twinkle * 0.65 * pulse) * (1 + 0.3 * resHigh * twinkle);
  const alpha = Math.min(alphaBase * fade * shimmer, 1);
  if (alpha <= 0.004) return false;
  const c0 = colors ? colors[0] : puffRgb(colorA);
  const c1 = colors ? colors[1] : puffRgb(colorB);
  const glowNow = glow * (1 + 0.45 * resBass * twinkle + 0.35 * resHigh * pulse);
  out[0] = bx + dx;
  out[1] = by + dy;
  out[2] = bz + dz;
  out[3] = Math.max(sizeBase * (0.65 + 0.7 * u3) * (0.85 + 0.3 * pulse), 0.002);
  out[4] = vx * streak;
  out[5] = vy * streak;
  out[6] = vz * streak;
  out[7] = u4 * 37;
  for (let c = 0; c < 3; c += 1) out[8 + c] = (c0[c] + (c1[c] - c0[c]) * u5) * glowNow;
  out[11] = alpha;
  out[12] = soft;
  out[13] = 0;
  out[14] = t;
  out[15] = blend === 0 ? 0.85 : 0;
  out[16] = blend;
  return true;
}
function moteFill(v, eye, front, res, out) {
  let n = 0;
  const count = Math.min(v[1], 256);
  const sorted = v[0] === 0;
  const colors = [puffRgb(v[2]), puffRgb(v[3])];
  if (!sorted) {
    for (let i = 0; i < count; i += 1) {
      if (!moteOne(v, i, res, puffSortOne, colors)) continue;
      out.set(puffSortOne, n * 20);
      n += 1;
    }
    return n;
  }
  for (let i = 0; i < count; i += 1) {
    if (!moteOne(v, i, res, puffSortOne, colors)) continue;
    puffSortFar[n] = (puffSortOne[0] - eye[0]) * front[0] + (puffSortOne[1] - eye[1]) * front[1] + (puffSortOne[2] - eye[2]) * front[2];
    puffSortOrder[n] = n;
    puffSortRaw.set(puffSortOne, n * 20);
    n += 1;
  }
  if (n > 1) sortIndicesDescJs(puffSortFar, n, puffSortOrder);
  for (let j = 0; j < n; j += 1) {
    const src = puffSortOrder[j] * 20;
    out.set(puffSortRaw.subarray(src, src + 20), j * 20);
  }
  return n;
}

// 解析ボリューム光シャフト (add_shaft): 円柱ビルボード + 木漏れ日条紋 + 共鳴呼吸。
const SHAFT_VERTEX = /* glsl */ `
  attribute vec4 sa;
  attribute vec4 sb;
  attribute vec4 sc;
  attribute vec4 sd;
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec4 vMeta;
  varying float vGrazing;
  void main() {
    vec3 origin = sa.xyz;
    vec3 dir = normalize(sb.xyz);
    float len = sa.w;
    float v = position.y * 0.5 + 0.5;
    float r = mix(sb.w, sd.x, v);
    vec3 spine = origin + dir * (len * v);
    vec3 toCam = normalize(cameraPosition - spine);
    vec3 side = cross(dir, toCam);
    float sideLen = length(side);
    vGrazing = smoothstep(0.08, 0.38, sideLen);
    side = sideLen > 0.0001 ? side / sideLen : vec3(1.0, 0.0, 0.0);
    vec3 world = spine + side * (position.x * r);
    if (sd.y < -1.5) world = origin + (vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * position.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * position.y) * sb.w * 2.5;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
    vUv = vec2(position.x, v);
    vColor = sc;
    vMeta = sd;
  }
`;

const SHAFT_FRAGMENT = /* glsl */ `
float beam_noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  float n = dot(i, vec3(1.0, 57.0, 113.0));
  vec4 a = vec4(n, n + 1.0, n + 57.0, n + 58.0);
  a -= floor(a / 289.0) * 289.0;
  a = (a * 34.0 + 1.0) * a;
  a -= floor(a / 289.0) * 289.0;
  a = fract(a / 41.0);
  vec4 b = vec4(n + 113.0, n + 114.0, n + 170.0, n + 171.0);
  b -= floor(b / 289.0) * 289.0;
  b = (b * 34.0 + 1.0) * b;
  b -= floor(b / 289.0) * 289.0;
  b = fract(b / 41.0);
  return mix(mix(mix(a.x, a.y, f.x), mix(a.z, a.w, f.x), f.y), mix(mix(b.x, b.y, f.x), mix(b.z, b.w, f.x), f.y), f.z);
}
vec3 beam_plasma(vec2 uv, vec4 meta, vec4 color) {
  float packed = meta.z;
  vec3 core = vec3(floor(packed / 65536.0), floor(packed / 256.0) - floor(packed / 65536.0) * 256.0, packed - floor(packed / 256.0) * 256.0) / 255.0;
  core = core * core;
  float x = uv.x;
  float y = uv.y;
  float t = meta.w;
  vec3 p = vec3(x * 7.0, y * 48.0 - t * 32.0, t * 1.7);
  float noise = beam_noise(p) * 0.57 + beam_noise(p * 2.03) * 0.29 + beam_noise(p * 4.07) * 0.14;
  float arc = x + (noise - 0.5) * 0.22;
  float hot = exp(-arc * arc * 110.0);
  float halo = exp(-x * x * 5.0) * (0.45 + noise);
  float shock = pow(max(0.0, cos(y * 80.0 - t * 12.0 + x * 5.0)), 12.0) * exp(-x * x * 8.0);
  float edge = 1.0 - smoothstep(0.8, 1.0, abs(x));
  if (meta.y < -1.5) {
    float r2 = x * x + (y * 2.0 - 1.0) * (y * 2.0 - 1.0);
    hot = exp(-r2 * 85.0);
    halo = exp(-r2 * 7.0) * (0.65 + noise * 0.35);
    shock = pow(max(0.0, cos(sqrt(r2) * 35.0 - t * 10.0)), 12.0) * exp(-r2 * 12.0);
    edge = 1.0 - smoothstep(0.7, 1.0, r2);
  }
  return (core * hot * 8.0 + color.rgb * (halo + shock * 1.6)) * color.a * edge;
}
  uniform vec4 kegaResA;
  uniform vec4 kegaResC;
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec4 vMeta;
  varying float vGrazing;
  void main() {
    if (vMeta.y < -0.5) {
      gl_FragColor = vec4(beam_plasma(vUv, vMeta, vColor), 0.0);
      return;
    }
    float u = vUv.x;
    float v = vUv.y;
    float radial = pow(max(1.0 - u * u, 0.0), 1.3 + vMeta.y * 1.4);
    float along = smoothstep(0.0, 0.18, v) * smoothstep(1.0, 0.14, v) * (1.0 - 0.32 * v);
    float t = kegaResA.x;
    float rays = vMeta.z;
    float phase = vMeta.w;
    float s1 = sin(u * 9.0 + phase + t * 0.45);
    float s2 = cos(u * 4.7 - v * 2.5 - phase * 0.7 - t * 0.28);
    float striation = 1.0 - rays * 0.48 + rays * 0.48 * (0.5 + 0.5 * s1 * s2);
    float breath = 1.0 + kegaResC.y * kegaResC.z * (0.28 * kegaResA.z + 0.16 * sin(kegaResA.y * 6.2831853));
    float intensity = radial * along * vGrazing * striation * vColor.a * breath;
    if (intensity < 0.001) discard;
    gl_FragColor = vec4(vColor.rgb * intensity, 0.0);
  }
`;

// チルトシフト被写界深度 + スクリーン空間薄明光線ポストパス (optics.kizu の Optics と同じ式)。
class OpticsPass extends Pass {
  constructor(scene, view, sunDir) {
    super();
    this.scene = scene;
    this.view = view;
    this.sunDir = sunDir;
    this.enabled = false;
    this.depthNeeded = false;
    this.depthReady = false;
    this.bufSize = new THREE.Vector2(1, 1);
    this.depth = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.depth.depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
    this.cuts = new CutDepth();
    this.crowds = null;
    this.hidden = [];
    this.sunWorld = new THREE.Vector3();
    this.sunClip = new THREE.Vector4();
    this.front = new THREE.Vector3();
    this.swList = [];
    this.swClip = new THREE.Vector4();
    this.swRel = new THREE.Vector3();
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: this.depth.depthTexture },
        size: { value: new THREE.Vector2(1, 1) },
        planes: { value: new THREE.Vector2(0.1, 1500) },
        dofA: { value: new THREE.Vector4(0, 0.52, 0.16, 0) },
        dofB: { value: new THREE.Vector4(7.5, 0, 6.0, 0) },
        raysA: { value: new THREE.Vector4(0, 0.85, 0.94, 0) },
        raysColor: { value: new THREE.Vector3(1, 0.9, 0.69) },
        sunScreen: { value: new THREE.Vector4(0.5, 0.8, 0, 1) },
        film_lens: { value: new THREE.Vector4(0, 0, 0, 0) },
        film_finish: { value: new THREE.Vector4(0, 0, 0, 0) },
        film_x: { value: new THREE.Vector4(0, 0, 0, 0) },
        film_y: { value: new THREE.Vector4(0, 0, 0, 0) },
        film_z: { value: new THREE.Vector4(0, 0, 0, 0) },
        swMeta: { value: new THREE.Vector4(0, 0, 0, 0) },
        swA: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
        swB: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
        swC: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
        swD: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
      },
      vertexShader: FULL_VERTEX,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tDepth;
        uniform vec2 size;
        uniform vec2 planes;
        uniform vec4 dofA;
        uniform vec4 dofB;
        uniform vec4 raysA;
        uniform vec3 raysColor;
        uniform vec4 sunScreen;
        uniform vec4 film_lens;
        uniform vec4 film_finish;
        uniform vec4 film_x;
        uniform vec4 film_y;
        uniform vec4 film_z;
        uniform vec4 swMeta;
        uniform vec4 swA[8];
        uniform vec4 swB[8];
        uniform vec4 swC[8];
        uniform vec4 swD[8];
        varying vec2 vUv;
        float linearDepth(vec2 uv) {
          float d = texture2D(tDepth, uv).r;
          if (d >= 0.99999) return planes.y;
          return planes.x * planes.y / (planes.y - d * (planes.y - planes.x));
        }
        vec4 shockwave_wave(vec2 rel, float radius, float width, float strength, float rough, float ph, float pixel_z, float front_depth, float fade_depth, float depth_mask) {
          float dist = length(rel);
          float w = max(width, 0.008);
          float max_reach = radius + w * (1.45 + rough * 0.65);
          float min_reach = max(0.0, radius - w * (1.55 + rough * 0.65));
          if (dist > max_reach || dist < min_reach) return vec4(0.0, 0.0, 0.0, 0.0);
          vec2 dir = dist > 0.0001 ? rel / dist : vec2(0.0, 0.0);
          float ang = dist > 0.0001 ? atan(rel.y, rel.x) : 0.0;
          float n1 = sin(ang * 3.0 + ph * 1.7) * 0.48;
          float n2 = sin(ang * 7.0 - ph * 2.9 + 1.3) * 0.32;
          float n3 = sin(ang * 13.0 + ph * 4.3 + 2.7) * 0.20;
          float turb = n1 + n2 + n3;
          float fine = sin(ang * 19.0 - ph * 5.1 + n1 * 2.2) * 0.5 + 0.5;
          float r_local = radius + turb * w * rough * 0.55;
          float uu = (dist - r_local) / w;
          if (abs(uu) > 1.35) return vec4(0.0, 0.0, 0.0, 0.0);
          float dmask = 1.0;
          if (depth_mask > 0.001) {
            float fade = max(fade_depth, 0.4);
            float vis = smoothstep(front_depth - fade, front_depth + fade * 0.35, pixel_z);
            dmask = mix(1.0, vis, depth_mask);
          }
          if (dmask <= 0.001) return vec4(0.0, 0.0, 0.0, 0.0);
          float center_fade = smoothstep(0.0, max(w * 0.25, 0.006), dist);
          float env = exp(-uu * uu * 3.2) * (1.0 - smoothstep(0.72, 1.35, abs(uu)));
          float wake = 0.24 * exp(-(uu + 0.72) * (uu + 0.72) * 5.5) * sin(uu * 6.2831853 + fine * 1.4) * rough;
          float wave_shape = env * (1.0 - 0.52 * uu) + wake;
          float local_mod = 1.0 + rough * (0.32 * turb + 0.24 * (fine - 0.5));
          float amp = strength * 0.055 * wave_shape * local_mod * dmask * center_fade;
          vec2 tang = vec2(-dir.y, dir.x);
          vec2 disp = dir * amp + tang * (amp * rough * 0.26 * n2);
          float crest_sharp = pow(max(0.0, env), 4.5);
          float crest_mod = 0.65 + 0.35 * clamp(0.5 + 0.5 * turb + 0.25 * (fine - 0.5), 0.0, 1.0);
          float crest = crest_sharp * crest_mod * dmask * center_fade * min(abs(strength) * 1.6, 1.0);
          return vec4(disp.x, disp.y, crest, dmask);
        }
        void main() {
          vec4 base = texture2D(tDiffuse, vUv);
          vec3 col = base.rgb;
          vec2 sampleUv = vUv;
          int swCount = int(swMeta.x + 0.5);
          if (swCount > 0) {
            float aspect = size.x / max(size.y, 1.0);
            vec2 suvStage = vec2(vUv.x, 1.0 - vUv.y);
            float pixelZ = swMeta.y > 0.5 ? linearDepth(vUv) : planes.y;
            vec2 dispStage = vec2(0.0);
            vec2 chromaStage = vec2(0.0);
            vec3 rimAdd = vec3(0.0);
            float maxDmask = 0.0;
            float guardFront = planes.y;
            float guardFade = 0.8;
            for (int si = 0; si < 8; si++) {
              if (si >= swCount) break;
              vec4 a = swA[si];
              vec4 b = swB[si];
              vec4 c = swC[si];
              vec4 d = swD[si];
              vec2 rel = vec2((suvStage.x - a.x) * aspect, suvStage.y - a.y);
              vec4 sw = shockwave_wave(rel, a.z, a.w, b.x, b.z, b.w, pixelZ, d.x, d.y, d.z);
              if (sw.w <= 0.0) continue;
              vec2 waveStage = vec2(sw.x / aspect, sw.y);
              dispStage += waveStage;
              chromaStage += waveStage * (b.y * 0.48);
              if (d.z > 0.001) {
                if (maxDmask <= 0.001 || d.x < guardFront) {
                  guardFront = d.x;
                  guardFade = max(d.y, 0.4);
                }
                maxDmask = max(maxDmask, d.z);
              }
              if (c.w > 0.001) {
                rimAdd += c.rgb * (c.w * sw.z);
              }
            }
            if (dot(dispStage, dispStage) > 1.0e-10 || dot(rimAdd, rimAdd) > 1.0e-8) {
              vec2 dispUv = vec2(dispStage.x, -dispStage.y);
              vec2 chromaUv = vec2(chromaStage.x, -chromaStage.y);
              if (maxDmask > 0.001) {
                vec2 qG = clamp(vUv - dispUv, vec2(0.001), vec2(0.999));
                vec2 qR = clamp(vUv - dispUv - chromaUv, vec2(0.001), vec2(0.999));
                vec2 qB = clamp(vUv - dispUv + chromaUv, vec2(0.001), vec2(0.999));
                float zMin = min(linearDepth(qG), min(linearDepth(qR), linearDepth(qB)));
                float sguard = mix(1.0, smoothstep(guardFront - guardFade, guardFront + guardFade * 0.35, zMin), maxDmask);
                dispUv *= sguard;
                chromaUv *= sguard;
              }
              vec2 uvG = clamp(vUv - dispUv, vec2(0.001), vec2(0.999));
              vec2 uvR = clamp(vUv - dispUv - chromaUv, vec2(0.001), vec2(0.999));
              vec2 uvB = clamp(vUv - dispUv + chromaUv, vec2(0.001), vec2(0.999));
              col = vec3(texture2D(tDiffuse, uvR).r, texture2D(tDiffuse, uvG).g, texture2D(tDiffuse, uvB).b);
              col = clamp(col + rimAdd * (1.0 - col * 0.45), 0.0, 1.0);
              sampleUv = uvG;
            }
          }
          if (film_lens.y <= 0.0 && dofA.x > 0.001 && dofB.x > 0.05) {
            float screenY = 1.0 - sampleUv.y;
            vec2 p = vec2(sampleUv.x - 0.5, screenY - dofA.y);
            float distBand = abs(p.y * cos(dofA.w) - p.x * sin(dofA.w));
            float coc = smoothstep(dofA.z, dofA.z + 0.28, distBand);
            if (dofB.y > 0.001) {
              float z = linearDepth(sampleUv);
              float cocDepth = clamp(abs(z - dofB.y) / max(dofB.z, 0.25), 0.0, 1.0);
              coc = mix(coc, max(coc * 0.6, cocDepth), 0.58);
            }
            coc = clamp(coc * dofA.x, 0.0, 1.0);
            if (coc > 0.015) {
              float radius = coc * dofB.x * (size.y / 720.0);
              vec2 invSize = 1.0 / max(size, vec2(1.0));
              vec3 acc = col;
              float wSum = 1.0;
              for (int i = 0; i < 16; i++) {
                float fi = float(i) + 0.5;
                float r = sqrt(fi / 16.0) * radius;
                float a = fi * 2.39996323;
                vec2 suv = clamp(sampleUv + vec2(cos(a), sin(a)) * r * invSize, vec2(0.001), vec2(0.999));
                vec3 sc = texture2D(tDiffuse, suv).rgb;
                float luma = dot(sc, vec3(0.2126, 0.7152, 0.0722));
                float w = 1.0 + 0.75 * luma * luma;
                acc += sc * w;
                wSum += w;
              }
              col = acc / wSum;
            }
          }
          vec4 glass_settings = film_lens;
          vec4 finish = film_finish;
          if (glass_settings.y > 0.0 || glass_settings.z > 0.0 || finish.x > 0.0 || finish.y > 0.0 || finish.w > 0.0) {
            vec2 film_size = size;
            vec2 film_pos = vec2(sampleUv.x, 1.0 - sampleUv.y);
            vec2 step_uv = vec2(1.0, -1.0) / size;
            vec2 lo = vec2(0.5) / size;
            vec2 hi = 1.0 - vec2(0.5) / size;
            vec2 pixel = floor(vec2(vUv.x, 1.0 - vUv.y) * size);
            vec3 luminance = vec3(0.2126, 0.7152, 0.0722);
            float res = film_size.y / 720.0;
            float radius = 0.0;
            vec2 velocity = vec2(0.0, 0.0);
            if (glass_settings.y > 0.0 || finish.w > 0.0) {
              float z = linearDepth(sampleUv);
              radius = min(24.0, abs(1.0 - glass_settings.x / max(z, 0.001)) * glass_settings.y) * res;
              if (finish.w > 0.0) {
                vec2 ndc = (film_pos - 0.5) * vec2(2.0 * film_size.x / film_size.y, -2.0);
                vec4 ray = vec4(ndc * z, z, 1.0);
                float prev_z = dot(film_z, ray);
                if (prev_z > 0.1) {
                  vec2 old_xy = vec2(dot(film_x, ray), dot(film_y, ray)) / prev_z;
                  velocity = (old_xy - ndc) * vec2(0.5, -0.5) * (film_size.y * finish.w);
                  velocity *= min(1.0, (24.0 * res) / max(length(velocity), 0.001));
                }
              }
              if (radius > 0.35 || length(velocity) > 0.5) {
                vec3 acc = col;
                float total = 1.0;
                int taps = length(velocity) > 0.5 ? 24 : int(clamp(ceil(radius * radius * 2.0), 8.0, 24.0));
                for (int tap = 0; tap < taps; tap++) {
                  float t = (float(tap) + 0.5) / float(taps);
                  float angle = float(tap) * 2.39996323;
                  vec2 disk = vec2(cos(angle), sin(angle)) * (sqrt(t) * radius);
                  float time = fract(float(tap) * (7.0 / 24.0) + 0.5 / 24.0) - 0.5;
                  vec2 q = clamp(sampleUv + (disk + time * velocity) * step_uv, lo, hi);
                  float sample_z = linearDepth(q);
                  vec3 light = texture2D(tDiffuse, q).rgb;
                  float y = dot(light, luminance);
                  float weight = smoothstep(-0.06, -0.005, (sample_z - z) / max(z, 0.001)) * (1.0 + 0.75 * y * y);
                  acc += light * weight;
                  total += weight;
                }
                col = acc / total;
              }
            }
            if (finish.x > 0.0) {
              vec2 radial = (film_pos - 0.5) * 1.41421356;
              vec2 shift = radial * dot(radial, radial) * (finish.x * res) * step_uv;
              vec2 red_uv = clamp(sampleUv + shift, lo, hi);
              vec2 blue_uv = clamp(sampleUv - shift, lo, hi);
              vec3 middle = texture2D(tDiffuse, sampleUv).rgb;
              vec3 split = vec3(texture2D(tDiffuse, red_uv).r - middle.r, 0.0, texture2D(tDiffuse, blue_uv).b - middle.b);
              col += split / (1.0 + radius + length(velocity) * 0.5);
            }
            if (glass_settings.z > 0.0) {
              float flare = 0.0;
              float jitter = fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715)))) - 0.5;
              for (int tap = -24; tap <= 24; tap++) {
                float t = (float(tap) + jitter) / 25.0;
                vec2 q = sampleUv + vec2(t * abs(t) * 0.13 * film_size.x * step_uv.x, 0.0);
                if (q.x >= lo.x && q.x <= hi.x) {
                  float y = dot(texture2D(tDiffuse, q).rgb, luminance);
                  flare += smoothstep(glass_settings.w, 1.0, y) * (1.0 - abs(t)) * (1.0 - abs(t));
                }
              }
              col += vec3(0.32, 0.63, 1.0) * (1.0 - col) * min(1.0, flare * glass_settings.z * 0.085);
            }
            if (finish.y > 0.0) {
              uint h = uint(pixel.x) * 1973u + uint(pixel.y) * 9277u + uint(finish.z) * 26699u;
              h = (h ^ (h >> 16u)) * 2246822519u;
              h = (h ^ (h >> 13u)) * 3266489917u;
              h = h ^ (h >> 16u);
              float noise_value = float(h & 65535u) / 65535.0 - 0.5;
              float mid = clamp(dot(col, luminance), 0.0, 1.0);
              col += (noise_value * finish.y * 0.11) * (0.25 + 3.0 * mid * (1.0 - mid));
            }
            col = clamp(col, 0.0, 1.0);
          }
          if (raysA.x > 0.001 && sunScreen.z > 0.001) {
            vec2 delta = (vUv - sunScreen.xy) * (raysA.y / 12.0);
            vec2 cur = vUv;
            float decay = 1.0;
            vec3 scatter = vec3(0.0);
            for (int k = 0; k < 12; k++) {
              cur -= delta;
              vec2 suv = clamp(cur, vec2(0.001), vec2(0.999));
              vec3 sc = texture2D(tDiffuse, suv).rgb;
              float d = texture2D(tDepth, suv).r;
              float skyW = smoothstep(0.92, 0.9995, d);
              float hi = max(dot(sc, vec3(0.299, 0.587, 0.114)) - 0.55, 0.0);
              scatter += (sc * (hi * 0.95 + skyW * 0.26)) * decay;
              decay *= raysA.z;
            }
            float sunDist = length((vUv - sunScreen.xy) * vec2(size.x / max(size.y, 1.0), 1.0));
            float halo = exp(-sunDist * 2.2) * 0.18;
            vec3 rays = (scatter * (1.0 / 12.0) + vec3(halo)) * raysColor * raysA.x * sunScreen.z * sunScreen.w;
            col = clamp(col + rays * (1.0 - col * 0.55), 0.0, 1.0);
          }
          gl_FragColor = vec4(col, base.a);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }
  setSize(width, height) {
    this.depth.setSize(width, height);
    this.material.uniforms.size.value.set(width, height);
  }
  renderDepth(renderer) {
    const { scene, view, hidden, cuts } = this;
    const moves = this.motionActive === true;
    renderer.getDrawingBufferSize(this.bufSize);
    const bw = Math.max(1, Math.round(this.bufSize.x));
    const bh = Math.max(1, Math.round(this.bufSize.y));
    if (this.depth.width !== bw || this.depth.height !== bh) {
      this.depth.setSize(bw, bh);
    }
    hidden.length = cuts.nodes.length = 0;
    if (this.crowds) this.crowds.root.visible = false;
    scene.traverseVisible((node) => {
      const { material } = node;
      if (!material || material.visible === false || !node.layers.test(view.layers)) return;
      const clear = material.transparent || material.depthWrite === false;
      const apart = !clear && (!moves || cutOf(node));
      if (apart) cuts.nodes.push(node);
      if (moves && (clear || apart)) hidden.push(node);
    });
    const background = scene.background;
    const shadows = renderer.shadowMap.autoUpdate;
    scene.background = null;
    if (moves && !this.motionMaterial) {
      this.motionMaterial = gameMotionMaterial();
      this.depth.dispose();
      this.depth.texture.type = THREE.HalfFloatType;
    }
    this.crowds?.trace(moves);
    renderer.shadowMap.autoUpdate = false;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.depth);
    renderer.clear();
    if (moves) {
      const masks = hidden.map(({ layers }) => layers.mask);
      for (const { layers } of hidden) layers.disableAll();
      scene.overrideMaterial = this.motionMaterial;
      renderer.render(scene, view);
      scene.overrideMaterial = null;
      hidden.forEach(({ layers }, k) => { layers.mask = masks[k]; });
    } else this.crowds?.depth();
    cuts.draw(renderer, scene, view, moves);
    renderer.setRenderTarget(prevTarget);
    scene.background = background;
    renderer.shadowMap.autoUpdate = shadows;
    if (this.crowds) this.crowds.root.visible = true;
    this.depthReady = true;
  }
  render(renderer, writeBuffer, readBuffer) {
    const { view } = this;
    if (this.depthNeeded && !this.depthReady) {
      this.renderDepth(renderer);
    }
    this.material.uniforms.planes.value.set(view.near, view.far);
    view.getWorldDirection(this.front);
    const align = Math.max(0, Math.min(1, (this.front.dot(this.sunDir) + 0.25) / 0.95));
    this.sunWorld.copy(view.position).addScaledVector(this.sunDir, 500);
    this.sunClip.set(this.sunWorld.x, this.sunWorld.y, this.sunWorld.z, 1).applyMatrix4(view.matrixWorldInverse).applyMatrix4(view.projectionMatrix);
    const w = Math.max(Math.abs(this.sunClip.w), 0.0001);
    const sx = Math.max(-0.35, Math.min(1.35, (this.sunClip.x / w) * 0.5 + 0.5));
    const sy = Math.max(-0.35, Math.min(1.35, (this.sunClip.y / w) * 0.5 + 0.5));
    this.material.uniforms.sunScreen.value.set(sx, sy, align, this.material.uniforms.sunScreen.value.w);
    const projY = view.projectionMatrix.elements[5];
    let swOut = 0;
    let swDepth = 0;
    for (let i = 0; i < this.swList.length && swOut < 8; i += 1) {
      const s = this.swList[i];
      if (!s) continue;
      const px = s[0] * 0.001;
      const py = s[1] * 0.001;
      const pz = s[2] * 0.001;
      const radius = s[3] * 0.001;
      const width = s[4] * 0.001;
      const strength = s[5] * 0.001;
      this.swRel.set(px - view.position.x, py - view.position.y, pz - view.position.z);
      const camZ = this.swRel.dot(this.front);
      if (camZ <= 0.1) continue;
      this.swClip.set(px, py, pz, 1).applyMatrix4(view.matrixWorldInverse).applyMatrix4(view.projectionMatrix);
      const cw = Math.max(Math.abs(this.swClip.w), 0.0001);
      const cx = (this.swClip.x / cw) * 0.5 + 0.5;
      const cy = 0.5 - (this.swClip.y / cw) * 0.5;
      const scaleY = (0.5 * projY) / camZ;
      const col = s[9] >>> 0;
      const depthMask = s[11] * 0.001;
      if (depthMask > 0.001) swDepth = 1;
      this.material.uniforms.swA.value[swOut].set(cx, cy, radius * scaleY, Math.max(width * scaleY, 0.008));
      this.material.uniforms.swB.value[swOut].set(strength, s[6] * 0.001, s[7] * 0.001, s[8] * 0.001);
      this.material.uniforms.swC.value[swOut].set(((col >> 16) & 255) / 255, ((col >> 8) & 255) / 255, (col & 255) / 255, s[10] * 0.001);
      this.material.uniforms.swD.value[swOut].set(camZ - radius * 0.35, Math.max(width * 1.2, 0.8), depthMask, 0);
      swOut += 1;
    }
    this.material.uniforms.swMeta.value.set(swOut, swDepth, 0, 0);
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }
}

// 解析水面 (kizu の add_water・set_water_ripples・add_water_obstacle): 6 層トロコイド/Gerstner 波 + 16 枠 O(1) 波紋リングバッファ +
// Schlick フレネル反射 + Beer-Lambert 水深吸収 + Snell 水底屈折 + 2 層色分散コースティクス + GGX 太陽煌めき + 岸辺/障害物白泡。
// 式は engine/kizu/engine/water.kizu・mac_gpu.kizu・win_gpu.kizu と同一。
const WATER_COMMON = /* glsl */ `
  uniform vec4 wPlace;
  uniform vec4 wSize;
  uniform vec4 wWave;
  uniform vec4 wSlope;
  uniform vec4 wOptics;
  uniform vec4 wBed;
  uniform vec4 wShallow;
  uniform vec4 wDeep;
  uniform vec4 wRippleA[16];
  uniform vec4 wRippleB[16];
  uniform vec4 wObstacle[16];

  float waterDepthAt(vec2 xz) {
    vec2 rel = xz - wPlace.xz;
    float h = max(wSize.z, 0.05) - rel.x * wSlope.x - rel.y * wSlope.y;
    if (abs(wSlope.x) > 0.0001 || abs(wSlope.y) > 0.0001 || wSize.w > 0.0001) {
      h += 0.09 * sin(xz.x * 0.47 + xz.y * 0.29) + 0.05 * cos(xz.x * 0.91 - xz.y * 0.63);
    }
    if (wSize.w > 0.0001) {
      float edgeX = max(0.0, wSize.x * 0.5 - abs(rel.x));
      float edgeZ = max(0.0, wSize.y * 0.5 - abs(rel.y));
      h *= smoothstep(0.0, wSize.w, min(edgeX, edgeZ));
    }
    int obsCount = int(wDeep.w + 0.5);
    for (int i = 0; i < 16; i++) {
      if (i >= obsCount) break;
      vec4 o = wObstacle[i];
      float od = length(xz - o.xy);
      h *= smoothstep(-0.08, 1.0, (od - o.z) / max(o.w, 0.15));
    }
    return max(h, 0.0);
  }

  void evalWaterSurface(vec2 xz, float depth, out vec3 disp, out vec3 normal, out float crest, out float rippleFoam) {
    const float lambdas[6] = float[6](9.2, 5.7, 3.55, 2.2, 1.38, 0.86);
    const float weights[6] = float[6](0.34, 0.25, 0.17, 0.12, 0.075, 0.045);
    const float angles[6] = float[6](0.0, 0.41, -0.36, 0.87, -0.79, 1.34);
    const float phases[6] = float[6](0.0, 1.73, 3.91, 0.84, 5.12, 2.47);
    float damp = 0.15 + 0.85 * smoothstep(0.0, 0.9, depth);
    float hScale = wWave.x * damp;
    float lScale = max(wWave.y, 0.2);
    float chop = wWave.z;
    float speed = wWave.w;
    float wind = wSlope.z;
    float t = wPlace.w;

    disp = vec3(0.0);
    vec3 T = vec3(1.0, 0.0, 0.0);
    vec3 B = vec3(0.0, 0.0, 1.0);
    crest = 0.0;
    rippleFoam = 0.0;

    for (int k = 0; k < 6; k++) {
      float lam = lambdas[k] * lScale;
      float wn = 6.28318530718 / lam;
      float amp = hScale * weights[k];
      float omega = sqrt(9.81 * wn) * speed;
      float ang = wind + angles[k];
      vec2 dir = vec2(cos(ang), sin(ang));
      float theta = wn * dot(dir, xz) - omega * t + phases[k];
      float s = sin(theta);
      float c = cos(theta);
      float ka = wn * amp;
      float qka = chop * 0.12 * min(1.0, 4.5 * ka);
      float qa = qka / max(wn, 0.001);
      disp.x += qa * dir.x * c;
      disp.z += qa * dir.y * c;
      disp.y += amp * s;
      T.x -= qka * dir.x * dir.x * s;
      T.z -= qka * dir.x * dir.y * s;
      B.z -= qka * dir.y * dir.y * s;
      T.y += ka * dir.x * c;
      B.y += ka * dir.y * c;
      crest += qka * s;
    }

    int ripCount = int(wShallow.w + 0.5);
    for (int i = 0; i < 16; i++) {
      if (i >= ripCount) break;
      vec4 ra = wRippleA[i];
      vec4 rb = wRippleB[i];
      float age = t - ra.z;
      float amp = ra.w;
      if (age > 0.0 && age < 6.5 && amp > 0.0001) {
        vec2 dvec = xz - ra.xy;
        float dist = length(dvec);
        float front = rb.x * age;
        float sigma = 0.28 + 0.14 * front;
        float u = dist - front;
        if (abs(u) < 3.5 * sigma) {
          float env = amp * exp(-rb.z * age) / (1.0 + 0.55 * dist) * exp(-(u * u) / (2.0 * sigma * sigma)) * smoothstep(0.0, 0.06, age);
          float kr = 6.28318530718 / max(rb.y, 0.08);
          float psi = kr * u;
          float sr = sin(psi);
          float cr = cos(psi);
          disp.y -= env * sr;
          float slope = -env * (kr * cr - u / (sigma * sigma) * sr);
          vec2 rdir = dvec / max(dist, 0.001);
          T.y += slope * rdir.x;
          B.y += slope * rdir.y;
        }
        if (age < 0.7) {
          rippleFoam += amp * 3.5 * exp(-5.5 * age) * exp(-(dist * dist) / (0.18 + 0.4 * age));
        }
      }
    }
    B.x = T.z;
    normal = normalize(cross(B, T));
  }
`;

const WATER_VERTEX = /* glsl */ `
  #include <common>
  #include <fog_pars_vertex>
  #include <shadowmap_pars_vertex>
  ${WATER_COMMON}
  varying vec3 vWorld;
  varying vec2 vBaseXZ;
  varying float vWaveY;
  void main() {
    vec2 baseXZ = vec2(wPlace.x + position.x * wSize.x, wPlace.z + position.z * wSize.y);
    float depth = waterDepthAt(baseXZ);
    vec3 disp;
    vec3 nrm;
    float crest;
    float rFoam;
    evalWaterSurface(baseXZ, depth, disp, nrm, crest, rFoam);
    vec3 world = vec3(baseXZ.x + disp.x, wPlace.y + disp.y, baseXZ.y + disp.z);
    vWorld = world;
    vBaseXZ = baseXZ;
    vWaveY = disp.y;
    vec4 worldPosition = vec4(world, 1.0);
    vec3 transformedNormal = mat3(viewMatrix) * nrm;
    vec4 mvPosition = viewMatrix * worldPosition;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
    #include <shadowmap_vertex>
  }
`;

const WATER_FRAGMENT = /* glsl */ `
  #include <common>
  #include <packing>
  #include <fog_pars_fragment>
  #include <bsdfs>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  ${WATER_COMMON}
  uniform vec3 wSunDir;
  uniform vec3 wSunCol;
  uniform vec3 wHemiSky;
  uniform vec3 wHemiGround;
  uniform vec3 wSkyZen;
  uniform vec3 wSkyHor;
  uniform vec3 wSkyLow;
  uniform vec3 wSkyGlow;
  uniform vec3 wCloudLit;
  uniform vec3 wCloudDark;
  uniform vec4 wSkyMeta;
  uniform vec4 wSkyExtra;
  varying vec3 vWorld;
  varying vec2 vBaseXZ;
  varying float vWaveY;

  float wHash(vec2 p) {
    vec3 p3 = fract(vec3(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  vec2 wHash2(vec2 p) {
    return vec2(wHash(p), wHash(p + vec2(37.1, 17.3)));
  }
  float wNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 w = f * f * (3.0 - 2.0 * f);
    return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), w.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), w.x), w.y);
  }
  vec3 wNoiseGrad(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    float a = wHash(i);
    float b = wHash(i + vec2(1.0, 0.0));
    float c = wHash(i + vec2(0.0, 1.0));
    float d = wHash(i + vec2(1.0, 1.0));
    float k1 = b - a;
    float k2 = c - a;
    float k3 = a - b - c + d;
    return vec3(du.x * (k1 + k3 * u.y), du.y * (k2 + k3 * u.x), a + k1 * u.x + k2 * u.y + k3 * u.x * u.y);
  }
  float wSkyFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int k = 0; k < 5; k++) {
      v += a * wNoise(p);
      p = p * 2.03 + vec2(17.3, 9.1);
      a *= 0.5;
    }
    return v;
  }
  vec3 wSkyColor(vec3 d) {
    float upward = clamp(d.y, -1.0, 1.0);
    vec3 color = upward > 0.0 ? mix(wSkyHor, wSkyZen, pow(upward, wSkyMeta.x)) : mix(wSkyHor, wSkyLow, pow(-upward, 0.4));
    float glow = max(dot(d, wSunDir), 0.0);
    color += wSkyGlow * pow(glow, 8.0) * 0.35;
    if (wSkyMeta.z > 0.0 && upward > 0.0) {
      vec2 plane = d.xz / (upward + 0.12) * wSkyMeta.w;
      float shape = wSkyFbm(plane * 0.9 + vec2(3.7, 1.9));
      float edge = 0.72 - 0.42 * wSkyMeta.z;
      float cover = smoothstep(edge, edge + 0.14, shape);
      float toward = wSkyFbm(plane * 0.9 + vec2(3.7, 1.9) + wSunDir.xz * 0.22);
      float lit = clamp(0.55 + (shape - toward) * 3.2, 0.0, 1.0);
      vec3 cloud = mix(wCloudDark, wCloudLit, lit) + wSkyGlow * pow(glow, 5.0) * 0.5;
      color = mix(color, cloud, cover * smoothstep(0.0, 0.16, upward));
    }
    color += wSkyGlow * pow(glow, 600.0) * wSkyMeta.y;
    return color;
  }
  float wVoronoi(vec2 p, float t) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float d1 = 8.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 g = vec2(float(x), float(y));
        vec2 h = wHash2(cell + g);
        vec2 o = 0.5 + 0.42 * sin(t + 6.2831853 * h);
        vec2 r = g + o - f;
        d1 = min(d1, dot(r, r));
      }
    }
    return sqrt(d1);
  }
  float wCausticLayer(vec2 p, float t) {
    float a = wVoronoi(p * 1.42, t * 1.18);
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    float b = wVoronoi(rot * (p * 2.08) + vec2(3.1, 1.7), -t * 0.94 + 2.4);
    float fa = pow(clamp(a * 1.15, 0.0, 1.0), 4.6);
    float fb = pow(clamp(b * 1.15, 0.0, 1.0), 4.6);
    return fa * 0.65 + fb * 0.55 + fa * fb * 2.4;
  }
  float wGgx(vec3 n, vec3 v, vec3 l, float rough) {
    vec3 h = normalize(v + l);
    float nv = max(dot(n, v), 0.001);
    float nl = max(dot(n, l), 0.0);
    float nh = max(dot(n, h), 0.0);
    float vh = max(dot(v, h), 0.0);
    float a = max(rough * rough, 0.0009);
    float a2 = a * a;
    float dd = nh * nh * (a2 - 1.0) + 1.0;
    float d = a2 / (3.14159265 * dd * dd);
    float gv = nl * sqrt(a2 + (1.0 - a2) * nv * nv);
    float gl = nv * sqrt(a2 + (1.0 - a2) * nl * nl);
    float vis = 0.5 / max(gv + gl, 0.000001);
    float f = 0.02 + 0.98 * pow(1.0 - vh, 5.0);
    return nl * f * vis * d;
  }
  void main() {
    float depth = waterDepthAt(vBaseXZ);
    float shoreAlpha = smoothstep(0.0, 0.055, depth);
    if (shoreAlpha < 0.004) discard;
    vec3 disp;
    vec3 nrm;
    float crest;
    float rippleFoam;
    evalWaterSurface(vBaseXZ, depth, disp, nrm, crest, rippleFoam);

    float t = wPlace.w;
    vec2 windDir = vec2(cos(wSlope.z), sin(wSlope.z));
    vec2 crossDir = vec2(-windDir.y, windDir.x);
    float pix = max(length(dFdx(vWorld)), length(dFdy(vWorld)));
    float s1 = 1.85;
    float s2 = 4.6;
    float f1 = 1.0 - smoothstep(0.14, 0.52, pix * s1);
    float f2 = 1.0 - smoothstep(0.14, 0.52, pix * s2);
    vec3 g1 = wNoiseGrad(vWorld.xz * s1 - windDir * (t * 0.65 * wWave.w) + crossDir * (t * 0.18 * wWave.w));
    vec3 g2 = wNoiseGrad(vWorld.xz * s2 + windDir * (t * 0.42 * wWave.w) - crossDir * (t * 0.58 * wWave.w) + vec2(11.3, 5.7));
    float microAmp = (0.042 + 0.055 * min(wWave.x * 5.0, 1.0)) * (0.35 + 0.65 * smoothstep(0.0, 0.5, depth));
    vec2 microSlope = (g1.xy * f1 * 0.68 + g2.xy * f2 * 0.42) * microAmp;
    vec3 N = normalize(vec3(nrm.x - microSlope.x, nrm.y, nrm.z - microSlope.y));

    vec3 V = normalize(cameraPosition - vWorld);
    if (dot(N, V) < 0.0) N = normalize(vec3(N.x, abs(N.y), N.z));
    float nv = max(dot(N, V), 0.001);
    float fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);

    float sunLit = getShadowMask();
    vec3 refrDir = refract(-V, N, 0.75);
    float pathLen = depth / max(-refrDir.y, 0.25);
    vec2 bedXZ = vWorld.xz + N.xz * min(depth, 2.4) * wOptics.x;

    float sandRipple = sin(bedXZ.x * 4.8 + sin(bedXZ.y * 1.9) * 1.3 + wNoise(bedXZ * 0.9) * 2.2);
    float pebble = wNoise(bedXZ * 6.5) * 0.55 + wNoise(bedXZ * 17.0) * 0.45;
    vec3 bedAlbedo = wBed.rgb * (0.86 + 0.09 * sandRipple + 0.14 * (pebble - 0.5));

    vec2 cPos = bedXZ - wSunDir.xz / max(wSunDir.y, 0.28) * depth + N.xz * 0.42;
    vec2 cDisp = wSunDir.xz * (0.022 * min(depth, 1.8));
    float cG = wCausticLayer(cPos, t * max(wWave.w, 0.25));
    float cR = wCausticLayer(cPos + cDisp, t * max(wWave.w, 0.25));
    float cB = wCausticLayer(cPos - cDisp, t * max(wWave.w, 0.25));
    float cAtten = exp(-depth * 0.26) * smoothstep(0.015, 0.18, depth) * sunLit * wOptics.z;
    vec3 causticRgb = vec3(cR, cG, cB) * cAtten;

    vec3 hemiAvg = mix(wHemiGround, wHemiSky, 0.72);
    vec3 skyIrr = mix(vec3(0.62, 0.64, 0.68), vec3(0.36, 0.48, 0.72), 0.75) * wSkyExtra.x;
    vec3 bedLit = bedAlbedo * (sunLit * wSunCol * max(wSunDir.y, 0.08) / 3.14159265 + (hemiAvg + skyIrr) / 3.14159265) + causticRgb * wSunCol * 0.78;

    float clarity = max(wSlope.w, 0.15);
    vec3 sigma = vec3(0.54, 0.175, 0.072) * (2.6 / clarity);
    vec3 transmittance = exp(-pathLen * sigma);
    vec3 bodyCol = mix(wDeep.rgb, wShallow.rgb, exp(-depth * 0.68));
    vec3 volLight = (wSunCol * max(wSunDir.y, 0.12) * 0.44 + hemiAvg * 0.55 + skyIrr * 0.45) / 3.14159265;
    vec3 underwater = bedLit * transmittance + bodyCol * (1.0 - transmittance) * volLight * 2.35;

    float backSun = pow(clamp(dot(V, normalize(-wSunDir + N * 0.48)), 0.0, 1.0), 4.0);
    float crestThin = smoothstep(0.01, 0.20, vWaveY + crest * 0.28) * smoothstep(0.18, 1.2, depth);
    underwater += wShallow.rgb * wSunCol * (0.42 * backSun * crestThin + 0.10 * crestThin) * (0.4 + 0.6 * sunLit);

    vec3 R = reflect(-V, N);
    R.y = max(R.y, 0.012);
    R = normalize(R);
    vec3 skyRefl = wSkyColor(R) * mix(wSkyExtra.x, 1.0, 0.72) * wSkyExtra.y;
    float reflWeight = clamp(fresnel * wOptics.y, 0.0, 0.98);
    vec3 color = mix(underwater, skyRefl, reflWeight);

    float rawGlint = wGgx(N, V, wSunDir, 0.032) * 0.85 + wGgx(N, V, wSunDir, 0.095) * 0.24;
    float glint = (5.5 * rawGlint) / (5.5 + rawGlint);
    color += sunLit * wSunCol * glint;

    float foamN = 0.55 * wNoise(vWorld.xz * 3.4 + N.xz * 0.45 - windDir * (t * 0.42))
                + 0.30 * wNoise(vWorld.xz * 7.8 - N.xz * 0.30 + windDir * (t * 0.25))
                + 0.15 * wNoise(vWorld.xz * 16.5 + vec2(t * 0.15, -t * 0.11));
    float shoreBand = 1.0 - smoothstep(0.0, 0.68, depth);
    float lap = 0.5 + 0.5 * sin(depth * 14.0 - t * 2.6 + foamN * 4.4);
    float edgeKiss = 1.0 - smoothstep(0.0, 0.14, depth);
    float shoreFoam = clamp(shoreBand * smoothstep(0.30, 0.72, lap * 0.56 + foamN * 0.74) + edgeKiss * smoothstep(0.16, 0.56, foamN + 0.42), 0.0, 1.0);
    float crestFoam = smoothstep(0.28, 0.62, crest + (foamN - 0.5) * 0.38) * smoothstep(0.35, 1.35, depth) * wWave.z;
    float foamAmt = clamp((shoreFoam + crestFoam * 0.72 + rippleFoam) * wOptics.w, 0.0, 1.0);
    vec3 foamLit = vec3(0.96, 0.98, 1.0) * (sunLit * wSunCol * max(dot(N, wSunDir), 0.14) / 3.14159265 + (hemiAvg + skyIrr) / 3.14159265);
    color = mix(color, foamLit, foamAmt);

    float beerOp = 1.0 - exp(-pathLen * (0.65 / clarity));
    float physAlpha = clamp(max(max(reflWeight, foamAmt), beerOp), 0.08, 1.0);
    float alpha = mix(1.0, physAlpha, wBed.w) * shoreAlpha;

    gl_FragColor = vec4(color, 1.0);
    #include <fog_fragment>
    gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha);
  }
`;

// WHY: iOS の WebKit や 4 倍だけを持つ GPU では、下へ落とすと縁ならしが丸ごと切れるので、頼んだ数以上で一番小さい倍率 (無ければ一番大きい倍率) を選ぶ。
function msaaSamples(renderer, asked, full = false) {
  if (asked <= 1) return 0;
  const gl = renderer.getContext();
  const countsOf = (format) => Array.from(gl.getInternalformatParameter?.(gl.RENDERBUFFER, format, gl.SAMPLES) ?? []);
  const deep = countsOf(gl.DEPTH_COMPONENT24);
  const both = countsOf(full ? gl.RGBA32F : gl.RGBA16F).filter((count) => count > 1 && deep.includes(count)).sort((a, b) => a - b);
  return both.find((count) => count >= asked) ?? both.at(-1) ?? 0;
}

const CLEAR_PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWM4kWLEAAAEtQFfUv0DIgAAAABJRU5ErkJggg==";
// WHY: iOS のアプリの中の WebKit は、premultiplyAlpha が none の ImageBitmap でも透明な画素の色を捨て、切り抜きの縁が黒くなる。名前では見分けられないので 1 画素で試す。
async function bitmapsKeepColors(renderer) {
  const png = new Blob([Uint8Array.from(atob(CLEAR_PIXEL), (c) => c.charCodeAt(0))], { type: "image/png" });
  const picture = new THREE.Texture(await createImageBitmap(png, { premultiplyAlpha: "none", colorSpaceConversion: "none" }));
  picture.needsUpdate = true;
  renderer.initTexture(picture);
  const gl = renderer.getContext();
  const frame = gl.createFramebuffer();
  const color = new Uint8Array(4);
  renderer.state.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, renderer.properties.get(picture).__webglTexture, 0);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, color);
  renderer.state.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(frame);
  picture.dispose();
  return color[0] > 100;
}
function picturesByElement(parser) {
  if (parser.textureLoader.isImageBitmapLoader) {
    const { manager, crossOrigin, requestHeader } = parser.options;
    parser.textureLoader = new THREE.TextureLoader(manager).setCrossOrigin(crossOrigin).setRequestHeader(requestHeader);
  }
  return { name: "KEGA_pictures_by_element" };
}

// values: 光と空 (kizu の Look の数の列。lookOf)。
export function disposeBatchSource(batchSources, meshBatchPools, meshBatchUsed, scene, id) {
  const source = batchSources[id];
  batchSources[id] = undefined;
  if (!source) return;
  const pool = meshBatchPools.get(source);
  if (pool) {
    for (const e of pool) {
      scene.remove(e.object);
      e.object.dispose();
      e.materials?.forEach(({ material }) => material.dispose());
    }
    meshBatchPools.delete(source);
  }
  meshBatchUsed.delete(source);
}

const CROWD_WIDE = 1024;
const CROWD_PLACE = 11;
const CROWD_CAST = 4;
const CROWD_LANES = 16;
const CROWD_PICTURES = 7;
const CROWD_GAP = 0.01;
const CROWD_TINT = 8;
const CROWD_WHITE = `${0xffffff}/0/1000/1000`;
const STREAM_WIDE = 6;
const SHAPE_KEYS = 256;
const SHAPE_CROWDS = 256;
const DRESSES = 16;
const TURN_PARTS = 2 ** 16;
const TURN_ITEMS = 2 ** 20;
const TURN_TOP = 2 ** 31;
const TIE_STEPS = 2 ** -20;
const TIE_GAP = 1e-4;
const LINE_CELLS = 4096;
const LINE_SPREAD = 16;

const CROWD_READ = /* glsl */ `uniform highp sampler2D crowdData;
mat4 crowdView;
vec4 crowdAt( int at ) {
  return texelFetch( crowdData, ivec2( at & ${CROWD_WIDE - 1}, at >> ${Math.log2(CROWD_WIDE)} ), 0 );
}
mat4 crowdPlace( int at ) {
  return mat4( crowdAt( at ), crowdAt( at + 1 ), crowdAt( at + 2 ), crowdAt( at + 3 ) );
}
`;

function crowdStart(shader, head) {
  return `${CROWD_READ}${head}${shader.vertexShader.replace("void main() {", "void main() {\n  crowdLoad();")}`;
}

function crowdDepthShader(shader) {
  shader.vertexShader = crowdStart(shader, `void crowdLoad() {
  crowdView = crowdPlace( int( modelMatrix[ 0 ].y ) + gl_InstanceID * int( modelMatrix[ 0 ].z ) );
}
#define modelViewMatrix crowdView
`);
}

function crowdColorShader(shader) {
  const turned = shader.fragmentShader.includes("uniform mat3 normalMatrix;");
  const passed = turned ? "flat varying mat3 crowdTurn;\n" : "";
  shader.vertexShader = crowdStart(shader, `${passed}mat4 crowdModel;
mat3 crowdNormal;
void crowdLoad() {
  int at = int( modelMatrix[ 0 ].y ) + gl_InstanceID * ${CROWD_PLACE};
  crowdView = crowdPlace( at );
  crowdModel = crowdPlace( at + 4 );
  crowdNormal = mat3( crowdAt( at + 8 ).xyz, crowdAt( at + 9 ).xyz, crowdAt( at + 10 ).xyz );
  ${turned ? "crowdTurn = crowdNormal;" : ""}
}
#define modelMatrix crowdModel
#define modelViewMatrix crowdView
#define normalMatrix crowdNormal
`);
  shader.fragmentShader = passed + shader.fragmentShader.replace("uniform mat3 normalMatrix;", "#define normalMatrix crowdTurn");
}

function intoCrowd(material, data, change) {
  const before = material.onBeforeCompile;
  const name = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer);
    shader.uniforms.crowdData = data;
    change(shader);
  };
  material.customProgramCacheKey = () => `${name}-crowd`;
  return material;
}

function planesOf(frustum, out) {
  frustum.planes.forEach(({ normal, constant }, k) => {
    out[k * 4] = normal.x;
    out[k * 4 + 1] = normal.y;
    out[k * 4 + 2] = normal.z;
    out[k * 4 + 3] = constant;
  });
}

function ballOutside(planes, x, y, z, radius) {
  for (let k = 0; k < 24; k += 4) {
    if (planes[k] * x + planes[k + 1] * y + planes[k + 2] * z + planes[k + 3] < -radius) return true;
  }
  return false;
}

function stretchOf(p, at) {
  const a = p[at] * p[at] + p[at + 4] * p[at + 4] + p[at + 8] * p[at + 8];
  const b = p[at + 1] * p[at + 1] + p[at + 5] * p[at + 5] + p[at + 9] * p[at + 9];
  const c = p[at + 2] * p[at + 2] + p[at + 6] * p[at + 6] + p[at + 10] * p[at + 10];
  const skew = Math.abs(p[at] * p[at + 1] + p[at + 4] * p[at + 5] + p[at + 8] * p[at + 9]) +
    Math.abs(p[at] * p[at + 2] + p[at + 4] * p[at + 6] + p[at + 8] * p[at + 10]) +
    Math.abs(p[at + 1] * p[at + 2] + p[at + 5] * p[at + 6] + p[at + 9] * p[at + 10]);
  const most = Math.max(a, b, c);
  return Math.sqrt(skew < most * 1e-4 ? most * 1.0005 : a + b + c);
}

function mirrorOf(p, at) {
  return p[at] * (p[at + 5] * p[at + 10] - p[at + 6] * p[at + 9]) -
    p[at + 1] * (p[at + 4] * p[at + 10] - p[at + 6] * p[at + 8]) +
    p[at + 2] * (p[at + 4] * p[at + 9] - p[at + 5] * p[at + 8]) < 0;
}

function putRows(out, { elements: e }) {
  for (let row = 0; row < 3; row += 1) for (let k = 0; k < 4; k += 1) out[row * 4 + k] = e[row + k * 4];
  return out;
}
const rowsOf = (matrix) => putRows(new Float64Array(12), matrix);

function placeBox(out, to, p, at, box) {
  for (let k = 0; k < 3; k += 1) {
    const r = at + k * 4;
    const mid = p[r] * box[0] + p[r + 1] * box[1] + p[r + 2] * box[2] + p[r + 3];
    const half = Math.abs(p[r]) * box[3] + Math.abs(p[r + 1]) * box[4] + Math.abs(p[r + 2]) * box[5];
    out[to + k] = mid - half;
    out[to + k + 3] = mid + half;
  }
}

const middleOf = ({ min, max }) =>
  Float64Array.of((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2, (max.x - min.x) / 2, (max.y - min.y) / 2, (max.z - min.z) / 2);

function solidOf(source) {
  const whole = new THREE.Box3();
  const held = new THREE.Box3();
  const shifts = [];
  let still = true;
  source.updateMatrixWorld(true);
  const back = source.matrixWorld.clone().invert();
  source.traverseVisible((node) => {
    if (!node.isMesh) return;
    const { geometry } = node;
    if (node.isSkinnedMesh || !geometry.getAttribute("position")) {
      still = false;
      return;
    }
    if (geometry.boundingBox === null) geometry.computeBoundingBox();
    const local = back.clone().multiply(node.matrixWorld);
    whole.union(held.copy(geometry.boundingBox).applyMatrix4(local));
    const { position } = geometry.morphAttributes;
    if (!position) return;
    if (!geometry.morphTargetsRelative) still = false;
    const wide = Math.sqrt(3) * local.getMaxScaleOnAxis();
    position.forEach((shift, k) => {
      let far = 0;
      for (let v = 0; v < shift.count; v += 1) far = Math.max(far, Math.abs(shift.getX(v)), Math.abs(shift.getY(v)), Math.abs(shift.getZ(v)));
      shifts[k] = Math.max(shifts[k] ?? 0, far * wide);
    });
  });
  return { box: still && !whole.isEmpty() ? middleOf(whole) : null, shifts };
}

const solidsIn = new WeakMap();
function solidIn(geometry) {
  if (!solidsIn.has(geometry)) {
    if (geometry.boundingBox === null) geometry.computeBoundingBox();
    solidsIn.set(geometry, middleOf(geometry.boundingBox));
  }
  return solidsIn.get(geometry);
}

const turnOf = ({ object, material }) => object.userData.turn ?? material.id;
const birthOf = ({ object, id }) => object.userData.birth ?? id;
function byTurn(a, b) {
  return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || turnOf(a) - turnOf(b) || a.z - b.z || birthOf(a) - birthOf(b);
}
function byFar(a, b) {
  return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || b.z - a.z || birthOf(a) - birthOf(b);
}

function makeLine() {
  const cells = new Int32Array(LINE_CELLS);
  const first = [];
  const next = [];
  const size = [];
  const lead = [];
  const links = [];
  const passed = [];
  const wide = [];
  let boxes = new Float64Array(0);
  let ends = new Int32Array(0);
  let fine = 1;
  let filed = 0;
  let draws = 0;
  let floor = 0;
  let last = 0;
  const cellOf = (x, z) => (Math.imul(x, 73856093) ^ Math.imul(z, 19349663)) & (LINE_CELLS - 1);
  function ask(v, b) {
    if (ends[v] <= last) return;
    const a = v * 6;
    if (boxes[a] <= boxes[b + 3] && boxes[b] <= boxes[a + 3] && boxes[a + 2] <= boxes[b + 5] && boxes[b + 2] <= boxes[a + 5] &&
        boxes[a + 1] <= boxes[b + 4] && boxes[b + 1] <= boxes[a + 4]) last = ends[v];
  }
  function eachCell(b, visit) {
    const x0 = Math.floor(boxes[b] * fine);
    const x1 = Math.floor(boxes[b + 3] * fine);
    const z0 = Math.floor(boxes[b + 2] * fine);
    const z1 = Math.floor(boxes[b + 5] * fine);
    if (!((x1 - x0 + 1) * (z1 - z0 + 1) <= LINE_SPREAD)) return false;
    for (let x = x0; x <= x1; x += 1) for (let z = z0; z <= z1; z += 1) visit(cellOf(x, z));
    return true;
  }
  function file(s) {
    const put = (cell) => {
      links.push(s, cells[cell]);
      cells[cell] = links.length - 2;
    };
    if (!eachCell(s * 6, put)) wide.push(s);
  }
  function touched(s) {
    if (filed === 0) cells.fill(-1);
    while (filed < passed.length) file(passed[filed++]);
    const b = s * 6;
    last = floor;
    const walk = (cell) => {
      for (let at = cells[cell]; at >= 0; at = links[at + 1]) ask(links[at], b);
    };
    if (eachCell(b, walk)) for (const v of wide) ask(v, b);
    else for (const v of passed) ask(v, b);
    return last;
  }
  return {
    size,
    lead,
    begin(count) {
      for (const list of [first, next, size, lead, links, passed, wide]) list.length = 0;
      filed = draws = floor = 0;
      if (ends.length < count) {
        boxes = new Float64Array(count * 12);
        ends = new Int32Array(count * 2);
      }
      return boxes;
    },
    open(count) {
      let sum = 0;
      for (let b = 0; b < count * 6; b += 6) sum += Math.min(Math.max(boxes[b + 3] - boxes[b], boxes[b + 5] - boxes[b + 2]), 1000);
      fine = sum > 0 ? count / (sum * 2) : 1;
    },
    pass(s, endless) {
      ends[s] = draws;
      draws += 1;
      if (endless) floor = draws;
      else passed.push(s);
    },
    join(s, heads, slot, span, strict) {
      let bunch = strict ? -1 : heads[slot * 2];
      if (bunch >= 0 && !(span === 1 && first[bunch] === draws - 1)) {
        const from = touched(s);
        while (bunch >= 0 && first[bunch] < from) bunch = next[bunch];
      }
      if (bunch < 0) {
        bunch = first.length;
        const tail = heads[slot * 2 + 1];
        if (heads[slot * 2] < 0) heads[slot * 2] = bunch;
        else next[tail] = bunch;
        heads[slot * 2 + 1] = bunch;
        first.push(draws);
        next.push(-1);
        size.push(0);
        lead.push(s);
        draws += span;
      }
      size[bunch] += 1;
      ends[s] = first[bunch] + span - 1;
      passed.push(s);
      return bunch;
    },
  };
}

export function makeCrowds({ renderer, scene, view, copyMaterial, swayed }) {
  const root = new THREE.Group();
  root.updateMatrixWorld = () => {};
  scene.add(root);
  const depths = new THREE.Scene();
  depths.matrixWorldAutoUpdate = false;
  const room = renderer.capabilities;
  const data = { value: null };
  let texels = new Float32Array(0);
  let rows = 0;
  const kept = new Map();
  const live = [];
  const shown = [];
  const spot = new Float64Array(12);
  const world = new Float64Array(12);
  const middle = new Float64Array(3);
  const casters = new Map();
  const deeps = new Map();
  const frustum = new THREE.Frustum();
  const screen = new THREE.Matrix4();
  const planes = new Float64Array(24);
  const line = makeLine();
  const bareLine = makeLine();
  const alone = [{ list: [], count: 0 }, { list: [], count: 0 }];
  const held = new Float64Array(6);
  const placed = new Float64Array(6);
  const mixed = [];
  const strange = [];
  const units = { crowd: [], copy: [], bunch: [], start: [] };
  const bares = { part: [], copy: [], bunch: [], start: [] };
  let painted = 0;
  let queued = 0;
  let queue = new Float64Array(64);
  let seats = new Int32Array(64);
  let seated = 0;
  let sorting = 0;
  let depth = new Float64Array(0);
  let tie = new Float64Array(0);
  let order = new Int32Array(0);
  let heads = new Int32Array(0);
  let starts = new Int32Array(16);
  let lanes = 0;
  const lamps = [];

  const cutsOut = (base) => base.alphaTest > 0 && Boolean(base.map || base.alphaMap);
  const casterKey = (base) => (cutsOut(base) ? base : null);
  function casterOf(base) {
    const key = casterKey(base);
    if (!casters.has(key)) casters.set(key, intoCrowd(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), data, crowdDepthShader));
    return casters.get(key);
  }
  const deepKey = (base) => (base.userData.kegaLeaf?.cut && base.map ? base : null);
  function deepOf(base) {
    const key = deepKey(base);
    if (!deeps.has(key)) {
      const shape = key ? { map: base.map, alphaTest: base.alphaTest, side: base.side } : {};
      deeps.set(key, intoCrowd(new THREE.MeshBasicMaterial({ color: 0, colorWrite: false, ...shape }), data, crowdDepthShader));
    }
    return deeps.get(key);
  }
  function fits(node) {
    const { material, geometry } = node;
    if (node.isSkinnedMesh || node.isInstancedMesh || node.isBatchedMesh || Array.isArray(material)) return false;
    if (!material.isMeshStandardMaterial && (!material.isMeshBasicMaterial || material.userData.kegaDiorama)) return false;
    if (material.transparent || !material.depthWrite || !material.depthTest || material.wireframe || material.displacementMap) return false;
    if (node.customDepthMaterial || node.customDistanceMaterial || !geometry.getAttribute("position")) return false;
    if ((material.userData.kegaPbr || material.userData.kegaDetail) && room.maxVaryings < 16) return false;
    return Object.values(material).filter((value) => value?.isTexture).length <= CROWD_PICTURES;
  }
  function partOf(node, at, local, turn, nth, thing) {
    const { geometry } = node;
    const shape = new THREE.InstancedBufferGeometry();
    shape.index = geometry.index;
    shape.attributes = geometry.attributes;
    shape.drawRange = geometry.drawRange;
    shape.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    return { node, at, geometry, shape, material: node.material, local, turn, nth, thing, mirrored: mirrorOf(turn, 0), ball: new Float64Array(4), box: new Float64Array(6), pools: [[], []], used: [0, 0], sides: [null, null] };
  }
  const solidLoose = ({ material }) => [material].flat().some(({ transparent }) => !transparent);
  function build(source, layer, dye) {
    const parts = [];
    const trails = [];
    const rests = [];
    const nths = new Map();
    let usable = room.isWebGL2;
    source.traverse((node) => {
      if (node.isMesh) nths.set(node, nths.size);
    });
    const visit = (parent, trail, above, twin) => {
      for (const node of parent.children) {
        if (!node.visible) continue;
        if (node.matrixAutoUpdate) node.updateMatrix();
        const local = above.clone().multiply(node.matrix);
        const own = rowsOf(node.matrix);
        const plain = own.every((value, k) => value === (k % 5 === 0 ? 1 : 0));
        const path = plain ? trail : [...trail, own];
        const rest = node.isMesh && !fits(node);
        const copy = rest ? node.clone(false) : new THREE.Object3D();
        if (rest) {
          copy.userData.part = nths.get(node);
          rests.push(node);
        }
        copy.matrixAutoUpdate = false;
        copy.matrix.copy(node.matrix);
        if (node.isMesh && !rest) {
          let at = trails.findIndex((other) => other.length === path.length && other.every((step, k) => step.every((value, j) => value === path[k][j])));
          if (at < 0) at = trails.push(path) - 1;
          parts.push(partOf(node, parts.length, at, rowsOf(local), nths.get(node), loose.id));
        } else if (node.isSkinnedMesh || (!node.isMesh && node.type !== "Object3D" && !node.isGroup && !node.isBone)) usable = false;
        visit(node, path, local, copy);
        if (rest || copy.children.length > 0) twin.add(copy);
      }
    };
    const loose = new THREE.Group();
    loose.userData.thing = loose.id;
    visit(source, [], new THREE.Matrix4(), loose);
    const strict = rests.some(solidLoose);
    if (!usable || parts.length === 0 || rests.some(({ material }) => parts.some((part) => part.material === material))) return null;
    if (solidOf(source).box === null) return null;
    const shades = new Map();
    for (const part of parts) {
      if (!shades.has(part.material)) shades.set(part.material, []);
      shades.get(part.material).push(part.at);
    }
    return {
      source,
      layer,
      dye,
      parts,
      trails,
      shades: [...shades.values()],
      loose: rests.length > 0 ? loose : null,
      strict,
      cuts: parts.some(({ material }) => deepKey(material) !== null),
      top: parts[0].node.renderOrder > 0 ? TURN_TOP : 0,
      casts: parts.some(({ node }) => node.castShadow),
      tones: new Map(),
      stale: true,
      ball: new Float64Array(4),
      box: null,
      bunches: [],
      others: [],
      from: [0, 0],
      bareFrom: [0, 0],
      bare: [0, 0],
      count: 0,
      room: 0,
      place: null,
      balls: null,
      stretch: null,
      kind: null,
      tone: null,
      turn: null,
      birth: null,
      seen: null,
      keys: null,
      looks: null,
      heads: null,
    };
  }
  function measure(crowd) {
    crowd.stale = false;
    crowd.box = solidOf(crowd.source).box;
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (const { geometry, turn: t, ball, box } of crowd.parts) {
      if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
      if (geometry.boundingBox === null) geometry.computeBoundingBox();
      placeBox(box, 0, t, 0, middleOf(geometry.boundingBox));
      for (let k = 0; k < 3; k += 1) {
        const half = (box[k + 3] - box[k]) / 2;
        box[k] += half;
        box[k + 3] = half;
      }
      const { center: c, radius } = geometry.boundingSphere;
      for (let k = 0; k < 3; k += 1) ball[k] = t[k * 4] * c.x + t[k * 4 + 1] * c.y + t[k * 4 + 2] * c.z + t[k * 4 + 3];
      ball[3] = radius * stretchOf(t, 0);
      for (let k = 0; k < 3; k += 1) {
        low[k] = Math.min(low[k], ball[k] - ball[3]);
        high[k] = Math.max(high[k], ball[k] + ball[3]);
      }
    }
    const whole = crowd.ball;
    for (let k = 0; k < 3; k += 1) whole[k] = (low[k] + high[k]) / 2;
    whole[3] = 0;
    for (const { ball } of crowd.parts) whole[3] = Math.max(whole[3], Math.hypot(ball[0] - whole[0], ball[1] - whole[1], ball[2] - whole[2]) + ball[3]);
  }
  function spread(crowd) {
    if (crowd.stale) measure(crowd);
    const { count, place: p, balls, stretch, seen, turn, kind, bare } = crowd;
    const [x, y, z, radius] = crowd.ball;
    bare[0] = bare[1] = 0;
    for (let i = 0; i < count; i += 1) {
      const at = i * 12;
      const k = i * 4;
      stretch[i] = stretchOf(p, at);
      balls[k] = p[at] * x + p[at + 1] * y + p[at + 2] * z + p[at + 3];
      balls[k + 1] = p[at + 4] * x + p[at + 5] * y + p[at + 6] * z + p[at + 7];
      balls[k + 2] = p[at + 8] * x + p[at + 9] * y + p[at + 10] * z + p[at + 11];
      balls[k + 3] = radius * stretch[i] + CROWD_GAP;
      seen[i] = ballOutside(planes, balls[k], balls[k + 1], balls[k + 2], balls[k + 3]) ? 0 : 1;
      if (seen[i] && turn[i] === 0) bare[kind[i] & 1] += 1;
    }
  }
  function widen(crowd) {
    const size = Math.max(crowd.room * 2, 4);
    const grown = (Type, wide, old) => {
      const next = new Type(size * wide);
      if (old) next.set(old);
      return next;
    };
    crowd.place = grown(Float64Array, 12, crowd.place);
    crowd.balls = grown(Float64Array, 4, crowd.balls);
    crowd.stretch = grown(Float64Array, 1, crowd.stretch);
    crowd.kind = grown(Uint8Array, 1, crowd.kind);
    crowd.seen = grown(Uint8Array, 1, crowd.seen);
    crowd.tone = grown(Int32Array, 1, crowd.tone);
    crowd.turn = grown(Float64Array, 1, crowd.turn);
    crowd.birth = grown(Int32Array, 1, crowd.birth);
    crowd.heads = grown(Int32Array, 16, crowd.heads);
    crowd.looks = grown(Float32Array, crowd.parts.length * CROWD_TINT * 2, crowd.looks);
    const keys = new Int32Array(size * 4).fill(-1);
    if (crowd.keys) keys.set(crowd.keys);
    crowd.keys = keys;
    crowd.room = size;
  }
  function point({ matrixWorld: { elements } }, place, wide) {
    elements[1] = place;
    elements[2] = wide;
  }
  function stand(shape, material, run) {
    const mesh = new THREE.Mesh(shape, material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.onBeforeRender = () => {
      point(mesh, run.place, CROWD_PLACE);
      shape.instanceCount = run.count;
    };
    return mesh;
  }
  function show(mesh, flip) {
    mesh.matrixWorld.elements[0] = flip;
    mesh.visible = true;
    shown.push(mesh);
  }
  function sideOf(part, m) {
    const old = part.sides[m];
    if (old) return old;
    const whole = { place: 0, count: 0 };
    const side = { flip: part.mirrored === (m === 1) ? 1 : -1, whole, deep: stand(part.shape, deepOf(part.material), whole), head: null, laneAt: new Int32Array(CROWD_LANES), laneCount: new Int32Array(CROWD_LANES) };
    side.deep.userData.thing = part.thing;
    depths.add(side.deep);
    part.sides[m] = side;
    return side;
  }
  function makeRun({ node, shape, material, thing }, shiny) {
    const shine = shiny ? { f0: { value: 1 }, f90: { value: 1 } } : null;
    const run = { mesh: null, shine, side: null, place: 0, count: 0 };
    const mesh = stand(shape, intoCrowd(copyMaterial(material, shine), data, crowdColorShader), run);
    const place = mesh.onBeforeRender;
    mesh.onBeforeRender = (_renderer, _scene, camera, _geometry, worn) => {
      place();
      if (worn === mesh.material) return;
      renderer.renderBufferDirect(camera, null, shape, deepOf(material), mesh, null);
      shape.instanceCount = 0;
    };
    mesh.receiveShadow = node.receiveShadow;
    mesh.renderOrder = node.renderOrder;
    mesh.customDepthMaterial = casterOf(material);
    mesh.onBeforeShadow = (_renderer, _object, _camera, lamp) => {
      const lane = lamp.userData.crowdLane;
      point(mesh, run.side.laneAt[lane], CROWD_CAST);
      shape.instanceCount = run.side.laneCount[lane];
    };
    mesh.userData.thing = shiny ? -thing : thing;
    run.mesh = mesh;
    root.add(mesh);
    return run;
  }
  function runOf(crowd, part, m, shiny, tone, place, count, turn, birth) {
    const pool = part.pools[shiny];
    const k = part.used[shiny];
    part.used[shiny] = k + 1;
    const run = (pool[k] ??= makeRun(part, shiny));
    const side = sideOf(part, m);
    const { mesh } = run;
    show(mesh, side.flip);
    mesh.castShadow = part.node.castShadow && side.head === null;
    mesh.userData.turn = turn;
    mesh.userData.birth = birth;
    side.head ??= run;
    run.side = side;
    run.place = place;
    run.count = count;
    tintRun(run, crowd.looks, (tone * crowd.parts.length + part.at) * CROWD_TINT);
    return run;
  }
  function tintRun({ mesh: { material }, shine }, looks, from) {
    const { color, emissive } = material;
    color.r = looks[from];
    color.g = looks[from + 1];
    color.b = looks[from + 2];
    if (emissive) {
      emissive.r = looks[from + 4];
      emissive.g = looks[from + 5];
      emissive.b = looks[from + 6];
      material.emissiveIntensity = 1;
    }
    if (!shine) return;
    shine.f0.value = looks[from + 3];
    shine.f90.value = looks[from + 7];
  }
  function newTone({ tones, parts, dye, looks }, name, color, glow, specular, fresnel) {
    const tone = tones.size;
    tones.set(name, tone);
    dye(parts, color, glow, specular / 1000, fresnel / 1000, looks, tone * parts.length * CROWD_TINT);
    return tone;
  }
  function clearTones(crowd) {
    crowd.tones.clear();
    newTone(crowd, CROWD_WHITE, 0xffffff, 0, 1000, 1000);
  }
  function toneOf(crowd, i) {
    const { tones, tone, keys } = crowd;
    const k = i * 4;
    const name = `${keys[k]}/${keys[k + 1]}/${keys[k + 2]}/${keys[k + 3]}`;
    tone[i] = tones.get(name) ?? newTone(crowd, name, keys[k], keys[k + 1], keys[k + 2], keys[k + 3]);
  }
  function partOutside(crowd, part, i) {
    const p = crowd.place;
    const at = i * 12;
    const [x, y, z, radius] = part.ball;
    return ballOutside(
      planes,
      p[at] * x + p[at + 1] * y + p[at + 2] * z + p[at + 3],
      p[at + 4] * x + p[at + 5] * y + p[at + 6] * z + p[at + 7],
      p[at + 8] * x + p[at + 9] * y + p[at + 10] * z + p[at + 11],
      radius * crowd.stretch[i] + CROWD_GAP,
    );
  }
  function needSeats(count) {
    if (seats.length >= count) return;
    const more = new Int32Array(count * 2);
    more.set(seats);
    seats = more;
  }
  function write(at, crowd, trail, from, n, camera, whole) {
    const v = camera.matrixWorldInverse.elements;
    const v11 = v[0], v21 = v[1], v31 = v[2], v12 = v[4], v22 = v[5], v32 = v[6], v13 = v[8], v23 = v[9], v33 = v[10], v14 = v[12], v24 = v[13], v34 = v[14];
    const p = crowd.place;
    let o = at * 4;
    for (let j = 0; j < n; j += 1) {
      const i = seats[from + j] * 12;
      let w11 = p[i], w12 = p[i + 1], w13 = p[i + 2], w14 = p[i + 3];
      let w21 = p[i + 4], w22 = p[i + 5], w23 = p[i + 6], w24 = p[i + 7];
      let w31 = p[i + 8], w32 = p[i + 9], w33 = p[i + 10], w34 = p[i + 11];
      for (let s = 0; s < trail.length; s += 1) {
        const turn = trail[s];
        const a11 = w11, a12 = w12, a13 = w13, a21 = w21, a22 = w22, a23 = w23, a31 = w31, a32 = w32, a33 = w33;
        w11 = a11 * turn[0] + a12 * turn[4] + a13 * turn[8];
        w12 = a11 * turn[1] + a12 * turn[5] + a13 * turn[9];
        w13 = a11 * turn[2] + a12 * turn[6] + a13 * turn[10];
        w14 = a11 * turn[3] + a12 * turn[7] + a13 * turn[11] + w14;
        w21 = a21 * turn[0] + a22 * turn[4] + a23 * turn[8];
        w22 = a21 * turn[1] + a22 * turn[5] + a23 * turn[9];
        w23 = a21 * turn[2] + a22 * turn[6] + a23 * turn[10];
        w24 = a21 * turn[3] + a22 * turn[7] + a23 * turn[11] + w24;
        w31 = a31 * turn[0] + a32 * turn[4] + a33 * turn[8];
        w32 = a31 * turn[1] + a32 * turn[5] + a33 * turn[9];
        w33 = a31 * turn[2] + a32 * turn[6] + a33 * turn[10];
        w34 = a31 * turn[3] + a32 * turn[7] + a33 * turn[11] + w34;
      }
      const m11 = v11 * w11 + v12 * w21 + v13 * w31;
      const m12 = v11 * w12 + v12 * w22 + v13 * w32;
      const m13 = v11 * w13 + v12 * w23 + v13 * w33;
      const m21 = v21 * w11 + v22 * w21 + v23 * w31;
      const m22 = v21 * w12 + v22 * w22 + v23 * w32;
      const m23 = v21 * w13 + v22 * w23 + v23 * w33;
      const m31 = v31 * w11 + v32 * w21 + v33 * w31;
      const m32 = v31 * w12 + v32 * w22 + v33 * w32;
      const m33 = v31 * w13 + v32 * w23 + v33 * w33;
      texels[o] = m11;
      texels[o + 1] = m21;
      texels[o + 2] = m31;
      texels[o + 4] = m12;
      texels[o + 5] = m22;
      texels[o + 6] = m32;
      texels[o + 8] = m13;
      texels[o + 9] = m23;
      texels[o + 10] = m33;
      texels[o + 12] = v11 * w14 + v12 * w24 + v13 * w34 + v14;
      texels[o + 13] = v21 * w14 + v22 * w24 + v23 * w34 + v24;
      texels[o + 14] = v31 * w14 + v32 * w24 + v33 * w34 + v34;
      texels[o + 3] = texels[o + 7] = texels[o + 11] = 0;
      texels[o + 15] = 1;
      o += 16;
      if (!whole) continue;
      texels[o] = w11;
      texels[o + 1] = w21;
      texels[o + 2] = w31;
      texels[o + 4] = w12;
      texels[o + 5] = w22;
      texels[o + 6] = w32;
      texels[o + 8] = w13;
      texels[o + 9] = w23;
      texels[o + 10] = w33;
      texels[o + 12] = w14;
      texels[o + 13] = w24;
      texels[o + 14] = w34;
      texels[o + 3] = texels[o + 7] = texels[o + 11] = 0;
      texels[o + 15] = 1;
      const t11 = m33 * m22 - m32 * m23;
      const t12 = m32 * m13 - m33 * m12;
      const t13 = m23 * m12 - m22 * m13;
      const det = m11 * t11 + m21 * t12 + m31 * t13;
      const back = det === 0 ? 0 : 1 / det;
      texels[o + 16] = t11 * back;
      texels[o + 17] = t12 * back;
      texels[o + 18] = t13 * back;
      texels[o + 20] = (m31 * m23 - m33 * m21) * back;
      texels[o + 21] = (m33 * m11 - m31 * m13) * back;
      texels[o + 22] = (m21 * m13 - m23 * m11) * back;
      texels[o + 24] = (m32 * m21 - m31 * m22) * back;
      texels[o + 25] = (m31 * m12 - m32 * m11) * back;
      texels[o + 26] = (m22 * m11 - m21 * m12) * back;
      o += 28;
    }
    return o / 4;
  }
  function layPlaces(at, crowd, from, n, camera, whole, wanted) {
    const { trails, parts } = crowd;
    if (starts.length < trails.length) starts = new Int32Array(trails.length * 2);
    if (wanted === null) {
      for (let k = 0; k < trails.length; k += 1) {
        starts[k] = at;
        at = write(at, crowd, trails[k], from, n, camera, whole);
      }
      return at;
    }
    starts.fill(-1, 0, trails.length);
    for (let q = 0; q < parts.length; q += 1) {
      const k = parts[q].local;
      if (!wanted[q] || starts[k] >= 0) continue;
      starts[k] = at;
      at = write(at, crowd, trails[k], from, n, camera, whole);
    }
    return at;
  }
  let wants = new Uint8Array(16);
  function choose(crowd, n, lights) {
    const { parts } = crowd;
    if (n !== 1 || crowd.count !== 1 || parts.length === 1) return null;
    if (wants.length < parts.length) wants = new Uint8Array(parts.length * 2);
    for (let q = 0; q < parts.length; q += 1) wants[q] = (!lights || parts[q].node.castShadow) && !partOutside(crowd, parts[q], 0) ? 1 : 0;
    return wants;
  }
  function slacken(boxes, to) {
    const e = view.matrixWorldInverse.elements;
    const far = -(e[14] + Math.min(e[2] * boxes[to], e[2] * boxes[to + 3]) + Math.min(e[6] * boxes[to + 1], e[6] * boxes[to + 4]) + Math.min(e[10] * boxes[to + 2], e[10] * boxes[to + 5]));
    const gap = TIE_GAP + (far > 0 ? (far * far * TIE_STEPS) / view.near : 0);
    for (let k = 0; k < 3; k += 1) {
      boxes[to + k] -= gap;
      boxes[to + k + 3] += gap;
    }
  }
  function lineUp() {
    let most = strange.length * 2 + alone[0].count + alone[1].count;
    for (const crowd of live) most += crowd.count + crowd.shades.length * 2;
    if (queue.length < most) queue = new Float64Array(most * 2);
    const boxes = line.begin(most);
    let lowest = Infinity;
    let n = 0;
    for (const crowd of live) {
      const { count, seen, turn, top, place, box } = crowd;
      crowd.heads.fill(-1, 0, crowd.tones.size * 8);
      crowd.bunches.length = 0;
      for (let i = 0; i < count; i += 1) {
        if (!seen[i] || turn[i] === 0) continue;
        placeBox(boxes, n * 6, place, i * 12, box);
        slacken(boxes, n * 6);
        queue[n] = (turn[i] + top) * TURN_ITEMS + n;
        units.crowd[n] = crowd;
        units.copy[n] = i;
        lowest = Math.min(lowest, turn[i]);
        n += 1;
      }
    }
    painted = n;
    queued = 0;
    if (n === 0) return;
    const stop = (turn) => {
      boxes.fill(0, n * 6, n * 6 + 6);
      units.crowd[n] = null;
      queue[n] = turn * TURN_ITEMS + n;
      n += 1;
    };
    for (const { list, count } of alone) {
      for (let k = 0; k < count; k += 1) {
        const { turn, top, endless, box, sway } = list[k];
        if (turn < lowest) continue;
        if (endless) {
          stop(turn + top);
          continue;
        }
        boxes.set(box, n * 6);
        if (sway) swayed(boxes, n * 6, sway);
        slacken(boxes, n * 6);
        units.crowd[n] = list[k];
        queue[n] = (turn + top) * TURN_ITEMS + n;
        n += 1;
      }
    }
    const wall = (turn) => {
      if (turn < lowest) return;
      stop(turn);
      stop(turn + TURN_TOP);
    };
    for (const { bare, parts, shades } of live) if (bare[0] + bare[1] > 0) for (const [q] of shades) wall(parts[q].material.id);
    for (const turn of strange) wall(turn);
    line.open(n);
    let sorted = true;
    for (let j = 1; j < n && sorted; j += 1) sorted = queue[j - 1] < queue[j];
    if (!sorted) queue.subarray(0, n).sort();
    for (let j = 0; j < n; j += 1) {
      const s = queue[j] % TURN_ITEMS;
      if (s >= painted) {
        line.pass(s, units.crowd[s] === null);
        continue;
      }
      const crowd = units.crowd[s];
      const i = units.copy[s];
      const bunch = line.join(s, crowd.heads, crowd.tone[i] * 4 + crowd.kind[i], crowd.parts.length, crowd.strict);
      units.bunch[s] = bunch;
      if (line.size[bunch] === 1) crowd.bunches.push(bunch);
    }
    queued = n;
  }
  function sit() {
    let used = 0;
    for (const crowd of live) {
      for (let m = 0; m < 2; m += 1) {
        crowd.from[m] = used;
        for (const bunch of crowd.bunches) {
          if ((crowd.kind[units.copy[line.lead[bunch]]] & 1) !== m) continue;
          units.start[bunch] = used;
          used += line.size[bunch];
        }
        crowd.bareFrom[m] = used;
        used += crowd.bare[m];
      }
    }
    needSeats(used);
    for (let j = 0; j < queued; j += 1) {
      const s = queue[j] % TURN_ITEMS;
      if (s >= painted) continue;
      seats[units.start[units.bunch[s]]++] = units.copy[s];
    }
    for (const crowd of live) {
      if (crowd.bare[0] + crowd.bare[1] === 0) continue;
      const at = [...crowd.bareFrom];
      for (let i = 0; i < crowd.count; i += 1) if (crowd.seen[i] && crowd.turn[i] === 0) seats[at[crowd.kind[i] & 1]++] = i;
    }
    seated = used;
  }
  function depthOf({ trails }, part, p, at) {
    for (let k = 0; k < 12; k += 1) world[k] = p[at + k];
    for (const turn of trails[part.local]) {
      for (let r = 0; r < 12; r += 4) {
        const a = world[r];
        const b = world[r + 1];
        const c = world[r + 2];
        world[r] = a * turn[0] + b * turn[4] + c * turn[8];
        world[r + 1] = a * turn[1] + b * turn[5] + c * turn[9];
        world[r + 2] = a * turn[2] + b * turn[6] + c * turn[10];
        world[r + 3] = a * turn[3] + b * turn[7] + c * turn[11] + world[r + 3];
      }
    }
    const { x, y, z } = part.geometry.boundingSphere.center;
    for (let k = 0; k < 3; k += 1) middle[k] = world[k * 4] * x + world[k * 4 + 1] * y + world[k * 4 + 2] * z + world[k * 4 + 3];
    return depthAt(middle[0], middle[1], middle[2]);
  }
  function depthAt(x, y, z) {
    const e = screen.elements;
    const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
    return (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
  }
  const later = (one, other) => depth[one] > depth[other] || (depth[one] === depth[other] && tie[one] > tie[other]);
  function needOrder(count) {
    if (order.length >= count) return;
    depth = new Float64Array(count * 2);
    tie = new Float64Array(count * 2);
    order = new Int32Array(count * 2);
    if (queue.length < count) queue = new Float64Array(count * 2);
  }
  function sortDepths(n) {
    for (let j = 0; j < n; j += 1) queue[j] = Math.floor(Math.min(Math.max(depth[j] + 2, 0), 3.999) * 2 ** 33) * 2 ** 17 + j;
    queue.subarray(0, n).sort();
    for (let j = 0; j < n; j += 1) order[j] = queue[j] % 2 ** 17;
    for (let j = 1; j < n; j += 1) {
      const one = order[j];
      let k = j;
      for (; k > 0 && later(order[k - 1], one); k -= 1) order[k] = order[k - 1];
      order[k] = one;
    }
  }
  function sortBare(crowd, part, from, n) {
    needOrder(n);
    let sorted = true;
    for (let j = 0; j < n; j += 1) {
      const i = seats[from + j];
      depth[j] = depthOf(crowd, part, crowd.place, i * 12);
      tie[j] = crowd.birth[i];
      sorted &&= j === 0 || !later(j - 1, j);
    }
    if (sorted) return from;
    sortDepths(n);
    needSeats(seated + n);
    for (let j = 0; j < n; j += 1) seats[seated + j] = seats[from + order[j]];
    return seated;
  }
  function runBare(crowd, part, m, place, count, lead) {
    depthOf(crowd, part, crowd.place, lead * 12);
    const { mesh } = runOf(crowd, part, m, 0, 0, place, count, part.material.id, crowd.birth[lead] + part.nth / TURN_PARTS);
    for (let k = 0; k < 3; k += 1) mesh.matrixWorld.elements[12 + k] = middle[k];
  }
  const tangled = ({ bare, others }, shade) => others.length > 0 || (bare[0] > 0 && bare[1] > 0) || (shade.length > 1 && bare[0] + bare[1] > 1);
  function layBare(at, crowd, m, wanted) {
    const { parts, shades, bare, bareFrom, from } = crowd;
    for (const shade of shades) {
      if (tangled(crowd, shade)) continue;
      for (const q of shade) {
        if (wanted && !wanted[q]) continue;
        const part = parts[q];
        let place = starts[part.local] + (bareFrom[m] - from[m]) * CROWD_PLACE;
        let list = bareFrom[m];
        if (bare[m] > 1) list = sortBare(crowd, part, bareFrom[m], bare[m]);
        if (list !== bareFrom[m]) {
          place = at;
          at = write(at, crowd, crowd.trails[part.local], list, bare[m], view, true);
        }
        runBare(crowd, part, m, place, bare[m], seats[list]);
      }
    }
    return at;
  }
  function untangle(at, crowd, shade) {
    const { parts, place, others } = crowd;
    const most = (crowd.bare[0] + crowd.bare[1] + others.length) * shade.length;
    needOrder(most);
    const boxes = bareLine.begin(most);
    let n = 0;
    for (let i = 0; i < crowd.count; i += 1) {
      if (!crowd.seen[i] || crowd.turn[i] !== 0) continue;
      for (const q of shade) {
        depth[n] = depthOf(crowd, parts[q], place, i * 12);
        tie[n] = crowd.birth[i] + parts[q].nth / TURN_PARTS;
        placeBox(boxes, n * 6, place, i * 12, parts[q].box);
        slacken(boxes, n * 6);
        bares.part[n] = q;
        bares.copy[n] = i;
        n += 1;
      }
    }
    const own = n;
    for (const other of others) {
      for (const q of shade) {
        const { middle: spotted } = other;
        depth[n] = spotted ? depthAt(spotted.x, spotted.y, spotted.z) : depthOf(crowd, parts[q], other.place, 0);
        tie[n] = other.birth + parts[q].nth / TURN_PARTS;
        boxes.fill(0, n * 6, n * 6 + 6);
        n += 1;
      }
    }
    bareLine.open(n);
    sortDepths(n);
    if (heads.length < parts.length * 4) heads = new Int32Array(parts.length * 8);
    heads.fill(-1, 0, parts.length * 4);
    for (let j = 0; j < n; j += 1) {
      const s = order[j];
      if (s >= own) bareLine.pass(s, true);
      else bares.bunch[s] = bareLine.join(s, heads, bares.part[s] * 2 + (crowd.kind[bares.copy[s]] & 1), 1, false);
    }
    needSeats(seated + own);
    let used = seated;
    for (let bunch = 0; bunch < bareLine.size.length; bunch += 1) {
      bares.start[bunch] = used;
      used += bareLine.size[bunch];
    }
    for (let j = 0; j < n; j += 1) if (order[j] < own) seats[bares.start[bares.bunch[order[j]]]++] = bares.copy[order[j]];
    for (let bunch = 0; bunch < bareLine.size.length; bunch += 1) {
      const part = parts[bares.part[bareLine.lead[bunch]]];
      const count = bareLine.size[bunch];
      const from = bares.start[bunch] - count;
      runBare(crowd, part, crowd.kind[seats[from]] & 1, at, count, seats[from]);
      at = write(at, crowd, crowd.trails[part.local], from, count, view, true);
    }
    return at;
  }
  function layView(at, crowd) {
    const { parts, bunches, from, bareFrom, bare } = crowd;
    for (const { used, sides } of parts) {
      used[0] = used[1] = 0;
      for (const side of sides) if (side) side.head = null;
    }
    for (let m = 0; m < 2; m += 1) {
      const n = bareFrom[m] + bare[m] - from[m];
      if (n === 0) continue;
      if (bare[m] > 1) {
        const list = sortBare(crowd, parts[0], bareFrom[m], bare[m]);
        if (list !== bareFrom[m]) seats.copyWithin(bareFrom[m], list, list + bare[m]);
      }
      const wanted = choose(crowd, n, false);
      at = layPlaces(at, crowd, from[m], n, view, true, wanted);
      for (let q = 0; q < parts.length; q += 1) {
        if (wanted && !wanted[q]) continue;
        const { deep, whole, flip } = sideOf(parts[q], m);
        whole.place = starts[parts[q].local];
        whole.count = n;
        show(deep, flip);
      }
      for (const bunch of bunches) {
        const lead = units.copy[line.lead[bunch]];
        const kind = crowd.kind[lead];
        if ((kind & 1) !== m) continue;
        const count = line.size[bunch];
        const skip = (units.start[bunch] - count - from[m]) * CROWD_PLACE;
        for (let q = 0; q < parts.length; q += 1) {
          if (wanted && !wanted[q]) continue;
          runOf(crowd, parts[q], m, kind >> 1, crowd.tone[lead], starts[parts[q].local] + skip, count, crowd.turn[lead] + parts[q].nth / TURN_PARTS, 0);
        }
      }
      if (bare[m] > 0) at = layBare(at, crowd, m, wanted);
    }
    if (bare[0] + bare[1] > 0) for (const shade of crowd.shades) if (tangled(crowd, shade)) at = untangle(at, crowd, shade);
    return at;
  }
  function layLane(at, crowd, lane, camera) {
    const { parts, count, balls } = crowd;
    if (!crowd.casts) return at;
    needSeats(count);
    for (let m = 0; m < 2; m += 1) {
      let n = 0;
      for (let i = 0; i < count; i += 1) {
        const b = i * 4;
        if ((crowd.kind[i] & 1) !== m || ballOutside(planes, balls[b], balls[b + 1], balls[b + 2], balls[b + 3])) continue;
        seats[n] = i;
        n += 1;
      }
      if (n === 0) {
        for (const { sides } of parts) if (sides[m]) sides[m].laneCount[lane] = 0;
        continue;
      }
      const wanted = choose(crowd, n, true);
      at = layPlaces(at, crowd, 0, n, camera, false, wanted);
      for (let q = 0; q < parts.length; q += 1) {
        const casts = parts[q].node.castShadow && !(wanted && !wanted[q]);
        const side = sideOf(parts[q], m);
        side.laneCount[lane] = casts ? n : 0;
        side.laneAt[lane] = casts ? starts[parts[q].local] : 0;
        if (casts && side.head === null) runOf(crowd, parts[q], m, 0, 0, 0, 0, parts[q].material.id, 0);
      }
    }
    return at;
  }
  function gather() {
    lamps.length = 0;
    strange.length = 0;
    let odd = false;
    scene.traverseVisible((node) => {
      if (node.isLight) {
        if (!node.castShadow || !node.shadow) return;
        if (node.isPointLight) odd = true;
        if (node.shadow.autoUpdate || node.shadow.needsUpdate) lamps.push(node);
      } else if (node.material && node.userData.turn === undefined) {
        for (const material of [node.material].flat()) if (!material.transparent) strange.push(material.id);
      }
    });
    lanes = lamps.length;
    return !odd && lanes <= CROWD_LANES;
  }
  function reserve(need) {
    const wanted = Math.ceil(need / CROWD_WIDE);
    if (wanted <= rows) return;
    let size = Math.max(rows, 8);
    while (size < wanted) size *= 2;
    data.value?.dispose();
    texels = new Float32Array(size * CROWD_WIDE * 4);
    data.value = new THREE.DataTexture(texels, CROWD_WIDE, size, THREE.RGBAFormat, THREE.FloatType);
    data.value.needsUpdate = true;
    renderer.initTexture(data.value);
    rows = size;
  }
  function send(count) {
    if (count === 0) return;
    const texture = renderer.properties.get(data.value).__webglTexture;
    // WHY: context が戻った直後は GPU に表が無く、一部だけ書き替えることはできない。
    if (!texture) return renderer.initTexture(data.value);
    const gl = renderer.getContext();
    renderer.state.activeTexture(gl.TEXTURE0);
    renderer.state.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CROWD_WIDE, Math.ceil(count / CROWD_WIDE), gl.RGBA, gl.FLOAT, texels, 0);
  }
  const usable = () => live.length === 0 || gather();
  return {
    root,
    usable,
    spot,
    keys: () => [...kept.keys()],
    find: (key) => kept.get(key),
    hold(key, source, layer, dye) {
      const crowd = build(source, layer, dye);
      kept.set(key, crowd);
      if (crowd === null) return null;
      widen(crowd);
      clearTones(crowd);
      return crowd;
    },
    begin(layer) {
      let n = 0;
      for (const crowd of live) {
        if (crowd.layer === layer) crowd.count = 0;
        else live[n++] = crowd;
      }
      live.length = n;
      alone[layer].count = 0;
      if (layer === 0) return;
      for (const crowd of mixed) crowd.others.length = 0;
      mixed.length = 0;
    },
    put(crowd, turn, birth, color, glow, specular, fresnel) {
      if (crowd.count === 0) live.push(crowd);
      const i = crowd.count;
      if (i === crowd.room) widen(crowd);
      crowd.count = i + 1;
      crowd.turn[i] = turn;
      crowd.birth[i] = birth;
      const p = crowd.place;
      const at = i * 12;
      for (let k = 0; k < 12; k += 1) p[at + k] = spot[k];
      const k = i * 4;
      crowd.kind[i] = (mirrorOf(p, at) ? 1 : 0) | (specular !== 1000 || fresnel !== 1000 ? 2 : 0);
      const keys = crowd.keys;
      if (keys[k] === color && keys[k + 1] === glow && keys[k + 2] === specular && keys[k + 3] === fresnel) return;
      keys[k] = color;
      keys[k + 1] = glow;
      keys[k + 2] = specular;
      keys[k + 3] = fresnel;
      if (crowd.tones.size >= crowd.room * 2) {
        clearTones(crowd);
        for (let j = 0; j < i; j += 1) toneOf(crowd, j);
        keys.fill(-1, k + 4);
      }
      toneOf(crowd, i);
    },
    apart(layer, turn, top, sway) {
      const row = alone[layer];
      const one = (row.list[row.count++] ??= { turn: 0, top: 0, endless: true, sway: null, box: new Float64Array(6) });
      one.turn = turn;
      one.top = top ? TURN_TOP : 0;
      one.sway = sway ?? null;
      one.endless = true;
      one.box.fill(Infinity, 0, 3).fill(-Infinity, 3);
      return one;
    },
    cover(one, solid, more) {
      for (let k = 0; k < 6; k += 1) held[k] = k < 3 ? solid[k] : solid[k] + more;
      placeBox(placed, 0, spot, 0, held);
      for (let k = 0; k < 3; k += 1) {
        one.box[k] = Math.min(one.box[k], placed[k]);
        one.box[k + 3] = Math.max(one.box[k + 3], placed[k + 3]);
      }
      one.endless = false;
    },
    among(crowd, birth, middle) {
      if (crowd.others.length === 0) mixed.push(crowd);
      crowd.others.push({ birth, middle, place: spot.slice() });
    },
    fill() {
      for (const mesh of shown) mesh.visible = false;
      shown.length = 0;
      if (live.length === 0) return;
      view.updateMatrixWorld();
      let need = 0;
      for (const { count, trails, parts } of live) need += count * (trails.length * (CROWD_PLACE + CROWD_CAST * lanes) + parts.length * CROWD_PLACE);
      reserve(need);
      planesOf(frustum.setFromProjectionMatrix(screen.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse)), planes);
      for (const crowd of live) spread(crowd);
      lineUp();
      sit();
      let at = 0;
      for (const crowd of live) at = layView(at, crowd);
      for (let lane = 0; lane < lanes; lane += 1) {
        const { shadow, target } = lamps[lane];
        lamps[lane].updateWorldMatrix(true, false);
        target.updateWorldMatrix(true, false);
        if (shadow.map === null) shadow.camera.updateProjectionMatrix();
        shadow.updateMatrices(lamps[lane]);
        shadow.camera.userData.crowdLane = lane;
        planesOf(shadow.getFrustum(), planes);
        for (const crowd of live) at = layLane(at, crowd, lane, shadow.camera);
      }
      send(at);
    },
    trace(moving) {
      root.visible = moving;
      for (const material of deeps.values()) material.colorWrite = moving;
    },
    depth() {
      if (live.length === 0) return;
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(depths, view);
      renderer.autoClear = autoClear;
    },
    touch(key) {
      const crowd = kept.get(key);
      if (crowd) crowd.stale = true;
    },
    drop(key) {
      const crowd = kept.get(key);
      kept.delete(key);
      if (!crowd) return false;
      const drawn = live.includes(crowd);
      for (const list of [live, mixed]) if (list.includes(crowd)) list.splice(list.indexOf(crowd), 1);
      const stillUsed = (keyOf, own) => {
        for (const other of kept.values()) {
          if (other && other.parts.some((p) => keyOf(p.material) === own)) return true;
        }
        return false;
      };
      for (const part of crowd.parts) {
        for (const side of part.sides) if (side) depths.remove(side.deep);
        for (const { mesh } of part.pools.flat()) {
          root.remove(mesh);
          mesh.material.dispose();
        }
        for (const [made, keyOf] of [[casters, casterKey], [deeps, deepKey]]) {
          const own = keyOf(part.material);
          if (own === null || stillUsed(keyOf, own)) continue;
          made.get(own)?.dispose();
          made.delete(own);
        }
        part.shape.index = null;
        part.shape.attributes = {};
        part.shape.dispose();
      }
      return drawn;
    },
  };
}

// WHY: 灯りの無い層だけを描くと、three.js は灯りの数が変わったと見て、灯りを受ける全部の材質のプログラムを毎コマ選び直す。
class Stage extends THREE.Scene {
  add(...objects) {
    for (const object of objects) object.traverse((node) => { if (node.isLight) node.layers.enableAll(); });
    return super.add(...objects);
  }
}

const LATER = new Error("later");
const LATER_PATIENCE = 3000;
const LATER_SPAN = 4;
const REHEARSAL_SPAN = 30;

const stageOf = (from) => (from === null ? "side" : from.isScene ? from.uuid : "flat");
function formOf(target) {
  if (target === null) return "screen";
  const { format, type } = [target.texture].flat()[0];
  return `${target.samples}/${format}/${type}/${target.depthBuffer}`;
}

// WHY: 初めて使うシェーダーをその場で描くと、リンクと GPU の用意を待って画面が止まる。新しく出た物だけを外して描き続け、裏で用意し終えてから見せる。外すと前のコマより減る物は、外さずに待つ。
function makeBackstage(renderer, composer, render) {
  const straight = renderer.renderBufferDirect;
  const nowhere = new THREE.Vector4(0, 0, 0, 0);
  const unused = new WeakMap();
  const held = new Set();
  const asked = new Set();
  const missed = [];
  let programs = null;
  let trying = null;
  let noting = false;
  let hiding = false;
  let skipping = false;
  let slow = false;
  let opened = 0;
  let spent = 0;
  let queue = [];
  let warming = [];
  let drawn = [];
  let count = 0;
  let before = [];
  let left = [];
  let leftBefore = [];
  let ran = [];
  let shut = [];
  let inside = null;

  function open(program) {
    if (!unused.has(program)) return;
    program.getUniforms = unused.get(program);
    unused.delete(program);
    opened += 1;
  }
  function watch() {
    programs = renderer.info.programs;
    programs.push = (program) => {
      // WHY: 用意している間に最後の材質が捨てられると、プログラムも捨てられ、作り直すたびに待つ。
      program.usedTimes += 1;
      unused.set(program, program.getUniforms);
      program.getUniforms = () => {
        if (skipping) throw Object.assign(LATER, { program });
        open(program);
        return program.getUniforms();
      };
      return Array.prototype.push.call(programs, program);
    };
    queue = [];
  }

  function whoIs({ object, worn, material, from, target }) {
    let top = object;
    while (!top.userData.thing && top.parent && !top.parent.isScene) top = top.parent;
    const [{ uuid, userData }] = [worn].flat();
    const thing = top.userData.thing ?? (top === object ? uuid : top.uuid);
    const spot = `${stageOf(from)}/${material === worn}/${formOf(target)}`;
    return { thing, place: `${thing}/${uuid}@${spot}`, keys: [`${thing}@${spot}`, `${userData.kin ?? thing}@${spot}`] };
  }
  const named = (one) => (one.who ??= whoIs(one));
  function tally(list) {
    const sums = new Map();
    for (const one of list) for (const key of named(one).keys) sums.set(key, (sums.get(key) ?? 0) + one.copies);
    return sums;
  }
  function gone() {
    if (left.length === 0) return [];
    const [was, now, out, outBefore] = [before, drawn, left, leftBefore].map(tally);
    const less = (key) => (now.get(key) ?? 0) < (was.get(key) ?? 0) && out.get(key) > (outBefore.get(key) ?? 0);
    return left.filter(({ who }) => who.keys.some(less));
  }
  function setAside() {
    const seen = new Set(before.map((one) => named(one).thing));
    const late = composer.passes.filter((pass) => pass.enabled && !ran.includes(pass));
    for (const one of missed) {
      let entry = queue.find(({ program }) => program === one.program);
      if (!entry) queue.push((entry = { ...one, names: new Set(), at: performance.now(), ready: false }));
      const { thing, place } = named(one);
      for (const name of one.stage === "flat" ? late : [seen.has(thing) ? place : thing]) {
        entry.names.add(name);
        held.add(name);
      }
    }
  }
  function giveBack({ who: { thing, place }, pass }) {
    for (const name of [thing, place, pass]) {
      held.delete(name);
      for (const { names } of queue) names.delete(name);
    }
  }

  function choose() {
    const now = performance.now();
    const ready = (one) => (one.ready ||= one.program.isReady());
    const all = queue.every(ready);
    const wanted = queue.filter(({ names }) => [...names].some((name) => asked.has(name)));
    const first = wanted.filter((one) => (all || now - one.at > LATER_PATIENCE) && ready(one));
    return first.length > 0 ? first : all ? [...queue] : [];
  }
  const full = () => (slow ? opened > 0 : spent > LATER_SPAN);
  function outOfSight(...what) {
    const began = performance.now();
    renderer.state.scissor(nowhere);
    renderer.state.setScissorTest(true);
    try {
      straight(...what);
      return true;
    } catch (error) {
      if (error !== LATER) throw error;
      return false;
    } finally {
      renderer.state.setScissorTest(false);
      const took = performance.now() - began;
      spent += took;
      // WHY: WebKit は GPU の用意を次のシェーダーの使い始めで待たせるので、1 コマに 2 つ使うと止まる時間が足し算になる。
      slow ||= took > LATER_SPAN * 2;
    }
  }
  // WHY: 描いている絵を読む段を描くと、全部を切り落とす慣らし描きでも GPU が断る。
  function unread({ uniforms = {} }, target, draws) {
    const own = Object.values(uniforms).filter(({ value }) => value && (value === target?.texture || value === target?.depthTexture));
    const kept = own.map(({ value }) => value);
    for (const uniform of own) uniform.value = null;
    try {
      draws();
    } finally {
      own.forEach((uniform, k) => (uniform.value = kept[k]));
    }
  }
  function warm(camera, from) {
    const stage = stageOf(from);
    const target = renderer.getRenderTarget();
    const form = formOf(target);
    for (const one of warming) {
      if (one.stage !== stage || one.form !== form || full()) continue;
      const { program, geometry, material, object, side, copies, start, length } = one;
      const { drawRange } = geometry;
      const kept = { side: material.side, shapes: geometry.instanceCount, objects: object.count, start: drawRange.start, count: drawRange.count };
      const turned = material.transparent && side !== material.side;
      open(program);
      if (turned) Object.assign(material, { side, needsUpdate: true });
      if (geometry.isInstancedBufferGeometry) geometry.instanceCount = copies;
      if (object.isInstancedMesh) object.count = copies;
      Object.assign(drawRange, { start, count: length });
      try {
        unread(material, target, () => outOfSight(camera, one.from, geometry, material, object, one.group));
      } finally {
        if (turned) Object.assign(material, { side: kept.side, needsUpdate: true });
        if (geometry.isInstancedBufferGeometry) geometry.instanceCount = kept.shapes;
        if (object.isInstancedMesh) object.count = kept.objects;
        Object.assign(drawRange, { start: kept.start, count: kept.count });
      }
    }
    warming = warming.filter(({ program }) => unused.has(program));
  }

  // WHY: 縁ならしの倍率の違う絵へ描く段は、ほかの段に混ぜて慣らしても GPU の用意が別になるので、自分の描き先で慣らす。
  function warmApart() {
    const { autoClear } = renderer;
    renderer.autoClear = false;
    for (const { stage, target, object, material, camera } of warming) {
      if (stage !== "flat" || full()) continue;
      const worn = object.material;
      object.material = material;
      trying = { until: Infinity, left: 0 };
      renderer.setRenderTarget(target);
      try {
        unread(material, target, () => renderer.render(object, camera));
      } finally {
        trying = null;
        object.material = worn;
        renderer.setRenderTarget(null);
      }
    }
    renderer.autoClear = autoClear;
    warming = warming.filter(({ program }) => unused.has(program));
  }

  function tryOut(camera, from, geometry, material, object, group) {
    const empty = object.isInstancedMesh && object.count === 0 && object.instanceMatrix.count > 0;
    skipping = opened > 0 && performance.now() > trying.until;
    if (empty) object.count = 1;
    if (!outOfSight(camera, from, geometry, material, object, group)) trying.left += 1;
    if (empty) object.count = 0;
  }
  const copiesIn = (geometry, object) => (object.isInstancedMesh ? object.count : geometry.isInstancedBufferGeometry ? geometry.instanceCount : 1);
  renderer.renderBufferDirect = (camera, from, geometry, material, object, group) => {
    if (trying) {
      tryOut(camera, from, geometry, material, object, group);
      return;
    }
    if (!noting) {
      straight(camera, from, geometry, material, object, group);
      return;
    }
    const flat = from !== null && !from.isScene;
    if (warming.length > 0 && !full()) warm(camera, from);
    const copies = copiesIn(geometry, object);
    if (copies === 0) return;
    const worn = object.material;
    const target = renderer.getRenderTarget();
    let who = null;
    if (hiding && held.size > 0 && !flat) {
      who = whoIs({ object, worn, material, from, target });
      const name = inside ?? [who.thing, who.place].find((one) => held.has(one));
      if (name !== undefined) {
        asked.add(name);
        left.push({ who, copies, pass: inside });
        return;
      }
    }
    if (inside) return;
    try {
      straight(camera, from, geometry, material, object, group);
    } catch (error) {
      if (error !== LATER) throw error;
      const { start, count: length } = geometry.drawRange;
      missed.push({
        program: error.program, stage: stageOf(from), form: formOf(target), camera, from, target, geometry, material, worn, object, group,
        side: material.side, copies, start, length, who,
      });
      return;
    }
    if (flat) return;
    const one = (drawn[count] ??= { object: null, worn: null, material: null, from: null, target: null, copies: 0, who: null });
    one.object = object;
    one.worn = worn;
    one.material = material;
    one.from = from;
    one.target = target;
    one.copies = copies;
    one.who = who;
    count += 1;
  };

  function draw() {
    count = missed.length = left.length = 0;
    asked.clear();
    shut = hiding ? composer.passes.filter((pass) => pass.enabled && held.has(pass)) : [];
    for (const pass of shut) {
      pass.enabled = false;
      asked.add(pass);
    }
    try {
      render();
      for (inside of shut) if (inside.target) inside.render(renderer, inside.target, composer.readBuffer);
    } finally {
      if (inside) renderer.setRenderTarget(null);
      inside = null;
      for (const pass of shut) pass.enabled = true;
      if (drawn.length > count) drawn.length = count;
    }
  }
  function rehearse() {
    opened = 0;
    trying = { until: document.hidden ? Infinity : performance.now() + REHEARSAL_SPAN, left: 0 };
    try {
      render();
      return trying.left === 0 ? 0 : programs.filter((program) => unused.has(program)).length;
    } finally {
      trying = null;
      skipping = false;
    }
  }
  function show(live) {
    const again = programs !== renderer.info.programs;
    if (again) watch();
    queue = queue.filter(({ program }) => unused.has(program));
    held.clear();
    for (const { names } of queue) for (const name of names) held.add(name);
    noting = true;
    hiding = skipping = live && !again;
    warming = hiding ? choose() : [];
    opened = spent = 0;
    try {
      draw();
      if (missed.length > 0) {
        setAside();
        draw();
      }
      const lost = gone();
      if (missed.length > 0 || lost.length > 0) {
        lost.forEach(giveBack);
        skipping = false;
        draw();
      }
    } finally {
      noting = hiding = skipping = false;
    }
    warmApart();
    if (!full()) for (const { program } of warming) open(program);
    warming = [];
    [before, drawn] = [drawn, before];
    [leftBefore, left] = [left, leftBefore];
    ran = composer.passes.filter((pass) => pass.enabled && !shut.includes(pass));
    return asked.size === 0;
  }
  watch();
  return { rehearse, show };
}

export function createLook(canvasHost, materials = {}, values) {
  const spec = lookOf(values);
  const shade = spec.shade;
  const renderer = new THREE.WebGLRenderer({ depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  if (GAME_SURFACE || GAME_POST) {
    renderer.debug.onShaderError = (gl, program, vert, frag) => {
      const source = gl.getShaderSource(frag);
      const kind = source.includes("gameSurface(") ? "surface" : "post";
      const log = gl.getShaderInfoLog(frag).replace(/(ERROR: )(\d+):/g, `$1shaders/$2.${kind}:`);
      throw new Error([gl.getProgramInfoLog(program), gl.getShaderInfoLog(vert), log].filter(Boolean).join("\n"));
    };
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = spec.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = spec.physical ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  canvasHost.prepend(renderer.domElement);

  renderer.setOpaqueSort(byTurn);
  renderer.setTransparentSort(byFar);

  const scene = new Stage();
  const view = new THREE.PerspectiveCamera(55, 16 / 9, spec.clipNear, spec.clipFar);

  // 空。夕方前の低めの太陽で、影を長く、色を暖かくする。映り込み用の環境マップも同じ空から作る。
  const sun = sunWay(new THREE.Vector3(), spec.sun.elevation, spec.sun.azimuth);
  const sunUnit = sun.clone().normalize();
  const sunShared = sunUniforms();
  let sunMoved = false;
  let envMoved = false;
  let sunLeft = 1;
  mirrorReflect = null;
  THREE.ShaderChunk.envmap_physical_pars_fragment = ENVMAP_PARS;
  THREE.ShaderChunk.lights_fragment_maps = skyLightChunk(spec.skyAmbient, spec.skyReflect, spec.skyFill);
  if (byWhite(spec)) THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace("\tcolor = ACESOutputMat * color;\n\treturn saturate( color );", `\tcolor = ACESOutputMat * color;\n\treturn saturate( color${byWhite(spec)} );`);
  const useSkyProbe = spec.skyFill || spec.shade || spec.heightFalloff > 0 || spec.mie > 0;
  skyFillChunks(useSkyProbe);
  godotShadeChunks(spec, sun);
  forestChunks(spec);
  physicalChunks(spec, sun);
  const byDepth = sunByDepth(spec) && comparesDepth(renderer);
  if (byDepth) sunDepthChunks();
  // 直線の霞と指数の霞は色を共有し、フレームごとの濃さ (kizu の set_fog_density) で scene.fog を差し替える。
  const linearFog = new THREE.Fog(spec.fog.color, spec.fog.near, spec.fog.far);
  const expFog = new THREE.FogExp2(spec.fog.color, spec.fog.density);
  expFog.color = linearFog.color;
  scene.fog = spec.fog.density > 0 ? expFog : linearFog;
  const sunSky = (color, power) => (spec.procedural ? sunSkyColor(color, power) : [0, 0, 0]);
  const procedural = spec.procedural ? { ...spec.procedural, sunSky: sunSky(spec.sun.color, spec.sun.intensity) } : null;
  const sky = makeSky(sun, spec.sky, { color: scene.fog.color, amount: spec.fog.sky }, procedural);
  scene.add(sky);
  const skyProbe = new THREE.LightProbe();
  if (spec.skyFill) setSkyFill(skyProbe, spec.skyFill, spec.sky.zenith, spec.sky.horizon, spec.sky.ground, spec.skyLight);
  if (spec.shade) setGodotSky(skyProbe, spec.sky.zenith, spec.sky.horizon, spec.exposure, sunSky(spec.sun.color, spec.sun.intensity));
  skyProbe.sh.coefficients[4].y = linearFog.near;
  if (useSkyProbe) scene.add(skyProbe);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  const envSun = sun.clone();
  const lookSky = dimmedSky(spec.sky, spec.skyLight);
  const envSky = makeSky(envSun, lookSky);
  skyScene.add(envSky);
  const bakeLook = () => {
    sunWay(envSun, spec.sun.elevation, spec.sun.azimuth);
    envSky.material.uniforms.zenith.value.set(...lookSky.zenith);
    envSky.material.uniforms.horizon.value.set(...lookSky.horizon);
    return pmrem.fromScene(skyScene, 0.02).texture;
  };
  let lookEnvironment = bakeLook();
  scene.environment = lookEnvironment;
  let mirror = null;
  let mirrorImage = null;
  const mirrorSky = spec.reflect !== null && spec.skyFill === null && spec.reflect.share < 1;
  // set_sky の空から作った映り込みの環境マップ (色を SKY_STEP に丸めた鍵ごと。古い物から捨てる)。
  // set_sun を呼ぶコマは、向き (Look からの差を SUN_STEP に丸めた数) ごとに空の色を抜いた物を作り、色は skyBlend が足す。
  const skyMaps = new Map();
  let skyKey = "";
  let skyBlend = null;
  let skyWorn = lookEnvironment;
  const bakeSky = (key, zenith, horizon) => {
    if (!skyMaps.has(key)) {
      sunWay(envSun, envElevation, envAzimuth);
      envSky.material.uniforms.zenith.value.set(...zenith);
      envSky.material.uniforms.horizon.value.set(...horizon);
      skyMaps.set(key, pmrem.fromScene(skyScene, 0.02));
      if (skyMaps.size > SKY_MAPS) {
        const [oldest, target] = skyMaps.entries().next().value;
        target.dispose();
        skyMaps.delete(oldest);
      }
    }
    return skyMaps.get(key).texture;
  };
  const bakeWeights = () => {
    const none = [0, 0, 0];
    const bare = new THREE.Scene();
    bare.add(makeSky(envSun, { ...spec.sky, zenith: [1, 0, 0], horizon: [0, 1, 0], ground: none, glow: none, clouds: { ...spec.sky.clouds, color: none, shade: none } }));
    return pmrem.fromScene(bare, 0.02).texture;
  };
  let sunKey = "";
  let envElevation = spec.sun.elevation;
  let envAzimuth = spec.sun.azimuth;
  const mirrorTurn = (azimuth) => spec.reflect.turn + (azimuth - spec.sun.azimuth) / 360;
  // WHY: 焼いた環境マップは GPU にだけ在り、three.js は context が戻っても作り直さない (空のままだと金属が黒くなる)。
  renderer.domElement.addEventListener("webglcontextrestored", ({ target }) => {
    // WHY: Chrome は GPU が落ちて戻ると、canvas の幅を入れ直すまで、この画面を写した絵 (add_view・画像の保存) を空のまま返す。
    target.width = target.width;
    skyMaps.clear();
    skyBlend = null;
    skyKey = null;
    skyWorn = lookEnvironment = bakeLook();
    if (mirror) mirror = makeMirror(renderer, spec, mirror.image, mirrorSky ? skyWorn : null, mirrorTurn(spec.sun.azimuth));
    scene.environment = mirror ? mirror.texture : skyWorn;
  });

  const hemisphere = new THREE.HemisphereLight(spec.ambient.sky, spec.ambient.ground, spec.ambient.intensity);
  scene.add(hemisphere);
  const light = new THREE.DirectionalLight(spec.sun.color, spec.sun.intensity);
  light.castShadow = true;
  light.shadow.mapSize.set(spec.shadow.size, spec.shadow.size);
  light.shadow.bias = spec.physical ? -0.00018 : -0.0004;
  light.shadow.normalBias = 0.03;
  const reach = spec.shadow.range;
  Object.assign(light.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: spec.shadow.far });
  scene.add(light, light.target);
  const shadowRight = new THREE.Vector3();
  const shadowUp = new THREE.Vector3();
  function turnShadow() {
    shadowRight.set(sun.z, 0, -sun.x);
    if (shadowRight.lengthSq() < 1e-10) shadowRight.set(1, 0, 0);
    else shadowRight.normalize();
    shadowUp.crossVectors(sun, shadowRight).normalize();
  }
  turnShadow();
  const texel = (reach * 2) / spec.shadow.size;
  const unlitCaster = (size, wide, deep, lift) => {
    const caster = new THREE.DirectionalLight(0x000000, 0);
    caster.castShadow = true;
    caster.shadow.mapSize.set(size, size);
    caster.shadow.bias = 0;
    caster.shadow.normalBias = lift;
    Object.assign(caster.shadow.camera, { left: -wide, right: wide, top: wide, bottom: -wide, near: deep[0], far: deep[1] });
    scene.add(caster, caster.target);
    return caster;
  };
  const nearLight = spec.near > 0 ? unlitCaster(spec.shadow.size, spec.near, [1, spec.shadow.far], 0.012) : null;
  const canopyLight = spec.canopy > 0 ? unlitCaster(CANOPY_SIZE, spec.canopyRange, [0, 240], 0) : null;
  if (canopyLight) canopyLight.shadow.camera.up.set(0, 0, -1);
  const outer = spec.shadow.outer;
  const halfDepth = Math.max(2 * outer, 120, spec.shadow.far - 119);
  const farLight = outer > 0 && outer > reach ? new THREE.DirectionalLight(0xffffff, 0) : null;
  if (farLight) {
    const pixels = spec.shadow.outerSize;
    farLight.castShadow = true;
    farLight.shadow.mapSize.set(pixels, pixels);
    farLight.shadow.bias = -1.32 * outer / (pixels * halfDepth);
    farLight.shadow.normalBias = 1.27 * (2 * outer / pixels);
    Object.assign(farLight.shadow.camera, {
      left: -outer, right: outer, top: outer, bottom: -outer, near: 1, far: 2 * halfDepth + 1,
    });
    scene.add(farLight, farLight.target);
  }
  if (byDepth) shareSunDepth(farLight ? [light, farLight] : [light]);

  function followShadow(source, x, y, z, texel, distance) {
    const along = Math.round((x * shadowRight.x + z * shadowRight.z) / texel) * texel;
    const up = Math.round((x * shadowUp.x + y * shadowUp.y + z * shadowUp.z) / texel) * texel;
    const depth = x * sun.x + y * sun.y + z * sun.z;
    const fx = shadowRight.x * along + shadowUp.x * up + sun.x * depth;
    const fy = shadowUp.y * up + sun.y * depth;
    const fz = shadowRight.z * along + shadowUp.z * up + sun.z * depth;
    source.target.position.set(fx, fy, fz);
    source.position.copy(source.target.position).addScaledVector(sun, distance);
  }

  const eyeFront = new THREE.Vector3();
  const nearMiddle = new THREE.Vector3();
  function followNear(x, y, z) {
    if (canopyLight) {
      const step = (spec.canopyRange * 2) / CANOPY_SIZE;
      const cx = Math.floor(view.position.x / step) * step;
      const cz = Math.floor(view.position.z / step) * step;
      canopyLight.position.set(cx, view.position.y + 120, cz);
      canopyLight.target.position.set(cx, view.position.y, cz);
    }
    if (!nearLight) return;
    const step = (spec.near * 2) / spec.shadow.size;
    const gap = Math.hypot(x - view.position.x, y - view.position.y, z - view.position.z);
    view.getWorldDirection(eyeFront);
    nearMiddle.copy(view.position).addScaledVector(eyeFront, Math.max(gap, spec.near * 0.7));
    for (const axis of [shadowRight, shadowUp]) {
      const along = nearMiddle.dot(axis);
      nearMiddle.addScaledVector(axis, Math.floor(along / step) * step - along);
    }
    nearLight.target.position.copy(nearMiddle);
    nearLight.position.copy(nearMiddle).addScaledVector(sun, Math.max(spec.shadow.far * 0.5, 1));
  }

  const specs = { ...engineMaterials(), ...materials };
  const steady = ({ onBeforeCompile: change, displacementMap }) => !displacementMap && (change === THREE.Material.prototype.onBeforeCompile || change.steady === true);
  const steadies = new Set(Object.keys(specs).map(Number).filter((kind) => steady(specs[kind].material)));
  const list = [];
  const meshes = [];
  const boxCaster = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const batchCaster = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const morphCasters = new ByShape(() => new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  const casterFor = ({ alphaTest, displacementMap }, caster) => (alphaTest > 0 || displacementMap ? undefined : caster);
  for (const [id, spec] of Object.entries(specs)) {
    const kind = Number(id);
    list[kind] = spec.material;
    spec.material.userData.kin = `box${kind}`;
    if (spec.batched === false) continue;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), spec.material, CAPACITY);
    mesh.castShadow = spec.casts === true;
    mesh.receiveShadow = spec.receives !== false;
    mesh.customDepthMaterial = casterFor(spec.material, boxCaster);
    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);
    meshes[kind] = mesh;
  }

  function ensureBoxCapacity(kind, needed) {
    const old = meshes[kind];
    if (!old || needed <= old.instanceMatrix.count) return old;
    let nextCap = old.instanceMatrix.count;
    while (nextCap < needed) nextCap *= 2;
    const next = new THREE.InstancedMesh(old.geometry, old.material, nextCap);
    next.castShadow = old.castShadow;
    next.receiveShadow = old.receiveShadow;
    next.customDepthMaterial = old.customDepthMaterial;
    next.frustumCulled = false;
    next.count = old.count;
    if (old.count > 0) {
      next.instanceMatrix.array.set(old.instanceMatrix.array.subarray(0, old.count * 16));
      if (old.instanceColor) {
        const nextColor = new THREE.InstancedBufferAttribute(new Float32Array(nextCap * 3), 3);
        nextColor.array.set(old.instanceColor.array.subarray(0, old.count * 3));
        next.instanceColor = nextColor;
      }
    }
    scene.remove(old);
    old.dispose();
    scene.add(next);
    meshes[kind] = next;
    return next;
  }

  // 縁のギザギザをならす: 途中の描画先を Look の msaa 倍の MSAA にする (renderer の antialias は途中の描画先には効かない)。
  // WHY: Compatibility は 3D の光の強さを 10 bit に丸めて使うので、半精度の小数で持つと丸めの境目の値が 1 つずれる (32 bit で持つ)。
  const strong = spec.compat ? THREE.FloatType : THREE.HalfFloatType;
  const opticsPass = new OpticsPass(scene, view, sunUnit);
  const samples = msaaSamples(renderer, spec.msaa, spec.compat);
  const addScale = !spec.compat ? 0 : spec.glow.mode > 0 && spec.glow.intensity > 0 ? 0.25 : compatAdjusts(spec) ? 1 : 0;
  const stage = new THREE.WebGLRenderTarget(1, 1, { type: strong, samples, depthTexture: addScale > 0 ? new THREE.DepthTexture(1, 1) : null });
  const behindPass = new BehindPass(scene, view, opticsPass.depth, stage);
  const composer = new Composer(renderer, stage, addScale > 0);
  composer.addPass(new RenderPass(scene, view));
  const addCodes = new AddCodesPass(scene, view, addScale, samples);
  if (addScale > 0) composer.addPass(addCodes);
  if (spec.occlusion) composer.addPass(new OcclusionPass(scene, view, spec.occlusion, opticsPass));
  composer.addPass(behindPass);
  if (spec.compat) {
    if (edged(spec.finish)) composer.addPass(finishPass(spec.finish));
    composer.addPass(new CompatPass(spec, addCodes));
  }
  const soft = !spec.compat && spec.glow.mode > 0;
  const godot = soft && spec.glow.style === 1 ? new GodotGlowPass(spec.glow, spec.white > 0 ? spec.white * 0.6 * 1.8 : 1) : null;
  const bloom = spec.compat || godot ? null : new BloomPass(new THREE.Vector2(1, 1), soft ? spec.glow.intensity : spec.bloom.strength, spec.bloom.radius, spec.bloom.threshold);
  if (bloom && soft) softGlow(bloom, spec.glow);
  else if (bloom) mendGlow(bloom, spec.glow.cap);
  if (!spec.compat) {
    composer.addPass(godot ?? bloom);
    composer.addPass(outputPass(spec.finish, soft ? null : bloom.glow));
  }
  if (godot && spec.glow.mode === 1) composer.addPass(new GodotGlowOverPass(godot, byWhite(spec)));
  else if (soft && !godot) composer.addPass(new GlowOverPass(bloom, spec.glow.mode, byWhite(spec)));
  let opticsBaseActive = false;
  let opticsBaseDepth = false;
  let swActive = false;
  let swDepthNeeded = false;
  let filmActive = false;
  let filmDepth = false;
  function syncOpticsPass() {
    opticsPass.enabled = opticsBaseActive || swActive || filmActive;
    opticsPass.depthNeeded = opticsBaseDepth || swDepthNeeded || filmDepth;
  }
  composer.addPass(opticsPass);
  const gamePasses = [];
  let activePasses = 0;
  let gameInputs = 0;
  let beforeLens = 0;
  function setPasses(rows) {
    if (!activePasses && !rows.length) return;
    let before = 0;
    while (before < rows.length && rows[before][0] < 0) ++before;
    const reorder = activePasses !== rows.length || before !== beforeLens;
    if (reorder) {
      for (let i = 0; i < activePasses; ++i) composer.removePass(gamePasses[i]);
      beforeLens = before;
    }
    activePasses = rows.length;
    gameInputs = 0;
    rows.forEach(([id, ...params], index) => {
      gameInputs |= params[4];
      const pass = gamePasses[index] ??= gamePass(opticsPass);
      pass.uniforms.shaderId.value = Math.abs(id);
      pass.uniforms.gameParams.value.fromArray(params).multiplyScalar(M);
      if (!reorder) return;
      if (id < 0) composer.insertPass(pass, composer.passes.indexOf(opticsPass));
      else composer.addPass(pass);
    });
  }

  const dioramaShared = {
    kegaOptContact: { value: new THREE.Vector4(0, 0.45, 0, 0) },
    kegaContactCount: { value: 0 },
    kegaContactPos: { value: Array.from({ length: 32 }, () => new THREE.Vector4()) },
    kegaContactMeta: { value: Array.from({ length: 32 }, () => new THREE.Vector4()) },
    kegaResA: { value: new THREE.Vector4(0, 0, 0, 0) },
    kegaResB: { value: new THREE.Vector4(0, 0.6, 0.25, 2.2) },
    kegaResC: { value: new THREE.Vector4(1, 0, 0, 0) },
    kegaSunDir: { value: sunUnit },
    kegaSunColor: { value: new THREE.Vector3().set(...puffRgb(spec.sun.color)).multiplyScalar(spec.sun.intensity) },
  };
  let dioramaActive = false;
  let lightBreath = 1;
  function makeDiorama(material, baseCoat = null, baseSub = null) {
    return {
      shared: dioramaShared,
      coat: { value: baseCoat ? baseCoat.clone() : new THREE.Vector4(0, 0.08, 0, 0) },
      subColor: { value: baseSub ? baseSub.clone() : new THREE.Vector3(1.0, 0.31, 0.11) },
      sway: { value: new THREE.Vector3(0, 0, 0) },
      lit: Boolean(material.isMeshStandardMaterial || material.isMeshPhysicalMaterial),
    };
  }
  function ensureDiorama(material, specular = null) {
    if (material.userData.kegaDiorama) return material.userData.kegaDiorama;
    const d = makeDiorama(material);
    material.userData.kegaDiorama = d;
    if (specular) withSpecular(material, specular);
    else {
      withCode(material);
      material.needsUpdate = true;
    }
    return d;
  }
  function activateDiorama() {
    if (dioramaActive) return;
    dioramaActive = true;
    for (const id of [PLAIN, METAL, GLASS]) {
      if (list[id]) ensureDiorama(list[id]);
    }
    for (const mesh of extras) {
      if (mesh) ensureDiorama(mesh.material, mesh.userData.specular);
    }
    for (const pool of [...copies.pools, ...looseCopies.pools]) {
      if (!pool) continue;
      for (const copy of pool) {
        if (!copy) continue;
        copy.object.traverse((node) => {
          if (node.isMesh && !node.material.userData.kegaDiorama) ensureDiorama(node.material, copy.specular);
        });
      }
    }
    for (const tpl of templates) {
      if (!tpl) continue;
      tpl.traverse((node) => {
        if (node.isMesh && !node.material.userData.kegaDiorama) ensureDiorama(node.material);
      });
    }
    for (const key of crowds.keys()) {
      dropCrowd(key);
      if (key < SHAPE_KEYS) holdMesh(key);
    }
    shapeBases.clear();
    shapeCrowds = 0;
    relay = true;
  }
  function applyCoatUniform(diorama, coat, baseCoat, baseSub) {
    if (coat) {
      diorama.coat.value.set(coat.clearcoat * M, Math.max(coat.rough * M, 0.04), coat.subsurface * M, 0);
      const rgb = puffRgb(coat.color);
      diorama.subColor.value.set(rgb[0], rgb[1], rgb[2]);
    } else if (baseCoat) {
      diorama.coat.value.copy(baseCoat);
      diorama.subColor.value.copy(baseSub);
    } else {
      diorama.coat.value.set(0, 0.08, 0, 0);
    }
  }
  function applySwayUniform(diorama, sway) {
    if (sway) diorama.sway.value.set(sway.sway * M, sway.pulse * M, sway.anchor * M);
    else diorama.sway.value.set(0, 0, 0);
  }
  function swayed(boxes, at, { sway, anchor }) {
    const { kegaResA: { value: a }, kegaResB: { value: b }, kegaResC: { value: c } } = dioramaShared;
    const high = boxes[at + 4] - anchor * M;
    if (c.z < 0.5 || high <= 0) return;
    const bend = Math.abs(sway * M * c.x) * high * Math.min(high * 0.55 + 0.45, 1.8);
    const gust = bend * Math.abs(1 + 0.45 * a.z + 0.25 * a.w);
    const x = (Math.abs(b.y) * 0.35 + 0.65) * gust;
    const z = (Math.abs(b.z) * 0.35 + 0.45) * gust;
    boxes[at] -= x;
    boxes[at + 1] -= 0.12 * bend;
    boxes[at + 2] -= z;
    boxes[at + 3] += x;
    boxes[at + 5] += z;
  }

  // 解析ボリューム光シャフト (add_shaft)。最大 24 本の円柱ビルボードクワッド。
  const MAX_SHAFTS = 24;
  const shaftGeometry = new THREE.InstancedBufferGeometry();
  shaftGeometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  for (const name of ["sa", "sb", "sc", "sd"]) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHAFTS * 4), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    shaftGeometry.setAttribute(name, attr);
  }
  shaftGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const shaftMaterial = new THREE.ShaderMaterial({
    uniforms: { kegaResA: dioramaShared.kegaResA, kegaResC: dioramaShared.kegaResC },
    vertexShader: SHAFT_VERTEX,
    fragmentShader: SHAFT_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const shaftMesh = new THREE.Mesh(shaftGeometry, shaftMaterial);
  shaftMesh.frustumCulled = false;
  shaftMesh.renderOrder = 95000;
  shaftMesh.visible = false;
  scene.add(shaftMesh);

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  const scale = new THREE.Vector3();
  const color = new THREE.Color();

  // 玉・円柱・輪・透ける形は Mesh を使い回す (数は少ない)。輪の穴の大きさごとに形を作って覚えておく。
  const ball = new THREE.SphereGeometry(0.5, 16, 12);
  const cylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 18).rotateZ(Math.PI / 2);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const rings = new Map();
  function ringOf(inner) {
    const key = Math.round(inner * 100);
    if (!rings.has(key)) rings.set(key, new THREE.RingGeometry(Math.max(key / 200, 0.001), 0.5, 48).rotateX(-Math.PI / 2));
    return rings.get(key);
  }
  const extras = [];
  const nextTurn = () => new THREE.Material().id;
  const nextBirth = () => new THREE.Object3D().id;
  const shapeTurns = [];
  const shapeLooks = [];
  const shapeBirths = [];
  function shapeTurn(k, kind, shiny, dressed) {
    const look = kind * 4 + (shiny ? 2 : 0) + (dressed ? 1 : 0);
    if (shapeLooks[k] !== look) {
      shapeLooks[k] = look;
      shapeTurns[k] = nextTurn();
    }
    return shapeTurns[k];
  }
  // 模様の付いた材質は、模様ごと写す (clone は onBeforeCompile を写さない)。
  function copyOf(material) {
    const copy = material.clone();
    copy.onBeforeCompile = material.onBeforeCompile;
    copy.customProgramCacheKey = material.customProgramCacheKey;
    return copy;
  }
  // surface: kizu の set_shape_roughness・set_shape_specular・set_shape_fresnel の値 (無ければ材質のまま)。
  // 鏡面反射を変える形だけ shader を差し替えた材質にする (既定の 1 で絵が変わらないように)。
  // 材質のままの値だけの指定は、指定しないのと同じに扱う (箱はまとめて描くまま)。
  function surfaceOf(b) {
    const s = b.surface;
    if (s === undefined || !list[b.material]) return undefined;
    const rough = s.rough < 0 || s.rough === Math.round(list[b.material].roughness * 1000);
    return rough && s.specular === 1000 && s.fresnel === 1000 ? undefined : s;
  }
  function extra(k, kind, surface, coat, sway) {
    let mesh = extras[k];
    if (!mesh) {
      mesh = new THREE.Mesh(box, copyOf(list[kind]));
      mesh.frustumCulled = false;
      scene.add(mesh);
      extras[k] = mesh;
    }
    const shiny = surface !== undefined && (surface.specular !== 1000 || surface.fresnel !== 1000);
    const needsDiorama = dioramaActive || coat !== undefined || sway !== undefined;
    if (mesh.userData.kind !== kind || Boolean(mesh.userData.specular) !== shiny || Boolean(mesh.userData.diorama) !== needsDiorama) {
      mesh.material.dispose();
      mesh.material = copyOf(list[kind]);
      mesh.renderOrder = specs[kind].top ? 10 : 0;
      mesh.userData.kind = kind;
      mesh.userData.specular = null;
      mesh.userData.diorama = null;
      if (needsDiorama) {
        mesh.userData.diorama = makeDiorama(mesh.material);
        mesh.material.userData.kegaDiorama = mesh.userData.diorama;
      }
      if (shiny) {
        mesh.userData.specular = { f0: { value: 1 }, f90: { value: 1 } };
        withSpecular(mesh.material, mesh.userData.specular);
      } else if (needsDiorama) {
        withCode(mesh.material);
        mesh.material.needsUpdate = true;
      }
    }
    if (mesh.userData.specular) {
      mesh.userData.specular.f0.value = surface.specular / 1000;
      mesh.userData.specular.f90.value = surface.fresnel / 1000;
    }
    if (mesh.userData.diorama) {
      applyCoatUniform(mesh.userData.diorama, coat, null, null);
      applySwayUniform(mesh.userData.diorama, sway);
    }
    if ("roughness" in mesh.material) mesh.material.roughness = surface !== undefined && surface.rough >= 0 ? surface.rough / 1000 : list[kind].roughness;
    mesh.visible = true;
    return mesh;
  }
  // 足し算の形 (kizu の set_shape_blend の blend_add): 光を受けず、奥行きを書かず、両面を描き、色 x 濃さを下の色に足す
  // (色に濃さを掛けた値を出して濃さを 0 にする。mac_gpu.kizu の material 6 と同じ)。
  // WHY: three.js は両面の透ける材質を裏と表の 2 回に分けて描き、そのたびにプログラムを選び直す。足し算は順を問わないので 1 回で描く。
  const addMaterial = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, depthWrite: false, premultipliedAlpha: true, side: THREE.DoubleSide, forceSinglePass: true });
  addMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <premultiplied_alpha_fragment>", "#include <premultiplied_alpha_fragment>\n  gl_FragColor.a = 0.0;");
  };
  addMaterial.customProgramCacheKey = () => "shape-add";
  // にじみか adjustment がある Compatibility では、AddCodesPass の絵へ「濃さ x 形の色の値」を足す (霞を掛けた後の色。値の式は CompatPass の code)。
  const addCodeMaterial = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  addCodeMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, addCodes.uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D kegaDepth;\nuniform float kegaExposure;\nuniform float kegaScale;")
      .replace(
        "#include <premultiplied_alpha_fragment>",
        `if (gl_FragCoord.z > texelFetch(kegaDepth, ivec2(gl_FragCoord.xy), 0).r) discard;
  vec3 kegaLit = max(gl_FragColor.rgb * kegaExposure, 0.0);
  gl_FragColor = vec4(gl_FragColor.a * roundEven(clamp(kegaScale * max(1.055 * pow(kegaLit, vec3(0.416666667)) - 0.055, 0.0), 0.0, 1.0) * 1023.0), 0.0);`,
      );
  };
  addCodeMaterial.customProgramCacheKey = () => "shape-add-code";
  const adds = [];
  function added(k) {
    let mesh = adds[k];
    if (!mesh) {
      mesh = new THREE.Mesh(box, copyOf(addScale > 0 ? addCodeMaterial : addMaterial));
      if (addScale > 0) mesh.layers.set(ADD_LAYER);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      scene.add(mesh);
      adds[k] = mesh;
    }
    mesh.visible = true;
    return mesh;
  }
  // 形と置き方 (position・rotation・scale は setBoxes がその形の値にしてから呼ぶ)。
  function shapeOf(mesh, b) {
    if (b.shape === RING) {
      mesh.geometry = ringOf(b.d / Math.max(b.w, 1));
      scale.set(b.w * M, 1, b.w * M);
    } else {
      mesh.geometry = b.shape === BALL ? ball : b.shape === CYLINDER ? cylinder : box;
    }
    mesh.position.copy(position);
    mesh.quaternion.copy(rotation);
    mesh.scale.copy(scale);
  }
  // 明かりは使う数だけ作って使い回す (点とスポット)。影を落とすスポットは 4 つまで。
  const points = [];
  const spots = [];
  const SHADOW_SPOTS = 4;
  function pointAt(k) {
    if (!points[k]) {
      points[k] = new THREE.PointLight(0xffffff, 0, 45, 1.6);
      scene.add(points[k]);
    }
    return points[k];
  }
  function spotAt(k) {
    if (!spots[k]) {
      const spot = new THREE.SpotLight(0xffffff, 0, 45, 0.5, 0.45, 1.4);
      spot.shadow.mapSize.set(1024, 1024);
      spot.shadow.bias = -0.0006;
      spot.shadow.normalBias = 0.03;
      scene.add(spot, spot.target);
      spots[k] = spot;
    }
    return spots[k];
  }

  // メッシュ: 番号ごとの元 (glb の scene) と、描く数だけ作って使い回す写し。色や光り方を変える写しだけ材質を写す。
  const templates = [];
  const dynamicTargets = [];
  const wearable = [];
  const awaiting = new Map();
  function settleWear(glb, came) {
    const shapes = awaiting.get(glb) ?? [];
    awaiting.delete(glb);
    for (const settle of shapes) settle(came);
  }
  const dynVec = new THREE.Vector3();
  const isIdentityMatrix4 = (m) => {
    const e = m.elements;
    return Math.abs(e[0] - 1) < 1e-6 && Math.abs(e[5] - 1) < 1e-6 && Math.abs(e[10] - 1) < 1e-6 && Math.abs(e[15] - 1) < 1e-6 &&
      Math.abs(e[1]) < 1e-6 && Math.abs(e[2]) < 1e-6 && Math.abs(e[3]) < 1e-6 &&
      Math.abs(e[4]) < 1e-6 && Math.abs(e[6]) < 1e-6 && Math.abs(e[7]) < 1e-6 &&
      Math.abs(e[8]) < 1e-6 && Math.abs(e[9]) < 1e-6 && Math.abs(e[11]) < 1e-6 &&
      Math.abs(e[12]) < 1e-6 && Math.abs(e[13]) < 1e-6 && Math.abs(e[14]) < 1e-6;
  };
  function prepareStream(id, part) {
    const { node, geometries, count } = part;
    const stream = new THREE.InterleavedBuffer(new Float32Array(count * STREAM_WIDE), STREAM_WIDE);
    stream.setUsage(THREE.DynamicDrawUsage);
    const position = new THREE.InterleavedBufferAttribute(stream, 3, 0);
    const normal = new THREE.InterleavedBufferAttribute(stream, 3, 3);
    for (const geometry of geometries) {
      geometry.setAttribute("position", position);
      geometry.setAttribute("normal", normal);
      if (!part.varied) geometry.deleteAttribute("kegaFactor");
    }
    part.stream = stream;
    if (part.hasNormal) return;
    const disableFlat = (m) => {
      if (!m || !m.flatShading) return m;
      const cloned = m.clone();
      cloned.flatShading = false;
      cloned.needsUpdate = true;
      return cloned;
    };
    node.material = Array.isArray(node.material) ? node.material.map(disableFlat) : disableFlat(node.material);
    for (const copy of [...copiesOf(copies, id), ...copiesOf(looseCopies, id)]) {
      copy.object.traverse((n) => {
        if (!n.isMesh || n.geometry !== node.geometry) return;
        if (!copy.materials) {
          n.material = node.material;
          return;
        }
        for (const m of [n.material].flat()) {
          if (!m?.flatShading) continue;
          m.flatShading = false;
          m.needsUpdate = true;
        }
      });
    }
  }
  function boundStream({ stream: { array }, geometries }) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let at = 0; at < array.length; at += STREAM_WIDE) {
      const x = array[at], y = array[at + 1], z = array[at + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    const wide = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
    for (const geometry of geometries) {
      geometry.boundingSphere ??= new THREE.Sphere();
      geometry.boundingSphere.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      geometry.boundingSphere.radius = wide;
      geometry.boundingBox ??= new THREE.Box3();
      geometry.boundingBox.min.set(x0, y0, z0);
      geometry.boundingBox.max.set(x1, y1, z1);
    }
  }
  const copies = { pools: [], used: [] };
  const looseCopies = { pools: [], used: [] };
  const tint = new THREE.Color();
  const lamplit = new THREE.Color();
  const copiesOf = ({ pools }, id) => pools.slice(id * DRESSES, (id + 1) * DRESSES).flat();
  const dressOf = (m, specular, fresnel) => (m.coat || m.sway ? 1 : 0) + (m.clip || m.melts ? 2 : 0) + (m.surface ? 4 : 0) + (specular !== 1000 || fresnel !== 1000 ? 8 : 0);
  function meshCopy({ pools, used }, source, slot) {
    const k = used[slot] ?? 0;
    used[slot] = k + 1;
    const pool = (pools[slot] ??= []);
    let copy = pool[k];
    if (!copy) {
      const object = source.clone();
      object.matrixAutoUpdate = false;
      object.frustumCulled = false;
      object.traverse((node) => {
        if (node.morphTargetInfluences) node.customDepthMaterial = casterFor(node.material, morphCasters.of(node));
      });
      scene.add(object);
      copy = { object, materials: null, key: 0, hadMorphs: false };
      pool[k] = copy;
    }
    copy.object.visible = true;
    return copy;
  }
  function hideUnused({ pools, used }) {
    pools.forEach((pool, slot) => {
      for (let k = used[slot] ?? 0; k < pool.length; k += 1) pool[k].object.visible = false;
    });
  }
  function copyMaterial(base) {
    const material = copyOf(base);
    const diorama = base.userData.kegaDiorama;
    if (diorama) material.userData.kegaDiorama = makeDiorama(material, diorama.coat.value, diorama.subColor.value);
    return withCode(material);
  }
  const laidPlainly = ({ channel, offset, repeat, rotation, wrapS, wrapT }) =>
    channel === 0 && rotation === 0 && offset.x === 0 && offset.y === 0 && repeat.x === 1 && repeat.y === 1 &&
    wrapS === THREE.RepeatWrapping && wrapT === THREE.RepeatWrapping;
  function wornMaterial(glb, twoSided) {
    const { node: { material: base, geometry }, dressed } = wearable[glb];
    const k = twoSided ? 1 : 0;
    if (dressed[k]) return dressed[k];
    const side = twoSided ? THREE.DoubleSide : base.side;
    // WHY: GLTFLoader は接線の無い形の材質だけ normalScale の縦を裏返す。着る形には接線が無い。
    const turned = Boolean(base.normalMap) && geometry.hasAttribute("tangent");
    const pictures = Object.entries(base).filter(([, value]) => value?.isTexture && !laidPlainly(value));
    if (side === base.side && !turned && !base.vertexColors && !base.flatShading && pictures.length === 0) return (dressed[k] = base);
    const material = copyMaterial(base);
    Object.assign(material, { side, vertexColors: false, flatShading: false });
    if (turned) for (const scale of [material.normalScale, material.clearcoatNormalScale]) if (scale) scale.y *= -1;
    for (const [name, value] of pictures) {
      const picture = value.clone();
      picture.channel = 0;
      picture.offset.set(0, 0);
      picture.repeat.set(1, 1);
      picture.rotation = 0;
      picture.wrapS = picture.wrapT = THREE.RepeatWrapping;
      material[name] = picture;
    }
    return (dressed[k] = material);
  }
  function dyeCrowd(parts, hex, glow, specular, fresnel, out, start) {
    tint.setHex(hex);
    const lit = shade ? godotTint(lamplit, hex) : tint;
    let at = start;
    for (const { material } of parts) {
      const { color: base, emissive } = material;
      const shines = glow !== 0 && Boolean(emissive);
      out[at] = shines ? base.r : base.r * lit.r;
      out[at + 1] = shines ? base.g : base.g * lit.g;
      out[at + 2] = shines ? base.b : base.b * lit.b;
      out[at + 3] = specular;
      if (!emissive) out.fill(0, at + 4, at + 7);
      else if (glow > 0) {
        out[at + 4] = tint.r * (glow / 1000);
        out[at + 5] = tint.g * (glow / 1000);
        out[at + 6] = tint.b * (glow / 1000);
      } else {
        const power = glow < 0 ? material.emissiveIntensity * ((-glow - 1) / 1000) : material.emissiveIntensity;
        out[at + 4] = (glow < 0 ? emissive.r * lit.r : emissive.r) * power;
        out[at + 5] = (glow < 0 ? emissive.g * lit.g : emissive.g) * power;
        out[at + 6] = (glow < 0 ? emissive.b * lit.b : emissive.b) * power;
      }
      out[at + 7] = fresnel;
      at += 8;
    }
  }
  function dyeShape([{ material: { emissive, emissiveIntensity } }], hex, _glow, specular, fresnel, out, at) {
    const lit = shade ? godotTint(lamplit, hex) : tint.setHex(hex);
    out[at] = lit.r;
    out[at + 1] = lit.g;
    out[at + 2] = lit.b;
    out[at + 3] = specular;
    out[at + 4] = emissive ? emissive.r * emissiveIntensity : 0;
    out[at + 5] = emissive ? emissive.g * emissiveIntensity : 0;
    out[at + 6] = emissive ? emissive.b * emissiveIntensity : 0;
    out[at + 7] = fresnel;
  }
  const crowds = makeCrowds({
    renderer,
    scene,
    view,
    copyMaterial(base, shine) {
      const material = copyMaterial(base);
      if (shine) withSpecular(material, shine);
      return material;
    },
    swayed,
  });
  opticsPass.crowds = crowds;
  let crowding = true;
  let relay = false;
  let backstage = null;
  const backstageOf = (render) => (backstage ??= renderer.extensions.has("KHR_parallel_shader_compile") ? makeBackstage(renderer, composer, render) : null);
  let lastMeshes = [];
  let lastBoxes = [];
  const shapeBases = new Map();
  let shapeCrowds = 0;
  function shapeCrowd(b, kind, surface) {
    if (!crowding || b.alpha < OPAQUE || b.coat !== undefined || b.sway !== undefined || !steadies.has(kind)) return null;
    const rough = surface !== undefined && surface.rough >= 0 ? surface.rough : -1;
    const hole = b.shape === RING ? Math.round((b.d / Math.max(b.w, 1)) * 100) : 0;
    if (kind >= 256 || rough > 1000 || hole > 100 || !Number.isInteger(rough)) return null;
    const form = b.shape === RING || b.shape === BALL || b.shape === CYLINDER ? b.shape : BLOCK;
    const look = kind * 1002 + rough + 1;
    const key = SHAPE_KEYS + (look * 4 + form) * 101 + hole;
    const known = crowds.find(key);
    if (known !== undefined) return known;
    if (shapeCrowds >= SHAPE_CROWDS) return null;
    shapeCrowds += 1;
    if (!shapeBases.has(look)) {
      const base = copyOf(list[kind]);
      if (rough >= 0 && "roughness" in base) base.roughness = rough / 1000;
      if (dioramaActive) base.userData.kegaDiorama = makeDiorama(base);
      shapeBases.set(look, base);
    }
    const node = new THREE.Mesh(form === RING ? ringOf(b.d / Math.max(b.w, 1)) : form === BALL ? ball : form === CYLINDER ? cylinder : box, shapeBases.get(look));
    const spec = specs[kind];
    const whole = form === BLOCK && meshes[b.material];
    node.castShadow = whole ? spec.casts === true : !spec.top && spec.lit !== false;
    node.receiveShadow = whole ? spec.receives !== false : spec.receives === true;
    node.renderOrder = spec.top ? 10 : 0;
    return crowds.hold(key, new THREE.Group().add(node), 0, dyeShape);
  }
  function holdMesh(id) {
    if (crowding && crowds.find(id) === undefined) crowds.hold(id, templates[id], 1, dyeCrowd);
    return crowds.find(id);
  }
  function dropCrowd(id) {
    if (crowds.drop(id)) relay = true;
    for (const { object, materials } of copiesOf(looseCopies, id)) {
      scene.remove(object);
      materials?.forEach(({ material }) => material.dispose());
    }
    for (let dress = 0; dress < DRESSES; dress += 1) delete looseCopies.pools[id * DRESSES + dress];
  }
  const crowdable = (m) => crowding && !(m.surface || m.previous || m.nearFade || m.clip || m.melts || m.morphs || m.coat || m.sway);
  const meshBirths = [];
  const meshBirth = (id, k) => ((meshBirths[id] ??= [])[k] ??= nextBirth());
  const meshTurns = [];
  function meshTurn(id, k, painted) {
    const turns = (meshTurns[id] ??= []);
    if (!turns[k]) turns[k] = painted ? nextTurn() : 0;
    return turns[k];
  }
  const nodesOf = (object) => {
    const nodes = [];
    object.traverse((node) => {
      if (node.isMesh) nodes.push(node);
    });
    return nodes;
  };
  const bases = [];
  const solids = [];
  const basesOf = (id) => (bases[id] ??= nodesOf(templates[id]));
  const bares = new Set();
  const looseBares = new Set();
  function noteBare(id, birth, middle) {
    const crowd = crowds.find(id);
    if (crowd) crowds.among(crowd, birth, middle);
    if (bares.has(id)) return;
    bares.add(id);
    for (const { material } of basesOf(id)) crowds.apart(1, material.id, false);
  }
  function turnCopy(copy, id, birth, turn) {
    copy.nodes ??= nodesOf(copy.object);
    copy.nodes.forEach((node, at) => {
      const { userData } = node;
      const q = userData.part ?? at;
      userData.turn = turn > 0 ? turn + q / TURN_PARTS : basesOf(id)[q].material.id;
      userData.birth = birth + q / TURN_PARTS;
    });
  }
  function standApart(copy, m, birth, turn) {
    if (!crowding || copy.late) return;
    putSpot(m);
    if (turn === 0) {
      noteBare(m.id, birth);
      return;
    }
    const { box, shifts } = (solids[m.id] ??= solidOf(templates[m.id]));
    const one = crowds.apart(1, turn, false, m.sway);
    if (box === null) return;
    const far = (m.morphs ?? []).reduce((sum, { target, weight }) => sum + Math.abs(weight * M) * (shifts[target] ?? 0), 0);
    crowds.cover(one, box, far);
  }
  const meshBatchPools = new Map();
  const meshBatchUsed = new Map();
  const meshBatchCapacity = 64;
  const meshMatrix = new THREE.Matrix4();
  function markRange(attr, count) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count);
    attr.needsUpdate = true;
  }
  const batchSources = [];
  function dropBatchSource(id) {
    disposeBatchSource(batchSources, meshBatchPools, meshBatchUsed, scene, id);
    dropCrowd(id);
    bases[id] = undefined;
    solids[id] = undefined;
  }
  function batchSource(id) {
    if (batchSources[id] !== undefined) return batchSources[id];
    const root = templates[id];
    if (!root) return null;
    let source = null;
    let count = 0;
    root.updateMatrixWorld(true);
    root.traverseVisible((node) => {
      if (!node.isMesh) return;
      count += 1;
      const material = node.material;
      if (node.isSkinnedMesh || node.isInstancedMesh || Array.isArray(material) || !material.isMeshStandardMaterial ||
          material.transparent || !material.depthWrite || !material.depthTest || material.userData.kegaDiorama ||
          material.userData.kegaDetail || material.userData.kegaPbr ||
          node.morphTargetInfluences || node.customDepthMaterial || node.customDistanceMaterial) return;
      const local = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(node.matrixWorld);
      if (local.elements.every((value, i) => value === (i % 5 === 0 ? 1 : 0))) source = node;
    });
    return (batchSources[id] = count === 1 ? source : null);
  }

  function placeMesh(matrix, m) {
    const s = (m.scale * M) / 100000;
    const b = m.basis;
    matrix.set(b[0] * s, b[1] * s, b[2] * s, m.x * M, b[3] * s, b[4] * s, b[5] * s, m.y * M, b[6] * s, b[7] * s, b[8] * s, m.z * M, 0, 0, 0, 1);
  }

  function putSpot(m) {
    const s = (m.scale * M) / 100000;
    const { spot } = crowds;
    for (let row = 0; row < 3; row += 1) for (let k = 0; k < 3; k += 1) spot[row * 4 + k] = m.basis[row * 3 + k] * s;
    spot[3] = m.x * M;
    spot[7] = m.y * M;
    spot[11] = m.z * M;
  }

  function batchable(m) {
    if (m.surface || m.previous || m.nearFade || m.clip || m.melts || m.morphs || m.auras || m.coat || m.sway || m.scale <= 0) return false;
    const [a, b, c, d, e, f, g, h, i] = m.basis;
    const tolerance = 500000;
    return Math.abs(a * b + d * e + g * h) < tolerance &&
      Math.abs(a * c + d * f + g * i) < tolerance &&
      Math.abs(b * c + e * f + h * i) < tolerance &&
      a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) > 0;
  }

  function updateMeshBatch(source, list, start, count) {
    let pool = meshBatchPools.get(source);
    if (!pool) {
      pool = [];
      meshBatchPools.set(source, pool);
    }
    const slot = meshBatchUsed.get(source) ?? 0;
    meshBatchUsed.set(source, slot + 1);
    let entry = pool[slot];
    if (!entry || entry.material !== source.material) {
      if (entry) {
        scene.remove(entry.object);
        entry.object.dispose();
        entry.materials?.forEach(({ material }) => material.dispose());
      }
      const object = new THREE.InstancedMesh(source.geometry, source.material, meshBatchCapacity);
      object.castShadow = source.castShadow;
      object.receiveShadow = source.receiveShadow;
      object.customDepthMaterial = casterFor(source.material, batchCaster);
      object.frustumCulled = false;
      object.renderOrder = source.renderOrder;
      object.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(object);
      entry = { source, material: source.material, object, materials: null, key: 0 };
      pool[slot] = entry;
    }
    const m = list[start];
    paint(entry, m.color, m.glow, m.specular ?? 1000, m.fresnel ?? m.specular ?? 1000);
    const mesh = entry.object;
    mesh.visible = true;
    mesh.count = count;
    for (let i = 0; i < count; i += 1) {
      placeMesh(meshMatrix, list[start + i]);
      mesh.setMatrixAt(i, meshMatrix);
    }
    markRange(mesh.instanceMatrix, count * 16);
    mesh.userData.turn = mesh.material.id;
    if (!crowding) return;
    if (!entry.materials) {
      if (mesh.boundingSphere === null) mesh.computeBoundingSphere();
      noteBare(m.id, mesh.id, mesh.boundingSphere.center);
      return;
    }
    const { box } = (solids[m.id] ??= solidOf(templates[m.id]));
    const one = crowds.apart(1, mesh.material.id, false);
    for (let i = 0; box && i < count; i += 1) {
      putSpot(list[start + i]);
      crowds.cover(one, box, 0);
    }
  }

  // 光の殻: メッシュの元の写しを殻の材質で描く (メッシュの写しと別に、殻の数だけ作って使い回す)。
  const auraCopies = [];
  const AURA_ORDER = 100000;
  const auraScale = new THREE.Matrix4();
  const auraLinear = (c) => SRGB_LUT[Math.max(0, Math.min(255, c | 0))];
  function auraCopy(id, k) {
    auraCopies[id] ??= [];
    let copy = auraCopies[id][k];
    if (!copy) {
      const object = templates[id].clone();
      object.matrixAutoUpdate = false;
      object.frustumCulled = false;
      const uniforms = { auraColor: { value: new THREE.Vector4() }, auraGlow: { value: new THREE.Vector4() }, auraInverse: { value: new THREE.Matrix4() } };
      const material = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: AURA_VERTEX,
        fragmentShader: AURA_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      });
      const nodes = [];
      object.traverse((node) => {
        if (!node.isMesh) return;
        node.material = material;
        node.castShadow = false;
        node.receiveShadow = false;
        node.frustumCulled = false;
        nodes.push(node);
      });
      scene.add(object);
      copy = { object, uniforms, nodes };
      auraCopies[id][k] = copy;
    }
    copy.object.visible = true;
    return copy;
  }
  function applyMorphs(root, morphs) {
    root.traverse((node) => {
      if (!node.isMesh || !node.morphTargetInfluences || node.morphTargetInfluences.length === 0) return;
      node.morphTargetInfluences.fill(0);
      if (!morphs) return;
      for (const item of morphs) {
        if (item.target >= 0 && item.target < node.morphTargetInfluences.length) {
          node.morphTargetInfluences[item.target] = item.weight / 1000;
        }
      }
    });
  }
  function paint(copy, color$, glow, specular, fresnel, coat, sway) {
    const hasDio = dioramaActive || coat !== undefined || sway !== undefined;
    const key = glow !== 0 || color$ !== 0xffffff || specular !== 1000 || fresnel !== 1000 || coat !== undefined || sway !== undefined
      ? `${color$}/${glow}/${specular}/${fresnel}/${coat ? `${coat.clearcoat}:${coat.rough}:${coat.subsurface}:${coat.color}` : ""}/${sway ? `${sway.sway}:${sway.pulse}:${sway.anchor}` : ""}`
      : 0;
    if (copy.key === key && (!hasDio || copy.dioramaReady)) return;
    copy.key = key;
    if (!copy.materials) {
      copy.materials = [];
      copy.object.traverse((node) => {
        if (!node.isMesh) return;
        const base = node.material;
        const baseDio = base.userData.kegaDiorama;
        node.material = copyMaterial(base);
        copy.materials.push({
          material: node.material,
          color: base.color.clone(),
          emissive: base.emissive?.clone(),
          intensity: base.emissiveIntensity,
          baseCoat: baseDio ? baseDio.coat.value.clone() : null,
          baseSub: baseDio ? baseDio.subColor.value.clone() : null,
        });
      });
    }
    if (hasDio) {
      copy.dioramaReady = true;
      for (const entry of copy.materials) {
        const d = ensureDiorama(entry.material, copy.specular);
        applyCoatUniform(d, coat, entry.baseCoat, entry.baseSub);
        applySwayUniform(d, sway);
      }
    }
    // 鏡面反射の強さを変えるまでは元の shader のまま描く (既定の 1 で絵が変わらないように)。
    if ((specular !== 1000 || fresnel !== 1000) && !copy.specular) {
      copy.specular = { f0: { value: 1 }, f90: { value: 1 } };
      for (const entry of copy.materials) withSpecular(entry.material, copy.specular);
    }
    if (copy.specular) {
      copy.specular.f0.value = specular / 1000;
      copy.specular.f90.value = fresnel / 1000;
    }
    tint.setHex(color$);
    const lit = shade ? godotTint(new THREE.Color(), color$) : tint;
    for (const entry of copy.materials) {
      if (glow < 0 && entry.emissive) {
        entry.material.color.copy(entry.color);
        entry.material.emissive.copy(entry.emissive).multiply(lit);
        entry.material.emissiveIntensity = entry.intensity * ((-glow - 1) / 1000);
      } else if (glow > 0 && entry.emissive) {
        entry.material.color.copy(entry.color);
        entry.material.emissive.copy(tint);
        entry.material.emissiveIntensity = glow / 1000;
      } else {
        entry.material.color.copy(entry.color).multiply(lit);
        if (entry.emissive) {
          entry.material.emissive.copy(entry.emissive);
          entry.material.emissiveIntensity = entry.intensity;
        }
      }
    }
  }

  // 粒: 小さな玉をまとめて描く。位置は種・番号・経った時間だけで決まる (どの host でも同じ式。docs/code-notes.md)。
  const MAX_PARTICLES = 4096;
  // 足し算のまとまりの粒は、色に濃さを掛けた値を出して濃さを 0 にする (後ろの色を薄めずに足す。mac_gpu.kizu の material 5 と同じ)。
  // burstLook は (足し算か, 濃さ)。濃さは玉が 0.9、筋 (set_burst_streak) が残りの寿命の割合 (0.998 まで。Mac・Windows で透ける物として描くため)。
  const particleGeometry = new THREE.SphereGeometry(0.5, 6, 4);
  const particleLooks = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 2), 2);
  particleGeometry.setAttribute("burstLook", particleLooks);
  const particleMaterial = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.9, depthWrite: false, premultipliedAlpha: true });
  particleMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("void main() {", "attribute vec2 burstLook;\nvarying vec2 vBurstLook;\nvoid main() {\n  vBurstLook = burstLook;");
    shader.fragmentShader = shader.fragmentShader
      .replace("void main() {", "varying vec2 vBurstLook;\nvoid main() {")
      .replace("vec4 diffuseColor = vec4( diffuse, opacity );", "vec4 diffuseColor = vec4( diffuse, vBurstLook.y );")
      .replace("#include <premultiplied_alpha_fragment>", "#include <premultiplied_alpha_fragment>\n  gl_FragColor.a *= 1.0 - vBurstLook.x;");
  };
  const particles = new THREE.InstancedMesh(particleGeometry, particleMaterial, MAX_PARTICLES);
  // WHY: 色の入れ物が無いうちは別のプログラムになり、始まりに用意した物が使われない。
  particles.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
  particles.frustumCulled = false;
  particles.count = 0;
  scene.add(particles);
  const unit = (n) => {
    let a = (n ^ 61) ^ (n >>> 16);
    a = Math.imul(a, 9);
    a ^= a >>> 4;
    a = Math.imul(a, 0x27d4eb2d);
    a ^= a >>> 15;
    return (a >>> 0) / 4294967296;
  };
  // 板の粒 (kizu の add_puffs)。まとまりの値 (scene.kizu の pf の 1 まとまり分) から、粒 1 つずつの値を
  // puffs.kizu の puff_one と同じ式で決め、板を置いて画素の濃さを決める (式は mac_gpu.kizu・win_gpu.kizu の puff_* と同じ)。
  const puffLight = { value: new THREE.Vector3() };
  const puffSunDir = { value: sunUnit };
  const puffSunCol = { value: new THREE.Vector3() };
  const puffSkyCol = { value: new THREE.Vector3() };
  const puffGroundCol = { value: new THREE.Vector3() };
  const puffDepth = { value: opticsPass.depth.depthTexture };
  const puffPlanes = { value: new THREE.Vector2(0.1, 1500) };
  const puffViewport = { value: new THREE.Vector2(1, 1) };
  let puffDepthNeeded = false;
  const puffMaterial = () =>
    new THREE.ShaderMaterial({
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        puffLight,
        puffSunDir,
        puffSunCol,
        puffSkyCol,
        puffGroundCol,
        puffDepth,
        puffPlanes,
        puffViewport,
        puffAdd: { value: 0 },
        puffVolA: { value: new THREE.Vector4() },
        puffVolB: { value: new THREE.Vector4() },
        puffVolC: { value: new THREE.Vector4() },
      },
      vertexShader: PUFF_VERTEX,
      fragmentShader: PUFF_FRAGMENT,
      fog: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
  const waterGeometry = new THREE.PlaneGeometry(1, 1, 96, 96).rotateX(-Math.PI / 2);
  waterGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  const waterMeshes = [];
  const waterMesh = () => {
    const rippleA = Array.from({ length: 16 }, () => new THREE.Vector4());
    const rippleB = Array.from({ length: 16 }, () => new THREE.Vector4());
    const obstacle = Array.from({ length: 16 }, () => new THREE.Vector4());
    const uniforms = {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
      wPlace: { value: new THREE.Vector4() },
      wSize: { value: new THREE.Vector4() },
      wWave: { value: new THREE.Vector4() },
      wSlope: { value: new THREE.Vector4() },
      wOptics: { value: new THREE.Vector4() },
      wBed: { value: new THREE.Vector4() },
      wShallow: { value: new THREE.Vector4() },
      wDeep: { value: new THREE.Vector4() },
      wRippleA: { value: rippleA },
      wRippleB: { value: rippleB },
      wObstacle: { value: obstacle },
      wSunDir: { value: sun },
      wSunCol: { value: new THREE.Vector3() },
      wHemiSky: { value: new THREE.Vector3() },
      wHemiGround: { value: new THREE.Vector3() },
      wSkyZen: { value: new THREE.Vector3(...spec.sky.zenith) },
      wSkyHor: { value: new THREE.Vector3(...spec.sky.horizon) },
      wSkyLow: { value: new THREE.Vector3(...spec.sky.ground) },
      wSkyGlow: { value: new THREE.Vector3(...spec.sky.glow) },
      wCloudLit: { value: new THREE.Vector3(...spec.sky.clouds.color) },
      wCloudDark: { value: new THREE.Vector3(...spec.sky.clouds.shade) },
      wSkyMeta: { value: new THREE.Vector4(spec.sky.curve, spec.sky.disk, spec.sky.clouds.amount, spec.sky.clouds.scale) },
      wSkyExtra: { value: new THREE.Vector4(spec.skyLight, spec.skyReflect, 0, 0) },
    };
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: WATER_VERTEX,
      fragmentShader: WATER_FRAGMENT,
      fog: true,
      lights: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(waterGeometry, material);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  };
  const puffValues = new Float64Array(512 * 20);
  const PUFF_COUNT = 512;
  const puffGroups = [];
  const puffGroup = () => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    for (const name of ["pa", "pb", "pc", "pd", "pe"]) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(PUFF_COUNT * 4), 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
    }
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mesh = new THREE.Mesh(geometry, puffMaterial());
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  };

  // メッシュを 1 つ読む (読み終わるまで、その番号のメッシュは描かない)。
  let colorsKept = null;
  async function loadMesh(dir, id, name, bytes, track) {
    colorsKept ??= bitmapsKeepColors(renderer).catch(() => false);
    const [{ GLTFLoader }, keeps] = await Promise.all([import("three/addons/loaders/GLTFLoader.js"), colorsKept]);
    const url = new URL(`${name}.glb`, dir);
    const manager = track ? new THREE.LoadingManager().setURLModifier(track) : undefined;
    const loader = new GLTFLoader(manager);
    if (!keeps) loader.register(picturesByElement);
    const result = bytes ? await loader.parseAsync(bytes, new URL(".", url).href) : await loader.loadAsync(url.href);
    const object = result.scene;
    object.traverse((node) => {
      if (!node.isMesh) return;
      node.material.userData.kin = `mesh${id}`;
      node.castShadow = node.material.userData.shadow !== false;
      node.receiveShadow = true;
      node.frustumCulled = false;
      for (const picture of [node.material.map, node.material.normalMap, node.material.roughnessMap, node.material.aoMap]) if (picture) picture.anisotropy = 8;
      const through = node.material.userData.gltfExtensions?.KHR_materials_diffuse_transmission?.diffuseTransmissionFactor ?? 0;
      const cut = node.material.alphaTest > 0 && Boolean(node.material.map);
      if (cut || through > 0) {
        node.material.userData.kegaLeaf = { cut, through, least: samples > 0 ? 0.5 / samples : 0.5 };
        node.material.alphaToCoverage = cut && samples > 0;
      }
      if (cut || through > 0 || laidPictures(node.material)) withCode(node.material);
      if (dioramaActive) ensureDiorama(node.material);
      if (node.material.transmission > 0) {
        node.material.opacity = 1 - 0.88 * node.material.transmission;
        node.material.transmission = 0;
        node.material.transparent = true;
        node.material.depthWrite = false;
        node.castShadow = false;
      }
    });
    object.updateMatrixWorld(true);
    const seenGeometries = new Set();
    const parts = [];
    let total = 0;
    let supported = true;
    object.traverse((node) => {
      if (!node.isMesh) return;
      if (seenGeometries.has(node.geometry)) {
        node.geometry = node.geometry.clone();
      }
      seenGeometries.add(node.geometry);
      const pos = node.geometry.getAttribute("position");
      const norm = node.geometry.getAttribute("normal");
      if (!pos) {
        supported = false;
        return;
      }
      if (!norm && node.geometry.index) {
        supported = false;
        return;
      }
      let invPos = null;
      let invNorm = null;
      if (!isIdentityMatrix4(node.matrixWorld)) {
        if (Math.abs(node.matrixWorld.determinant()) < 1e-12) {
          supported = false;
          return;
        }
        invPos = node.matrixWorld.clone().invert();
        invNorm = new THREE.Matrix3().setFromMatrix4(node.matrixWorld).transpose();
      }
      parts.push({ node, geometries: [node.geometry], count: pos.count, hasNormal: Boolean(norm), varied: true, invPos, invNorm, stream: null });
      total += pos.count;
    });
    templates[id] = object;
    dynamicTargets[id] = supported && total > 0 ? { parts, count: total, prepared: false } : null;
    dropBatchSource(id);
    holdMesh(id);
    const [node] = nodesOf(object);
    if (!node) return;
    wearable[id] = { node, dressed: [] };
    settleWear(id, true);
  }

  // 種類ごとの [広がり, 重力 (上が正), 大きくなる量]。0 火花、1 炎、2 しぶき、3 煙。重力は set_burst_motion で替わる。
  const BURSTS = [[1.0, -4.0, 0], [0.35, 0.8, 0.6], [0.3, -3.0, 0], [0.8, 0.2, 1.5]];

  return {
    renderer,
    scene,
    view,
    // boxes: kizu の draw_box の引数をそのまま並べた物。
    setBoxes(boxes) {
      lastBoxes = boxes;
      crowds.begin(0);
      for (const mesh of meshes) if (mesh) mesh.count = 0;
      let k = 0;
      let j = 0;
      let a = 0;
      for (const b of boxes) {
        position.set(b.x * M, b.y * M, b.z * M);
        rotation.setFromEuler(euler.set(b.pitch * M, b.yaw * M, b.roll * M, "YXZ"));
        scale.set(Math.max(b.w * M, 1e-3), Math.max(b.h * M, 1e-3), Math.max(b.d * M, 1e-3));
        if (b.add) {
          if (b.alpha <= 0) continue;
          const mesh = added(a);
          a += 1;
          shapeOf(mesh, b);
          if (shade) godotTint(mesh.material.color, b.color);
          else mesh.material.color.setHex(b.color);
          mesh.material.opacity = Math.min(b.alpha / OPAQUE, 1);
          continue;
        }
        const batched = b.shape === BLOCK && b.alpha >= OPAQUE && meshes[b.material];
        const surface = surfaceOf(b);
        const instanced = batched && surface === undefined && b.coat === undefined && b.sway === undefined;
        if (instanced) {
          const mesh = ensureBoxCapacity(b.material, meshes[b.material].count + 1);
          matrix.compose(position, rotation, scale);
          mesh.setMatrixAt(mesh.count, matrix);
          mesh.setColorAt(mesh.count, shade ? godotTint(color, b.color) : color.setHex(b.color));
          mesh.count += 1;
          continue;
        }
        const kind = list[b.material] ? b.material : PLAIN;
        const shiny = surface !== undefined && (surface.specular !== 1000 || surface.fresnel !== 1000);
        const turn = shapeTurn(k, kind, shiny, dioramaActive || b.coat !== undefined || b.sway !== undefined);
        const birth = (shapeBirths[k] ??= nextBirth());
        k += 1;
        const crowd = shapeCrowd(b, kind, surface);
        if (crowd) {
          if (b.shape === RING) scale.set(b.w * M, 1, b.w * M);
          putRows(crowds.spot, matrix.compose(position, rotation, scale));
          crowds.put(crowd, turn, birth, b.color, 0, surface === undefined ? 1000 : surface.specular, surface === undefined ? 1000 : surface.fresnel);
          continue;
        }
        const mesh = extra(j, kind, surface, b.coat, b.sway);
        j += 1;
        shapeOf(mesh, b);
        mesh.userData.turn = turn;
        mesh.userData.birth = birth;
        if (shade) godotTint(mesh.material.color, b.color);
        else mesh.material.color.setHex(b.color);
        const base = list[mesh.userData.kind];
        const clear = b.alpha < OPAQUE || base.transparent;
        if (mesh.material.transparent !== clear) {
          mesh.material.transparent = clear;
          mesh.material.depthWrite = clear ? false : base.depthWrite;
          mesh.material.needsUpdate = true;
        }
        mesh.material.opacity = b.alpha / OPAQUE;
        if (crowding && !clear) {
          const one = crowds.apart(0, turn, specs[kind].top, b.sway);
          putRows(crowds.spot, matrix.compose(mesh.position, mesh.quaternion, mesh.scale));
          if (steadies.has(kind)) crowds.cover(one, solidIn(mesh.geometry), 0);
        }
        const spec = specs[b.material] ?? specs[PLAIN];
        mesh.castShadow = batched ? spec.casts === true : b.alpha >= OPAQUE && !spec.top && spec.lit !== false;
        mesh.receiveShadow = batched ? spec.receives !== false : b.alpha >= OPAQUE && spec.receives === true;
      }
      for (let i = j; i < extras.length; i += 1) extras[i].visible = false;
      for (let i = a; i < adds.length; i += 1) adds[i].visible = false;
      addCodes.count = a;
      for (const mesh of meshes) {
        if (!mesh) continue;
        mesh.visible = mesh.count > 0;
        if (mesh.count === 0) continue;
        markRange(mesh.instanceMatrix, mesh.count * 16);
        if (mesh.instanceColor) markRange(mesh.instanceColor, mesh.count * 3);
      }
    },
    // 点の明かり (kizu の draw_light の引数)。power 1 (= 1000) で強い光。
    setLights(list$) {
      let p = 0;
      let s = 0;
      for (const l of list$) {
        if (l.cone > 0) {
          const spot = spotAt(s);
          spot.intensity = (l.power / 1000) * 500 * lightBreath;
          spot.position.set(l.x * M, l.y * M, l.z * M);
          spot.target.position.set((l.x + l.dx) * M, (l.y + l.dy) * M, (l.z + l.dz) * M);
          spot.color.setHex(l.color);
          spot.distance = l.range * M;
          spot.angle = Math.min(l.cone * M, Math.PI / 2 - 0.01);
          spot.castShadow = l.shadow === 1 && s < SHADOW_SPOTS;
          spot.shadow.autoUpdate = spot.intensity > 0;
          spot.shadow.normalBias = 0.03 + Math.max(Math.tan(spot.angle) - 1.5, 0) * spot.distance * 0.0024;
          s += 1;
        } else {
          const point = pointAt(p);
          point.intensity = (l.power / 1000) * 500 * lightBreath;
          point.position.set(l.x * M, l.y * M, l.z * M);
          point.color.setHex(l.color);
          point.distance = l.range * M;
          p += 1;
        }
      }
      for (let i = p; i < points.length; i += 1) points[i].intensity = 0;
      for (let i = s; i < spots.length; i += 1) {
        spots[i].intensity = 0;
        spots[i].shadow.autoUpdate = false;
      }
    },
    // メッシュを読む: dir の <名前>.glb を番号の順に。透過の材質は描き直しが重いので、薄い半透明に置き換える。
    // 材質の extras の shadow が false の部分は影を落とさない (tools/mesh.py の旗 8 と同じ)。
    async loadMeshes(dir, names) {
      await Promise.all(names.map((name, id) => (name ? loadMesh(dir, id, name) : null)));
    },
    addMesh(made) {
      const { id, vertices, indices, metallic, roughness, twoSided, color: base, detail, wear = -1 } = made;
      const count = vertices.length / 8;
      if (wear >= 0 && !wearable[wear]) {
        const part = { node: null, geometries: [], count, hasNormal: true, varied: true, invPos: null, invNorm: null, stream: null };
        dynamicTargets[id] = { parts: [part], count, prepared: false };
        if (!awaiting.has(wear)) awaiting.set(wear, []);
        awaiting.get(wear).push((came) => {
          for (let k = 0; k < count; k += 1) {
            if (part.stream) for (let c = 0; c < STREAM_WIDE; c += 1) vertices[k * 8 + c] = part.stream.array[k * STREAM_WIDE + c];
            if (!came) vertices[k * 8 + 6] = vertices[k * 8 + 7] = 0;
          }
          this.addMesh({ ...made, wear: came ? wear : -1 });
        });
        return;
      }
      const packed = new THREE.InterleavedBuffer(vertices, 8);
      const position = new THREE.InterleavedBufferAttribute(packed, 3, 0);
      const normal = new THREE.InterleavedBufferAttribute(packed, 3, 3);
      const factors = new THREE.InterleavedBufferAttribute(packed, 2, 6);
      const index = new THREE.BufferAttribute(indices, 1);
      let varied = false;
      for (let k = 6; k < vertices.length && !varied; k += 8) varied = vertices[k] !== 0 || vertices[k + 1] !== 0;
      const object = new THREE.Group();
      const geometries = [];
      function addNode(start, end, material, casts = true) {
        const geometry = new THREE.BufferGeometry();
        geometries.push(geometry);
        geometry.setAttribute("position", position);
        geometry.setAttribute("normal", normal);
        if (wear < 0) geometry.setAttribute("kegaFactor", factors);
        geometry.setAttribute("uv", factors);
        geometry.setIndex(index);
        geometry.setDrawRange(start, end - start);
        const node = new THREE.Mesh(geometry, material);
        node.castShadow = casts;
        node.receiveShadow = true;
        node.frustumCulled = false;
        object.add(node);
      }
      function addPart(start, end, pbr) {
        const material = new THREE.MeshStandardMaterial({
          metalness: pbr?.[1] ?? metallic,
          roughness: pbr?.[2] ?? roughness,
          side: twoSided ? THREE.DoubleSide : THREE.FrontSide,
        });
        material.userData.kin = `mesh${id}`;
        const albedo = pbr?.[0] ?? base ?? 0xffffff;
        if (shade) godotTint(material.color, albedo);
        else material.color.setHex(albedo);
        if (pbr) {
          material.emissive.setHex(pbr[3]);
          material.emissiveIntensity = pbr[4];
          material.userData.kegaPbr = pbr;
          const packedCoat = pbr[13] ?? 0;
          const packedSub = pbr[14] ?? 0;
          const cc = Math.floor(packedCoat / 10000) / 1000;
          const cr = Math.max((packedCoat % 10000) / 1000, 0.04);
          const ss = Math.floor(packedSub / 16777216) / 1000;
          const sc = Math.floor(packedSub % 16777216);
          if (cc > 0 || ss > 0) {
            const subRgb = puffRgb(sc);
            material.userData.kegaDiorama = makeDiorama(material, new THREE.Vector4(cc, cr, ss, 0), new THREE.Vector3(subRgb[0], subRgb[1], subRgb[2]));
          }
        }
        if (dioramaActive && !material.userData.kegaDiorama) {
          material.userData.kegaDiorama = makeDiorama(material);
        }
        if (varied) material.userData.kegaFactors = true;
        if (detail && detail[0] > 0) material.userData.kegaDetail = [...detail];
        addNode(start, end, withCode(material));
      }
      if (wear >= 0) addNode(0, indices.length, wornMaterial(wear, twoSided), wearable[wear].node.castShadow);
      else {
        const first = 128 + id * 128;
        const legacyEnd = values?.[first] ?? indices.length;
        if (legacyEnd > 0) addPart(0, legacyEnd);
        for (let at = first; at < first + 128 && values?.[at] !== undefined; at += 16) {
          const end = at + 16 < first + 128 ? values[at + 16] ?? indices.length : indices.length;
          addPart(values[at], end, values.slice(at + 1, at + 16));
        }
      }
      templates[id] = object;
      dynamicTargets[id] = { parts: [{ node: null, geometries, count, hasNormal: true, varied, invPos: null, invNorm: null, stream: null }], count, prepared: false };
      dropBatchSource(id);
      holdMesh(id);
    },
    missMesh(glb) {
      if (!awaiting.has(glb)) return;
      console.warn("mesh_data: wear の番号の glb が無いので無地で描く", glb);
      settleWear(glb, false);
    },
    updateMeshVertices(id, data, vertexCount) {
      const target = dynamicTargets[id];
      if (!target || vertexCount <= 0 || target.count !== vertexCount || data.length < vertexCount * STREAM_WIDE) return false;
      if (!target.prepared) {
        for (const part of target.parts) prepareStream(id, part);
        if (target.parts.some(({ hasNormal }) => !hasNormal)) dropBatchSource(id);
        target.prepared = true;
      }
      let offset = 0;
      for (const part of target.parts) {
        const { count, stream: { array }, invPos, invNorm } = part;
        const size = count * STREAM_WIDE;
        if (offset === 0 && data.length === size) array.set(data);
        else array.set(data.subarray(offset, offset + size));
        for (let at = 0; invPos && at < size; at += STREAM_WIDE) dynVec.fromArray(array, at).applyMatrix4(invPos).toArray(array, at);
        for (let at = 3; invNorm && at < size; at += STREAM_WIDE) {
          dynVec.fromArray(array, at).applyMatrix3(invNorm);
          if (dynVec.lengthSq() > 1e-24) dynVec.normalize();
          dynVec.toArray(array, at);
        }
        part.stream.needsUpdate = true;
        boundStream(part);
        offset += size;
      }
      crowds.touch(id);
      return true;
    },
    loadMesh,
    // メッシュ (kizu の draw_mesh の引数)。basis は行優先の 3x3 (1/100000)、scale は 1/1000。
    // auras: その前の draw_mesh_aura (kizu の set_mesh_aura) の値 (色・強さ 1/1000・幅 mm・模様・足し算・秒 1/1000)。
    setMeshes(list$) {
      opticsPass.moving = false;
      behindPass.enabled = false;
      const used = [];
      const auraUsed = [];
      let auras = 0;
      lastMeshes = list$;
      meshBatchUsed.clear();
      copies.used.length = 0;
      looseCopies.used.length = 0;
      crowds.begin(1);
      bares.clear();
      looseBares.clear();
      const addAuras = (m) => {
        placeMesh(meshMatrix, m);
        for (const a of m.auras) {
          const j = auraUsed[m.id] ?? 0;
          auraUsed[m.id] = j + 1;
          const aura = auraCopy(m.id, j);
          aura.object.matrix.copy(meshMatrix);
          aura.object.matrixWorldNeedsUpdate = true;
          aura.uniforms.auraInverse.value.copy(meshMatrix).invert().premultiply(auraScale.makeScale(m.scale * M, m.scale * M, m.scale * M));
          aura.uniforms.auraColor.value.set(auraLinear((a.color >>> 16) & 255), auraLinear((a.color >>> 8) & 255), auraLinear(a.color & 255), a.strength / 1000);
          aura.uniforms.auraGlow.value.set(a.width / 1000, a.time / 1000, a.mode, a.blend);
          aura.nodes.forEach((node, part) => {
            node.renderOrder = AURA_ORDER + auras * 64 + part;
          });
          auras += 1;
        }
      };
      for (let index = 0; index < list$.length; index += 1) {
        const m = list$[index];
        if (!templates[m.id]) continue;
        const source = !dioramaActive && list$[index + 1]?.id === m.id && batchable(m) && batchSource(m.id);
        if (source) {
          let count = 1;
          while (count < meshBatchCapacity && index + count < list$.length) {
            const next = list$[index + count];
            if (next.id !== m.id || next.color !== m.color || next.glow !== m.glow ||
                next.specular !== m.specular || next.fresnel !== m.fresnel || !batchable(next)) break;
            count += 1;
          }
          if (count > 1) {
            updateMeshBatch(source, list$, index, count);
            index += count - 1;
            continue;
          }
        }
        const specular = m.specular ?? 1000;
        const fresnel = m.fresnel ?? specular;
        const k = used[m.id] ?? 0;
        used[m.id] = k + 1;
        const turn = meshTurn(m.id, k, dioramaActive || Boolean(m.glow !== 0 || m.color !== 0xffffff || specular !== 1000 || fresnel !== 1000 || m.coat || m.sway || m.surface || m.nearFade || m.clip || m.melts));
        const birth = meshBirth(m.id, k);
        const slot = m.id * DRESSES + dressOf(m, specular, fresnel);
        const crowd = crowdable(m) ? crowds.find(m.id) ?? holdMesh(m.id) : null;
        if (crowd && !(crowd.cuts && (gameInputs & 2) !== 0)) {
          putSpot(m);
          crowds.put(crowd, turn, birth, m.color, m.glow, specular, fresnel);
          if (crowd.loose) {
            const copy = meshCopy(looseCopies, crowd.loose, slot);
            placeMesh(copy.object.matrix, m);
            copy.object.matrixWorldNeedsUpdate = true;
            paint(copy, m.color, m.glow, specular, fresnel);
            turnCopy(copy, m.id, birth, turn);
            if (crowd.strict && turn === 0 && !looseBares.has(m.id)) {
              looseBares.add(m.id);
              const nodes = basesOf(m.id);
              copy.nodes.forEach((node, at) => {
                const base = nodes[node.userData.part ?? at];
                for (const material of [base.material].flat()) if (!material.transparent) crowds.apart(1, material.id, base.renderOrder > 0);
              });
            }
          }
          if (m.auras) addAuras(m);
          continue;
        }
        const copy = meshCopy(copies, templates[m.id], slot);
        placeMesh(copy.object.matrix, m);
        copy.object.matrixWorldNeedsUpdate = true;
        if (m.previous || copy.previous) {
          if (m.previous) {
            opticsPass.moving = true;
            copy.previous ??= new THREE.Matrix4();
            const [x, y, z, ...pose] = m.previous;
            placeMesh(copy.previous, { x, y, z, basis: pose.slice(0, 9), scale: pose[9] });
            copy.previous.multiply(meshMatrix.copy(copy.object.matrix).invert());
          } else copy.previous = null;
          copy.object.traverse(node => {
            if (node.isMesh) node.userData.gamePrevious = copy.previous;
          });
        }
        if ((m.surface || m.nearFade || m.clip || m.melts) && !copy.materials) copy.key = undefined;
        paint(copy, m.color, m.glow, specular, fresnel, m.coat, m.sway);
        turnCopy(copy, m.id, birth, turn);
        if (m.surface && !copy.game) {
          copy.game = {
            gameInverse: { value: new THREE.Matrix4() },
            gameId: { value: 0 }, gameParams: { value: new THREE.Vector4() },
            ...behindPass.uniforms,
          };
          for (const { material } of copy.materials) {
            if (!material.isMeshStandardMaterial) continue;
            material.userData.game = copy.game;
            if (!copy.csg && !copy.specular) withCode(material);
            material.needsUpdate = true;
          }
        }
        if (copy.game) {
          copy.game.gameId.value = m.surface?.[0] ?? 0;
          const late = GAME_BEHIND.includes(copy.game.gameId.value);
          if (late) behindPass.enabled = true;
          if (late !== copy.late) {
            copy.late = late;
            copy.object.traverse((node) => { if (!node.isLight) node.layers.set(late ? BEHIND_LAYER : 0); });
            for (const { material } of copy.materials) {
              material.userData.gameLate = late;
              material.needsUpdate = true;
            }
          }
          if (m.surface) {
            copy.game.gameParams.value.fromArray(m.surface, 1).multiplyScalar(M);
            copy.game.gameInverse.value.copy(copy.object.matrix).invert();
          }
        }
        applyNearFade(copy, m.nearFade);
        applyMeshCuts(copy, m);
        const hasMorphs = Boolean(m.morphs && m.morphs.length > 0);
        if (hasMorphs || copy.hadMorphs) {
          applyMorphs(copy.object, m.morphs);
          copy.hadMorphs = hasMorphs;
        }
        standApart(copy, m, birth, turn);
        if (m.auras) addAuras(m);
      }
      for (const [source, pool] of meshBatchPools) {
        const usedCount = meshBatchUsed.get(source) ?? 0;
        for (let k = usedCount; k < pool.length; k += 1) pool[k].object.visible = false;
      }
      hideUnused(copies);
      hideUnused(looseCopies);
      auraCopies.forEach((pool, id) => {
        for (let k = auraUsed[id] ?? 0; k < pool.length; k += 1) pool[k].object.visible = false;
      });
    },
    // 粒 (kizu の draw_burst の引数)。
    setBursts(list$) {
      let n = 0;
      for (const b of list$) {
        const [spread, fixedGravity, grow] = BURSTS[b.kind] ?? BURSTS[0];
        const motion = b.motion ?? { gravity: 0, drag: 0, floor: 0, bounce: 0, flags: 0 };
        const gravity = b.motion ? motion.gravity * M : fixedGravity;
        const floor = (motion.flags & 1) !== 0;
        const add = (motion.flags & 2) !== 0 ? 1 : 0;
        const streak = b.streak && b.streak.width > 0 ? b.streak : null;
        const t = b.age * M;
        const fade = Math.max(0, 1 - b.age / Math.max(b.life, 1));
        color.setHex(b.color).multiplyScalar(1 + (b.streak?.glow ?? 0) * M);
        for (let i = 0; i < b.count && n < MAX_PARTICLES; i += 1) {
          const h = b.seed * 131 + i * 7;
          let dx = b.dx * M + (unit(h + 1) - 0.5) * 2 * spread;
          let dy = b.dy * M + (unit(h + 2) - 0.5) * 2 * spread;
          let dz = b.dz * M + (unit(h + 3) - 0.5) * 2 * spread;
          const length = Math.hypot(dx, dy, dz) || 1;
          const pace = b.speed * M * (0.5 + 0.5 * unit(h + 4));
          const reach = pace * t;
          let v = [(dx / length) * pace, (dy / length) * pace + gravity * t, (dz / length) * pace];
          if (motion.drag !== 0 || floor) {
            const path = puffPath([b.x * M, b.y * M, b.z * M], [(dx / length) * pace, (dy / length) * pace, (dz / length) * pace], motion.drag * M, gravity, t, floor, motion.floor * M, motion.bounce * M);
            position.set(path[0], path[1], path[2]);
            v = [path[3], path[4], path[5]];
          } else {
            position.set(b.x * M + (dx / length) * reach, b.y * M + (dy / length) * reach + (gravity * t * t) / 2, b.z * M + (dz / length) * reach);
          }
          particleLooks.array[2 * n] = add;
          particleLooks.array[2 * n + 1] = streak ? Math.min(fade, 0.998) : 0.9;
          if (streak) {
            const [a0, a1, a2, d0, d1, d2, c0, c1, c2, thin, long] = streakOf(v, [dx / length, dy / length, dz / length], streak.k * M, streak.minLen * M, streak.width * M);
            matrix.set(a0 * thin, d0 * long, c0 * thin, position.x, a1 * thin, d1 * long, c1 * thin, position.y, a2 * thin, d2 * long, c2 * thin, position.z, 0, 0, 0, 1);
          } else {
            const size = Math.max(b.size * M * (grow > 0 ? 1 + grow * (1 - fade) : fade), 1e-4);
            scale.set(size, size, size);
            matrix.compose(position, rotation.identity(), scale);
          }
          particles.setMatrixAt(n, matrix);
          particles.setColorAt(n, color);
          n += 1;
        }
      }
      particles.count = n;
      if (n > 0) {
        markRange(particles.instanceMatrix, n * 16);
        markRange(particleLooks, n * 2);
        markRange(particles.instanceColor, n * 3);
      }
    },
    // 板の粒 (kizu の draw_puff_value / draw_mote_value) とカメラ (mm)。場面の光 (setEnv) の後に呼ぶ。
    setPuffs(groups, camera, moteGroups = [], resonance = null) {
      const sky = hemisphere.color;
      const ground = hemisphere.groundColor;
      const a = hemisphere.intensity * 0.5;
      const s = light.intensity;
      puffLight.value.set(
        ((sky.r + ground.r) * a + light.color.r * s) / Math.PI,
        ((sky.g + ground.g) * a + light.color.g * s) / Math.PI,
        ((sky.b + ground.b) * a + light.color.b * s) / Math.PI,
      );
      puffSunCol.value.set(light.color.r * s, light.color.g * s, light.color.b * s);
      puffSkyCol.value.set(sky.r * hemisphere.intensity, sky.g * hemisphere.intensity, sky.b * hemisphere.intensity);
      puffGroundCol.value.set(ground.r * hemisphere.intensity, ground.g * hemisphere.intensity, ground.b * hemisphere.intensity);
      puffDepthNeeded = false;
      const eye = camera.eye.map((v) => v * M);
      const front = camera.target.map((v, k) => v * M - eye[k]);
      const length = Math.max(Math.hypot(front[0], front[1], front[2]), 0.000001);
      for (let k = 0; k < 3; k += 1) front[k] /= length;
      let total = 0;
      let usedGroups = 0;
      const fillSlot = (isMote, group) => {
        const mesh = puffGroups[usedGroups] ?? (puffGroups[usedGroups] = puffGroup());
        usedGroups += 1;
        mesh.material.uniforms.puffAdd.value = group[0] === 1 ? 1 : 0;
        const gv = isMote ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] : puffGroupVol(group);
        mesh.material.uniforms.puffVolA.value.set(gv[0], gv[1], gv[2], gv[3]);
        mesh.material.uniforms.puffVolB.value.set(gv[4], gv[5], gv[6], gv[7]);
        mesh.material.uniforms.puffVolC.value.set(gv[8], gv[9], gv[10], gv[11]);
        const count = isMote ? moteFill(group, eye, front, resonance, puffValues) : puffFill(group, eye, front, puffValues);
        const n = Math.min(count, 4096 - total);
        total += n;
        if (n > 0 && gv[1] > 0) puffDepthNeeded = true;
        const low = [1e30, 1e30, 1e30];
        const high = [-1e30, -1e30, -1e30];
        const [pa, pb, pc, pd, pe] = ["pa", "pb", "pc", "pd", "pe"].map((name) => mesh.geometry.getAttribute(name));
        for (let j = 0; j < n; j += 1) {
          const at = j * 20;
          for (let c = 0; c < 3; c += 1) {
            low[c] = Math.min(low[c], puffValues[at + c]);
            high[c] = Math.max(high[c], puffValues[at + c]);
          }
          for (let c = 0; c < 4; c += 1) {
            pa.array[j * 4 + c] = puffValues[at + c];
            pb.array[j * 4 + c] = puffValues[at + 4 + c];
            pc.array[j * 4 + c] = puffValues[at + 8 + c];
            pd.array[j * 4 + c] = puffValues[at + 12 + c];
            pe.array[j * 4 + c] = puffValues[at + 16 + c];
          }
        }
        mesh.position.set((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2);
        if (n > 0) {
          for (const attribute of [pa, pb, pc, pd, pe]) markRange(attribute, n * 4);
        }
        mesh.geometry.instanceCount = n;
        mesh.visible = n > 0;
      };
      for (const group of groups) if (group) fillSlot(false, group);
      for (const group of moteGroups) if (group) fillSlot(true, group);
      for (let g = usedGroups; g < puffGroups.length; g += 1) puffGroups[g].visible = false;
    },
    setResonance(res) {
      if (!res) {
        dioramaShared.kegaResC.value.set(1, 0, 0, 0);
        lightBreath = 1;
        opticsPass.material.uniforms.sunScreen.value.w = 1;
        return;
      }
      activateDiorama();
      const t = res[0] * M;
      const phase = res[2] * M;
      const bass = res[3] * M;
      const mid = res[4] * M;
      const high = res[5] * M;
      const wx = res[6] * M;
      const wz = res[7] * M;
      const freq = res[8] * M;
      const amp = res[9] * M;
      const pulse = res[10] * M;
      dioramaShared.kegaResA.value.set(t, phase, bass, mid);
      dioramaShared.kegaResB.value.set(high, wx, wz, freq);
      dioramaShared.kegaResC.value.set(amp, pulse, 1, 0);
      lightBreath = 1 + pulse * (0.35 * bass + 0.2 * Math.sin(phase * 6.2831853));
      opticsPass.material.uniforms.sunScreen.value.w = 1 + pulse * (0.28 * bass + 0.16 * Math.sin(phase * 6.2831853));
    },
    setPasses,
    setOptics(opt) {
      if (!opt) {
        dioramaShared.kegaOptContact.value.set(0, 0.45, 0, 0);
        opticsPass.material.uniforms.dofA.value.x = 0;
        opticsPass.material.uniforms.raysA.value.x = 0;
        opticsBaseActive = false;
        opticsBaseDepth = false;
        syncOpticsPass();
        return;
      }
      const contactStrength = opt[7] * M;
      if (contactStrength > 0) activateDiorama();
      dioramaShared.kegaOptContact.value.set(contactStrength, Math.max(opt[8] * M, 0.05), opt[9] * M, contactStrength > 0 ? 1 : 0);
      const dofStrength = opt[0] * M;
      const raysStrength = opt[10] * M;
      const active = dofStrength > 0 || raysStrength > 0;
      opticsBaseActive = active;
      opticsBaseDepth = (dofStrength > 0 && opt[5] > 0) || raysStrength > 0;
      opticsPass.material.uniforms.dofA.value.set(dofStrength, opt[1] * M, opt[2] * M, opt[3] * M);
      opticsPass.material.uniforms.dofB.value.set(opt[4] * M, opt[5] * M, opt[6] * M, 0);
      opticsPass.material.uniforms.raysA.value.set(raysStrength, opt[11] * M, opt[12] * M, 0);
      const col = opt[13] >>> 0;
      opticsPass.material.uniforms.raysColor.value.set(((col >> 16) & 255) / 255, ((col >> 8) & 255) / 255, (col & 255) / 255);
      syncOpticsPass();
    },
    setFilmLens(values) {
      if (!values && !filmActive) return;
      const u = opticsPass.material.uniforms;
      const v = values ?? new Array(20).fill(0);
      u.film_lens.value.set(v[0] * M, v[1] * M, v[2] * M, v[3] * M);
      u.film_finish.value.set(v[4] * M, v[5] * M, v[6], v[7] * M);
      u.film_x.value.set(v[8] * 1e-6, v[9] * 1e-6, v[10] * 1e-6, v[11] * M);
      u.film_y.value.set(v[12] * 1e-6, v[13] * 1e-6, v[14] * 1e-6, v[15] * M);
      u.film_z.value.set(v[16] * 1e-6, v[17] * 1e-6, v[18] * 1e-6, v[19] * M);
      filmDepth = v[1] > 0 || v[7] > 0;
      filmActive = filmDepth || v[2] > 0 || v[4] > 0 || v[5] > 0;
      syncOpticsPass();
    },
    setShockwaves(list$) {
      opticsPass.swList = list$ ?? [];
      swActive = opticsPass.swList.length > 0;
      swDepthNeeded = false;
      for (let i = 0; i < opticsPass.swList.length; i += 1) {
        if (opticsPass.swList[i] && opticsPass.swList[i][11] > 0) {
          swDepthNeeded = true;
          break;
        }
      }
      syncOpticsPass();
    },
    setContacts(list$) {
      const n = Math.min(list$.length, 32);
      if (n > 0) activateDiorama();
      dioramaShared.kegaContactCount.value = n;
      for (let i = 0; i < n; i += 1) {
        const c = list$[i];
        dioramaShared.kegaContactPos.value[i].set(c.x * M, c.y * M, c.z * M, 1 / Math.max(c.rx * M, 0.05));
        dioramaShared.kegaContactMeta.value[i].set(1 / Math.max(c.rz * M, 0.05), c.strength * M, Math.max(c.softness * M, 0.05), 0);
      }
    },
    setShafts(list$) {
      const n = Math.min(list$.length, MAX_SHAFTS);
      if (n === 0) {
        shaftMesh.visible = false;
        shaftGeometry.instanceCount = 0;
        return;
      }
      const [sa, sb, sc, sd] = ["sa", "sb", "sc", "sd"].map((name) => shaftGeometry.getAttribute(name));
      for (let i = 0; i < n; i += 1) {
        const s = list$[i];
        const rgb = puffRgb(s[9] >>> 0);
        sa.array[i * 4] = s[0] * M;
        sa.array[i * 4 + 1] = s[1] * M;
        sa.array[i * 4 + 2] = s[2] * M;
        sa.array[i * 4 + 3] = s[6] * M;
        sb.array[i * 4] = s[3] * M;
        sb.array[i * 4 + 1] = s[4] * M;
        sb.array[i * 4 + 2] = s[5] * M;
        sb.array[i * 4 + 3] = s[7] * M;
        sc.array[i * 4] = rgb[0];
        sc.array[i * 4 + 1] = rgb[1];
        sc.array[i * 4 + 2] = rgb[2];
        sc.array[i * 4 + 3] = s[10] * M;
        sd.array[i * 4] = s[8] * M;
        sd.array[i * 4 + 1] = s[11] * M;
        sd.array[i * 4 + 2] = s[11] < 0 ? s[14] : s[12] * M;
        sd.array[i * 4 + 3] = s[13] * M;
      }
      for (const attr of [sa, sb, sc, sd]) markRange(attr, n * 4);
      shaftGeometry.instanceCount = n;
      shaftMesh.visible = true;
    },
    // 解析水面 (kizu の draw_water_value・draw_water_ripple・draw_water_obstacle)。
    setWaters(waters = [], ripples = [], obstacles = []) {
      const sunCol = [light.color.r * light.intensity, light.color.g * light.intensity, light.color.b * light.intensity];
      const hemiSky = [hemisphere.color.r * hemisphere.intensity, hemisphere.color.g * hemisphere.intensity, hemisphere.color.b * hemisphere.intensity];
      const hemiGround = [hemisphere.groundColor.r * hemisphere.intensity, hemisphere.groundColor.g * hemisphere.intensity, hemisphere.groundColor.b * hemisphere.intensity];
      const zen = sky.material.uniforms.zenith.value;
      const hor = sky.material.uniforms.horizon.value;
      const ripCount = Math.min(ripples.length, 16);
      const obsCount = Math.min(obstacles.length, 16);
      waters.forEach((w, g) => {
        const mesh = waterMeshes[g] ?? (waterMeshes[g] = waterMesh());
        const u = mesh.material.uniforms;
        u.wPlace.value.set(w[0] * M, w[1] * M, w[2] * M, w[5] * M);
        u.wSize.value.set(w[3] * M, w[4] * M, w[11] * M, w[14] * M);
        u.wWave.value.set(w[6] * M, w[7] * M, w[8] * M, w[9] * M);
        u.wSlope.value.set(w[12] * M, w[13] * M, w[10] * M, w[18] * M);
        u.wOptics.value.set(w[19] * M, w[20] * M, w[21] * M, w[22] * M);
        const bed = puffRgb(w[15]);
        const shallow = puffRgb(w[16]);
        const deep = puffRgb(w[17]);
        u.wBed.value.set(bed[0], bed[1], bed[2], w[23] * M);
        u.wShallow.value.set(shallow[0], shallow[1], shallow[2], ripCount);
        u.wDeep.value.set(deep[0], deep[1], deep[2], obsCount);
        for (let i = 0; i < ripCount; i += 1) {
          const r = ripples[i];
          u.wRippleA.value[i].set(r.x * M, r.z * M, r.birth * M, r.strength * M);
          u.wRippleB.value[i].set(r.speed * M, r.wavelength * M, r.decay * M, 0);
        }
        for (let i = 0; i < obsCount; i += 1) {
          const o = obstacles[i];
          u.wObstacle.value[i].set(o.x * M, o.z * M, o.radius * M, o.slope * M);
        }
        u.wSunCol.value.set(sunCol[0], sunCol[1], sunCol[2]);
        u.wHemiSky.value.set(hemiSky[0], hemiSky[1], hemiSky[2]);
        u.wHemiGround.value.set(hemiGround[0], hemiGround[1], hemiGround[2]);
        u.wSkyZen.value.copy(zen);
        u.wCloudLit.value.copy(sky.material.uniforms.cloudColor.value);
        u.wCloudDark.value.copy(sky.material.uniforms.cloudShade.value);
        u.wSkyMeta.value.z = sky.material.uniforms.cloudAmount.value;
        u.wSkyHor.value.copy(hor);
        mesh.visible = true;
      });
      for (let g = waters.length; g < waterMeshes.length; g += 1) waterMeshes[g].visible = false;
    },
    // そのフレームの日の向き (kizu の set_sun。高さと方角 (度)・沈んだ後に残る光の割合の 100 万倍)。null なら Look のまま。
    // setEnv (日の強さに残る光を掛ける) と setSky (映り込みの環境マップを作り直す) より前に呼ぶ。
    setSun(next) {
      if (!next && !sunMoved) return;
      sunMoved = next !== null;
      sunLeft = next ? next.fade / 1000000 : 1;
      const elevation = next ? next.elevation / 1000000 : spec.sun.elevation;
      const azimuth = next ? next.azimuth / 1000000 : spec.sun.azimuth;
      sunWay(sun, elevation, azimuth);
      sunUnit.copy(sun).normalize();
      turnShadow();
      const turn = next && spec.reflect ? mirrorTurn(azimuth) : 0;
      Object.assign(sunShared.kegaSunWay.value, next ? { x: sun.x, y: sun.y, z: sun.z, w: turn - Math.floor(turn) } : { x: 0, y: 0, z: 0, w: 0 });
      const up = Math.round((elevation - spec.sun.elevation) / SUN_STEP);
      const around = Math.round((azimuth - spec.sun.azimuth) / SUN_STEP);
      sunKey = up === 0 && around === 0 ? "" : `sun${up},${around}`;
      envElevation = spec.sun.elevation + up * SUN_STEP;
      envAzimuth = spec.sun.azimuth + around * SUN_STEP;
    },
    // 場面の光 (kizu の set_env の引数)。null なら始めの設定のまま。
    setEnv(env) {
      envMoved = env !== null;
      hemisphere.color.setHex(env ? env.sky : spec.ambient.sky);
      hemisphere.groundColor.setHex(env ? env.ground : spec.ambient.ground);
      hemisphere.intensity = env ? env.ambient * M : spec.ambient.intensity;
      light.color.setHex(env ? env.sunColor : spec.sun.color);
      const sunPower = env ? env.sunPower * M : spec.sun.intensity;
      light.intensity = sunPower * sunLeft;
      Object.assign(sunShared.kegaSunTint.value, { x: light.color.r * light.intensity, y: light.color.g * light.intensity, z: light.color.b * light.intensity });
      const sunRgb = puffRgb(env ? env.sunColor : spec.sun.color);
      dioramaShared.kegaSunColor.value.set(sunRgb[0] * light.intensity, sunRgb[1] * light.intensity, sunRgb[2] * light.intensity);
      renderer.toneMappingExposure = env ? env.exposure * M : spec.exposure;
      if (spec.shade) skyProbe.sh.coefficients[7].x = renderer.toneMappingExposure;
      if (spec.procedural) {
        const next = sunSky(light.color.getHex(), sunPower);
        sky.material.uniforms.sunSky.value.set(...next);
        skyProbe.sh.coefficients[8].set(...next);
      }
    },
    // そのフレームの空と霞 (kizu の set_sky の引数。色は 1000 倍、距離は mm)。null なら Look のまま。
    // 映り込みの環境マップは色を丸めた鍵が変わった時だけ作り直す (値だけで決まるので、同じ入力からは同じ絵)。set_sun を呼ぶコマは向きの鍵だけで作り、色は毎回足す。
    setSky(next) {
      const zenith = next ? next.zenith.map((v) => v * M) : spec.sky.zenith;
      const horizon = next ? next.horizon.map((v) => v * M) : spec.sky.horizon;
      sky.material.uniforms.zenith.value.set(...zenith);
      sky.material.uniforms.horizon.value.set(...horizon);
      linearFog.color.setHex(next ? next.fogColor : spec.fog.color);
      linearFog.near = next ? next.fogNear * M : spec.fog.near;
      linearFog.far = next ? next.fogFar * M : spec.fog.far;
      if (spec.skyFill) setSkyFill(skyProbe, spec.skyFill, zenith, horizon, spec.sky.ground, spec.skyLight);
      skyProbe.sh.coefficients[4].y = linearFog.near;
      Object.assign(sunShared.kegaHaze.value, { x: linearFog.near, y: next || envMoved || sunMoved ? 1 : 0 });
      if (spec.shade) setGodotSky(skyProbe, zenith, horizon, renderer.toneMappingExposure, skyProbe.sh.coefficients[8].toArray());
      const round = (c) => c.map((v) => Math.round(v / SKY_STEP));
      const scaled = (c, unit) => c.map((v) => v * unit * spec.skyLight);
      const moved = sunMoved && (next || sunKey);
      const key = moved ? `day${zenith},${horizon}${sunKey}` : next ? [...round(zenith), ...round(horizon)].join(",") : "";
      if (key === skyKey) return;
      skyKey = key;
      if (mirror && !mirrorSky) return;
      if (moved) {
        skyBlend ??= makeSkyBlend(renderer, bakeWeights());
        skyWorn = skyBlend(bakeSky(`day${sunKey}`, [0, 0, 0], [0, 0, 0]), scaled(zenith, 1), scaled(horizon, 1));
      } else {
        skyWorn = key === "" ? lookEnvironment : bakeSky(key, scaled(round(zenith), SKY_STEP), scaled(round(horizon), SKY_STEP));
      }
      if (mirror) mirror.mixSky(skyWorn, mirrorTurn(envAzimuth));
      else scene.environment = skyWorn;
    },
    // 映り込みの絵 (Look の reflect_image)。images は重ねる絵と同じ並び。最初のコマを描く前に渡し、言語を替えて絵が替わった時も渡す。
    setReflect(images) {
      if (!spec.reflect) return;
      const image = images[spec.reflect.image] ?? null;
      if (image !== null && image === mirrorImage) return;
      mirrorImage = image;
      if (!image || !mirrorFits(image.naturalWidth ?? image.width, image.naturalHeight ?? image.height)) {
        console.warn("look: reflect_image の番号の絵が無いか tools/reflect.py の絵 (横 4 : 縦 3) でないので、風景の映り込み無しで描く");
        return;
      }
      if (mirror) mirror.dispose();
      else mirrorChunks(spec);
      mirror = makeMirror(renderer, spec, image, mirrorSky ? skyWorn : null, mirrorTurn(envAzimuth));
      scene.environment = mirror.texture;
    },
    // そのフレームの雲 (kizu の set_clouds。量・日の当たる色・陰の色の千倍)。null なら Look のまま。水の映り込みは setWaters が同じ値を写す。
    setClouds(next) {
      const u = sky.material.uniforms;
      u.cloudAmount.value = next ? next[0] * M : spec.sky.clouds.amount;
      u.cloudColor.value.set(...(next ? next.slice(1, 4).map((v) => v * M) : spec.sky.clouds.color));
      u.cloudShade.value.set(...(next ? next.slice(4, 7).map((v) => v * M) : spec.sky.clouds.shade));
    },
    // そのフレームの指数の霞の濃さ (kizu の set_fog_density。1/m の 100 万倍)。null なら Look のまま。0 なら直線の霞。
    setFog(density) {
      expFog.density = density === null ? spec.fog.density : density / 1000000;
      scene.fog = expFog.density > 0 ? expFog : linearFog;
    },
    // 影の範囲を見ている所に合わせる。
    // 影の地図の 1 画素の刻みで動かす (見ている所が少し動くたびに影の縁が揺れないように)。
    follow(x, z, y = view.position.y) {
      followNear(x, y, z);
      const height = spec.physical ? y : 0;
      const deep = spec.shadow.far;
      const back = Math.min(120, Math.max(deep - 120, deep / 2 + (y - height) * sun.y));
      followShadow(light, x, height, z, texel, back);
      if (farLight) followShadow(farLight, x, height, z, (outer * 2) / spec.shadow.outerSize, halfDepth + 1);
    },
    setSize(width, height, ratio) {
      if (!(width > 0 && height > 0)) return;
      const safeRatio = ratio > 0 ? ratio : 1;
      // WHY: 細かさと大きさを別々に替えると、間に「前の大きさ × 新しい細かさ」の canvas が 1 度作られ、大きな画像では電話のメモリを使い切る。
      renderer.setDrawingBufferSize(width, height, safeRatio);
      composer.setPixelRatio(safeRatio);
      composer.setSize(width, height);
      view.aspect = width / height;
      view.updateProjectionMatrix();
    },
    // WHY: 描きながら 1 つずつリンクを待つと待ち時間が足し算になり、その間は頁も止まる。描かずに 1 コマ回して要る物を集め、一度に始める。
    async prepare(heard) {
      const behind = backstageOf(() => this.render());
      const passes = [];
      const { renderBufferDirect } = renderer;
      renderer.renderBufferDirect = (camera, from, _geometry, material, object) => {
        const target = renderer.getRenderTarget();
        const { mask } = camera.layers;
        let pass = passes.find((one) => one.from === from && one.target === target && one.mask === mask);
        if (!pass) passes.push((pass = { from, target, mask, draws: [] }));
        pass.draws.push({ object, material, side: material.side });
      };
      try {
        this.render();
      } finally {
        renderer.renderBufferDirect = renderBufferDirect;
      }
      const plain = { isScene: true, fog: null, environment: null, traverseVisible: (each) => scene.traverseVisible(each) };
      const layers = new THREE.Layers();
      for (const { from, target, mask, draws } of passes) {
        layers.mask = mask;
        renderer.setRenderTarget(target);
        // WHY: メッシュを Object.create の親にすると、V8 がその型を 1 つずつ分けて後の毎コマが遅くなるので、材質を替えて渡し、戻す。
        const traverse = (each) => {
          for (const { object, material, side } of draws) {
            const kept = { worn: object.material, side: material.side };
            object.material = material;
            material.side = side;
            each(object);
            object.material = kept.worn;
            material.side = kept.side;
          }
        };
        renderer.compile({ traverseVisible() {}, traverse }, { layers }, from ?? plain);
      }
      renderer.setRenderTarget(null);
      // WHY: three.js は面の向きだけの違いではプログラムを選び直さないので、用意しない時と同じ物を描く時に選ばせる。
      for (const material of new Set(passes.flatMap(({ draws }) => draws.map((draw) => draw.material)))) material.needsUpdate = true;
      const { programs } = renderer.info;
      const all = programs.length * 2;
      for (let ready = -1; ready < programs.length; ) {
        ready = programs.filter((program) => program.isReady()).length;
        heard(ready, all);
        if (ready < programs.length) await new Promise((done) => setTimeout(done, 4));
      }
      // WHY: 使い始めも 1 本ずつ GPU の用意を待つので、見えない所で小分けに済ませ、間で頁に戻る。
      for (let left = behind?.rehearse() ?? 0; left > 0; left = behind.rehearse()) {
        heard(all - left, all);
        await new Promise((done) => setTimeout(done));
      }
      heard(all, all);
    },
    show(live) {
      const behind = backstageOf(() => this.render());
      if (behind) return behind.show(live);
      this.render();
      return true;
    },
    render() {
      if (relay) {
        relay = false;
        this.setBoxes(lastBoxes);
        this.setMeshes(lastMeshes);
      }
      if (crowding && !crowds.usable()) {
        crowding = false;
        this.setBoxes(lastBoxes);
        this.setMeshes(lastMeshes);
      }
      crowds.fill();
      opticsPass.motionActive = (gameInputs & 2) !== 0 && opticsPass.moving;
      if (puffDepthNeeded || behindPass.enabled || (gameInputs & 1) || opticsPass.motionActive) opticsPass.renderDepth(renderer);
      else if (activePasses) renderer.getDrawingBufferSize(opticsPass.bufSize);
      for (let i = 0; i < activePasses; ++i) {
        const u = gamePasses[i].uniforms;
        u.gamePlanes.value.set(view.near, view.far, 1 / view.projectionMatrix.elements[5]);
        u.hasMotion.value = opticsPass.motionActive;
      }
      if (puffDepthNeeded) {
        puffPlanes.value.set(view.near, view.far);
        renderer.getDrawingBufferSize(puffViewport.value);
      }
      try {
        composer.render();
      } finally {
        opticsPass.depthReady = false;
      }
    },
  };
}
