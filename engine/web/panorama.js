import { PHOTO_IMAGE_BASE } from "./photo.js";

const PANORAMA = 10;
const ARG_PANORAMA = 10;
const DEG = Math.PI / 180;
const INV_TAU = 1 / (Math.PI * 2);

const VS_SRC = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FS_SRC = `
precision highp float;
uniform vec4 u_rect;
uniform vec4 u_tile;
uniform vec3 u_fwd;
uniform vec3 u_right;
uniform vec3 u_up;
uniform vec4 u_params;
uniform vec4 u_tint;
uniform vec4 u_flags;
uniform sampler2D u_band;
uniform sampler2D u_top;
uniform sampler2D u_bot;

void main() {
  float sp_x = u_tile.x + gl_FragCoord.x;
  float sp_y = u_tile.y + (u_tile.w - gl_FragCoord.y);
  if (sp_x < u_rect.x || sp_y < u_rect.y || sp_x >= u_rect.x + u_rect.z || sp_y >= u_rect.y + u_rect.w) {
    discard;
  }
  float nx = ((sp_x - u_rect.x) / max(u_rect.z, 1.0)) * 2.0 - 1.0;
  float ny = 1.0 - ((sp_y - u_rect.y) / max(u_rect.w, 1.0)) * 2.0;
  vec3 d = normalize(u_fwd + nx * u_right + ny * u_up);
  float az = (abs(d.x) + abs(d.z) > 1e-6) ? atan(d.x, d.z) : 0.0;
  float el = asin(clamp(d.y, -1.0, 1.0));
  float u = fract(az * 0.15915494309189535 + 0.5);
  float v = clamp(0.5 - el / max(u_params.x, 1e-4), 0.0, 1.0);
  vec4 bcol = texture2D(u_band, vec2(u, v));
  vec3 rgb = bcol.a > 1e-5 ? bcol.rgb / bcol.a : vec3(0.0);
  float a = bcol.a;
  float half_band = u_params.y;
  float cap_scale = u_params.z;
  float blend = u_params.w;
  if (u_flags.x > 0.5 && el > half_band - blend && d.y > 1e-5) {
    float t = blend > 1e-5 ? smoothstep(half_band - blend, half_band, el) : (el >= half_band ? 1.0 : 0.0);
    if (t > 0.0) {
      float inv_y = 1.0 / d.y;
      vec2 cuv = vec2(0.5 + d.x * inv_y * cap_scale, 0.5 + d.z * inv_y * cap_scale);
      vec4 ccol = texture2D(u_top, cuv);
      vec3 crgb = ccol.a > 1e-5 ? ccol.rgb / ccol.a : vec3(0.0);
      float w = t * ccol.a;
      rgb = mix(rgb, crgb, w);
      a = a + ccol.a * t * (1.0 - a);
    }
  } else if (u_flags.y > 0.5 && -el > half_band - blend && d.y < -1e-5) {
    float t = blend > 1e-5 ? smoothstep(half_band - blend, half_band, -el) : (-el >= half_band ? 1.0 : 0.0);
    if (t > 0.0) {
      float inv_y = 1.0 / (-d.y);
      vec2 cuv = vec2(0.5 + d.x * inv_y * cap_scale, 0.5 - d.z * inv_y * cap_scale);
      vec4 ccol = texture2D(u_bot, cuv);
      vec3 crgb = ccol.a > 1e-5 ? ccol.rgb / ccol.a : vec3(0.0);
      float w = t * ccol.a;
      rgb = mix(rgb, crgb, w);
      a = a + ccol.a * t * (1.0 - a);
    }
  }
  vec3 lit = clamp(rgb * u_tint.rgb * u_flags.z, 0.0, 1.0);
  float out_a = a * u_tint.a;
  gl_FragColor = vec4(lit * out_a, out_a);
}
`;

