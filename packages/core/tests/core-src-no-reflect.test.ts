/**
 * The runtime source of the package reads and calls members with typed code only. The word
 * is banned from `src` everywhere: code, comments and JSDoc.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "src");

describe("core source", () => {
  it("packages/core/src holds no Reflect", () => {
    const offenders: string[] = [];
    for (const entry of readdirSync(SRC, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = join(entry.parentPath, entry.name);
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (line.includes("Reflect")) offenders.push(`${file.slice(SRC.length + 1)}:${index + 1}`);
      });
    }

    expect(offenders).toEqual([]);
  });
});
