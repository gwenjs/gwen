/**
 * Vitest globalSetup: one cache root per project of the run (dev, prod), given to the tests as
 * `inject("viteCacheRoot")`. The teardown runs when every worker has ended: Vite's optimizer keeps
 * writing after `server.close()` returns, so a per-test removal would leave folders behind.
 */

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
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
  return () => rmSync(root, { recursive: true, force: true });
}
