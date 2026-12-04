/**
 * Stub of the red commit: provides a cache root and never removes it.
 * The next commit removes the root in the teardown.
 */

import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    viteCacheRoot: string;
  }
}

export default function setup(project: Pick<TestProject, "provide">): () => void {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "gwen-vite-cache-"));
  project.provide("viteCacheRoot", root);
  return () => undefined;
}
