import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import * as exportNames from "../src/plugin/wasm-export-names";
import { PHYSICS2D_WASM_EXPORTS } from "../src/plugin/wasm-export-names";
import { engineWithTable } from "./support/engine-bridge";
import { dropExport, fakeBridge, fakeTable } from "./support/fake-table";
import * as support from "./support/fake-table";
import { fullBridge } from "./support/full-bridge";
import { lockDtsParamCounts } from "./support/lock";
import { partialBridge } from "./support/partial-bridge";

/** A `physics_step` fake with two parameters, as written: `length` is 2 at run time. */
function stepWithTwoParameters(a: number, b?: number): void {
  void a;
  void b;
}

/** A `physics_init` fake with four parameters: the build counts `length_unit`. */
function initWithFourParameters(a: number, b: number, c: number, d?: number | null): void {
  void [a, b, c, d];
}

/** A `physics_init` fake with five parameters: one more than the build takes. */
function initWithFiveParameters(
  a: number,
  b: number,
  c: number,
  d?: number | null,
  e?: number,
): void {
  void [a, b, c, d, e];
}

/** An export table with one key the physics2d build does not have, and one real export. */
function tableWithInventedKey() {
  return { physics_step: () => undefined, physics_invented: () => 0 };
}

describe("fake table alignment (physics2d)", () => {
  it("invented export", () => {
    expect(() => fakeTable(tableWithInventedKey())).toThrow(
      "physics_invented: not an export of the physics2d build",
    );
    expect(Object.keys(fakeTable())).toHaveLength(47);
    expect(Object.keys(fakeTable(fullBridge))).toHaveLength(PHYSICS2D_WASM_EXPORTS.length);
  });

  it("wrong arity both counts", () => {
    expect(() => fakeTable({ physics_step: stepWithTwoParameters })).toThrow(
      "physics_step: fake takes 2 arguments, the build takes 1",
    );
    const equal = fakeTable({ physics_step: (delta: number) => void delta });
    const fewer = fakeTable({ physics_step: () => undefined });
    const none = fakeTable({ physics_step: () => undefined });
    expect([equal, fewer, none].map((table) => typeof table.physics_step)).toEqual([
      "function",
      "function",
      "function",
    ]);
    expect(equal.physics_step.length).toBe(1);
    expect(none.physics_step.length).toBe(0);
    // The lock counts the optional `length_unit` of `physics_init`.
    expect(fakeTable({ physics_init: initWithFourParameters }).physics_init.length).toBe(4);
    expect(() => fakeTable({ physics_init: initWithFiveParameters })).toThrow(
      "physics_init: fake takes 5 arguments, the build takes 4",
    );
  });

  it("undeclared and declared absence", () => {
    expect(() => fakeTable({ physics_add_rigid_body: undefined })).toThrow(
      "physics_add_rigid_body: missing and not declared absent",
    );
    const absent = ["physics_add_rigid_body"] as const;
    expect(typeof fakeTable({}, { absent }).physics_add_rigid_body).toBe("undefined");
    expect(
      typeof fakeTable({ physics_add_rigid_body: undefined }, { absent }).physics_add_rigid_body,
    ).toBe("undefined");
    expect(() => fakeTable({ physics_add_rigid_body: () => 1 }, { absent })).toThrow(
      "physics_add_rigid_body: declared absent but present",
    );
    expect(typeof fakeTable({}, { absent: PHYSICS2D_WASM_EXPORTS }).physics_step).toBe("undefined");
  });

  it("dropExport then tryInject", () => {
    const table = fakeTable();
    const bridge = fakeBridge(table);
    dropExport(table, "physics_add_rigid_body");
    expect(bridge.tryInject("wasm:bridge")).toBe(bridge.service);
    expect(bridge.tryInject("other")).toBeUndefined();
    Object.defineProperty(table, "physics_step", { value: undefined });
    expect(() => bridge.tryInject("wasm:bridge")).toThrow(
      "physics_step: missing and not declared absent",
    );
    expect(bridge.tryInject("other")).toBeUndefined();
  });

  it("partialBridge names and arity", () => {
    expect(() => partialBridge(tableWithInventedKey())).toThrow(
      "physics_invented: not an export of the physics2d build",
    );
    expect(() => partialBridge({ physics_step: stepWithTwoParameters })).toThrow(
      "physics_step: fake takes 2 arguments, the build takes 1",
    );
    const partial = { physics_step: () => undefined };
    expect(partialBridge(partial)).toBe(partial);
  });

  it("extensions", () => {
    const table = fakeTable();
    expect(() => Object.defineProperty(table, "physics_invented", { value: 1 })).toThrow(TypeError);
    const replacement = () => undefined;
    table.physics_step = replacement;
    expect(table.physics_step).toBe(replacement);
  });

  it("bridge memory and extra members", () => {
    const table = fakeTable();
    const buffer = new ArrayBuffer(8);
    expect(fakeBridge(table).service.variant).toBe("physics2d");
    expect(fakeBridge(table).service.getLinearMemory()).toBeInstanceOf(WebAssembly.Memory);
    expect(fakeBridge(table, { memory: { buffer } }).service.getLinearMemory()?.buffer).toBe(
      buffer,
    );
    expect(fakeBridge(table, { memory: null }).service.getLinearMemory()).toBeNull();
    const repointed = () => ({ buffer });
    const generation = () => 3;
    const { service } = fakeBridge(table, {
      extra: { getLinearMemory: repointed, getEntityGeneration: generation },
    });
    expect(service.getLinearMemory).toBe(repointed);
    expect("getEntityGeneration" in service ? service.getEntityGeneration : undefined).toBe(
      generation,
    );
  });

  it("engineWithTable checks its table", () => {
    expect(() => engineWithTable(tableWithInventedKey())).toThrow(
      "physics_invented: not an export of the physics2d build",
    );
    expect(() => engineWithTable({ ...fullBridge, physics_step: stepWithTwoParameters })).toThrow(
      "physics_step: fake takes 2 arguments, the build takes 1",
    );
    const missing: Partial<typeof fullBridge> = { ...fullBridge };
    delete missing.physics_add_rigid_body;
    const started = engineWithTable(missing);
    try {
      expect(() => started.useTable(tableWithInventedKey())).toThrow(
        "physics_invented: not an export of the physics2d build",
      );
      expect(() =>
        started.useTable({ ...fullBridge, physics_step: stepWithTwoParameters }),
      ).toThrow("physics_step: fake takes 2 arguments, the build takes 1");
      expect(() => started.useTable(missing)).not.toThrow();
    } finally {
      started.release();
    }
  });
});

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The members of `Physics2DWasmBridge` and the names of their parameters, optional ones too. */
function interfaceParams(): ReadonlyMap<string, readonly string[]> {
  const file = `${ROOT}src/plugin/wasm-exports.generated.ts`;
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const params = new Map<string, readonly string[]>();
  source.forEachChild((node) => {
    if (!ts.isInterfaceDeclaration(node) || node.name.text !== "Physics2DWasmBridge") return;
    for (const member of node.members) {
      if (ts.isMethodSignature(member)) {
        const names = member.parameters.map((parameter) => parameter.name.getText(source));
        params.set(member.name.getText(source), names);
      }
    }
  });
  return params;
}

