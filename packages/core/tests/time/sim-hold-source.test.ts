import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");
const SIM_HOLD_FILE = "engine/sim-hold.ts";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

describe("sim-hold source", () => {
  it("every value export of sim-hold.ts is read by another source file", () => {
    const own = path.join(src, SIM_HOLD_FILE);
    const exported = [
      ...readFileSync(own, "utf8").matchAll(/^export (?:const|function) (\w+)/gm),
    ].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));
    const others = sourceFiles(src)
      .filter((file) => file !== own)
      .map((file) => readFileSync(file, "utf8"));
    const unread = exported.filter((name) => !others.some((text) => text.includes(name)));
    expect(unread).toEqual([]);
  });
});
