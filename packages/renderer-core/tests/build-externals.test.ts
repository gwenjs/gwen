import { describe, expect, it } from "vitest";
import config from "../vite.config.ts";

function matches(external: unknown, id: string): boolean {
  if (!Array.isArray(external)) return false;
  return external.some((rule) =>
    rule instanceof RegExp ? rule.test(id) : typeof rule === "string" ? rule === id : false,
  );
}

describe("vite build externals", () => {
  it("vite config keeps the engine entries external", () => {
    const external = config.build?.rollupOptions?.external;
    const ids = ["#gwen/core", "#gwen/system", "#gwen/actor", "@gwenjs/schema"];
    expect(ids.filter((id) => !matches(external, id))).toEqual([]);
  });
});
