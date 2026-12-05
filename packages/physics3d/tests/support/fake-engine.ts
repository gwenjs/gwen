import type { GwenEngine } from "@gwenjs/core";

/**
 * A fake engine that lists only the members the code under test reads.
 *
 * `GwenEngine` has dozens of members and a test needs a handful. A literal that lists a few does
 * not compile as `GwenEngine`, so this helper is the one place where a test says "this engine has
 * only these". A member the fake left out reads `undefined`.
 *
 * @param members - The engine members the fake provides.
 * @returns The same object, typed as the engine.
 */
export function fakeEngine<T extends object>(members: T): GwenEngine {
  return members as GwenEngine; // boundary: a fake lists only the engine members its path reads; a member it omits reads undefined
}
