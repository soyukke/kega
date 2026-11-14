// 共有リンクの記号。面と操作列を短い文字列にする (例: #3mKq8ZtR...)。
// ロジックが決定的なので、これだけで開いた人のブラウザに同じ回が再生される。
// base58 (0 O I l + / - _ を使わない) にして、X やチャットでリンクが途中で切れたり、
// 読み間違えたりしないようにする。
//
// 中身 (バイト列を base58 にしたもの):
//   版 (1) / 面 (1) / 操作ごとに「前の操作からの tick 数 (可変長)」「対象の番号 * 3 + 向き + 1」/ 確かめ (1)
// 確かめは前のバイトの和の下位 8 bit。打ち間違えたリンクは開かない。

const VERSION = 1;

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

// バイト列を 58 進の数として書く (先頭の 0 のバイトは "1" にする)。
function toBase58(bytes) {
  const digits = [];
  for (const b of bytes) {
    let carry = b;
    for (let k = 0; k < digits.length; k += 1) {
      carry += digits[k] << 8;
      digits[k] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let text = "";
  for (let k = 0; k < bytes.length && bytes[k] === 0; k += 1) text += "1";
  for (let k = digits.length - 1; k >= 0; k -= 1) text += ALPHABET[digits[k]];
  return text;
}

function fromBase58(text) {
  const bytes = [];
  for (const ch of text) {
    let carry = ALPHABET.indexOf(ch);
    if (carry < 0) throw new Error(`not base58: ${ch}`);
    for (let k = 0; k < bytes.length; k += 1) {
      carry += bytes[k] * 58;
      bytes[k] = carry & 255;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 255);
      carry >>= 8;
    }
  }
  for (let k = 0; k < text.length && text[k] === "1"; k += 1) bytes.push(0);
  return Uint8Array.from(bytes.reverse());
}

function checksum(bytes) {
  return bytes.reduce((sum, b) => (sum + b) & 255, 0);
}

// theme は面 (0 始まり)、actions は [tick, 対象, 向き (-1, 0, 1)] の列 (tick の小さい順)。
export function encode(theme, actions) {
  const bytes = [VERSION, theme];
  let last = 0;
  for (const [tick, object, dir] of actions) {
    let delta = tick - last;
    last = tick;
    // 7 bit ずつ、続きがあれば最上位 bit を立てる。
    do {
      bytes.push((delta & 127) | (delta > 127 ? 128 : 0));
      delta >>= 7;
    } while (delta > 0);
    bytes.push(object * 3 + dir + 1);
  }
  bytes.push(checksum(bytes));
  return toBase58(bytes);
}

// 読めなければ null。
export function decode(text) {
  let bytes;
  try {
    bytes = fromBase58(text);
  } catch {
    return null;
  }
  if (bytes.length < 3 || bytes[0] !== VERSION) return null;
  const body = bytes.slice(0, -1);
  if (checksum(body) !== bytes[bytes.length - 1]) return null;
  const theme = body[1];
  const actions = [];
  let tick = 0;
  let i = 2;
  while (i < body.length) {
    let delta = 0;
    let shift = 0;
    for (;;) {
      if (i >= body.length) return null;
      const b = body[i++];
      delta |= (b & 127) << shift;
      shift += 7;
      if ((b & 128) === 0) break;
    }
    if (i >= body.length) return null;
    const code = body[i++];
    tick += delta;
    actions.push([tick, Math.floor(code / 3), (code % 3) - 1]);
  }
  return { theme, actions };
}

// 今の回の記号を URL の # に書く係。Safari は history.replaceState を 10 秒に 100 回より多く呼ぶと SecurityError を投げるので、
// 書くのは gap ミリ秒に 1 回まで (間に変わった最後の値は、gap が過ぎてから keep が呼ばれた時に書く)。投げても止めない。
// keep(記号か null, 今のミリ秒) を毎フレーム呼ぶ。written は最後に書いた記号。
export function hashKeeper(history, location, gap = 1000) {
  let written = undefined;
  let at = -Infinity;
  return {
    get written() {
      return written;
    },
    keep(code, now) {
      if (code === written || now - at < gap) return;
      at = now;
      written = code;
      try {
        history.replaceState(null, "", code ? `#${code}` : location.pathname + location.search);
      } catch (error) {
        console.error("replaceState", error);
      }
    },
  };
}
