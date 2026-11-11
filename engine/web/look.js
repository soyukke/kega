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
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const M = 1 / 1000;
const CAPACITY = 1024;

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

// 光と空。kizu の Look (engine/kizu/engine/look.kizu) を look_values の順の数の列で受け取る (wasm の look が give_look で渡す)。
// sun: 太陽の高さと方角 (度)・色・強さ。ambient: 空と地面からの光。sky: 空の色 (天頂・地平線・地面)、太陽のにじみ (glow)、
// 太陽の玉の強さ (disk)、地平線から天頂への色の移り方 (curve)、雲 (clouds。amount が 0 なら出さない)。fog: 霞。exposure: 露出。
// bloom: 光のにじみ。shadow: 影の地図の大きさ・見ている所からの範囲 (m)・奥行き。
// finish: 仕上げ (変えない値なら掛けない)。skyLight: 空から届く光と映り込みの割合。occlusion: 物が込み合った所を暗くする (0 なら掛けない)。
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
    fog: { color: v[29], near: v[30], far: v[31] },
    exposure: v[32],
    shadow: { size: v[33], range: v[34], far: v[35] },
    finish: plain ? null : finish,
    skyLight: v[39],
    occlusion: v[43] > 0 ? { strength: v[43], reach: v[44] } : null,
    bloom: { strength: v[45], radius: v[46], threshold: v[47] },
  };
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
function makeSky(sun, spec) {
  const clouds = spec.clouds;
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sun: { value: sun.clone() },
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
        color += glowColor * pow(glow, 600.0) * disk;
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), material);
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (renderer, scene, camera) => mesh.position.copy(camera.position);
  return mesh;
}

