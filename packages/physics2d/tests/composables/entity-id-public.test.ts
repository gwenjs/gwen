import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../../src/composables");

const callers: readonly (readonly [string, string, number])[] = [
  ["on-contact.ts", "tryUseEntityId()", 1],
  ["on-sensor.ts", "tryUseEntityId()", 1],
];

describe("physics2d public actor entry", () => {
  it("composables read the entity through the public actor entry", () => {
    for (const [file, call, times] of callers) {
      const text = readFileSync(join(dir, file), "utf8");
      expect(text.split(call).length - 1, file).toBe(times);
      expect(text.includes('from "@gwenjs/core/internal"'), file).toBe(false);
    }
  });
});
