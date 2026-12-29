/** The size of the page a game draws in, and the development warning of a root with none. */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { consoleLines, openApp, type App } from "./support";

declare global {
  var __open: (container: HTMLElement, kind: "dom" | "surface" | "both") => Promise<void>;
  var __show: () => void;
}

const CODE = "RENDERER:ROOT_NO_SIZE";
/** Longer than the wait of the check, after the layer is in the page. */
const LATE = 3500;
/** Well inside the wait. */
const SOON = 1000;

/** The page GWEN makes. */
let generated: App | undefined;
/** A page of the game with no style: its body has a height of 0. */
let bare: App | undefined;

test.beforeAll(async () => {
  generated = await openApp({ fixture: "page-size-app" });
  bare = await openApp({
    fixture: "page-size-app",
    files: { "index.html": "<!doctype html><html><head></head><body></body></html>" },
  });
});

test.afterAll(async () => {
  await generated?.close();
  await bare?.close();
  generated = undefined;
  bare = undefined;
});

const warnings = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes(CODE));

/** The CSS of a warning: the line after the sentence that asks to add it. */
const cssOf = (warning = ""): string => /Add [^\n]*:\n([^\n]+)\n/.exec(warning)?.[1] ?? "";

/** Opens a page of `app` whose game draws the renderers of `query`, and collects its console. */
async function open(page: Page, app: App | undefined, query = ""): Promise<string[]> {
  const lines = consoleLines(page);
  await page.goto(`${app?.url ?? ""}${query}`);
  await page.waitForFunction(() => typeof globalThis.__open === "function");
  return lines;
}

/** The box of the first layer of the body. */
const layerBox = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector("body > [data-gwen-layer]")?.getBoundingClientRect();
    return { x: box?.x, y: box?.y, width: box?.width, height: box?.height };
  });

const windowBox = (page: Page) =>
  page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: innerHeight }));

/** How far the page scrolls past the window, in both directions. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    return [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight];
  });

const sizeOf = (page: Page, selector: string) =>
  page.evaluate((each) => {
    const element = document.querySelector(each);
    return [element?.clientWidth ?? -1, element?.clientHeight ?? -1];
  }, selector);

/** Puts `markup` in the body, then starts one engine on each element of `selectors`. */
async function mountRoots(page: Page, markup: string, selectors: readonly string[]): Promise<void> {
  await page.evaluate(
    async ({ html, roots }) => {
      document.body.insertAdjacentHTML("beforeend", html);
      for (const selector of roots) {
        const element = document.querySelector<HTMLElement>(selector);
        if (element !== null) await globalThis.__open(element, "dom");
      }
    },
    { html: markup, roots: selectors },
  );
}

test("generated page fills the window", async ({ page }) => {
  await open(page, generated, "?layer=dom");
  await expect.poll(() => layerBox(page)).toEqual(await windowBox(page));
  expect(await overflow(page)).toEqual([0, 0]);
  // Any rule of the game wins over the layer of GWEN.
  await page.addStyleTag({ content: "* { margin: 3px }" });
  expect(await page.evaluate(() => getComputedStyle(document.body).marginTop)).toBe("3px");
});

async function follows(page: Page, width: number, height: number): Promise<void> {
  await expect.poll(() => layerBox(page)).toEqual({ x: 0, y: 0, width, height });
  expect(await overflow(page)).toEqual([0, 0]);
}

test("layer follows the window", async ({ page, browser }) => {
  await open(page, generated, "?layer=dom");
  for (const [width, height] of [
    [800, 500],
    [500, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await follows(page, width, height);
  }
  const phone = await phonePage(browser);
  try {
    await open(phone, generated, "?layer=dom");
    await follows(phone, 390, 700);
    // The phone is turned.
    await phone.setViewportSize({ width: 700, height: 390 });
    await follows(phone, 700, 390);
  } finally {
    await phone.context().close();
  }
});

async function phonePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 700 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
  });
  return context.newPage();
}

