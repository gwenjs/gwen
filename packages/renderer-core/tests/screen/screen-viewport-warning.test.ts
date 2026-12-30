import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { RenderHostPlugin } from "../../src/render-host-plugin.js";
import { ScreenPlugin } from "../../src/screen-plugin.js";
import { StaticSizeProvider } from "../../src/screen-size-providers.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

describe.runIf(!__GWEN_DEV__)("the warning of an unknown viewport", () => {
  // The advice of development is held by `screen-root-size.test.ts`.
  it("names the viewport with no advice in production", async () => {
    const lines: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
    try {
      const engine = await createEngine({ maxEntities: 8 });
      engines.push(engine);
      await engine.use(
        RenderHostPlugin({ viewports: { main: { x: 0, y: 0, width: 1, height: 1 } } }),
      );
      await engine.use(ScreenPlugin({ sizeProvider: StaticSizeProvider({ width: 8, height: 6 }) }));
      await engine.startExternal();
      engine.inject("screenService").getOrCreateInfo("typo");
    } finally {
      warn.mockRestore();
    }
    const text = lines.join("\n");
    expect(text).toContain("RENDERER:SCREEN_VIEWPORT_NOT_FOUND");
    expect(text).toContain("viewport 'typo' is not registered");
    expect(text).not.toContain("Known viewports");
    expect(text).not.toContain("gwen.config.ts");
  });
});
