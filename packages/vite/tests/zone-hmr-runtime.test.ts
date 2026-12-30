// @vitest-environment happy-dom
/** `virtual:gwen/hmr` on a zone export: the swap goes through `hotReplaceZone` on a real engine. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { defineScene } from "@gwenjs/core/scene";
import { defineZone, useZones } from "@gwenjs/core/zone";
import { applyHotUpdate, type HotLike } from "../src/hmr/runtime.js";

declare const __GWEN_DEV__: boolean;

type Running = Awaited<ReturnType<typeof createEngine>>;

const AREA = { x: 0, y: 0, width: 100, height: 100 };
const FILE = "src/zones/forest.ts";
const engines: Running[] = [];
let reloads = 0;

function fakeHot(): HotLike & { readonly sent: Array<[string, unknown]> } {
  const sent: Array<[string, unknown]> = [];
  return {
    sent,
    accept() {},
    on() {},
    send(event, data) {
      sent.push([event, data]);
    },
  };
}

async function frames(engine: Running, count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    await engine.advance(0.1);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

beforeEach(() => {
  sessionStorage.clear();
  reloads = 0;
  vi.stubGlobal("location", {
    href: "http://localhost:5173/",
    toString: () => "http://localhost:5173/",
    reload: () => {
      reloads += 1;
    },
  });
});

afterEach(async () => {
  const pending = engines.splice(0);
  try {
    for (const engine of pending) await engine.stop();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe.runIf(__GWEN_DEV__)("a zone export", () => {
  it("applyHotUpdate swaps a zone", async () => {
    const setups: string[] = [];
    const Old = defineZone("Forest", { area: AREA, setup: () => void setups.push("old") });
    const Next = defineZone("Forest", { area: AREA, setup: () => void setups.push("new") });
    const World = defineScene("World", () => {
      useZones([Old], { focus: () => ({ x: 50, y: 50 }), loadDistance: 20 });
    });
    const engine = await createEngine({ maxEntities: 32 });
    engines.push(engine);
    await engine.startExternal();
    await startScenes(engine, (registry) => registry.register(World), "World");
    await frames(engine, 4);

    const swapped = fakeHot();
    await applyHotUpdate(swapped, { Forest: ["zone", Old] }, { Forest: Next }, FILE);
    await frames(engine, 4);

    const refused = fakeHot();
    await applyHotUpdate(refused, { Forest: ["zone", Old] }, { Forest: "not a zone" }, FILE);
    expect([swapped.sent, setups, refused.sent, reloads]).toEqual([
      [
        [
          "gwen:hmr-report",
          { applied: { status: "applied", kind: "zone", name: "Forest", count: 1 } },
        ],
      ],
      ["old", "new"],
      [
        [
          "gwen:hmr-report",
          { code: "VITE:HMR_NO_BOUNDARY", file: FILE, reason: 'export "Forest" changed kind' },
        ],
      ],
      1,
    ]);
  });

  it("a renamed zone reloads", async () => {
    const Old = defineZone("a", { area: AREA, setup: () => {} });
    const Renamed = defineZone("b", { area: AREA, setup: () => {} });
    const hot = fakeHot();

    await applyHotUpdate(hot, { Forest: ["zone", Old] }, { Forest: Renamed }, FILE);

    const renamed = {
      code: "VITE:HMR_NO_BOUNDARY",
      file: FILE,
      reason: 'zone "a" was renamed "b"',
    };
    expect({ sent: hot.sent, reloads }).toStrictEqual({
      sent: [["gwen:hmr-report", renamed]],
      reloads: 1,
    });
  });
});
