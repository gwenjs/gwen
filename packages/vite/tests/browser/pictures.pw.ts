/** `pictureOf` in a real game: one load for each engine and each url, what a renderer can draw. */
import { createServer } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/pictures-app/src/globals";
import type { Picture } from "@gwenjs/renderer-core";

declare global {
  var __pixelOf: (source: Picture["source"]) => number[];
  var __kept: Picture | undefined;
  var __late: Promise<PromiseSettledResult<void>[]> | undefined;
}

/** 2 by 2 pixels of one colour. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGM4IRd1Qi6KAUIBACTGBQFVr/vpAAAAAElFTkSuQmCC",
  "base64",
);
/** The pixel of {@link PNG}. */
const COLOUR = [200, 30, 90, 255];
const PICTURE = { contentType: "image/png", body: PNG };

let app: App | undefined;

test.beforeAll(async () => {
  app = await openApp({ fixture: "pictures-app" });
});

test.afterAll(async () => {
  await app?.close();
  app = undefined;
});

/** The paths the page asks the server for. */
function requested(page: Page): string[] {
  const paths: string[] = [];
  page.on("request", (request) => paths.push(new URL(request.url()).pathname));
  return paths;
}

function thrown(page: Page): string[] {
  const messages: string[] = [];
  page.on("pageerror", (error) => messages.push(error.message));
  return messages;
}

const asked = (paths: readonly string[], path: string): number =>
  paths.filter((each) => each === path).length;

/** A gate on an answer of the server. */
function gate(): { readonly opened: Promise<void>; open(): void } {
  let open = (): void => {};
  const opened = new Promise<void>((done) => {
    open = done;
  });
  return { opened, open: () => open() };
}

/** The game is running and its ten actors have their picture. */
async function open(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // What a renderer of pixels does: draw the source, then read one pixel back.
    globalThis.__pixelOf = (source) => {
      const canvas = document.createElement("canvas");
      canvas.width = 2;
      canvas.height = 2;
      const context = canvas.getContext("2d");
      if (context === null || source === undefined) return [];
      context.drawImage(source, 0, 0);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
  });
  await page.goto(app?.url ?? "");
  await expect.poll(() => page.evaluate(() => globalThis.__pictures?.crowd.length)).toBe(10);
}

/** Answers every picture of the app. A route added after it wins. */
async function serve(page: Page): Promise<void> {
  await page.route("**/pictures/**", (route) => route.fulfill(PICTURE));
}

test("one url is one load", async ({ page }) => {
  const paths = requested(page);
  await serve(page);
  await open(page);

  const seen = await page.evaluate(async () => {
    const game = globalThis.__pictures;
    const first = game?.crowd[0];
    if (game === undefined || first === undefined) return undefined;
    // A renderer plugin asks in its `setup`, with the engine it is given there.
    let fromSetup: Picture | undefined;
    await game.engine.use({
      name: "pictures:renderer",
      setup(engine) {
        const url = "/pictures/hero.png";
        fromSetup = game.pictureOf(engine, { kind: "image", key: "hero", url });
      },
    });
    await first.ready;
    return {
      objects: new Set(game.crowd).size,
      sameInSetup: fromSetup === first,
      fields: Object.keys(first).sort(),
      pixel: globalThis.__pixelOf(first.source),
    };
  });

  expect(seen).toEqual({
    objects: 1,
    sameInSetup: true,
    fields: ["ready", "source"],
    pixel: COLOUR,
  });
  expect(asked(paths, "/pictures/hero.png")).toBe(1);
});