export function addPanoramaArg(it, kind, value, extra) {
  if (it.kind !== PANORAMA || kind !== ARG_PANORAMA) return false;
  const p = (it.pano ??= { count: 0, yaw: 0, pitch: 0, fov: 1.0471975511965976, roll: 0, vfovDeg: 90, capFovDeg: 0, capBlendDeg: 0, brightness: 1 });
  const k = p.count;
  p.count += 1;
  if (k === 0) {
    p.yaw = value / 1000000;
    p.pitch = extra / 1000000;
  } else if (k === 1) {
    p.fov = value / 1000000;
    p.roll = extra / 1000000;
  } else if (k === 2) {
    p.vfovDeg = value / 1000000;
    p.capFovDeg = extra / 1000000;
  } else if (k === 3) {
    p.capBlendDeg = value / 1000000;
    p.brightness = extra / 1000000;
  }
  return true;
}

function computeBasis(p, aspect) {
  const vfovDeg = Math.max(1, Math.min(180, p.vfovDeg));
  const capFovDeg = p.capFovDeg > 0 ? Math.max(1, Math.min(175, p.capFovDeg)) : Math.max(10, Math.min(170, 180 - vfovDeg));
  const vfovRad = vfovDeg * DEG;
  const capFovRad = capFovDeg * DEG;
  const blendRad = Math.max(0, Math.min(45, p.capBlendDeg)) * DEG;
  const tanY = Math.tan(p.fov * 0.5);
  const tanX = tanY * Math.max(aspect, 0.001);
  const cr = Math.cos(p.roll);
  const sr = Math.sin(p.roll);
  const cp = Math.cos(p.pitch);
  const sp = Math.sin(p.pitch);
  const cy = Math.cos(p.yaw);
  const sy = Math.sin(p.yaw);
  const rx0 = tanX * cr;
  const ry0 = tanX * sr;
  const ux0 = -tanY * sr;
  const uy0 = tanY * cr;
  const rot = (x, y, z) => [x * cy + (-y * sp + z * cp) * sy, y * cp + z * sp, -x * sy + (-y * sp + z * cp) * cy];
  const capTan = Math.max(Math.tan(capFovRad * 0.5), 0.001);
  return {
    fwd: rot(0, 0, 1),
    right: rot(rx0, ry0, 0),
    up: rot(ux0, uy0, 0),
    vfovRad,
    halfBand: vfovRad * 0.5,
    capScale: 0.5 / capTan,
    blendRad,
    brightness: Math.max(0, Math.min(4, p.brightness)),
  };
}

let gpuState = null;
let gpuFailed = false;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function getGpu() {
  if (gpuState) return gpuState;
  if (gpuFailed) return null;
  const canvas = document.createElement("canvas");
  const opts = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false };
  let gl = canvas.getContext("webgl2", opts);
  const isWebGL2 = Boolean(gl);
  if (!gl) gl = canvas.getContext("webgl", opts);
  if (!gl) {
    gpuFailed = true;
    return null;
  }
  const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
  if (!vs || !fs) {
    gpuFailed = true;
    return null;
  }
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gpuFailed = true;
    return null;
  }
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const posLoc = gl.getAttribLocation(program, "a_pos");
  const white = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, white);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
  const loc = (name) => gl.getUniformLocation(program, name);
  const state = {
    canvas,
    gl,
    isWebGL2,
    maxTex,
    program,
    quad,
    posLoc,
    white,
    bandCache: new WeakMap(),
    capCache: new WeakMap(),
    dynTex: [gl.createTexture(), gl.createTexture(), gl.createTexture()],
    u: {
      rect: loc("u_rect"),
      tile: loc("u_tile"),
      fwd: loc("u_fwd"),
      right: loc("u_right"),
      up: loc("u_up"),
      params: loc("u_params"),
      tint: loc("u_tint"),
      flags: loc("u_flags"),
      band: loc("u_band"),
      top: loc("u_top"),
      bot: loc("u_bot"),
    },
  };
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    gpuState = null;
  });
  gpuState = state;
  return state;
}

