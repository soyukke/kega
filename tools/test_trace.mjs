import fs from "node:fs";
import fsPromises from "node:fs/promises";
import cp from "node:child_process";
import wt from "node:worker_threads";
import moduleApi from "node:module";
import path from "node:path";
import util from "node:util";
import { fileURLToPath } from "node:url";

const traceFile = process.env.KEGA_TEST_TRACE;
delete process.env.KEGA_TEST_TRACE;

if (traceFile) {
  const origWriteFileSync = fs.writeFileSync;
  const headless = process.argv[2] ? path.resolve(process.argv[2]) : null;
  const paths = new Set();
  const dirs = new Set();
  const startEnv = { ...process.env };
  const startCwd = process.cwd();
  const opaqueModules = new Set(["cluster", "inspector", "inspector/promises", "repl", "sqlite", "test", "wasi"]);
  const openedFds = new Set();
  const openedHandles = new WeakSet();
  let wide = false;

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

  const recordPath = (arg, allowFd = false) => {
    try {
      const resolved = toPath(arg, allowFd);
      if (resolved) paths.add(resolved);
      return resolved;
    } catch {
      wide = true;
      return null;
    }
  };

  const recordDir = (arg) => {
    try {
      const resolved = toPath(arg, false);
      if (resolved) dirs.add(resolved);
    } catch {
      wide = true;
    }
  };

  const recordUrl = (url) => {
    try {
      if (typeof url === "string" && url.startsWith("file:")) {
        paths.add(fileURLToPath(url));
      }
    } catch {
      wide = true;
    }
  };

  const wrapFn = (obj, name, onCall, onReturn) => {
    const orig = obj[name];
    if (typeof orig !== "function") return;
    const wrapped = function (...args) {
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
      wrapFn(target, name, (args) => recordPath(args[0], allowFd));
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
            paths.add(path.resolve(path.dirname(dest), rawTarget));
          }
        }
      });
    }
    for (const name of listFns) {
      wrapFn(target, name, (args) => recordDir(args[0]));
    }
    for (const name of cpFns) {
      wrapFn(target, name, (args) => {
        recordDir(args[0]);
        recordPath(args[0]);
        recordPath(args[1]);
      });
    }
    for (const name of globFns) {
      wrapFn(target, name, (args) => {
        const patterns = Array.isArray(args[0]) ? args[0] : [args[0]];
        const opts = args[1] && typeof args[1] === "object" ? args[1] : null;
        recordDir(opts && opts.cwd !== undefined ? opts.cwd : process.cwd());
        for (const pat of patterns) {
          if (typeof pat !== "string" || pat.startsWith("/") || pat.includes("..")) {
            wide = true;
          }
        }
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

  const isTraceable = (args) => {
    if (!headless || typeof args[0] !== "string" || path.resolve(args[0]) !== headless) return false;
    const opts = args.slice(1).find((arg) => arg && typeof arg === "object" && !Array.isArray(arg)) ?? {};
    if (opts.shell) return false;
    const env = opts.env ?? process.env;
    const cwd = String(opts.cwd ?? process.cwd());
    // WHY: 子プロセスが読む物は記録できないので、tests/ を指しうる文字を渡した時は広い鍵にする。
    const given = [
      ...(Array.isArray(args[1]) ? args[1] : []),
      ...Object.keys(env).filter((key) => env[key] !== startEnv[key]).map((key) => env[key]),
      opts.input ?? "",
      cwd === startCwd ? "" : cwd,
    ];
    return !given.some((value) => String(value).toLowerCase().includes("tests"));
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

  process.on("exit", () => {
    try {
      origWriteFileSync(traceFile, JSON.stringify({ wide, paths: [...paths], dirs: [...dirs] }), "utf8");
    } catch {
    }
  });
}
