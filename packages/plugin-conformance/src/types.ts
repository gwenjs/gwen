import type { ConformanceCheckId } from "./check-ids.js";
import type { ConformanceErrorCodes } from "./errors.generated.js";

export type { ConformanceCheckId };

/** Code string raised by an implemented conformance check. */
export type ConformanceCode = (typeof ConformanceErrorCodes)[keyof typeof ConformanceErrorCodes];

/** One problem found in a package, with a fix hint. */
export interface ConformanceFinding {
  readonly code: ConformanceCode;
  readonly message: string;
  readonly file?: string;
  readonly line?: number;
  readonly hint: string;
}

/** Checks that ran, then the findings they produced. */
export interface ConformanceReport {
  readonly checks: readonly ConformanceCheckId[];
  readonly findings: readonly ConformanceFinding[];
}

/** Input for {@link checkPluginPackage}. `root` is the package directory. */
export interface CheckPluginPackageOptions {
  readonly root: string;
  /**
   * `plugin` requires `.` and `./module` and also runs `imports`, `augment`, `hooks`,
   * `test-mocks`, `peers`, `side-effects` and `module-types`. `package` does not: it skips those
   * seven.
   * `framework` runs `peers` only: placement for the five packages, and no exact pin.
   * `kit` runs the checks of `plugin`: `gwen.type` is `"kit"`, `imports` accepts the plugins
   * that the kit peers on and refuses another kit, and `kit-entries` reads the built graph.
   */
  readonly profile: "plugin" | "package" | "framework" | "kit";
  /** Rewrite `public-api.snap.json` from the build before the snapshot checks compare it. */
  readonly write?: boolean;
  /** Git ref of the lockfile to compare with; the `lockfile` check runs only when it is set. */
  readonly lockfileBase?: string;
}