function fitTextureSource(source, maxTex) {
  const sw = source.naturalWidth ?? source.width ?? 0;
  const sh = source.naturalHeight ?? source.height ?? 0;
  if (sw <= 0 || sh <= 0) return null;
  if (sw <= maxTex && sh <= maxTex) return { source, w: sw, h: sh };
  const scale = Math.min(maxTex / sw, maxTex / sh);
  const nw = Math.max(1, Math.floor(sw * scale));
  const nh = Math.max(1, Math.floor(sh * scale));
  const c = document.createElement("canvas");
  c.width = nw;
  c.height = nh;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, nw, nh);
  return { source: c, w: nw, h: nh };
}

function isPow2(v) {
  return v > 0 && (v & (v - 1)) === 0;
}

function uploadTexture(state, tex, source, wrapU) {
  const { gl, isWebGL2, maxTex } = state;
  const fitted = fitTextureSource(source, maxTex);
  if (!fitted) return false;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fitted.source);
  const canRepeat = isWebGL2 || (isPow2(fitted.w) && isPow2(fitted.h));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapU && canRepeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return true;
}

function textureFor(state, source, wrapU, slot) {
  if (!source) return null;
  const cacheable = typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement;
  if (cacheable) {
    const cache = wrapU ? state.bandCache : state.capCache;
    let tex = cache.get(source);
    if (!tex) {
      tex = state.gl.createTexture();
      if (!uploadTexture(state, tex, source, wrapU)) {
        state.gl.deleteTexture(tex);
        return null;
      }
      cache.set(source, tex);
    }
    return tex;
  }
  const tex = state.dynTex[slot];
  return uploadTexture(state, tex, source, wrapU) ? tex : null;
}

function resolveImage(id, images, photo) {
  if (id < 0) return null;
  return id >= PHOTO_IMAGE_BASE ? (photo?.(id) ?? null) : (images[id] ?? null);
}

let cpuSurface = null;
const cpuPixelsCache = new WeakMap();

function cpuImageData(source) {
  if (!source) return null;
  const cacheable = typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement;
  if (cacheable && cpuPixelsCache.has(source)) return cpuPixelsCache.get(source);
  const w = source.naturalWidth ?? source.width ?? 0;
  const h = source.naturalHeight ?? source.height ?? 0;
  if (w <= 0 || h <= 0) return null;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const data = ctx.getImageData(0, 0, w, h);
  if (cacheable) cpuPixelsCache.set(source, data);
  return data;
}

function sampleCpu(img, u, v, wrapU) {
  const { width: w, height: h, data } = img;
  let x0, x1, tx;
  if (wrapU) {
    const fx = u * w - 0.5;
    const ix = Math.floor(fx);
    tx = fx - ix;
    x0 = ((ix % w) + w) % w;
    x1 = (x0 + 1) % w;
  } else {
    const fx = Math.max(0, Math.min(w - 1, u * w - 0.5));
    x0 = Math.floor(fx);
    tx = fx - x0;
    x1 = Math.min(x0 + 1, w - 1);
  }
  const fy = Math.max(0, Math.min(h - 1, v * h - 0.5));
  const y0 = Math.floor(fy);
  const ty = fy - y0;
  const y1 = Math.min(y0 + 1, h - 1);
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const a00 = data[i00 + 3] / 255;
  const a10 = data[i10 + 3] / 255;
  const a01 = data[i01 + 3] / 255;
  const a11 = data[i11 + 3] / 255;
  const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
  if (a <= 1e-5) return [0, 0, 0, 0];
  const inv = 1 / (255 * a);
  const r = (data[i00] * a00 * w00 + data[i10] * a10 * w10 + data[i01] * a01 * w01 + data[i11] * a11 * w11) * inv;
  const g = (data[i00 + 1] * a00 * w00 + data[i10 + 1] * a10 * w10 + data[i01 + 1] * a01 * w01 + data[i11 + 1] * a11 * w11) * inv;
  const b = (data[i00 + 2] * a00 * w00 + data[i10 + 2] * a10 * w10 + data[i01 + 2] * a01 * w01 + data[i11 + 2] * a11 * w11) * inv;
  return [r, g, b, a];
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / Math.max(e1 - e0, 1e-5)));
  return t * t * (3 - 2 * t);
}

