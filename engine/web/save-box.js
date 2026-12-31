export const BOX_SLOTS = 1;
export const BOX_SNAPSHOT = 2;
export const BOX_HEAD = 20;

const MAGIC = [75, 83, 65, 86];
const VERSION = 1;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc(start, bytes) {
  let c = ~start;
  for (let k = 0; k < bytes.length; k += 1) c = TABLE[(c ^ bytes[k]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

function mix(value) {
  let z = value | 0;
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  return (z ^ (z >>> 15)) >>> 0;
}

function mask(seed, bytes, from) {
  let word = 0;
  let ready = -1;
  for (let k = 0; k < bytes.length; k += 1) {
    const position = from + k;
    if (position >>> 2 !== ready) {
      ready = position >>> 2;
      word = mix(seed + Math.imul(ready, 0x9e3779b9));
    }
    bytes[k] ^= word >>> ((position & 3) * 8);
  }
}

export function boxKey(name) {
  let key = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name)) key = Math.imul(key ^ byte, 0x01000193);
  return key >>> 0;
}

export function sealBox(key, kind, meta, payload) {
  const check = crc(0, payload);
  const bytes = new Uint8Array(BOX_HEAD + meta.length + payload.length);
  const view = new DataView(bytes.buffer);
  bytes.set(MAGIC);
  bytes[4] = VERSION;
  bytes[5] = kind;
  view.setUint16(6, meta.length, true);
  view.setUint32(8, payload.length, true);
  view.setUint32(12, check, true);
  view.setUint32(16, crc(crc(key, bytes.subarray(0, 16)), meta), true);
  bytes.set(meta, BOX_HEAD);
  bytes.set(payload, BOX_HEAD + meta.length);
  mask(mix(key ^ check), bytes.subarray(BOX_HEAD), 0);
  return bytes;
}

export function openHead(key, kind, bytes, total) {
  if (!(bytes instanceof Uint8Array) || bytes.length < BOX_HEAD) return null;
  if (MAGIC.some((byte, k) => bytes[k] !== byte) || bytes[4] !== VERSION || bytes[5] !== kind) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metaLength = view.getUint16(6, true);
  const length = view.getUint32(8, true);
  const start = BOX_HEAD + metaLength;
  if (start + length !== total || start > bytes.length) return null;
  const check = view.getUint32(12, true);
  const seed = mix(key ^ check);
  const meta = bytes.slice(BOX_HEAD, start);
  mask(seed, meta, 0);
  if (crc(crc(key, bytes.subarray(0, 16)), meta) !== view.getUint32(16, true)) return null;
  return { meta, length, check, seed };
}

export function openBox(key, kind, bytes) {
  const head = openHead(key, kind, bytes, bytes?.length ?? 0);
  if (!head) return null;
  const payload = bytes.slice(BOX_HEAD + head.meta.length);
  mask(head.seed, payload, head.meta.length);
  if (crc(0, payload) !== head.check) return null;
  return { meta: head.meta, payload };
}

export function toBase64(bytes) {
  let text = "";
  for (let k = 0; k < bytes.length; k += 8192) text += String.fromCharCode(...bytes.subarray(k, k + 8192));
  return btoa(text);
}

export function fromBase64(text) {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
