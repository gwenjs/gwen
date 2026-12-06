import { describe, expect, it } from "vitest";

import { GwenError, type GwenErrorPayload } from "@gwenjs/schema";
import { CoreErrorCodes, defineComponent, Types } from "../../src/index.js";
import { defineActor, definePrefab } from "../../src/actor/index.js";
import { createRealEngine } from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";

const Marker = defineComponent({
  name: "ComposePhys",
  schema: { v: Types.u32 },
});

describe("composed prefab physics extension", () => {
  it("a key set again replaces the inherited one", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 16 });
    try {
      const { engine } = handle;
      await engine.use(Physics2DPlugin({ gravity: { y: -10 } }));
      const base = definePrefab([{ def: Marker, defaults: { v: 1 } }], {
        extensions: {
          physics2d: {
            bodyType: "dynamic",
            colliders: [{ shape: "ball", radius: 1 }],
          },
        },
      });
      const prefab = definePrefab([base], {
        extensions: { physics2d: { bodyType: "fixed" } },
      });
      const payloads: unknown[] = [];
      engine.hooks.hook("prefab:instantiate", (_id, extensions) => {
        payloads.push(extensions);
      });
      const events: GwenErrorPayload[] = [];
      engine.errors.on((event) => {
        events.push(event);
      });
      const Actor = defineActor("compose-phys", prefab, () => {});
      await engine.use(Actor._plugin);
      try {
        Actor._plugin.spawn();
      } catch {
        // The unmerged prefab throws before the hook. The payload assertion is the failure.
      }
      expect(payloads[0]).toEqual({ physics2d: { bodyType: "fixed" } });
      const hit = events.find((event) => {
        const cause = event.error instanceof GwenError ? event.error.code : "";
        return (
          event.message.includes("PHYSICS2D:INVALID_PREFAB_EXTENSION") ||
          cause === "PHYSICS2D:INVALID_PREFAB_EXTENSION"
        );
      });
      expect(hit?.code).toBe(CoreErrorCodes.PLUGIN_RUNTIME_ERROR);
    } finally {
      await handle.dispose();
    }
  });
});
