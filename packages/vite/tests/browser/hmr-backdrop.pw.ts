// Its name puts this file in the Playwright shard of the shortest backdrop job. Here: the wrong
// maps, on a build and on a development server, and the errors that a renderer gives.
import { expect, test, type Browser } from "@playwright/test";
import { check, closeBackdropApp, type Run } from "./backdrop-support";

test.afterAll(closeBackdropApp);

const only = ["wrong"];

/** The messages of the findings: one of them can have two lines. */
const messages = async (browser: Browser, run: Run): Promise<string[]> =>
  (await check(browser, run)).map(({ message }) => message);

/** The message of the `GwenError` that the renderer throws. */
const thrown = (what: string): string =>
  `[GWEN] ${what}\nSee https://gwenjs.github.io/gwen/api/errors#core-plugin-setup-error (CORE:PLUGIN_SETUP_ERROR)`;

/** The finding of a `wrong-*` step at a pixel of the screenshot, that does not show `should`. */
const wrong = (step: string, pixel: string, should: string): unknown =>
  expect.stringMatching(
    new RegExp(
      String.raw`^case "wrong": at step "wrong-${step}", the pixel \(${pixel}\) is rgb\([\d,]+\), not ${should}$`,
    ),
  );

/** The finding of a step whose renderer gives an error. */
const gives = (step: string, error: string): string =>
  `case "${step.split("-")[0]}": at step "${step}", the renderer gives an error: ${error}`;

test("wrong maps pass", async ({ browser }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  expect(await check(browser, { only, errors })).toEqual([]);
  expect(await check(browser, { only, density: 2, errors })).toEqual([]);
  expect(errors).toEqual([]);
});

test("wrong map faults", async ({ browser }) => {
  test.setTimeout(180_000);
  for (const [fault, found] of [
    // The map that is 0 wide.
    ["any-side", [wrong("side", "204, 564", "the background")]],
    // The map that is 1.5 tiles high.
    ["any-height", [wrong("side", "404, 564", "the background")]],
    // The first missing tile of the short map.
    ["long-tiles", [wrong("length", "236, 580", "the background")]],
    // The negative number.
    ["rounded-number", [wrong("number", "220, 564", "the background")]],
    // The number above, then the one that reads the part of a tile of `wrong-picture`.
    [
      "wrapped-number",
      [
        wrong("above", "220, 564", "the background"),
        wrong("picture", "220, 564", "the background"),
      ],
    ],
    // With 5 columns, the tile 5 of the wide picture is its part of a tile.
    ["part-tile", [wrong("picture", "212, 572", "tile 5")]],
  ] as const) {
    expect(await messages(browser, { fault, only }), fault).toEqual(found);
  }
});

test("renderer errors are findings", async ({ browser }) => {
  test.setTimeout(180_000);
  // At the call, on the first step played too, with and without a screenshot to come. The later
  // steps are played: the fault also draws a negative number.
  const atCall = thrown("boom at the call.");
  expect(await messages(browser, { fault: "throw-call", only: ["big", "wrong"] })).toEqual([
    gives("big-first", atCall),
    gives("big-last", atCall),
    gives("wrong-side", atCall),
    wrong("number", "220, 564", "the background"),
  ]);
  for (const [fault, step, error] of [
    ["throw-drawing", "wrong-number", thrown("boom at drawing.")],
    ["tells-error", "wrong-length", "told of a long map"],
    // A fatal error stops the game: on the last step played.
    ["fails", "wrong-picture", "failed"],
  ] as const) {
    expect(await messages(browser, { fault, only }), fault).toEqual([gives(step, error)]);
  }
  expect(await check(browser, { fault: "warns", only })).toEqual([]);
});

test("cleanup errors are findings", async ({ browser }) => {
  const only = ["big"];
  for (const [fault, error] of [
    ["throw-cleanup", thrown("boom at cleanup.")],
    ["tells-cleanup", "told at cleanup"],
  ] as const) {
    // The step that leaves has its error, also the last one played.
    expect(await messages(browser, { fault, only }), fault).toEqual([
      gives("big-first", error),
      gives("big-last", error),
    ]);
  }
});

test("development page", async ({ browser }) => {
  test.setTimeout(180_000);
  const one = [
    {
      code: "CONFORMANCE:DRAWING",
      message: 'case "wrong": the page is in development, its wrong maps are not drawn',
      hint: "Run the suite on a built game: `gwen build`, then `gwen preview`.",
    },
  ];
  // Every step, and the right renderer passes the other ones.
  expect(await check(browser, { dev: true })).toEqual(one);
  expect(await check(browser, { dev: true, only })).toEqual(one);
  expect(await check(browser, { dev: true, only: ["owner"] })).toEqual([]);
});
