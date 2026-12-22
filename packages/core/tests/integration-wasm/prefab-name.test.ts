/**
 * `definePrefab(list, { name })` in the messages of `init`. Real WASM, public API only.
 * `usePrefab(P).spawn()` runs the `init` of P and names it by `P.__prefabName__`; an actor spawn
 * names the actor.
 */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { ComponentDef } from "../../src/system/runtime/define-system";
import { defineActor, definePrefab, useActor, usePrefab } from "../../src/actor/index";
import { createRealEngine } from "./harness.js";
import type { RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Kind = defineComponent({
  name: "PrefabNameKind",
  schema: { k: Types.f32 },
  defaults: { k: 0 },
});
const Other = defineComponent({
  name: "PrefabNameOther",
  schema: { o: Types.f32 },
  defaults: { o: 0 },
});
const Pos = defineComponent({
  name: "PrefabNamePos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine<T>(body: (handle: RealEngineHandle) => Promise<T>): Promise<T> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    return await body(handle);
  } finally {
    await handle.dispose();
  }
}

function codeOf(error: unknown): unknown {
  if (typeof error === "object" && error !== null && "code" in error) return error.code;
  return String(error);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

// A list typed as `ComponentDef[]` lets `set` take any component: the runtime check holds.
const held: ComponentDef[] = [Kind];

describe("usePrefab spawn runs init and names the prefab", () => {
  it("usePrefab spawn names a named prefab, an actor spawn names the actor", async () => {
    await withEngine(async ({ engine }) => {
      const Bullet = definePrefab(held, {
        name: "BulletPrefab",
        init: (_p: void, set) => {
          set(Other, { o: 1 });
        },
      });
      const viaPrefab = caught(() => engine.run(() => usePrefab(Bullet).spawn()));
      expect(codeOf(viaPrefab)).toBe("CORE:PREFAB_SET_UNKNOWN_COMPONENT");
      expect(messageOf(viaPrefab)).toContain('init of "BulletPrefab"');

      const Shooter = defineActor("prefab-name-shooter", Bullet, () => {});
      await engine.use(Shooter._plugin);
      const viaActor = caught(() => engine.run(() => useActor(Shooter).spawn()));
      expect(codeOf(viaActor)).toBe("CORE:PREFAB_SET_UNKNOWN_COMPONENT");
      expect(messageOf(viaActor)).toContain('init of "prefab-name-shooter"');
      expect(messageOf(viaActor)).not.toContain('"BulletPrefab"');
    });
  });

  it("usePrefab spawn of an unnamed prefab says anonymous", async () => {
    await withEngine(async ({ engine }) => {
      const Unnamed = definePrefab(held, {
        init: (_p: void, set) => {
          set(Other, { o: 1 });
        },
      });
      const error = caught(() => engine.run(() => usePrefab(Unnamed).spawn()));
      expect(codeOf(error)).toBe("CORE:PREFAB_SET_UNKNOWN_COMPONENT");
      expect(messageOf(error)).toContain('init of "anonymous"');
    });
  });

  it.runIf(__GWEN_DEV__)("usePrefab spawn names a named prefab in PREFAB_INIT_ASYNC", async () => {
    await withEngine(async ({ engine }) => {
      // A novice writes `async init`: a function that returns a promise is a valid `void` function.
      const Async = definePrefab([Kind], { name: "BulletPrefab", init: async (_p: void) => {} });
      const error = caught(() => engine.run(() => usePrefab(Async).spawn()));
      expect(codeOf(error)).toBe("CORE:PREFAB_INIT_ASYNC");
      expect(messageOf(error)).toContain('"BulletPrefab"');
    });
  });

  it("usePrefab spawn overrides win over init", async () => {
    await withEngine(async ({ engine }) => {
      const Moved = definePrefab([Pos], {
        init: (_p: void, set) => {
          set(Pos, { x: 1, y: 5 });
        },
      });
      const id = engine.run(() => usePrefab(Moved).spawn({ x: 8 }));
      // `y` shows that init ran; `x` shows that the override wins over what init wrote.
      expect(engine.getComponent(id, Pos)).toEqual({ x: 8, y: 5 });
    });
  });
});
