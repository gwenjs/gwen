import { checkAttw, packPackage } from "./check-attw.js";
import { checkAugment } from "./check-augment.js";
import { checkCompiled } from "./check-compiled.js";
import { checkErrorPrefix } from "./check-error-prefix.js";
import { CONFORMANCE_CHECK_IDS } from "./check-ids.js";
import { checkExports } from "./check-exports.js";
import { checkFreeNames } from "./check-free-names.js";
import { checkHooks } from "./check-hooks.js";
import { checkImports } from "./check-imports.js";
import { checkKitEntries } from "./check-kit-entries.js";
import { checkKitNames } from "./check-kit-names.js";
import { checkLockfile } from "./check-lockfile.js";
import { checkManifest } from "./check-manifest.js";
import { checkModuleTypes } from "./check-module-types.js";
import { checkPeers } from "./check-peers.js";
import { checkPublint } from "./check-publint.js";
import { checkReadme } from "./check-readme.js";
import { checkSideEffects } from "./check-side-effects.js";
import { checkTestMocks } from "./check-test-mocks.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { packageReadFinding } from "./manifest-finding.js";
import type { PackageContext } from "./package-context.js";
import { readPackageJson } from "./read-package.js";
import { snapshotFindings } from "./snapshot.js";
import { compareFindings } from "./sort-findings.js";
import type {
  CheckPluginPackageOptions,
  ConformanceCheckId,
  ConformanceFinding,
  ConformanceReport,
} from "./types.js";

type FindingsById = Partial<Record<ConformanceCheckId, readonly ConformanceFinding[] | undefined>>;

function isProfile(profile: string): profile is CheckPluginPackageOptions["profile"] {
  return (
    profile === "plugin" || profile === "package" || profile === "framework" || profile === "kit"
  );
}

function invalidProfileReport(profile: string): ConformanceReport {
  return {
    checks: [],
    findings: [
      {
        code: ConformanceErrorCodes.INVALID_SPEC,
        message: `profile ${JSON.stringify(profile)} is not valid. Allowed values: "plugin", "package", "framework", "kit"`,
        hint: 'Pass profile "plugin", "package", "framework", or "kit".',
      },
    ],
  };
}

/**
 * The checks only profiles `plugin` and `kit` run: what a plugin imports, augments, emits, throws, mocks and
 * declares. `error-prefix` is `undefined`, so absent from the report, without `gwen.errorPrefix`.
 * `side-effects`, `module-types`, `kit-entries`, `compiled` and `free-names` read the build, so
 * they are `undefined` when `exports` has a finding. Only profile `kit` runs `kit-entries` and
 * `kit-names`.
 */
async function checkPluginRules(
  context: PackageContext,
  exportsCheck: Promise<readonly ConformanceFinding[]>,
): Promise<FindingsById> {
  const onBuild = async (check: typeof checkSideEffects) =>
    (await exportsCheck).length === 0 ? check(context) : undefined;
  const [imports, augment, hooks, errorPrefix, testMocks, peers, ...built] = await Promise.all([
    checkImports(context),
    checkAugment(context),
    checkHooks(context),
    checkErrorPrefix(context),
    checkTestMocks(context),
    checkPeers(context),
    onBuild(checkSideEffects),
    onBuild(checkModuleTypes),
    context.profile === "kit" ? onBuild(checkKitEntries) : undefined,
    context.profile === "kit" ? checkKitNames(context) : undefined,
    onBuild(checkCompiled),
    onBuild(checkFreeNames),
  ]);
  const [sideEffects, moduleTypes, kitEntries, kitNames, compiled, freeNames] = built;
  return {
    imports,
    augment,
    hooks,
    "error-prefix": errorPrefix,
    "test-mocks": testMocks,
    peers,
    "side-effects": sideEffects,
    "module-types": moduleTypes,
    "kit-entries": kitEntries,
    "kit-names": kitNames,
    compiled,
    "free-names": freeNames,
  };
}

/**
 * Run the implemented checks for the package at `opts.root`.
 * `package.json` is read once. The `exports` and `manifest` checks always run. Profile `plugin`
 * also runs `imports`, `augment`, `hooks`, `test-mocks` and `peers`: the rules about what a plugin
 * imports, augments, emits, mocks and declares, and `error-prefix` when `gwen.errorPrefix` is set.
 * It runs `side-effects`, `module-types`, `compiled` and `free-names` on the build when `exports`
 * has no finding, and profile `kit` also `kit-entries`, and always `kit-names`.
 * Profile `package` runs only the checks of what the package ships and skips those, so a package that legitimately imports `@gwenjs/app` or
 * `@gwenjs/vite`, or keeps `@gwenjs/*` in `dependencies`, is not a finding.
 * The snapshot, publint, attw and readme checks run only when `exports` has no finding. With
 * `write`, the snapshot is rewritten from the build before it is compared. When `package.json`
 * is missing or not JSON, only the manifest check is reported.
 * The `lockfile` check runs only when `lockfileBase` is given.
 * An unknown `profile` (from a JS caller) is one `INVALID_SPEC` finding, not a throw. A `src` file
 * that cannot be read (any error but a missing file) rejects with that error: a silent pass would
 * hide a violation.
 */
export async function checkPluginPackage(
  opts: CheckPluginPackageOptions,
): Promise<ConformanceReport> {
  if (!isProfile(opts.profile)) return invalidProfileReport(String(opts.profile));
  const loaded = await readPackageJson(opts.root);
  if (!loaded.ok) {
    return { checks: ["manifest"], findings: [packageReadFinding(loaded.reason)] };
  }
  const context: PackageContext = {
    root: opts.root,
    profile: opts.profile,
    text: loaded.text,
    manifest: loaded.manifest,
  };
  if (opts.profile === "framework") {
    const peers = await checkPeers(context);
    return { checks: ["peers"], findings: [...peers].sort(compareFindings) };
  }
  const pluginRules = opts.profile !== "package";
  const exportsCheck = checkExports(context);
  const [exportsFindings, manifestFindings, rules] = await Promise.all([
    exportsCheck,
    checkManifest(context),
    pluginRules ? checkPluginRules(context, exportsCheck) : undefined,
  ]);
  const byId: FindingsById = { exports: exportsFindings, manifest: manifestFindings, ...rules };
  if (opts.lockfileBase !== undefined) {
    byId.lockfile = await checkLockfile(opts.root, opts.lockfileBase);
  }
  // A missing target already is an `exports` finding; the artifact checks would repeat it.
  if (exportsFindings.length === 0) {
    const snapshot = await snapshotFindings(context, opts.write === true);
    const packing = packPackage(context);
    const [publintFindings, attwFindings, readmeFindings] = await Promise.all([
      checkPublint(context, packing),
      checkAttw(context, packing),
      checkReadme(context),
    ]);
    byId["snapshot-values"] = snapshot.values;
    byId["snapshot-types"] = snapshot.types;
    byId.publint = publintFindings;
    byId.attw = attwFindings;
    byId.readme = readmeFindings;
  }
  const checks = CONFORMANCE_CHECK_IDS.filter((id) => byId[id] !== undefined);
  const findings = checks.flatMap((id) => byId[id] ?? []).sort(compareFindings);
  return { checks, findings };
}
