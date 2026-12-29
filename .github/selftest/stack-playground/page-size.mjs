// Checks that the page of one game, with one renderer only, is as large as the window (gwen#2120):
// `node page-size.mjs html` or `node page-size.mjs three`. A1 to A6 are the acceptance lines.
import { gwen } from "@gwenjs/vite";
import { chromium } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as listenOn } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createServer, preview } from "vite";

const GAMES = {
  html: { layer: "renderer:html:main", scale: 1 },
  three: { layer: "renderer:three:world", scale: 2 },
};
const CODE = "RENDERER:ROOT_NO_SIZE";
/** Longer than the 2 s wait of the warning: a second one would be there. */
const LATE = 3500;
/** Read before Vite writes NODE_ENV in this process: `gwen build` must not inherit it. */
const ENV = { ...process.env };

const name = process.argv[2] ?? "";
const game = GAMES[name];
if (game === undefined) throw new Error(`STACK_PLAYGROUND:UNKNOWN_GAME: ${name}`);
// A copy: `gwen dev` and `gwen build` write in the folder of the game. Its packages are those above.
const root = join(import.meta.dirname, ".run", name);
rmSync(root, { recursive: true, force: true });
for (const part of ["gwen.config.ts", "src"]) {
  cpSync(join(import.meta.dirname, "games", name, part), join(root, part), { recursive: true });
}
const cli = join(import.meta.dirname, "node_modules/.bin/gwen");
const failures = [];
function check(label, ok, measured) {
  const line = `${label}: ${ok ? "ok" : "FAILED"} ${JSON.stringify(measured)}`;
  console.log(line);
  if (!ok) failures.push(line);
}

/**
 * Reads `measure` until `ok` accepts it, for 30 s at most (a cold dev server). Returns the last one.
 * A read that rejects (the page reloads) is not settled yet: at the end, its error is thrown.
 */
async function settle(measure, ok) {
  const end = Date.now() + 30_000;
  for (;;) {
    try {
      const measured = await measure();
      if (ok(measured) || Date.now() >= end) return measured;
    } catch (error) {
      if (Date.now() >= end) throw error;
    }
    await sleep(100);
  }
}

const measurePage = (page) =>
  page.evaluate((layer) => {
    const element = document.querySelector(`[data-gwen-layer="${layer}"]`);
    const box = element?.getBoundingClientRect();
    const html = document.documentElement;
    return {
      window: [innerWidth, innerHeight],
      box: box ? [box.x, box.y, box.width, box.height] : null,
      margin: getComputedStyle(document.body).margin,
      body: document.body.clientHeight,
      overflow: [html.scrollWidth - html.clientWidth, html.scrollHeight - html.clientHeight],
      layers: [...document.querySelectorAll("[data-gwen-layer]")].map((n) => n.dataset.gwenLayer),
      canvas: element instanceof HTMLCanvasElement ? [element.width, element.height] : undefined,
    };
  }, game.layer);

const fills = ({ window: [width, height], box, margin, body, overflow, layers }) =>
  `${box}` === `${[0, 0, width, height]}` &&
  margin === "0px" &&
  body === height &&
  `${overflow}` === "0,0" &&
  `${layers}` === game.layer;

