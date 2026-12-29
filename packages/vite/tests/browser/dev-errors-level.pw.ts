/**
 * @file One scene, moved by the navigator with other params: a start that fails and puts the game
 * back in a scene of the same name keeps its message on the page.
 */

import { expect, test, type Page } from "@playwright/test";
import { alerts, boot, closeApps, PROBE_FILE, save } from "./dev-errors-kit";
import type { App } from "./support";

test.afterEach(closeApps);

const LEVEL = "src/scenes/level.ts";
const PAUSE = "src/scenes/pause.ts";

/**
 * A scene whose params say where it throws and what: `new Error(text)`, or `text` alone (`raw`, so
 * no stack). `data-entered` of `<html>` lists the `at` of each start that got in. With `data-hold`,
 * an `onEnter` waits for the event `go`.
 */
const source = (name: string, head = "", options = ""): string =>
  `import { defineScene, onEnter } from "@gwenjs/core/scene";

export const ${name} = defineScene("${name}", ({ params }) => {
  ${head}
  const page = document.documentElement.dataset;
  const boom = (text) => {
    throw params.raw ? text : new Error(text);
  };
  if (params.fails === "factory") boom(params.text);
  if (page.broken === params.at) boom("boom " + params.at);
  onEnter(async () => {
    if (params.fails === "enter") boom(params.text);
    if (page.hold) await new Promise((done) => addEventListener("go", done, { once: true }));
    page.entered = (page.entered ?? "") + params.at;
  });
}${options});
`;

const GOOD = source("level");

/** The level with an actor of its file, which the page can spawn outside the scene. */
const sparked = (body: string): string =>
  `import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
${source("level", "useActor(Spark);")}
export const Spark = defineActor(definePrefab([]), () => {
  ${body}
  return {};
});
globalThis.__spark = Spark;
`;

interface Params {
  readonly at: string;
  readonly fails?: "factory" | "enter";
  readonly text?: string;
  readonly raw?: boolean;
}

/** The level that fails. `RAW` has no stack: no save of a file marks its message. */
const B = { at: "b", fails: "factory", text: "boom b" } as const;
const RAW = { ...B, raw: true } as const;

const move = (page: Page, verb: "replace" | "push" | "close", name: string, params?: Params) =>
  page.evaluate(([how, to, given]) => window.__move?.(how, to, given), [
    verb,
    name,
    params === undefined ? undefined : { ...params },
  ] as const);

/** Ask for a level that fails. Back once the game is back where it can be. */
async function fail(page: Page, params: Params = B): Promise<void> {
  expect(await move(page, "replace", "level", params)).toContain(params.text);
}

const entered = (page: Page, log: string) =>
  expect(page.locator("html")).toHaveAttribute("data-entered", log);

/** One message, of `text`. */
async function shows(page: Page, text: string): Promise<void> {
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toContainText(text, { useInnerText: true });
}

const gone = (page: Page) => expect(alerts(page)).toHaveCount(0);

async function close(page: Page): Promise<void> {
  await alerts(page).getByRole("button").click();
  await gone(page);
}

/** Save the level with `text` and wait for the `times`th line of the terminal that holds `line`. */
async function saved(app: App, text: string, line: string, times = 1): Promise<void> {
  await save(app, LEVEL, text);
  await expect.poll(() => app.terminal.filter((each) => each.includes(line)).length).toBe(times);
}

const APPLIED = "applied scene level (1)";
const REFUSED = "not applied scene level";

/** A game in the level `a`. */
async function inA(page: Page, files: Record<string, string> = {}): Promise<App> {
  const app = await boot(page, { files: { ...PROBE_FILE, [LEVEL]: GOOD, ...files } });
  expect(await move(page, "replace", "level", { at: "a" })).toBe("ok");
  await entered(page, "a");
  return app;
}

test("level factory throws", async ({ page }) => {
  await inA(page);
  await fail(page);
  await entered(page, "aa");
  await shows(page, "scene level\nboom b");
  await page.evaluate(() => window.__stop?.());
  await gone(page);
});

test("level onEnter throws", async ({ page }) => {
  await inA(page);
  await fail(page, { ...B, fails: "enter" });
  await entered(page, "aa");
  await shows(page, "scene level\nboom b");
});

test("kept past a save", async ({ page }) => {
  const app = await inA(page);
  await fail(page);
  // The saved file is in the stack of the message, and only `a` starts again.
  await saved(app, `${GOOD}// 1\n`, APPLIED);
  await entered(page, "aaa");
  await shows(page, "boom b");
  expect(await move(page, "replace", "level", { at: "b" })).toBe("ok");
  await entered(page, "aaab");
  await gone(page);
});