async function emptyBody(page: Page, query: string): Promise<void> {
  const lines = await open(page, bare, query);
  await expect.poll(() => warnings(lines).length).toBe(1);
  const [warning] = warnings(lines);
  expect(warning).toContain("The root body has a height of 0:");
  expect(cssOf(warning)).toBe("html, body { height: 100%; margin: 0 }");
  expect((await sizeOf(page, "body"))[1]).toBe(0);
  await page.addStyleTag({ content: cssOf(warning) });
  expect((await sizeOf(page, "body"))[1]).toBe(await page.evaluate(() => innerHeight));
}

test("surface renderer, empty body", async ({ page }) => {
  await emptyBody(page, "?layer=surface");
});

test("DOM renderer, empty body", async ({ page }) => {
  await emptyBody(page, "?layer=dom");
});

test("own element with an id", async ({ page }) => {
  const lines = await open(page, bare);
  await mountRoots(page, '<section><div id="game" class="a"></div></section>', ["#game"]);
  await expect.poll(() => warnings(lines).length).toBe(1);
  const [warning] = warnings(lines);
  expect(warning).toContain("The root #game has a height of 0:");
  expect(cssOf(warning)).toBe("#game { height: 100dvh }");
  await page.addStyleTag({ content: cssOf(warning) });
  expect((await sizeOf(page, "#game"))[1]).toBe(await page.evaluate(() => innerHeight));
});

/** Puts the declarations of a warning on the element, as its message asks. */
const declare = (page: Page, selector: string, declarations: string) =>
  page.evaluate(
    ({ each, css }) => {
      const element = document.querySelector<HTMLElement>(each);
      if (element !== null) element.style.cssText += css;
    },
    { each: selector, css: declarations },
  );

test("an inline size gets declarations on the element", async ({ page }) => {
  const lines = await open(page, bare, "?layer=dom");
  // `100%` of a parent with no size: both roots are 0 high, by their own `style`.
  await page.evaluate(() => {
    document.body.style.height = "100%";
  });
  await mountRoots(page, '<section><div id="game" style="height:100%"></div></section>', ["#game"]);
  await expect.poll(() => warnings(lines).length).toBe(2);
  // `body` first: what `#game` gets would give it a size too.
  for (const [name, selector] of [
    ["body", "body"],
    ["#game", "#game"],
  ] as const) {
    const warning = warnings(lines).find((line) => line.includes(`root ${name} has`));
    expect((await sizeOf(page, selector))[1], name).toBe(0);
    await declare(page, selector, cssOf(warning));
    expect((await sizeOf(page, selector))[1], name).toBe(await page.evaluate(() => innerHeight));
  }
});

test("no id, or id 1game", async ({ page }) => {
  const lines = await open(page, bare);
  await mountRoots(
    page,
    '<section><div class="stage big"></div></section><section><div id="1game"></div></section>' +
      '<section><game-stage class="big"></game-stage></section>',
    ["div.stage", "[id='1game']", "game-stage"],
  );
  await expect.poll(() => warnings(lines).length).toBe(3);
  const of = (name: string) => warnings(lines).find((line) => line.includes(`root ${name} has`));
  for (const [name, selector] of [
    ["div.stage.big", "div.stage"],
    ["game-stage.big", "game-stage"],
  ] as const) {
    const css = cssOf(of(name));
    expect(css, name).toContain("height: 100dvh");
    expect(css, name).not.toContain("{");
    await declare(page, selector, css);
    expect((await sizeOf(page, selector))[1], name).toBeGreaterThan(0);
  }
  await page.addStyleTag({ content: cssOf(of("#1game")) });
  expect((await sizeOf(page, "[id='1game']"))[1]).toBeGreaterThan(0);
});

