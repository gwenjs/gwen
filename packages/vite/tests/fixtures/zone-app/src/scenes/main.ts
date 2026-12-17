import { defineScene } from "@gwenjs/core/scene";
import { defineZone } from "@gwenjs/core/zone";

const Forest = defineZone("Forest", {
  area: { x: 0, y: 0, width: 1024, height: 1024 },
  setup() {},
});

export const Main = defineScene("main", () => {
  console.log(Forest.zoneName);
});
