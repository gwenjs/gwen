/**
 * `backdropPage` and `checkBackdrop` on a real build: the fixture passes, and each fault planted in
 * the life of a backdrop fails. The other faults are in `renderer-backdrop-steps.pw.ts`.
 */
import { expect, test, type Browser } from "@playwright/test";
import { check, closeBackdropApp, inWebkit, said } from "./backdrop-support";

test.afterAll(closeBackdropApp);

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
  expect(await lines(browser, "kept-actor")).toEqual([owner("left", "the background")]);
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
