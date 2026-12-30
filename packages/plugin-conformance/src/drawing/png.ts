/** Reads the PNG of a screenshot with the `zlib` of Node: 8-bit RGB or RGBA, not interlaced. */
import { inflateSync } from "node:zlib";

export interface Picture {
  readonly width: number;
  readonly height: number;
  /** Four bytes for each pixel, row by row. */
  readonly data: Uint8Array;
}

function refuse(cause?: unknown): never {
  // No error code yet: the code of this suite comes with `checkDrawing`.
  throw new Error("not an 8-bit RGB or RGBA PNG", { cause });
}

/** The header and the inflated data of the file. */
function chunks(file: Buffer): { readonly header: Buffer; readonly rows: Buffer } {
  if (file.toString("latin1", 0, 8) !== "\x89PNG\r\n\x1a\n") refuse();
  let header: Buffer | undefined;
  const packed: Buffer[] = [];
  for (let at = 8; at + 8 <= file.length; ) {
    const end = at + 8 + file.readUInt32BE(at);
    if (end + 4 > file.length) refuse();
    const type = file.toString("latin1", at + 4, at + 8);
    if (type === "IHDR") header = file.subarray(at + 8, end);
    if (type === "IDAT") packed.push(file.subarray(at + 8, end));
    at = end + 4;
  }
  if (header?.length !== 13) refuse();
  try {
    return { header, rows: inflateSync(Buffer.concat(packed)) };
  } catch (error) {
    return refuse(error);
  }
}

/** What filter `filter` added to a byte, from the bytes left, above and above left of it. */
function predicted(filter: number, a: number, b: number, c: number): number {
  if (filter < 4) return filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : 0;
  const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function readPng(bytes: Uint8Array): Picture {
  const { header, rows } = chunks(Buffer.from(bytes));
  const [width, height, colour] = [header.readUInt32BE(0), header.readUInt32BE(4), header[9]];
  if (header[8] !== 8 || (colour !== 2 && colour !== 6) || header[12] !== 0) refuse();
  const bpp = colour === 6 ? 4 : 3;
  const stride = width * bpp;
  if (rows.length !== height * (stride + 1)) refuse();
  const data = new Uint8Array(width * height * 4).fill(255);
  let above = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = rows[start] ?? 5;
    if (filter > 4) refuse();
    const row = new Uint8Array(rows.subarray(start + 1, start + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const [a, b, c] = [row[i - bpp] ?? 0, above[i] ?? 0, above[i - bpp] ?? 0];
      row[i] = (row[i] ?? 0) + predicted(filter, a, b, c);
    }
    for (let x = 0; x < width; x++) {
      data.set(row.subarray(x * bpp, x * bpp + bpp), (y * width + x) * 4);
    }
    above = row;
  }
  return { width, height, data };
}
