import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { errors, expect, test, type Page } from "@playwright/test";
import type { AutoBatch, GwenHarness, IsolatedBatch } from "./fixtures/isolated-entry";

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

function playwrightVersion(): string {
  const required: unknown = createRequire(import.meta.url)("@playwright/test/package.json");
  if (typeof required !== "object" || required === null) {
    throw new Error("Playwright package.json is not an object.");
  }
  if (!("version" in required) || typeof required.version !== "string") {
    throw new Error("Playwright package.json has no string version.");
  }
  return required.version;
}

test.beforeAll(async ({ browser }) => {
  log(`browser.version()=${browser.version()}`);
  log(`@playwright/test=${playwrightVersion()}`);
});

/**
 * Opens `/isolated/` and logs `<label> goto=<ms> ready=<ms>`, also when a step fails
 * (the failed step prints `timeout`). `bound` caps the time since `startedAt` (default: now),
 * so work done before the call, such as `browser.newPage`, counts against it. Without `bound`
 * the test timeout is the only limit.
 */
async function loadIsolated(
  page: Page,
  label: string,
  bound?: number,
  startedAt: number = Date.now(),
): Promise<void> {
  const left = (): { timeout?: number } =>
    bound === undefined ? {} : { timeout: Math.max(1, bound - (Date.now() - startedAt)) };
  const start = Date.now();
  let goto = "timeout";
  let ready = "timeout";
  try {
    await page.goto("/isolated/", left());
    const loaded = Date.now();
    goto = String(loaded - start);
    await page.waitForFunction(() => document.body.dataset.ready === "1", undefined, left());
    ready = String(Date.now() - loaded);
  } finally {
    log(`${label} goto=${goto} ready=${ready}`);
  }
}

// Warm-up bound for newPage + goto + ready together; the test timeout is only the backstop (+1000 ms).
// Local firefox, 5 runs: goto+ready max 131 ms (goto 72-105, ready 26-50). CI loads are about
// 14x slower than local (276-308 ms vs ~20 ms in run 49645735409), so about 1.9 s there; the
// bound is 2x that, rounded up. Tighten it from the `firefox warm-up goto=.. ready=..` lines
// of CI runs; never above 12 600 ms.
const WARMUP_BOUND_MS = 4_000;

function openIsolated(page: Page, browser: string): Promise<void> {
  return loadIsolated(page, `${browser} open`);
}

interface Exhausted {
  successes: number;
  failed: boolean;
  advanced: boolean;
  secondOk: boolean;
  sameMemory: boolean;
  code: string;
  name: string;
  message: string;
}

function exhaustShared(page: Page, cap: number): Promise<Exhausted> {
  return page.evaluate(async (limit) => {
    const gwen: GwenHarness = window.__gwen;
    await gwen.makeShared();
    let successes = 0;
    let code = "";
    let name = "";
    let message = "";
    for (let i = 0; i < limit; i += 1) {
      const made = await gwen.makeIsolated(i);
      if (!made.ok) {
        code = made.code ?? "";
        name = made.name ?? "";
        message = made.message ?? "";
        break;
      }
      successes += 1;
    }
    const report: Exhausted = {
      successes,
      failed: code !== "",
      advanced: false,
      secondOk: false,
      sameMemory: false,
      code,
      name,
      message,
    };
    const first = gwen.state().shared[0];
    if (first === undefined) return report;
    const prior = first.frameCount();
    await first.advance(1 / 60);
    const second = await gwen.makeShared();
    const memory0 = first.getLinearMemory();
    const other = gwen.state().shared[1];
    const memory1 = other === undefined ? null : other.getLinearMemory();
    report.advanced = first.frameCount() === prior + 1;
    report.secondOk = second.ok;
    report.sameMemory = memory0 !== null && memory1 !== null && memory0 === memory1;
    return report;
  }, cap);
}

function expectExhausted(result: Exhausted, bound: number): void {
  const detail = `${result.name}: ${result.message}`;
  expect(result.failed, detail).toBe(true);
  expect(result.successes, detail).toBeGreaterThanOrEqual(1);
  expect(result.successes + 1, `failing engine index; ${detail}`).toBeLessThanOrEqual(bound);
  expect(result.code, detail).toBe("CORE:WASM_CAPACITY_EXHAUSTED");
  expect(result.advanced, detail).toBe(true);
  expect(result.secondOk, detail).toBe(true);
  expect(result.sameMemory, detail).toBe(true);
}

