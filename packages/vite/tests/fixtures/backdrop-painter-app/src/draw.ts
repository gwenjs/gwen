/** What the painter of `@gwenjs/renderer-core` draws alone, with no renderer and no gap. */
import * as renderer from "@gwenjs/renderer-core";
import type { Backdrop, BackdropGrid, BackdropView } from "@gwenjs/renderer-core";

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

/** The canvases that the page itself makes: none of them is one of a painter. */
export const own = new WeakSet<HTMLCanvasElement>();

async function sheet(): Promise<HTMLImageElement> {
  const canvas = document.createElement("canvas");
  own.add(canvas);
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

/** The centre of the view is where 4 chunks meet, and the camera is between two pixels. */
const VIEW = { x: 1 / 3, y: 0.7, density: 1, width: 320, height: 240, angle: 0 };

export const backdrop = (
  cells: BackdropGrid | undefined,
  at: readonly [number, number],
): Backdrop => ({
  rank: 0,
  smooth: false,
  style: { at },
  present: true,
  cells,
  // A refusal of the browser fails the test.
  fail: (error) => {
    throw error;
  },
});

export const mapOf = async (painter = renderer.createBackdropPainter?.()): Promise<Backdrop> => {
  const ref = { kind: "image", key: "sheet", url: "sheet.png" } as const;
  const cells = painter?.chunksOf(grid, await sheet(), { ref, width: 64, height: 64 });
  return backdrop(cells, [-512, -512]);
};

type Pixel = (x: number, y: number) => string;

export const SIZE = VIEW;

/** A black screen, then one picture of the painter. Gives the colour of each of its pixels. */
export function screen(painter = renderer.createBackdropPainter?.()) {
  const canvas = document.createElement("canvas");
  own.add(canvas);
  [canvas.width, canvas.height] = [VIEW.width, VIEW.height];
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return (view: BackdropView, one: Backdrop): Pixel => {
    if (context === null) return () => "no context";
    context.fillStyle = "#000000";
    context.fillRect(0, 0, view.width, view.height);
    painter?.beginPicture();
    painter?.draw(context, view, [one]);
    const { data } = context.getImageData(0, 0, view.width, view.height);
    return (x, y) => {
      const at = (y * view.width + x) * 4;
      return `#${hex(data[at] ?? 0)}${hex(data[at + 1] ?? 0)}${hex(data[at + 2] ?? 0)}`;
    };
  };
}

export const coloursOf = (pixel: Pixel): string[] => {
  const colours = new Set<string>();
  for (let y = 0; y < VIEW.height; y += 1) {
    for (let x = 0; x < VIEW.width; x += 1) colours.add(pixel(x, y));
  }
  return [...colours].sort();
};

/** The colour of the tile of the map at a column and a row. */
const tileAt = (column: number, row: number): string =>
  SHEET[(grid.tiles[row * 64 + column] ?? 0) - 1] ?? "no tile";

const channels = (colour: string): number[] =>
  [1, 3, 5].map((from) => Number.parseInt(colour.slice(from, from + 2), 16));

/** Half of each, as a browser rounds it: one more or one less on a channel. */
const isAverage = (colour: string, one: string, other: string): boolean => {
  const [first, second] = [channels(one), channels(other)];
  return channels(colour).every(
    (value, at) => Math.abs(value - ((first[at] ?? 0) + (second[at] ?? 0)) / 2) <= 1,
  );
};

/** The tiles that the pixel `at` touches on one axis: one, or the two of a line. */
const touched = (at: number, origin: number, size: number): number[] => [
  ...new Set([
    Math.floor((at - origin) / size + 1e-6),
    Math.floor((at + 1 - origin) / size - 1e-6),
  ]),
];

export async function draw(zooms: readonly number[]): Promise<Straight[]> {
  const one = await mapOf();
  const paint = screen();
  return zooms.map((zoom) => {
    const pixel = paint({ ...VIEW, zoom }, one);
    const [left, top] = [
      VIEW.width / 2 + (-512 - VIEW.x) * zoom,
      VIEW.height / 2 + (-512 - VIEW.y) * zoom,
    ];
    let [mixed, wrong] = [0, 0];
    for (let y = 0; y < VIEW.height; y += 1) {
      const rows = touched(y, top, 16 * zoom);
      for (let x = 0; x < VIEW.width; x += 1) {
        const columns = touched(x, left, 16 * zoom);
        const colour = pixel(x, y);
        if (rows.some((row) => columns.some((column) => tileAt(column, row) === colour))) continue;
        // Two tiles side by side: of a row, or of a column.
        const [a = 0, b = a] = columns;
        const [c = 0, d = c] = rows;
        const half =
          rows.some((row) => isAverage(colour, tileAt(a, row), tileAt(b, row))) ||
          columns.some((column) => isAverage(colour, tileAt(column, c), tileAt(column, d)));
        if (half) mixed += 1;
        else wrong += 1;
      }
    }
    return { colours: coloursOf(pixel), mixed, wrong };
  });
}

/** The camera turns: each tile whose middle is on the screen is read there. */
export async function turned(
  turns: readonly (readonly [angle: number, zoom: number])[],
): Promise<Turned[]> {
  const painter = renderer.createBackdropPainter?.();
  const one = await mapOf(painter);
  const paint = screen(painter);
  return turns.map(([angle, zoom]) => {
    const pixel = paint({ ...VIEW, angle, zoom }, one);
    const [cos, sin] = [Math.cos(-angle) * zoom, Math.sin(-angle) * zoom];
    let [seen, misplaced] = [0, 0];
    for (let at = 0; at < grid.tiles.length; at += 1) {
      const [column, row] = [at % 64, Math.floor(at / 64)];
      const across = column * 16 + 8 - 512 - VIEW.x;
      const down = row * 16 + 8 - 512 - VIEW.y;
      const x = Math.floor(VIEW.width / 2 + across * cos - down * sin);
      const y = Math.floor(VIEW.height / 2 + across * sin + down * cos);
      if (x < 0 || x >= VIEW.width || y < 0 || y >= VIEW.height) continue;
      seen += 1;
      if (pixel(x, y) !== tileAt(column, row)) misplaced += 1;
    }
    // A view holds 12 tiles at least, at the nearest zoom of the test.
    return { colours: coloursOf(pixel), several: seen >= 12, misplaced };
  });
}

/** A picture of one colour, repeated on both axes: every other colour is the background. */
export async function repeated(zooms: readonly number[]): Promise<string[][]> {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [5, 7];
  const context = canvas.getContext("2d");
  if (context === null) return [];
  context.fillStyle = "#0000ff";
  context.fillRect(0, 0, 5, 7);
  const image = new Image();
  image.src = canvas.toDataURL();
  await image.decode();
  const painter = renderer.createBackdropPainter?.();
  const one = backdrop(painter?.copiesOf?.(image, "both"), [-7.3, 11.7]);
  const paint = screen(painter);
  return zooms.map((zoom) => coloursOf(paint({ ...VIEW, zoom }, one)));
}
