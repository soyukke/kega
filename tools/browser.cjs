const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const SHADER_CACHE_DIRS = [
  "Default/GPUCache",
  "Default/DawnGraphiteCache",
  "Default/DawnWebGPUCache",
  "GrShaderCache",
  "GraphiteDawnCache",
  "ShaderCache",
];

function kegaCacheDir() {
  const home = process.env.HOME || os.homedir();
  if (process.platform === "darwin" && home) {
    const mac = path.join(home, "Library", "Caches");
    if (fs.existsSync(mac)) return path.join(mac, "kega");
  }
  if (process.env.XDG_CACHE_HOME) return path.join(process.env.XDG_CACHE_HOME, "kega");
  if (home) return path.join(home, ".cache", "kega");
  return path.join(os.tmpdir(), `kega-${process.getuid ? process.getuid() : 0}`);
}

function resolveKugiHeadlessShell() {
  const manifest = path.join(ROOT, "kugi.toml");
  if (!fs.existsSync(manifest)) return null;
  try {
    const out = execFileSync("kugi", ["env", "--manifest", manifest], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const match = /^export KEGA_CHROME_HEADLESS_SHELL='([^']+)'$/m.exec(out);
    if (match && fs.existsSync(match[1])) return match[1];
  } catch {}
  return null;
}

function shaderCacheRoot(executablePath) {
  const target = executablePath || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  let sig = `${target}\0${process.platform}`;
  try {
    const resolved = fs.realpathSync(target);
    const st = fs.statSync(resolved);
    sig = `${resolved}\0${st.size}\0${Math.floor(st.mtimeMs / 1000)}\0${os.release()}`;
  } catch {}
  const key = crypto.createHash("sha256").update(sig).digest("hex").slice(0, 16);
  return path.join(kegaCacheDir(), "chrome-gpu-cache", key);
}

function dirBytes(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += dirBytes(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {}
  return total;
}

function shaderBytes(profileDir) {
  let total = 0;
  for (const rel of SHADER_CACHE_DIRS) total += dirBytes(path.join(profileDir, rel));
  return total;
}

function copyTree(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (process.platform === "darwin") {
    try {
      execFileSync("cp", ["-cR", src, dst], { stdio: "ignore" });
      return;
    } catch {
      fs.rmSync(dst, { recursive: true, force: true });
    }
  }
  fs.cpSync(src, dst, { recursive: true });
}

function seedShaderCache(profileDir, executablePath) {
  if (process.platform !== "darwin") return false;
  try {
    const current = path.join(shaderCacheRoot(executablePath), "current");
    if (!fs.existsSync(current)) return false;
    let copied = false;
    for (const rel of SHADER_CACHE_DIRS) {
      const src = path.join(current, rel);
      if (fs.existsSync(src)) {
        copyTree(src, path.join(profileDir, rel));
        copied = true;
      }
    }
    return copied;
  } catch {
    return false;
  }
}

function saveShaderCache(profileDir, executablePath) {
  if (process.platform !== "darwin") return false;
  try {
    const newSize = shaderBytes(profileDir);
    if (newSize <= 0) return false;
    const root = shaderCacheRoot(executablePath);
    fs.mkdirSync(root, { recursive: true });
    const current = path.join(root, "current");
    const hasCurrent = fs.existsSync(current);
    const oldSize = hasCurrent ? shaderBytes(current) : 0;
    if (hasCurrent && newSize <= oldSize + 4096) return false;
    const snapName = `snap-${process.pid}-${Date.now()}`;
    const snap = path.join(root, snapName);
    fs.mkdirSync(snap, { recursive: true });
    let copied = false;
    for (const rel of SHADER_CACHE_DIRS) {
      const src = path.join(profileDir, rel);
      if (fs.existsSync(src) && dirBytes(src) > 0) {
        copyTree(src, path.join(snap, rel));
        copied = true;
      }
    }
    if (!copied) {
      fs.rmSync(snap, { recursive: true, force: true });
      return false;
    }
    const tmpLink = path.join(root, `.current-${process.pid}-${Math.random().toString(16).slice(2, 8)}`);
    try {
      fs.rmSync(tmpLink, { force: true });
      fs.symlinkSync(snapName, tmpLink);
      fs.renameSync(tmpLink, current);
    } finally {
      fs.rmSync(tmpLink, { force: true });
    }
    const keep = new Set([snapName]);
    try {
      keep.add(fs.readlinkSync(current));
    } catch {}
    const now = Date.now();
    const snaps = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith("snap-"))
      .map((e) => {
        const full = path.join(root, e.name);
        return { name: e.name, full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const old of snaps.slice(2)) {
      if (!keep.has(old.name) && now - old.mtimeMs > 60000) {
        fs.rmSync(old.full, { recursive: true, force: true });
      }
    }
    return true;
  } catch {
    return false;
  }
}

function canUsePersistentPage(pageOptions) {
  if (!pageOptions) return true;
  for (const [key, value] of Object.entries(pageOptions)) {
    if (key === "viewport") continue;
    if (key === "deviceScaleFactor" && (value === undefined || value === 1)) continue;
    return false;
  }
  return true;
}

function chromiumLaunchOptions(options = {}) {
  const { args = [], channel: _channel, ...rest } = options;
  const mutedArgs = args.includes("--mute-audio") ? [...args] : ["--mute-audio", ...args];
  const hasAngle = mutedArgs.some((arg) => arg.startsWith("--use-angle="));
  if (process.platform === "darwin" && !hasAngle) {
    mutedArgs.push("--use-angle=metal", "--ignore-gpu-blocklist");
  }
  const explicit = process.env.CHROME;
  const shell = process.env.KEGA_CHROME_HEADLESS_SHELL || resolveKugiHeadlessShell();
  const target = explicit && fs.existsSync(explicit)
    ? { executablePath: explicit }
    : shell && fs.existsSync(shell)
      ? { executablePath: shell }
      : { channel: "chrome" };
  return { headless: true, ...target, ...rest, args: mutedArgs };
}

async function launchChromium(options = {}, playwright = require(process.env.PLAYWRIGHT_CORE || "playwright-core")) {
  const opts = chromiumLaunchOptions(options);
  const usePersistent = process.platform === "darwin"
    && opts.args.includes("--use-angle=metal")
    && typeof playwright.chromium.launchPersistentContext === "function";
  if (!usePersistent) {
    return playwright.chromium.launch(opts);
  }
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "kega-chrome-pw-"));
  seedShaderCache(profileDir, opts.executablePath);
  let ctx;
  try {
    ctx = await playwright.chromium.launchPersistentContext(profileDir, {
      ...opts,
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
  } catch (error) {
    fs.rmSync(profileDir, { recursive: true, force: true });
    throw error;
  }
  const browser = ctx.browser();
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      await ctx.close();
      saveShaderCache(profileDir, opts.executablePath);
    } finally {
      fs.rmSync(profileDir, { recursive: true, force: true });
    }
  };
  const newPage = async (pageOptions) => {
    if (!canUsePersistentPage(pageOptions)) {
      return browser.newPage(pageOptions);
    }
    const page = await ctx.newPage();
    if (pageOptions && pageOptions.viewport) {
      await page.setViewportSize(pageOptions.viewport);
    }
    try {
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
      await cdp.detach();
    } catch {}
    return page;
  };
  return new Proxy(browser, {
    get(target, prop, receiver) {
      if (prop === "close") return close;
      if (prop === "newPage") return newPage;
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

module.exports = { chromiumLaunchOptions, launchChromium, _shaderCacheRoot: shaderCacheRoot };
