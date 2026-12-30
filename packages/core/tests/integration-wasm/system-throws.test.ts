/** On real wasm, a system whose factory throws leaves nothing behind. */
import type { GwenErrorPayload } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap";
import { hotReplaceSystem } from "../../src/hmr-entry";
import { onCleanup, useHook } from "../../src/index";
import { useTimer } from "../../src/hooks/use-timer";
import type { GwenPlugin } from "../../src/engine/engine-types";
import { defineScene, useSystem } from "../../src/scene/index";
import {
  defineSystem,
  onAfterUpdate,
  onBeforeUpdate,
  onRender,
  onUpdate,
} from "../../src/system/index";
import { createRealEngine } from "./harness.js";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "system-throws:ask": () => void;
  }
}

const STEP = 1 / 60;

const OPTIONS = { variant: "light", maxEntities: 16 } as const;

const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "resolved",
    (error: unknown) => error,
  );

/** Register a callback on each of the four frame phases. */
function onEveryPhase(calls: string[]): void {
  onBeforeUpdate(() => void calls.push("onBeforeUpdate"));
  onUpdate(() => void calls.push("onUpdate"));
  onAfterUpdate(() => void calls.push("onAfterUpdate"));
  onRender(() => void calls.push("onRender"));
}

describe("a system whose factory throws", () => {
  it("engine.use of a throwing factory leaves nothing", async () => {
    const calls: string[] = [];
    const boom = new Error("factory");
    const Bad = defineSystem("ThrowsInUse", () => {
      onCleanup(() => void calls.push("onCleanup"));
      onEveryPhase(calls);
      throw boom;
    });
    const game = await createRealEngine(OPTIONS);
    try {
      const rejected = await rejectionOf(game.engine.use(Bad()));
      await game.advance(2, STEP);
      await game.engine.stop();

      expect({ same: rejected === boom, calls }).toEqual({ same: true, calls: ["onCleanup"] });
    } finally {
      await game.dispose();
    }
  });

  it("useSystem in a full start leaves nothing", async () => {
    const calls: string[] = [];
    const boom = new Error("factory");
    const Bad = defineSystem("ThrowsInScene", () => {
      onCleanup(() => void calls.push("onCleanup"));
      onEveryPhase(calls);
      throw boom;
    });
    const Home = defineScene("SystemThrowsHome", () => {
      useSystem(Bad());
    });
    const game = await createRealEngine(OPTIONS);
    try {
      const rejected = await rejectionOf(
        startScenes(game.engine, (registry) => registry.register(Home), "SystemThrowsHome"),
      );
      await game.advance(2, STEP);
      await game.engine.stop();

      expect({ same: rejected === boom, calls }).toEqual({ same: true, calls: ["onCleanup"] });
    } finally {
      await game.dispose();
    }
  });

  it("a useHook and a useTimer of a failed factory never fire", async () => {
    const calls: string[] = [];
    const Bad = defineSystem("ThrowsAfterHook", () => {
      useHook("system-throws:ask", () => void calls.push("useHook"));
      useTimer(STEP, () => void calls.push("useTimer"));
      throw new Error("factory");
    });
    const game = await createRealEngine(OPTIONS);
    try {
      await rejectionOf(game.engine.use(Bad()));
      await game.advance(3, STEP);
      await game.engine.hooks.callHook("system-throws:ask");

      expect(calls).toEqual([]);
    } finally {
      await game.dispose();
    }
  });

  it("a throwing onCleanup is told once and keeps the factory error", async () => {
    const calls: string[] = [];
    const factoryError = new Error("factory");
    const cleanupError = new Error("cleanup");
    let broken = true;
    const Flaky = defineSystem("ThrowsTwice", () => {
      if (broken) {
        onCleanup(() => void calls.push("first cleanup"));
        onCleanup(() => {
          throw cleanupError;
        });
        onCleanup(() => void calls.push("last cleanup"));
      }
      onUpdate(() => void calls.push("update"));
      if (broken) throw factoryError;
    });
    const game = await createRealEngine(OPTIONS);
    const seen: GwenErrorPayload[] = [];
    game.engine.errors.on((event) => void seen.push(event));
    try {
      const rejected = await rejectionOf(game.engine.use(Flaky()));
      broken = false;
      await game.engine.use(Flaky());
      await game.advance(3, STEP);

      expect({
        same: rejected === factoryError,
        reports: seen
          .filter((event) => event.error === cleanupError)
          .map((event) => [event.code, event.source, event.context?.hook]),
        calls,
      }).toEqual({
        same: true,
        reports: [["CORE:PLUGIN_RUNTIME_ERROR", "system:ThrowsTwice", "setup"]],
        calls: ["last cleanup", "first cleanup", "update", "update", "update"],
      });
    } finally {
      await game.dispose();
    }
  });

  it.runIf(__GWEN_DEV__)("a failed system saved repaired runs only the new body", async () => {
    const calls: string[] = [];
    const Broken = defineSystem("ThrowsThenSaved", () => {
      onUpdate(() => void calls.push("broken"));
      throw new Error("factory");
    });
    const Fixed = defineSystem("ThrowsThenSaved", () => {
      onUpdate(() => void calls.push("fixed"));
    });
    const game = await createRealEngine(OPTIONS);
    try {
      await rejectionOf(game.engine.use(Broken()));
      const report = await hotReplaceSystem(Broken, Fixed);
      await game.engine.use(Fixed());
      await game.advance(2, STEP);

      expect({ report, calls }).toEqual({
        report: { status: "applied", kind: "system", name: "ThrowsThenSaved", count: 0 },
        calls: ["fixed", "fixed"],
      });
    } finally {
      await game.dispose();
    }
  });

  it("a plugin object that failed in useSystem runs again", async () => {
    const calls: string[] = [];
    let builds = 0;
    const Flaky = defineSystem("ThrowsOnce", () => {
      const build = ++builds;
      calls.push(`factory ${build}`);
      onUpdate(() => void calls.push(`update of ${build}`));
      if (build === 1) throw new Error("factory");
    });
    const plugin: GwenPlugin = Flaky();
    const Home = defineScene("SystemThrowsRetry", () => {
      useSystem(plugin);
    });
    const game = await createRealEngine(OPTIONS);
    try {
      await rejectionOf(
        startScenes(game.engine, (registry) => registry.register(Home), "SystemThrowsRetry"),
      );
      await game.engine.use(plugin);
      await game.advance(2, STEP);

      expect(calls).toEqual(["factory 1", "factory 2", "update of 2", "update of 2"]);
    } finally {
      await game.dispose();
    }
  });

  it("a second system that throws in a scene ends once", async () => {
    const cleanups: string[] = [];
    const First = defineSystem("BeforeTheThrow", () => {
      onCleanup(() => void cleanups.push("first"));
    });
    const Second = defineSystem("ThrowsSecond", () => {
      onCleanup(() => void cleanups.push("second"));
      throw new Error("factory");
    });
    const Home = defineScene("SystemThrowsSecond", () => {
      useSystem(First());
      useSystem(Second());
    });
    const game = await createRealEngine(OPTIONS);
    try {
      await rejectionOf(
        startScenes(game.engine, (registry) => registry.register(Home), "SystemThrowsSecond"),
      );
      await game.advance(1, STEP);
      await game.engine.stop();

      expect([...cleanups].sort()).toEqual(["first", "second"]);
    } finally {
      await game.dispose();
    }
  });

  it("a failed engine is cleaned and the other keeps running", async () => {
    const calls: string[] = [];
    let builds = 0;
    const Twin = defineSystem("ThrowsOnOneEngine", () => {
      const build = ++builds;
      onCleanup(() => void calls.push(`cleanup of ${build}`));
      onUpdate(() => void calls.push(`update of ${build}`));
      if (build === 2) throw new Error("factory");
    });
    const good = await createRealEngine(OPTIONS);
    try {
      const bad = await createRealEngine(OPTIONS);
      try {
        await good.engine.use(Twin());
        await rejectionOf(bad.engine.use(Twin()));
        await good.advance(2, STEP);
        await bad.advance(2, STEP);

        expect(calls).toEqual(["cleanup of 2", "update of 1", "update of 1"]);
      } finally {
        await bad.dispose();
      }
    } finally {
      await good.dispose();
    }
  });
});
