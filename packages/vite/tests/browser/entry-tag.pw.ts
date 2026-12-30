/** The entry tag in Chromium: a built page asks only for files that are there, the game starts once. */
import { expect, test, type BrowserContext } from "@playwright/test";
import type { Plugin } from "vite";
import { openApp, type App, type AppOptions } from "./support";

const ENTRY = "/@gwenjs/gwen-entry";
const TAG = `<script type="module" src="${ENTRY}"></script>`;
const page = (body: string): string => `<!doctype html><html><body>${body}</body></html>`;

/** One line per engine that enters the scene: it counts the real starts of the game. */
const LEVEL = `import { defineScene, onEnter } from "@gwenjs/core/scene";
export default defineScene("level", () => {
  onEnter(() => {
    (globalThis.__entered ??= []).push("level");
  });
});
`;

/** The line core logs when it loads, in dev only. */
const CORE_LOADED = "[GWEN] WASM core loaded — light variant active";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** Opens the app in a tab of its own: what started, and everything that went wrong. */
async function play(context: BrowserContext, options: AppOptions, path = "") {
  app = await openApp({
    ...options,
    fixture: "scene-default-app",
    files: { "src/scenes/level.ts": LEVEL, ...options.files },
  });
  const tab = await context.newPage();
  const problems: string[] = [];
  tab.on("response", (answer) => {
    if (answer.status() >= 400) problems.push(`${answer.status()} ${answer.url()}`);
  });
  tab.on("console", (message) => {
    // The debug lines of the Vite client say that the dev socket is open.
    if (message.type() === "debug") return;
    const devLog = options.built !== true && message.type() === "log";
    if (devLog && message.text() === CORE_LOADED) return;
    problems.push(message.text());
  });
  tab.on("pageerror", (error) => problems.push(error.message));
  await tab.goto(`${app.url}${path}`);
  const entered = () => tab.evaluate(() => globalThis.__entered ?? []);
  await expect.poll(entered, { message: problems.join("\n") }).not.toEqual([]);
  // A second engine starts with the first one: give it the time of many frames.
  await tab.waitForLoadState("networkidle");
  await tab.evaluate(async () => {
    for (let frame = 0; frame < 30; frame++) {
      await new Promise((done) => requestAnimationFrame(done));
    }
  });
  const result = {
    entered: await entered(),
    scripts: await tab.locator('script[type="module"]').count(),
    problems,
  };
  await tab.close();
  await app.close();
  app = undefined;
  return result;
}

const ONCE = { entered: ["level"], problems: [] };
const BUILT_ONCE = { ...ONCE, scripts: 1 };

test("a built app leaves NODE_ENV as it was", async () => {
  const mode = process.env["NODE_ENV"];
  delete process.env["NODE_ENV"];
  try {
    app = await openApp({ fixture: "scene-default-app", built: true });
    // A value left here turns every later dev server of the run into a production one.
    expect(process.env["NODE_ENV"]).toBeUndefined();
  } finally {
    if (mode === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = mode;
  }
});

test("a built game starts once with tag, no tag, .gwen page and base", async ({ context }) => {
  const gwenPage = ".gwen/index.html";
  for (const [name, body] of [
    ["tag", TAG],
    ["no tag", ""],
  ] as const) {
    const files = { "index.html": page(body) };
    expect(await play(context, { built: true, files }), name).toEqual(BUILT_ONCE);
    expect(await play(context, { built: true, files, base: "/sub/" }), name).toEqual(BUILT_ONCE);
    const generated = { built: true, input: gwenPage, files: { [gwenPage]: page(body) } };
    expect(await play(context, generated, gwenPage), name).toEqual(BUILT_ONCE);
  }
});

/** A page whose script imports the entry: from a file, then inline. */
const IMPORTING = [
  {
    "index.html": page(`<script type="module" src="/main.ts"></script>`),
    "main.ts": `import "${ENTRY}";\n`,
  },
  { "index.html": page(`<script type="module">import "${ENTRY}";</script>`) },
];

test("a page that imports the entry starts once in dev and build", async ({ context }) => {
  for (const files of IMPORTING) {
    expect(await play(context, { built: true, files })).toEqual(BUILT_ONCE);
    expect(await play(context, { files })).toMatchObject(ONCE);
  }
});

test("an importing page with a later hook tag starts once in dev and build", async ({
  context,
}) => {
  // What the CLI does: a tag of its own, added in a `pre` hook after the one of `gwen()`.
  const lateTag: Plugin = {
    name: "test:late-entry-tag",
    transformIndexHtml: { order: "pre", handler: (html) => html + TAG },
  };
  for (const files of IMPORTING) {
    const options = { files, extraPlugins: [lateTag] };
    expect(await play(context, { ...options, built: true })).toEqual(BUILT_ONCE);
    expect(await play(context, options)).toMatchObject(ONCE);
  }
});

test("a game with no index.html and a base starts once in dev", async ({ context }) => {
  const options = { base: "/sub/", without: ["index.html"] };
  expect(await play(context, options)).toMatchObject(ONCE);
});
