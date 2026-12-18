/** @file `holdSimulation` and `useScenes` with their build flag off: the code and the message. Each test reloads, the flags are read at load. */

import { afterEach, describe, expect, it, vi } from "vitest";

import { CoreErrorCodes } from "../src/errors.generated.js";
import type { GwenEngine } from "../src/index.js";

declare const __GWEN_DEV__: boolean;

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

/** What `run` throws, or `undefined` when it returns. */
function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

/** The message of a thrown value, or a marker when nothing was thrown. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "nothing was thrown";
}

/** The code of a thrown value, or a marker when nothing was thrown. */
function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? error.code
    : "nothing was thrown";
}

/** An engine built after the flag `__GWEN_SIM_HOLD__` was set off. */
async function engineWithoutHold(): Promise<GwenEngine> {
  vi.stubGlobal("__GWEN_SIM_HOLD__", false);
  vi.resetModules();
  const { createEngine } = await import("../src/node.js");
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

/** `useScenes()` as it reads with the flag `__GWEN_SCENE_NAV__` off. */
async function useScenesWithoutNavigation(): Promise<() => unknown> {
  vi.stubGlobal("__GWEN_SCENE_NAV__", false);
  vi.resetModules();
  const { useScenes } = await import("../src/scene/runtime/use-scenes.js");
  return useScenes;
}

describe("a use of a feature whose flag is off", () => {
  it("holdSimulation throws CORE:FEATURE_DISABLED with the flag off and holds nothing", async () => {
    const engine = await engineWithoutHold();

    const error = thrown(() => engine.time.holdSimulation("game"));

    expect({
      code: codeOf(error),
      names: messageOf(error).includes("simulationHold"),
      paused: engine.time.simulationPaused,
      holds: engine.time.simulationHoldReasons,
    }).toEqual({
      code: CoreErrorCodes.FEATURE_DISABLED,
      names: true,
      paused: false,
      holds: [],
    });
  });

  it("the dev message says to set features.<feature> in gwen.config.ts, never src", async () => {
    const useScenes = await useScenesWithoutNavigation();
    const engine = await engineWithoutHold();
    const messages = {
      useScenes: messageOf(thrown(() => useScenes())),
      hold: messageOf(thrown(() => engine.time.holdSimulation("game"))),
    };

    const expected = __GWEN_DEV__
      ? {
          useScenes:
            '[useScenes()] useScenes() needs the build feature "sceneNavigation", which is off in this build. Set features.sceneNavigation = true in gwen.config.ts.',
          hold: '[holdSimulation()] holdSimulation() needs the build feature "simulationHold", which is off in this build. Set features.simulationHold = true in gwen.config.ts.',
        }
      : {
          useScenes: "[useScenes()] features.sceneNavigation is off (useScenes())",
          hold: "[holdSimulation()] features.simulationHold is off (holdSimulation())",
        };
    expect({
      useScenes: messages.useScenes.split("\n")[0],
      hold: messages.hold.split("\n")[0],
      mentionsSrc: Object.values(messages).some((message) => message.includes("src/")),
    }).toEqual({ ...expected, mentionsSrc: false });
  });
});
