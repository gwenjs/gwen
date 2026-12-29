/**
 * @file A hot swap whose new code threw says how many replacements failed, for each kind of
 * definition. A repaired swap, and a definition nothing holds, carry no `failed`.
 */

import { afterEach, describe, expect, it } from "vitest";
import { definePlugin } from "@gwenjs/kit/plugin";
import type { GwenPluginServiceKey } from "@gwenjs/schema";

import { defineActor } from "../../src/actor/runtime/define-actor";
import { defineLayout } from "../../src/actor/runtime/define-layout";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { placeActor } from "../../src/actor/runtime/place";
import { useActor } from "../../src/actor/runtime/use-actor";
import { useLayout } from "../../src/actor/runtime/use-layout";
import * as bootstrap from "../../src/bootstrap.js";
import type { GwenPlugin } from "../../src/engine/engine-types.js";
import {
  hotReplaceActor,
  hotReplaceLayout,
  hotReplacePlugin,
  hotReplaceScene,
  hotReplaceSystem,
} from "../../src/hmr-entry.js";
import { defineScene } from "../../src/scene/runtime/define-scene";
import type { SceneFactory } from "../../src/scene/runtime/define-scene";
import { onEnter } from "../../src/scene/runtime/scene-context";
import { defineComponent, Types } from "../../src/schema";
import { defineSystem } from "../../src/system/runtime/define-system";
import { boot, manifestOf, navigatorOf, stopEngines } from "../scene/support/scene-nav-harness.js";

afterEach(stopEngines);

const Hp = defineComponent({ name: "FailedSwapHp", schema: { hp: Types.f32 } });
const HpPrefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);

/** An engine started with `startScenes`, `scene` entered. */
async function startOn(scene: SceneFactory, plugins: readonly GwenPlugin[] = []) {
  const engine = await boot();
  for (const plugin of plugins) await engine.use(plugin);
  await bootstrap.startScenes(engine, manifestOf(scene), undefined);
  await navigatorOf(engine).replace(scene.sceneName);
  return engine;
}

