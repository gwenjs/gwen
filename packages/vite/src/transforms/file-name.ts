/** The name of an actor a module exports by default: its file, then a hash of its place. */

import { createHash } from "node:crypto";
import { posix } from "node:path";
import { pathWithoutQuery } from "../pipeline/parse.js";

/** `hero-k3f9` for `<root>/src/actors/hero.ts`. A file outside the root starts with `../`. */
export function fileName(id: string, root: string): string {
  const slashed = (path: string): string => path.replaceAll("\\", "/");
  const path = posix.relative(slashed(root), slashed(pathWithoutQuery(id)));
  const value = createHash("sha256").update(path).digest().readUInt32BE(0);
  // A letter first: `actor-<digits>` reads as a name core counted.
  const first = String.fromCharCode("a".charCodeAt(0) + (value % 26));
  const rest = (Math.floor(value / 26) % 36 ** 3).toString(36).padStart(3, "0");
  return `${posix.basename(path, posix.extname(path))}-${first}${rest}`;
}