test("each engine loads its own", async ({ page }) => {
  const errors = thrown(page);
  const answers = gate();
  await serve(page);
  await page.route("**/pictures/late*.png", async (route) => {
    await answers.opened;
    const missing = route.request().url().endsWith("late-missing.png");
    await route.fulfill(missing ? { status: 404 } : PICTURE);
  });
  await open(page);

  const two = await page.evaluate(async () => {
    const game = globalThis.__pictures;
    const url = "/pictures/hero.png";
    const other = await game?.createEngine();
    if (game === undefined || other === undefined) return undefined;
    const mine = game.ask(url);
    const theirs = game.pictureOf(other, { kind: "image", key: url, url });
    await Promise.all([mine.ready, theirs.ready]);
    await other.stop();
    return {
      oneObject: mine === theirs,
      oneSource: mine.source === theirs.source,
      drawn: [globalThis.__pixelOf(mine.source), globalThis.__pixelOf(theirs.source)],
    };
  });
  expect(two).toEqual({ oneObject: false, oneSource: false, drawn: [COLOUR, COLOUR] });

  // An engine is stopped while its two files are on the way: one will come, one will fail.
  await page.evaluate(async () => {
    const game = globalThis.__pictures;
    const other = await game?.createEngine();
    if (game === undefined || other === undefined) return;
    const pictures = ["/pictures/late.png", "/pictures/late-missing.png"].map((url) =>
      game.pictureOf(other, { kind: "image", key: url, url }),
    );
    globalThis.__kept = pictures[0];
    globalThis.__late = Promise.allSettled(pictures.map((picture) => picture.ready));
    await other.stop();
  });
  answers.open();
  const after = await page.evaluate(async () => {
    const game = globalThis.__pictures;
    const late = await globalThis.__late;
    const next = await game?.createEngine();
    if (game === undefined || next === undefined || late === undefined) return undefined;
    const url = "/pictures/late.png";
    const again = game.pictureOf(next, { kind: "image", key: url, url });
    await again.ready;
    const result = {
      stopped: late.map((each) => (each.status === "fulfilled" ? each.status : each.reason.code)),
      oneObject: again === globalThis.__kept,
      drawn: globalThis.__pixelOf(again.source),
    };
    await next.stop();
    return result;
  });

  expect(after).toEqual({
    stopped: ["fulfilled", "RENDERER:IMAGE_LOAD_FAILED"],
    oneObject: false,
    drawn: COLOUR,
  });
  expect(errors).toEqual([]);
});

test("held answer fills it", async ({ page }) => {
  const answer = gate();
  await serve(page);
  await page.route("**/pictures/slow.png", async (route) => {
    await answer.opened;
    await route.fulfill(PICTURE);
  });
  await open(page);

  const request = page.waitForRequest("**/pictures/slow.png");
  await page.evaluate(() => {
    globalThis.__kept = globalThis.__pictures?.ask("/pictures/slow.png");
  });
  await request;
  const held = await page.evaluate(async () => {
    const kept = globalThis.__kept;
    if (kept === undefined) return undefined;
    const frame = new Promise<string>((done) => requestAnimationFrame(() => done("pending")));
    return {
      hasSource: kept.source !== undefined,
      ready: await Promise.race([kept.ready.then(() => "fulfilled"), frame]),
      oneObject: globalThis.__pictures?.ask("/pictures/slow.png") === kept,
    };
  });
  expect(held).toEqual({ hasSource: false, ready: "pending", oneObject: true });

  answer.open();
  const filled = await page.evaluate(async () => {
    await globalThis.__kept?.ready;
    return globalThis.__pixelOf(globalThis.__kept?.source);
  });

  expect(filled).toEqual(COLOUR);
});

test("failed load asked again", async ({ page }) => {
  const paths = requested(page);
  let there = false;
  await serve(page);
  await page.route("**/pictures/later.png", (route) =>
    route.fulfill(there ? PICTURE : { status: 404 }),
  );
  await open(page);

  const failed = await page.evaluate(async () => {
    const game = globalThis.__pictures;
    if (game === undefined) return undefined;
    const url = "/pictures/later.png";
    const first = game.ask(url);
    const second = game.ask(url, "another key");
    globalThis.__kept = first;
    const [one, two] = await Promise.all(
      [first, second].map((picture) =>
        picture.ready.then(
          () => undefined,
          (error: unknown) => error,
        ),
      ),
    );
    if (!(one instanceof Error) || !("code" in one)) return undefined;
    return {
      oneError: one === two,
      name: one.name,
      code: one.code,
      namesUrl: one.message.includes(`"${url}"`),
      browserCause: one.cause instanceof DOMException,
      hasSource: first.source !== undefined,
    };
  });
  expect(failed).toEqual({
    oneError: true,
    name: "GwenError",
    code: "RENDERER:IMAGE_LOAD_FAILED",
    namesUrl: true,
    browserCause: true,
    hasSource: false,
  });
  expect(asked(paths, "/pictures/later.png")).toBe(1);

  there = true;
  const again = await page.evaluate(async () => {
    const old = globalThis.__kept;
    const next = globalThis.__pictures?.ask("/pictures/later.png");
    if (old === undefined || next === undefined) return undefined;
    const loads = await next.ready.then(
      () => "fulfilled",
      () => "rejected",
    );
    return {
      oneObject: next === old,
      loads,
      drawn: globalThis.__pixelOf(next.source),
      old: await old.ready.then(
        () => "fulfilled",
        () => "rejected",
      ),
    };
  });

  expect(again).toEqual({ oneObject: false, loads: "fulfilled", drawn: COLOUR, old: "rejected" });
  expect(asked(paths, "/pictures/later.png")).toBe(2);
});