describe.runIf(__GWEN_DEV__)("a hot swap whose new code threw", () => {
  it("scene swap counts failed engines", async () => {
    let builds = 0;
    let enters = 0;
    const Good = defineScene("Twin", () => {});
    const BrokenFactory = defineScene("Twin", () => {
      builds += 1;
      if (builds === 2) throw new Error("factory boom");
    });
    const Fixed = defineScene("Twin", () => {});
    const BrokenEnter = defineScene("Twin", () => {
      onEnter(() => {
        enters += 1;
        if (enters === 2) throw new Error("enter boom");
      });
    });
    const Repaired = defineScene("Twin", () => {});
    await startOn(Good);
    await startOn(Good);

    const thrown = await hotReplaceScene(Good, BrokenFactory);
    const fixed = await hotReplaceScene(BrokenFactory, Fixed);
    const thrownOnEnter = await hotReplaceScene(Fixed, BrokenEnter);
    const repaired = await hotReplaceScene(BrokenEnter, Repaired);
    const Unheld = defineScene("Nowhere", () => {});
    const unheld = await hotReplaceScene(
      Unheld,
      defineScene("Nowhere", () => {}),
    );

    const twin = { status: "applied", kind: "scene", name: "Twin" };
    expect({ thrown, fixed, thrownOnEnter, repaired, unheld }).toStrictEqual({
      thrown: { ...twin, count: 1, failed: 1 },
      fixed: { ...twin, count: 2 },
      thrownOnEnter: { ...twin, count: 1, failed: 1 },
      repaired: { ...twin, count: 2 },
      unheld: { status: "applied", kind: "scene", name: "Nowhere", count: 0 },
    });
  });

  it("scene swap counts a failed inline actor", async () => {
    const make = (factory: () => { tag: string }) => {
      const Unit = defineActor("FailedSceneUnit", HpPrefab, factory);
      const Arena = defineScene("Arena", () => {
        useActor(Unit);
      });
      return { Unit, Arena };
    };
    const first = make(() => ({ tag: "old" }));
    const broken = make(() => {
      throw new Error("actor boom");
    });
    const fixed = make(() => ({ tag: "fixed" }));
    await startOn(first.Arena, [first.Unit._plugin]);
    // No scene owns this instance: it survives the leave and is swapped.
    const id = first.Unit._plugin.spawn();

    const thrown = await hotReplaceScene(first.Arena, broken.Arena);
    const repaired = await hotReplaceScene(broken.Arena, fixed.Arena);

    const arena = { status: "applied", kind: "scene", name: "Arena" };
    expect({ thrown, repaired, api: first.Unit._instances.get(id)?.api }).toStrictEqual({
      thrown: { ...arena, count: 0, failed: 1 },
      repaired: { ...arena, count: 1 },
      api: { tag: "fixed" },
    });
  });

  it("actor swap counts failed instances", async () => {
    type Props = { readonly id: number };
    const make = (factory: (props: Props) => object) =>
      defineActor("FailedUnit", HpPrefab, factory);
    const Unit = make(() => ({}));
    const Broken = make((props) => {
      if (props.id === 2) throw new Error("actor boom");
      return {};
    });
    const Fixed = make(() => ({}));
    const engine = await boot();
    await engine.use(Unit._plugin);
    Unit._plugin.spawn({ id: 1 });
    Unit._plugin.spawn({ id: 2 });

    const thrown = await hotReplaceActor(Unit, Broken);
    const repaired = await hotReplaceActor(Broken, Fixed);
    const Unheld = make(() => ({}));
    const unheld = await hotReplaceActor(
      Unheld,
      make(() => ({})),
    );

    const unit = { status: "applied", kind: "actor", name: "FailedUnit" };
    expect({ thrown, repaired, unheld }).toStrictEqual({
      thrown: { ...unit, count: 1, failed: 1 },
      repaired: { ...unit, count: 2 },
      unheld: { ...unit, count: 0 },
    });
  });

  it("system swap counts failed installs", async () => {
    let setups = 0;
    const Sys = defineSystem("FailedSystem", () => {});
    const Broken = defineSystem("FailedSystem", () => {
      setups += 1;
      if (setups === 2) throw new Error("setup boom");
    });
    const Fixed = defineSystem("FailedSystem", () => {});
    const first = await boot();
    const second = await boot();
    await first.use(Sys());
    await second.use(Sys());

    const thrown = await hotReplaceSystem(Sys, Broken);
    const repaired = await hotReplaceSystem(Broken, Fixed);
    const Unheld = defineSystem("FailedSystem", () => {});
    const unheld = await hotReplaceSystem(
      Unheld,
      defineSystem("FailedSystem", () => {}),
    );

    const system = { status: "applied", kind: "system", name: "FailedSystem" };
    expect({ thrown, repaired, unheld }).toStrictEqual({
      thrown: { ...system, count: 1, failed: 1 },
      repaired: { ...system, count: 2 },
      unheld: { ...system, count: 0 },
    });
  });

  it("layout swap retries a failed handle", async () => {
    const Unit = defineActor("FailedLayoutUnit", HpPrefab, () => ({}));
    const placing = () => defineLayout(() => ({ a: placeActor(Unit, { at: [0, 0] }) }));
    let loads = 0;
    const Level = placing();
    const OneBroken = defineLayout(() => {
      loads += 1;
      if (loads === 2) throw new Error("layout boom");
      return { a: placeActor(Unit, { at: [0, 0] }) };
    });
    const AllBroken = defineLayout((): { a: ReturnType<typeof placeActor<typeof Unit>> } => {
      throw new Error("layout boom");
    });
    const StillBroken = defineLayout((): { a: ReturnType<typeof placeActor<typeof Unit>> } => {
      throw new Error("layout boom");
    });
    const Fixed = placing();
    const BrokenAgain = defineLayout((): { a: ReturnType<typeof placeActor<typeof Unit>> } => {
      throw new Error("layout boom");
    });
    const Last = placing();
    const engine = await boot();
    await engine.use(Unit._plugin);
    const handle = () => engine.run(() => useLayout(Level, { lazy: true }));
    const kept = handle();
    const other = handle();
    const unloaded = handle();
    const disposed = handle();
    await kept.load();
    await other.load();
    await disposed.load();
    await disposed.dispose();

    const oneThrown = await hotReplaceLayout(Level, OneBroken);
    const oneRepaired = await hotReplaceLayout(OneBroken, Level);
    const thrown = await hotReplaceLayout(Level, AllBroken);
    const again = await hotReplaceLayout(AllBroken, StillBroken);
    const repaired = await hotReplaceLayout(StillBroken, Fixed);
    const activeAfterRepair = [kept.active, other.active, unloaded.active, disposed.active];
    await hotReplaceLayout(Fixed, BrokenAgain);
    // The game disposes one handle between two saves: the next save leaves it alone.
    await other.dispose();
    const afterDispose = await hotReplaceLayout(BrokenAgain, Last);
    const Unheld = placing();
    const unheld = await hotReplaceLayout(Unheld, placing());

    const layout = { status: "applied", kind: "layout", name: "anonymous" };
    expect({
      oneThrown,
      oneRepaired,
      thrown,
      again,
      repaired,
      activeAfterRepair,
      afterDispose,
      active: [kept.active, other.active],
      unheld,
    }).toStrictEqual({
      oneThrown: { ...layout, count: 1, failed: 1 },
      oneRepaired: { ...layout, count: 2 },
      thrown: { ...layout, count: 0, failed: 2 },
      again: { ...layout, count: 0, failed: 2 },
      repaired: { ...layout, count: 2 },
      activeAfterRepair: [true, true, false, false],
      afterDispose: { ...layout, count: 1 },
      active: [true, false],
      unheld: { ...layout, count: 0 },
    });
  });

  it("plugin swap counts a failed setup", async () => {
    const provides: readonly GwenPluginServiceKey[] = [];
    const plugin = (name: string, setup: () => void = () => {}): GwenPlugin =>
      definePlugin({ provides }, () => ({ name, setup }))();
    const broken = () =>
      plugin("FailedLocal", () => {
        throw new Error("setup boom");
      });
    const engine = await boot();
    await engine.use(plugin("FailedLocal"));
    await engine.use(plugin("FailedOther"));

    const thrown = await hotReplacePlugin(engine, "FailedLocal", broken());
    const again = await hotReplacePlugin(engine, "FailedLocal", broken());
    const repaired = await hotReplacePlugin(engine, "FailedLocal", plugin("FailedLocal"));
    const taken = await hotReplacePlugin(engine, "FailedLocal", plugin("FailedOther"));

    const local = { status: "applied", kind: "plugin", name: "FailedLocal" };
    expect({ thrown, again, repaired, taken }).toStrictEqual({
      thrown: { ...local, count: 0, failed: 1 },
      again: { ...local, count: 0, failed: 1 },
      repaired: { ...local, count: 1 },
      taken: { ...local, count: 0 },
    });
  });
});
