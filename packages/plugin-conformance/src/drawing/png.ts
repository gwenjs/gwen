/** Reads the PNG of a screenshot with the `zlib` of Node: 8-bit RGB or RGBA, not interlaced. */
import { inflateSync } from "node:zlib";
import type { Rgb } from "./cases.js";

/** A channel of a pixel may differ by this much, of 255. */
export const TOLERANCE = 24;

export interface Picture {
  readonly width: number;
  readonly height: number;
  /** Four bytes for each pixel, row by row. */
  readonly data: Uint8Array;
}

export const rgbAt = ({ width, data }: Picture, x: number, y: number): Rgb => {
  const at = (y * width + x) * 4;
  return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0];
};

export const differs = (a: Rgb, b: Rgb): boolean =>
  a.some((channel, i) => Math.abs(channel - (b[i] ?? 0)) > TOLERANCE);

/** The header and the inflated data of the file, or `undefined` when a chunk is wrong. */
function chunks(file: Buffer): { readonly header: Buffer; readonly rows: Buffer } | undefined {
  if (file.toString("latin1", 0, 8) !== "\x89PNG\r\n\x1a\n") return undefined;
  let header: Buffer | undefined;
  const packed: Buffer[] = [];
  for (let at = 8; at + 8 <= file.length; ) {
    const end = at + 8 + file.readUInt32BE(at);
    if (end + 4 > file.length) return undefined;
    const type = file.toString("latin1", at + 4, at + 8);
    if (type === "IHDR") header = file.subarray(at + 8, end);
    if (type === "IDAT") packed.push(file.subarray(at + 8, end));
    at = end + 4;
  }
  if (header?.length !== 13) return undefined;
  try {
    return { header, rows: inflateSync(Buffer.concat(packed)) };
  } catch {
    return undefined;
  }
}

/** What filter `filter` added to a byte, from the bytes left, above and above left of it. */
function predicted(filter: number, a: number, b: number, c: number): number {
  if (filter < 4) return filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : 0;
  const pa = Math.abs(b - c);
  const pb = Math.abs(a - c);
  const pc = Math.abs(a + b - 2 * c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** `undefined` for data that is not an 8-bit RGB or RGBA PNG. Never throws for it. */
export function readPng(bytes: Uint8Array): Picture | undefined {
  const file = chunks(Buffer.from(bytes));
  if (!file) return undefined;
  const { header, rows } = file;
  const [width, height, colour] = [header.readUInt32BE(0), header.readUInt32BE(4), header[9]];
  if (header[8] !== 8 || (colour !== 2 && colour !== 6) || header[12] !== 0) return undefined;
  const bpp = colour === 6 ? 4 : 3;
  const stride = width * bpp;
  if (rows.length !== height * (stride + 1)) return undefined;
  const data = new Uint8Array(width * height * 4).fill(255);
  let above = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const filter = rows[start] ?? 5;
    if (filter > 4) return undefined;
    const row = new Uint8Array(rows.subarray(start + 1, start + 1 + stride));
    // Filter 0 adds nothing. Plain loops: a tuple per byte or a `set` per pixel is too slow.
    if (filter > 0) {
      for (let i = 0; i < stride; i++) {
        const a = i < bpp ? 0 : (row[i - bpp] ?? 0);
        const c = i < bpp ? 0 : (above[i - bpp] ?? 0);
        row[i] = (row[i] ?? 0) + predicted(filter, a, above[i] ?? 0, c);
      }
    }
    if (bpp === 4) data.set(row, y * stride);
    else {
      // The alpha of `data` is 255 already.
      for (let i = 0, to = y * width * 4; i < stride; i += 3, to += 4) {
        data[to] = row[i] ?? 0;
        data[to + 1] = row[i + 1] ?? 0;
        data[to + 2] = row[i + 2] ?? 0;
      }
    }
    above = row;
  }
  return { width, height, data };
}
