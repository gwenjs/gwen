/**
 * @file The frame hooks of a scene factory. While `createInstance` runs a factory it opens a sink here:
 * `onUpdate` and its siblings (`system/runtime/define-system.ts`) hand the sink their hooks instead of
 * hooking at once. The scene runtime hooks them after `onEnter` and unhooks them at `onExit`.
 */

import type { GwenScope } from "../../context/scope.js";

/** The name of a frame phase hook; each handler takes one number (`dt`, or `alpha` for render). */
export type FrameHook =
  | "engine:before-update"
  | "engine:update"
  | "engine:after-update"
  | "engine:render";

/** One frame hook a scene factory asked for. */
export interface FrameRequest {
  readonly name: FrameHook;
  readonly fn: (n: number) => void;
}

/** The frame hooks of a scene factory, collected while it runs. */
export interface FrameSink {
  /** The scene scope the factory runs in: only a call made in it is collected. */
  readonly scope: GwenScope;
  /** Keep a request: the scene runtime hooks it after `onEnter` and unhooks it at `onExit`. */
  add(name: FrameHook, fn: (n: number) => void): void;
}

/** The sink of the scene factory that runs now, or null. */
export let frameSink: FrameSink | null = null;

/** Run `fn` (a scene factory) so that its frame composables are collected in `sink`. */
export function collectFrameHooks<T>(sink: FrameSink, fn: () => T): T {
  const outer = frameSink;
  frameSink = sink;
  try {
    return fn();
  } finally {
    frameSink = outer;
  }
}
