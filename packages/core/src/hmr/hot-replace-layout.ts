import type { LayoutDefinition, PlaceHandle } from "../actor/runtime/types.js";
import { isLive, settle } from "./frame.js";
import { layoutRecordOf, moveLayoutInstalls } from "./layout-installs.js";
import { HOT_LAYOUT, type LayoutInstall } from "../actor/runtime/dev-seam.js";
import type { GwenHotReport } from "./types.js";

function applied(name: string, count: number, failed = 0): GwenHotReport {
  return { status: "applied", kind: "layout", name, count, ...(failed > 0 ? { failed } : {}) };
}

/**
 * Reload every loaded `useLayout` handle of a layout with its new factory.
 *
 * Each loaded handle disposes, then loads again, so `refs` hold new entities with new ids: layout
 * entity ids are not kept. Disposing despawns the actors the layout placed, so no instance or
 * handler outlives its entity. A handle nobody loaded stays unloaded. A handle whose new
 * load throws stays inactive, emits `CORE:LAYOUT_LOAD_FAILED`, counts in `failed` and is loaded
 * again by the next swap, unless the game disposes it first. After the swap
 * `prev` and `next` both reach the handles, and both read the factory the root holds. A layout
 * nothing loaded applies with count 0, and its next load runs the new factory. Another layout
 * name and a production build apply with count 0 and change nothing. A swap asked
 * during a frame applies after that frame. Handles loaded from `next` before the swap run its
 * factory already: they are not loaded again, and the next swap reaches them.
 *
 * @param prev - The definition `defineLayout` returned before the edit.
 * @param next - The definition `defineLayout` returned after the edit, with the same name.
 * @returns `applied` with the handles reloaded and those that failed, or `reload` when an engine
 *   is not `idle` or `running`.
 * @internal
 */
export async function hotReplaceLayout<Refs extends Record<string, PlaceHandle<unknown>>>(
  prev: LayoutDefinition<Refs>,
  next: LayoutDefinition<Refs>,
): Promise<GwenHotReport> {
  const name = prev.__layoutName__;
  const record = layoutRecordOf(prev);
  if (record === undefined || next.__layoutName__ !== name) return applied(name, 0);
  const engines = Array.from(record.engines);
  const reload = (): GwenHotReport => ({
    status: "reload",
    kind: "layout",
    name,
    reason: "engine-not-running",
  });
  if (!engines.every(isLive)) return reload();

  /** Handles `next` made before this swap. */
  const early = new Set<LayoutInstall>();
  /** Every handle of `prev`, loaded or still to make, reads the factory of `next`. */
  const adopt = (): void => {
    const own = layoutRecordOf(next);
    if (own !== undefined) {
      for (const install of moveLayoutInstalls(own, record)) early.add(install);
    }
    const factory = next._factory;
    record.root._factory = factory;
    // `next` keeps reading the root. A getter on the root would call itself.
    if (next !== record.root) {
      Object.defineProperty(next, "_factory", {
        configurable: true,
        get: () => record.root._factory,
      });
    }
    Object.defineProperty(next, HOT_LAYOUT, { configurable: true, value: record });
  };
  // No engine loaded it: nothing to wait for.
  if (engines.length === 0) adopt();

  let count = 0;
  let failed = 0;
  for (const engine of engines) {
    if (!(await settle(engine))) return reload();
    adopt();
    for (const install of Array.from(record.installs)) {
      if (install.engine !== engine || early.has(install)) continue;
      const outcome = await install.reload();
      if (outcome === "loaded") count++;
      else if (outcome === "failed") failed++;
    }
  }
  return applied(name, count, failed);
}
