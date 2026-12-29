import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";

/** A package name that is safe to use as a path under `node_modules`. */
export const PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;

/** A temp project that imports the package as a consumer does: by its name. */
export interface Probe {
  /** Real path of the temp directory, where the consumer files are written. */
  readonly dir: string;
  /** Real path of the package root. */
  readonly root: string;
  /** The name the consumer files import. */
  readonly name: string;
}

/** Make `name` resolve to `target` from the files of the probe. */
export async function linkPackage(probe: Probe, name: string, target: string): Promise<void> {
  const link = path.join(probe.dir, "node_modules", name);
  await mkdir(path.dirname(link), { recursive: true });
  await symlink(target, link, "junction");
}

/** Run `body` in a probe of the package, then remove the probe. Nothing is written in the package. */
export async function withProbe<T>(
  context: PackageContext,
  body: (probe: Probe) => Promise<T>,
): Promise<T> {
  const declared = isRecord(context.manifest) ? context.manifest.name : undefined;
  const scratch = await mkdtemp(path.join(tmpdir(), "gwen-conformance-probe-"));
  try {
    const probe: Probe = {
      dir: await realpath(scratch),
      root: await realpath(context.root),
      name:
        typeof declared === "string" && PACKAGE_NAME.test(declared) ? declared : "unnamed-package",
    };
    await linkPackage(probe, probe.name, probe.root);
    return await body(probe);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
