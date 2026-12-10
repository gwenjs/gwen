import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "@gwenjs/core";
import type { GwenLogEntry } from "@gwenjs/schema";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import { ScreenResizeObserverError } from "../../src/screen-errors.js";
import { StaticSizeProvider } from "../../src/screen-size-providers.js";
import { renderHost } from "../helpers/render-host.js";
import { sizeService } from "../helpers/screen-size-service.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

async function open(entries?: GwenLogEntry[]): Promise<GwenEngine> {
  const engine = await createEngine({
    maxEntities: 32,
    ...(entries === undefined
      ? {}
      : { logger: { providers: [{ handle: (entry: GwenLogEntry) => void entries.push(entry) }] } }),
  });
  engines.push(engine);
  return engine;
}

function mainPixels(engine: GwenEngine): [number, number] {
  const { width, height } = engine.inject("screenService").getOrCreateInfo("main").pixels;
  return [width, height];
}

function warnings(entries: readonly GwenLogEntry[]): string[] {
  return entries
    .filter((entry) => entry.level === "warn")
    .map((entry) => entry.message)
    .filter((message) => message.includes("RENDERER:SCREEN_RESIZE_OBSERVER_NOT_AVAILABLE"));
}

describe("screenSizeProvider service", () => {
  it("a screenSizeProvider service sets the size of viewport main after start", async () => {
    const engine = await open();
    await engine.use(renderHost());
    await engine.use(ScreenPlugin());
    await engine.use(sizeService(800, 600));
    await engine.startExternal();
    expect(mainPixels(engine)).toEqual([800, 600]);

    // The `sizeProvider` option wins over the service.
    const optioned = await open();
    await optioned.use(renderHost());
    await optioned.use(
      ScreenPlugin({ sizeProvider: StaticSizeProvider({ width: 640, height: 480 }) }),
    );
    await optioned.use(sizeService(800, 600));
    await optioned.startExternal();
    expect(mainPixels(optioned)).toEqual([640, 480]);
  });

  it("a second screenSizeProvider provider rejects CORE:PLUGIN_PROVIDE_DUPLICATE and the first one sets the size", async () => {
    const engine = await open();
    await engine.use(renderHost());
    await engine.use(ScreenPlugin());
    await engine.use(sizeService(800, 600, "test:first"));
    await expect(engine.use(sizeService(320, 200, "test:second"))).rejects.toMatchObject({
      code: "CORE:PLUGIN_PROVIDE_DUPLICATE",
      keys: ["screenSizeProvider"],
      owner: "test:first",
    });
    await engine.startExternal();
    expect(mainPixels(engine)).toEqual([800, 600]);
  });

  it("the no-provider warning fires once at engine:init and names screenSizeProvider", async () => {
    expect(typeof document).toBe("undefined");
    const entries: GwenLogEntry[] = [];
    const engine = await open(entries);
    await engine.use(renderHost());
    await engine.use(ScreenPlugin());
    expect(warnings(entries)).toEqual([]);
    await engine.startExternal();
    const fired = warnings(entries);
    expect(fired).toHaveLength(1);
    expect(fired[0]).toContain("screenSizeProvider");
    expect(mainPixels(engine)).toEqual([0, 0]);

    // A viewport added after start does not warn again.
    engine.inject("viewportManager").set("hud", { x: 0, y: 0, width: 0.5, height: 0.5 });
    expect(warnings(entries)).toHaveLength(1);

    // With a service there is nothing to warn about.
    const quiet: GwenLogEntry[] = [];
    const served = await open(quiet);
    await served.use(renderHost());
    await served.use(ScreenPlugin());
    await served.use(sizeService(800, 600));
    await served.startExternal();
    expect(warnings(quiet)).toEqual([]);
  });

  it("the not-available fix text and hint name screenSizeProvider", () => {
    const tablePath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../errors.table.json",
    );
    const table = JSON.parse(readFileSync(tablePath, "utf8")) as {
      codes: { name: string; en: { fix: string }; fr: { fix: string } }[];
    };
    const entry = table.codes.find((item) => item.name === "SCREEN_RESIZE_OBSERVER_NOT_AVAILABLE");
    expect(entry?.en.fix).toContain("screenSizeProvider");
    expect(entry?.fr.fix).toContain("screenSizeProvider");
    if (__GWEN_DEV__) expect(new ScreenResizeObserverError().hint).toContain("screenSizeProvider");
  });

  it("a viewport added before engine:init does not throw and gets the service size", async () => {
    const engine = await open();
    await engine.use(renderHost());
    await engine.use(ScreenPlugin());
    await engine.use(sizeService(800, 600));
    expect(() =>
      engine.inject("viewportManager").set("late", { x: 0, y: 0, width: 1, height: 1 }),
    ).not.toThrow();
    await engine.startExternal();
    const late = engine.inject("screenService").getOrCreateInfo("late").pixels;
    expect([late.width, late.height]).toEqual([800, 600]);
    expect(mainPixels(engine)).toEqual([800, 600]);
  });
});
