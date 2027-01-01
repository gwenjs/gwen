/**
 * A small renderer of `#gwen/backdrop` on a canvas: the maps of tiles only. It computes its own
 * places. `?fault=` plants one fault in it.
 */
import { useEngine } from "@gwenjs/core";
import { getCurrentScope } from "@gwenjs/kit";
import { readCameraPose } from "@gwenjs/renderer-core";
import type { BackdropEntry, TilesLook } from "@gwenjs/schema";

const fault = new URLSearchParams(location.search).get("fault");

const screen = document.body.appendChild(document.createElement("canvas"));
screen.style.cssText = "position:fixed;left:0;top:0";
document.body.style.cssText = "margin:0;background:#000";
interface Map2 {
  readonly look: TilesLook;
  readonly image: HTMLImageElement;
  readonly since: number;
}

const maps = new Set<Map2>();
let engine: ReturnType<typeof useEngine> | undefined;

/** Draws the tiles of a map. (0, 0) of the world is at `x`, `y` of the context. */
function paint(
  context: CanvasRenderingContext2D,
  { look, image }: Map2,
  x: number,
  y: number,
  scale: number,
): void {
  const { grid, at = [0, 0] } = look;
  const { mapWidthTiles: columns, mapHeightTiles: rows, tileSizePx: size = 16 } = grid;
  const over = fault === "overlap" ? 1 : 0;
  const beside = fault === "neighbour" ? 1 : 0;
  // "plain": each tile is drawn from its bottom right quarter alone.
  const cut = fault === "plain" ? size / 2 : 0;
  const line = fault === "unrounded" ? (exact: number) => exact : Math.round;
  context.imageSmoothingEnabled = false;
  for (let row = 0; row < rows; row += 1) {
    const read = fault === "flipped" ? rows - 1 - row : row;
    const top = line(y + (at[1] + row * size) * scale);
    const bottom = line(y + (at[1] + (row + 1) * size) * scale);
    for (let column = 0; column < columns; column += 1) {
      // "filled": a tile in every hole.
      const number = grid.tiles[read * columns + column] || (fault === "filled" ? 1 : 0);
      if (number === 0) continue;
      const tile = fault === "off-by-one" ? number % 8 : number - 1;
      const left = line(x + (at[0] + column * size) * scale);
      const right = line(x + (at[0] + (column + 1) * size) * scale);
      context.drawImage(
        image,
        (tile % 4) * size + beside + cut,
        Math.floor(tile / 4) * size + cut,
        size - cut,
        size - cut,
        left - over,
        top - over,
        right - left + over,
        bottom - top + over,
      );
    }
  }
}

/** What a camera that turns sees, drawn straight. */
const straight = document.createElement("canvas");

function draw(context: CanvasRenderingContext2D, map: Map2): void {
  const camera = engine?.tryInject("cameraManager")?.get("main");
  if (!engine || !camera) return;
  const [cameraX, cameraY, , , , turn, zoom] = readCameraPose(engine, camera);
  const { width, height } = screen;
  const scale = zoom * devicePixelRatio;
  /** The map in a space of `across` by `down` pixels, the place (`x`, `y`) at its centre. */
  const centred = (
    target: CanvasRenderingContext2D,
    across: number,
    down: number,
    x = cameraX,
    y = cameraY,
  ): void => paint(target, map, across / 2 - x * scale, down / 2 - y * scale, scale);
  // "upright": the map does not turn. "counter-turn": it turns the other way.
  const angle = fault === "upright" ? 0 : fault === "counter-turn" ? -turn : turn;
  if (angle === 0) return centred(context, width, height);
  // "off-pivot": the map turns around the origin of the world, not around the camera.
  const [pivotX, pivotY] = fault === "off-pivot" ? [0, 0] : [cameraX, cameraY];
  const away = Math.hypot(cameraX - pivotX, cameraY - pivotY) * scale;
  context.save();
  context.translate(
    width / 2 + (pivotX - cameraX) * scale,
    height / 2 + (pivotY - cameraY) * scale,
  );
  context.rotate(-angle);
  // "tiled-turn": each tile is turned on its own.
  if (fault === "tiled-turn") centred(context, 0, 0);
  else {
    const side = 2 * Math.ceil(Math.hypot(width, height) / 2 + away);
    straight.width = straight.height = side;
    const target = straight.getContext("2d");
    if (target) centred(target, side, side, pivotX, pivotY);
    context.imageSmoothingEnabled = false;
    context.drawImage(straight, -side / 2, -side / 2);
  }
  context.restore();
}

function frame(): void {
  const width = innerWidth * devicePixelRatio;
  const height = innerHeight * devicePixelRatio;
  if (screen.width !== width || screen.height !== height) {
    [screen.width, screen.height] = [width, height];
    screen.style.width = `${innerWidth}px`;
    screen.style.height = `${innerHeight}px`;
  }
  const context = screen.getContext("2d");
  if (context) {
    context.fillStyle = "#000";
    context.fillRect(0, 0, width, height);
    for (const map of maps) {
      // "late": a picture that takes its time. "never": it does not come.
      const wait = fault === "late" ? 700 : 0;
      const there = map.image.complete && map.image.naturalWidth > 0;
      if (there && fault !== "never" && performance.now() - map.since >= wait) draw(context, map);
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

export const useTiles: BackdropEntry["useTiles"] = (look) => {
  engine = useEngine();
  const image = new Image();
  image.src = look.image.url ?? "";
  const map = { look, image, since: performance.now() };
  maps.add(map);
  getCurrentScope()?.onCleanup(() => maps.delete(map));
  return { set: () => {} };
};

export const useScenery: BackdropEntry["useScenery"] = () => ({ set: () => {} });
