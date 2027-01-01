/** A map drawn by the painter of `@gwenjs/renderer-core` alone, with no renderer and no gap. */
import * as renderer from "@gwenjs/renderer-core";

/** The sheet, 4 tiles of 16 pixels on a row, one colour each. The map uses 1, 3, 9 and 11. */
const SHEET = [
  "#ff0000",
  "#00ffff",
  "#00ff00",
  "#800000",
  "#008000",
  "#000080",
  "#808000",
  "#800080",
  "#0000ff",
  "#008080",
  "#ffff00",
  "#808080",
  "#ff8000",
  "#80ff00",
  "#0080ff",
  "#ffffff",
];

async function sheet(): Promise<HTMLImageElement> {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [64, 64];
  const context = canvas.getContext("2d");
  SHEET.forEach((colour, tile) => {
    if (context === null) return;
    context.fillStyle = colour;
    context.fillRect((tile % 4) * 16, Math.floor(tile / 4) * 16, 16, 16);
  });
  const image = new Image();
  image.src = canvas.toDataURL();
  await image.decode();
  return image;
}

/** Four chunks by four, and no two tiles side by side alike. */
const grid = {
  mapWidthTiles: 64,
  mapHeightTiles: 64,
  tiles: Array.from({ length: 64 * 64 }, (_, at) => {
    const [column, row] = [at % 64, Math.floor(at / 64)];
    return [1, 3, 9, 11][(column % 2) + 2 * (row % 2)] ?? 0;
  }),
};

const hex = (value: number): string => value.toString(16).padStart(2, "0");

export async function draw(zooms: readonly number[]): Promise<string[][]> {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [320, 240];
  const context = canvas.getContext("2d");
  if (context === null) return [];
  const painter = renderer.createBackdropPainter?.();
  const ref = { kind: "image", key: "sheet", url: "sheet.png" } as const;
  const backdrop = {
    rank: 0,
    smooth: false,
    style: { at: [-512, -512] as const },
    present: true,
    cells: painter?.chunksOf(grid, await sheet(), { ref, width: 64, height: 64 }),
    // A refusal of the browser fails the test.
    fail: (error: unknown) => {
      throw error;
    },
  };
  return zooms.map((zoom) => {
    // The centre of the view is where 4 chunks meet, and the camera is between two pixels.
    const view = { x: 1 / 3, y: 0.7, zoom, density: 1, width: 320, height: 240, angle: 0 };
    context.fillStyle = "#000000";
    context.fillRect(0, 0, 320, 240);
    painter?.beginPicture();
    painter?.draw(context, view, [backdrop]);
    const { data } = context.getImageData(0, 0, 320, 240);
    const colours = new Set<string>();
    for (let at = 0; at < data.length; at += 4) {
      colours.add(`#${hex(data[at] ?? 0)}${hex(data[at + 1] ?? 0)}${hex(data[at + 2] ?? 0)}`);
    }
    return [...colours].sort();
  });
}
