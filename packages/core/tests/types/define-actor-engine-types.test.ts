import { afterEach, describe, expect, it } from "vitest";
import { GwenContextError } from "../../src/engine/context";

import { createEngine } from "../../src/node";
import type { GwenEngine } from "../../src/engine/engine-types";
import { DefinitionInstances, defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { stubComponent } from "../helpers/stub-component";

const Position = stubComponent("Position");
const Prefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

describe("define-actor engine types at runtime", () => {
  const engines: GwenEngine[] = [];

  afterEach(async () => {
    for (const engine of engines.splice(0)) await engine.stop();
  });

  async function installedEngine(): Promise<GwenEngine> {
    const engine = await createEngine({});
    engines.push(engine);
    return engine;
  }

  it("DefinitionInstances is a runtime export that reads the one installed engine", async () => {
    expect(DefinitionInstances).toBeTypeOf("function");
    const engine = await installedEngine();
    const Actor = defineActor("OneEngine", Prefab, () => ({}));
    await engine.use(Actor._plugin);
    const id = Actor._plugin.spawn?.();
    expect(id).toBeDefined();
    if (id === undefined) return;
    expect(Actor._instances).toBeInstanceOf(DefinitionInstances);
    expect(Actor._instances.has(id)).toBe(true);
    expect(Actor._instances.size).toBe(1);
  });

  it("DefinitionInstances throws OUTSIDE_ENGINE_CONTEXT with two engines and none current", async () => {
    expect(DefinitionInstances).toBeTypeOf("function");
    const first = await installedEngine();
    const second = await installedEngine();
    const Actor = defineActor("TwoEngines", Prefab, () => ({}));
    await first.use(Actor._plugin);
    await second.use(Actor._plugin);
    let thrown: unknown;
    try {
      void Actor._instances.size;
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(GwenContextError);
    if (!(thrown instanceof GwenContextError)) return;
    expect(thrown.code).toBe("CORE:OUTSIDE_ENGINE_CONTEXT");
    expect(thrown.composable).toBe("Actor.spawn");
    expect(thrown.message).toMatch(/^\[Actor\.spawn\(\)\] Called outside defineSystem\(\)/);
  });
});
