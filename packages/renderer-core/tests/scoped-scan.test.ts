import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");

/** Every `.ts` file under `dir`, as a path relative to `src`. */
const listTs = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listTs(full);
    return entry.name.endsWith(".ts") ? [path.relative(src, full)] : [];
  });

// `x["_name"]` and `x._name` where `x` is not `this`; `layer-manager.ts` reads its own state.
const PRIVATE_READ = /\["_\w+"\]|(?<!\bthis)(?<=[\w)\]])\._\w+/;

describe("source scan of the scope-owned code", () => {
  it("src has no private read", () => {
    const files = listTs(src);
    const hits = files.flatMap((file) =>
      readFileSync(path.join(src, file), "utf8")
        .split("\n")
        .flatMap((line, index) => {
          const privateRead = file !== "layer-manager.ts" && PRIVATE_READ.test(line);
          return privateRead || line.includes("onCleanupIfActive") ? [`${file}:${index + 1}`] : [];
        }),
    );

    expect(hits).toEqual([]);
    expect(files).toContain("use-layer-parallax.ts");
  });
});
