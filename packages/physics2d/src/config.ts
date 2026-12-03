import type { Physics2DConfig, QualityPreset } from "./types";
import { GwenConfigError } from "@gwenjs/core";
import { formatReceived, type GwenConfigIssue } from "@gwenjs/schema";
import { LAYER_ALL, MAX_LAYERS } from "@gwenjs/physics-core";

export { LAYER_ALL, MAX_LAYERS };

/** World units per metre when a world sets no `pixelsPerMeter`. */
export const DEFAULT_PIXELS_PER_METER = 50;

/**
 * Defaults shared by `normalizeConfig` and the physics2d module.
 * `gravity` and `maxLinearVelocity` are absent: they follow `pixelsPerMeter`, so
 * `normalizeConfig` computes them. `coalesceEvents` and `suspectWarnings` stay plugin-only.
 */
export const PHYSICS2D_DEFAULTS = Object.freeze({
  pixelsPerMeter: DEFAULT_PIXELS_PER_METER,
  maxEntities: 10_000,
  qualityPreset: "medium",
  eventMode: "pull",
  debug: false,
} as const);

type InvalidLayerBit = {
  name: string;
  bit: unknown;
};

function invalidLayerBits(config: Readonly<Physics2DConfig>): InvalidLayerBit[] {
  const layers = config.layers;
  if (layers === undefined || layers === null) return [];
  const found: InvalidLayerBit[] = [];
  for (const [name, bit] of Object.entries(layers)) {
    if (typeof bit === "number" && bit >= 0 && bit < MAX_LAYERS && Number.isInteger(bit)) {
      continue;
    }
    found.push({ name, bit });
  }
  return found;
}

function layerBitIssues(config: Readonly<Physics2DConfig>): GwenConfigIssue[] {
  return invalidLayerBits(config).map((layer) => ({
    path: `layers.${layer.name}`,
    expected: `an integer in [0, ${MAX_LAYERS - 1}]`,
    received: formatReceived(layer.bit),
    owner: "@gwenjs/physics2d",
  }));
}

function componentIssue(
  path: "gravity.x" | "gravity.y",
  value: number | undefined,
): GwenConfigIssue[] {
  if (value === undefined || Number.isFinite(value)) return [];
  return [
    {
      path,
      expected: "a finite number",
      received: formatReceived(value),
      owner: "@gwenjs/physics2d",
    },
  ];
}

function gravityIssues(config: Readonly<Physics2DConfig>): GwenConfigIssue[] {
  return [
    ...componentIssue("gravity.y", config.gravity?.y),
    ...componentIssue("gravity.x", config.gravity?.x),
  ];
}

