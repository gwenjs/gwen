/** @file Finds the definers of the modules that name a function no package exports. */

import type { GwenDefiner } from "@gwenjs/schema";

export interface DefinerDeps {
  /** The file each `from` is resolved from. */
  readonly importer: string;
  resolve(
    specifier: string,
    importer: string,
  ): Promise<{ readonly id: string; readonly external?: boolean | "absolute" | "relative" } | null>;
}

export interface WrongDefiner {
  readonly definer: GwenDefiner;
  readonly reason: string;
}

export async function findWrongDefiners(
  _definers: readonly GwenDefiner[],
  _deps: DefinerDeps,
): Promise<readonly WrongDefiner[]> {
  return [];
}
