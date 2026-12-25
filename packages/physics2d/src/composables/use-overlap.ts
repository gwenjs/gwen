/** @file useOverlap() — the 2D overlap after each physics step. */
import { useEngine } from "#gwen/core";
import { ownerOf, ownsBody } from "@gwenjs/physics-core";
import { entityIndex, type EntityId } from "@gwenjs/schema";

import { usePhysics2D } from "../composables";
import { failExport } from "../plugin/wasm-errors";
import type { OverlapOpts, UseOverlapHandle } from "../types/index";
import { seamOf } from "./cast-ray";
import { writeShape } from "./cast-shape";
import { queryHandle } from "./query-handle";

/** `u32::MAX`: no entity to ignore in the query. */
const NONE = 0xffff_ffff;
/** The most entities the WASM lists. */
const MAX_LISTED = 16;

/**
 * Lists the entities a shape overlaps or touches, after each physics step, so `onUpdate` reads the
 * list of its own frame. Sensors are listed too: leave them out with `groups`. An entity is there
 * once, a tilemap chunk never. The overlap stops with its scope or its physics plugin, at
 * `dispose()` or at the engine stop.
 * `groups` and `maxResults` are read here, once; `shape`, `angle`, `origin` and `ignore` at each
 * step.
 *
 * @param options - Shape, and `origin` and `angle` as functions. `maxResults` is 16 by default and
 *   at most.
 * @returns A handle. `entities` is one array, written again at each step, in no specified order:
 *   read it through the handle and copy the ids you keep. `count` is its length.
 * @throws {GwenContextError} Outside an engine context.
 * @throws {GwenPluginNotFoundError} If `physics2dPlugin()` is not registered.
 * @throws {GwenError} `PHYSICS2D:UNKNOWN_LAYER` for a layer name the plugin does not declare.
 *
 * @example
 * ```typescript
 * const shape = { type: "sphere", radius: 40 } as const
 * const zone = useOverlap({ shape, origin: () => at, groups: ["enemy"] })
 * onUpdate(() => { for (const id of zone.entities) console.log(id) })
 * ```
 */
export function useOverlap(options: OverlapOpts): UseOverlapHandle {
  const engine = useEngine("useOverlap");
  const physics = usePhysics2D();
  const seam = seamOf(physics);
  const groups = seam.maskOf(options.groups, "groups");
  const limit = options.maxResults ?? MAX_LISTED;
  const entities: EntityId[] = [];
  // Not `length = 0`: it gives the storage of the array back, and the next list allocates one.
  const cut = (length: number) => {
    while (entities.length > length) entities.pop();
  };
  let view: DataView | undefined;
  /** The view on `buffer`, made again when the linear memory has grown. */
  const viewOn = (buffer: ArrayBufferLike) => {
    if (view === undefined || view.buffer !== buffer) view = new DataView(buffer);
    return view;
  };

  /** Writes in `entities` what the shape overlaps in the world of the last step. */
  const list = (resets: () => number): boolean => {
    const before = resets();
    const from = options.origin();
    const angle = options.angle === undefined ? 0 : options.angle();
    // `origin` and `angle` may dispose this overlap: nothing is written then.
    if (resets() !== before) return false;
    const { ignore } = options;
    // After every callback, and read before the first write: a callback or a getter may cast, in
    // the same shape array and query words.
    const shape = writeShape(options);
    const kind = shape[0] ?? 0;
    const a = shape[1] ?? 0;
    const b = shape[2] ?? 0;
    const { x, y } = from;
    const skipped = ignore !== undefined && ownsBody(seam.st, ignore) ? entityIndex(ignore) : NONE;
    const pb = seam.surface.exports;
    const memory = seam.surface.memory;
    if (memory === null) return false;
    let address: number;
    try {
      const at = pb.physics_get_query_buffer_ptr() >>> 0;
      const words = viewOn(memory.buffer);
      words.setFloat32(at, a, true);
      words.setFloat32(at + 4, b, true);
      words.setFloat32(at + 8, x, true);
      words.setFloat32(at + 12, y, true);
      words.setFloat32(at + 16, angle, true);
      address = pb.physics_overlap_shape(kind, groups, skipped) >>> 0;
    } catch (err) {
      return failExport(seam.st, "physics_overlap_shape", err);
    }
    // The number of slots, then the slots. The call may have grown the memory.
    const answer = viewOn(memory.buffer);
    const found = answer.getUint32(address, true);
    let listed = 0;
    for (let word = 1; word <= found && listed < limit; word++) {
      // A slot with no owner takes no place of `maxResults`.
      const owner = ownerOf(seam.st, answer.getUint32(address + 4 * word, true));
      if (owner !== undefined) entities[listed++] = owner;
    }
    cut(listed);
    return true;
  };

  // The life of a cast: `hit` says that `entities` holds the list of a step since the last reset.
  const query = queryHandle(engine, physics, (answer, resets) => {
    try {
      if (list(resets)) answer.hit = true;
    } catch (error) {
      cut(0);
      throw error;
    }
  });
  const read = () => {
    if (!query.hit) cut(0);
    return entities;
  };
  return {
    get count() {
      return read().length;
    },
    get entities() {
      return read();
    },
    dispose() {
      query.dispose();
      cut(0);
    },
  };
}
