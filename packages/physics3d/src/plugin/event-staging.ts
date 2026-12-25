/**
 * One reused event buffer for the 3D adapter.
 *
 * WASM frames copy the live bytes. Local frames encode the same 32-byte layout.
 * An absent collider id is `0xffffffff` (`packages/physics3d/src/plugin/constants.ts:14`).
 */

import type { InternalCollisionEvent3D } from "./bridge";
import { COLLIDER_ID_ABSENT, EVENT_STRIDE_3D } from "./constants";
import { uncheckedAt } from "@gwenjs/kit";

/** The object `eventView` returns on every frame. */
export interface StagedEventBuffer {
  view: DataView;
  count: number;
}

/** Empty buffer. The first frame grows it. Later frames reuse it. */
export function createStagedEventBuffer(): StagedEventBuffer {
  return { view: new DataView(new ArrayBuffer(0)), count: 0 };
}

function grow(staged: StagedEventBuffer, bytes: number): void {
  if (staged.view.byteLength >= bytes) return;
  let next = staged.view.byteLength === 0 ? EVENT_STRIDE_3D : staged.view.byteLength * 2;
  while (next < bytes) next *= 2;
  staged.view = new DataView(new ArrayBuffer(next));
}

/**
 * Copy `count` events from the live WASM view into the reused buffer.
 * The caller consumes the live buffer after this returns.
 */
export function copyWasmEvents(staged: StagedEventBuffer, source: DataView, count: number): void {
  const bytes = count * EVENT_STRIDE_3D;
  grow(staged, bytes);
  if (bytes > 0) {
    const src = new Uint8Array(source.buffer, source.byteOffset, bytes);
    new Uint8Array(staged.view.buffer, staged.view.byteOffset, bytes).set(src);
  }
  staged.count = count;
}

/**
 * Encode local collision pairs into the reused buffer.
 * A missing collider id is written as `0xffffffff`.
 * The local AABB mode has no normal: it writes 0, also over an older one in the reused buffer.
 */
export function encodeLocalEvents(
  staged: StagedEventBuffer,
  events: readonly InternalCollisionEvent3D[],
): void {
  const bytes = events.length * EVENT_STRIDE_3D;
  grow(staged, bytes);
  const view = staged.view;
  for (let index = 0; index < events.length; index += 1) {
    const event = uncheckedAt(events, index);
    const base = index * EVENT_STRIDE_3D;
    view.setUint32(base, event.slotA, true);
    view.setUint32(base + 4, event.slotB, true);
    const removed = (event.aRemoved ? 2 : 0) | (event.bRemoved ? 4 : 0);
    const sensor = event.sensor ? 8 : 0;
    view.setUint32(base + 8, (event.started ? 1 : 0) | removed | sensor, true);
    view.setUint32(base + 12, event.aColliderId ?? COLLIDER_ID_ABSENT, true);
    view.setUint32(base + 16, event.bColliderId ?? COLLIDER_ID_ABSENT, true);
    view.setFloat32(base + 20, 0, true);
    view.setFloat32(base + 24, 0, true);
    view.setFloat32(base + 28, 0, true);
  }
  staged.count = events.length;
}
