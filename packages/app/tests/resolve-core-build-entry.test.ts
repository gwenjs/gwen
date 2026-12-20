import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defineGwenModule, type AnyGwenModule } from "@gwenjs/kit/module";
import * as resolveEntry from "@gwenjs/app/resolve";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");

function declaring(name: string, build?: string): { mod: AnyGwenModule } {
  if (build === undefined) return { mod: defineGwenModule({ meta: { name }, setup: () => {} }) };
  return {
    mod: defineGwenModule({ meta: { name, coreBuild: { id: build } }, setup: () => {} }),
  };
}

describe("resolveCoreBuild on the resolve entry", () => {
  it("resolve entry exports resolveCoreBuild as a function", () => {
    expect(typeof resolveEntry.resolveCoreBuild).toBe("function");
  });

  it("first declared core build wins and declarations keep load order", () => {
    expect(typeof resolveEntry.resolveCoreBuild).toBe("function");
    const { resolution } = resolveEntry.resolveCoreBuild(
      [declaring("local:a", "physics2d"), declaring("local:b", "physics3d")],
      undefined,
    );
    expect(resolution.build).toBe("physics2d");
    expect(resolution.declarations).toEqual([
      { module: "local:a", build: "physics2d" },
      { module: "local:b", build: "physics3d" },
    ]);
  });

  it("no declaration gives the explicit build, else light, with no issue", () => {
    expect(typeof resolveEntry.resolveCoreBuild).toBe("function");
    const none = resolveEntry.resolveCoreBuild([declaring("local:plain")], undefined);
    expect(none.resolution).toEqual({ build: "light", declarations: [] });
    expect(none.issues).toEqual([]);
    const explicit = resolveEntry.resolveCoreBuild([], "physics3d");
    expect(explicit.resolution).toEqual({ build: "physics3d", declarations: [] });
    expect(explicit.issues).toEqual([]);
  });

  it("two different builds give one engine.variant issue", () => {
    expect(typeof resolveEntry.resolveCoreBuild).toBe("function");
    const { issues } = resolveEntry.resolveCoreBuild(
      [declaring("local:a", "physics2d"), declaring("local:b", "physics3d")],
      undefined,
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      path: "engine.variant",
      owner: "local:b",
      conflictsWith: "local:a",
    });
  });

  it("explicit variant against the declared build gives one engine.variant issue", () => {
    expect(typeof resolveEntry.resolveCoreBuild).toBe("function");
    const { issues } = resolveEntry.resolveCoreBuild(
      [declaring("local:a", "physics2d")],
      "physics3d",
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      path: "engine.variant",
      owner: "@gwenjs/app",
      conflictsWith: "local:a",
    });
  });

  it("public api snapshot lists resolveCoreBuild and its two types for ./resolve", () => {
    const snapshot: unknown = JSON.parse(
      readFileSync(join(appDir, "public-api.snap.json"), "utf8"),
    );
    const entry =
      typeof snapshot === "object" && snapshot !== null && "./resolve" in snapshot
        ? snapshot["./resolve"]
        : null;
    expect(entry).toMatchObject({
      values: expect.arrayContaining(["resolveCoreBuild"]),
      types: expect.arrayContaining(["CoreBuildDeclaration", "CoreBuildResolution"]),
    });
    const readme = readFileSync(join(appDir, "README.md"), "utf8");
    const region = readme
      .split("<!-- readme-exports:start ./resolve")[1]
      ?.split("<!-- readme-exports:end -->")[0];
    expect(region).toContain("`resolveCoreBuild`");
    expect(region).toContain("`CoreBuildDeclaration`");
    expect(region).toContain("`CoreBuildResolution`");
  });

  it("resolveCoreBuild TSDoc documents loaded, explicit, issues and no module setup", () => {
    const source = readFileSync(join(appDir, "src", "core-build.ts"), "utf8");
    const before = source.split("export function resolveCoreBuild")[0] ?? "";
    const doc = before.slice(before.lastIndexOf("/**"));
    expect(doc).toContain("@param loaded");
    expect(doc).toContain("@param explicit");
    expect(doc).toContain("issues");
    expect(doc).toContain("setup");
  });
});
