/** `pictureOf` draws an SVG with no size whole, with one size in Chromium, Firefox and WebKit. */
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { crc32, deflateSync } from "node:zlib";
import {
  chromium,
  expect,
  firefox,
  test,
  webkit,
  type Browser,
  type LaunchOptions,
  type Page,
} from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/pictures-app/src/globals";
import type { GwenEngine } from "@gwenjs/core";
import type { Picture } from "@gwenjs/renderer-core";

/** What a renderer sees of a picture. The four letters are the colours near its four corners. */
interface Seen {
  readonly size?: string;
  readonly src?: string;
  /** Drawn at its natural size on a canvas of the box. */
  readonly plain?: string;
  /** Drawn whole as a square. */
  readonly stretched?: string;
  /** The middle half of the box, as a source rectangle. */
  readonly frame?: string;
  readonly refused?: string;
  readonly message?: string;
  readonly hint?: string | undefined;
}

declare global {
  var __corners: (w: number, h: number, paint: (on: CanvasRenderingContext2D) => void) => string;
  var __load: (url: string, box: readonly [number, number]) => Promise<Seen>;
  /** A `decode()` of a repaired SVG waits for it. `__holding` says one does. */
  var __hold: Promise<void> | undefined;
  var __holding: boolean | undefined;
  var __release: () => void;
  var __two: readonly Picture[];
  var __settled: boolean | undefined;
  var __other: GwenEngine | undefined;
  var __results: Promise<string[]>;
}

const NS = 'xmlns="http://www.w3.org/2000/svg"';
type Box = readonly [x: number, y: number, w: number, h: number];

/** Red, lime, blue and yellow: one in each quarter of `box`. */
function quarters([x, y, w, h]: Box): string {
  return ["red", "lime", "blue", "yellow"]
    .map((fill, each) => {
      const [left, top] = [x + (each % 2) * (w / 2), y + (each > 1 ? h / 2 : 0)];
      return `<rect x="${left}" y="${top}" width="${w / 2}" height="${h / 2}" fill="${fill}"/>`;
    })
    .join("");
}
const svg = (root: string, box: Box = [0, 0, 40, 20]): string =>
  `<svg ${NS} ${root}>${quarters(box)}</svg>`;
/** Only a `viewBox` of `w` by `h`. */
const bare = (w: number, h: number): string => svg(`viewBox="0 0 ${w} ${h}"`, [0, 0, w, h]);
const SIZED = svg('width="40" height="20" viewBox="0 0 40 20"');
const LARGE = svg('width="300" height="150"', [0, 0, 300, 150]);
/** The four colours, where the first one is red only if `eacute` is read as the letter é. */
const accented = (eacute: string): string =>
  `<svg ${NS} viewBox="0 0 40 20"><style>rect[class]{fill:black}rect.\\E9 {fill:red}</style>` +
  `<rect class="${eacute}" width="20" height="10"/>${quarters([0, 0, 40, 20]).replace(/<rect[^>]*>/, "")}</svg>`;
const LATIN = '<?xml version="1.0" encoding="iso-8859-1"?>';

/** A PNG of the four colours. */
function png(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const ends = Buffer.alloc(8);
    ends.writeUInt32BE(data.length, 0);
    ends.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  const pixels = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const right = x * 2 >= w;
      const colour = y * 2 < h ? (right ? [0, 255, 0] : [255, 0, 0]) : [0, 0, 255];
      pixels.set(y * 2 >= h && right ? [255, 255, 0] : colour, y * (w * 3 + 1) + 1 + x * 3);
    }
  }
  const chunks = [
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ];
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), ...chunks]);
}

interface Answer {
  readonly contentType: string;
  readonly body: string | Buffer;
  readonly status?: number;
}
const asSvg = (body: string): Answer => ({ contentType: "image/svg+xml", body });
const WIDE: Answer = { contentType: "image/png", body: png(300, 20) };
const DOWN: Answer = { contentType: "text/html", body: "down", status: 503 };

/** By path. Each request takes the next answer, and the last one stays. */
const files = new Map<string, Answer[]>([["/pictures/hero.png", [WIDE]]]);
const serve = (path: string, ...answers: Answer[]): string => {
  files.set(path, answers);
  return path;
};
interface Each {
  readonly name: string;
  readonly browser: Browser;
  readonly page: Page;
  /** The path of every request, and its kind. */
  readonly log: { readonly path: string; readonly kind: string }[];
  /** A `fetch` of a picture waits for it. */
  reading?: Promise<void>;
  /** The CSP of the document, and where the page is. */
  policy: string;
  at: string;
}

const browsers: Each[] = [];
let dev: App | undefined;
let built: App | undefined;

