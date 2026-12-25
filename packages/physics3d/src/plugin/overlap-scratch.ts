/**
 * @fileoverview The output buffer of `physics3d_overlap_shape`.
 *
 * The export writes entity slots into a live shared buffer of this engine and refuses any other
 * address. The plugin allocates one on the first `overlapShape` call and frees it at teardown.
 */

import type { MemoryView } from "@gwenjs/schema";
import { GwenError } from "@gwenjs/schema";

import { Physics3DErrorCodes } from "../errors/codes";
import type { PluginContext } from "./plugin-context";

/** Byte length of the buffer: one `u32` slot per result. */
function scratchBytes(ctx: PluginContext): number {
  return ctx.MAX_COMPOSABLE_OVERLAP_RESULTS * 4;
}

/**
 * The view over the overlap output buffer, allocated on the first call.
 *
 * @throws {GwenError} `PHYSICS3D:NOT_INITIALIZED` when the plugin has no engine, and
 *   `CORE:SHARED_BUFFER_ALLOC_FAILED` when the allocation fails.
 */
export function openOverlapScratch(ctx: PluginContext): MemoryView<"u32"> {
  if (ctx.overlapScratch !== null) return ctx.overlapScratch;
  const engine = ctx._engine;
  const core = ctx.coreBridge;
  if (engine === null || core === null) {
    throw new GwenError(
      Physics3DErrorCodes.NOT_INITIALIZED,
      "overlapShape() needs a live physics3d engine.",
    );
  }
  const bytes = scratchBytes(ctx);
  const ptr = core.allocSharedBuffer(bytes);
  ctx.overlapScratchPtr = ptr;
  try {
    ctx.overlapScratch = engine.memory.view({
      name: "physics3d:overlap-scratch",
      type: "u32",
      ...(__GWEN_DEV__ ? { rereadsArray: true } : {}),
      ptr: () => ctx.overlapScratchPtr,
      length: () => ctx.MAX_COMPOSABLE_OVERLAP_RESULTS,
    });
  } catch (err: unknown) {
    ctx.overlapScratchPtr = 0;
    core.freeSharedBuffer(ptr, bytes);
    throw err;
  }
  return ctx.overlapScratch;
}

/** Dispose the view, then free the buffer. A second call does nothing. */
export function releaseOverlapScratch(ctx: PluginContext): void {
  const view = ctx.overlapScratch;
  if (view === null) return;
  const ptr = ctx.overlapScratchPtr;
  ctx.overlapScratch = null;
  ctx.overlapScratchPtr = 0;
  try {
    view.dispose();
  } finally {
    ctx.coreBridge?.freeSharedBuffer(ptr, scratchBytes(ctx));
  }
}