// 仕上げ: 四隅を暗くし、鮮やかさと明暗の差を変え、暗い所に色を足す (光の計算の後、表示の色に直す前に掛ける)。
function finishPass(spec) {
  return new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      vignette: { value: spec.vignette ?? 0 },
      saturation: { value: spec.saturation ?? 1 },
      contrast: { value: spec.contrast ?? 1 },
      lift: { value: new THREE.Vector3(...(spec.lift ?? [0, 0, 0])) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float vignette;
      uniform float saturation;
      uniform float contrast;
      uniform vec3 lift;
      varying vec2 vUv;
      void main() {
        vec4 texel = texture2D(tDiffuse, vUv);
        vec3 color = texel.rgb;
        float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
        color = mix(vec3(luma), color, saturation);
        color = max((color - 0.18) * contrast + 0.18, 0.0);
        color += lift * (1.0 - smoothstep(0.0, 0.5, luma));
        vec2 q = vUv - 0.5;
        color *= 1.0 - vignette * smoothstep(0.25, 0.85, dot(q, q) * 2.0);
        gl_FragColor = vec4(color, texel.a);
      }`,
  });
}

// 物が込み合った所を暗くする: 奥行きだけを下描きし、まわりの物にどれだけ囲まれているかを出して、描いた絵に掛ける。
// 向きは 4x4 画素の模様で変え、掛ける時に 4x4 を平均してならす (乱数を使わないので毎回同じ絵になる)。
class OcclusionPass extends Pass {
  constructor(scene, view, spec) {
    super();
    this.scene = scene;
    this.view = view;
    this.depth = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.depth.depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
    this.open = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.plain = new THREE.MeshBasicMaterial({ colorWrite: false });
    this.hidden = [];
    const vertexShader = `
      void main() {
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`;
    this.measure = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: this.depth.depthTexture },
        size: { value: new THREE.Vector2(1, 1) },
        lens: { value: new THREE.Vector4(1, 1, 0.1, 1500) },
        strength: { value: spec.strength },
        reach: { value: spec.reach },
      },
      vertexShader,
      fragmentShader: `
        uniform sampler2D tDepth;
        uniform vec2 size;
        uniform vec4 lens;
        uniform float strength;
        uniform float reach;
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
          float span = min(reach * size.y * 0.5 / (lens.x * p.z), size.y * 0.07);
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
    this.depth.setSize(width, height);
    this.open.setSize(width, height);
    this.measure.material.uniforms.size.value.set(width, height);
    this.apply.material.uniforms.size.value.set(width, height);
  }
  render(renderer, writeBuffer, readBuffer) {
    const { scene, view, hidden } = this;
    hidden.length = 0;
    scene.traverseVisible((node) => {
      if ((node.isMesh || node.isPoints || node.isSprite || node.isLine) && node.material && (node.material.transparent || node.material.depthWrite === false)) hidden.push(node);
    });
    for (const node of hidden) node.visible = false;
    const background = scene.background;
    const shadows = renderer.shadowMap.autoUpdate;
    scene.background = null;
    scene.overrideMaterial = this.plain;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.depth);
    renderer.clear();
    renderer.render(scene, view);
    scene.overrideMaterial = null;
    scene.background = background;
    renderer.shadowMap.autoUpdate = shadows;
    for (const node of hidden) node.visible = true;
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
// values: 光と空 (kizu の Look の数の列。lookOf)。
export function createLook(canvasHost, materials = {}, values) {
  const spec = lookOf(values);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = spec.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  canvasHost.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const view = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 1500);

  // 空。夕方前の低めの太陽で、影を長く、色を暖かくする。映り込み用の環境マップも同じ空から作る。
  const sun = new THREE.Vector3().setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - spec.sun.elevation),
    THREE.MathUtils.degToRad(spec.sun.azimuth),
  );
  const sky = makeSky(sun, spec.sky);
  scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  skyScene.add(makeSky(sun, dimmedSky(spec.sky, spec.skyLight)));
  scene.environment = pmrem.fromScene(skyScene, 0.02).texture;
  scene.fog = new THREE.Fog(spec.fog.color, spec.fog.near, spec.fog.far);

  const hemisphere = new THREE.HemisphereLight(spec.ambient.sky, spec.ambient.ground, spec.ambient.intensity);
  scene.add(hemisphere);
  const light = new THREE.DirectionalLight(spec.sun.color, spec.sun.intensity);
  light.castShadow = true;
  light.shadow.mapSize.set(spec.shadow.size, spec.shadow.size);
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.03;
  const reach = spec.shadow.range;
  Object.assign(light.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: spec.shadow.far });
  scene.add(light, light.target);
  const shadowRight = new THREE.Vector3(sun.z, 0, -sun.x).normalize();
  const shadowUp = new THREE.Vector3().crossVectors(sun, shadowRight).normalize();
  const texel = (reach * 2) / spec.shadow.size;
  const snap = (v) => Math.round(v / texel) * texel;

  const specs = { ...engineMaterials(), ...materials };
  const list = [];
  const meshes = [];
  for (const [id, spec] of Object.entries(specs)) {
    const kind = Number(id);
    list[kind] = spec.material;
    if (spec.batched === false) continue;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), spec.material, CAPACITY);
    mesh.castShadow = spec.casts === true;
    mesh.receiveShadow = spec.receives !== false;
    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);
    meshes[kind] = mesh;
  }

  // 縁のギザギザをならす: 途中の描画先を 4 倍の MSAA にする (renderer の antialias は途中の描画先には効かない)。
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
  composer.addPass(new RenderPass(scene, view));
  if (spec.occlusion) composer.addPass(new OcclusionPass(scene, view, spec.occlusion));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), spec.bloom.strength, spec.bloom.radius, spec.bloom.threshold);
  composer.addPass(bloom);
  if (spec.finish) composer.addPass(finishPass(spec.finish));
  composer.addPass(new OutputPass());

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
  // 模様の付いた材質は、模様ごと写す (clone は onBeforeCompile を写さない)。
  function copyOf(material) {
    const copy = material.clone();
    copy.onBeforeCompile = material.onBeforeCompile;
    copy.customProgramCacheKey = material.customProgramCacheKey;
    return copy;
  }
  function extra(k, kind) {
    let mesh = extras[k];
    if (!mesh) {
      mesh = new THREE.Mesh(box, copyOf(list[kind]));
      mesh.frustumCulled = false;
      scene.add(mesh);
      extras[k] = mesh;
    }
    if (mesh.userData.kind !== kind) {
      mesh.material.dispose();
      mesh.material = copyOf(list[kind]);
      mesh.renderOrder = specs[kind].top ? 10 : 0;
      mesh.userData.kind = kind;
    }
    mesh.visible = true;
    return mesh;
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
  const copies = [];
  const tint = new THREE.Color();
  function meshCopy(id, k) {
    copies[id] ??= [];
    let copy = copies[id][k];
    if (!copy) {
      const object = templates[id].clone();
      object.matrixAutoUpdate = false;
      object.frustumCulled = false;
      scene.add(object);
      copy = { object, materials: null, key: 0 };
      copies[id][k] = copy;
    }
    copy.object.visible = true;
    return copy;
  }
  function paint(copy, color$, glow) {
    const key = glow > 0 || color$ !== 0xffffff ? color$ * 1024 + glow : 0;
    if (copy.key === key) return;
    copy.key = key;
    if (!copy.materials) {
      copy.materials = [];
      copy.object.traverse((node) => {
        if (!node.isMesh) return;
        const base = node.material;
        node.material = base.clone();
        copy.materials.push({ material: node.material, color: base.color.clone(), emissive: base.emissive?.clone(), intensity: base.emissiveIntensity });
      });
    }
    tint.setHex(color$);
    for (const entry of copy.materials) {
      if (glow > 0 && entry.emissive) {
        entry.material.color.copy(entry.color);
        entry.material.emissive.copy(tint);
        entry.material.emissiveIntensity = glow / 1000;
      } else {
        entry.material.color.copy(entry.color).multiply(tint);
        if (entry.emissive) {
          entry.material.emissive.copy(entry.emissive);
          entry.material.emissiveIntensity = entry.intensity;
        }
      }
    }
  }

  // 粒: 小さな玉をまとめて描く。位置は種・番号・経った時間だけで決まる (どの host でも同じ式。docs/code-notes.md)。
  const MAX_PARTICLES = 4096;
  const particles = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 6, 4), new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.9, depthWrite: false }), MAX_PARTICLES);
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
  // 種類ごとの [広がり, 重力 (上が正), 大きくなる量]。0 火花、1 炎、2 しぶき、3 煙。
  const BURSTS = [[1.0, -4.0, 0], [0.35, 0.8, 0.6], [0.3, -3.0, 0], [0.8, 0.2, 1.5]];

  return {
    renderer,
    scene,
    view,
    // boxes: kizu の draw_box の引数をそのまま並べた物。
    setBoxes(boxes) {
      for (const mesh of meshes) if (mesh) mesh.count = 0;
      let k = 0;
      for (const b of boxes) {
        position.set(b.x * M, b.y * M, b.z * M);
        rotation.setFromEuler(euler.set(b.pitch * M, b.yaw * M, b.roll * M, "YXZ"));
        scale.set(Math.max(b.w * M, 1e-3), Math.max(b.h * M, 1e-3), Math.max(b.d * M, 1e-3));
        const instanced = b.shape === BLOCK && b.alpha >= OPAQUE && meshes[b.material];
        if (instanced) {
          const mesh = meshes[b.material];
          matrix.compose(position, rotation, scale);
          mesh.setMatrixAt(mesh.count, matrix);
          mesh.setColorAt(mesh.count, color.setHex(b.color));
          mesh.count += 1;
          continue;
        }
        const mesh = extra(k, list[b.material] ? b.material : PLAIN);
        k += 1;
        if (b.shape === RING) {
          mesh.geometry = ringOf(b.d / Math.max(b.w, 1));
          scale.set(b.w * M, 1, b.w * M);
        } else {
          mesh.geometry = b.shape === BALL ? ball : b.shape === CYLINDER ? cylinder : box;
        }
        mesh.position.copy(position);
        mesh.quaternion.copy(rotation);
        mesh.scale.copy(scale);
        mesh.material.color.setHex(b.color);
        const base = list[mesh.userData.kind];
        const clear = b.alpha < OPAQUE || base.transparent;
        if (mesh.material.transparent !== clear) {
          mesh.material.transparent = clear;
          mesh.material.depthWrite = clear ? false : base.depthWrite;
          mesh.material.needsUpdate = true;
        }
        mesh.material.opacity = b.alpha / OPAQUE;
        const spec = specs[b.material] ?? specs[PLAIN];
        mesh.castShadow = b.alpha >= OPAQUE && !spec.top && spec.lit !== false;
        mesh.receiveShadow = b.alpha >= OPAQUE && spec.receives === true;
      }
      for (let i = k; i < extras.length; i += 1) extras[i].visible = false;
      for (const mesh of meshes) {
        if (!mesh) continue;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    },
    // 点の明かり (kizu の draw_light の引数)。power 1 (= 1000) で強い光。
    setLights(list$) {
      let p = 0;
      let s = 0;
      for (const l of list$) {
        if (l.cone > 0) {
          const spot = spotAt(s);
          spot.intensity = (l.power / 1000) * 500;
          spot.position.set(l.x * M, l.y * M, l.z * M);
          spot.target.position.set((l.x + l.dx) * M, (l.y + l.dy) * M, (l.z + l.dz) * M);
          spot.color.setHex(l.color);
          spot.distance = l.range * M;
          spot.angle = Math.min(l.cone * M, Math.PI / 2 - 0.01);
          spot.castShadow = l.shadow === 1 && s < SHADOW_SPOTS;
          spot.shadow.normalBias = 0.03 + Math.max(Math.tan(spot.angle) - 1.5, 0) * spot.distance * 0.0024;
          s += 1;
        } else {
          const point = pointAt(p);
          point.intensity = (l.power / 1000) * 500;
          point.position.set(l.x * M, l.y * M, l.z * M);
          point.color.setHex(l.color);
          point.distance = l.range * M;
          p += 1;
        }
      }
      for (let i = p; i < points.length; i += 1) points[i].intensity = 0;
      for (let i = s; i < spots.length; i += 1) spots[i].intensity = 0;
    },
    // メッシュを読む: dir の <名前>.glb を番号の順に。透過の材質は描き直しが重いので、薄い半透明に置き換える。
    async loadMeshes(dir, names) {
      const loader = new GLTFLoader();
      await Promise.all(names.map(async (name, id) => {
        if (!name) return;
        const object = (await loader.loadAsync(new URL(`${name}.glb`, dir).href)).scene;
        object.traverse((node) => {
          if (!node.isMesh) return;
          node.castShadow = true;
          node.receiveShadow = true;
          node.frustumCulled = false;
          if (node.material.transmission > 0) {
            node.material.opacity = 1 - 0.88 * node.material.transmission;
            node.material.transmission = 0;
            node.material.transparent = true;
            node.material.depthWrite = false;
            node.castShadow = false;
          }
        });
        templates[id] = object;
      }));
    },
    // メッシュ (kizu の draw_mesh の引数)。basis は行優先の 3x3 (1/100000)、scale は 1/1000。
    setMeshes(list$) {
      const used = [];
      for (const m of list$) {
        if (!templates[m.id]) continue;
        const k = used[m.id] ?? 0;
        used[m.id] = k + 1;
        const copy = meshCopy(m.id, k);
        const s = (m.scale * M) / 100000;
        const b = m.basis;
        copy.object.matrix.set(b[0] * s, b[1] * s, b[2] * s, m.x * M, b[3] * s, b[4] * s, b[5] * s, m.y * M, b[6] * s, b[7] * s, b[8] * s, m.z * M, 0, 0, 0, 1);
        copy.object.matrixWorldNeedsUpdate = true;
        paint(copy, m.color, m.glow);
      }
      copies.forEach((pool, id) => {
        for (let k = used[id] ?? 0; k < pool.length; k += 1) pool[k].object.visible = false;
      });
    },
    // 粒 (kizu の draw_burst の引数)。
    setBursts(list$) {
      let n = 0;
      for (const b of list$) {
        const [spread, gravity, grow] = BURSTS[b.kind] ?? BURSTS[0];
        const t = b.age * M;
        const fade = Math.max(0, 1 - b.age / Math.max(b.life, 1));
        color.setHex(b.color);
        for (let i = 0; i < b.count && n < MAX_PARTICLES; i += 1) {
          const h = b.seed * 131 + i * 7;
          let dx = b.dx * M + (unit(h + 1) - 0.5) * 2 * spread;
          let dy = b.dy * M + (unit(h + 2) - 0.5) * 2 * spread;
          let dz = b.dz * M + (unit(h + 3) - 0.5) * 2 * spread;
          const length = Math.hypot(dx, dy, dz) || 1;
          const reach = b.speed * M * (0.5 + 0.5 * unit(h + 4)) * t;
          position.set(b.x * M + (dx / length) * reach, b.y * M + (dy / length) * reach + (gravity * t * t) / 2, b.z * M + (dz / length) * reach);
          const size = Math.max(b.size * M * (grow > 0 ? 1 + grow * (1 - fade) : fade), 1e-4);
          scale.set(size, size, size);
          matrix.compose(position, rotation.identity(), scale);
          particles.setMatrixAt(n, matrix);
          particles.setColorAt(n, color);
          n += 1;
        }
      }
      particles.count = n;
      particles.instanceMatrix.needsUpdate = true;
      if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
    },
    // 場面の光 (kizu の set_env の引数)。null なら始めの設定のまま。
    setEnv(env) {
      hemisphere.color.setHex(env ? env.sky : spec.ambient.sky);
      hemisphere.groundColor.setHex(env ? env.ground : spec.ambient.ground);
      hemisphere.intensity = env ? env.ambient * M : spec.ambient.intensity;
      light.color.setHex(env ? env.sunColor : spec.sun.color);
      light.intensity = env ? env.sunPower * M : spec.sun.intensity;
      renderer.toneMappingExposure = env ? env.exposure * M : spec.exposure;
    },
    // 影の範囲を見ている所に合わせる。
    // 影の地図の 1 画素の刻みで動かす (見ている所が少し動くたびに影の縁が揺れないように)。
    follow(x, z) {
      const along = snap(x * shadowRight.x + z * shadowRight.z);
      const up = snap(x * shadowUp.x + z * shadowUp.z);
      const depth = x * sun.x + z * sun.z;
      const fx = shadowRight.x * along + shadowUp.x * up + sun.x * depth;
      const fy = shadowUp.y * up + sun.y * depth;
      const fz = shadowRight.z * along + shadowUp.z * up + sun.z * depth;
      light.position.set(fx + sun.x * 120, fy + sun.y * 120, fz + sun.z * 120);
      light.target.position.set(fx, fy, fz);
    },
    setSize(width, height, ratio) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
      composer.setPixelRatio(ratio);
      composer.setSize(width, height);
      view.aspect = width / height;
      view.updateProjectionMatrix();
    },
    render() {
      composer.render();
    },
  };
}
