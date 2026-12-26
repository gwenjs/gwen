/**
 * The physics packages keep no contact test seam: `onContact` is the one of
 * `@gwenjs/physics-core`, and nothing clears its list.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packages = fileURLToPath(new URL("../../", import.meta.url));

/** Every TypeScript file of both physics `src` folders, relative to `packages/`. */
function sources(): { file: string; code: string }[] {
  return ["physics2d", "physics3d"].flatMap((name) => {
    const src = join(packages, name, "src");
    return readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".ts"))
      .map((path) => join(src, path))
      .map((path) => ({ file: relative(packages, path), code: readFileSync(path, "utf8") }));
  });
}

/** The files of both physics `src` folders that match `pattern`. */
function matching(pattern: RegExp): string[] {
  return sources()
    .filter(({ code }) => pattern.test(code))
    .map(({ file }) => file);
}

/** The code of one file of `packages/`, without comments, on one line. */
function statements(file: string): string {
  return readFileSync(join(packages, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

describe("contact test seams", () => {
  it("no contact test seam is left in either physics source", () => {
    expect(matching(/_dispatchContactEvent|_clearContactCallbacks/)).toEqual([]);
    expect(existsSync(join(packages, "physics3d/src/composables/on-contact.ts"))).toBe(false);
    expect(statements("physics3d/src/composables/index.ts")).toContain(
      'export { onContact } from "@gwenjs/physics-core";',
    );
  });

  it("neither physics package declares its own contact clear", () => {
    expect(matching(/\b(function|const|let|var)\s+clearEngineContacts\b/)).toEqual([]);
    expect(existsSync(join(packages, "physics2d/src/composables/on-contact.ts"))).toBe(false);
    expect(statements("physics2d/src/composables/index.ts")).toContain(
      "export const onContact: (cb: (other: EntityId, contact: Contact2D) => void) => void = ownContact;",
    );
  });
});