async function prepare(name: string, browser: Browser): Promise<void> {
  const page = await browser.newPage();
  const each: Each = { name, browser, page, log: [], policy: "", at: "" };
  browsers.push(each);
  page.on("request", (request) =>
    each.log.push({ path: new URL(request.url()).pathname, kind: request.resourceType() }),
  );
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      // A document Playwright answers counts as public: Chromium then keeps it from loopback.
      if (each.policy === "") return route.continue();
      const response = await route.fetch();
      const headers = { ...response.headers(), "content-security-policy": each.policy };
      return route.fulfill({ response, headers });
    },
  );
  await page.route(
    (url) => url.port !== "" && /^\/picture(s\/|$)/.test(url.pathname) && files.has(url.pathname),
    async (route) => {
      const answers = files.get(new URL(route.request().url()).pathname) ?? [];
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (route.request().resourceType() === "fetch") await each.reading;
      await route.fulfill({ ...answer, headers: { "cache-control": "no-store" } });
    },
  );
  await page.addInitScript(() => {
    const letter = ([r = 0, g = 0, b = 0, a = 0]: Iterable<number>): string => {
      if (a < 200) return "-";
      const on = [r, g, b].map((value) => (value > 200 ? 1 : value < 55 ? 0 : 2)).join("");
      return { "100": "r", "010": "g", "001": "b", "110": "y" }[on] ?? "?";
    };
    globalThis.__corners = (w, h, paint) => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [w, h];
      const context = canvas.getContext("2d");
      if (context === null) return "";
      paint(context);
      return [0.05, 0.95]
        .flatMap((down) => [0.05, 0.95].map((across) => [across * w, down * h] as const))
        .map(([x, y]) => letter(context.getImageData(x, y, 1, 1).data))
        .join("");
    };
    globalThis.__load = async (url, [w, h]) => {
      const picture = globalThis.__pictures?.ask(url);
      try {
        await picture?.ready;
      } catch (error) {
        if (!(error instanceof Error) || !("code" in error)) return { refused: String(error) };
        const hint = "hint" in error && typeof error.hint === "string" ? error.hint : undefined;
        return { refused: `${error.name} ${String(error.code)}`, message: error.message, hint };
      }
      const image = picture?.source;
      if (image === undefined) return {};
      return {
        size: `${image.naturalWidth}x${image.naturalHeight}`,
        src: image.src,
        plain: globalThis.__corners(w, h, (on) => on.drawImage(image, 0, 0)),
        stretched: globalThis.__corners(90, 90, (on) => on.drawImage(image, 0, 0, 90, 90)),
        frame: globalThis.__corners(40, 40, (on) =>
          on.drawImage(image, w / 4, h / 4, w / 2, h / 2, 0, 0, 40, 40),
        ),
      };
    };
    // The browser's own `decode`, later: never the loader's.
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function (this: HTMLImageElement) {
      if (this.src.startsWith("data:image/svg") && globalThis.__hold !== undefined) {
        globalThis.__holding = true;
        await globalThis.__hold;
      }
      return decode.call(this);
    };
  });
}

let display: ChildProcess | undefined;

/** Starts `Xvfb` on a free display, and gives its name once it is ready. */
function startDisplay(): Promise<string> {
  const server = spawn("Xvfb", ["-displayfd", "1", "-nolisten", "tcp"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  display = server;
  return new Promise((done, fail) => {
    let said = "";
    let number = "";
    const failed = (why: string): void =>
      fail(new Error(`Xvfb did not start, so Firefox has no WebGL on Linux: ${why}\n${said}`));
    server.on("error", (error) => failed(error.message));
    server.on("exit", (code, signal) => failed(`it ended with ${code ?? signal}`));
    server.stderr.on("data", (chunk) => (said += String(chunk)));
    server.stdout.on("data", (chunk) => {
      number += String(chunk);
      if (number.includes("\n")) done(`:${number.trim()}`);
    });
  });
}

async function stopDisplay(): Promise<void> {
  const server = display;
  display = undefined;
  // No process id: it was never started.
  if (server?.pid === undefined || server.exitCode !== null || server.signalCode !== null) return;
  const gone = once(server, "exit");
  server.kill();
  await gone;
}

/** On Linux, a headless Firefox has WebGL only with an X display. */
async function firefoxOptions(): Promise<LaunchOptions> {
  if (process.platform !== "linux" || process.env["DISPLAY"]) return {};
  return {
    env: { ...process.env, DISPLAY: await startDisplay() },
    firefoxUserPrefs: { "webgl.force-enabled": true },
  };
}

test.beforeAll(async () => {
  dev = await openApp({ fixture: "pictures-app" });
  built = await openApp({ fixture: "pictures-app", built: true });
  const forFirefox = await firefoxOptions();
  for (const [name, type] of Object.entries({ chromium, firefox, webkit })) {
    await prepare(name, await type.launch(name === "firefox" ? forFirefox : {}));
  }
});

test.afterAll(async () => {
  try {
    await Promise.all(browsers.splice(0).map(({ browser }) => browser.close()));
    await dev?.close();
    await built?.close();
  } finally {
    await stopDisplay();
  }
});

/** The same steps in the three browsers, on the game of `app` under `policy`. */
async function inEach(
  app: App | undefined,
  steps: (each: Each) => Promise<void>,
  policy = "",
): Promise<void> {
  await Promise.all(
    browsers.map(async (each) => {
      const at = `${app?.url} ${policy}`;
      if (each.at !== at) {
        each.policy = policy;
        await each.page.goto(app?.url ?? "");
        await expect.poll(() => each.page.evaluate(() => !!globalThis.__pictures)).toBe(true);
        each.at = at;
      }
      await steps(each);
    }),
  );
}

const load = (page: Page, url: string, w = 40, h = 20): Promise<Seen> =>
  page.evaluate(([path, box]) => globalThis.__load(path, box), [url, [w, h] as const] as const);

const asked = ({ log }: Each, path: string): number => log.filter((r) => r.path === path).length;

const REFUSED = "GwenError RENDERER:IMAGE_LOAD_FAILED";

test("whole", async () => {
  const square = serve("/pictures/square.svg", asSvg(bare(32, 32)));
  const long = serve("/pictures/long.svg", asSvg(bare(40, 20)));
  await inEach(dev, async ({ name, page }) => {
    const whole = { plain: "rgby", stretched: "rgby", frame: "rgby" };
    expect(await load(page, square, 32, 32), name).toMatchObject({ size: "32x32", ...whole });
    expect(await load(page, long), name).toMatchObject({ size: "40x20", ...whole });
  });
});

test("pattern", async () => {
  const url = serve("/pictures/tile.svg", asSvg(bare(40, 40)));
  await inEach(dev, async ({ name, page }) => {
    await page.evaluate(async (path) => {
      const picture = globalThis.__pictures?.ask(path);
      await picture?.ready;
      const canvas = document.body.appendChild(document.createElement("canvas"));
      canvas.id = "tiled";
      canvas.style.cssText = "position:fixed;top:0;left:0;z-index:9";
      [canvas.width, canvas.height] = [80, 80];
      const context = canvas.getContext("2d");
      if (context === null || picture?.source === undefined) return;
      context.fillStyle = context.createPattern(picture.source, "repeat") ?? "black";
      context.fillRect(0, 0, 80, 80);
    }, url);
    // WebKit closes a canvas painted with an SVG pattern: it is read on the screen.
    const shot = await page.locator("#tiled").screenshot({ scale: "css" });
    const seen = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      return [0, 40].map((at) =>
        globalThis.__corners(40, 40, (on) => on.drawImage(image, at, at, 40, 40, 0, 0, 40, 40)),
      );
    }, shot.toString("base64"));
    await page.evaluate(() => document.getElementById("tiled")?.remove());
    expect(seen, name).toEqual(["rgby", "rgby"]);
  });
});

