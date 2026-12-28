/** The `density` a 3D collider is given: what a zone refuses, and when it does nothing. */
import { GwenError } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";
import type { Physics3DColliderOptions } from "../types/colliders";
import type { PluginContext } from "./plugin-context";

/** NaN, infinite or negative, as the 32-bit float Rust reads. */
const isBad = (density: number): boolean => {
  const read = Math.fround(density);
  return !(Number.isFinite(read) && read >= 0);
};

/**
 * The `density` of a zone of a composable.
 *
 * @throws {GwenError} `PHYSICS3D:INVALID_COLLIDER` for NaN, infinite or negative.
 */
export function checkZoneDensity(sensor: boolean, density: number | undefined): void {
  if (!sensor || density === undefined || !isBad(density)) return;
  throw new GwenError(
    Physics3DErrorCodes.INVALID_COLLIDER,
    `the density of a zone is 0 or more, got ${density}.`,
  );
}

/**
 * For a late collider of the service on a body of an actor record: without a bad number, which
 * Rust would refuse. The actor then still spawns.
 */
export function withoutBadDensity<T extends Physics3DColliderOptions>(options: T): T {
  if (options.isSensor || options.density === undefined || !isBad(options.density)) return options;
  const sent = { ...options };
  delete sent.density;
  return sent;
}

/**
 * For a composable on a body of an actor record: a solid without its `density`. Left on the
 * collider, the number would weigh once the body is made dynamic.
 */
export function withoutSolidDensity<T extends Physics3DColliderOptions>(options: T): T {
  if (options.isSensor || options.density === undefined) return options;
  const sent = { ...options };
  delete sent.density;
  return sent;
}

/** The body of `slot` was built from an actor record. */
export function onRecordBody(ctx: PluginContext, slot: number): boolean {
  const body = ctx.bodyByEntity.get(slot);
  return body !== undefined && ctx.recordBodies.has(body);
}

/** Dev: warns for a given `density` that does nothing, once per engine and kind of shape. */
export function warnIgnoredDensity(
  ctx: PluginContext,
  slot: number,
  options: Physics3DColliderOptions,
): void {
  if (options.density === undefined) return;
  const kind = options.shape.type;
  if (kind !== "mesh" && kind !== "heightfield") {
    if (options.isSensor) return;
    // A solid convex of the service reads it.
    if (kind === "convex" && !onRecordBody(ctx, slot)) return;
  }
  const warned = (ctx.densityWarned ??= new Set());
  if (warned.has(kind)) return;
  warned.add(kind);
  ctx.log.warn(
    `[PHYSICS3D:DENSITY_IGNORED] The \`density\` of a ${kind} collider does nothing here. ` +
      "For the weight, set `mass` on the body. A box, sphere, capsule or convex zone " +
      "(`sensor: true`) reads it: else remove it.",
  );
}
