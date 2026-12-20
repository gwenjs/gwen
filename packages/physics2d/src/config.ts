import type { Physics2DConfig, QualityPreset } from "./types/index";
import { GwenConfigError, formatReceived, type GwenConfigIssue } from "@gwenjs/schema";
import { LAYER_ALL, MAX_LAYERS } from "@gwenjs/physics-core/module";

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

function issue(path: string, expected: string, value: unknown): GwenConfigIssue {
  return { path, expected, received: formatReceived(value), owner: "@gwenjs/physics2d" };
}

function layerBitIssues(config: Readonly<Physics2DConfig>): GwenConfigIssue[] {
  return invalidLayerBits(config).map((layer) =>
    issue(`layers.${layer.name}`, `an integer in [0, ${MAX_LAYERS - 1}]`, layer.bit),
  );
}

function componentIssue(
  path: "gravity.x" | "gravity.y",
  value: number | undefined,
): GwenConfigIssue[] {
  if (value === undefined || Number.isFinite(value)) return [];
  return [issue(path, "a finite number", value)];
}

function gravityIssues(config: Readonly<Physics2DConfig>): GwenConfigIssue[] {
  return [
    ...componentIssue("gravity.y", config.gravity?.y),
    ...componentIssue("gravity.x", config.gravity?.x),
  ];
}

function isPositiveFinite(value: unknown): boolean {
  return Number.isFinite(value) && Number(value) > 0;
}

function assertPositiveFinite(path: string, value: unknown, hint: string | undefined): void {
  if (!isPositiveFinite(value)) throw new GwenConfigError(path, value, { hint });
}

/**
 * Layer rules. A bad bit uses path `layers.<name>`.
 * More than {@link MAX_LAYERS} layers uses path `layers`.
 * A non-finite `gravity.x` or `gravity.y` uses that path.
 * A `pixelsPerMeter` that is not a finite number above 0 uses path `pixelsPerMeter`.
 * A `suspectWarnings` that is not a boolean uses path `suspectWarnings`. Development builds only:
 * production never reads the option.
 */
export function checkPhysics2DConfig(config: Readonly<Physics2DConfig>): GwenConfigIssue[] {
  const issues = gravityIssues(config);
  const unit: unknown = config.pixelsPerMeter;
  if (unit !== undefined && !isPositiveFinite(unit)) {
    issues.push(issue("pixelsPerMeter", "a finite number greater than 0", unit));
  }
  if (typeof __GWEN_DEV__ !== "undefined" && __GWEN_DEV__) {
    const warnings: unknown = config.suspectWarnings;
    if (warnings !== undefined && typeof warnings !== "boolean") {
      issues.push(issue("suspectWarnings", "a boolean", warnings));
    }
  }
  issues.push(...layerBitIssues(config));
  const layers = config.layers;
  if (layers !== undefined && layers !== null && Object.keys(layers).length > MAX_LAYERS) {
    issues.push(issue("layers", `at most ${MAX_LAYERS} layers`, Object.keys(layers).length));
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
  /**
   * `false` turns off the three dev warnings `SUSPECT_COLLIDER_SIZE`, `SUSPECT_GRAVITY` and
   * `TRANSFORM_OWNED_BY_BODY`.
   */
  suspectWarnings: boolean;
  ccdEnabled?: boolean;
  layers: Record<string, number>;
};

/**
 * Normalizes user-provided configuration.
 * Layer bits are copied as given. {@link checkPhysics2DConfig} reports bad bits and counts.
 * Gravity defaults to `+9.81 * pixelsPerMeter` on y and `maxLinearVelocity` to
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
  assertPositiveFinite(
    "pixelsPerMeter",
    pixelsPerMeter,
    typeof __GWEN_DEV__ !== "undefined" && __GWEN_DEV__
      ? `Must be finite and greater than 0. The default is ${DEFAULT_PIXELS_PER_METER}.`
      : undefined,
  );
  if (config.maxLinearVelocity !== undefined) {
    assertPositiveFinite(
      "maxLinearVelocity",
      config.maxLinearVelocity,
      typeof __GWEN_DEV__ !== "undefined" && __GWEN_DEV__
        ? "Must be finite and greater than 0. The default is 400 * pixelsPerMeter."
        : undefined,
    );
  }
  const gravity = {
    x: config.gravity?.x ?? 0,
    y: config.gravity?.y ?? 9.81 * pixelsPerMeter,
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
