// @vitest-environment happy-dom
/** `createCanvasWatch`, with real events sent to its witness. */
import { afterEach, expect, it, vi } from "vitest";
import * as renderer from "../src/index.js";
import type { CanvasWatch } from "../src/index.js";
import { closeBrowser, fakeBrowser, type FakeBrowser, send } from "./fixtures/backdrop/witness.js";

const watches: CanvasWatch[] = [];
let browser: FakeBrowser | undefined;

function watch(onEmptied: () => void = () => {}): CanvasWatch | undefined {
  const made = renderer.createCanvasWatch?.(onEmptied);
  if (made) watches.push(made);
  return made;
}

afterEach(() => {
  // A witness that returns gives the right to one new witness back: no test sees another one's.
  for (const { canvas } of browser?.witnesses() ?? []) send(canvas, "webglcontextrestored");
  for (const one of watches.splice(0)) one.stop();
  browser = undefined;
  closeBrowser();
});

it("fits the browser", () => {
  // Chromium and Firefox: a 2D context says when it is lost.
  browser = fakeBrowser({ lossEvents: true });
  let told = 0;
  const flat = watch(() => (told += 1));
  expect(browser.asked.map(({ type, width, height }) => [type, width, height])).toEqual([
    ["2d", 1, 1],
  ]);
  const witness = browser.asked[0]?.canvas;
  // A context with no drawing was not told at the first loss.
  expect(browser.filled).toEqual([witness]);
  // `preventDefault` would stop the return of a 2D context.
  expect(send(witness, "contextlost").defaultPrevented).toBe(false);
  expect([told, browser.filled.length]).toEqual([0, 1]);
  send(witness, "contextrestored");
  expect([told, browser.filled.length]).toEqual([1, 2]);
  send(witness, "contextlost");
  send(witness, "contextrestored");
  expect([told, browser.filled.length]).toEqual([2, 3]);
  flat?.stop();
  send(witness, "contextrestored");
  expect(told).toBe(2);
  closeBrowser();

  // WebKit: only WebGL says it.
  browser = fakeBrowser({ lossEvents: false });
  told = 0;
  const webgl = watch(() => (told += 1));
  expect(browser.asked.map(({ type, width, height }) => [type, width, height])).toEqual([
    ["webgl", 1, 1],
  ]);
  const canvas = browser.asked[0]?.canvas;
  // Without it, `restored` never comes.
  expect(send(canvas, "webglcontextlost").defaultPrevented).toBe(true);
  expect(told).toBe(0);
  send(canvas, "webglcontextrestored");
  expect(told).toBe(1);
  webgl?.stop();
  expect(browser.givenBack).toEqual([canvas]);
});

it("dropped, made again once", () => {
  browser = fakeBrowser({ lossEvents: false });
  const made = () => browser?.witnesses().map(({ canvas }) => canvas) ?? [];
  let told = 0;
  watch(() => (told += 1));
  const [first] = made();
  // Lost for lack of room: no `restored` comes.
  send(first, "webglcontextlost");
  expect(made()).toHaveLength(1);
  watch();
  expect(made()).toHaveLength(2);
  const second = made()[1];
  send(second, "webglcontextlost");
  watch();
  expect(made(), "never in a loop").toHaveLength(2);

  // It was a real loss: the old one is heard until either returns, and one signal comes.
  send(first, "webglcontextrestored");
  send(second, "webglcontextrestored");
  expect(told).toBe(1);
  expect(browser.givenBack).toEqual([second]);

  // After a return, one new witness may be made again. The browser gives it no context here.
  send(first, "webglcontextlost");
  browser.refused.add("webgl");
  watch();
  watch();
  expect(made()).toHaveLength(3);
  send(first, "webglcontextrestored");
  expect(told).toBe(2);

  // A page with no WebGL: two tries at most, and no error.
  for (const one of watches.splice(0)) one.stop();
  const before = made().length;
  watch();
  watch();
  watch();
  expect(made().length - before).toBe(2);
  for (const one of watches.splice(0)) one.stop();
  closeBrowser();

  // Contexts that have not what the witness calls.
  for (const lossEvents of [true, false]) {
    browser = fakeBrowser({ lossEvents, bare: true });
    watch()?.stop();
    expect(browser.witnesses()).toHaveLength(1);
    closeBrowser();
  }
  // No `CanvasRenderingContext2D`: no witness.
  browser = fakeBrowser({ lossEvents: true });
  vi.stubGlobal("CanvasRenderingContext2D", undefined);
  const none = watch();
  expect([none !== undefined, browser.asked]).toEqual([true, []]);
});

it("calls in a signal", () => {
  browser = fakeBrowser({ lossEvents: true });
  const reported: unknown[] = [];
  vi.stubGlobal("reportError", (error: unknown) => reported.push(error));
  const said: string[] = [];
  const failure = new Error("one handler fails");
  let later: CanvasWatch | undefined;
  watch(() => {
    said.push("first");
    stopped?.stop();
    stopped?.stop();
    later ??= watch(() => void said.push("later"));
  });
  const stopped = watch(() => void said.push("stopped"));
  watch(() => {
    said.push("thrower");
    throw failure;
  });
  watch(() => void said.push("last"));
  const witness = browser.witnesses()[0]?.canvas;

  send(witness, "contextrestored");
  expect(said).toEqual(["first", "thrower", "last"]);
  expect(reported).toEqual([failure]);
  said.length = 0;
  send(witness, "contextrestored");
  expect(said).toEqual(["first", "thrower", "last", "later"]);
  expect(browser.witnesses()).toHaveLength(1);
  // No `reportError`: the error is thrown later, and the others are told still.
  const queued: VoidFunction[] = [];
  vi.stubGlobal("reportError", undefined);
  vi.stubGlobal("queueMicrotask", (task: VoidFunction) => queued.push(task));
  said.length = 0;
  expect(() => send(witness, "contextrestored")).not.toThrow();
  expect([said.length, queued.length]).toEqual([4, 1]);
  expect(() => queued[0]?.()).toThrow(failure);
  // A report that cannot be made leaves no signal open: the witness is still given back.
  vi.stubGlobal("queueMicrotask", undefined);
  expect(() => send(witness, "contextrestored")).toThrow(TypeError);
  for (const one of watches) one.stop();
  expect(witness?.width).toBe(0);
});
