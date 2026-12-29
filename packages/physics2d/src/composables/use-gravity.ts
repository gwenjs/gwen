/** @file useGravity() — the gravity of a 2D world, for as long as a scene is entered. */
import { GwenContextError, GwenContextErrorCodes } from "@gwenjs/kit";
import { GwenError } from "@gwenjs/schema";
import { onCleanup } from "#gwen/core";
import { onEnter } from "#gwen/scene";

import { usePhysics2D } from "../composables";
import { Physics2DErrorCodes } from "../errors";
import type { BodySeam } from "../internal/body-owner.js";
import { seamOf } from "./cast-ray";

/** A gravity, in world units per second squared. An axis left out is the one of the config. */
export interface GravityOptions {
  /** Along X. */
  readonly x?: number;
  /** Along Y. */
  readonly y?: number;
}

/** Handle returned by {@link useGravity}. */
export interface UseGravityHandle {
  /**
   * Gives a whole new value: an axis left out is the one of the config, not the one of before.
   * The world has it at once while this call holds its gravity. Before the entry, while the scene
   * sleeps or while another call is on top, it is kept for later. After the scene or the plugin is
   * gone, it does nothing.
   * @throws {GwenError} `PHYSICS2D:INVALID_GRAVITY` for a refused number: nothing changes.
   */
  set(options?: GravityOptions): void;
}

type Gravity = { x: number; y: number };

/** For each world, the gravity of each entry that holds one, the last entered at the end. */
const worlds = /* @__PURE__ */ new WeakMap<BodySeam, Gravity[]>();

/** Checked here, not by the world: a covered scene sends nothing to it. */
function check(options: GravityOptions): void {
  for (const axis of ["x", "y"] as const) {
    const value = options[axis];
    if (value !== undefined && !Number.isFinite(Math.fround(value))) {
      throw new GwenError(
        Physics2DErrorCodes.INVALID_GRAVITY,
        `useGravity: gravity.${axis} must be a finite number, got ${value}.`,
      );
    }
  }
}

/**
 * Sets the gravity of the world from the `onEnter` of the scene to the end of the entry, then
 * gives it back. A scene kept asleep gives it back too, and takes it again at its wake. With
 * several scenes, the one entered last wins; with none left, the world has `gravity` of the config.
 *
 * Call it in a `defineScene()` factory.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_SCENE_CONTEXT` outside a scene factory.
 * @throws {GwenError} `PHYSICS2D:INVALID_GRAVITY` for a refused number.
 *
 * @example
 * ```typescript
 * defineScene("moon", () => {
 *   const gravity = useGravity({ y: 80 });
 *   // later, in the same scene:
 *   gravity.set({ y: -80 });
 * })
 * ```
 */
export function useGravity(options: GravityOptions = {}): UseGravityHandle {
  let enter = (): void => {};
  // First: outside a scene factory, no engine is asked for.
  try {
    onEnter(() => enter());
  } catch {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "useGravity");
  }
  const physics = usePhysics2D();
  const seam = seamOf(physics);
  const { st, surface, cfg } = seam;
  const mine: Gravity = { x: 0, y: 0 };
  const keep = (next: GravityOptions): void => {
    check(next);
    mine.x = next.x ?? cfg.gravity.x;
    mine.y = next.y ?? cfg.gravity.y;
  };
  keep(options);

  const held = worlds.get(seam) ?? [];
  worlds.set(seam, held);
  /** The world gets the gravity on top, else the one of the config. Nothing once unused. */
  const apply = (): void => {
    if (st.physicsService !== physics) return;
    const top = held[held.length - 1] ?? cfg.gravity;
    surface.exports.physics_set_gravity(top.x, top.y);
  };
  enter = () => {
    // Registered first: an entry that throws here leaves no holder behind.
    onCleanup(() => {
      held.splice(held.indexOf(mine), 1);
      apply();
    });
    held.push(mine);
    apply();
  };

  return {
    set(next = {}) {
      keep(next);
      if (held[held.length - 1] === mine) apply();
    },
  };
}
