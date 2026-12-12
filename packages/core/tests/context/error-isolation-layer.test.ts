import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");

describe("error-isolation layer", () => {
  it("error-isolation lives in context and engine/error-isolation.ts is gone", () => {
    expect(existsSync(path.join(src, "context/error-isolation.ts"))).toBe(true);
    expect(existsSync(path.join(src, "engine/error-isolation.ts"))).toBe(false);
  });
});
