/** `hotReplaceZone`: a saved zone file rebuilds the loaded zone with its state, on every engine. */
import { afterEach, describe, expect, it } from "vitest";
import type { ZoneContext, ZoneDefinition } from "../../src/zone-entry.js";
import * as w from "./zone-world.js";
import { ZONE_ENTRY_FILE, defineZoneOf, loadModule } from "./zone-support.js";

afterEach(w.stopEngines);

/** What the swap reports. The kind is a plain string here: the type under test may not know `zone` yet. */
interface Report {
  readonly status: string;
  readonly kind: string;
  readonly name: string;
  readonly count?: number;
}
type HotReplaceZone = (next: ZoneDefinition<unknown>) => Promise<Report>;

const AREA = { x: 0, y: 0, width: 100, height: 100 };
const HMR_ENTRY_FILE = "../../src/hmr-entry.js";

function isHotReplaceZone(value: unknown): value is HotReplaceZone {
  return typeof value === "function";
}

/** `hotReplaceZone` of the HMR entry; the assertion fails when the entry does not export it. */
async function hotReplaceZoneOf(): Promise<HotReplaceZone> {
  const found = (await loadModule(HMR_ENTRY_FILE))["hotReplaceZone"];
  expect(typeof found, "the HMR entry exports hotReplaceZone").toBe("function");
  if (!isHotReplaceZone(found)) return expect.fail("the HMR entry exports no hotReplaceZone");
  return found;
}

/** Add `by` to `state.n` and return the new value. -1 when `state` is no `{ n }` counter. */
function add(state: unknown, by: number): number {
  if (typeof state !== "object" || state === null || !("n" in state)) return -1;
  if (typeof state.n !== "number") return -1;
  state.n += by;
  return state.n;
}

/** A definition of `Z0`, as a saved file gives it: the same name, a new setup. */
async function saved(
  setup: (zone: ZoneContext<unknown>) => void,
  options: Record<string, unknown> = {},
): Promise<ZoneDefinition<unknown>> {
  const define = await defineZoneOf(ZONE_ENTRY_FILE);
  return define("Z0", { area: AREA, state: () => ({ n: 0 }), setup, ...options });
}

describe.runIf(__GWEN_DEV__)("a zone file saved in dev", () => {
  it("a swap rebuilds the loaded zone", async () => {
    const setups: string[] = [];
    const { engine, world, streamer } = await w.launch(1, 0, {
      extra: (zone) => void setups.push(`old${add(zone.state, 1)}`),
      zoneOptions: { state: () => ({ n: 0 }) },
    });
    await w.visit(engine, world, 50);
    const next = await saved((zone) => void setups.push(`new${add(zone.state, 10)}`));
    const report = await (await hotReplaceZoneOf())(next);
    await w.frames(engine, 4);
    expect([report, setups, w.stateOf(streamer, "Z0"), streamer.status("Z0")]).toEqual([
      { status: "applied", kind: "zone", name: "Z0", count: 1 },
      ["old1", "new11"],
      { n: 11 },
      "active",
    ]);
  });

  it("a zone not loaded, or unknown, reports 0", async () => {
    const setups: string[] = [];
    const { engine, world } = await w.launch(1, 0, {
      extra: () => void setups.push("old"),
    });
    await w.visit(engine, world, 5000); // far: nothing is loaded
    const hot = await hotReplaceZoneOf();
    const define = await defineZoneOf(ZONE_ENTRY_FILE);
    const unknown = await hot(
      define("Nope", { area: AREA, setup: () => void setups.push("nope") }),
    );
    const idle = await hot(await saved(() => void setups.push("new")));
    await w.visit(engine, world, 50);
    expect([unknown, idle, setups]).toEqual([
      { status: "applied", kind: "zone", name: "Nope", count: 0 },
      { status: "applied", kind: "zone", name: "Z0", count: 0 },
      ["new"],
    ]);
  });

  it("a keepState false zone keeps its state", async () => {
    const seen: string[] = [];
    const { engine, world } = await w.launch(1, 0, {
      extra: (zone) => void w.visits(zone.state),
      zoneOptions: { keepState: false, state: () => ({ visits: 0 }) },
    });
    await w.visit(engine, world, 50);
    const next = await saved((zone) => void seen.push(JSON.stringify(zone.state)), {
      keepState: false,
      state: () => ({ visits: 0 }),
    });
    await (
      await hotReplaceZoneOf()
    )(next);
    await w.frames(engine, 4);
    expect(seen).toEqual(['{"visits":1}']);
  });

  it("two engines report 2 rebuilt zones", async () => {
    const setups: string[] = [];
    const first = await w.launch(1, 0);
    const second = await w.launch(1, 0);
    await w.visit(first.engine, first.world, 50);
    await w.visit(second.engine, second.world, 50);
    const next = await saved(() => void setups.push("new"));
    const report = await (await hotReplaceZoneOf())(next);
    await w.frames(first.engine, 4);
    await w.frames(second.engine, 4);
    expect([report, setups]).toEqual([
      { status: "applied", kind: "zone", name: "Z0", count: 2 },
      ["new", "new"],
    ]);
  });

  it("a throwing swap fails, a valid swap heals", async () => {
    const { engine, world, streamer, errors } = await w.launch(1, 0);
    await w.visit(engine, world, 50);
    const hot = await hotReplaceZoneOf();
    const broken = await hot(
      await saved(() => {
        throw new Error("broken save");
      }),
    );
    await w.frames(engine, 3);
    const failed = [streamer.status("Z0"), errors.map((e) => `${e.code} ${e.source}`)];
    const healed = await hot(await saved(() => {}));
    await w.frames(engine, 4);
    const active = streamer.status("Z0");
    const second = await hot(
      await saved((zone) =>
        zone.onUnload(() => {
          throw new Error("boom");
        }),
      ),
    );
    await w.frames(engine, 4);
    await w.visit(engine, world, 5000); // far: the healed zone unloads and its onUnload throws
    expect([
      broken,
      failed,
      healed.status,
      active,
      second.status,
      streamer.status("Z0"),
      errors.map((e) => `${e.code} ${e.source}`),
    ]).toEqual([
      { status: "applied", kind: "zone", name: "Z0", count: 1 },
      ["failed", ["CORE:ZONE_LOAD_FAILED zone-hot-swap"]],
      "applied",
      "active",
      "applied",
      "unloaded",
      ["CORE:ZONE_LOAD_FAILED zone-hot-swap", "CORE:ZONE_UNLOAD_FAILED zone:Z0"],
    ]);
  });

  it("a swap after the engine stops reports 0", async () => {
    const setups: string[] = [];
    const { engine, world } = await w.launch(1, 0, { extra: () => void setups.push("old") });
    await w.visit(engine, world, 50);
    await engine.stop();
    const next = await saved(() => void setups.push("new"));
    const report = await (await hotReplaceZoneOf())(next);
    expect([report, setups]).toEqual([
      { status: "applied", kind: "zone", name: "Z0", count: 0 },
      ["old"],
    ]);
  });
});

describe("a zone file saved in a production build", () => {
  it.runIf(!__GWEN_DEV__)("with __GWEN_DEV__ off a swap rebuilds 0 zones", async () => {
    const setups: string[] = [];
    const { engine, world } = await w.launch(1, 0, { extra: () => void setups.push("old") });
    await w.visit(engine, world, 50);
    const next = await saved(() => void setups.push("new"));
    const report = await (await hotReplaceZoneOf())(next);
    await w.frames(engine, 4);
    expect([report, setups]).toEqual([
      { status: "applied", kind: "zone", name: "Z0", count: 0 },
      ["old"],
    ]);
  });
});
