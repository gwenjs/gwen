/**
 * @file Swap one local plugin in place on one engine. Dev only.
 *
 * Waits for the frame in flight. Saves `hot` state of this plugin and of every plugin that
 * names it, before any teardown. Retires the system and actor readers of their services,
 * tears those plugins down last installed first, then installs the next plugin and the same
 * plugins again. Restores each saved state after that plugin's own install, before those
 * readers are built again. The report is named `prevName`.
 * `reload` with `plugin-in-use` removes nothing: a plugin that does not name this one
 * requires one of those services, or a scene or a plugin outside this one and the plugins
 * that name it read one (`<type> <name> reads <key>`), or the name changed. A rejected
 * reinstall reloads with
 * `extension-api-mismatch` or `plugin-swap-failed`. An applied swap sets `detail` to
 * `hot state not restored` when save or restore threw.
 *
 * @module
 */

import { GwenError } from "@gwenjs/schema";
import { saveBuild } from "../engine/builds.js";
import { CoreErrorCodes } from "../errors.generated.js";
import { GwenPluginDependencyError } from "../core/error-classes/plugin.js";
import type { GwenPlugin } from "../engine/engine-types.js";
import { isLive, settle } from "./frame.js";
import { type CascadePlan, planCascade } from "./plugin-cascade.js";
import { pluginHostOf } from "./plugin-host.js";
import { markSwap } from "./plugin-swap.js";
import { retireReaders, unsupportedReaders } from "./readers.js";
import type { GwenHotReloadReason, GwenHotReport } from "./types.js";

import type { ScopeEngine } from "../context/scope.js";

function applied(name: string, count: number, detail?: string, failed?: number): GwenHotReport {
  return {
    status: "applied",
    kind: "plugin",
    name,
    count,
    ...(failed === undefined ? {} : { failed }),
    ...(detail === undefined ? {} : { detail }),
  };
}

function reload(name: string, reason: GwenHotReloadReason, detail?: string): GwenHotReport {
  if (detail === undefined) return { status: "reload", kind: "plugin", name, reason };
  return { status: "reload", kind: "plugin", name, reason, detail };
}

function isPluginInUse(error: unknown): error is GwenPluginDependencyError {
  return error instanceof GwenPluginDependencyError && error.code === CoreErrorCodes.PLUGIN_IN_USE;
}

/**
 * A throwing `setup` already published `CORE:PLUGIN_SETUP_ERROR` (`reportSetupError`).
 * Any other rejection of `use` publishes nothing: this emits one runtime error for it.
 */
function reportRejectedSetup(engine: ScopeEngine, name: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  engine.errors.emit({
    level: "error",
    code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: `[${name}] install rejected: ${detail}`,
    source: name,
    error,
    context: { phase: "setup" },
  });
}

/** A throwing `hot.save` or `hot.restore`: one runtime error naming the plugin, the swap goes on. */
function reportHotFailure(
  engine: ScopeEngine,
  name: string,
  half: "save" | "restore",
  error: unknown,
): void {
  const detail = error instanceof Error ? error.message : String(error);
  engine.errors.emit({
    level: "error",
    code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: `[${name}] hot.${half} threw: ${detail}`,
    source: name,
    error,
    target: { kind: "plugin", id: name, name },
    context: { phase: half === "save" ? "teardown" : "setup" },
  });
}

/**
 * Tear `prevName` down, then install `next` last on `engine`.
 *
 * Plugins that name `prevName` in `requires.plugins` are removed and installed again
 * around that swap. `hot.save` runs on the previous plugin and on each plugin that names
 * it, before any teardown. `hot.restore` of the next plugin runs after it is installed.
 * `hot.restore` of each plugin that names it runs right after that plugin's own install,
 * before the next one, and before system and actor readers are built again. A throwing
 * cleanup while retiring a reader is reported on that reader; the swap still applies
 * and the readers already retired are built again.
 * `count` is 1 when this call installs `next`, including when `prevName` was absent.
 * A failed `use(next)` reports `applied` with `count` 0 and `failed` 1 when no such plugin is
 * waiting, and `reload` with `plugin-swap-failed` when one is. When `next.name` is already
 * installed after the teardown and no such plugin is waiting, that plugin is left as it
 * is, nothing is emitted, and `count` is 0. `prevName` is still removed when it was
 * installed. `detail` on an applied report is `hot state not restored` when save or
 * restore threw.
 * @returns The swap report. `name` is `prevName`.
 */
