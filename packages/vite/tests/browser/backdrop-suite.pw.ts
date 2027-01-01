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

test("the backdrop fixture passes", async ({ browser }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const passes = async (each: Browser): Promise<void> => {
    expect(await check(each, { errors })).toEqual([]);
    expect(await check(each, { density: 2, errors })).toEqual([]);
  };
  await passes(browser);
  await inWebkit(passes);
  expect(errors).toEqual([]);
});

test("a backdrop picture that is late or never there", async ({ browser }) => {
  test.setTimeout(90_000);
  expect(await check(browser, { fault: "late" })).toEqual([]);
  expect(await said(browser, { fault: "never" })).toMatch(/^case "map": .*no map[^\n]*$/);
});

test("planted map faults", async ({ browser }) => {
  test.setTimeout(120_000);
  for (const fault of ["overlap", "neighbour", "off-by-one", "flipped"]) {
    expect(await said(browser, { fault }), fault).toMatch(
      /case "map": at step "map-[\d.]+", the pixel/,
    );
  }
});
