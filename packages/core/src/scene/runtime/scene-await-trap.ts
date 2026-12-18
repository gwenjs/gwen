/**
 * @file Dev only: the trap of a navigation awaited inside the `onEnter` or `onExit` it waits for,
 * and the warning of a request that waits too long behind such a handler. The navigator reaches
 * this file only behind `__GWEN_DEV__`: a production bundle holds none of it (DECISIONS 34).
 */

import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";
import type { requireEngine } from "../../engine/context";

type SceneEngine = ReturnType<typeof requireEngine>;

/** Frames a request may wait behind a handler before the warning. */
const WAIT_FRAMES = 300;

/** What the trap reads: the handlers in flight, and the frames a request has waited behind one. */
export interface TrapState {
  handlers: number;
  waitFrames: number;
}

/** A request, as the trap names it: `replace("X")`, `back()`. */
export interface Asked {
  readonly verb: string;
  readonly name: string;
}

const label = ({ verb, name }: Asked): string =>
  verb === "back" ? "back()" : `${verb}("${name}")`;

/**
 * A promise that rejects when it is awaited and `trap` gives an error. `await` reads `then`, so
 * the check is made when the await starts, not when the promise is made.
 */
class NavPromise<T> extends Promise<T> {
  trap: (() => GwenError | null) | null = null;
  // oxlint-disable-next-line unicorn/no-thenable -- the trap is the point: it answers an await
  override then<A = T, B = never>(
    onFulfilled?: ((value: T) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    const error = this.trap === null ? null : this.trap();
    if (error !== null) return Promise.reject(error).then(onFulfilled, onRejected);
    return super.then(onFulfilled, onRejected);
  }
  static override get [Symbol.species](): PromiseConstructor {
    return Promise;
  }
}

/**
 * The promise of `executor` for the request `asked`. An await of it that starts while a handler is
 * in flight, when it was asked while one was, rejects with `CORE:SCENE_NAV_AWAIT_IN_HANDLER`.
 */
export function trapped<T>(
  executor: (resolve: (value: T) => void, reject: (error: unknown) => void) => void,
  asked: Asked,
  state: TrapState,
  inHandler: boolean,
): Promise<T> {
  const promise = new NavPromise<T>(executor);
  promise.trap = () =>
    inHandler && state.handlers > 0
      ? new GwenError(
          CoreErrorCodes.SCENE_NAV_AWAIT_IN_HANDLER,
          `${label(asked)} was awaited inside onEnter or onExit. It runs after this handler ends: call it without await.`,
          { composable: asked.verb },
        )
      : null;
  return promise;
}

/** Count `run`, the enter or the exit of an instance, as a handler in flight. */
export async function handled(state: TrapState, run: () => Promise<void>): Promise<void> {
  state.handlers += 1;
  try {
    await run();
  } finally {
    state.handlers -= 1;
  }
}

/**
 * At the end of each frame: count the frames `waiting` has waited behind a handler. One warning at
 * the 300th. Allocates nothing per frame.
 */
export function watchWait(engine: SceneEngine, state: TrapState, waiting: Asked | null): void {
  state.waitFrames = waiting !== null && state.handlers > 0 ? state.waitFrames + 1 : 0;
  if (state.waitFrames !== WAIT_FRAMES || waiting === null) return;
  engine.logger.warn(
    `[scene] ${label(waiting)} has waited ${WAIT_FRAMES} frames behind an onEnter or onExit that has not ended. If that handler awaits this navigation, remove the await.`,
  );
}
