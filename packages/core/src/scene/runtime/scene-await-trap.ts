/**
 * @file Dev only (DECISIONS 34): the trap of a navigation awaited inside the `onEnter` or `onExit`
 * it waits for, and the warning of a request that waits too long behind one. The navigator
 * reaches it behind `__GWEN_DEV__` only: a production bundle holds none of it.
 */

import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";
import type { requireEngine } from "../../engine/context";

type SceneEngine = ReturnType<typeof requireEngine>;

const WAIT_FRAMES = 300;
/** What the trap reads: the handlers in flight, and the frames a request waited behind one. */
export interface TrapState {
  handlers: number;
  waitFrames: number;
}

export interface Asked {
  readonly verb: string;
  readonly name: string;
}

const label = ({ verb, name }: Asked): string =>
  verb === "back" ? "back()" : `${verb}("${name}")`;

/**
 * A promise that rejects when it is awaited and `trap` gives an error. `await` reads `then` in a
 * later microtask; a `then`, `catch` or `finally` called in the same turn as the request is a
 * chain, not an await (`fresh`), and is not trapped.
 */
class NavPromise<T> extends Promise<T> {
  trap: (() => GwenError | null) | null = null;
  fresh = true;
  override then<A = T, B = never>(
    onFulfilled?: ((value: T) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    const error = this.trap === null || this.fresh ? null : this.trap();
    if (error !== null) return Promise.reject(error).then(onFulfilled, onRejected);
    return super.then(onFulfilled, onRejected);
  }
  static override get [Symbol.species](): PromiseConstructor {
    return Promise;
  }
}

/** The promise of `executor`: awaited while a handler is in flight, when asked in one, it rejects. */
export function trapped<T>(
  executor: (resolve: (value: T) => void, reject: (error: unknown) => void) => void,
  asked: Asked,
  state: TrapState,
  inHandler: boolean,
): Promise<T> {
  const promise = new NavPromise<T>(executor);
  queueMicrotask(() => void (promise.fresh = false));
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

export async function handled<T>(state: TrapState, run: () => Promise<T>): Promise<T> {
  state.handlers += 1;
  try {
    return await run();
  } finally {
    state.handlers -= 1;
  }
}

/** At the end of each frame: count the frames `waiting` waited behind a handler; warn at the 300th. */
export function watchWait(engine: SceneEngine, state: TrapState, waiting: Asked | null): void {
  state.waitFrames = waiting !== null && state.handlers > 0 ? state.waitFrames + 1 : 0;
  if (state.waitFrames !== WAIT_FRAMES || waiting === null) return;
  engine.logger.warn(
    `[scene] ${label(waiting)} has waited ${WAIT_FRAMES} frames behind an onEnter or onExit that has not ended. If that handler awaits this navigation, remove the await.`,
  );
}
