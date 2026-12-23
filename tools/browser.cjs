const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");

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

function launchChromium(options = {}, playwright = require(process.env.PLAYWRIGHT_CORE || "playwright-core")) {
  return playwright.chromium.launch(chromiumLaunchOptions(options));
}

module.exports = { chromiumLaunchOptions, launchChromium };
