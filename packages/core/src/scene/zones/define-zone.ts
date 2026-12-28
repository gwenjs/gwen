/**
 * `defineZone()`: one streamed piece of a scene.
 *
 * A zone is not a scene. It has no navigation, no history, no stack. It lives inside the scene
 * that streams it, in a scope that is a child of the scene scope.
 */
import { GwenError } from "@gwenjs/schema";
import type { GwenZoneArea, GwenZoneFocus } from "@gwenjs/schema";
import { ZoneErrorCodes } from "./zone-codes.js";

/** What a zone setup receives. */
export interface ZoneContext<State> {
  /** The zone name. */
  readonly name: string;
  /**
   * The state of this zone. Kept between an unload and the next load (see `keepState`). Write what
   * must survive here: an opened chest, a dead boss.
   */
  readonly state: State;
  /** Run `fn` every frame while this zone is loaded and its scene runs. Removed at unload. */
  onUpdate(fn: (dt: number) => void): void;
  /** Run `fn` when the zone unloads, before its entities go. The place to write `state`. */
  onUnload(fn: () => void): void;
}

export interface ZoneOptions<State> {
  /** Where the zone is. The streamer measures the distance from the focus to this box. */
  readonly area: GwenZoneArea;
  /** Replaces the box distance (a 3D game, a round zone). Same unit as `loadDistance`. */
  readonly distance?: (focus: GwenZoneFocus) => number;
  /** The first state of the zone. Called once, then again after each unload when `keepState` is false. */
  readonly state?: () => State;
  /** Default true: the state survives an unload. False: each load starts from `state()`. */
  readonly keepState?: boolean;
  /**
   * Load what the zone needs (textures, sounds, level data). May be async. Nothing of the zone
   * exists yet, and the game keeps running. `signal.aborted` turns true when the zone is no longer wanted.
   * (Named `load`, not `preload`: the feature scan reads `preload:` as a scene preload.)
   */
  load?(signal: { readonly aborted: boolean }): void | Promise<void>;
  /**
   * Build the zone: layouts, actors, entities, `zone.onUpdate`. Synchronous. Runs once per load,
   * after `load`. Everything it creates is released at unload.
   * (Method syntax on purpose: a `ZoneDefinition<S>` is then a `ZoneDefinition<unknown>` with no cast.)
   */
  setup(zone: ZoneContext<State>): void;
}

export interface ZoneDefinition<State = unknown> {
  readonly zoneName: string;
  readonly options: ZoneOptions<State>;
}

/** A value for a message: its text for a primitive, its type for an object or a function. */
function show(value: unknown): string {
  return typeof value === "object" || typeof value === "function" ? typeof value : String(value);
}

/** A received value for a message: a string between quotes, so an empty one still shows. */
function seen(value: unknown): string {
  return typeof value === "string" ? JSON.stringify(value) : show(value);
}

function reject(name: unknown, field: string, rule: string, received: unknown): never {
  throw new GwenError(
    ZoneErrorCodes.OPTIONS,
    `Zone "${show(name)}": ${field} ${rule}, received ${seen(received)}.`,
    { composable: "defineZone" },
  );
}

/**
 * Define a zone: a piece of a world that loads when the player comes near and unloads when the
 * player leaves.
 *
 * @throws {GwenError} code `CORE:ZONE_OPTIONS` when `name` is not a non-empty string, when `area`
 * is missing or holds a non-finite number or a negative size, or when `setup` is not a function.
 * A size of 0 is accepted, and so is a name that another zone already uses.
 *
 * @example
 * ```ts
 * export const Forest = defineZone("Forest", {
 *   area: { x: 0, y: 0, width: 1024, height: 1024 },
 *   state: () => ({ chestOpened: false }),
 *   load: () => loadAtlas("forest"),
 *   setup(zone) {
 *     useLayout(ForestLayout);
 *     zone.onUpdate(() => { ... });
 *   },
 * });
 * ```
 */
/* @__NO_SIDE_EFFECTS__ */
export function defineZone<State = undefined>(
  name: string,
  options: ZoneOptions<State>,
): ZoneDefinition<State> {
  if (typeof name !== "string" || name === "") {
    reject(name, "name", "must be a non-empty string", name);
  }
  // A game may pass data no type checked: read with the checks a `unknown` needs.
  const area: unknown = typeof options === "object" && options !== null ? options.area : undefined;
  if (typeof area !== "object" || area === null) {
    reject(name, "area", "must be an object { x, y, width, height }", area);
  }
  const fields = [
    ["x", "x" in area ? area.x : undefined, false],
    ["y", "y" in area ? area.y : undefined, false],
    ["width", "width" in area ? area.width : undefined, true],
    ["height", "height" in area ? area.height : undefined, true],
  ] as const;
  for (const [field, value, isSize] of fields) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      reject(name, `area.${field}`, "must be a finite number", value);
    }
    if (isSize && value < 0) {
      reject(name, `area.${field}`, "must be 0 or more", value);
    }
  }
  const setup: unknown =
    typeof options === "object" && options !== null ? options.setup : undefined;
  if (typeof setup !== "function") {
    reject(name, "setup", "must be a function", setup);
  }
  return { zoneName: name, options };
}