function drawPanoramaCpu(g, rx0, ry0, rw, rh, dx, dy, dw, dh, basis, bandSrc, topSrc, botSrc, color, alpha) {
  const band = cpuImageData(bandSrc);
  if (!band) return;
  const top = cpuImageData(topSrc);
  const bot = cpuImageData(botSrc);
  cpuSurface ??= document.createElement("canvas");
  if (cpuSurface.width !== dw || cpuSurface.height !== dh) {
    cpuSurface.width = dw;
    cpuSurface.height = dh;
  }
  const ctx = cpuSurface.getContext("2d");
  const out = ctx.createImageData(dw, dh);
  const dst = out.data;
  const tr = (((color >>> 16) & 255) / 255) * basis.brightness;
  const tg = (((color >>> 8) & 255) / 255) * basis.brightness;
  const tb = ((color & 255) / 255) * basis.brightness;
  const invVfov = 1 / Math.max(basis.vfovRad, 1e-4);
  const [fx, fy, fz] = basis.fwd;
  const [rx, ry, rz] = basis.right;
  const [ux, uy, uz] = basis.up;
  for (let ly = 0; ly < dh; ly += 1) {
    const spy = dy + ly + 0.5;
    if (spy < ry0 || spy >= ry0 + rh) continue;
    const ny = 1 - ((spy - ry0) / rh) * 2;
    const bx = fx + ny * ux;
    const by = fy + ny * uy;
    const bz = fz + ny * uz;
    for (let lx = 0; lx < dw; lx += 1) {
      const spx = dx + lx + 0.5;
      if (spx < rx0 || spx >= rx0 + rw) continue;
      const nx = ((spx - rx0) / rw) * 2 - 1;
      const vx = bx + nx * rx;
      const vy = by + nx * ry;
      const vz = bz + nx * rz;
      const invL = 1 / Math.hypot(vx, vy, vz);
      const ddx = vx * invL;
      const ddy = vy * invL;
      const ddz = vz * invL;
      const az = Math.abs(ddx) + Math.abs(ddz) > 1e-6 ? Math.atan2(ddx, ddz) : 0;
      const el = Math.asin(Math.max(-1, Math.min(1, ddy)));
      const rawU = az * INV_TAU + 0.5;
      const u = rawU - Math.floor(rawU);
      const v = Math.max(0, Math.min(1, 0.5 - el * invVfov));
      let [cr, cg, cb, ca] = sampleCpu(band, u, v, true);
      if (top && el > basis.halfBand - basis.blendRad && ddy > 1e-5) {
        const t = basis.blendRad > 1e-5 ? smoothstep(basis.halfBand - basis.blendRad, basis.halfBand, el) : el >= basis.halfBand ? 1 : 0;
        if (t > 0) {
          const invY = 1 / ddy;
          const cc = sampleCpu(top, 0.5 + ddx * invY * basis.capScale, 0.5 + ddz * invY * basis.capScale, false);
          const w = t * cc[3];
          cr += (cc[0] - cr) * w;
          cg += (cc[1] - cg) * w;
          cb += (cc[2] - cb) * w;
          ca += cc[3] * t * (1 - ca);
        }
      } else if (bot && -el > basis.halfBand - basis.blendRad && ddy < -1e-5) {
        const t = basis.blendRad > 1e-5 ? smoothstep(basis.halfBand - basis.blendRad, basis.halfBand, -el) : -el >= basis.halfBand ? 1 : 0;
        if (t > 0) {
          const invY = 1 / -ddy;
          const cc = sampleCpu(bot, 0.5 + ddx * invY * basis.capScale, 0.5 - ddz * invY * basis.capScale, false);
          const w = t * cc[3];
          cr += (cc[0] - cr) * w;
          cg += (cc[1] - cg) * w;
          cb += (cc[2] - cb) * w;
          ca += cc[3] * t * (1 - ca);
        }
      }
      const at = (ly * dw + lx) * 4;
      dst[at] = Math.round(Math.max(0, Math.min(1, cr * tr)) * 255);
      dst[at + 1] = Math.round(Math.max(0, Math.min(1, cg * tg)) * 255);
      dst[at + 2] = Math.round(Math.max(0, Math.min(1, cb * tb)) * 255);
      dst[at + 3] = Math.round(Math.max(0, Math.min(1, ca * alpha)) * 255);
    }
  }
  ctx.putImageData(out, 0, 0);
  g.imageSmoothingEnabled = false;
  g.globalAlpha = 1;
  g.drawImage(cpuSurface, 0, 0, dw, dh, dx, dy, dw, dh);
}

