// 見た目: 空・光・材質・ポストエフェクト。kizu から来る形 (engine/kizu/engine/scene.kizu) を描く。
// 不透明な箱は材質ごとの InstancedMesh で、玉・円柱・輪・透ける形は使い回す Mesh で描く。
// 材質は汎用の 4 つ (無地・金属・ガラス・発光) と、ゲームが足す物 (createLook の materials)。ゲームは patterned で
// 世界の位置から決まる模様を付けられる (箱の大きさに関係なく同じ密度になり、毎回同じ絵になる)。

import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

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

const SUN_ELEVATION = 24; // 度
const SUN_AZIMUTH = 215;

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
// diffuseColor・roughnessScale・glow を書き換えてよい。noise2(vec2) と hash12(vec2) が使える。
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
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n float roughnessScale = 1.0; vec3 glow = vec3(0.0);")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${pattern}\n totalEmissiveRadiance += glow;`)
      .replace("#include <lights_physical_fragment>", "roughnessFactor *= roughnessScale;\n#include <lights_physical_fragment>");
  };
  // onBeforeCompile の中身は同じなので、模様ごとに別の program にする。
  material.customProgramCacheKey = () => pattern;
  return material;
}

// 材質の作り方: material (three.js の材質)、casts (並べた箱が影を落とす)、receives (影を受ける)、batched (不透明な箱を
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
function makeSky(sun) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { sun: { value: sun.clone() } },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      uniform vec3 sun;
      varying vec3 vDirection;
      void main() {
        vec3 d = normalize(vDirection);
        float up = clamp(d.y, -1.0, 1.0);
        vec3 zenith = vec3(0.23, 0.42, 0.72);
        vec3 horizon = vec3(0.93, 0.86, 0.76);
        vec3 ground = vec3(0.38, 0.36, 0.33);
        vec3 color = up > 0.0 ? mix(horizon, zenith, pow(up, 0.55)) : mix(horizon, ground, pow(-up, 0.4));
        float glow = max(dot(d, normalize(sun)), 0.0);
        color += vec3(1.0, 0.75, 0.45) * (pow(glow, 8.0) * 0.35 + pow(glow, 600.0) * 2.0);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), material);
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (renderer, scene, camera) => mesh.position.copy(camera.position);
  return mesh;
}

// materials: ゲームが足す材質 ({ 番号: 作り方 }。番号は scene.kizu の material_custom、作り方は engineMaterials と同じ形)。
export function createLook(canvasHost, materials = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  canvasHost.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const view = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 1500);

  // 空。夕方前の低めの太陽で、影を長く、色を暖かくする。映り込み用の環境マップも同じ空から作る。
  const sun = new THREE.Vector3().setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - SUN_ELEVATION),
    THREE.MathUtils.degToRad(SUN_AZIMUTH),
  );
  const sky = makeSky(sun);
  scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  skyScene.add(makeSky(sun));
  scene.environment = pmrem.fromScene(skyScene, 0.02).texture;
  scene.fog = new THREE.Fog(0xd9d4cc, 140, 520);

  scene.add(new THREE.HemisphereLight(0xc4d8ff, 0x5b4a38, 0.55));
  const light = new THREE.DirectionalLight(0xffe0b5, 2.8);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.03;
  Object.assign(light.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 260 });
  scene.add(light, light.target);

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

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, view));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.5, 0.92);
  composer.addPass(bloom);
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
  function extra(k, kind) {
    let mesh = extras[k];
    if (!mesh) {
      mesh = new THREE.Mesh(box, list[kind].clone());
      mesh.frustumCulled = false;
      scene.add(mesh);
      extras[k] = mesh;
    }
    if (mesh.userData.kind !== kind) {
      mesh.material.dispose();
      mesh.material = list[kind].clone();
      mesh.renderOrder = specs[kind].top ? 10 : 0;
      mesh.userData.kind = kind;
    }
    mesh.visible = true;
    return mesh;
  }
  const lights = [0, 1, 2, 3].map(() => {
    const point = new THREE.PointLight(0xffffff, 0, 45, 1.6);
    scene.add(point);
    return point;
  });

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
        mesh.material.opacity = b.alpha / OPAQUE;
        const spec = specs[b.material] ?? specs[PLAIN];
        mesh.castShadow = b.alpha >= OPAQUE && !spec.top && spec.lit !== false;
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
      lights.forEach((point, i) => {
        const l = list$[i];
        point.intensity = l ? (l.power / 1000) * 500 : 0;
        if (!l) return;
        point.position.set(l.x * M, l.y * M, l.z * M);
        point.color.setHex(l.color);
        point.distance = l.range * M;
      });
    },
    // 影の範囲を見ている所に合わせる。
    follow(x, z) {
      light.position.set(x + sun.x * 120, sun.y * 120, z + sun.z * 120);
      light.target.position.set(x, 0, z);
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
