import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import * as api from "../src";

const OLD_NAME = "Physics2DStaleEntityError";
const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("physics2d stale entity export", () => {
  it("physics2d does not export Physics2DStaleEntityError", () => {
    expect(Object.keys(api)).not.toContain(OLD_NAME);
    const snapshot = readFileSync(path.join(pkgRoot, "public-api.snap.json"), "utf8");
    expect(snapshot).not.toContain(OLD_NAME);
  });
});
