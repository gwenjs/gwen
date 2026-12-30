/** On real wasm, what the actors of an engine hear when it stops or unuses their plugin. */
import { describe, expect, it, vi } from "vitest";
import type { GwenErrorPayload, GwenLogEntry } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import type { GwenPlugin } from "../../src/engine/engine-types";
import { onCleanup, useEngine } from "../../src/index";
import { onUpdate } from "../../src/system/index";
import { startScenes } from "../../src/bootstrap";
import { defineScene, onEnter } from "../../src/scene-entry";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  useActor,
  useActorPool,
  useChildren,
  useEntityId,
  usePrefab,
} from "../../src/actor/index";
import { createRealEngine } from "./harness.js";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "actorStop:early": { read(): string };
    "actorStop:late": { read(): string };
  }
}

const STEP = 1 / 60;
const Body = defineComponent({
  name: "ActorStopBody",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const prefab = definePrefab([{ def: Body, defaults: { x: 0 } }]);
const boom = new Error("boom");
const boom2 = new Error("boom 2");

/** Build a real engine whose logger fills `entries`, run `body` on it, then dispose the engine. */
async function withEngine(
  body: (engine: GwenEngine) => Promise<void>,
  entries: GwenLogEntry[] = [],
): Promise<void> {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    logger: { providers: [{ handle: (entry) => entries.push(entry) }] },
  });
  try {
    await handle.advance(0, STEP);
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

/** An actor that logs `<name> destroy` then `<name> cleanup`, and runs `body` in its factory. */
function logged(log: string[], name: string, body?: () => void) {
  return defineActor(name, prefab, () => {
    onDestroy(() => void log.push(`${name} destroy`));
    onCleanup(() => void log.push(`${name} cleanup`));
    body?.();
  });
}

/** What `name` logs when it ends once. */
const once = (name: string): string[] => [`${name} destroy`, `${name} cleanup`];

/** Spawn a `holder` actor that holds a `held` one by a `useActor()` handle: both cleanups throw. */
async function holding(engine: GwenEngine, log: string[]) {
  const Held = logged(log, "held", () =>
    onCleanup(() => {
      throw boom;
    }),
  );
  const Holder = logged(log, "holder", () => {
    useActor(Held).spawn();
    onCleanup(() => {
      throw boom2;
    });
  });
  for (const actor of [Held, Holder]) await engine.use(actor._plugin);
  engine.run(() => Holder._plugin.spawn());
  return Holder;
}

/** The events published on the bus of `engine` from now on. */
function watch(engine: GwenEngine): GwenErrorPayload[] {
  const events: GwenErrorPayload[] = [];
  engine.errors.on((event) => void events.push(event));
  return events;
}

/** What a report says: its code, its target, its hook and its error. */
const told = (events: GwenErrorPayload[]) =>
  events.map((event) => [event.code, event.target, event.context?.["hook"], event.error]);

/** The report of a cleanup that threw at stop. */
const atStop = (error: unknown) => ["CORE:PLUGIN_RUNTIME_ERROR", undefined, "engine:stop", error];

/** A fault that stops the frame loop for good. */
const fatal = { level: "fatal", code: "TEST:FATAL", message: "down" } as const;

/** The runtime with scene navigation as `stub` leaves it: the flag is read at load. */
async function load() {
  const { createRealEngine } = await import("./harness.js");
  const { startScenes } = await import("../../src/bootstrap");
  const { defineScene, onEnter, onExit } = await import("../../src/scene-entry");
  const { defineActor, onDestroy, useActor } = await import("../../src/actor/index");
  const { onCleanup } = await import("../../src/index");
  return {
    createRealEngine,
    startScenes,
    defineScene,
    onEnter,
    onExit,
    defineActor,
    onDestroy,
    useActor,
    onCleanup,
  };
}

/** Stop an engine with one actor of a scene and one outside, their plugins installed first. */
async function stopWithScene(api: Awaited<ReturnType<typeof load>>) {
  const log: string[] = [];
  const actor = (name: string) =>
    api.defineActor(name, () => {
      api.onDestroy(() => void log.push(`${name} destroy`));
      api.onCleanup(() => void log.push(`${name} cleanup`));
    });
  const Inside = actor("in");
  const Outside = actor("out");
  const handle = await api.createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    const { engine } = handle;
    await engine.use(Inside._plugin);
    await engine.use(Outside._plugin);
    engine.run(() => Outside._plugin.spawn());
    const Home = api.defineScene("actor-stop-home", () => {
      const inside = api.useActor(Inside);
      api.onEnter(() => void inside.spawn());
      api.onExit(() => void log.push("exit"));
    });
    await api.startScenes(engine, (registry) => registry.register(Home), Home.sceneName);
    const navigates = engine.tryInject("scenes") !== undefined;
    await engine.stop();
    return { log, navigates };
  } finally {
    await handle.dispose();
  }
}

const sceneFirst = ["exit", ...once("in"), ...once("out")];

describe("stop() ends the live actors", () => {
  it("stop ends an outside actor once", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Actor = defineActor(prefab, () => {
        const self = useEntityId();
        const current = useEngine();
        onDestroy(() => void log.push(`destroy ${current.isAlive(self)}`));
        onCleanup(() => void log.push(`cleanup ${current.isAlive(self)}`));
      });
      await engine.use(Actor._plugin);
      const events = watch(engine);
      const id = engine.run(() => Actor._plugin.spawn());
      await engine.stop();
      await engine.stop();
      expect([log, engine.isAlive(id), told(events)]).toEqual([
        ["destroy true", "cleanup true"],
        false,
        [],
      ]);
    }));

  it("stop ends every pool slot once", () =>
    withEngine(async (engine) => {
      const heard = new Map<EntityId, string[]>();
      const slot = (name: string) =>
        defineActor(name, prefab, () => {
          const self = useEntityId();
          const calls: string[] = [];
          heard.set(self, calls);
          onDestroy(() => void calls.push("destroy"));
          onCleanup(() => void calls.push("cleanup"));
        });
      const Plain = slot("actor-stop-plain");
      const Global = slot("actor-stop-global");
      const plain = defineActorPool(Plain, { size: 2 });
      const global = defineActorPool(Global, { size: 2, scope: "global" });
      await engine.use(Plain._plugin);
      await engine.use(Global._plugin);
      await engine.use(plain.plugin);
      await engine.use(global.plugin);
      const events = watch(engine);
      const pools = [plain, global].map((pool) => engine.run(() => useActorPool(pool)));
      const ids: EntityId[] = [];
      for (const pool of pools) {
        const sleeping = engine.run(() => pool.acquire());
        ids.push(
          sleeping,
          engine.run(() => pool.acquire()),
        );
        pool.release(sleeping);
      }
      await engine.advance(STEP);
      expect(pools.map((pool) => [pool.stats().active, pool.stats().available])).toEqual([
        [1, 1],
        [1, 1],
      ]);
      await engine.stop();
      expect([
        ids.map((id) => heard.get(id)),
        pools.map((pool) => [pool.stats().active, pool.stats().available]),
        told(events),
      ]).toEqual([
        ids.map(() => ["destroy", "cleanup"]),
        [
          [0, 0],
          [0, 0],
        ],
        [],
      ]);
    }));

  it("stop ends parent and child once", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Child = logged(log, "child");
      const Parent = logged(log, "parent", () => void useChildren().add(Child));
      await engine.use(Child._plugin);
      await engine.use(Parent._plugin);
      const events = watch(engine);
      engine.run(() => Parent._plugin.spawn());
      await engine.stop();
      expect([log, told(events)]).toEqual([[...once("child"), ...once("parent")], []]);
    }));

  it("stop removes a window listener", () =>
    withEngine(async (engine) => {
      vi.stubGlobal("window", new EventTarget());
      try {
        const heard: string[] = [];
        const Listener = defineActor(prefab, () => {
          const on = () => void heard.push("ping");
          window.addEventListener("ping", on);
          onCleanup(() => window.removeEventListener("ping", on));
        });
        await engine.use(Listener._plugin);
        engine.run(() => Listener._plugin.spawn());
        window.dispatchEvent(new Event("ping"));
        await engine.stop();
        window.dispatchEvent(new Event("ping"));
        expect(heard).toEqual(["ping"]);
      } finally {
        vi.unstubAllGlobals();
      }
    }));

  it("services answer at stop", () =>
    withEngine(async (engine) => {
      const serve = (key: "actorStop:early" | "actorStop:late", until?: "engine:stop") => {
        const plugin: GwenPlugin = {
          name: key,
          provides: [key],
          setup(installing): void {
            let answer = "up";
            installing.provide(key, { read: () => answer });
            if (until) installing.hooks.hook(until, () => void (answer = "freed"));
          },
        };
        return plugin;
      };
      const log: string[] = [];
      const Actor = defineActor(prefab, () => {
        const current = useEngine();
        const read = () =>
          `${current.tryInject("actorStop:early")?.read()} ${current.tryInject("actorStop:late")?.read()}`;
        onDestroy(() => void log.push(`destroy ${read()}`));
        onCleanup(() => void log.push(`cleanup ${read()}`));
      });
      await engine.use(serve("actorStop:early", "engine:stop"));
      await engine.use(Actor._plugin);
      await engine.use(serve("actorStop:late"));
      engine.run(() => Actor._plugin.spawn());
      await engine.stop();
      expect(log).toEqual(["destroy up up", "cleanup up up"]);
    }));

  it("full stop ends scene actors first", async () => {
    expect(await stopWithScene(await load())).toEqual({ log: sceneFirst, navigates: true });
  });

  it("lean stop ends scene actors first", async () => {
    vi.stubGlobal("__GWEN_SCENE_NAV__", false);
    vi.resetModules();
    try {
      expect(await stopWithScene(await load())).toEqual({ log: sceneFirst, navigates: false });
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it("a throwing callback blocks no other", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const fail = (error: Error) => () => {
        throw error;
      };
      const First = logged(log, "first", () => onCleanup(fail(boom)));
      const Second = logged(log, "second", () => onDestroy(fail(new Error("only logged"))));
      const Third = logged(log, "third", () => onCleanup(fail(boom2)));
      const Last = logged(log, "last");
      const actors = [First, Second, Third, Last];
      for (const actor of actors) await engine.use(actor._plugin);
      const events = watch(engine);
      for (const actor of actors) engine.run(() => actor._plugin.spawn());
      await engine.stop();
      expect([log, told(events), engine.state]).toEqual([
        ["first", "second", "third", "last"].flatMap(once),
        [atStop(boom), atStop(boom2)],
        "stopped",
      ]);
    }));

  it("a family tells one cleanup error and logs the others", () => {
    const entries: GwenLogEntry[] = [];
    return withEngine(async (engine) => {
      const log: string[] = [];
      const fails = (name: string) =>
        logged(log, name, () =>
          onCleanup(() => {
            throw new Error(`${name} failed`);
          }),
        );
      const Left = fails("left");
      const Right = fails("right");
      const Parent = logged(log, "parent", () => {
        onCleanup(() => {
          throw boom;
        });
        useChildren().add(Left);
        useChildren().add(Right);
      });
      for (const actor of [Left, Right, Parent]) await engine.use(actor._plugin);
      const events = watch(engine);
      engine.run(() => Parent._plugin.spawn());
      await engine.stop();
      expect([log, events.map((event) => [event.message, event.context?.["hook"]])]).toEqual([
        [...once("left"), ...once("right"), ...once("parent")],
        [["left failed", "engine:stop"]],
      ]);
      expect(
        entries
          .filter((entry) => entry.message.endsWith("threw during despawn"))
          .map((entry) => [entry.message, entry.payload?.error]),
      ).toEqual([
        ["child despawn threw during despawn", "Error: right failed"],
        ["cleanup threw during despawn", "Error: boom"],
      ]);
    }, entries);
  });

  it("a held actor is told apart from its holder at stop", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      await holding(engine, log);
      const events = watch(engine);
      await engine.stop();
      expect([log, told(events)]).toEqual([
        ["holder destroy", ...once("held"), "holder cleanup"],
        [["CORE:PLUGIN_RUNTIME_ERROR", undefined, "scope:dispose", boom], atStop(boom2)],
      ]);
    }));

  it("stop ends its own engine only", () =>
    withEngine((first) =>
      withEngine(async (second) => {
        const log: string[] = [];
        const Actor = defineActor(prefab, () => {
          const current = useEngine();
          onDestroy(() => void log.push(current === first ? "first" : "second"));
        });
        await first.use(Actor._plugin);
        await second.use(Actor._plugin);
        first.run(() => Actor._plugin.spawn());
        const kept = second.run(() => Actor._plugin.spawn());
        await first.stop();
        expect([log, second.isAlive(kept), second.run(() => useActor(Actor).count())]).toEqual([
          ["first"],
          true,
          1,
        ]);
      }),
    ));

  it("an actor made during stop ends", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Blast = logged(log, "blast");
      const Bomb = logged(log, "bomb", () => {
        const current = useEngine();
        onDestroy(() => void current.run(() => useActor(Blast).spawn()));
      });
      await engine.use(Blast._plugin);
      await engine.use(Bomb._plugin);
      const events = watch(engine);
      engine.run(() => Bomb._plugin.spawn());
      await engine.stop();
      expect([log, told(events)]).toEqual([[...once("bomb"), ...once("blast")], []]);
    }));

  it("a self-remaking actor is cut", () =>
    withEngine(async (engine) => {
      const calls = { made: 0, destroyed: 0, cleaned: 0 };
      const Phoenix = defineActor(prefab, () => {
        const current = useEngine();
        calls.made += 1;
        onDestroy(() => {
          calls.destroyed += 1;
          current.run(() => useActor(Phoenix).spawn());
        });
        onCleanup(() => void (calls.cleaned += 1));
      });
      await engine.use(Phoenix._plugin);
      const events = watch(engine);
      engine.run(() => Phoenix._plugin.spawn());
      await engine.stop();
      expect([
        calls,
        events.map((event) => [event.code, event.target, event.context?.["hook"]]),
      ]).toEqual([
        { made: 9, destroyed: 8, cleaned: 8 },
        [["CORE:PLUGIN_RUNTIME_ERROR", undefined, "engine:stop"]],
      ]);
      expect([events[0]?.message, engine.state]).toEqual([
        expect.stringContaining("after 8 end passes"),
        "stopped",
      ]);
    }));

  it("a stop with a thrown callback leaves the next engine whole", () =>
    withEngine((first) =>
      withEngine(async (second) => {
        const log: string[] = [];
        const Broken = logged(log, "broken", () =>
          onCleanup(() => {
            throw boom;
          }),
        );
        const Next = logged(log, "next");
        await first.use(Broken._plugin);
        await second.use(Next._plugin);
        first.run(() => Broken._plugin.spawn());
        const kept = second.run(() => Next._plugin.spawn());
        const held = second.run(() => Next._plugin.spawn());
        await first.stop();
        expect(log).toEqual(once("broken"));
        log.length = 0;
        second.run(() => Next._plugin.despawn(kept));
        expect([log, second.isAlive(kept)]).toEqual([once("next"), false]);
        // Outside a stop, a faulted engine still refuses to destroy the entity.
        second.errors.emit({ level: "fatal", code: "TEST:FATAL", message: "down" });
        expect(() => Next._plugin.despawn(held)).toThrow(
          expect.objectContaining({ code: "CORE:INVALID_STATE_TRANSITION" }),
        );
      }),
    ));

  it("a faulted stop ends the actors of a scene", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Twice = logged(log, "twice");
      const Second = logged(log, "second");
      const Pooled = logged(log, "pooled");
      const Outside = logged(log, "outside");
      const pool = defineActorPool(Pooled, { size: 1 });
      for (const actor of [Twice, Second, Pooled, Outside]) await engine.use(actor._plugin);
      await engine.use(pool.plugin);
      engine.run(() => Outside._plugin.spawn());
      const Home = defineScene("actor-stop-faulted", () => {
        const twice = useActor(Twice);
        const second = useActor(Second);
        const pooled = useActorPool(pool);
        onEnter(() => {
          twice.spawn();
          twice.spawn();
          second.spawn();
          pooled.acquire();
        });
      });
      await startScenes(engine, (registry) => registry.register(Home), Home.sceneName);
      engine.errors.emit(fatal);
      const events = watch(engine);
      await engine.stop();
      // The leave of a faulted scene also tells a refused `engine.run()`: that is not of the actors.
      const refused = events.filter((event) => event.message.includes("destroyEntity"));
      expect([[...log].sort(), refused, engine.state]).toEqual([
        ["twice", "twice", "second", "pooled", "outside"].flatMap(once).sort(),
        [],
        "faulted",
      ]);
    }));

  it("an unuse on another engine leaves a faulted stop whole", () =>
    withEngine((first) =>
      withEngine(async (second) => {
        const log: string[] = [];
        const Far = logged(log, "bx");
        const Caller = logged(log, "caller", () => onDestroy(() => void second.unuse("bx")));
        const Later = logged(log, "later");
        await second.use(Far._plugin);
        await first.use(Caller._plugin);
        await first.use(Later._plugin);
        second.run(() => Far._plugin.spawn());
        first.run(() => Caller._plugin.spawn());
        first.run(() => Later._plugin.spawn());
        first.errors.emit(fatal);
        const events = watch(first);
        await first.stop();
        expect([log, told(events)]).toEqual([
          ["caller destroy", ...once("bx"), "caller cleanup", ...once("later")],
          [],
        ]);
      }),
    ));

  it("an unuse on another engine leaves the cut of a stop whole", () =>
    withEngine((first) =>
      withEngine(async (second) => {
        const log: string[] = [];
        const calls = { made: 0, destroyed: 0 };
        const Loop = defineActor("loop", prefab, () => {
          calls.made += 1;
          onDestroy(() => {
            calls.destroyed += 1;
            first.run(() => useActor(Loop).spawn());
          });
        });
        const Far = logged(log, "bx");
        await second.use(Far._plugin);
        await first.use(Loop._plugin);
        second.run(() => Far._plugin.spawn());
        first.run(() => Loop._plugin.spawn());
        first.run(() => Loop._plugin.spawn());
        let gone = 0;
        // Eight passes end two actors each. The next destroy is the first of the cut pass.
        first.hooks.hook("entity:destroy", () => {
          if (++gone === 17) void second.unuse("bx");
        });
        const events = watch(first);
        await first.stop();
        expect([calls, log, events.map((event) => event.message)]).toEqual([
          { made: 18, destroyed: 16 },
          once("bx"),
          [expect.stringContaining("after 8 end passes")],
        ]);
      }),
    ));

  it("a stop in a factory of a faulted engine lets the spawn return", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      let stopped: Promise<void> | undefined;
      const Quit = logged(log, "quit", () => {
        engine.errors.emit(fatal);
        stopped = engine.stop();
      });
      await engine.use(Quit._plugin);
      const events = watch(engine);
      engine.run(() => Quit._plugin.spawn());
      await stopped;
      const others = events.filter((event) => event.code !== fatal.code);
      expect([log, told(others), engine.state]).toEqual([once("quit"), [], "faulted"]);
    }));

  it("a faulted stop ends the actors", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Child = logged(log, "child");
      const Held = logged(log, "held");
      const Parent = logged(log, "parent", () => {
        useChildren().add(Child);
        useActor(Held).spawn();
        usePrefab(prefab).spawn();
      });
      const Broken = logged(log, "broken", () =>
        onCleanup(() => {
          throw boom;
        }),
      );
      for (const actor of [Child, Held, Parent, Broken]) await engine.use(actor._plugin);
      engine.run(() => Parent._plugin.spawn());
      engine.run(() => Broken._plugin.spawn());
      engine.errors.emit({ level: "fatal", code: "TEST:FATAL", message: "down" });
      const events = watch(engine);
      await engine.stop();
      expect([[...log].sort(), told(events), engine.state]).toEqual([
        ["broken", "child", "held", "parent"].flatMap(once).sort(),
        [atStop(boom)],
        "faulted",
      ]);
      expect(events[0]?.source).toBe("actor:broken");
    }));
});