test("webgl", async () => {
  const url = serve("/pictures/texture.svg", asSvg(bare(40, 20)));
  await inEach(dev, async ({ name, page }) => {
    const seen = await page.evaluate(async (path) => {
      const picture = globalThis.__pictures?.ask(path);
      await picture?.ready;
      const gl = document.createElement("canvas").getContext("webgl");
      if (gl === null || picture?.source === undefined) return "no WebGL";
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture.source);
      gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      const pixel = new Uint8Array(4);
      // The corners of a texture of 40 by 20, read in the texture.
      return [
        [1, 1],
        [38, 1],
        [1, 18],
        [38, 18],
      ]
        .map(([x = 0, y = 0]) => {
          gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          return pixel.join();
        })
        .join(" ");
    }, url);
    expect(seen, name).toBe("255,0,0,255 0,255,0,255 0,0,255,255 255,255,0,255");
  });
});

test("size", async () => {
  const boxes = [
    [40, 20],
    [32, 32],
    [20, 40],
    [800, 100],
    [1, 3000],
  ] as const;
  const urls = boxes.map(([w, h]) => serve(`/pictures/${w}by${h}.svg`, asSvg(bare(w, h))));
  await inEach(dev, async ({ name, page }) => {
    const seen = await Promise.all(urls.map((url) => load(page, url)));
    expect(
      seen.map(({ size }) => size),
      name,
    ).toEqual(boxes.map(([w, h]) => `${w}x${h}`));
  });
});

test("percent", async () => {
  const full = 'width="100%" height="100%"';
  const rows = [
    [`${full} viewBox="0 0 40 20"`, 40, 20],
    ['width="auto" viewBox="0 0 40 20"', 40, 20],
    [full, 300, 150],
    ["", 300, 150],
  ] as const;
  const served = rows.map(([root, w, h], each) => ({
    url: serve(`/pictures/percent${each}.svg`, asSvg(svg(root, [0, 0, w, h]))),
    w,
    h,
  }));
  await inEach(dev, async ({ name, page }) => {
    const seen = await Promise.all(served.map(({ url, w, h }) => load(page, url, w, h)));
    expect(
      seen.map(({ size, plain }) => `${size} ${plain}`),
      name,
    ).toEqual(rows.map(([, w, h]) => `${w}x${h} rgby`));
  });
});

