// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { startScenes } from "@gwenjs/core/testing";
import type { GwenEngine } from "#gwen/core";
import { defineScene, onEnter, onExit } from "#gwen/scene";
import { GwenContextError, GwenContextErrorCodes } from "@gwenjs/kit";
import type { GwenSceneNavigator } from "@gwenjs/schema";
import * as host from "../src/index.js";
import { LayerManager } from "../src/layer-manager.js";

const engines: GwenEngine[] = [];
const roots: HTMLElement[] = [];

/** `useVeil` of the package root. A missing export fails here, on an assertion. */
function veilApi(): typeof host.useVeil {
  expect(typeof host.useVeil, "useVeil is exported from the package root").toBe("function");
  return host.useVeil;
}

/** The number of veil nodes under `parent`. */
function veils(parent: ParentNode): number {
  return parent.querySelectorAll("[data-gwen-veil]").length;
}

/** The opacity written on the veil node under `parent`, `undefined` when there is none. */
function written(parent: ParentNode): number | undefined {
  const node = parent.querySelector<HTMLElement>("[data-gwen-veil]");
  return node === null ? undefined : Number(node.style.opacity);
}

interface Rig {
  readonly engine: GwenEngine;
  readonly root: HTMLElement;
}

/** A started engine with a render host bound to its own container. */
async function boot(): Promise<Rig> {
  const engine = await createEngine({ maxEntities: 32, physicsHz: 60 });
  engines.push(engine);
  const root = document.createElement("div");
  document.body.appendChild(root);
  roots.push(root);
  await engine.use(host.RenderHostPlugin({ container: root }));
  await engine.startExternal();
  return { engine, root };
}

function navigatorOf(engine: GwenEngine): GwenSceneNavigator {
  const navigator = engine.tryInject("scenes");
  expect(navigator, "the scenes navigator").toBeDefined();
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return navigator;
}

type SceneFactory = ReturnType<typeof defineScene>;

async function start(engine: GwenEngine, main: string, ...scenes: SceneFactory[]): Promise<void> {
  await startScenes(
    engine,
    (registry) => scenes.forEach((scene) => registry.register(scene)),
    main,
  );
}

/** Advance `count` frames of `dt` seconds, a macrotask after each. */
async function frames(engine: GwenEngine, count: number, dt = 0.1): Promise<void> {
  for (let frame = 0; frame < count; frame++) {
    await engine.advance(dt);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
  for (const root of roots.splice(0)) root.remove();
  document.body.replaceChildren();
});

