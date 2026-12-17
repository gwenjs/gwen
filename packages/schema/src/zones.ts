/**
 * Zone streaming contracts. Satellites take these types from here, never from core.
 */

/** Where a zone is in its life. `spawning`: its setup ran, its chunked layouts are still loading. */
export type GwenZoneStatus = "unloaded" | "loading" | "spawning" | "active" | "failed";

/** The footprint of a zone on the ground plane: an axis-aligned box. `x`, `y` is its low corner. */
export interface GwenZoneArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The point zones stream around (the player, the camera). */
export interface GwenZoneFocus {
  readonly x: number;
  readonly y: number;
}

/** Payload of the `zone:status` hook. A notification: nothing awaits it. */
export interface GwenZoneEvent {
  /** The scene that owns the zone. */
  readonly scene: string | null;
  readonly zone: string;
  readonly status: GwenZoneStatus;
  readonly previous: GwenZoneStatus;
}

/** What `useZones()` returns. */
export interface GwenZoneStreamer {
  /** Names of the zones that are `active` or `spawning`. */
  readonly loaded: readonly string[];
  /** The status of one zone. Throws for a name that is not a declared zone. */
  status(zone: string): GwenZoneStatus;
  /** Keep a zone loaded whatever the distance. Resolves when it is `active`. */
  pin(zone: string): Promise<void>;
  /** Give a pinned zone back to the distance rule. */
  unpin(zone: string): void;
  /** Resolves when no zone is `loading` or `spawning`. */
  settled(): Promise<void>;
  /** The kept state of a zone, or undefined when it never loaded or keeps none. */
  stateOf(zone: string): unknown;
}