/** The members of `Physics2DWasmBridge` and their parameter counts, optional ones counted. */
function interfaceParamCounts(): ReadonlyMap<string, number> {
  return new Map([...interfaceParams()].map(([name, params]) => [name, params.length]));
}

/** One line per name of `own` whose count differs from the lock's, or that the lock lacks. */
function countMismatches(own: ReadonlyMap<string, number>, lock: ReadonlyMap<string, number>) {
  return [...own]
    .filter(([name, count]) => lock.get(name) !== count)
    .map(([name, count]) => `${name}: interface ${count}, lock ${lock.get(name)}`);
}

/** The export of `useGravity`; empty when the list is absent. */
function gravityExportNames(): readonly string[] {
  return new Map(Object.entries(exportNames)).get("PHYSICS2D_GRAVITY_EXPORTS") ?? [];
}

/** The exports of one live collider; empty when the list is absent. */
function fitExportNames(): readonly string[] {
  return new Map(Object.entries(exportNames)).get("PHYSICS2D_FIT_EXPORTS") ?? [];
}

/** The export names a bundle keeps only when something uses them; empty when the list is absent. */
function castExportNames(): readonly string[] {
  return new Map(Object.entries(exportNames)).get("PHYSICS2D_CAST_EXPORTS") ?? [];
}

