/**
 * `backdropPage` and `checkBackdrop` on a real build: the fixture passes, and each fault planted in
 * it fails.
 */
import { expect, test, webkit, type Browser } from "@playwright/test";
import { check, closeBackdropApp, type Run } from "./backdrop-support";

test.afterAll(closeBackdropApp);

/** The messages of the findings, one line each. */
const said = async (browser: Browser, run: Run): Promise<string> =>
  (await check(browser, run)).map(({ message }) => message).join("\n");

async function inWebkit(body: (browser: Browser) => Promise<void>): Promise<void> {
  const browser = await webkit.launch();
  try {
    await body(browser);
  } finally {
    await browser.close();
  }
}

/** No finding at density 1 and 2, and no error of the page. */
async function passes(browser: Browser): Promise<void> {
  const errors: string[] = [];
  expect(await check(browser, { errors })).toEqual([]);
  expect(await check(browser, { density: 2, errors })).toEqual([]);
  expect(errors).toEqual([]);
}

// One test for each browser: both in one pass the limit of a test in the CI.
test("the backdrop fixture passes", async ({ browser }) => {
  test.setTimeout(90_000);
  await passes(browser);
});

test("the backdrop fixture passes in WebKit", async () => {
  test.setTimeout(90_000);
  await inWebkit(passes);
});

test("a backdrop picture that is late or never there", async ({ browser }) => {
  test.setTimeout(90_000);
  expect(await check(browser, { fault: "late" })).toEqual([]);
  expect(await said(browser, { fault: "never" })).toMatch(/^case "map": .*no map[^\n]*$/);
});

const pixel = String.raw`at step "(gap|turn)-[\d.]+", the pixel \(\d+, \d+\) is rgb\([\d,]+\)`;
const found = (kind: string, what: string): RegExp =>
  new RegExp(`case "${kind}": ${pixel}, ${what}`);

test("planted gap faults", async ({ browser }) => {
  test.setTimeout(180_000);
  // Chromium snaps the lines of its canvas: the seams show in WebKit.
  await inWebkit(async (webKit) => {
    expect(await said(webKit, { fault: "unrounded" })).toMatch(
      found("gap", "the background inside of the map"),
    );
  });
  expect(await said(browser, { fault: "neighbour" })).toMatch(
    found("gap", "a tile that does not touch this place"),
  );
});

test("planted turn faults", async ({ browser }) => {
  test.setTimeout(180_000);
  await inWebkit(async (webKit) => {
    expect(await said(webKit, { fault: "tiled-turn" })).toMatch(
      found("turn", "the background inside of the map"),
    );
  });
  // Only the turned steps see a way of the turn that is wrong.
  const way = ["turn-1", "turn-1.5"].map((step) =>
    expect.stringMatching(
      new RegExp(`^case "turn": at step "${step}", .*, the map does not turn with the camera$`),
    ),
  );
  for (const fault of ["upright", "counter-turn"]) {
    expect((await said(browser, { fault })).split("\n"), fault).toEqual(way);
  }
  // A turn around the origin of the world is seen only with a camera far from it.
  const turned = ["turn-1", "turn-1.5"].map((step) =>
    expect.stringMatching(new RegExp(`^case "turn": at step "${step}", `)),
  );
  for (const density of [1, 2]) {
    const lines = (await said(browser, { fault: "off-pivot", density })).split("\n");
    expect(lines, `off-pivot at density ${density}`).toEqual(turned);
  }
});

test("a part of a tile out of its place has its own text", async ({ browser }) => {
  test.setTimeout(120_000);
  const lines = (await said(browser, { fault: "plain" })).split("\n");
  expect(lines.filter((line) => /^case "(gap|turn)"/.test(line))).toEqual(
    ["gap-1.5", "gap-3.7", "gap-0.9", "turn-1", "turn-1.5"].map((step) =>
      expect.stringMatching(
        new RegExp(`at step "${step}", .*, a part of a tile that is not at this place$`),
      ),
    ),
  );
});

