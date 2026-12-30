/**
 * @file Install tracking behind hot-replacing a layout. Dev only: `defineLayout` and `useLayout`
 * write it under `__GWEN_DEV__`, so a production build tracks nothing.
 *
 * @module
 */

import { createDisposable } from "../disposable.js";
import { HOT_LAYOUT, type LayoutInstall, type LayoutRecord } from "../actor/runtime/dev-seam.js";
import type { LayoutDefinition, PlaceHandle } from "../actor/runtime/types.js";

import type { ScopeEngine } from "../context/scope.js";

/** A layout definition in a dev build. */
export interface HotLayoutDefinition<
  Refs extends Record<string, PlaceHandle<unknown>>,
> extends LayoutDefinition<Refs> {
  readonly [HOT_LAYOUT]: LayoutRecord<Refs>;
}

function isHotLayout<Refs extends Record<string, PlaceHandle<unknown>>>(
  definition: LayoutDefinition<Refs>,
): definition is HotLayoutDefinition<Refs> {
  return HOT_LAYOUT in definition;
}

/** Handles of a layout. Undefined for a definition `defineLayout` did not make, or in a prod build. */
export function layoutRecordOf<Refs extends Record<string, PlaceHandle<unknown>>>(
  definition: LayoutDefinition<Refs>,
): LayoutRecord<Refs> | undefined {
  return isHotLayout(definition) ? definition[HOT_LAYOUT] : undefined;
}

/** List `engine` on `record` once. Its handles leave the record when it stops. */
function watchEngine<Refs extends Record<string, PlaceHandle<unknown>>>(
  record: LayoutRecord<Refs>,
  engine: ScopeEngine,
): void {
  if (record.engines.has(engine)) return;
  record.engines.add(engine);
  engine.disposables.add(
    "hot-layout",
    createDisposable(() => {
      record.engines.delete(engine);
      for (const install of record.installs) {
        if (install.engine === engine) record.installs.delete(install);
      }
    }),
  );
}

/** Record a handle on its layout. The engine drops it when it stops. */
export function trackLayout<Refs extends Record<string, PlaceHandle<unknown>>>(
  definition: LayoutDefinition<Refs>,
  engine: ScopeEngine,
  install: Omit<LayoutInstall, "engine">,
): void {
  const record = layoutRecordOf(definition);
  if (record === undefined || engine.disposables.closed) return;
  watchEngine(record, engine);
  record.installs.add({ engine, ...install });
}

/**
 * Move the handles of `from` to `into`: a definition loaded before its swap has its own.
 *
 * @returns the handles moved. They run the factory of their definition already.
 */
export function moveLayoutInstalls<Refs extends Record<string, PlaceHandle<unknown>>>(
  from: LayoutRecord<Refs>,
  into: LayoutRecord<Refs>,
): readonly LayoutInstall[] {
  if (from === into) return [];
  const moved = Array.from(from.installs);
  for (const install of moved) {
    watchEngine(into, install.engine);
    into.installs.add(install);
  }
  return moved;
}