describe("fake table lock (physics2d)", () => {
  it("the cast exports are a second list", () => {
    expect(castExportNames()).toEqual([
      "physics_add_joint",
      "physics_cast_ray",
      "physics_cast_shape",
      "physics_change_joint",
      "physics_get_query_buffer_ptr",
      "physics_move_character",
      "physics_overlap_shape",
    ]);
    const inEveryGame = new Set<string>(PHYSICS2D_WASM_EXPORTS);
    expect(castExportNames().filter((name) => inEveryGame.has(name))).toEqual([]);
  });

  it("the cast exports take no fraction", () => {
    const params = interfaceParams();
    expect(castExportNames().map((name) => [name, params.get(name)])).toEqual([
      ["physics_add_joint", ["kind", "slot_a", "slot_b"]],
      ["physics_cast_ray", ["groups", "ignore", "solid"]],
      ["physics_cast_shape", ["kind", "groups", "ignore"]],
      ["physics_change_joint", ["id", "change"]],
      ["physics_get_query_buffer_ptr", []],
      ["physics_move_character", ["slot"]],
      ["physics_overlap_shape", ["kind", "groups", "ignore"]],
    ]);
  });

  it("the shape exports are cast exports only", () => {
    const shapes = ["physics_cast_shape", "physics_overlap_shape"];
    expect(castExportNames().filter((name) => shapes.includes(name))).toEqual(shapes);
    const inEveryGame = new Set<string>(PHYSICS2D_WASM_EXPORTS);
    expect(shapes.filter((name) => inEveryGame.has(name))).toEqual([]);
  });

  it("the character move is a cast export", () => {
    expect(castExportNames()).toContain("physics_move_character");
    expect(new Set<string>(PHYSICS2D_WASM_EXPORTS).has("physics_move_character")).toBe(false);
  });

  it("the joint exports are cast exports", () => {
    const joints = ["physics_add_joint", "physics_change_joint"];
    expect(castExportNames().filter((name) => joints.includes(name))).toEqual(joints);
    const inEveryGame = new Set<string>(PHYSICS2D_WASM_EXPORTS);
    expect(joints.filter((name) => inEveryGame.has(name))).toEqual([]);
    const params = interfaceParams();
    expect(joints.map((name) => [name, params.get(name)])).toEqual([
      ["physics_add_joint", ["kind", "slot_a", "slot_b"]],
      ["physics_change_joint", ["id", "change"]],
    ]);
  });

  it("the gravity export is in neither game list nor cast list", () => {
    expect(gravityExportNames()).toEqual(["physics_set_gravity"]);
    const listed: readonly string[] = [...PHYSICS2D_WASM_EXPORTS, ...castExportNames()];
    expect(listed).not.toContain("physics_set_gravity");
  });

  it("the sleeping read is in neither export list", () => {
    expect(interfaceParamCounts().get("physics_is_body_sleeping")).toBe(1);
    const listed: readonly string[] = [...PHYSICS2D_WASM_EXPORTS, ...castExportNames()];
    expect(listed).not.toContain("physics_is_body_sleeping");
  });

  it("member list and parameter count equal the lock", () => {
    const own = interfaceParamCounts();
    const listed = [...PHYSICS2D_WASM_EXPORTS, ...castExportNames(), ...gravityExportNames()];
    listed.push(...fitExportNames());
    expect([...own.keys()].sort()).toEqual([...listed, "physics_is_body_sleeping"].sort());
    expect(own.size).toBe(58);
    const lock = lockDtsParamCounts();
    expect(countMismatches(own, lock)).toEqual([]);
    // The comparison bites: one changed count in the lock data is reported.
    const changed = new Map(lock);
    changed.set("physics_step", 7);
    expect(countMismatches(own, changed)).toEqual(["physics_step: interface 1, lock 7"]);
  });
});

/** The ticket files of #945 in this package, from the package root. This list never grows. */
const TICKET_FILES = ["tests/entity-api.test.ts", "tests/physics2d.test.ts"];

/** The ticket files still to convert: each still holds the core internal entry. A converted file leaves. */
const UNCONVERTED: string[] = [];

/** True when `file` holds `@gwenjs/core/internal`. */
function holdsInternalEntry(file: string): boolean {
  return readFileSync(`${ROOT}${file}`, "utf8").includes("@gwenjs/core/internal");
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
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { importsFakeTable, deletesExports };
}

describe("fake table pin (physics2d)", () => {
  it("unconverted only shrink", () => {
    const notTicketFiles = UNCONVERTED.filter((file) => !TICKET_FILES.includes(file));
    const staleEntries = UNCONVERTED.filter(
      (file) => !existsSync(`${ROOT}${file}`) || !holdsInternalEntry(file),
    );
    const convertedWithDeletion = support.scannedFiles(ROOT).filter((file) => {
      const read = readSource(file);
      return read.importsFakeTable && read.deletesExports;
    });
    expect({
      unconverted: UNCONVERTED,
      notTicketFiles,
      staleEntries,
      convertedWithDeletion,
    }).toEqual({
      unconverted: [],
      notTicketFiles: [],
      staleEntries: [],
      convertedWithDeletion: [],
    });
    expect(typeof dropExport).toBe("function");
  });

  it("entity-api and physics2d use fakeTable and hold no core internal entry", () => {
    const converted = TICKET_FILES.map((file) => ({
      file,
      internalEntry: holdsInternalEntry(file),
      importsFakeTable: readSource(file).importsFakeTable,
    }));
    expect(converted).toEqual([
      { file: "tests/entity-api.test.ts", internalEntry: false, importsFakeTable: true },
      { file: "tests/physics2d.test.ts", internalEntry: false, importsFakeTable: true },
    ]);
  });
});

describe("scanned files (physics2d)", () => {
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
