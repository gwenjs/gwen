/** @file `push` and `back` against the flags `__GWEN_SCENE_HISTORY__` and `__GWEN_SCENE_STACK__`. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";
import type { GwenEngine } from "../../src/index.js";
import { gate, rejectionOf } from "./support/scene-nav-harness.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** What a rejection carries: its code and a message that names `feature`. */
const disabled = (feature: string) => ({
  code: CoreErrorCodes.FEATURE_DISABLED,
  message: expect.stringContaining(feature),
});

type Modules = typeof import("../../src/scene-entry.js");
type Scene = ReturnType<Modules["defineScene"]>;

/** Reload the modules with the flags `flags`: an engine on `Town` and the scenes `make` defines. */
async function boot(flags: Record<string, boolean>, make: (m: Modules) => Scene[]) {
  vi.unstubAllGlobals();
  for (const [name, value] of Object.entries(flags)) vi.stubGlobal(name, value);
  vi.resetModules();
  const { startScenes } = await import("../../src/bootstrap.js");
  const { createEngine } = await import("../../src/node.js");
  const modules = await import("../../src/scene-entry.js");
  const engine = await createEngine({ maxEntities: 64 });
  engines.push(engine);
  await engine.startExternal();
  const scenes = make(modules);
  await startScenes(engine, (r) => scenes.forEach((scene) => r.register(scene)), "Town");
  return engine.inject("scenes");
}

const plain = ({ defineScene }: Modules) => [
  defineScene("Town", () => {}),
  defineScene("House", () => {}),
];

describe("push and back against the flags", () => {
  it("history off refuses plain push and back", async () => {
    const navigator = await boot({ __GWEN_SCENE_HISTORY__: false }, plain);

    const pushed = await rejectionOf(navigator.push("House"));
    const back = await rejectionOf(navigator.back());

    expect({ pushed, back, current: navigator.current }).toMatchObject({
      pushed: disabled("sceneHistory"),
      back: disabled("sceneHistory"),
      current: "Town",
    });
  });

  it("history off keeps overlays", async () => {
    const opening = gate();
    let slow = false;
    const navigator = await boot({ __GWEN_SCENE_HISTORY__: false }, (m) => [
      ...plain(m),
      m.defineScene("Pause", () => m.onEnter(() => (slow ? opening.promise : undefined)), {
        overlay: "modal",
      }),
    ]);

    const pushed = await navigator.push("Pause");
    const backed = await navigator.back();
    const reopened = await navigator.push("Pause");
    const closed = await navigator.close("Pause");
    const refused = await rejectionOf(navigator.push("House"));
    // `back` is gated when it runs, not when it is asked: no overlay is open yet at the call.
    slow = true;
    const opens = navigator.push("Pause");
    await Promise.resolve();
    await Promise.resolve();
    const backs = navigator.back();
    opening.open();

    expect({
      pushed,
      backed,
      reopened,
      closed,
      refused,
      opens: await opens,
      backs: await backs,
    }).toMatchObject({
      pushed: { ok: true, scene: "Pause", from: "Town" },
      backed: { ok: true, from: "Pause" },
      reopened: { ok: true, scene: "Pause" },
      closed: { ok: true, from: "Pause" },
      refused: disabled("sceneHistory"),
      opens: { ok: true, scene: "Pause" },
      backs: { ok: true, from: "Pause" },
    });
    expect([...navigator.stack]).toEqual(["Town"]);
  });

  it("stack off still pushes plain", async () => {
    // An overlay cannot be defined with the flag off: define it while the flag is on.
    let pause: Scene | undefined;
    await boot({}, (m) => {
      pause = m.defineScene("Pause", () => {}, { overlay: "modal" });
      return plain(m);
    });
    const navigator = await boot({ __GWEN_SCENE_STACK__: false }, (m) => [
      ...plain(m),
      ...(pause === undefined ? [] : [pause]),
    ]);

    const pushed = await rejectionOf(navigator.push("House"));
    const overlay = await rejectionOf(navigator.push("Pause"));
    const unknown = await rejectionOf(navigator.push("Nowhere"));

    expect({ pushed, overlay, unknown, history: [...navigator.history] }).toMatchObject({
      pushed: { ok: true, scene: "House", from: "Town" },
      overlay: disabled("sceneStack"),
      unknown: { code: CoreErrorCodes.SCENE_UNKNOWN },
      history: ["Town", "House"],
    });
  });
});