test("roots", async () => {
  const box = 'viewBox="0 0 40 20"';
  const prolog =
    '<?xml version="1.0" encoding="UTF-8"?><!-- four colours -->' +
    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">';
  const drawn = {
    commas: [svg('viewBox="0,0,40,20"'), "40x20 rgby"],
    decimals: [svg('viewBox="0 0 40.4 19.6"'), "40x20 rgby"],
    negative: [svg('viewBox="-20 -10 40 20"', [-20, -10, 40, 20]), "40x20 rgby"],
    style: [svg(`style="width:5px;height:5px;fill-opacity:1" ${box}`), "40x20 rgby"],
    prolog: [prolog + svg(box), "40x20 rgby"],
    empty: [svg(`width="" ${box}`), "40x20 rgby"],
    word: [svg(`width="abc" ${box}`), "40x20 rgby"],
    // A prolog of another encoding, in a file of ASCII only.
    latin: [LATIN + accented("&#233;"), "40x20 rgby"],
  } as const;
  const thin = serve("/pictures/thin.svg", asSvg(svg('viewBox="0 0 0.2 20"', [0, 0, 0.2, 20])));
  // A `viewBox` that cannot be used: only the size is asked.
  const unusable = ["0 0 abc 2", "0 0 0 20", "0 0 -40 20"].map((value, each) =>
    serve(`/pictures/unusable${each}.svg`, asSvg(svg(`viewBox="${value}"`))),
  );
  // A length in one side only: the file is not touched.
  const own = [`width="40px" ${box}`, `height="20" ${box}`].map((root, each) =>
    serve(`/pictures/own${each}.svg`, asSvg(svg(root))),
  );
  const urls = Object.entries(drawn).map(([name, [text]]) =>
    serve(`/pictures/root-${name}.svg`, asSvg(text)),
  );
  await inEach(dev, async ({ name, page }) => {
    const seen = await Promise.all(urls.map((url) => load(page, url)));
    expect(
      seen.map(({ size, stretched }) => `${size} ${stretched}`),
      name,
    ).toEqual(Object.values(drawn).map(([, expected]) => expected));
    // WebKit cannot decode a `viewBox` under one unit, before any repair.
    expect(await load(page, thin), name).toMatchObject(
      name === "webkit" ? { refused: REFUSED } : { size: "1x20", stretched: "rgby" },
    );
    const none = await Promise.all(unusable.map((url) => load(page, url)));
    expect(
      none.map(({ size }) => size),
      name,
    ).toEqual(["300x150", "300x150", "300x150"]);
    // Taken out of the `style` of the root, with nothing else.
    const styled = decodeURIComponent(seen[Object.keys(drawn).indexOf("style")]?.src ?? "");
    expect(styled, name).toContain('style="fill-opacity: 1;"');
    for (const url of own) {
      expect((await load(page, url)).src, name).toMatch(new RegExp(`${url}$`));
    }
  });
});

test("encodings", async () => {
  // Bytes that are not UTF-8. Chromium decodes none of them, before any repair.
  const bytes = (prolog: string): Buffer => Buffer.from(prolog + accented("é"), "latin1");
  const latin = "image/svg+xml; charset=iso-8859-1";
  const rows = [
    // The name of the row, the type and the prolog, then what Firefox and WebKit draw.
    ["prolog", "image/svg+xml", LATIN, "rgby", "rgby"],
    ["header", latin, "", "rgby", REFUSED],
    // Of two names, the one that says UTF-8 is false.
    ["false-prolog", latin, '<?xml version="1.0" encoding="UTF-8"?>', "rgby", REFUSED],
  ] as const;
  const percent = (prolog: string): string =>
    [...bytes(prolog)].map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join("");
  const cases = [
    ...rows.map(([id, contentType, prolog, inFirefox, inWebkit]) => ({
      url: serve(`/pictures/${id}.svg`, { contentType, body: bytes(prolog) }),
      inFirefox,
      inWebkit,
    })),
    {
      url: `data:image/svg+xml;base64,${bytes(LATIN).toString("base64")}`,
      inFirefox: "rgby",
      inWebkit: "rgby",
    },
    { url: `data:image/svg+xml,${percent(LATIN)}`, inFirefox: "rgby", inWebkit: "rgby" },
    // The false name is here in the type. WebKit keeps no charset of a served answer.
    {
      url: `data:image/svg+xml;charset=utf-8,${percent(LATIN)}`,
      inFirefox: REFUSED,
      inWebkit: "rgby",
    },
    {
      url: `data:image/svg+xml;charset=iso-8859-1,${percent("")}`,
      inFirefox: "rgby",
      inWebkit: REFUSED,
    },
  ];
  await inEach(dev, async ({ name, page }) => {
    const seen = await Promise.all(cases.map(({ url }) => load(page, url)));
    expect(
      seen.map(({ stretched, refused }) => stretched ?? refused),
      name,
    ).toEqual(
      cases.map(({ inFirefox, inWebkit }) =>
        name === "chromium" ? REFUSED : name === "firefox" ? inFirefox : inWebkit,
      ),
    );
  });
});