test("closed for good", async ({ page }) => {
  const app = await inA(page);
  await fail(page, RAW);
  await close(page);
  // A new failure with the same text is shown.
  await fail(page, RAW);
  await shows(page, "boom b");
  await close(page);
  await saved(app, `${GOOD}// 1\n`, APPLIED);
  await gone(page);
  // A save that fails shows its own failure, and the good save after it leaves nothing.
  await saved(app, source("level", 'throw "boom b";'), REFUSED);
  await shows(page, "boom b");
  await saved(app, `${GOOD}// 2\n`, APPLIED, 2);
  await gone(page);
  // Closed before the game is back.
  await page.evaluate(() => void (document.documentElement.dataset["hold"] = "yes"));
  const moved = fail(page, RAW);
  await shows(page, "boom b");
  await close(page);
  await page.evaluate(() => {
    delete document.documentElement.dataset["hold"];
    dispatchEvent(new Event("go"));
  });
  await moved;
  await saved(app, `${GOOD}// 3\n`, APPLIED, 3);
  await gone(page);
  // A save refused for an actor alone: the level starts again, and only the actor has a message.
  await saved(app, sparked(""), APPLIED, 4);
  await fail(page, RAW);
  await close(page);
  await page.evaluate("__spark._plugin.spawn()");
  await saved(app, sparked('throw new Error("spark boom");'), REFUSED, 2);
  await shows(page, "spark boom");
});

test("second failure alone", async ({ page }) => {
  await inA(page);
  await fail(page, { ...B, text: "first boom" });
  await shows(page, "first boom");
  await fail(page, { ...B, text: "second boom" });
  await shows(page, "second boom");
  await expect(alerts(page)).not.toContainText("first boom");
});

test("failed save with the kept text", async ({ page }) => {
  const app = await inA(page);
  await fail(page, RAW);
  await shows(page, "boom b");
  await saved(app, source("level", 'throw "boom b";'), REFUSED);
  await shows(page, "boom b");
  await saved(app, `${GOOD}// 1\n`, APPLIED);
  await gone(page);
});

test("push on itself", async ({ page }) => {
  await inA(page, { [LEVEL]: source("level", "", ", { keepAlive: true }") });
  expect(await move(page, "push", "level", B)).toContain("boom b");
  await entered(page, "aa");
  await shows(page, "boom b");
});

test("rollback fails", async ({ page }) => {
  await inA(page);
  await fail(page);
  await shows(page, "boom b");
  const broken = (at: string) =>
    page.evaluate((value) => void (document.documentElement.dataset["broken"] = value), at);
  const good = async (): Promise<void> => {
    await broken("");
    expect(await move(page, "replace", "level", { at: "c" })).toBe("ok");
    await gone(page);
  };
  // `b` fails, then the return to `a` too: no scene is in.
  await broken("a");
  await fail(page);
  await shows(page, "boom a");
  await good();
  // A failure with no scene in place: nothing to go back to.
  await broken("c");
  await fail(page);
  await fail(page, { ...B, text: "boom alone" });
  await shows(page, "boom alone");
  await good();
});

test("other name", async ({ page }) => {
  const app = await boot(page, { files: { ...PROBE_FILE, [LEVEL]: GOOD } });
  await fail(page);
  await shows(page, "boom b");
  // No level is in place: the good save removes the message.
  await saved(app, `${GOOD}// 1\n`, "applied scene level (0)");
  await gone(page);
});

test("restart in place", async ({ page }) => {
  const app = await inA(page);
  await saved(app, source("level", 'throw new Error("save boom");'), REFUSED);
  await shows(page, "save boom");
  await saved(app, `${GOOD}// 1\n`, APPLIED);
  await gone(page);
});

test("overlay", async ({ page }) => {
  await inA(page, { [PAUSE]: source("pause", "", ', { overlay: "modal" }') });
  expect(await move(page, "push", "pause", { at: "p" })).toBe("ok");
  expect(await move(page, "close", "pause")).toBe("ok");
  const wrong = { at: "q", fails: "factory", text: "boom q" } as const;
  expect(await move(page, "push", "pause", wrong)).toContain("boom q");
  await shows(page, "scene pause\nboom q");
  expect(await move(page, "push", "pause", { at: "r" })).toBe("ok");
  await gone(page);
});
