import { startScenes } from "@gwenjs/core/bootstrap";
import { defineScene } from "@gwenjs/core/scene";
import { defineZone, useZones } from "@gwenjs/core/zone";

const Forest = defineZone("Forest", {
  area: { x: 0, y: 0, width: 100, height: 100 },
  setup() {},
});

/** A scene that streams a zone: the `__GWEN_DEV__` block of `useZones` is the only way in for the hot swap. */
export const World = defineScene("World", () => {
  useZones([Forest], { focus: () => ({ x: 0, y: 0 }), loadDistance: 10 });
});

export const start = startScenes;
