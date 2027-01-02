import crypto from "node:crypto";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import cp from "node:child_process";
import wt from "node:worker_threads";
import moduleApi from "node:module";
import path from "node:path";
import util from "node:util";
import { fileURLToPath } from "node:url";

const traceFile = process.env.KEGA_TEST_TRACE;
const gameDirRaw = process.env.KEGA_TEST_GAME_DIR;
delete process.env.KEGA_TEST_TRACE;
delete process.env.KEGA_TEST_GAME_DIR;

if (traceFile) {
  const origWriteFileSync = fs.writeFileSync;
  const origReadFileSync = fs.readFileSync;
  const origStatSync = fs.statSync;
  const origLstatSync = fs.lstatSync;
  const origReaddirSync = fs.readdirSync;
  const origRealpathSync = fs.realpathSync;

  const headless = process.argv[2] ? path.resolve(process.argv[2]) : null;
  let gameDir = null;
  if (gameDirRaw) {
    try {
      gameDir = origRealpathSync(gameDirRaw);
    } catch {
      gameDir = path.resolve(gameDirRaw);
    }
  }
  const testsDir = gameDir ? path.join(gameDir, "tests") : null;
  const commonSubdirs = gameDir
    ? [path.join(gameDir, "web", "dist"), path.join(gameDir, "web", "engine")]
    : [];

  const paths = new Set();
  const dirs = new Set();
  const beforeFiles = Object.create(null);
  const beforeDirs = Object.create(null);
  const startEnv = { ...process.env };
  const startCwd = process.cwd();
  const opaqueModules = new Set(["cluster", "inspector", "inspector/promises", "repl", "sqlite", "test", "wasi"]);
  const openedFds = new Set();
  const openedHandles = new WeakSet();
  let internalDepth = 0;
  let wide = false;

  const withInternal = (fn) => {
    internalDepth += 1;
    try {
      return fn();
    } finally {
      internalDepth -= 1;
    }
  };

  const isInside = (target, base) => {
    if (!base) return false;
    const rel = path.relative(base, target);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  };

  const canonicalOf = (rawPath) => withInternal(() => {
    const lex = path.resolve(rawPath);
    let parentRes = lex;
    try {
      const parentReal = origRealpathSync(path.dirname(lex));
      parentRes = path.join(parentReal, path.basename(lex));
    } catch {
      let cur = path.dirname(lex);
      const tail = [path.basename(lex)];
      while (cur !== path.dirname(cur)) {
        try {
          parentRes = path.join(origRealpathSync(cur), ...tail);
          break;
        } catch {
          tail.unshift(path.basename(cur));
          cur = path.dirname(cur);
        }
      }
    }
    let res = parentRes;
    try {
      res = origRealpathSync(lex);
    } catch {
    }
    return { lex, parentRes, res };
  });

  const toPosixRel = (absPath) => path.relative(gameDir, absPath).split(path.sep).join("/");

  const snapFileState = (rawPath, allowGameDir = false) => withInternal(() => {
    if (!gameDir || wide) return;
    let info;
    try {
      info = canonicalOf(rawPath);
    } catch {
      wide = true;
      return;
    }
    const checkOne = (absPath, checkSymlink) => {
      if (absPath === gameDir) {
        if (allowGameDir && checkSymlink && info.res === gameDir) {
          if (Object.prototype.hasOwnProperty.call(beforeFiles, ".")) return;
          try {
            if (origStatSync(absPath).isDirectory()) {
              beforeFiles["."] = "dir";
              return;
            }
          } catch {
          }
        }
        wide = true;
        return;
      }
      if (!isInside(absPath, gameDir)) return;
      const rel = toPosixRel(absPath);
      if (Object.prototype.hasOwnProperty.call(beforeFiles, rel)) return;
      let lst;
      try {
        lst = origLstatSync(absPath);
      } catch (err) {
        if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
          beforeFiles[rel] = "missing";
          return;
        }
        wide = true;
        return;
      }
      if (checkSymlink && lst.isSymbolicLink()) {
        let target;
        try {
          target = origRealpathSync(absPath);
        } catch (err) {
          if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
            beforeFiles[rel] = "missing";
            return;
          }
          wide = true;
          return;
        }
        if (!isInside(target, gameDir)) {
          wide = true;
          return;
        }
        checkOne(target, false);
      }
      let st;
      try {
        st = origStatSync(absPath);
      } catch (err) {
        if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
          beforeFiles[rel] = "missing";
          return;
        }
        wide = true;
        return;
      }
      if (st.isDirectory()) {
        beforeFiles[rel] = "dir";
        return;
      }
      if (st.isFile()) {
        try {
          const data = origReadFileSync(absPath);
          const hex = crypto.createHash("sha256").update(data).digest("hex");
          beforeFiles[rel] = `file:${st.mode & 0o7777}:${st.size}:${hex}`;
        } catch {
          wide = true;
        }
        return;
      }
      wide = true;
    };
    checkOne(info.parentRes, true);
    if (info.res !== info.parentRes) checkOne(info.res, false);
  });

  const snapAncestorsPackageJson = (rawPath) => {
    if (!gameDir || wide) return;
    let info;
    try {
      info = canonicalOf(rawPath);
    } catch {
      return;
    }
    const target = isInside(info.parentRes, gameDir) ? info.parentRes : info.res;
    if (!isInside(target, gameDir)) return;
    let cur = path.dirname(target);
    while (cur === gameDir || isInside(cur, gameDir)) {
      snapFileState(path.join(cur, "package.json"));
      if (cur === gameDir) break;
      cur = path.dirname(cur);
    }
  };

  const snapDirState = (rawPath) => withInternal(() => {
    if (!gameDir || wide) return;
    let info;
    try {
      info = canonicalOf(rawPath);
    } catch {
      wide = true;
      return;
    }
    for (const cand of [info.parentRes, info.res]) {
      if (cand === gameDir || isInside(gameDir, cand)) {
        wide = true;
        return;
      }
      if (testsDir && (cand === testsDir || isInside(cand, testsDir) || isInside(testsDir, cand))) {
        wide = true;
        return;
      }
      if (isInside(cand, gameDir)) {
        const rel = toPosixRel(cand);
        if (Object.prototype.hasOwnProperty.call(beforeDirs, rel)) continue;
        try {
          const entries = origReaddirSync(cand, { withFileTypes: true })
            .filter((e) => e.name !== ".git" && e.name !== "__pycache__" && e.name !== ".verify-cache")
            .map((e) => `${e.name}:${e.isDirectory() ? 1 : e.isSymbolicLink() ? 2 : 0}`)
            .sort();
          beforeDirs[rel] = crypto.createHash("sha256").update(JSON.stringify(entries)).digest("hex");
        } catch (err) {
          if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
            beforeDirs[rel] = "missing";
          } else {
            wide = true;
            return;
          }
        }
      }
    }
  });

  const toPath = (arg, allowFd) => {
    if (allowFd) {
      if (typeof arg === "number") {
        if (arg >= 0 && arg <= 2) return null;
        if (openedFds.has(arg)) return null;
        wide = true;
        return null;
      }
      if (arg && typeof arg === "object" && openedHandles.has(arg)) return null;
    }
    if (typeof arg === "string") return path.resolve(arg);
    if (arg && typeof arg === "object") {
      if (arg instanceof URL || arg.protocol === "file:") {
        if (arg.protocol !== "file:") {
          wide = true;
          return null;
        }
        return fileURLToPath(arg);
      }
      if (Buffer.isBuffer(arg) || ArrayBuffer.isView(arg)) {
        return path.resolve(Buffer.from(arg.buffer, arg.byteOffset, arg.byteLength).toString("utf8"));
      }
    }
    wide = true;
    return null;
  };

  const recordPath = (arg, allowFd = false, allowGameDir = false) => {
    try {
      const resolved = toPath(arg, allowFd);
      if (resolved) {
        paths.add(resolved);
        snapFileState(resolved, allowGameDir);
      }
      return resolved;
    } catch {
      wide = true;
      return null;
    }
  };

  const recordDir = (arg) => {
    try {
      const resolved = toPath(arg, false);
      if (resolved) {
        dirs.add(resolved);
        snapDirState(resolved);
      }
    } catch {
      wide = true;
    }
  };

  const recordUrl = (url) => {
    try {
      if (typeof url === "string" && url.startsWith("file:")) {
        const p = fileURLToPath(url);
        paths.add(p);
        snapFileState(p);
        snapAncestorsPackageJson(p);
      }
    } catch {
      wide = true;
    }
  };

  if (process.argv[1]) {
    const entry = path.resolve(process.argv[1]);
    paths.add(entry);
    snapFileState(entry);
    snapAncestorsPackageJson(entry);
  }

  const wrapFn = (obj, name, onCall, onReturn) => {
    const orig = obj[name];
    if (typeof orig !== "function") return;
    const wrapped = function (...args) {
      if (internalDepth > 0) return orig.apply(this, args);
      try {
        onCall(args);
      } catch {
        wide = true;
      }
      const res = orig.apply(this, args);
      if (onReturn) {
        try {
          onReturn(res, args);
        } catch {
          wide = true;
        }
      }
      return res;
    };
    const customPromisify = orig[util.promisify.custom];
    if (typeof customPromisify === "function") {
      wrapped[util.promisify.custom] = function (...args) {
        if (internalDepth > 0) return customPromisify.apply(this, args);
        try {
          onCall(args);
        } catch {
          wide = true;
        }
        return customPromisify.apply(this, args);
      };
    }
    if (typeof orig.native === "function") {
      const origNative = orig.native;
      wrapped.native = function (...args) {
        if (internalDepth > 0) return origNative.apply(this, args);
        try {
          onCall(args);
        } catch {
          wide = true;
        }
        return origNative.apply(this, args);
      };
    }
    obj[name] = wrapped;
  };

  const fdSingle = new Set([
    "readFile", "readFileSync", "writeFile", "writeFileSync",
    "appendFile", "appendFileSync",
  ]);
  const metaSingle = new Set([
    "access", "accessSync",
    "exists", "existsSync",
    "lstat", "lstatSync",
    "readlink", "readlinkSync",
    "realpath", "realpathSync",
    "stat", "statSync",
  ]);
  const singlePath = [
    "access", "accessSync", "appendFile", "appendFileSync",
    "chmod", "chmodSync", "chown", "chownSync",
    "exists", "existsSync", "lchmod", "lchmodSync", "lchown", "lchownSync",
    "lstat", "lstatSync", "lutimes", "lutimesSync",
    "mkdir", "mkdirSync", "mkdtemp", "mkdtempSync",
    "openAsBlob", "readFile", "readFileSync",
    "readlink", "readlinkSync", "realpath", "realpathSync",
    "rm", "rmSync", "rmdir", "rmdirSync",
    "stat", "statSync", "statfs", "statfsSync",
    "truncate", "truncateSync", "unlink", "unlinkSync",
    "utimes", "utimesSync", "watch", "watchFile", "unwatchFile",
    "writeFile", "writeFileSync",
  ];
  const twoPath = [
    "copyFile", "copyFileSync", "link", "linkSync", "rename", "renameSync",
  ];
  const symlinkFns = ["symlink", "symlinkSync"];
  const listFns = ["readdir", "readdirSync", "opendir", "opendirSync"];
  const cpFns = ["cp", "cpSync"];
  const globFns = ["glob", "globSync"];
  const streamFns = ["createReadStream", "createWriteStream"];

  const wrapFsTarget = (target, syncFs) => {
    for (const name of singlePath) {
      const allowFd = fdSingle.has(name);
      const allowGameDir = metaSingle.has(name);
      wrapFn(target, name, (args) => recordPath(args[0], allowFd, allowGameDir));
    }
    for (const name of twoPath) {
      wrapFn(target, name, (args) => {
        recordPath(args[0]);
        recordPath(args[1]);
      });
    }
    for (const name of symlinkFns) {
      wrapFn(target, name, (args) => {
        const dest = recordPath(args[1]);
        recordPath(args[0]);
        if (dest && (typeof args[0] === "string" || Buffer.isBuffer(args[0]))) {
          const rawTarget = typeof args[0] === "string" ? args[0] : args[0].toString("utf8");
          if (!path.isAbsolute(rawTarget)) {
            const linked = path.resolve(path.dirname(dest), rawTarget);
            paths.add(linked);
            snapFileState(linked);
          }
        }
      });
    }
    for (const name of listFns) {
      wrapFn(target, name, (args) => recordDir(args[0]));
    }
    for (const name of cpFns) {
      wrapFn(target, name, (args) => {
        wide = true;
        recordDir(args[0]);
        recordPath(args[0]);
        recordPath(args[1]);
      });
    }
    for (const name of globFns) {
      wrapFn(target, name, (args) => {
        wide = true;
        const opts = args[1] && typeof args[1] === "object" ? args[1] : null;
        recordDir(opts && opts.cwd !== undefined ? opts.cwd : process.cwd());
      });
    }
    for (const name of streamFns) {
      wrapFn(target, name, (args) => {
        const opts = args[1] && typeof args[1] === "object" ? args[1] : null;
        if (args[0] == null && opts && opts.fd !== undefined) {
          recordPath(opts.fd, true);
        } else {
          recordPath(args[0], false);
        }
      });
    }
    if (syncFs) {
      wrapFn(target, "openSync", (args) => recordPath(args[0]), (fd) => {
        if (typeof fd === "number") openedFds.add(fd);
      });
      wrapFn(target, "closeSync", (args) => {
        if (typeof args[0] === "number") openedFds.delete(args[0]);
      });
      wrapFn(target, "close", (args) => {
        if (typeof args[0] === "number") openedFds.delete(args[0]);
      });
      const origOpen = target.open;
      if (typeof origOpen === "function") {
        target.open = function (...args) {
          if (internalDepth > 0) return origOpen.apply(this, args);
          recordPath(args[0]);
          const last = args.length - 1;
          if (last >= 0 && typeof args[last] === "function") {
            const cb = args[last];
            args[last] = function (err, fd) {
              if (!err && typeof fd === "number") openedFds.add(fd);
              return cb.apply(this, arguments);
            };
          }
          return origOpen.apply(this, args);
        };
      }
    } else {
      const origPromiseOpen = target.open;
      if (typeof origPromiseOpen === "function") {
        target.open = function (...args) {
          if (internalDepth > 0) return origPromiseOpen.apply(this, args);
          recordPath(args[0]);
          const res = origPromiseOpen.apply(this, args);
          if (res && typeof res.then === "function") {
            return res.then((handle) => {
              if (handle && typeof handle === "object") openedHandles.add(handle);
              return handle;
            });
          }
          return res;
        };
      }
    }
  };

  wrapFsTarget(fs, true);
  wrapFsTarget(fsPromises, false);

  const mayPointIntoGame = (raw) => {
    const text = String(raw);
    if (!text) return false;
    const lower = text.toLowerCase();
    if (lower.includes("tests")) return true;
    if (!gameDir) return false;
    if (text.includes(gameDir) || (gameDirRaw && text.includes(gameDirRaw))) return true;
    const parts = [text];
    const eq = text.indexOf("=");
    if (eq > 0 && eq < text.length - 1) parts.push(text.slice(eq + 1));
    for (const piece of parts) {
      if (!piece.includes("/") && !piece.includes("\\")) continue;
      try {
        const info = canonicalOf(piece);
        for (const cand of [info.parentRes, info.res]) {
          if (cand === gameDir || isInside(cand, gameDir)) {
            const inCommon = commonSubdirs.some((d) => cand === d || isInside(cand, d));
            if (!inCommon) return true;
          }
        }
      } catch {
      }
    }
    return false;
  };

  const isTraceable = (args) => {
    if (!headless || typeof args[0] !== "string" || path.resolve(args[0]) !== headless) return false;
    const opts = args.slice(1).find((arg) => arg && typeof arg === "object" && !Array.isArray(arg)) ?? {};
    if (opts.shell) return false;
    const env = opts.env ?? process.env;
    const cwd = String(opts.cwd ?? process.cwd());
    // WHY: 子プロセスが読む物は記録できないので、ゲーム内のパスを指しうる文字を渡した時は広い鍵にする。
    const given = [
      ...(Array.isArray(args[1]) ? args[1] : []),
      ...Object.keys(env).filter((key) => env[key] !== startEnv[key]).map((key) => env[key]),
      opts.input ?? "",
      cwd === startCwd ? "" : cwd,
    ];
    return !given.some(mayPointIntoGame);
  };

  for (const name of ["exec", "execSync", "fork"]) {
    wrapFn(cp, name, () => {
      wide = true;
    });
  }
  for (const name of ["execFile", "execFileSync", "spawn", "spawnSync"]) {
    wrapFn(cp, name, (args) => {
      if (!isTraceable(args)) wide = true;
    });
  }

  wrapFn(process, "loadEnvFile", (args) => recordPath(args[0] ?? ".env"));
  wrapFn(process, "getBuiltinModule", (args) => {
    if (opaqueModules.has(String(args[0]).replace(/^node:/, ""))) wide = true;
  });
  for (const name of ["binding", "dlopen"]) {
    wrapFn(process, name, () => {
      wide = true;
    });
  }

  const OrigWorker = wt.Worker;
  if (typeof OrigWorker === "function") {
    wt.Worker = class TracedWorker extends OrigWorker {
      constructor(...args) {
        wide = true;
        super(...args);
      }
    };
  }

  if (typeof moduleApi.registerHooks === "function") {
    moduleApi.registerHooks({
      resolve(specifier, context, nextResolve) {
        try {
          if (opaqueModules.has(specifier.replace(/^node:/, ""))) wide = true;
          const res = nextResolve(specifier, context);
          if (res && typeof res.url === "string") recordUrl(res.url);
          if (/^\.{0,2}\//.test(specifier) && !res.url.endsWith(path.basename(specifier))) wide = true;
          return res;
        } catch (err) {
          if (
            context
            && typeof context.parentURL === "string"
            && context.parentURL.startsWith("file:")
            && (specifier.startsWith("./") || specifier.startsWith("../"))
            && path.extname(specifier)
          ) {
            try {
              recordUrl(new URL(specifier, context.parentURL).href);
            } catch {
              wide = true;
            }
          } else if (typeof specifier !== "string" || !specifier.startsWith("node:")) {
            wide = true;
          }
          throw err;
        }
      },
      load(url, context, nextLoad) {
        recordUrl(url);
        return nextLoad(url, context);
      },
    });
  } else {
    wide = true;
  }

  if (typeof moduleApi.syncBuiltinESMExports === "function") {
    moduleApi.syncBuiltinESMExports();
  } else {
    wide = true;
  }

  process.on("exit", () => withInternal(() => {
    try {
      origWriteFileSync(
        traceFile,
        JSON.stringify({
          wide,
          paths: [...paths],
          dirs: [...dirs],
          files: beforeFiles,
          dirStates: beforeDirs,
        }),
        "utf8",
      );
    } catch {
    }
  }));
}