describe("unuse() of an actor plugin", () => {
  it("unuse ends its plugin's actors only", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const service: GwenPlugin = {
        name: "actorStop:early",
        provides: ["actorStop:early"],
        setup(installing): void {
          installing.provide("actorStop:early", { read: () => "up" });
        },
      };
      const Child = logged(log, "child");
      const Other = logged(log, "other");
      const late: EntityId[] = [];
      const Parent = logged(log, "parent", () => {
        const current = useEngine();
        onDestroy(() => void log.push(current.inject("actorStop:early").read()));
        onDestroy(() => void late.push(current.run(() => useActor(Other).spawn())));
        useChildren().add(Child);
      });
      await engine.use(service);
      for (const actor of [Child, Other, Parent]) await engine.use(actor._plugin);
      const events = watch(engine);
      const kept = engine.run(() => Other._plugin.spawn());
      const ids = [0, 1].map(() => engine.run(() => Parent._plugin.spawn()));
      await engine.unuse(Parent._plugin.name);
      const family = [...once("child"), "parent destroy", "up", "parent cleanup"];
      expect([
        log,
        ids.map((id) => engine.isAlive(id)),
        engine.isAlive(kept),
        // Another definition, made while these end: it stays.
        late.map((id) => engine.isAlive(id)),
        told(events),
      ]).toEqual([[...family, ...family], [false, false], true, [true, true], []]);
    }));

  it("unuse of an actor with an empty name keeps the others", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Nameless = logged(log, "");
      const Other = logged(log, "other");
      for (const actor of [Nameless, Other]) await engine.use(actor._plugin);
      engine.run(() => Nameless._plugin.spawn());
      const kept = engine.run(() => Other._plugin.spawn());
      await engine.unuse("");
      expect([log, engine.isAlive(kept)]).toEqual([once(""), true]);
    }));

  it("unuse runs the teardown of a plugin whose actor cleanup throws", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Broken = logged(log, "broken", () =>
        onCleanup(() => {
          throw boom;
        }),
      );
      const wrapped = { ...Broken._plugin, teardown: () => void log.push("teardown") };
      await engine.use(wrapped);
      const events = watch(engine);
      engine.run(() => Broken._plugin.spawn());
      await engine.unuse(wrapped.name);
      expect([log, told(events).map(([code, , , error]) => [code, error])]).toEqual([
        [...once("broken"), "teardown"],
        [["CORE:PLUGIN_RUNTIME_ERROR", boom]],
      ]);
    }));

  it("a held actor is told apart from the plugin of its holder at unuse", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const Holder = await holding(engine, log);
      const events = watch(engine);
      await engine.unuse(Holder._plugin.name);
      const target = { kind: "plugin", id: "holder", name: "holder" };
      expect([log, told(events)]).toEqual([
        ["holder destroy", ...once("held"), "holder cleanup"],
        [
          ["CORE:PLUGIN_RUNTIME_ERROR", undefined, "scope:dispose", boom],
          ["CORE:PLUGIN_RUNTIME_ERROR", target, "teardown", boom2],
        ],
      ]);
    }));

  it("an unuse inside the cut of another leaves both whole", () =>
    withEngine(async (engine) => {
      const log: string[] = [];
      const calls = { made: 0, destroyed: 0 };
      const Loop = defineActor("loop", prefab, () => {
        const current = useEngine();
        calls.made += 1;
        onDestroy(() => {
          calls.destroyed += 1;
          current.run(() => useActor(Loop).spawn());
        });
      });
      const Side = logged(log, "bx");
      const Next = logged(log, "next");
      for (const actor of [Loop, Side, Next]) await engine.use(actor._plugin);
      engine.run(() => Side._plugin.spawn());
      engine.run(() => Loop._plugin.spawn());
      engine.run(() => Loop._plugin.spawn());
      let gone = 0;
      // Eight passes end two actors each. The next destroy is the first of the cut pass.
      engine.hooks.hook("entity:destroy", () => {
        if (++gone === 17) void engine.unuse("bx");
      });
      await engine.unuse("loop");
      const cut = { ...calls };
      // The cut is over: an end of this engine has its callbacks again.
      const next = engine.run(() => Next._plugin.spawn());
      engine.run(() => Next._plugin.despawn(next));
      expect([cut, log]).toEqual([{ made: 18, destroyed: 16 }, [...once("bx"), ...once("next")]]);
    }));

  it("unuse survives a throw and a remake", () => {
    const entries: GwenLogEntry[] = [];
    return withEngine(async (engine) => {
      const calls = { made: 0, destroyed: 0 };
      const Actor = defineActor(prefab, (props: { error?: Error; remake?: boolean }) => {
        const current = useEngine();
        calls.made += 1;
        onDestroy(() => {
          calls.destroyed += 1;
          if (props.remake) current.run(() => useActor(Actor).spawn({ remake: true }));
        });
        onCleanup(() => {
          if (props.error) throw props.error;
        });
      });
      let updates = 0;
      const Phoenix = defineActor(prefab, () => {
        const current = useEngine();
        onUpdate(() => void (updates += 1));
        onDestroy(() => void current.run(() => useActor(Phoenix).spawn()));
      });
      await engine.use(Actor._plugin);
      await engine.use(Phoenix._plugin);
      const events = watch(engine);
      for (const props of [{ error: boom }, { remake: true }, { error: boom2 }, {}]) {
        engine.run(() => Actor._plugin.spawn(props));
      }
      await engine.unuse(Actor._plugin.name);
      // The three that do not remake, then the chain: nine made, the ninth dropped.
      expect([calls, engine.getStats().plugins]).toEqual([
        { made: 12, destroyed: 11 },
        [Phoenix._plugin.name],
      ]);
      // Only the first failure is told. The second cleanup and the cut go to the log.
      expect(
        entries
          .filter((entry) => entry.message === "actor threw during unuse")
          .map((entry) => entry.payload?.error),
      ).toEqual(["Error: boom 2", expect.stringContaining("after 8 end passes")]);
      const target = (name: string) => ({ kind: "plugin", id: name, name });
      expect(told(events)).toEqual([
        ["CORE:PLUGIN_RUNTIME_ERROR", target(Actor._plugin.name), "teardown", boom],
      ]);
      events.length = 0;
      engine.run(() => Phoenix._plugin.spawn());
      await engine.advance(STEP);
      const heard = updates;
      await engine.unuse(Phoenix._plugin.name);
      updates = 0;
      await engine.advance(STEP);
      expect([heard, updates]).toEqual([1, 0]);
      expect([events.map((event) => [event.code, event.target]), events[0]?.message]).toEqual([
        [["CORE:PLUGIN_RUNTIME_ERROR", target(Phoenix._plugin.name)]],
        expect.stringContaining("after 8 end passes"),
      ]);
    }, entries);
  });
});
