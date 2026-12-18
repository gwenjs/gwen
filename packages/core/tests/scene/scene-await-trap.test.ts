/**
 * @file A navigation awaited inside the `onEnter` it waits for: rejected in dev, queued without
 * `await` in dev and prod. Real engines, through `startScenes` and the `scenes` service.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { NavigationResult } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import { CoreErrorCodes } from "../../src/errors.generated.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import {
  boot,
  frames,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
  watchGates,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("a navigation inside onEnter", () => {
  it.runIf(__GWEN_DEV__)("an awaited navigation in onEnter rejects", async () => {
    const outcomes: unknown[] = [];
    const engine = await boot();
    const B = defineScene("B", () => {
      onEnter(async () => {
        try {
          outcomes.push(await navigatorOf(engine).replace("X"));
        } catch (error) {
          outcomes.push(error);
        }
      });
    });
    await startScenes(engine, manifestOf(...plainScenes("A", "X"), B), "A");

    const settled: NavigationResult[] = [];
    void navigatorOf(engine)
      .replace("B")
      .then((result) => void settled.push(result));
    // A trapped await ends the handler in a few frames; a deadlock leaves both lists empty.
    await frames(engine, 5);

    expect({ settled, outcomes }).toMatchObject({
      settled: [{ ok: true, scene: "B", from: "A" }],
      outcomes: [
        {
          code: CoreErrorCodes.SCENE_NAV_AWAIT_IN_HANDLER,
          message: expect.stringContaining(
            'replace("X") was awaited inside onEnter or onExit. It runs after this handler ends: call it without await.',
          ),
        },
      ],
    });
  });

  it("a navigation in onEnter without await runs after it", async () => {
    const log: string[] = [];
    const asked: Promise<NavigationResult>[] = [];
    const engine = await boot();
    const gates = watchGates(engine);
    const B = defineScene("B", () => {
      onEnter(async () => {
        asked.push(navigatorOf(engine).replace("X"));
        await Promise.resolve();
        log.push("B handler ended");
      });
    });
    const X = defineScene("X", () => {
      onEnter(() => void log.push("X entered"));
    });
    await startScenes(engine, manifestOf(...plainScenes("A"), B, X), "A");

    const result = await navigatorOf(engine).replace("B");
    await frames(engine, 5);
    const inner = await Promise.all(asked);

    expect({ result, inner, log, gates, current: navigatorOf(engine).current }).toEqual({
      result: { ok: true, scene: "B", from: "A" },
      inner: [{ ok: true, scene: "X", from: "B" }],
      log: ["B handler ended", "X entered"],
      gates: ["leave A>B", "enter A>B", "leave B>X", "enter B>X"],
      current: "X",
    });
  });

  it("a catch or finally chained in onEnter is no await", async () => {
    const seen: unknown[] = [];
    const engine = await boot();
    const B = defineScene("B", () => {
      onEnter(() => {
        const move = navigatorOf(engine).replace("X");
        void move.catch((error: unknown) => void seen.push(error));
        void move.finally(() => void seen.push("finally"));
      });
    });
    await startScenes(engine, manifestOf(...plainScenes("A", "X"), B), "A");

    await navigatorOf(engine).replace("B");
    await frames(engine, 5);

    expect({ seen, current: navigatorOf(engine).current }).toEqual({
      seen: ["finally"],
      current: "X",
    });
  });
});
