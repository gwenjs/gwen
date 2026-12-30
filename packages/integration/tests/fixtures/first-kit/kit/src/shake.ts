import { addCameraShake } from "@gwenjs/camera-core";
import { useEngine, useHook } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/schema";

/** `camera` shakes at each coin taken. */
export function useCoinShake(camera: EntityId): void {
  const engine = useEngine();
  useHook("coins:taken", () => addCameraShake(engine, camera, 0.4));
}
