// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "@gwenjs/core";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import { renderHost } from "../helpers/render-host.js";
import { sizeService } from "../helpers/screen-size-service.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const engine of engines.splice(0)) await engine.stop();
});

class StubResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

async function started(withService: boolean): Promise<[number, number]> {
  vi.stubGlobal("ResizeObserver", StubResizeObserver);
  Object.defineProperty(document.documentElement, "clientWidth", {
    value: 640,
    configurable: true,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    value: 480,
    configurable: true,
  });
  const engine = await createEngine({ maxEntities: 32 });
  engines.push(engine);
  await engine.use(renderHost());
  await engine.use(ScreenPlugin());
  if (withService) await engine.use(sizeService(800, 600));
  await engine.startExternal();
  const { width, height } = engine.inject("screenService").getOrCreateInfo("main").pixels;
  return [width, height];
}

describe("screenSizeProvider next to the browser provider", () => {
  it("the service wins over the browser provider, which is used alone otherwise", async () => {
    expect(await started(true)).toEqual([800, 600]);
    expect(await started(false)).toEqual([640, 480]);
  });
});
