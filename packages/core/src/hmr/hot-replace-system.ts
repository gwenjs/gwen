import { CoreErrorCodes } from "../errors.generated.js";
import { isolateTarget } from "../context/error-isolation.js";
import type { DiscoverablePlugin } from "../system/runtime/define-system";
import { isLive, settle } from "./frame.js";
import { controlOf, recordOf } from "./installs.js";
import type { RetiredSystem, SystemInstall } from "../system/runtime/dev-seam.js";
import type { GwenHotReport } from "./types.js";

import type {
  GwenEngineInstanceFacet,
  GwenEngineHooksFacet,
  GwenEngineStatsFacet,
} from "../engine/types/engine.js";

type EngineParts12 = GwenEngineInstanceFacet & GwenEngineHooksFacet & GwenEngineStatsFacet;

function applied(name: string, count: number, failed = 0): GwenHotReport {
  return { status: "applied", kind: "system", name, count, ...(failed > 0 ? { failed } : {}) };
}

/**
 * Run the body of `replacement` in place of the retired body of one install.
 * @returns true when the new setup ran to the end.
 */
export function rebuildInstall<Args extends unknown[]>(
  install: SystemInstall<Args>,
  retired: RetiredSystem,
  replacement: DiscoverablePlugin,
  name: string,
): boolean {
  const control = controlOf(replacement);
  if (control === undefined) return false;
  const { engine } = install;
  const result = engine.run(() => control.rebuild(retired, install.root));
  install.root.redirect(replacement);
  if (result.ok) return true;
  // The scope is already disposed: isolating now keeps the entry for `engine.isolated()`.
  isolateTarget(engine, result.target);
  const detail = result.error instanceof Error ? result.error.message : String(result.error);
  engine.errors.emit({
    level: "error",
    code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: `[${name}] setup threw: ${detail}`,
    source: name,
    error: result.error,
    target: result.target,
    context: { phase: "setup" },
  });
  return false;
}

/**
 * Run `next`'s body in place of the old body of one install.
 * @returns true when the new setup ran to the end, false when it threw, undefined when `next`
 *   made no system to run.
 */
function swapInstall<Args extends unknown[]>(
  install: SystemInstall<Args>,
  next: (...args: Args) => DiscoverablePlugin,
  name: string,
): boolean | undefined {
  const replacement = next(...install.args);
  if (controlOf(replacement) === undefined) return undefined;
  return rebuildInstall(install, install.control.retire(), replacement, name);
}

/**
 * Replace the body of a system on every engine that installed it, in place.
 *
 * The new body takes the old install's place: its handlers keep their position inside every
 * phase the old body used, the pause flags carry over, and the old isolation entry is dropped.
 * A phase the old body did not use runs last. Closure state is not kept. Entities are untouched.
 * A swap asked during a frame applies after that frame.
 *
 * Installed or not, `prev` runs the setup of `next` from now on: a scene that no save ran again
 * installs the new code at its next visit, and so does a plugin made before the swap.
 *
 * A body whose setup throws stays isolated, emits `CORE:PLUGIN_RUNTIME_ERROR` and counts in
 * `failed`.
 * An `onCleanup` of the old body, or of the scope a throwing setup leaves, that throws does not
 * stop the swap: it is emitted once with the hook `hot-replace`, source `system:<name>`.
 * Another definition name, a definition nothing installed and a production build apply with
 * count 0.
 *
 * @param prev - The factory `defineSystem` returned before the edit.
 * @param next - The factory `defineSystem` returned after the edit, with the same name.
 * @returns `applied` with the installs now running `next` and those that failed, or `reload` when
 *   an engine is not `idle` or `running`.
 * @internal
 */
export async function hotReplaceSystem<Args extends unknown[]>(
  prev: (...args: Args) => DiscoverablePlugin,
  next: (...args: Args) => DiscoverablePlugin,
): Promise<GwenHotReport> {
  const name = prev.name;
  const record = recordOf(prev);
  const saved = recordOf(next);
  if (record === undefined || saved === undefined || next.name !== name) return applied(name, 0);
  const early = record.saveAs(saved);
  if (record.installs.size === 0) return applied(name, 0);

  const engines: EngineParts12[] = [];
  for (const install of record.installs) {
    if (!engines.includes(install.engine)) engines.push(install.engine);
  }
  const reload = (): GwenHotReport => ({
    status: "reload",
    kind: "system",
    name,
    reason: "engine-not-running",
  });
  if (!engines.every(isLive)) return reload();

  let count = 0;
  let failed = 0;
  for (const engine of engines) {
    // A stop can land while the frame ends.
    if (!(await settle(engine))) return reload();
    for (const install of Array.from(record.installs)) {
      if (install.engine !== engine || early.has(install)) continue;
      const ran = swapInstall(install, next, name);
      if (ran === true) count++;
      else if (ran === false) failed++;
    }
  }
  return applied(name, count, failed);
}