export function drawPanorama(g, it, s, images, photo) {
  if (!it.pano || it.pano.count < 4) return;
  const rw = it.w * s;
  const rh = it.h * s;
  if (rw <= 0 || rh <= 0) return;
  const rx0 = (it.x - it.w * 0.5) * s;
  const ry0 = (it.y - it.h * 0.5) * s;
  const dx = Math.max(0, Math.floor(rx0));
  const dy = Math.max(0, Math.floor(ry0));
  const dx1 = Math.min(g.canvas.width, Math.ceil(rx0 + rw));
  const dy1 = Math.min(g.canvas.height, Math.ceil(ry0 + rh));
  const dw = dx1 - dx;
  const dh = dy1 - dy;
  if (dw <= 0 || dh <= 0) return;
  const bandSrc = resolveImage(it.text, images, photo);
  if (!bandSrc) return;
  const topSrc = resolveImage(it.a, images, photo);
  const botSrc = resolveImage(it.b, images, photo);
  const basis = computeBasis(it.pano, rw / rh);
  const alpha = Math.max(0, Math.min(1, it.alpha / 1000));
  const state = getGpu();
  if (!state) {
    drawPanoramaCpu(g, rx0, ry0, rw, rh, dx, dy, dw, dh, basis, bandSrc, topSrc, botSrc, it.color, alpha);
    return;
  }
  const { canvas, gl, u } = state;
  if (canvas.width !== dw || canvas.height !== dh) {
    canvas.width = dw;
    canvas.height = dh;
  }
  const bandTex = textureFor(state, bandSrc, true, 0);
  if (!bandTex) return;
  const topTex = topSrc ? textureFor(state, topSrc, false, 1) : null;
  const botTex = botSrc ? textureFor(state, botSrc, false, 2) : null;
  gl.viewport(0, 0, dw, dh);
  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(state.program);
  gl.bindBuffer(gl.ARRAY_BUFFER, state.quad);
  gl.enableVertexAttribArray(state.posLoc);
  gl.vertexAttribPointer(state.posLoc, 2, gl.FLOAT, false, 0, 0);
  gl.uniform4f(u.rect, rx0, ry0, rw, rh);
  gl.uniform4f(u.tile, dx, dy, dw, dh);
  gl.uniform3f(u.fwd, basis.fwd[0], basis.fwd[1], basis.fwd[2]);
  gl.uniform3f(u.right, basis.right[0], basis.right[1], basis.right[2]);
  gl.uniform3f(u.up, basis.up[0], basis.up[1], basis.up[2]);
  gl.uniform4f(u.params, basis.vfovRad, basis.halfBand, basis.capScale, basis.blendRad);
  gl.uniform4f(u.tint, ((it.color >>> 16) & 255) / 255, ((it.color >>> 8) & 255) / 255, (it.color & 255) / 255, alpha);
  gl.uniform4f(u.flags, topTex ? 1 : 0, botTex ? 1 : 0, basis.brightness, 0);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, bandTex);
  gl.uniform1i(u.band, 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, topTex ?? state.white);
  gl.uniform1i(u.top, 1);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, botTex ?? state.white);
  gl.uniform1i(u.bot, 2);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  g.imageSmoothingEnabled = false;
  g.globalAlpha = 1;
  g.drawImage(canvas, 0, 0, dw, dh, dx, dy, dw, dh);
}
