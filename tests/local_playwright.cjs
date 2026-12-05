// Local pipe driver for machines that have the Node bindings but lack the Python bindings.
// Only the static preview uses HTTP. Driver requests and replies use stdin/stdout.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { pathToFileURL } = require("node:url");

const origin = process.argv[2];
const siteFiles = pathToFileURL(path.resolve(__dirname, "../site") + path.sep).href;
let browser, page;
const issues = { external: [], errors: [] };

function installedPlaywright() {
  const bundled = path.join(os.homedir(), ".cache", "codex-runtimes", "codex-primary-runtime",
    "dependencies", "node", "node_modules", "playwright");
  for (const name of ["playwright", "playwright-core", bundled]) {
    try {
      return require(require.resolve(name));
    } catch (error) {
      if (error.code !== "MODULE_NOT_FOUND") throw error;
    }
  }
  throw new Error("Install the Python or Node Playwright bindings to run this test.");
}

function cachedHeadlessShell(pw) {
  const cache = path.dirname(path.dirname(path.dirname(pw.chromium.executablePath())));
  const dirs = fs.existsSync(cache) ? fs.readdirSync(cache) : [];
  const shells = dirs.filter(name => /^chromium_headless_shell-\d+$/.test(name))
    .sort((a,b) => Number(b.split("-").at(-1)) - Number(a.split("-").at(-1)));
  for (const name of shells) {
    for (const relative of ["chrome-headless-shell-win64/chrome-headless-shell.exe",
        "chrome-linux/headless_shell", "chrome-headless-shell-linux64/chrome-headless-shell",
        "chrome-headless-shell-mac-arm64/chrome-headless-shell"]) {
      const executable = path.join(cache, name, relative);
      if (fs.existsSync(executable)) return executable;
    }
  }
}

async function start(launchArgs) {
  const pw = installedPlaywright();
  const options = fs.existsSync(pw.chromium.executablePath()) ? {} :
    { executablePath: cachedHeadlessShell(pw) };
  browser = await pw.chromium.launch({ ...options, args: launchArgs });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 },
    acceptDownloads: true, serviceWorkers: "block" });
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || url.href.startsWith(siteFiles)) await route.continue();
    else {
      issues.external.push(route.request().url());
      await route.abort();
    }
  });
  page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => issues.errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") issues.errors.push(message.text());
  });
  page.on("websocket", socket => issues.external.push(socket.url()));
  return browser.version();
}

async function run({method, selector, args}) {
  if (method === "start") return start(args[0]);
  if (method === "close") return browser && browser.close();
  if (method === "issues") return issues;
  if (method === "reload") { await page.reload(); return; }
  if (method === "goto") { await page.goto(args[0]); return; }
  if (method === "pressKey") return page.keyboard.press(args[0]);
  if (method === "png") {
    const bytes = await page.locator(selector).screenshot({ timeout: 30000 });
    return bytes.toString("base64");
  }
  if (method === "downloadCsv") {
    const incoming = page.waitForEvent("download");
    await page.locator("#export").click();
    const file = await incoming;
    return [file.suggestedFilename(), fs.readFileSync(await file.path(), "utf8")];
  }
  const target = selector ? page.locator(selector) : page;
  // Python Playwright recognizes a function expression supplied as a string.
  // The Node API takes a function object for the same evaluation.
  if ((method === "evaluate" || method === "evaluateAll") && /^(?:\([^)]*\)|\w+)\s*=>/.test(args[0])) {
    args[0] = require("node:vm").runInNewContext("(" + args[0] + ")");
  }
  return target[method](...args);
}

(async () => {
  try {
    for await (const line of readline.createInterface({input: process.stdin, crlfDelay: Infinity})) {
      try {
        const result = await run(JSON.parse(line));
        process.stdout.write(JSON.stringify({result: result ?? null}) + "\n");
      } catch (error) {
        process.stdout.write(JSON.stringify({error: error.stack}) + "\n");
      }
    }
  } finally {
    if (browser) await browser.close();
  }
})();
