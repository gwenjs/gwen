/** The life of a 2D joint: its end, a pool reuse, a hot swap, a gone one. Real WASM. */
import { afterEach, describe, expect, it } from "vitest";

import { onEnable, onReset, useActor, useEntityId, useStates } from "#gwen/actor";
import { defineScene, onEnter } from "#gwen/scene";
import * as testing from "@gwenjs/core/testing";
import { usePhysics2D } from "@gwenjs/physics2d";
import type { EntityId } from "@gwenjs/schema";
import type { UseJointHandle, UseJointOpts } from "../../src/types/joints";
import { disposeWorlds } from "../support/build-world";
import { codeOf, HINGE, openJoints, useBall, WELD, type Joints } from "../support/joint";

afterEach(disposeWorlds);

const weld = (a: EntityId, b: EntityId): UseJointOpts => ({ ...WELD, bodyA: a, bodyB: b });

/** What each weight did over 40 frames: `held` at the height of the holders, 0, or `fell`. */
async function after(w: Joints, ...weights: EntityId[]): Promise<("held" | "fell")[]> {
  await w.advance(40);
  return weights.map((weight) => (Math.abs(w.y(weight)) < 0.2 ? "held" : "fell"));
}

async function hung(holderBody: "composable" | "service" = "composable") {
  const w = await openJoints();
  const holders = await w.pooled(
    w.define(() => {
      if (holderBody === "composable") return void useBall("still");
      usePhysics2D().addRigidBody(useEntityId(), "fixed", 0, 0);
    }),
  );
  const weights = await w.pooled(w.define(() => void useBall("dynamic")));
  return { w, holders, holder: holders.acquire(), weight: weights.acquire({ at: [2, 0] }) };
}

type Pool = Awaited<ReturnType<Joints["pooled"]>>;
async function reuse(w: Joints, pool: Pool, id: EntityId, between?: () => void) {
  pool.release(id);
  await w.advance(1);
  between?.();
  pool.acquire({ at: [2, 0] });
}

