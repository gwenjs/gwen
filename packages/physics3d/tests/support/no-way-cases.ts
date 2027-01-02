/**
 * Path requests with no way and requests on the edges of a grid, in one table.
 * Every coordinate is finite and inside the accepted bound, so no request throws.
 */
import type { Vec3 } from "@gwenjs/math";

import type { Pathfinding3DOptions, PathWaypoint3D } from "../../src/types/joints";

/** One request on one grid. */
export interface PathCase {
  readonly name: string;
  readonly grid: Pathfinding3DOptions;
  readonly from: Vec3;
  readonly to: Vec3;
}

/** A `width x 1 x depth` grid, cell size 1, origin 0, with a wall on each `[x, z]` of `walls`. */
export function flatGrid(
  width: number,
  depth: number,
  walls: readonly (readonly [number, number])[] = [],
): Pathfinding3DOptions {
  const grid = new Uint8Array(width * depth);
  for (const [x, z] of walls) grid[x + z * width] = 1;
  return { grid, width, height: 1, depth, cellSize: 1 };
}

function at(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

const open = flatGrid(3, 3);
const pillar = flatGrid(3, 3, [[1, 1]]);
const walledRow = flatGrid(3, 3, [
  [0, 1],
  [1, 1],
  [2, 1],
]);
const walledCorner = flatGrid(5, 5, [
  [3, 4],
  [4, 3],
]);

/** The goal is walkable and walls close it in. */
export const CLOSED_IN_CASES: readonly PathCase[] = [
  { name: "a wall across the grid", grid: walledRow, from: at(1, 0, 0), to: at(1, 0, 2) },
  { name: "a walled corner", grid: walledCorner, from: at(0, 0, 0), to: at(4, 0, 4) },
];

/** An end is a wall cell. */
export const IN_WALL_CASES: readonly PathCase[] = [
  { name: "start in a wall", grid: pillar, from: at(1, 0, 1), to: at(0, 0, 0) },
  { name: "goal in a wall", grid: pillar, from: at(0, 0, 0), to: at(1, 0, 1) },
  { name: "start is the goal, in a wall", grid: pillar, from: at(1, 0, 1), to: at(1, 0, 1) },
];

/** An end is outside a 3x1x3 grid. */
export const OUTSIDE_CASES: readonly PathCase[] = [
  { name: "goal at x = width", grid: open, from: at(0, 0, 0), to: at(3, 0, 0) },
  { name: "goal far past x", grid: open, from: at(0, 0, 0), to: at(900, 0, 0) },
  { name: "start one cell beside the grid", grid: open, from: at(-1, 0, 0), to: at(2, 0, 0) },
  { name: "start rounds from -0.5", grid: open, from: at(-0.5, 0, 0), to: at(2, 0, 0) },
  { name: "goal rounds from width - 0.5", grid: open, from: at(0, 0, 0), to: at(2.5, 0, 0) },
  { name: "goal at y = height", grid: open, from: at(0, 0, 0), to: at(2, 1, 0) },
  { name: "start under the grid", grid: open, from: at(0, -1, 0), to: at(2, 0, 0) },
  { name: "goal at z = -1", grid: open, from: at(0, 0, 0), to: at(0, 0, -1) },
  { name: "goal at z = depth", grid: open, from: at(0, 0, 0), to: at(0, 0, 3) },
  { name: "start is the goal, outside", grid: open, from: at(3, 0, 0), to: at(3, 0, 0) },
];

/** One request and the exact path it answers. */
export interface ExpectedCase extends PathCase {
  readonly path: readonly PathWaypoint3D[];
}

/** A 3x4x5 open grid whose cell size is not 1 and whose origin is not 0. */
const edgeGrid: Pathfinding3DOptions = {
  grid: new Uint8Array(3 * 4 * 5),
  width: 3,
  height: 4,
  depth: 5,
  cellSize: 2,
  origin: { x: 10, y: -4, z: 6 },
};

/** The centre of cell (1, 1, 1), the other end of each edge request. */
const other = at(12, -2, 8);

/**
 * One side of one axis. Only the `axis` coordinate of {@link other} changes. `inside` still
 * rounds onto the edge cell, `outside` is the first value that rounds past it. `path` runs from
 * {@link other} to the edge cell.
 */
interface Edge {
  readonly axis: "x" | "y" | "z";
  readonly inside: number;
  readonly outside: number;
  readonly path: readonly PathWaypoint3D[];
}

const edges: readonly Edge[] = [
  { axis: "x", inside: 9.25, outside: 9, path: [other, at(10, -2, 8)] },
  { axis: "x", inside: 14.75, outside: 15, path: [other, at(14, -2, 8)] },
  { axis: "y", inside: -4.75, outside: -5, path: [other, at(12, -4, 8)] },
  { axis: "y", inside: 2.75, outside: 3, path: [other, at(12, 0, 8), at(12, 2, 8)] },
  { axis: "z", inside: 5.25, outside: 5, path: [other, at(12, -2, 6)] },
  {
    axis: "z",
    inside: 14.75,
    outside: 15,
    path: [other, at(12, -2, 10), at(12, -2, 12), at(12, -2, 14)],
  },
];

/** The point as goal, then as start. A point outside the grid has no path either way. */
function bothEnds(
  name: string,
  point: Vec3,
  path: readonly PathWaypoint3D[],
): readonly ExpectedCase[] {
  return [
    { name: `${name}, as goal`, grid: edgeGrid, from: other, to: point, path },
    {
      name: `${name}, as start`,
      grid: edgeGrid,
      from: point,
      to: other,
      path: [...path].reverse(),
    },
  ];
}

/** On each axis and side: the last point inside the grid, then the first point outside it. */
export const EDGE_CASES: readonly ExpectedCase[] = edges.flatMap(
  ({ axis, inside, outside, path }) => [
    ...bothEnds(`${axis} = ${inside}`, { ...other, [axis]: inside }, path),
    ...bothEnds(`${axis} = ${outside}`, { ...other, [axis]: outside }, []),
  ],
);