function autoPastCap(page: Page, limit: number): Promise<AutoBatch> {
  return page.evaluate(async (opened) => {
    const gwen: GwenHarness = window.__gwen;
    return gwen.collectAuto(opened, 10_000);
  }, limit);
}

function logAuto(browser: string, result: AutoBatch): void {
  log(
    `${browser} auto opened=${String(result.opened)} rejected=${String(result.rejected)} first=${result.firstMode} isolated=${String(result.isolatedCount)} last=${result.lastMode} lastShares=${String(result.lastSharesFirstMemory)} from18=${String(result.from18SharesFirstMemory)} advanced=${String(result.advancedCount)} code=${result.code} name=${result.name} message=${result.message}`,
  );
}

function expectAutoPastCap(result: AutoBatch, limit: number): void {
  const detail = `${result.code} ${result.name}: ${result.message}`;
  expect(result.rejected, detail).toBe(false);
  expect(result.opened, detail).toBe(limit);
  expect(result.firstMode, detail).toBe("shared");
  expect(result.isolatedCount, detail).toBeGreaterThanOrEqual(1);
  expect(result.lastMode, detail).toBe("shared");
  expect(result.lastSharesFirstMemory, detail).toBe(true);
  expect(result.advancedCount, detail).toBe(limit);
}

function logExhausted(browser: string, result: Exhausted): void {
  log(
    `${browser} isolated successes=${String(result.successes)} failing engine index=${String(result.successes + 1)} code=${result.code} name=${result.name} message=${result.message}`,
  );
}

test.describe("chromium", () => {
  test.skip(({ browserName }) => browserName !== "chromium");

  test("chromium: isolated engines exhaust at or before 125 with CORE:WASM_CAPACITY_EXHAUSTED", async ({
    page,
  }) => {
    // Hang guard: 2x CI max (39 runs, 47451882095..47490237280), rounded up. Max 289 ms, run 47470412124.
    test.setTimeout(580);
    await openIsolated(page, "chromium");
    const result = await exhaustShared(page, 200);
    logExhausted("chromium", result);
    expectExhausted(result, 125);
  });

  test("auto: past the cap new engines join the pool and advance", async ({ page }) => {
    // Hang guard: 2x CI max (39 runs, 47451882095..47490237280), rounded up. Max 2500 ms, run 47470412124.
    test.setTimeout(5_000);
    await openIsolated(page, "chromium");
    const result = await autoPastCap(page, 200);
    logAuto("chromium", result);
    expectAutoPastCap(result, 200);
  });
});

test.describe("firefox", () => {
  test.skip(({ browserName }) => browserName !== "firefox");

  test("firefox: warm-up opens /isolated/", async ({ browser, baseURL }) => {
    test.setTimeout(WARMUP_BOUND_MS + 1_000);
    const startedAt = Date.now();
    const page = await browser.newPage(baseURL === undefined ? {} : { baseURL });
    try {
      await loadIsolated(page, "firefox warm-up", WARMUP_BOUND_MS, startedAt);
    } catch (error) {
      if (!(error instanceof errors.TimeoutError)) throw error;
      throw new Error(`firefox warm-up: /isolated/ not ready after ${String(WARMUP_BOUND_MS)} ms`, {
        cause: error,
      });
    } finally {
      await page.close();
    }
  });

  test("firefox: warm-up bound counts from the test start", async ({ page }) => {
    test.setTimeout(WARMUP_BOUND_MS + 1_000);
    // The bound is already spent when loading starts, as when `browser.newPage` was slow.
    const startedAt = Date.now() - WARMUP_BOUND_MS;
    await expect(
      loadIsolated(page, "firefox warm-up spent", WARMUP_BOUND_MS, startedAt),
    ).rejects.toBeInstanceOf(errors.TimeoutError);
  });

  test("firefox: isolated engines exhaust at or before 1000 with CORE:WASM_CAPACITY_EXHAUSTED", async ({
    page,
  }) => {
    // Hang guard: 2x CI max (39 runs, 47451882095..47490237280), rounded up. Max 6300 ms, run 47472121749 (tie: 47478678613).
    test.setTimeout(12_600);
    await openIsolated(page, "firefox");
    const result = await exhaustShared(page, 1100);
    logExhausted("firefox", result);
    expectExhausted(result, 1000);
  });

  test("auto: past the cap new engines join the pool and advance", async ({ page }) => {
    // Hang guard: 2x CI max (39 runs, 47451882095..47490237280), rounded up. Max 14000 ms, run 47460494169.
    test.setTimeout(28_000);
    await openIsolated(page, "firefox");
    const result = await autoPastCap(page, 1100);
    logAuto("firefox", result);
    expectAutoPastCap(result, 1100);
  });
});

