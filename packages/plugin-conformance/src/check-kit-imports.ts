/** What the import rules know of kits: what a kit may import, and that no one imports a kit. */
import { gwenType } from "./check-manifest.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import {
  FRAMEWORK_FORBIDDEN_IMPORTS,
  FRAMEWORK_TEST_BUILD_IMPORTS,
} from "./framework-entries.generated.js";
import { FRAMEWORK_PACKAGES } from "./framework-packages.js";
import { hasEntry } from "./installed-package.js";
import type { InstalledPackage } from "./installed-package.js";
import type { ImportSite } from "./import-sources.js";
import { isRecord } from "./json.js";
import type { SourceFile } from "./source-files.js";
import type { ConformanceFinding } from "./types.js";

/** The forbidden packages that no test builds with: the physics plugins. A kit imports them. */
const PHYSICS: ReadonlySet<string> = new Set(
  FRAMEWORK_FORBIDDEN_IMPORTS.filter((pkg) => !FRAMEWORK_TEST_BUILD_IMPORTS.includes(pkg)),
);

/** Never a kit, whatever its installed manifest says: `@gwenjs/kit` once had `gwen.type` `"kit"`. */
const FRAMEWORK: ReadonlySet<string> = new Set([
  ...FRAMEWORK_PACKAGES,
  ...FRAMEWORK_FORBIDDEN_IMPORTS,
  "@gwenjs/plugin-conformance",
]);

export function foreignPlugin(file: SourceFile, site: ImportSite, why: string): ConformanceFinding {
  return {
    code: ConformanceErrorCodes.IMPORT_FOREIGN_PLUGIN,
    message: `"${site.specifier}" ${why}`,
    hint: "Do not import another plugin. Share state through a service, or through a framework package.",
    file: file.relative,
    line: site.line,
  };
}

export function isInternalSegment(segment: string): boolean {
  return segment === "internal" || segment === "wasm";
}

/** True when a plugin manifest says so: it peers on or depends on `@gwenjs/core`, or `gwen.type`. */
export function isPluginManifest(manifest: unknown): boolean {
  if (!isRecord(manifest)) return false;
  return (
    gwenType(manifest) === "plugin" ||
    [manifest.peerDependencies, manifest.dependencies].some(
      (section) => isRecord(section) && Object.hasOwn(section, "@gwenjs/core"),
    )
  );
}

function isKit(pkg: string, manifest: unknown): boolean {
  return !FRAMEWORK.has(pkg) && gwenType(manifest) === "kit";
}

/** A plugin, for a kit: physics, an official plugin, a listed base, or a plugin manifest. */
function isKitDependency(pkg: string, manifest: unknown, listed: boolean): boolean {
  if (FRAMEWORK.has(pkg)) return PHYSICS.has(pkg);
  return listed || pkg.startsWith("@gwenjs/") || isPluginManifest(manifest);
}

/** How profile `kit` reads an import, first match. `other`: neither a plugin nor a kit. */
export function readKitImport(
  pkg: string,
  rest: readonly string[],
  installed: InstalledPackage,
  listed: boolean,
): "other" | "internal" | "dist" | "kit" | "not-entry" | "entry" {
  const manifest = installed.kind === "found" ? installed.manifest : undefined;
  const kit = isKit(pkg, manifest);
  if (!kit && !isKitDependency(pkg, manifest, listed)) return "other";
  if (rest.some(isInternalSegment)) return "internal";
  if (rest.includes("dist")) return "dist";
  if (kit) return "kit";
  return installed.kind === "found" && hasEntry(manifest, rest) ? "entry" : "not-entry";
}

/** Whether profile `plugin` refuses `pkg` as a kit, past what its other rules already report. */
export function refusesKit(
  pkg: string,
  rest: readonly string[],
  installed: InstalledPackage,
  listed: boolean,
): boolean {
  const manifest = installed.kind === "found" ? installed.manifest : undefined;
  if (!isKit(pkg, manifest)) return false;
  if (listed) return !rest.some((segment) => isInternalSegment(segment) || segment === "dist");
  return !pkg.startsWith("@gwenjs/") && !isPluginManifest(manifest);
}
