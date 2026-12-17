import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreSrc = fileURLToPath(new URL("../../src/", import.meta.url));
const optionsFile = fileURLToPath(new URL("../../../schema/src/scene-options.ts", import.meta.url));

/** Every `.ts` file under `dir`. */
function tsFilesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...tsFilesUnder(path));
    else if (entry.name.endsWith(".ts")) found.push(path);
  }
  return found;
}

/** The keys of the `readonly <key>?:` lines in the body of `export interface GwenSceneOptions`. */
function declaredKeys(text: string): string[] {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith("export interface GwenSceneOptions {"));
  if (start === -1) throw new Error("scene-options.ts has no GwenSceneOptions interface");
  const keys: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("}")) break;
    const match = /^ {2}readonly (\w+)\?:/.exec(line);
    if (match?.[1] !== undefined) keys.push(match[1]);
  }
  return keys;
}

describe("core and the scene options", () => {
  it("core holds no satellite option name and scene-options.ts declares the five core keys", () => {
    expect(existsSync(optionsFile), `${optionsFile} exists`).toBe(true);
    expect(declaredKeys(readFileSync(optionsFile, "utf8")).sort()).toEqual(
      ["canEnter", "clock", "keepAlive", "overlay", "preload"].sort(),
    );
    const holders = tsFilesUnder(coreSrc).filter((file) =>
      readFileSync(file, "utf8").includes("freezeCoveredUi"),
    );
    expect(holders).toEqual([]);
  });
});
