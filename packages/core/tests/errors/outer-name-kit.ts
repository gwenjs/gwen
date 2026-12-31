/** @file The composables of a kit, as `docs/kit/custom-plugin.md` writes them. */

import { useEntityId, useSelf } from "#gwen/actor";
import { useEngine } from "#gwen/core";
import { onUpdate } from "#gwen/system";

export function usePlatformerMovement(speed = 120) {
  const id = useEntityId("usePlatformerMovement");
  const self = useSelf();
  const position = { x: 0 };
  onUpdate((dt) => {
    position.x += speed * dt;
    if (position.x > 1000) self.release();
  });
  return { id, position };
}

export function useFrameNumber() {
  const engine = useEngine("useFrameNumber");
  return () => engine.frameCount;
}