describe("the life of a 2D joint", () => {
  it("goes with a body or actor", async () => {
    const bodies = [
      ["destroy", "composable"],
      ["release", "composable"],
      ["release", "service"],
    ] as const;
    const ends = (["a", "b", "declarer"] as const).flatMap((who) =>
      bodies.map(([end, body]) => [end, who, body] as const),
    );
    for (const [end, who, body] of ends) {
      const { w, holders, holder, weight } = await hung(body);
      let joint: UseJointHandle | undefined;
      const declarers = await w.pooled(
        w.define(() => {
          const swapped = { bodyA: weight, bodyB: holder, anchorA: { x: -2 } };
          joint = w.useJoint(who === "b" ? { type: "fixed", ...swapped } : weld(holder, weight));
        }),
      );
      const declarer = declarers.acquire();
      const name = `${end} ${who} ${body}`;
      expect(w.physics.hasBody(declarer), name).toBe(false);
      expect(await after(w, weight), name).toEqual(["held"]);
      const gone = who === "declarer" ? declarer : holder;
      if (end === "destroy") w.engine.destroyEntity(gone);
      else (who === "declarer" ? declarers : holders).release(gone);
      expect(await after(w, weight), name).toEqual(["fell"]);
      expect([joint?.id, w.alive()], name).toEqual([0, []]);
      if (end === "release" && who !== "declarer") {
        // The declaring actor alone makes it again.
        holders.acquire();
        await w.advance(2);
        expect(w.alive(), name).toEqual([]);
      }
    }
  });

  it("a joint in a state", async () => {
    const w = await openJoints();
    const holder = await w.ball("still");
    const weight = await w.ball("dynamic", [2, 0]);
    let atCall: number | undefined;
    await w.spawn(() => {
      const enter = () => void (atCall = w.useJoint(weld(holder, weight)).id);
      useStates("a", { a: { enter } });
    });
    // 0 is "no joint".
    expect([atCall === 0, await after(w, weight)]).toEqual([false, ["held"]]);
  });

  it("no old joint", async () => {
    const w = await openJoints();
    const holder = await w.ball("still");
    let machine: { go(state: "b" | "c"): void } | undefined;
    const pool = await w.pooled(
      w.define(() => {
        const self = useEntityId();
        useBall("dynamic");
        const enter = () => void w.useJoint(weld(holder, self));
        machine = useStates("a", { a: {}, b: { enter }, c: { enter } });
      }),
    );
    const weight = pool.acquire({ at: [2, 0] });
    machine?.go("b");
    machine?.go("c");
    const made = w.alive().length;
    await reuse(w, pool, weight);
    // The new life is back in `a`, which joins nothing.
    expect([made, await after(w, weight), w.alive()]).toEqual([2, ["fell"], []]);
  });

  it("pool reuse", async () => {
    for (const first of [true, false]) {
      const w = await openJoints();
      const pivot = await w.ball("still");
      let hinge: UseJointHandle | undefined;
      let body: ReturnType<typeof useBall>["body"] | undefined;
      let inReset: (() => void) | undefined;
      const aim = (angle: number) => hinge?.setMotorPosition(angle, 1e5, 1e3);
      const pool = await w.pooled(
        w.define(() => {
          const self = useEntityId();
          const join = () => {
            hinge = w.useJoint({ ...HINGE, bodyA: pivot, bodyB: self });
            aim(0); // A stiff motor holds the weight up.
          };
          if (first) join();
          body = useBall("dynamic").body;
          if (!first) join();
          onReset(() => inReset?.());
        }),
      );
      const weight = pool.acquire({ at: [2, 0] });
      if (hinge === undefined || body === undefined) throw new Error("no joint");
      const firstId = hinge.id;
      expect(await after(w, weight)).toEqual(["held"]);
      await reuse(w, pool, weight);
      expect(await after(w, weight)).toEqual(["held"]);
      expect([hinge.id > firstId, w.alive()]).toEqual([true, [hinge.id]]);
      // `setEnabled` comes back, told to a live joint then between two lives.
      hinge.setEnabled(false);
      await reuse(w, pool, weight);
      expect(await after(w, weight)).toEqual(["fell"]);
      await reuse(w, pool, weight, () => hinge?.setEnabled(true));
      expect(await after(w, weight)).toEqual(["held"]);
      // Told in `onReset`, then after `disable()`: kept for the next life.
      inReset = () => aim(1);
      await reuse(w, pool, weight);
      await w.advance(60);
      expect(Math.atan2(w.y(weight), w.x(weight))).toBeCloseTo(1, 1);
      inReset = undefined;
      body.disable();
      aim(0);
      await reuse(w, pool, weight);
      expect(await after(w, weight)).toEqual(["held"]);
      hinge.dispose();
      await reuse(w, pool, weight);
      expect(await after(w, weight)).toEqual(["fell"]);
      expect([w.alive(), w.logged]).toEqual([[], []]);
    }
    // The other body gone: no joint, no error. Its own reuse may acquire the weight midway: held.
    for (const end of ["destroy", "release", "disable", "onReset", "early onEnable"] as const) {
      const w = await openJoints();
      let other: ReturnType<typeof useBall> | undefined;
      const midway: { run?: () => void } = {};
      const holders = await w.pooled(
        w.define(() => {
          (end === "onReset" ? onReset : onEnable)(() => midway.run?.()); // Before the body.
          other = useBall("still");
        }),
      );
      const holder = holders.acquire();
      const pool = await w.pooled(
        w.define(() => {
          const { id } = useBall("dynamic");
          w.useJoint(weld(holder, id));
        }),
      );
      const weight = pool.acquire({ at: [2, 0] });
      pool.release(weight);
      await w.advance(1);
      if (end === "destroy") w.engine.destroyEntity(holder);
      else if (end === "disable") other?.body.disable();
      else holders.release(holder);
      await w.advance(1);
      const back = end === "onReset" || end === "early onEnable";
      midway.run = () => void pool.acquire({ at: [2, 0] });
      (back ? () => holders.acquire() : midway.run)();
      expect(await after(w, weight), end).toEqual([back ? "held" : "fell"]);
      expect([w.alive().length, w.logged], end).toEqual([back ? 1 : 0, []]);
    }
  });

  it("once gone", async () => {
    const w = await openJoints();
    const holder = await w.ball("still");
    let other: ReturnType<typeof useBall> | undefined;
    const second = await w.spawn(() => void (other = useBall("still")), [10, 0]);
    const weights = [await w.ball("dynamic", [2, 0]), await w.ball("dynamic", [12, 0])] as const;
    const outside = w.join(weld(holder, weights[0]));
    w.join(weld(second, weights[1])); // The calls on `outside` leave this one alone.
    const every = (handle: UseJointHandle) =>
      [
        () => handle.setEnabled(false),
        () => handle.setEnabled(true),
        () => handle.setMotorVelocity(1, 10),
        () => handle.setMotorPosition(1, 10, 1),
        () => handle.setMotorVelocity(Number.NaN, -1),
        () => handle.dispose(),
      ].map(codeOf);
    const silent = Array.from({ length: 6 }, () => "no error");
    outside.setEnabled(false);
    expect(await after(w, ...weights)).toEqual(["fell", "held"]);
    outside.setEnabled(true);
    await w.advance(60);
    expect(await after(w, ...weights)).toEqual(["held", "held"]);
    outside.dispose();
    outside.dispose();
    expect(await after(w, ...weights)).toEqual(["fell", "held"]);
    expect(every(outside)).toEqual(silent);
    expect(await after(w, ...weights)).toEqual(["fell", "held"]);
    other?.body.disable(); // `enable()` does not bring the joint back.
    other?.body.enable();
    expect(await after(w, weights[1])).toEqual(["fell"]);
    const third = await w.ball("dynamic", [22, 0]);
    const base = await w.ball("still", [20, 0]);
    let declared: UseJointHandle | undefined;
    const declarer = await w.spawn(() => void (declared = w.useJoint(weld(base, third))));
    w.engine.destroyEntity(declarer);
    if (declared === undefined) throw new Error("no joint");
    expect(every(declared)).toEqual(silent);
    expect(await after(w, third)).toEqual(["fell"]);
    expect(w.alive()).toEqual([]);
    let remembering: UseJointHandle | undefined;
    const fourth = await w.ball("dynamic", [22, 0]);
    await w.spawn(() => void (remembering = w.useJoint(weld(base, fourth))));
    const last = w.join(weld(base, fourth));
    await w.handle.dispose();
    if (remembering === undefined) throw new Error("no joint");
    expect([every(remembering), every(last)]).toEqual([silent, silent]);
  });

  it.runIf(__GWEN_DEV__)("hot swap, live or dormant", async () => {
    for (const state of ["live", "released"] as const) {
      const w = await openJoints();
      const holder = await w.ball("still");
      const version = () =>
        w.define(() => {
          const { id } = useBall("dynamic");
          w.useJoint(weld(holder, id));
        }, "Swapped");
      const [old, next] = [version(), version()];
      const pool = await w.pooled(old);
      const weight = pool.acquire({ at: [2, 0] });
      await w.advance(2);
      if (state === "released") pool.release(weight);
      await w.advance(1);
      const report = await testing.hotReplaceActor(old, next);
      expect([report, w.logged], state).toEqual([
        { status: "applied", kind: "actor", name: "Swapped", count: 1 },
        [],
      ]);
      if (state === "released") {
        expect(w.alive(), state).toEqual([]);
        pool.acquire({ at: [2, 0] });
      }
      expect(await after(w, weight), state).toEqual(["held"]);
      expect(w.alive(), state).toHaveLength(1);
    }
    // Asleep with its `keepAlive` scene, with `useJoint` before then after the body.
    for (const first of [true, false]) {
      const w = await openJoints();
      const holder = await w.ball("still");
      const version = () =>
        w.define(() => {
          const self = useEntityId();
          if (first) w.useJoint(weld(holder, self));
          useBall("dynamic");
          if (!first) w.useJoint(weld(holder, self));
        }, "Asleep");
      const [old, next] = [version(), version()];
      await w.engine.use(old._plugin);
      let weight: EntityId | undefined;
      const Kept = defineScene(
        "Kept",
        () => {
          const actors = useActor(old);
          onEnter((_params, { fresh }) => {
            if (fresh) weight = actors.spawn({ at: [2, 0] });
          });
        },
        { keepAlive: true },
      );
      const Side = defineScene("Side", () => {});
      const scenesOf = [Kept, Side];
      await testing.startScenes(
        w.engine,
        (all) => scenesOf.forEach((s) => all.register(s)),
        "Kept",
      );
      await w.advance(2);
      const scenes = w.engine.inject("scenes");
      await w.engine.run(() => scenes.push("Side"));
      const report = await testing.hotReplaceActor(old, next);
      await w.advance(1);
      expect([report.status, w.alive(), w.logged]).toEqual(["applied", [], []]);
      await w.engine.run(() => scenes.back());
      if (weight === undefined) throw new Error("the scene spawned no actor");
      expect(await after(w, weight)).toEqual(["held"]);
      expect([w.alive().length, w.logged]).toEqual([1, []]);
    }
  });
});