describe("useVeil", () => {
  it("show adds one data-gwen-veil node and hide removes it", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    const veil = engine.run(() => useVeil());

    veil.hide();
    expect(veils(root)).toBe(0);

    veil.show();
    veil.show();
    expect(veils(root)).toBe(1);
    expect(veil.visible).toBe(true);
    expect(veil.opacity).toBe(1);

    veil.hide();
    expect(veils(root)).toBe(0);
    expect(veil.visible).toBe(false);
  });

  it("a fade started in onExit advances under the navigation hold", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    const A = defineScene("A", () => {
      const veil = useVeil();
      onExit(() => {
        veil.show({ opacity: 0 });
        return veil.fadeTo(1, 1);
      });
    });
    const B = defineScene("B", () => {});
    await start(engine, "A", A, B);

    let done = false;
    const move = navigatorOf(engine)
      .replace("B")
      .then(() => {
        done = true;
      });
    await frames(engine, 3);
    const holds = [...engine.time.simulationHoldReasons];
    const opacity = written(root);
    for (let frame = 0; frame < 20 && !done; frame++) await frames(engine, 1);
    await move;

    expect(holds).toContain("navigation");
    expect(opacity).toBeGreaterThan(0.1);
  });

  it("fadeTo 0 in onEnter ends with the node removed", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    const A = defineScene("A", () => {
      const veil = useVeil();
      onEnter(() => veil.show({ opacity: 1 }));
    });
    let fade: Promise<void> = Promise.resolve();
    const B = defineScene("B", () => {
      const veil = useVeil();
      onEnter(() => {
        fade = veil.fadeTo(0, 0.2);
      });
    });
    await start(engine, "A", A, B);

    await navigatorOf(engine).replace("B");
    await frames(engine, 1);
    const midway = { nodes: veils(root), opacity: written(root) };
    await frames(engine, 4);
    await fade;

    expect(midway.nodes).toBe(1);
    expect(midway.opacity).toBeGreaterThan(0);
    expect(midway.opacity).toBeLessThan(1);
    expect(veils(root)).toBe(0);
  });

  it("a veil shown by a modal overlay is removed when the overlay closes", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    const Level = defineScene("Level", () => {});
    const Pause = defineScene(
      "Pause",
      () => {
        const veil = useVeil();
        onEnter(() => veil.show({ opacity: 0.5 }));
      },
      { overlay: "modal" },
    );
    await start(engine, "Level", Level, Pause);
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    const open = veils(root);
    await navigator.back();
    await frames(engine, 1);

    expect(open).toBe(1);
    expect(veils(root)).toBe(0);
  });

  it("two engines hold one veil each and stopping one removes only its own", async () => {
    const useVeil = veilApi();
    const first = await boot();
    const second = await boot();
    first.engine.run(() => useVeil().show());
    second.engine.run(() => useVeil().show());

    const before = [veils(first.root), veils(second.root), veils(document.body)];
    await first.engine.stop();

    expect(before).toEqual([1, 1, 2]);
    expect(veils(first.root)).toBe(0);
    expect(veils(second.root)).toBe(1);
  });

  it("fadeTo with zero seconds resolves and a second fadeTo resolves the first", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    const veil = engine.run(() => useVeil());

    veil.show({ opacity: 0 });
    let instant = false;
    void veil.fadeTo(0.6, 0).then(() => {
      instant = true;
    });
    await frames(engine, 1);
    expect(instant).toBe(true);
    expect(written(root)).toBe(0.6);

    let first = false;
    let second = false;
    void veil.fadeTo(1, 10).then(() => {
      first = true;
    });
    void veil.fadeTo(0.2, 10).then(() => {
      second = true;
    });
    await Promise.resolve();
    expect({ first, second }).toEqual({ first: true, second: false });
  });

  it("a plain replace removes a veil nobody takes when the hold ends", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    const A = defineScene("A", () => {
      const veil = useVeil();
      onEnter(() => veil.show());
    });
    const B = defineScene("B", () => {});
    await start(engine, "A", A, B);
    expect(veils(root)).toBe(1);

    await navigatorOf(engine).replace("B");
    await frames(engine, 1);

    expect(engine.time.simulationHoldReasons).not.toContain("navigation");
    expect(veils(root)).toBe(0);
  });

  it("a scene setup that throws removes the orphan veil", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    const failures: string[] = [];
    engine.hooks.hook("scene:error", ({ scene }) => void failures.push(scene));
    let entries = 0;
    const A = defineScene("A", () => {
      const veil = useVeil();
      // The failed move puts A back as a new instance: only its first entry shows the veil.
      onEnter(() => {
        entries += 1;
        if (entries === 1) veil.show();
      });
    });
    const B = defineScene("B", () => {
      throw new Error("B setup failed");
    });
    await start(engine, "A", A, B);
    expect(veils(root)).toBe(1);

    await navigatorOf(engine)
      .replace("B")
      .catch(() => undefined);
    await frames(engine, 1);

    expect(failures).toEqual(["B"]);
    expect(veils(root)).toBe(0);
  });

  it("an overlay that never showed the veil leaves it when it closes", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    let level: ReturnType<typeof host.useVeil> | undefined;
    const Level = defineScene("Level", () => {
      level = useVeil();
      onEnter(() => level?.show({ opacity: 0.7 }));
    });
    const Pause = defineScene(
      "Pause",
      () => {
        useVeil();
      },
      { overlay: "modal" },
    );
    await start(engine, "Level", Level, Pause);
    const navigator = navigatorOf(engine);

    await navigator.push("Pause");
    await navigator.back();
    await frames(engine, 1);

    expect(veils(root)).toBe(1);
    expect(level?.opacity).toBe(0.7);
    expect(written(root)).toBe(0.7);
  });

  it("a failed overlay close still removes the owner veil", async () => {
    const useVeil = veilApi();
    const { engine, root } = await boot();
    const failures: string[] = [];
    engine.hooks.hook("scene:error", ({ scene }) => void failures.push(scene));
    const Level = defineScene("Level", () => {});
    const Pause = defineScene(
      "Pause",
      () => {
        const veil = useVeil();
        onEnter(() => veil.show({ opacity: 0.5 }));
        onExit(() => {
          throw new Error("Pause onExit failed");
        });
      },
      { overlay: "modal" },
    );
    const Broken = defineScene("Broken", () => {
      throw new Error("Broken setup failed");
    });
    await start(engine, "Level", Level, Pause, Broken);
    const navigator = navigatorOf(engine);
    await navigator.push("Pause");
    expect(veils(root)).toBe(1);

    await navigator.replace("Broken").catch(() => undefined);
    await frames(engine, 1);

    expect(failures).toEqual(["Broken"]);
    expect(veils(root)).toBe(0);
  });

  it("LayerHost root is the bound root and undefined before bindRoot", async () => {
    const layers = new LayerManager();
    expect(layers.root).toBeUndefined();
    const bound = document.createElement("div");
    layers.bindRoot(bound);
    expect(layers.root).toBe(bound);
    layers.bindRoot(document.createElement("div"));
    expect(layers.root).toBe(bound);

    const useVeil = veilApi();
    const engine = await createEngine({ maxEntities: 16, physicsHz: 60 });
    engines.push(engine);
    await engine.startExternal();
    engine.run(() => useVeil().show());
    expect(veils(document.body)).toBe(1);
    expect(engine.tryInject("layerManager")).toBeUndefined();
  });

  it("useVeil outside an engine context throws GwenContextError", () => {
    const useVeil = veilApi();
    let thrown: unknown;
    try {
      useVeil();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(GwenContextError);
    if (thrown instanceof GwenContextError) {
      expect(thrown.code).toBe(GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT);
    }
  });
});
