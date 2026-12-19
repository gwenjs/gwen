import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PAGE = new URL("../../../docs/api/kit.md", import.meta.url);

describe("kit page — module features", () => {
  it("kit.md shows function form and off", () => {
    const sections = readFileSync(PAGE, "utf8").split(/^## /m);
    const body = sections.find((part) => part.startsWith("Module features\n")) ?? "";
    for (const text of ["features(options)", "off: true", "VITE:FEATURE_OFF", "APP:CONFIG_INVALID"])
      expect(body).toContain(text);
  });
});