export async function hotReplacePlugin(
  engine: ScopeEngine,
  prevName: string,
  next: GwenPlugin,
): Promise<GwenHotReport> {
  if (!isLive(engine)) return reload(prevName, "engine-not-running");
  if (!(await settle(engine))) return reload(prevName, "engine-not-running");
  const host = pluginHostOf(engine);
  const prev = host?.named(prevName);
  const plan: CascadePlan =
    prev === undefined || host === undefined
      ? { members: [], blockers: [] }
      : planCascade(engine, host, prevName);
  const members = plan.members;
  if (plan.blockers.length > 0) {
    return reload(prevName, "plugin-in-use", plan.blockers.join(", "));
  }
  // A member names `prevName`: it cannot be installed again under another name.
  if (members.length > 0 && next.name !== prevName) {
    return reload(prevName, "plugin-in-use", members.map((member) => member.name).join(", "));
  }
  const own = new Set([prevName, ...members.map((member) => member.name)]);
  const ownedKeys = [...own].flatMap((name) => host?.ownedKeys(name) ?? []);
  const stuck = unsupportedReaders(engine, ownedKeys, own);
  if (stuck.length > 0) return reload(prevName, "plugin-in-use", stuck.join(", "));
  // What the setups of these plugins built is replaced by the ones that run below.
  if (__GWEN_DEV__) for (const name of own) saveBuild(engine, `plugin:${name}`);
  const done = markSwap(engine, [...own, next.name]);
  let setupReported = false;
  const stopWatch = engine.errors.on((event) => {
    if (event.code === CoreErrorCodes.PLUGIN_SETUP_ERROR) setupReported = true;
  });
  let hotLost = false;
  const saved = new Map<string, { readonly state: unknown }>();
  let installedNext = false;
  let failed: number | undefined;
  let readers: ReturnType<typeof retireReaders> = { rebuild: () => 0 };
  // The plugin list decides `unuse`. The host is absent in a production build.
  const installed = engine.getStats().plugins.includes(prevName);
  try {
    for (const plugin of prev === undefined ? [] : [prev, ...members]) {
      if (plugin.hot === undefined) continue;
      try {
        saved.set(plugin.name, { state: plugin.hot.save() });
      } catch (error: unknown) {
        reportHotFailure(engine, plugin.name, "save", error);
        hotLost = true;
      }
    }
    readers = retireReaders(engine, ownedKeys);
    for (const member of [...members].reverse()) {
      const removed = await removeMember(engine, prevName, member);
      if (removed !== undefined) return removed;
    }
    const outcome = await swap(engine, prevName, next, installed, () => setupReported);
    if (outcome.status === "reload") return outcome;
    installedNext = outcome.count === 1;
    failed = outcome.failed;
    if (members.length > 0 && !installedNext) {
      return reload(prevName, "plugin-swap-failed", `${next.name} was not installed`);
    }
    // The state goes back before the readers are built again: they must see it.
    const restore = (plugin: GwenPlugin, from: string): void => {
      const entry = saved.get(from);
      if (entry === undefined || plugin.hot === undefined) return;
      try {
        plugin.hot.restore(entry.state);
      } catch (error: unknown) {
        reportHotFailure(engine, plugin.name, "restore", error);
        hotLost = true;
      }
    };
    if (installedNext) restore(next, prevName);
    for (const member of members) {
      const failed = await installMember(engine, prevName, member, () => setupReported);
      if (failed !== undefined) return failed;
      restore(member, member.name);
    }
  } finally {
    stopWatch();
    done();
    if (isLive(engine)) readers.rebuild();
  }
  const detail = hotLost ? "hot state not restored" : undefined;
  return applied(prevName, installedNext ? 1 : 0, detail, failed);
}

/** `unuse` then `use`, as the plugin swap before hot state. */
async function swap(
  engine: ScopeEngine,
  prevName: string,
  next: GwenPlugin,
  installed: boolean,
  setupReported: () => boolean,
): Promise<GwenHotReport> {
  if (installed) {
    try {
      await engine.unuse(prevName);
    } catch (error: unknown) {
      if (isPluginInUse(error)) {
        return reload(prevName, "plugin-in-use", error.dependents.join(", "));
      }
      throw error;
    }
  }
  if (!isLive(engine)) return reload(prevName, "engine-not-running");
  if (engine.getStats().plugins.includes(next.name)) return applied(prevName, 0);
  try {
    await engine.use(next);
  } catch (error: unknown) {
    if (!setupReported()) reportRejectedSetup(engine, next.name, error);
    return applied(prevName, 0, undefined, 1);
  }
  return applied(prevName, 1);
}

async function removeMember(
  engine: ScopeEngine,
  prevName: string,
  member: GwenPlugin,
): Promise<GwenHotReport | undefined> {
  try {
    await engine.unuse(member.name);
  } catch (error: unknown) {
    return reload(prevName, "plugin-swap-failed", failureDetail(member.name, error));
  }
  return isLive(engine) ? undefined : reload(prevName, "engine-not-running");
}

async function installMember(
  engine: ScopeEngine,
  prevName: string,
  member: GwenPlugin,
  setupReported: () => boolean,
): Promise<GwenHotReport | undefined> {
  try {
    await engine.use(member);
  } catch (error: unknown) {
    if (!setupReported()) reportRejectedSetup(engine, member.name, error);
    const mismatch =
      error instanceof GwenError && error.code === CoreErrorCodes.PLUGIN_EXTENSION_API_MISMATCH;
    return reload(
      prevName,
      mismatch ? "extension-api-mismatch" : "plugin-swap-failed",
      failureDetail(member.name, error),
    );
  }
  return undefined;
}

function failureDetail(name: string, error: unknown): string {
  return `${name}: ${error instanceof Error ? error.message : String(error)}`;
}
