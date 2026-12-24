/** Types of `no-prefab-callers.mjs`: an untyped caller passes what the signatures reject. */
import type { defineActor } from "../../src/actor/runtime/define-actor";

export declare function defineActorWith(...args: unknown[]): ReturnType<typeof defineActor>;
