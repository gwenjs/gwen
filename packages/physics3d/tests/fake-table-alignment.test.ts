import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, expectTypeOf, it } from "vitest";

import type { Physics3DWasmBridge } from "../src/plugin/bridge";
import { PHYSICS3D_WASM_EXPORTS } from "../src/plugin/wasm-export-names";
import { fullBridge } from "./support/full-bridge";
import { dropExport, fakeBridge, fakeTable } from "./support/fake-table";
import * as support from "./support/fake-table";
import { partialBridge } from "./support/partial-bridge";

/** A `physics3d_step` fake with two parameters, as written: `length` is 2 at run time. */
function stepWithTwoParameters(a: number, b?: number): void {
  void a;
  void b;
}

/** An export table with one key the physics3d build does not have, and one real export. */
function tableWithInventedKey() {
  return { physics3d_step: () => undefined, physics3d_invented: () => 0 };
}

describe("fake table alignment (physics3d)", () => {
  it("invented export", () => {
    expect(() => fakeTable(tableWithInventedKey())).toThrow(
      "physics3d_invented: not an export of the physics3d build",
    );
    expect(Object.keys(fakeTable())).toHaveLength(PHYSICS3D_WASM_EXPORTS.length);
    expect(Object.keys(fakeTable(fullBridge))).toHaveLength(PHYSICS3D_WASM_EXPORTS.length);
  });

  it("wrong arity both counts", () => {
    expect(() => fakeTable({ physics3d_step: stepWithTwoParameters })).toThrow(
      "physics3d_step: fake takes 2 arguments, the build takes 1",
    );
    const equal = fakeTable({ physics3d_step: (delta: number) => void delta });
    const fewer = fakeTable({ physics3d_step: () => undefined });
    const none = fakeTable({ physics3d_step: () => undefined });
    expect([equal, fewer, none].map((table) => typeof table.physics3d_step)).toEqual([
      "function",
      "function",
      "function",
    ]);
    expect(equal.physics3d_step.length).toBe(1);
    expect(none.physics3d_step.length).toBe(0);
  });

  it("undeclared and declared absence", () => {
    expect(() => fakeTable({ physics3d_add_body: undefined })).toThrow(
      "physics3d_add_body: missing and not declared absent",
    );
    const absent = ["physics3d_add_body"] as const;
    expect(typeof fakeTable({}, { absent }).physics3d_add_body).toBe("undefined");
    expect(typeof fakeTable({ physics3d_add_body: undefined }, { absent }).physics3d_add_body).toBe(
      "undefined",
    );
    expect(() => fakeTable({ physics3d_add_body: () => true }, { absent })).toThrow(
      "physics3d_add_body: declared absent but present",
    );
    expect(typeof fakeTable({}, { absent: PHYSICS3D_WASM_EXPORTS }).physics3d_step).toBe(
      "undefined",
    );
  });

  it("dropExport then tryInject", () => {
    const table = fakeTable();
    const bridge = fakeBridge(table);
    dropExport(table, "physics3d_add_body");
    expect(bridge.tryInject("wasm:bridge")).toBe(bridge.service);
    expect(bridge.tryInject("other")).toBeUndefined();
    Reflect.deleteProperty(table, "physics3d_step");
    expect(() => bridge.tryInject("wasm:bridge")).toThrow(
      "physics3d_step: missing and not declared absent",
    );
    expect(bridge.tryInject("other")).toBeUndefined();
  });

  it("partialBridge names and arity", () => {
    expect(() => partialBridge(tableWithInventedKey())).toThrow(
      "physics3d_invented: not an export of the physics3d build",
    );
    expect(() => partialBridge({ physics3d_step: stepWithTwoParameters })).toThrow(
      "physics3d_step: fake takes 2 arguments, the build takes 1",
    );
    const partial = { physics3d_step: () => undefined };
    expect(partialBridge(partial)).toBe(partial);
  });

  it("extensions and type", () => {
    const table = fakeTable();
    expect(() => Object.defineProperty(table, "physics3d_invented", { value: 1 })).toThrow(
      TypeError,
    );
    const replacement = () => undefined;
    table.physics3d_step = replacement;
    expect(table.physics3d_step).toBe(replacement);
    // The type of the exports comes from the bridge type: an invented key does not compile.
    expectTypeOf<keyof NonNullable<Parameters<typeof fakeTable>[0]>>().toEqualTypeOf<
      keyof Physics3DWasmBridge
    >();
  });
});

/** The ticket files of #945 in this package, from the package root. This list never grows. */
const TICKET_FILES = [
  "bench/fallback.bench.ts",
  "tests/bulk-spawn.test.ts",
  "tests/colliders.test.ts",
  "tests/collision-events.test.ts",
  "tests/compound-collider.test.ts",
  "tests/entity-api.test.ts",
  "tests/fallback.test.ts",
  "tests/gaps.test.ts",
  "tests/systems.test.ts",
  "tests/wasm-backend.test.ts",
];

