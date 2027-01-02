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

/** The time that `performance.now()` gives from here on, moved by hand. */
function fakeTime(): { now: number; reads: number } {
  const time = { now: 5000, reads: 0 };
  vi.stubGlobal("performance", { now: () => ((time.reads += 1), time.now) });
  return time;
}

/** The asks for a witness so far. */
const asks = (): number => browser?.witnesses().length ?? 0;

const stopAll = (): void => {
  for (const one of watches.splice(0)) one.stop();
};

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

it("refused, asked later", () => {
  browser = fakeBrowser({ lossEvents: false });
  const time = fakeTime();
  browser.refused.add("webgl");
  watch();
  expect(asks()).toBe(1);
  watch();
  expect(asks(), "at once after the first refusal").toBe(2);
  for (const [at, seconds] of [1, 2, 4, 8, 16, 32].entries()) {
    time.now += seconds * 1000 - 1;
    watch();
    expect(asks(), `not before ${seconds} s`).toBe(2 + at);
    time.now += 1;
    expect(asks(), "nothing asks alone").toBe(2 + at);
    watch();
    watch();
    expect(asks(), `once after ${seconds} s`).toBe(3 + at);
  }
  time.now += 3_600_000;
  const read = time.reads;
  watch();
  expect(asks(), "never again").toBe(8);
  expect(time.reads, "the clock is read no more").toBe(read);
  expect(browser.work, "no timer").toEqual([]);
  stopAll();

  // A dropped witness whose remake is refused: not again at once.
  browser.refused.clear();
  watch();
  send(browser.witnesses().at(-1)?.canvas, "webglcontextlost");
  browser.refused.add("webgl");
  const before = asks();
  watch();
  watch();
  expect(asks() - before).toBe(1);
  time.now += 999;
  watch();
  expect(asks() - before).toBe(1);
  time.now += 1;
  watch();
  expect(asks() - before).toBe(2);
});

it("lost at birth", () => {
  for (const [lossEvents, type, restored] of [
    [true, "2d", "contextrestored"],
    [false, "webgl", "webglcontextrestored"],
  ] as const) {
    browser = fakeBrowser({ lossEvents });
    const time = fakeTime();
    browser.born.add(type);
    const told = [0, 0, 0];
    watch(() => (told[0] = (told[0] ?? 0) + 1));
    watch(() => (told[1] = (told[1] ?? 0) + 1));
    expect(asks(), `${type}: refused, so asked at once`).toBe(2);
    watch(() => (told[2] = (told[2] ?? 0) + 1));
    expect(asks(), `${type}: refused twice`).toBe(2);
    // It is heard still.
    send(browser.witnesses()[0]?.canvas, restored);
    expect(told, type).toEqual([1, 1, 1]);
    time.now += 3_600_000;
    watch();
    expect(asks(), `${type}: tries stop`).toBe(2);
    stopAll();
    closeBrowser();
  }
});

it("told once after a refusal", async () => {
  browser = fakeBrowser({ lossEvents: false });
  const said: string[] = [];
  // Good at the first try: nobody is told.
  watch(() => void said.push("good"));
  await Promise.resolve();
  expect(said).toEqual([]);
  stopAll();

  browser.refused.add("webgl");
  watch(() => void said.push("first"));
  browser.refused.clear();
  watch(() => void said.push("second"));
  expect(said, "never in the call that asks").toEqual([]);
  await Promise.resolve();
  expect(said).toEqual(["first", "second"]);
  await Promise.resolve();
  expect(said).toEqual(["first", "second"]);
  stopAll();

  // The last one stops before the microtask, and another one comes: the late witness is gone.
  said.length = 0;
  browser.refused.add("webgl");
  watch(() => void said.push("refused"));
  browser.refused.clear();
  watch(() => void said.push("late"));
  stopAll();
  watch(() => void said.push("next"));
  await Promise.resolve();
  expect(said).toEqual([]);
  const live = browser.witnesses().at(-1)?.canvas;
  expect(browser.givenBack).not.toContain(live);
  send(live, "webglcontextrestored");
  expect(said).toEqual(["next"]);
});

it("a second life from zero", () => {
  browser = fakeBrowser({ lossEvents: false });
  const time = fakeTime();
  browser.refused.add("webgl");
  for (let call = 0; call < 12; call += 1) {
    watch();
    time.now += 3_600_000;
  }
  stopAll();
  let before = asks();
  watch();
  watch();
  watch();
  expect(asks() - before, "two at once").toBe(2);
  time.now += 999;
  watch();
  expect(asks() - before).toBe(2);
  time.now += 1;
  watch();
  expect(asks() - before, "then after 1 s").toBe(3);
  stopAll();

  // A dropped witness that was made again is made again once in the next life.
  browser.refused.clear();
  for (let life = 0; life < 2; life += 1) {
    before = asks();
    watch();
    send(browser.witnesses().at(-1)?.canvas, "webglcontextlost");
    watch();
    expect(asks() - before, `life ${life}`).toBe(2);
    stopAll();
  }
});

it("late after a drop", async () => {
  browser = fakeBrowser({ lossEvents: false });
  const time = fakeTime();
  const newest = (): HTMLCanvasElement | undefined => browser?.witnesses().at(-1)?.canvas;
  let told = 0;
  watch(() => (told += 1));
  // Dropped for lack of room, and the one made again is refused.
  send(newest(), "webglcontextlost");
  browser.refused.add("webgl");
  watch();
  browser.refused.clear();
  time.now += 1000;
  watch();
  await Promise.resolve();
  expect([asks(), told]).toEqual([3, 1]);

  const late = newest();
  send(late, "webglcontextlost");
  watch();
  time.now += 3_600_000;
  watch();
  await Promise.resolve();
  expect(asks(), "a late one is no return: no other one").toBe(3);
  // The browser gives it back: one more may be made again.
  send(late, "webglcontextrestored");
  expect(told).toBe(2);
  send(late, "webglcontextlost");
  watch();
  watch();
  expect(asks()).toBe(4);
});
