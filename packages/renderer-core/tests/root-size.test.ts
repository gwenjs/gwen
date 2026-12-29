// @vitest-environment happy-dom
/**
 * The development warning of a root with no size. happy-dom has no layout, so each root gets
 * the sizes of the test; the wait runs on a fake `performance` clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { asFullEngine, type GwenEngine } from "#gwen/core";
import { RENDERER_CONTRACT_VERSION, type RendererService } from "../src/types.js";
import { renderHost, rendererPlugin } from "./helpers/render-host.js";

const CODE = "RENDERER:ROOT_NO_SIZE";
/** Longer than the wait of the check. */
const LATE = 3000;

const engines: GwenEngine[] = [];
const warnings: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance"] });
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    const line = args.map(String).join(" ");
    if (line.includes(CODE)) warnings.push(line);
  });
});

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
  warnings.length = 0;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A root of the sizes of the test, which counts how often its width is read. */
function sizedRoot(width: number, height: number) {
  const element = document.createElement("div");
  const root = { element, width, height, reads: 0 };
  Object.defineProperty(element, "clientWidth", {
    get: () => {
      root.reads += 1;
      return root.width;
    },
  });
  Object.defineProperty(element, "clientHeight", { get: () => root.height });
  document.body.appendChild(element);
  return root;
}

function renderer(name: string): RendererService {
  const layer = document.createElement("div");
  return {
    name,
    contractVersion: RENDERER_CONTRACT_VERSION,
    layers: { hud: { order: 100 } },
    getLayerElement: () => layer,
    mount() {},
    unmount() {},
    resize() {},
  };
}

/** A started engine on `root`, with one DOM renderer when `name` is given. */
async function open(root: HTMLElement, name?: string): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 8 });
  engines.push(engine);
  await engine.use(renderHost({ container: root }));
  if (name !== undefined) await engine.use(rendererPlugin(renderer(name), false));
  await engine.startExternal();
  return engine;
}

/** Draws pictures of `engine` for `ms` milliseconds. */
async function draw(engine: GwenEngine, ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += 50) {
    vi.advanceTimersByTime(50);
    await engine.advance(0.05);
  }
}

describe.runIf(__GWEN_DEV__)("a root with no size", () => {
  it("stopped engine leaves the warning", async () => {
    const root = sizedRoot(100, 0);
    const first = await open(root.element, "first");
    await draw(first, 500);
    await first.stop();
    expect(warnings).toHaveLength(0);

    const second = await open(root.element, "second");
    const third = await open(root.element, "third");
    for (let passed = 0; passed < LATE; passed += 500) {
      await draw(second, 500);
      await draw(third, 500);
    }
    expect(warnings).toHaveLength(1);
  });

  it("each zero side warns, not 1px", async () => {
    const cases = [
      [0, 10, "a width of 0", "width: 100dvw"],
      [10, 0, "a height of 0", "height: 100dvh"],
      [0, 0, "a width and a height of 0", "width: 100dvw; height: 100dvh"],
    ] as const;
    for (const [width, height, sides, css] of cases) {
      warnings.length = 0;
      const root = sizedRoot(width, height);
      await draw(await open(root.element, "zero"), LATE);
      expect(warnings, sides).toHaveLength(1);
      expect(warnings[0]).toContain(`has ${sides}:`);
      expect(warnings[0]).toContain(`\n${css}\n`);
    }
    warnings.length = 0;
    await draw(await open(sizedRoot(1, 1).element, "one"), LATE);
    expect(warnings).toHaveLength(0);
  });

  it("no layer waits, a size ends it", async () => {
    const empty = sizedRoot(0, 0);
    const late = await open(empty.element);
    await draw(late, LATE);
    expect(warnings).toHaveLength(0);
    await late.use(rendererPlugin(renderer("late"), false));
    await draw(late, LATE);
    expect(warnings).toHaveLength(1);

    warnings.length = 0;
    const seen = sizedRoot(10, 10);
    const done = await open(seen.element);
    await draw(done, 100);
    seen.height = 0;
    await done.use(rendererPlugin(renderer("after"), false));
    await draw(done, LATE);
    expect(warnings).toHaveLength(0);
  });

  it("released on warning, size, stop", async () => {
    const empty = sizedRoot(10, 0);
    const spoke = await open(empty.element, "spoke");
    await draw(spoke, LATE);
    expect(warnings).toHaveLength(1);
    const afterWarning = empty.reads;
    await draw(spoke, 500);
    expect(empty.reads).toBe(afterWarning);

    const full = sizedRoot(10, 10);
    const sized = await open(full.element, "sized");
    await draw(sized, 100);
    const afterSize = full.reads;
    expect(afterSize).toBeGreaterThan(0);
    await draw(sized, 500);
    expect(full.reads).toBe(afterSize);

    warnings.length = 0;
    const left = sizedRoot(10, 0);
    const stopped = await open(left.element, "stopped");
    await draw(stopped, 100);
    await stopped.stop();
    const afterStop = left.reads;
    vi.advanceTimersByTime(LATE);
    await asFullEngine(stopped).hooks.callHook("engine:render", 1);
    expect(left.reads).toBe(afterStop);
    expect(warnings).toHaveLength(0);
  });
});
