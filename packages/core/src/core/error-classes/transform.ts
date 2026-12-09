import { GwenError } from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";

/** Why the `transform:2d` or `transform:3d` reader rejected a call. */
export type TransformRefInvalidReason = "dead-entity" | "foreign-engine" | "engine-stopped";

/** Which reader threw. Not re-exported from the package root. */
export type TransformReaderKind = "2D" | "3D";

function transformReaderName(reader: TransformReaderKind): string {
  return reader === "3D" ? "TransformReader3D" : "TransformReader2D";
}

const TRANSFORM_REF_WHAT: Record<
  TransformRefInvalidReason,
  (reader: TransformReaderKind) => string
> = {
  "dead-entity": (reader) => `${transformReaderName(reader)}.track() needs a live entity`,
  "foreign-engine": (reader) =>
    `${transformReaderName(reader)}.read() got a ref tracked on another engine`,
  "engine-stopped": (reader) =>
    `${transformReaderName(reader)}.track() called after the engine stopped`,
};

const TRANSFORM_REF_HINT: Record<TransformRefInvalidReason, string> = {
  "dead-entity":
    "Track an entity that is still alive, and release the ref when the entity is destroyed.",
  "foreign-engine": "Read a ref with the reader of the engine that tracked it.",
  "engine-stopped": "Track before the engine stops, or create a new engine.",
};

/**
 * The `transform:2d` or `transform:3d` reader rejected a call. `code` is
 * `CORE:TRANSFORM_REF_INVALID`. `reason` is `dead-entity` (`track` of an entity that is not
 * alive), `foreign-engine` (`read` of a ref tracked on another engine, or by the other reader)
 * or `engine-stopped` (`track` after `stop()`). The second argument names the reader. It
 * defaults to `"2D"`, so an existing one-argument call keeps the `TransformReader2D` message.
 */
export class GwenTransformRefError extends GwenError {
  override readonly code: typeof CoreErrorCodes.TRANSFORM_REF_INVALID;
  readonly reason: TransformRefInvalidReason;

  constructor(reason: TransformRefInvalidReason, reader: TransformReaderKind = "2D") {
    super(CoreErrorCodes.TRANSFORM_REF_INVALID, TRANSFORM_REF_WHAT[reason](reader), {
      hint: __GWEN_DEV__ ? TRANSFORM_REF_HINT[reason] : undefined,
    });
    this.name = "GwenTransformRefError";
    this.code = CoreErrorCodes.TRANSFORM_REF_INVALID;
    this.reason = reason;
  }
}