/** The ticket files still to convert: each still holds the core internal entry. A converted file leaves. */
const UNCONVERTED: string[] = [];

/** The ticket files converted to `fakeTable`: none holds the core internal entry any more. */
const CONVERTED = [
  "bench/fallback.bench.ts",
  "tests/bulk-spawn.test.ts",
  "tests/colliders.test.ts",
  "tests/collision-events.test.ts",
  "tests/compound-collider.test.ts",
  "tests/entity-api.test.ts",
  "tests/fallback.test.ts",
  "tests/gaps.test.ts",
  "tests/systems.test.ts",
  "tests/wasm-backend.test.ts",
];

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** True when `file` holds `@gwenjs/core/internal`. */
function holdsInternalEntry(file: string): boolean {
  return readFileSync(`${ROOT}${file}`, "utf8").includes("@gwenjs/core/internal");
}

/** The sources of `tests/` and `bench/` outside `tests/support` and the alignment tests. */
function scannedFiles(): string[] {
  return ["tests", "bench"].flatMap((dir) =>
    readdirSync(`${ROOT}${dir}`, { recursive: true, encoding: "utf8" })
      .map((entry) => `${dir}/${entry}`)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
      .filter((file) => !file.startsWith("tests/support/"))
      .filter((file) => !file.endsWith("fake-table-alignment.test.ts")),
  );
}

/** What a source file does that the pin cares about, read from the syntax tree, not from text. */
function readSource(file: string): { importsFakeTable: boolean; deletesExports: boolean } {
  const source = ts.createSourceFile(
    file,
    readFileSync(`${ROOT}${file}`, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  let importsFakeTable = false;
  let deletesExports = false;
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      /(^|\/)support\/fake-table(\.ts)?$/.test(node.moduleSpecifier.text)
    ) {
      importsFakeTable = true;
    }
    if (ts.isDeleteExpression(node)) deletesExports = true;
    if (ts.isCallExpression(node) && node.expression.getText(source) === "Reflect.deleteProperty") {
      deletesExports = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { importsFakeTable, deletesExports };
}

describe("fake table pin (physics3d)", () => {
  it("unconverted only shrink", () => {
    const notTicketFiles = UNCONVERTED.filter((file) => !TICKET_FILES.includes(file));
    const staleEntries = UNCONVERTED.filter(
      (file) => !existsSync(`${ROOT}${file}`) || !holdsInternalEntry(file),
    );
    const convertedWithDeletion = scannedFiles().filter((file) => {
      const read = readSource(file);
      return read.importsFakeTable && read.deletesExports;
    });
    expect({ notTicketFiles, staleEntries, convertedWithDeletion }).toEqual({
      notTicketFiles: [],
      staleEntries: [],
      convertedWithDeletion: [],
    });
    expect(typeof dropExport).toBe("function");
  });

  it("entity-api holds no core internal entry and nothing is left unconverted", () => {
    // The baseline is not a test file: it records the file as unconverted until the row leaves.
    const baseline = readFileSync(`${ROOT}../../architecture/baseline.json`, "utf8");
    expect({
      entityApiHoldsInternalEntry: holdsInternalEntry("tests/entity-api.test.ts"),
      entityApiRecordedInBaseline: baseline.includes("packages/physics3d/tests/entity-api.test.ts"),
      unconverted: UNCONVERTED,
    }).toEqual({
      entityApiHoldsInternalEntry: false,
      entityApiRecordedInBaseline: false,
      unconverted: [],
    });
  });

  it("converted files hold no core internal entry", () => {
    const stillHold = CONVERTED.filter((file) => holdsInternalEntry(file));
    expect(stillHold).toEqual([]);
  });

  it("collision-events, gaps, systems and wasm-backend hold no core internal entry", () => {
    const files = [
      "tests/collision-events.test.ts",
      "tests/gaps.test.ts",
      "tests/systems.test.ts",
      "tests/wasm-backend.test.ts",
    ];
    expect(files.filter((file) => holdsInternalEntry(file))).toEqual([]);
  });
});

describe("scanned files (physics3d)", () => {
  it("a tmp- directory under tests is not scanned", () => {
    expect(typeof support.scannedFiles, "support.scannedFiles").toBe("function");
    const dir = mkdtempSync(`${ROOT}tests/tmp-scan-`);
    let listed: string[] = [];
    try {
      writeFileSync(`${dir}/a.ts`, "export const a = 1;\n");
      listed = support.scannedFiles(ROOT);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const name = dir.slice(ROOT.length);
    expect(listed.filter((file) => file.startsWith(name))).toEqual([]);
  });
});
