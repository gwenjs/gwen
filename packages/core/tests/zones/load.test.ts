/** `useZones` loads off the frame: gated `load`, chunked layouts, abort, failure and retry. */
import { afterEach, describe, expect, it } from "vitest";
import * as actor from "../../src/actor/index.js";
import { useEngine } from "../../src/engine/engine-local.js";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);
type Signal = { readonly aborted: boolean };
const LOAD_404 = 'CORE:ZONE_LOAD_FAILED|error|zone:Z0|[GWEN] zone "Z0": atlas 404';

describe("zone load", () => {
  it("gated, resolved and absent load timing", async () => {
    const gate = w.gate();
    const gated = await w.launch(1, 1, { zoneOptions: { load: () => gate.promise } });
    const base = w.entities(gated.engine);
    const waiting = await w.spawnsPer(gated.engine, 5);
    const during = gated.streamer.status("Z0");
    gate.open();
    await w.tick(); // resolved between two frames: nothing builds yet
    const resolved = `${gated.streamer.status("Z0")}/${w.entities(gated.engine) - base}`;
    const built = await w.spawnsPer(gated.engine, 2);
    const quick = await w.launch(1, 1, { zoneOptions: { load: () => Promise.resolve() } });
    const fast = await w.spawnsPer(quick.engine, 3);
    const none = await w.launch(1, 1);
    const absent = await w.spawnsPer(none.engine, 3);
    expect([waiting, during, resolved, built, fast, absent].join(" ")).toBe(
      "0,0,0,0,0 loading loading/0 0,1 0,0,1 0,1,0",
    );
  });

  it("chunk sizes spawn per frame", async () => {
    const seen: string[] = [];
    const run = async (rocks: number, options: w.Streaming, extra: () => void = () => {}) => {
      const { engine, streamer } = await w.launch(1, rocks, { options, extra });
      const first = await w.spawnsPer(engine, 2);
      const mid = `${streamer.status("Z0")}/${streamer.loaded.join()}`;
      seen.push(`${first},${await w.spawnsPer(engine, 4)} ${mid} ${streamer.status("Z0")}`);
    };
    await run(10, { chunkSize: 3 });
    await run(10, { chunkSize: 100 });
    await run(5, { chunkSize: 3 }, () => void actor.useLayout(w.rocksLayout(5)));
    await run(
      0,
      { chunkSize: 3 },
      () => void actor.useLayout(w.rocksLayout(10), { chunkSize: 100 }),
    );
    expect(seen).toEqual([
      "0,3,3,3,1,0 spawning/Z0 active",
      "0,10,0,0,0,0 active/Z0 active",
      "0,6,4,0,0,0 spawning/Z0 active",
      "0,10,0,0,0,0 active/Z0 active",
    ]);
  });

  it("leaving aborts and stale loads build once", async () => {
    const [signals, gates, setups] = [[] as Signal[], [] as ReturnType<typeof w.gate>[], { n: 0 }];
    const load = (signal: Signal) => {
      signals.push(signal);
      gates.push(w.gate());
      return gates.at(-1)?.promise;
    };
    const { engine, world, streamer } = await w.launch(1, 1, {
      extra: () => void (setups.n += 1),
      zoneOptions: { load },
    });
    const base = w.entities(engine);
    const move = async (x: number) => {
      world.focus.x = x;
      await w.frames(engine, 1);
    };
    await w.frames(engine, 2);
    await move(5000); // leaves during the load
    gates[0]?.open();
    await w.frames(engine, 3);
    const early = `${signals[0]?.aborted}/${streamer.status("Z0")}/${setups.n}/${w.entities(engine) - base}`;
    await move(50); // loads again, which ends on the frame the focus leaves
    gates[1]?.open();
    await move(5000);
    await w.frames(engine, 3);
    const same = `${signals[1]?.aborted}/${setups.n}/${w.entities(engine) - base}`;
    for (let lap = 0; lap < 2; lap += 1) {
      await move(50);
      await move(5000);
    }
    await move(50);
    for (const gate of gates) gate.open();
    await w.frames(engine, 4);
    const aborted = signals.map((signal) => signal.aborted).join();
    expect([early, same, aborted, setups.n, w.entities(engine) - base].join(" ")).toBe(
      "true/unloaded/0/0 true/0/0 true,true,true,true,false 1 1",
    );
  });

  it("failed load or setup is coded and retried", async () => {
    const seen: string[] = [];
    for (const kind of ["reject", "throw", "setup"]) {
      const fail = { on: true, peak: 0 };
      const Thing = actor.defineActor(actor.definePrefab([]), () => {});
      const { engine, world, streamer, errors } = await w.launch(1, 0, {
        ready: (booted) => booted.use(Thing._plugin),
        extra: () => {
          if (kind !== "setup") return;
          const [live, own] = [useEngine("test"), actor.useActor(Thing)];
          const before = live.getStats().entityCount;
          for (let i = 0; i < 3; i += 1) own.spawn();
          fail.peak = live.getStats().entityCount - before;
          if (fail.on) throw new Error("atlas 404");
        },
        zoneOptions: {
          load: () => {
            if (kind === "setup" || !fail.on) return;
            if (kind === "throw") throw new Error("atlas 404");
            return Promise.reject(new Error("atlas 404"));
          },
        },
      });
      const base = w.entities(engine);
      const lap = async () => {
        for (const x of [5000, 50]) {
          world.focus.x = x;
          await w.frames(engine, 3);
        }
      };
      await w.frames(engine, 3);
      const first = [streamer.status("Z0"), w.entities(engine) - base, fail.peak];
      const codes = errors.map((e) => [e.code, e.level, e.source, e.message].join("|"));
      await w.frames(engine, 3); // still near: no retry
      const held = errors.length;
      await lap(); // away and back: a second failure in a row emits again
      const second = errors.length;
      fail.on = false;
      await lap();
      seen.push([...first, codes[0], held, second, streamer.status("Z0")].join(" "));
    }
    const [reject, thrown, setup] = [0, 0, 3].map((peak) => `${peak}`);
    expect(seen).toEqual([
      `failed 0 ${reject} ${LOAD_404} 1 2 active`,
      `failed 0 ${thrown} ${LOAD_404} 1 2 active`,
      `failed 0 ${setup} ${LOAD_404} 1 2 active`,
    ]);
  });

  it("rejected layout load fails the zone", async () => {
    const Broken = actor.defineLayout(() => {
      throw new Error("atlas 404");
    });
    const { engine, streamer, errors } = await w.launch(1, 0, {
      extra: () => void actor.useLayout(Broken, { chunkSize: 3 }),
    });
    const base = w.entities(engine);
    await w.frames(engine, 4);
    const coded = errors.filter((e) => e.code === "CORE:ZONE_LOAD_FAILED");
    const text = coded.map((e) => [e.code, e.level, e.source, e.message].join("|"));
    expect([text, streamer.status("Z0"), w.entities(engine) - base]).toEqual([
      [LOAD_404],
      "failed",
      0,
    ]);
  });

  it("two ready loads run one setup per frame", async () => {
    const [gate, setups] = [w.gate(), { n: 0 }];
    const { engine, world } = await w.launch(2, 0, {
      extra: () => void (setups.n += 1),
      zoneOptions: { load: () => gate.promise },
      options: { maxLoading: 2 },
    });
    world.focus.x = 100; // both zones are at distance 0
    await w.frames(engine, 3); // one load starts per frame
    gate.open();
    await w.tick(); // both loads end between two frames
    const perFrame: number[] = [];
    for (let frame = 0; frame < 3; frame += 1) {
      const before = setups.n;
      await w.frames(engine, 1);
      perFrame.push(setups.n - before);
    }
    expect(perFrame.join()).toBe("1,1,0");
  });

  it("maxLoading caps busy zones", async () => {
    const peaks: number[] = [];
    for (const more of [{}, { maxLoading: 2 }]) {
      const gate = w.gate();
      const { engine, streamer, world } = await w.launch(12, 1, {
        zoneOptions: { load: () => gate.promise },
        options: { loadDistance: 5000, unloadDistance: 6000, ...more },
      });
      let peak = 0;
      for (let frame = 0; frame < 16; frame += 1) {
        await w.frames(engine, 1);
        const busy = world.names.filter((n) =>
          ["loading", "spawning"].includes(streamer.status(n)),
        );
        peak = Math.max(peak, busy.length);
      }
      peaks.push(peak);
    }
    expect(peaks).toEqual([1, 2]);
  });

  it("scene exit during load or spawn", async () => {
    const seen: string[] = [];
    for (const spawning of [false, true]) {
      const [gate, signals] = [w.gate(), [] as Signal[]];
      const { engine, errors, streamer } = await w.launch(1, 10, {
        zoneOptions: { load: (signal: Signal) => (signals.push(signal), gate.promise) },
        options: { chunkSize: 3 },
      });
      const base = w.entities(engine);
      if (spawning) gate.open();
      await w.frames(engine, spawning ? 4 : 2); // spawning: the layout holds 6 of 10
      const during = `${streamer.status("Z0")}/${w.entities(engine) - base}`;
      await w.navigatorOf(engine).replace("Away");
      gate.open();
      await w.frames(engine, 4);
      seen.push(
        `${during} ${signals.map((s) => s.aborted).join()}/${w.entities(engine) - base}/${errors.length}`,
      );
    }
    expect(seen).toEqual(["loading/0 true/0/0", "spawning/6 true/0/0"]);
  });

  it("two engines load apart", async () => {
    const [one, two] = [w.gate(), w.gate()];
    const a = await w.launch(1, 1, { zoneOptions: { load: () => one.promise } });
    const b = await w.launch(1, 1, { zoneOptions: { load: () => two.promise } });
    await w.frames(a.engine, 2);
    await w.frames(b.engine, 2);
    one.open();
    await w.frames(a.engine, 3);
    await w.frames(b.engine, 3);
    const seen = [a, b].map((e) => `${e.streamer.status("Z0")}/${w.entities(e.engine)}`);
    expect(seen).toEqual(["active/1", "loading/0"]);
  });
});
