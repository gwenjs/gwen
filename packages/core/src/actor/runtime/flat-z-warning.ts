/**
 * @file Dev only: one warning per engine and name when a place written on a 2D node holds a
 * non-zero `z`, which is dropped. Every call sits under `__GWEN_DEV__`, so a production build
 * holds none of this file.
 */

import type { GwenPluginEngine, SpawnPlace } from "@gwenjs/schema";

import { unwrapEngine } from "../../engine/engine-local";

/** The names already warned, per engine. */
const warned = /* @__PURE__ */ new WeakMap<object, Set<string>>();

/**
 * Warns when `place.at` holds a non-zero `z`. `name` is the actor, else the prefab or the
 * composable that placed. The caller writes the pose. @internal
 */
export function warnFlatZ(
  engine: GwenPluginEngine,
  name: string,
  place: SpawnPlace | undefined,
): void {
  const z = place?.at?.[2];
  if (z === undefined || z === 0) return;
  const key = unwrapEngine(engine);
  let names = warned.get(key);
  if (names === undefined) warned.set(key, (names = new Set()));
  if (names.has(name)) return;
  names.add(name);
  engine.logger
    .child("gwen:place")
    .warn(
      `"${name}": the z of \`at\` is ignored, a 2D node has no z. For a 3D pose, call set.at3d(x, y, z) in the prefab init.`,
    );
}
