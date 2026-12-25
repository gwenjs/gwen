/** The collider overlay of a headless engine: `physics2d:debug` is there, `window` is not. */
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import type { GwenEngine } from "#gwen/core";
import { definePlugin } from "@gwenjs/kit/plugin";
import { ColliderOverlayPlugin } from "../src/debug.js";
import { RenderHostPlugin } from "../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

describe("collider overlay without a window", () => {
  it("starts and answers without a window", async () => {
    expect(typeof window).toBe("undefined");
    const engine = await createEngine({ maxEntities: 32 });
    engines.push(engine);
    const reported: string[] = [];
    engine.errors.on((event) => reported.push(`${event.code}: ${event.message}`));
    await engine.use(RenderHostPlugin({}));
    await engine.use(
      definePlugin({ provides: ["physics2d:debug"] }, () => ({
        name: "test:debug-list",
        setup: (host) =>
          host.provide("physics2d:debug", { visible: true, colliders: () => [], rays: () => [] }),
      }))(),
    );
    await engine.use(ColliderOverlayPlugin());
    await engine.startExternal();
    expect(engine.tryInject("colliderOverlay")?.visible).toBe(true);
    expect(reported).toEqual([]);
  });
});