test.describe("webkit", () => {
  test.skip(({ browserName }) => browserName !== "webkit");

  test("webkit: 500 isolated engines, no crash, independent counts", async ({ page }) => {
    // Hang guard: 2x CI max (39 runs, 47451882095..47490237280), rounded up. Max 9300 ms, run 47451882095 (tie: 47470412124).
    test.setTimeout(18_600);
    await openIsolated(page, "webkit");
    const opened: IsolatedBatch = await page.evaluate(async () => {
      const gwen: GwenHarness = window.__gwen;
      return gwen.collectIsolated(500);
    });
    log(
      `webkit isolated opened=${String(opened.counts.length)} distinctMemories=${String(opened.distinctMemories)} nullMemories=${String(opened.nullMemories)} failedAt=${String(opened.failedAt)} code=${opened.code} name=${opened.name} message=${opened.message}`,
    );
    expect(opened.failedAt, `${opened.code} ${opened.name}: ${opened.message}`).toBeUndefined();
    expect(opened.nullMemories).toBe(0);
    expect(opened.distinctMemories).toBe(500);
    expect(opened.counts).toHaveLength(500);
    expect(opened.counts.findIndex((count, index) => count !== index % 7)).toBe(-1);
  });

  test("auto: WebKit 500 engines, budget default, all advance", async ({ page }) => {
    // Hang guard: 2x CI max (39 runs, 47451882095..47490237280), rounded up. Max 1900 ms, run 47470412124
    // (a lower bound: the old 900 ms timeout cut 3 of 39 runs, this one the longest).
    test.setTimeout(3_800);
    await openIsolated(page, "webkit");
    const result: AutoBatch = await page.evaluate(async () => {
      const gwen: GwenHarness = window.__gwen;
      return gwen.collectAuto(500);
    });
    logAuto("webkit", result);
    const detail = `${result.code} ${result.name}: ${result.message}`;
    expect(result.rejected, detail).toBe(false);
    expect(result.opened, detail).toBe(500);
    expect(result.firstMode, detail).toBe("shared");
    // Default budget is 16 isolated engines after the pool engine
    // (`packages/core/src/engine/wasm-instance-provider.ts:162`).
    expect(result.isolatedCount, detail).toBe(16);
    expect(result.from18SharesFirstMemory, detail).toBe(true);
    expect(result.advancedCount, detail).toBe(500);
  });

  test("webkit: per-tick step time of isolated engines 9-16 against 1-8", async ({
    page,
  }, testInfo) => {
    // Hang guard: 2x CI max (39 runs, 47451882095..47490237280), rounded up. Max 1900 ms, run 47471838798.
    test.setTimeout(3_800);
    await openIsolated(page, "webkit");
    const result = await page.evaluate(async () => {
      const gwen: GwenHarness = window.__gwen;
      return gwen.measurePhysicsSteps();
    });
    log(`webkit step median engines1-8=${String(result.early)} engines9-16=${String(result.late)}`);
    writeFileSync(
      testInfo.outputPath("capacity-webkit.json"),
      `${JSON.stringify({ early: result.early, late: result.late })}\n`,
    );
    expect(Number.isFinite(result.early)).toBe(true);
    expect(result.early).toBeGreaterThan(0);
    expect(Number.isFinite(result.late)).toBe(true);
    expect(result.late).toBeGreaterThan(0);
  });
});
