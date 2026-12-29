/**
 * @file A save whose new code throws, on a real dev server: the console has the message, the stack
 * and the owner, no line says "applied", and the repaired save says it.
 */

import { expect, test, type ConsoleMessage, type Page } from "@playwright/test";
import { consoleLines, countLoads, loads, openApp, waitFrames, type App } from "./support";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** What the console got with a logged bus error: the thrown value and its owner. */
interface Thrown {
  readonly line: string;
  readonly message: string;
  readonly stack: string;
  readonly source: string;
}

/** Read the payload argument of one console error in the page. Null when it carries no `Error`. */
async function readThrown(message: ConsoleMessage): Promise<Thrown | null> {
  const [, line, payload] = message.args();
  if (line === undefined || payload === undefined) return null;
  const text = String(await line.jsonValue());
  const read = await payload.evaluate((value: unknown) => {
    if (typeof value !== "object" || value === null) return null;
    if (!("error" in value) || !("source" in value) || !(value.error instanceof Error)) return null;
    return {
      message: value.error.message,
      stack: value.error.stack ?? "",
      source: String(value.source),
    };
  });
  return read === null ? null : { line: text, ...read };
}

function thrownErrors(page: Page): Promise<Thrown | null>[] {
  const found: Promise<Thrown | null>[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") found.push(readThrown(message));
  });
  return found;
}

const ours = (lines: readonly string[]) => lines.filter((line) => line.includes("[GWEN HMR]"));

const notApplied = (swap: string, failed: number) =>
  `[GWEN HMR] not applied ${swap} (0 applied, ${failed} failed) — the next good save runs it`;

test("a save that throws is not applied", async ({ page }) => {
  app = await openApp();
  const opened = app;
  await countLoads(page);
  const lines = consoleLines(page);
  const errors = thrownErrors(page);
  await page.goto(opened.url);
  await waitFrames(page);

  /** Save `file` broken, then repaired: what each of the two saves printed and logged. */
  const breakAndRepair = async (file: string, at: string, broken: string, owner: string) => {
    const inPage = ours(lines).length;
    const inTerminal = ours(opened.terminal).length;
    const logged = errors.length;
    let original = "";
    opened.edit(file, (text) => {
      original = text;
      return text.replace(at, broken);
    });
    await expect.poll(() => ours(lines).length).toBeGreaterThan(inPage);
    await expect.poll(() => ours(opened.terminal).length).toBeGreaterThan(inTerminal);
    const brokenPage = ours(lines).slice(inPage);
    const brokenTerminal = ours(opened.terminal).slice(inTerminal);
    const thrown = (await Promise.all(errors.slice(logged))).filter(
      (error) => error?.source === owner,
    );

    opened.edit(file, () => original);
    await expect.poll(() => ours(lines).length).toBeGreaterThan(inPage + brokenPage.length);
    await expect
      .poll(() => ours(opened.terminal).length)
      .toBeGreaterThan(inTerminal + brokenTerminal.length);
    // A second line landing later would show after these frames.
    await waitFrames(
      page,
      (await page.evaluate(() => window.__hmrProbe?.snapshot().frameCount ?? 0)) + 20,
    );
    return {
      brokenPage,
      brokenTerminal,
      thrown: thrown[0],
      repairedPage: ours(lines).slice(inPage + brokenPage.length),
      repairedTerminal: ours(opened.terminal).slice(inTerminal + brokenTerminal.length),
    };
  };

  const expected = (
    swap: string,
    failed: number,
    repaired: string,
    message: string,
    owner: string,
    line: string,
  ) => ({
    brokenPage: [notApplied(swap, failed)],
    brokenTerminal: [notApplied(swap, failed)],
    thrown: {
      line,
      message,
      stack: expect.stringContaining(message),
      source: owner,
    },
    repairedPage: [repaired],
    repairedTerminal: [repaired],
  });
  const scene = "[GWEN HMR] applied scene menu (1) — reset: scene entities, onEnter";

  const factory = await breakAndRepair(
    "src/scenes/menu.ts",
    "const marker = useActor(Marker);",
    'throw new Error("factory boom");',
    "menu",
  );
  expect(factory).toEqual(
    expected("scene menu", 1, scene, "factory boom", "menu", "[menu] setup threw: factory boom"),
  );

  const enter = await breakAndRepair(
    "src/scenes/menu.ts",
    'globalThis.__sceneEnter = "v1";',
    'throw new Error("enter boom");',
    "scene:menu",
  );
  expect(enter).toEqual(expected("scene menu", 1, scene, "enter boom", "scene:menu", "enter boom"));

  const actor = await breakAndRepair(
    "src/actors/Marker.ts",
    "const id = String(useEntityId());",
    'throw new Error("actor boom");\n    const id = String(useEntityId());',
    "Marker",
  );
  expect(actor).toEqual(
    expected(
      "actor Marker",
      2,
      "[GWEN HMR] applied actor Marker (2) — reset: closure state, children",
      "actor boom",
      "Marker",
      "[Marker] factory or onStart threw: actor boom",
    ),
  );
  expect(await loads(page)).toBe(1);
});
