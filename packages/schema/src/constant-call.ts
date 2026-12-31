/**
 * The rules of the calls that take constant data, `constantCalls` of a module.
 *
 * Types only. The module reader checks the shape of a rule, and `@gwenjs/vite` runs `check`.
 *
 * @module
 */

import type { GwenError } from "./errors";

/** What a `check` is given to say what is wrong. */
export interface GwenConstantReport {
  /**
   * Stops the build at the value of `path`, with the error of the kit.
   *
   * `path` holds the keys and indexes from the argument to the wrong value. An empty path (`[]`)
   * is the argument itself.
   */
  raise(path: readonly (string | number)[], error: GwenError): never;
}

/** A call of a package that takes constant data, and the function that checks that data. */
export interface GwenConstantCall {
  /** `<namespace>:<rule>` in lower case, as a source transform. `gwen:` is reserved. */
  name: string;
  /** The name exported. */
  call: string;
  /** The import source. */
  from: string;
  /** Position of the argument that holds the data, from 0. */
  argument: number;
  /**
   * Checks the value of the argument. The build runs it, and the dev server.
   *
   * `check` is synchronous: a promise stops the build.
   */
  check?(value: unknown, report: GwenConstantReport): void;
}
