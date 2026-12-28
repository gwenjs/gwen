import nodeModule from "node:module";
import { contractStandInUrl } from "../contract-entries.js";
import { engineEntryTarget, isEngineEntryId } from "../engine-entries.js";
import { runtimeFinding } from "./spec.js";
import type { ConformanceFinding } from "../types.js";

/** Key on `globalThis` that marks the hook as registered in this process. */
const GUARD_KEY = Symbol.for("@gwenjs/plugin-conformance/engine-entry-hook");

/**
 * Register once per process the hook that lets Node `import()` a built file that keeps `#gwen/<x>`.
 * Reads `registerHooks` at call time off the default export, so an absent API is reported and
 * the guard is only read after that test.
 * Returns the finding to report, or `undefined` when the hook is in place.
 */
export function ensureEngineEntryHook(): ConformanceFinding | undefined {
  const register: unknown = nodeModule.registerHooks;
  if (typeof register !== "function") {
    return runtimeFinding(
      "module.registerHooks is not available (needs Node 22.15 or newer), so a built file that imports #gwen/<x> cannot be loaded",
      "Run the conformance suite on Node 22.15 or newer.",
    );
  }
  if (GUARD_KEY in globalThis) return undefined;
  // Resolve `#gwen/<x>` to the target of its row, from the importing file, and a contract entry
  // to its stand-in. Any other id without a row goes to Node, which rejects it and names it.
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      const standIn = contractStandInUrl(specifier);
      if (standIn !== undefined) return { url: standIn, format: "module", shortCircuit: true };
      const target = isEngineEntryId(specifier) ? engineEntryTarget(specifier) : undefined;
      return nextResolve(target ?? specifier, context);
    },
  });
  Object.defineProperty(globalThis, GUARD_KEY, {
    value: true,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  return undefined;
}