test("a later size is silent", async ({ page, context }) => {
  const sheet = page;
  const script = await context.newPage();
  const never = await context.newPage();
  const sheetLines = await open(sheet, bare, "?layer=dom");
  const scriptLines = await open(script, bare, "?layer=dom");
  const neverLines = await open(never, bare, "?layer=dom");
  await never.waitForTimeout(SOON);
  expect(warnings([...sheetLines, ...scriptLines, ...neverLines])).toEqual([]);
  await sheet.addStyleTag({ content: "body { height: 100px }" });
  await script.evaluate(() => {
    document.body.style.height = "100px";
  });
  await expect.poll(() => warnings(neverLines).length).toBe(1);
  await never.waitForTimeout(SOON);
  expect(warnings([...sheetLines, ...scriptLines])).toEqual([]);
});

/** `document.hidden` as the test says, from before the scripts of the page. */
const hide = (page: Page) =>
  page.addInitScript(() => {
    let hidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    globalThis.__show = () => {
      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });

test("a hidden document waits", async ({ page, context }) => {
  const sized = page;
  const empty = await context.newPage();
  await hide(sized);
  await hide(empty);
  const sizedLines = await open(sized, bare, "?layer=dom");
  const emptyLines = await open(empty, bare, "?layer=dom");
  await empty.waitForTimeout(LATE);
  expect(warnings([...sizedLines, ...emptyLines])).toEqual([]);
  await sized.evaluate(() => {
    document.body.style.height = "100px";
    globalThis.__show();
  });
  await empty.evaluate(() => globalThis.__show());
  await expect.poll(() => warnings(emptyLines).length).toBe(1);
  await empty.waitForTimeout(SOON);
  expect(warnings(sizedLines)).toEqual([]);
});

test("a display none panel waits", async ({ page }) => {
  const lines = await open(page, bare);
  await mountRoots(
    page,
    '<section style="display:none"><div id="sized" style="height:50px"></div>' +
      '<div id="empty"></div></section><div id="self" style="display:none"></div>',
    ["#sized", "#empty", "#self"],
  );
  await page.waitForTimeout(LATE);
  expect(warnings(lines)).toEqual([]);
  await page.evaluate(() => {
    for (const each of document.querySelectorAll<HTMLElement>("[style*='display']")) {
      each.style.display = "block";
    }
  });
  await expect.poll(() => warnings(lines).length).toBe(2);
  await page.waitForTimeout(SOON);
  const named = warnings(lines).map((line) => /root (\S+) has/.exec(line)?.[1]);
  expect(named.sort()).toEqual(["#empty", "#self"]);
});

test("one warning per root", async ({ page }) => {
  const lines = await open(page, bare, "?layer=both");
  await page.evaluate(() => globalThis.__open(document.body, "both"));
  await expect.poll(() => warnings(lines).length).toBe(1);
  await page.setViewportSize({ width: 600, height: 400 });
  await page.evaluate(() => globalThis.__open(document.body, "dom"));
  await page.waitForTimeout(LATE);
  expect(warnings(lines)).toHaveLength(1);
});

test("CSS sizes a 0 wide or 0x0 root", async ({ page }) => {
  const lines = await open(page, bare);
  await mountRoots(
    page,
    '<section style="display:flex;height:100px"><div id="wide"></div></section>' +
      '<section style="display:flex;align-items:flex-start"><div id="both"></div></section>',
    ["#wide", "#both"],
  );
  await expect.poll(() => warnings(lines).length).toBe(2);
  for (const [id, sides, css] of [
    ["#wide", "a width of 0", "#wide { width: 100dvw }"],
    ["#both", "a width and a height of 0", "#both { width: 100dvw; height: 100dvh }"],
  ] as const) {
    const warning = warnings(lines).find((line) => line.includes(`root ${id} has ${sides}:`));
    expect(cssOf(warning), id).toBe(css);
    await page.addStyleTag({ content: cssOf(warning) });
    for (const side of await sizeOf(page, id)) expect(side, id).toBeGreaterThan(0);
  }
});
