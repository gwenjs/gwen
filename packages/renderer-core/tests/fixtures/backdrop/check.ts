import * as renderer from "@gwenjs/renderer-core";

// As a renderer calls it, once the picture of the map is loaded.
const fault = renderer.getTileGridFault(
  { tiles: [1], mapWidthTiles: 1, mapHeightTiles: 1 },
  { ref: { kind: "image", key: "sheet", url: "sheet.png" }, width: 16, height: 16 },
);
if (fault !== undefined) throw fault;
export const version = renderer.RENDERER_CONTRACT_VERSION;