test("unhandled failure names url", async ({ page }) => {
  const errors = thrown(page);
  await serve(page);
  await page.route("**/pictures/lost.png", (route) => route.fulfill({ status: 404 }));
  await open(page);

  // Nobody takes `ready`.
  await page.evaluate(() => {
    globalThis.__pictures?.ask("/pictures/lost.png");
  });

  await expect.poll(() => errors).toHaveLength(1);
  expect(errors[0]).toContain('"/pictures/lost.png"');
  expect(errors[0]).toContain("RENDERER:IMAGE_LOAD_FAILED");
});

/** A server on another port, so another origin: `/shared.png` allows it, `/private.png` does not. */
async function otherOrigin(): Promise<{ readonly url: string; close(): Promise<void> }> {
  const server = createServer((request, response) => {
    response.setHeader("content-type", "image/png");
    if (request.url === "/shared.png") response.setHeader("access-control-allow-origin", "*");
    response.end(PNG);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

test("another origin needs CORS", async ({ page }) => {
  const other = await otherOrigin();
  try {
    await serve(page);
    await open(page);

    const seen = await page.evaluate(async (base) => {
      const game = globalThis.__pictures;
      if (game === undefined) return undefined;
      const shared = game.ask(`${base}/shared.png`);
      const closed = game.ask(`${base}/private.png`);
      const home = game.ask(new URL("/pictures/home.png", location.href).href);
      const code = closed.ready.then(
        () => "fulfilled",
        (error: { code?: string }) => error.code,
      );
      await Promise.all([shared.ready, home.ready]);
      const readBack = ({ source }: Picture) => {
        try {
          return globalThis.__pixelOf(source);
        } catch (error) {
          return error instanceof DOMException ? error.name : "not a DOMException";
        }
      };
      const attribute = ({ source }: Picture) =>
        source instanceof HTMLImageElement ? source.getAttribute("crossorigin") : "no image";
      return {
        shared: attribute(shared),
        // `getImageData` throws on a canvas the pixels of another origin tainted.
        read: readBack(shared),
        closed: await code,
        home: attribute(home),
        relative: attribute(game.ask("/pictures/hero.png")),
      };
    }, other.url);

    expect(seen).toEqual({
      shared: "anonymous",
      read: COLOUR,
      closed: "RENDERER:IMAGE_LOAD_FAILED",
      home: null,
      relative: null,
    });
  } finally {
    await other.close();
  }
});

test("an asset makes no request", async ({ page }) => {
  const paths = requested(page);
  await serve(page);
  await open(page);

  const seen = await page.evaluate(async () => {
    const game = globalThis.__pictures;
    if (game === undefined) return undefined;
    const bitmap = await createImageBitmap(new ImageData(2, 2));
    game.keep("/pictures/packed.png", bitmap);
    const packed = game.ask("/pictures/packed.png");
    await packed.ready;
    // `assets` does not have this one yet, as while it loads it: the loader loads it too.
    const early = game.ask("/pictures/early.png");
    await early.ready;
    game.keep("/pictures/early.png", bitmap);
    return {
      fromAssets: packed.source === bitmap,
      oneObject: game.ask("/pictures/early.png") === early,
      ownImage: early.source instanceof HTMLImageElement,
    };
  });

  expect(seen).toEqual({ fromAssets: true, oneObject: true, ownImage: true });
  expect(asked(paths, "/pictures/packed.png")).toBe(0);
  expect(asked(paths, "/pictures/early.png")).toBe(1);
});