const pixelOf = (kind: string, step: string): unknown =>
  expect.stringMatching(
    new RegExp(
      String.raw`^case "${kind}": at step "${step}", the pixel \(\d+, \d+\) is rgb\([\d,]+\)`,
    ),
  );

const noPicture = (kind: string, step: string): string =>
  `case "${kind}": at step "${step}", no picture shows`;

const FAR_STEPS = ["x", "y", "both"].flatMap((axis) => [
  `scenery-${axis}-before`,
  `scenery-${axis}-after`,
]);

test("planted parallax faults", async ({ browser }) => {
  const found = async (fault: string): Promise<string[]> =>
    (await said(browser, { fault })).split("\n");
  const of = (ends: readonly string[]): unknown[] =>
    ends.map((end) => pixelOf("parallax", `parallax-${end}`));
  expect(await found("no-parallax")).toEqual(of(["1", "2", "world-1", "world-2", "aligned"]));
  // At zoom 1 and density 1 nothing tells this fault from the rule.
  expect(await found("parallax-no-zoom")).toEqual(of(["2", "world-2"]));
});

test("a repeat with an end is seen", async ({ browser }) => {
  // Six steps never show: 5 s for the first one, 1 s for each of the others.
  test.setTimeout(60_000);
  expect((await said(browser, { fault: "repeat-ends" })).split("\n")).toEqual(
    FAR_STEPS.map((step) => noPicture("scenery", step)),
  );
});

test("an extra repeat is seen", async ({ browser }) => {
  expect((await said(browser, { fault: "repeat-always" })).split("\n")).toEqual(
    // `both` repeats on the two axes already.
    ["scenery-one", ...FAR_STEPS.slice(0, 4)].map((step) => pixelOf("scenery", step)),
  );
});

test("a cut big map is seen", async ({ browser }) => {
  expect(await said(browser, { fault: "cut" })).toBe(noPicture("big", "big-last"));
});

test("planted map faults", async ({ browser }) => {
  test.setTimeout(120_000);
  for (const fault of ["overlap", "neighbour", "off-by-one", "flipped"]) {
    expect(await said(browser, { fault }), fault).toMatch(
      /case "map": at step "map-[\d.]+", the pixel/,
    );
  }
  // Nothing else is wrong there: each step reads its holes.
  const holes = (await said(browser, { fault: "filled" })).split("\n");
  expect(holes).toHaveLength(4);
  for (const hole of holes) expect(hole).toMatch(/the colour of tile 1, in a hole$/);
});

const lines = async (browser: Browser, fault: string): Promise<string[]> =>
  (await said(browser, { fault })).split("\n");

/**
 * The finding of an `owner-*` step: `should` is what the pixel must show and does not. The pixel is
 * the one of the map of the owner, or the one of the map of the page, which stays.
 */
const owner = (step: string, should: string, pixel = "380, 540"): unknown =>
  expect.stringMatching(
    new RegExp(
      String.raw`^case "owner": at step "owner-${step}", the pixel \(${pixel}\) is rgb\([\d,]+\), not ${should}$`,
    ),
  );

test("owner leaves faults", async ({ browser }) => {
  test.setTimeout(180_000);
  expect(await lines(browser, "kept-scene")).toEqual([owner("scene", "the background")]);
  expect(await lines(browser, "all-leave")).toEqual([owner("left", "tile 3", "380, 372")]);
  // What is left is on the screen of the next steps too.
  expect(await lines(browser, "kept-actor")).toContainEqual(owner("left", "the background"));
});

test("sleep and pool faults", async ({ browser }) => {
  test.setTimeout(180_000);
  for (const [fault, step, should] of [
    ["awake-sleeper", "asleep", "the background"],
    ["lost-sleeper", "asleep", "tile 2"],
    ["shown-pooled", "pooled", "the background"],
    ["lost-pooled", "pooled", "tile 2"],
  ] as const) {
    expect(await lines(browser, fault), fault).toEqual([owner(step, should)]);
  }
});

test("follow fault", async ({ browser }) => {
  test.setTimeout(90_000);
  expect(await lines(browser, "follow")).toEqual([owner("moved", "tile 2")]);
});
