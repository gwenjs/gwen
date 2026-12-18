/** Zone pin, unpin and settled: a pinned zone loads whatever the distance and tells when it is active. */
import { GwenError } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);

/** How a promise ended so far, as text: `pending`, `resolved` (with its value, if any), or the error. */
function watch(promise: Promise<unknown>): () => string {
  let ended = "pending";
  promise.then(
    (value: unknown) =>
      void (ended = value === undefined ? "resolved" : `resolved ${String(value)}`),
    (error: unknown) =>
      void (ended = error instanceof GwenError ? `${error.code} ${error.message}` : String(error)),
  );
  return () => ended;
}

/** `streamer.pin(name)`; a streamer with no `pin` gives a text, so the assertion fails and not the call. */
function pin(streamer: w.Streamer, name: string): Promise<unknown> {
  if (!("pin" in streamer) || typeof streamer.pin !== "function") return Promise.resolve("no pin");
  return streamer.pin(name);
}

function unpin(streamer: w.Streamer, name: string): string {
  if (!("unpin" in streamer) || typeof streamer.unpin !== "function") return "no unpin";
  streamer.unpin(name);
  return "unpinned";
}

function settled(streamer: w.Streamer): Promise<unknown> {
  if (!("settled" in streamer) || typeof streamer.settled !== "function") {
    return Promise.reject(new Error("no settled"));
  }
  return streamer.settled();
}

/** What `run` throws as `code message`, or `none` when it returns. */
function failureOf(run: () => unknown): string {
  try {
    run();
    return "none";
  } catch (error) {
    return error instanceof GwenError ? `${error.code} ${error.message}` : String(error);
  }
}

describe("zone pin", () => {
  it("pin loads a far zone and unpin gives it back to the distance rule", async () => {
    const { engine, streamer } = await w.launch(3, 1); // Z2 is 150 from the focus: far
    await w.frames(engine, 3);
    const before = [streamer.status("Z1"), streamer.status("Z2")].join();
    const first = watch(pin(streamer, "Z2"));
    await w.frames(engine, 4);
    const pinned = first();
    const again = watch(pin(streamer, "Z2")); // already active: at once
    await w.tick();
    const twice = again();
    await w.frames(engine, 4); // pinned, so the distance rule does not unload it
    const held = streamer.status("Z2");
    const unpinned = unpin(streamer, "Z2");
    await w.frames(engine, 3);
    const after = [streamer.status("Z1"), streamer.status("Z2")].join();
    expect([before, pinned, twice, held, unpinned, after]).toEqual([
      "unloaded,unloaded",
      "resolved",
      "resolved",
      "active",
      "unpinned",
      "unloaded,unloaded",
    ]);
  });

  it("pin rejects with CORE:ZONE_UNLOADED when the scene leaves", async () => {
    const hold = w.gate();
    const { engine, streamer } = await w.launch(1, 1, {
      zoneOptions: { load: () => hold.promise }, // Z0 stays `loading`
    });
    await w.frames(engine, 3);
    const waiting = watch(pin(streamer, "Z0"));
    await w.frames(engine, 3);
    const during = waiting();
    await w.navigatorOf(engine).replace("Away");
    await w.frames(engine, 3);
    hold.open();
    expect([during, waiting()]).toEqual([
      "pending",
      expect.stringContaining('CORE:ZONE_UNLOADED [useZones()] Zone "Z0" was unloaded.'),
    ]);
  });

  it("pin rejects with the load error and a second pin retries", async () => {
    const loads = { count: 0 };
    const { engine, streamer, errors } = await w.launch(1, 1, {
      before: (world) => void (world.focus.x = 5000), // Z0 is far: only a pin loads it
      zoneOptions: {
        load: () => {
          loads.count += 1;
          if (loads.count === 1) return Promise.reject(new Error("atlas 404"));
        },
      },
    });
    const first = watch(pin(streamer, "Z0"));
    await w.frames(engine, 4);
    const failed = first();
    const status = streamer.status("Z0");
    const bus = errors.map((event) => event.code).join();
    const second = watch(pin(streamer, "Z0"));
    await w.frames(engine, 4);
    expect([failed, status, bus, second(), streamer.status("Z0"), loads.count]).toEqual([
      "Error: atlas 404",
      "failed",
      "CORE:ZONE_LOAD_FAILED",
      "resolved",
      "active",
      2,
    ]);
  });

  it("pin and unpin throw CORE:ZONE_UNKNOWN for an unknown name", async () => {
    const { streamer } = await w.launch(1, 0);
    const unknown = 'CORE:ZONE_UNKNOWN [useZones()] Zone "nope" is not in this useZones list.';
    expect([
      failureOf(() => pin(streamer, "nope")),
      failureOf(() => unpin(streamer, "nope")),
    ]).toEqual([expect.stringContaining(unknown), expect.stringContaining(unknown)]);
  });
});

describe("zone settled", () => {
  it("settled is pending while zones load and resolved after", async () => {
    const holds = [w.gate(), w.gate()];
    const starts = { count: 0 };
    const { engine, streamer } = await w.launch(2, 1, {
      before: (world) => void (world.focus.x = 100), // both zones touch the focus
      options: { maxLoading: 2 },
      zoneOptions: { load: () => holds[starts.count++]?.promise },
    });
    const none = watch(settled(streamer)); // nothing loads yet: at once
    await w.tick();
    const idle = none();
    await w.frames(engine, 3); // both zones are `loading`
    const waiting = watch(settled(streamer));
    const loading = waiting();
    holds[0]?.open();
    await w.frames(engine, 3);
    const first = waiting(); // the first one is done, the second still loads
    holds[1]?.open();
    await w.frames(engine, 3);
    const last = waiting();
    expect([idle, loading, first, last, streamer.loaded.join()]).toEqual([
      "resolved",
      "pending",
      "pending",
      "resolved",
      "Z0,Z1",
    ]);
  });
});