function isValidPixelsPerMeter(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function lengthUnitIssues(config: Readonly<Physics2DConfig>): GwenConfigIssue[] {
  const value: unknown = config.pixelsPerMeter;
  if (value === undefined || isValidPixelsPerMeter(value)) return [];
  return [
    {
      path: "pixelsPerMeter",
      expected: "a finite number greater than 0",
      received: formatReceived(value),
      owner: "@gwenjs/physics2d",
    },
  ];
}

function suspectWarningsIssues(config: Readonly<Physics2DConfig>): GwenConfigIssue[] {
  const value: unknown = config.suspectWarnings;
  if (value === undefined || typeof value === "boolean") return [];
  return [
    {
      path: "suspectWarnings",
      expected: "a boolean",
      received: formatReceived(value),
      owner: "@gwenjs/physics2d",
    },
  ];
}

/**
 * Layer rules. A bad bit uses path `layers.<name>`.
 * More than {@link MAX_LAYERS} layers uses path `layers`.
 * A non-finite `gravity.x` or `gravity.y` uses that path.
 * A `pixelsPerMeter` that is not a finite number above 0 uses path `pixelsPerMeter`.
 * A `suspectWarnings` that is not a boolean uses path `suspectWarnings`.
 */
export function checkPhysics2DConfig(config: Readonly<Physics2DConfig>): GwenConfigIssue[] {
  const issues = [
    ...gravityIssues(config),
    ...lengthUnitIssues(config),
    ...suspectWarningsIssues(config),
    ...layerBitIssues(config),
  ];
  const layers = config.layers;
  if (layers !== undefined && layers !== null && Object.keys(layers).length > MAX_LAYERS) {
    issues.push({
      path: "layers",
      expected: `at most ${MAX_LAYERS} layers`,
      received: formatReceived(Object.keys(layers).length),
      owner: "@gwenjs/physics2d",
    });
  }
  return issues;
}

/**
 * Normalized internal configuration for the Physics2D plugin.
 */
export type NormalizedPhysics2DConfig = {
  /** World units per metre. */
  pixelsPerMeter: number;
  /** World units per second squared. */
  gravity: { x: number; y: number };
  /** World units per second. */
  maxLinearVelocity: number;
  maxEntities: number;
  qualityPreset: QualityPreset;
  eventMode: "pull" | "hybrid";
  debug: boolean;
  coalesceEvents: boolean;
  /** `false` turns off the two dev warnings `SUSPECT_COLLIDER_SIZE` and `SUSPECT_GRAVITY`. */
  suspectWarnings: boolean;
  ccdEnabled?: boolean;
  layers: Record<string, number>;
};

/**
 * Normalizes user-provided configuration.
 * Layer bits are copied as given. {@link checkPhysics2DConfig} reports bad bits and counts.
 * Gravity defaults to `-9.81 * pixelsPerMeter` on y and `maxLinearVelocity` to
 * `400 * pixelsPerMeter`, both in world units.
 * @throws {GwenConfigError} If `pixelsPerMeter` or `maxLinearVelocity` is not finite or not positive.
 */
export function normalizeConfig(config: Physics2DConfig): NormalizedPhysics2DConfig {
  const layers: Record<string, number> = {};
  if (config.layers) {
    for (const [name, bit] of Object.entries(config.layers)) {
      layers[name] = bit;
    }
  }
  const pixelsPerMeter = config.pixelsPerMeter ?? PHYSICS2D_DEFAULTS.pixelsPerMeter;
  if (!isValidPixelsPerMeter(pixelsPerMeter)) {
    throw new GwenConfigError("pixelsPerMeter", pixelsPerMeter, {
      hint: `Must be finite and greater than 0. The default is ${DEFAULT_PIXELS_PER_METER}.`,
    });
  }
  if (
    config.maxLinearVelocity !== undefined &&
    (!Number.isFinite(config.maxLinearVelocity) || config.maxLinearVelocity <= 0)
  ) {
    throw new GwenConfigError("maxLinearVelocity", config.maxLinearVelocity, {
      hint: "Must be finite and greater than 0. The default is 400 * pixelsPerMeter.",
    });
  }
  const gravity = {
    x: config.gravity?.x ?? 0,
    y: config.gravity?.y ?? -9.81 * pixelsPerMeter,
  };
  return {
    pixelsPerMeter,
    gravity,
    maxLinearVelocity: config.maxLinearVelocity ?? 400 * pixelsPerMeter,
    maxEntities: config.maxEntities ?? PHYSICS2D_DEFAULTS.maxEntities,
    qualityPreset: config.qualityPreset ?? PHYSICS2D_DEFAULTS.qualityPreset,
    eventMode: config.eventMode ?? PHYSICS2D_DEFAULTS.eventMode,
    debug: config.debug ?? PHYSICS2D_DEFAULTS.debug,
    coalesceEvents: config.coalesceEvents ?? true,
    suspectWarnings: config.suspectWarnings ?? true,
    ...(config.ccdEnabled !== undefined ? { ccdEnabled: config.ccdEnabled } : {}),
    layers,
  };
}

/**
 * Resolves whether CCD should be enabled globally based on quality preset if not explicitly set.
 */
export function resolveGlobalCcdEnabled(cfg: NormalizedPhysics2DConfig): boolean {
  if (cfg.ccdEnabled !== undefined) return cfg.ccdEnabled;
  return cfg.qualityPreset === "high" || cfg.qualityPreset === "esport";
}