test("fragment", async () => {
  const stack =
    "<style>g{display:none}g:target{display:inline}</style>" +
    '<g id="a"><rect width="40" height="20" fill="red"/></g>' +
    '<g id="icon"><rect width="40" height="20" fill="blue"/></g>';
  const view = (box: string) => `<view id="icon" viewBox="${box}"/>${quarters([0, 0, 40, 20])}`;
  // What `#icon` chooses, drawn on a canvas of its ratio. WebKit follows neither, before or after.
  const parts = [
    { body: stack, w: 80, h: 40, chosen: "bbbb", webkit: "----" },
    { body: view("20 0 20 10"), w: 80, h: 40, chosen: "gggg", webkit: "rgby" },
    { body: view("20 0 10 10"), w: 90, h: 90, chosen: "gggg", webkit: "rgby" },
  ];
  const box = 'viewBox="0 0 40 20"';
  const rows = parts.flatMap((part, each) =>
    [box, `width="300" height="150" ${box}`].map((root, own) => {
      const path = `/pictures/part${each}-${own}.svg`;
      serve(path, asSvg(`<svg ${NS} ${root}>${part.body}</svg>`));
      return { ...part, url: `${path}#icon`, sized: own === 1 };
    }),
  );
  await inEach(dev, async ({ name, page }) => {
    for (const { url, w, h, chosen, webkit: ignored, sized } of rows) {
      // `before` is the browser's own image of the file, with no loader.
      const seen = await page.evaluate(
        async ([path, width, height]) => {
          const before = new Image();
          before.src = path;
          await before.decode();
          const picture = globalThis.__pictures?.ask(path);
          await picture?.ready;
          const after = picture?.source;
          if (after === undefined) return undefined;
          const [was, is] = [before, after].map((image) =>
            globalThis.__corners(width, height, (on) => on.drawImage(image, 0, 0, width, height)),
          );
          return { was, is, src: after.src };
        },
        [url, w, h] as const,
      );
      if (sized) {
        expect(seen?.is, `${name} ${url}`).toBe(seen?.was);
        expect(seen?.src, name).toMatch(new RegExp(`${url}$`));
      } else {
        const part = name === "webkit" ? ignored : chosen;
        expect([seen?.was, seen?.is], `${name} ${url}`).toEqual([part, part]);
        expect(seen?.src, name).toMatch(/^data:.*#icon$/);
      }
    }
  });
});

test("imported", async () => {
  // The urls Vite itself writes, in a build and in development: a `data:` url, then a file.
  for (const app of [built, dev]) {
    await inEach(app, async ({ name, page }) => {
      const urls = await page.evaluate(() => globalThis.__pictures?.badges ?? []);
      expect(
        urls.map((url) => url.startsWith("data:")),
        name,
      ).toEqual([true, false]);
      for (const url of urls) {
        expect(await load(page, url), name).toMatchObject({ size: "40x20", plain: "rgby" });
      }
    });
  }
});

const ZEROS = ['width="0"', 'height="0"'].flatMap((side) => [side, `${side} viewBox="0 0 40 20"`]);

async function refusesSize0(app: App | undefined, prefix: string): Promise<void> {
  const urls = ZEROS.map((root, each) => serve(`/pictures/${prefix}${each}.svg`, asSvg(svg(root))));
  await inEach(app, async ({ name, page }) => {
    for (const url of urls) {
      const seen = await load(page, url);
      expect(seen.refused, `${name} ${url}`).toBe(REFUSED);
      expect(seen.message, name).toContain(`"${url}"`);
      expect(seen.message, name).toContain("size is 0");
    }
  });
}

test("size 0", async () => {
  await refusesSize0(dev, "zero");
});

test("size 0 built", async () => {
  await refusesSize0(built, "zero-built");
});

test("requests", async () => {
  const picture = `data:image/png;base64,${png(300, 20).toString("base64")}`;
  const png1 = serve("/pictures/once.png", WIDE);
  const png2 = serve("/pictures/query.png", WIDE);
  const sized = serve("/pictures/sized.svg", asSvg(SIZED));
  const plain = serve("/pictures/plain", WIDE);
  const large = serve("/pictures/large", asSvg(LARGE));
  const behind = serve("/picture", asSvg(bare(40, 20)));
  await inEach(dev, async (each) => {
    const { name, page } = each;
    const urls = [png1, `${png2}?v=1`, sized, plain, large];
    const seen = await Promise.all(urls.map((url) => load(page, url, 300, 150)));
    expect(
      [png1, png2, sized, plain, large].map((path) => asked(each, path)),
      name,
    ).toEqual([1, 1, 1, 2, 2]);
    // With no extension, the two are read once more and stay as they are.
    expect(seen[3], name).toMatchObject({ size: "300x20", stretched: "rgby" });
    expect(seen[3]?.src, name).toMatch(/\/pictures\/plain$/);
    expect(seen[4], name).toMatchObject({ size: "300x150", plain: "rgby" });
    expect(seen[4]?.src, name).toMatch(/\/pictures\/large$/);

    const before = each.log.length;
    expect(await load(page, picture, 300, 20), name).toMatchObject({ size: "300x20" });
    expect(each.log.length - before, name).toBe(0);

    // An image, then an answer of another kind: its text is not looked at.
    const other = { contentType: "text/plain", body: bare(40, 20) };
    const negotiated = serve(`/pictures/${name}-negotiated`, WIDE, other);
    const kept = await load(page, negotiated, 300, 20);
    expect(asked(each, negotiated), name).toBe(2);
    expect(kept.src, name).toMatch(new RegExp(`${negotiated}$`));

    const repaired = await load(page, `${behind}?src=a.png`);
    expect(repaired, name).toMatchObject({ size: "40x20", plain: "rgby" });
  });
});

const onlyAssets = (): string => `connect-src ${built?.url}assets/`;

test("data url", async () => {
  const text = svg('viewBox="0 0 40 20"');
  const urls = [
    `data:image/svg+xml,${encodeURIComponent(text)}`,
    // A text decoded byte by byte loses the colour.
    `data:image/svg+xml;base64,${Buffer.from(accented("é")).toString("base64")}`,
    // Not encoded, with a `%` that starts no escape.
    `data:image/svg+xml,${svg('width="100%" viewBox="0 0 40 20"')}`,
  ];
  await inEach(
    built,
    async ({ name, page }) => {
      for (const url of urls) {
        const seen = await load(page, url);
        expect(seen, `${name} ${url.slice(0, 40)}`).toMatchObject({
          size: "40x20",
          plain: "rgby",
        });
      }
    },
    onlyAssets(),
  );
});

test("CSP", async () => {
  const noSize = asSvg(bare(40, 20));
  /** The file and the reason are always said. The repair is a hint of development. */
  const refusedAll = async (page: Page, name: string, urls: readonly string[], inDev = false) => {
    for (const url of urls) {
      const seen = await load(page, url);
      expect(seen.refused, `${name} ${url}`).toBe(REFUSED);
      expect(seen.message, name).toContain(`"${url}" cannot be loaded: it is an SVG`);
      if (inDev) {
        // The repair of the file comes first, the CSP second.
        expect(seen.hint, name).toMatch(/^Write `width` and `height`.*connect-src.*img-src/);
      } else {
        expect(`${seen.hint} ${seen.message}`, name).not.toMatch(/Write|connect-src|img-src/);
      }
    }
  };
  const untouched = async (page: Page, name: string, urls: readonly string[]) => {
    for (const url of urls) {
      const seen = await load(page, url);
      expect(seen.refused, `${name} ${url}`).toBeUndefined();
      expect(seen.src, name).toMatch(new RegExp(`${url}$`));
    }
  };

  const known = [
    serve("/pictures/blocked.svg", noSize),
    serve("/pictures/BLOCKED.SVG", noSize),
    serve("/pictures/blocked-large.svg", asSvg(LARGE)),
  ];
  const unknown = [serve("/pictures/blocked", noSize), serve("/pictures/blocked-png", WIDE)];
  await inEach(
    built,
    async ({ name, page }) => {
      await refusedAll(page, name, known);
      // A file of 300 by 150 says its size: nothing may claim that it says none.
      expect((await load(page, known[2] ?? "")).message, name).not.toContain("says no");
      await untouched(page, name, unknown);
    },
    onlyAssets(),
  );

  // One answer for each request: every browser needs its own paths.
  await inEach(built, async ({ name, page }) => {
    const down = serve(`/pictures/${name}-down.svg`, noSize, DOWN);
    await refusedAll(page, name, [down]);
    // Its type says SVG, its status says it is not the file.
    const page503 = { ...noSize, status: 503 };
    await untouched(page, name, [
      serve(`/pictures/${name}-down`, noSize, DOWN),
      serve(`/pictures/${name}-down-typed`, noSize, page503),
    ]);
  });

  const unsaid = [serve("/pictures/data.svg", noSize), serve("/pictures/data", noSize)];
  await inEach(
    built,
    async ({ name, page }) => {
      await refusedAll(page, name, unsaid);
      expect((await load(page, unsaid[0] ?? "")).message, name).toContain("says no");
    },
    "img-src 'self'",
  );

  // In development, for a read that fails and for a `data:` url that is refused.
  await inEach(dev, async ({ name, page }) => {
    await refusedAll(page, name, [serve(`/pictures/${name}-hint.svg`, noSize, DOWN)], true);
  });
  const refused = serve("/pictures/hint-data.svg", noSize);
  await inEach(dev, ({ name, page }) => refusedAll(page, name, [refused], true), "img-src 'self'");
});

test("another origin", async () => {
  const server = createServer((request, response) => {
    response.setHeader("content-type", "image/svg+xml");
    if (request.url?.startsWith("/shared")) {
      response.setHeader("access-control-allow-origin", "*");
    }
    response.end(bare(40, 20));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const base = `http://127.0.0.1:${port}`;
    await inEach(dev, async ({ name, page }) => {
      // `plain` is read with `getImageData`, which throws on pixels of another origin.
      expect(await load(page, `${base}/shared.svg`), name).toMatchObject({
        size: "40x20",
        plain: "rgby",
      });
      expect((await load(page, `${base}/private.svg`)).refused, name).toBe(REFUSED);
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

/** Holds every `fetch` of a picture; returns what lets them go. */
function holdReads(each: Each): () => void {
  let open = (): void => {};
  each.reading = new Promise((done) => {
    open = done;
  });
  return open;
}

test("pending", async () => {
  await inEach(dev, async (each) => {
    const { name, page, log } = each;
    const held = serve(`/pictures/${name}-held.svg`, asSvg(bare(40, 20)));
    const forgotten = serve(`/pictures/${name}-forgotten.svg`, asSvg(bare(40, 20)));
    const reads = (path: string) => () =>
      log.some((r) => r.path === path && r.kind === "fetch") ||
      page.evaluate(() => !!globalThis.__settled);
    const state = () =>
      page.evaluate(() => ({
        settled: !!globalThis.__settled,
        filled: globalThis.__two.map(({ source }) => source !== undefined),
      }));
    const pending = { settled: false, filled: [false, false] };
    // Two engines, held at the read, then at the last `decode()`.
    let open = holdReads(each);
    await page.evaluate(async (url) => {
      const game = globalThis.__pictures;
      const other = await game?.createEngine();
      if (game === undefined || other === undefined) return;
      globalThis.__hold = new Promise((done) => {
        globalThis.__release = done;
      });
      globalThis.__settled = false;
      const ref = { kind: "image" as const, key: url, url };
      globalThis.__two = [game.ask(url), game.pictureOf(other, ref)];
      for (const { ready } of globalThis.__two) {
        void ready.finally(() => (globalThis.__settled = true));
      }
    }, held);
    await expect.poll(reads(held)).toBe(true);
    expect(await state(), `${name} read`).toEqual(pending);
    open();
    await expect
      .poll(() => page.evaluate(() => !!(globalThis.__holding || globalThis.__settled)))
      .toBe(true);
    expect(await state(), `${name} decode`).toEqual(pending);
    const sizes = await page.evaluate(async () => {
      globalThis.__hold = undefined;
      globalThis.__release();
      await Promise.all(globalThis.__two.map(({ ready }) => ready));
      return globalThis.__two.map(({ source }) => `${source?.naturalWidth}`);
    });
    expect(sizes, name).toEqual(["40", "40"]);

    // Forgotten during the read: the old object is filled, the next one is new.
    open = holdReads(each);
    await page.evaluate((url) => {
      globalThis.__settled = false;
      const old = globalThis.__pictures?.ask(url);
      if (old !== undefined) globalThis.__two = [old];
    }, forgotten);
    await expect.poll(reads(forgotten)).toBe(true);
    const after = page.evaluate(async (url) => {
      const game = globalThis.__pictures;
      const [old] = globalThis.__two;
      game?.forgetPicture(game.engine, { kind: "image", key: url, url });
      const next = game?.ask(url);
      await Promise.all([old?.ready, next?.ready]);
      return [old === next, old?.source?.naturalWidth, next?.source?.naturalWidth];
    }, forgotten);
    open();
    expect(await after, name).toEqual([false, 40, 40]);
  });
});

test("gone during the read", async () => {
  await inEach(dev, async (each) => {
    const { name, page, log } = each;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const frames = () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
    const noSize = asSvg(bare(40, 20));
    for (const handled of [true, false]) {
      // Forgotten, then stopped: each with a read that succeeds and one that fails.
      const urls = ["a", "b", "c", "d"].map((id, i) =>
        serve(`/pictures/${name}-gone-${handled}-${id}.svg`, noSize, i % 2 === 0 ? noSize : DOWN),
      );
      const open = holdReads(each);
      await page.evaluate(
        async ([paths, handle]) => {
          const game = globalThis.__pictures;
          globalThis.__other = await game?.createEngine();
          if (game === undefined || globalThis.__other === undefined) return;
          const other = globalThis.__other;
          globalThis.__two = paths.map((url, i) =>
            game.pictureOf(i < 2 ? game.engine : other, { kind: "image", key: url, url }),
          );
          if (!handle) return;
          globalThis.__results = Promise.all(
            globalThis.__two.map(({ ready }) =>
              ready.then(
                () => "filled",
                () => "refused",
              ),
            ),
          );
        },
        [urls, handled] as const,
      );
      const reads = () => log.filter((r) => r.kind === "fetch" && urls.includes(r.path)).length;
      await expect.poll(reads).toBe(4);
      await page.evaluate(async (paths) => {
        const game = globalThis.__pictures;
        for (const url of paths.slice(0, 2)) {
          game?.forgetPicture(game.engine, { kind: "image", key: url, url });
        }
        await globalThis.__other?.stop();
      }, urls);
      open();

      const filled = () =>
        page.evaluate(() => globalThis.__two.map(({ source }) => source !== undefined));
      await expect.poll(filled).toEqual([true, false, true, false]);
      if (handled) {
        expect(await page.evaluate(() => globalThis.__results), name).toEqual([
          "filled",
          "refused",
          "filled",
          "refused",
        ]);
      } else {
        // Nobody takes `ready`: the two that fail, and nothing else.
        await expect.poll(() => errors.length).toBe(2);
      }
      await frames();
      const said = errors.splice(0).map((message) => urls.find((url) => message.includes(url)));
      expect(said.sort(), name).toEqual(handled ? [] : [urls[1], urls[3]]);

      // Nothing stays: a forgotten url is a new picture, a stopped engine has none.
      const left = await page.evaluate((paths) => {
        const game = globalThis.__pictures;
        return paths.map((url, i) => {
          const engine = i < 2 ? game?.engine : globalThis.__other;
          if (game === undefined || engine === undefined) return "no game";
          try {
            const next = game.pictureOf(engine, { kind: "image", key: url, url });
            void next.ready.catch(() => {});
            return next === globalThis.__two[i] ? "kept" : "new";
          } catch (error) {
            return error instanceof Error && "code" in error ? String(error.code) : "threw";
          }
        });
      }, urls);
      const disposed = "CORE:ENGINE_DISPOSED";
      expect(left, name).toEqual(["new", "new", disposed, disposed]);
    }
  });
});

/**
 * A `data:` url of thousands of characters, as a build writes a small file; `fill` is its own. It is
 * in the root: a repaired file keeps it, so no browser has the repaired url from another load.
 */
const longSvg = (text: string, fill: string): string =>
  `data:image/svg+xml,${encodeURIComponent(text.replace("</svg>", `<!--${fill.repeat(2000)}--></svg>`))}`;
const longPng = (fill: string): string =>
  `data:image/png;base64,${Buffer.from(fill.repeat(1500)).toString("base64")}`;

interface Long {
  readonly url: string;
  readonly type: string;
  /** What its refusal says. */
  readonly words: string;
}

/** In the three browsers, in development and built: each refusal is short, and one per file. */
async function namedShort(
  rows: readonly Long[],
  ask: (page: Page, url: string) => Promise<Seen>,
): Promise<void> {
  for (const app of [dev, built]) {
    const said = new Set<string>();
    await inEach(app, async ({ name, page }) => {
      for (const { url, type, words } of rows) {
        const seen = await ask(page, url);
        expect(seen.refused, name).toBe(REFUSED);
        const message = seen.message ?? "";
        const sentence = message.split(/\n(?:Fix:|See )/)[0] ?? "";
        expect(sentence, name).toContain(`"data:${type} (${url.length} characters, `);
        expect(sentence, name).toContain(words);
        expect(sentence.length, name).toBeLessThan(250);
        const body = url.slice(url.indexOf(",") + 1);
        for (const at of [0, body.length >> 1, body.length - 24]) {
          expect(message, name).not.toContain(body.slice(at, at + 24));
        }
        said.add(message);
      }
    });
    // The same in the three browsers, and one for each file.
    expect([...said]).toHaveLength(rows.length);
  }
}

test("long data urls are named short", async () => {
  const empty = svg('width="0" height="20"');
  await namedShort(
    [
      ...["A", "B"].map((fill) => ({
        url: longPng(fill),
        type: "image/png",
        words: "cannot be loaded.",
      })),
      { url: longSvg(empty, "a"), type: "image/svg+xml", words: "its size is 0." },
    ],
    (page, url) => load(page, url),
  );
});

/** Loads `url` in a new page, and lets the CSP refuse any `data:` picture before its repair. */
async function refuseRepair(page: Page, url: string): Promise<Seen> {
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!globalThis.__pictures)).toBe(true);
  await page.evaluate(() => {
    globalThis.__hold = new Promise((done) => {
      globalThis.__release = done;
    });
  });
  const seen = load(page, url);
  await expect.poll(() => page.evaluate(() => !!globalThis.__holding)).toBe(true);
  await page.evaluate(() => {
    // Firefox reads the policy when the tag is added, never after.
    const policy = document.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = "img-src 'self'";
    document.head.appendChild(policy);
    globalThis.__hold = undefined;
    globalThis.__release();
  });
  return seen;
}

test("a refused repair names a long data url short", async () => {
  const rows = ["a", "b"].map((fill) => ({
    url: longSvg(bare(40, 20), fill),
    type: "image/svg+xml",
    words: "it is an SVG",
  }));
  try {
    await namedShort(rows, refuseRepair);
  } finally {
    // The CSP stays in the document: the next test loads a new one.
    for (const each of browsers) each.at = "";
  }
});

test("the hint of an SVG says to save it in UTF-8", async () => {
  const two = "Check the url. A server of another origin must send Access-Control-Allow-Origin.";
  const broken = { contentType: "image/svg+xml", body: "no picture" };
  const svgs = [serve("/pictures/broken.svg", broken), "data:image/svg+xml,broken"];
  const others = [
    serve("/pictures/broken.png", { ...broken, contentType: "image/png" }),
    "data:image/png;base64,AAAA",
  ];
  await inEach(dev, async ({ name, page }) => {
    for (const url of svgs) {
      const { hint } = await load(page, url);
      expect(hint, `${name} ${url}`).toMatch(new RegExp(`^${two} .*UTF-8.*prolog`));
    }
    for (const url of others) {
      expect((await load(page, url)).hint, `${name} ${url}`).toBe(two);
    }
  });
  await inEach(built, async ({ name, page }) => {
    for (const url of [...svgs, ...others]) {
      const seen = await load(page, url);
      expect(seen.refused, `${name} ${url}`).toBe(REFUSED);
      expect(`${seen.hint} ${seen.message}`, name).not.toMatch(/Check the url|UTF-8|prolog/);
    }
  });
});