/** The colour of the screen at the four corners of the window. */
async function corners(page) {
  const png = (await page.screenshot()).toString("base64");
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${data}`)).blob(),
    );
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
    context.drawImage(image, 0, 0);
    const [right, bottom] = [image.width - 1, image.height - 1];
    const at = [
      [0, 0],
      [right, 0],
      [0, bottom],
      [right, bottom],
    ];
    return at.map(([x, y]) => context.getImageData(x, y, 1, 1).data.slice(0, 3).join(" "));
  }, png);
}

/** Opens `url` in a new window of 800 x 600 and collects what the console of its document says. */
async function withPage(browser, url, use) {
  const context = await browser.newContext({
    viewport: { width: 800, height: 600 },
    deviceScaleFactor: game.scale,
  });
  try {
    const page = await context.newPage();
    const lines = [];
    page.on("framenavigated", (frame) => frame === page.mainFrame() && (lines.length = 0));
    page.on("console", (message) => lines.push(message.text()));
    page.on("pageerror", (error) => lines.push(error.message));
    await page.goto(url);
    await use(page, lines);
  } finally {
    await context.close();
  }
}

/** The page fills the window (`line`: A1, A2 or A3), then follows it to another size (A4). */
const sized = (browser, url, line) =>
  withPage(browser, url, async (page, lines) => {
    const first = await settle(() => measurePage(page), fills);
    check(`${line} ${name}`, fills(first), fills(first) ? first : { ...first, console: lines });
    await page.setViewportSize({ width: 500, height: 900 });
    const drawn = name === "three";
    const follows = (m) =>
      fills(m) &&
      `${m.window}` === "500,900" &&
      (!drawn || (`${m.canvas}` === "1000,1800" && m.corners.every((c) => c === "0 255 0")));
    const after = await settle(
      async () => ({
        ...(await measurePage(page)),
        corners: drawn ? await corners(page) : undefined,
      }),
      follows,
    );
    check(`A4 ${name} (page of ${line})`, follows(after), after);
  });

/** A5: the page of the author gives `body` no height. */
const unsized = (browser, url, server) =>
  withPage(browser, url, async (page, lines) => {
    const warnings = () => lines.filter((line) => line.includes(CODE));
    await settle(warnings, (found) => found.length > 0);
    await sleep(LATE);
    const found = warnings();
    const css = /Add [^\n]*:\n([^\n]+)\n/.exec(found[0] ?? "")?.[1];
    const before = await measurePage(page);
    if (css !== undefined) await page.addStyleTag({ content: css });
    const sizes = (m) => m.body === m.window[1] && `${m.box}` === `${[0, 0, ...m.window]}`;
    const after = await settle(() => measurePage(page), sizes);
    check(
      `A5 ${name} (${server})`,
      found.length === 1 && warnings().length === 1 && before.body === 0 && sizes(after),
      {
        warnings: warnings().length,
        css,
        before,
        after,
        console: found.length ? undefined : lines,
      },
    );
  });

const freePort = () =>
  new Promise((resolve) => {
    const probe = listenOn().listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function withViteServer(use) {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "warn",
    plugins: gwen({ root }),
    server: { host: "127.0.0.1", port: await freePort(), strictPort: true },
  });
  try {
    await server.listen();
    await use(`http://127.0.0.1:${server.config.server.port}/`);
  } finally {
    await server.close();
  }
}

async function withGwenDev(use) {
  const port = await freePort();
  // Its own process group: the kill takes what the command started too.
  const child = spawn(cli, ["dev", "--port", `${port}`], {
    cwd: root,
    env: ENV,
    detached: true,
    stdio: "inherit",
  });
  const url = `http://localhost:${port}/`;
  try {
    const up = () =>
      fetch(url).then(
        (response) => response.ok,
        () => false,
      );
    if (!(await settle(up, Boolean))) throw new Error(`STACK_PLAYGROUND:NO_DEV_SERVER: ${url}`);
    await use(url);
  } finally {
    // A command that stopped by itself has no group left to kill.
    const running = child.exitCode === null && child.signalCode === null;
    if (running) process.kill(-child.pid, "SIGKILL");
  }
}

async function built(browser) {
  const done = spawnSync(cli, ["build"], { cwd: root, env: ENV, stdio: "inherit" });
  if (done.status !== 0) throw new Error(`STACK_PLAYGROUND:BUILD_FAILED: exit ${done.status}`);
  const dist = join(root, "dist");
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const holding = files.filter((file) => readFileSync(file).includes("ROOT_NO_SIZE"));
  // An empty output holds no code either.
  const whole = existsSync(join(dist, "index.html")) && files.some((file) => file.endsWith(".js"));
  check(`A6 ${name}`, whole && holding.length === 0, { read: files.length, holding });
  const server = await preview({
    root,
    configFile: false,
    logLevel: "warn",
    preview: { host: "127.0.0.1", port: await freePort(), strictPort: true },
  });
  try {
    await sized(browser, `http://127.0.0.1:${server.config.preview.port}/`, "A3");
  } finally {
    await server.close();
  }
}

/** A5 on one dev server: a new server reads the page of the author, gone after the check. */
async function ownPage(browser, withServer, server) {
  const page = join(root, "index.html");
  writeFileSync(page, "<!doctype html><html><head></head><body></body></html>\n");
  try {
    await withServer((url) => unsized(browser, url, server));
  } finally {
    rmSync(page);
  }
}

const browser = await chromium.launch();
try {
  // First: no command of `gwen` ran, so there is no `.gwen/index.html` and the page is that of Vite.
  await withViteServer(async (url) => {
    const pages = ["index.html", ".gwen/index.html"].filter((file) => existsSync(join(root, file)));
    check(`A1 ${name} (no page file)`, pages.length === 0, { pages });
    await sized(browser, url, "A1");
  });
  await ownPage(browser, withViteServer, "vite");
  await withGwenDev((url) => sized(browser, url, "A2"));
  await ownPage(browser, withGwenDev, "gwen dev");
  await built(browser);
} finally {
  await browser.close();
}
if (failures.length > 0) {
  console.error(`STACK_PLAYGROUND:PAGE_SIZE_FAILED\n${failures.join("\n")}`);
  process.exit(1);
}
console.log(`STACK_PLAYGROUND:PAGE_SIZE_OK ${name}`);
