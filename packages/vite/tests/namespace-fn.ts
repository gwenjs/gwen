/**
 * Read a function from a module that may not exist yet, so a test fails on its own assertion
 * ("is a function") and not on an import error.
 */

import { expect } from "vitest";

/** The module `load` imports, or the error the import threw. */
export function loadModule(load: () => Promise<unknown>): Promise<unknown> {
  return load().catch((error: unknown) => error);
}

/** The function `name` of `namespace`; the test fails on this assertion when it is missing. */
export function fnOf(namespace: unknown, name: string): (...args: unknown[]) => unknown {
  const candidate: unknown = Reflect.get(Object(namespace), name);
  expect(typeof candidate, `${name} is exported`).toBe("function");
  return (...args) => Reflect.apply(Object(candidate), undefined, args);
}
