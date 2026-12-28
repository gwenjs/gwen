/**
 * The types of the contract entries (`#gwen/<entry>`) for the author of a kit, who has no
 * `.gwen/` folder: `@gwenjs/vite/virtual` declares them.
 */

import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { writeVirtualTypes } from "../src/virtual-types.js";

const require = createRequire(import.meta.url);
const tsc = path.join(path.dirname(require.resolve("typescript/package.json")), "bin", "tsc");
const viteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** A kit that uses both entries, gets one colour wrong and one name wrong. */
const SOURCES: Readonly<Record<string, string>> = {
  "src/good.ts": [
    'import { useHudText } from "#gwen/hud";',
    'import { useBox } from "#gwen/visual";',
    "type IsAny<T> = 0 extends 1 & T ? true : false;",
    "export const boxIsAny: IsAny<typeof useBox> = false;",
    "export const hudIsAny: IsAny<typeof useHudText> = false;",
    'useBox({ w: 1, h: 1, color: "#fff" }).set({ color: "#102030" });',
    'useHudText("score", "top-left").set("1");',
  ].join("\n"),
  "src/bad-colour.ts": [
    'import { useBox } from "#gwen/visual";',
    'useBox({ w: 1, h: 1, color: "#ggg" });',
  ].join("\n"),
  "src/unknown.ts": [
    'import { useNothing } from "#gwen/visual";',
    "export const nothing = useNothing;",
  ].join("\n"),
};

function inTempDir<T>(body: (root: string) => T): T {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-virtual-contracts-")));
  try {
    return body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The members of `GwenContractEntries`, read from the source of schema. */
function contractKeys(): string[] {
  const file = path.resolve(viteRoot, "../schema/src/contract-entries.ts");
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  return source.statements
    .filter(ts.isInterfaceDeclaration)
    .filter((node) => node.name.text === "GwenContractEntries")
    .flatMap((node) => node.members.map((member) => member.name?.getText(source) ?? ""))
    .sort();
}

describe("contract entry types of the virtual types", () => {
  it("a kit types the two entries from the virtual types", () => {
    const { errors, output } = inTempDir((root) => {
      for (const [file, text] of Object.entries(SOURCES)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), `${text}\n`);
      }
      writeFileSync(path.join(root, "package.json"), '{ "type": "module" }\n');
      mkdirSync(path.join(root, "node_modules", "@gwenjs"), { recursive: true });
      symlinkSync(viteRoot, path.join(root, "node_modules", "@gwenjs", "vite"), "dir");
      writeFileSync(
        path.join(root, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "bundler",
            lib: ["ES2022", "DOM"],
            strict: true,
            verbatimModuleSyntax: true,
            skipLibCheck: true,
            noEmit: true,
            types: ["@gwenjs/vite/virtual"],
          },
          include: ["src"],
        }),
      );
      let output = "";
      try {
        const args = [tsc, "-p", "tsconfig.json", "--pretty", "false"];
        execFileSync(process.execPath, args, { cwd: root, encoding: "utf8" });
      } catch (error) {
        if (typeof error !== "object" || error === null || !("stdout" in error)) throw error;
        output = String(error.stdout);
      }
      const errors = output
        .split("\n")
        .filter((line) => /error TS\d+/.test(line))
        .map((line) => line.replace(/(\(\d+,\d+\):)? ?error (TS\d+).*/, " $2").trim())
        .sort();
      return { errors, output };
    });

    expect(errors, output).toEqual(["src/bad-colour.ts TS2322", "src/unknown.ts TS2305"]);
  }, 120_000);

  it("the virtual types declare every key of GwenContractEntries", () => {
    const text = inTempDir((root) => {
      writeVirtualTypes(root);
      return readFileSync(path.join(root, "virtual.d.ts"), "utf8");
    });
    const declared = new Set(
      [...text.matchAll(/declare module "#gwen\/([^"]+)"/g)].map((match) => match[1]),
    );

    expect(contractKeys().length).toBeGreaterThan(0);
    expect(contractKeys().filter((key) => !declared.has(key))).toEqual([]);
  });
});
