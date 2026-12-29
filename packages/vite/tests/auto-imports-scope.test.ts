/**
 * `gwen:auto-imports` through `gwen()`: a local name hides an auto-import only where it reaches.
 * `definePrefab` and `defineSystem` are auto-imports of the default modules of core.
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import { parseSync } from "oxc-parser";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const coreDir = fileURLToPath(new URL("../../core", import.meta.url));
const AUTO = ["definePrefab", "defineSystem"];

// `definePrefab` is a local of `f` only; the top level means the one of core.
const LOCAL_IN_A_FUNCTION = `export function f(o: { n: number }) {
  const definePrefab = o.n;
  return definePrefab + 1;
}

export const T = definePrefab([]);
`;

// The same with a second name, for a case whose own subject is right with any reader.
const OTHER_LOCAL = `export function other(o: { n: number }) {
  const defineSystem = o.n;
  return defineSystem;
}
export const used = [defineSystem];
`;

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A game in a temp folder, with core linked in its `node_modules`. */
function game(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-scope-ai-")));
  roots.push(root);
  const all = {
    "package.json": '{ "name": "scope-ai-game", "type": "module" }\n',
    "gwen.config.ts": "export default { modules: [] };\n",
    ...files,
  };
  for (const [file, source] of Object.entries(all)) {
    const full = join(root, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, source);
  }
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  symlinkSync(coreDir, join(root, "node_modules", "@gwenjs", "core"), "dir");
  return root;
}

interface Served {
  readonly code: string;
  /** The source map, as JSON. */
  readonly map: string;
}

/** Each source of `cases` as a dev server with `gwen()` transforms it, under the name of its case. */
async function served(
  cases: Record<string, string>,
  others: Record<string, string> = {},
): Promise<Map<string, Served>> {
  const names = Object.keys(cases);
  const files = names.map((name, at) => [`src/case-${at}.ts`, cases[name] ?? ""]);
  const root = game({ ...others, ...Object.fromEntries(files) });
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    clearScreen: false,
    plugins: [...gwen(), withoutPrebundle()],
    server: { host: "127.0.0.1", middlewareMode: true, hmr: false, watch: null },
  });
  try {
    const out = new Map<string, Served>();
    for (const [at, name] of names.entries()) {
      const result = await server.transformRequest(`/src/case-${at}.ts`);
      if (!result) throw new Error(`${name}: not transformed`);
      out.set(name, { code: result.code, map: JSON.stringify(result.map) });
    }
    return out;
  } finally {
    await server.close();
  }
}

/** The auto-import names that a module imports. */
function importedBy(code: string): string[] {
  const locals = parseSync("module.js", code).module.staticImports.flatMap((statement) =>
    statement.entries.map((entry) => entry.localName.value),
  );
  return AUTO.filter((name) => locals.includes(name));
}

/** The auto-import names each case imports, keyed by case: a failure names it. */
async function importsOf(cases: Record<string, string>): Promise<Record<string, string[]>> {
  const out = await served(cases);
  return Object.fromEntries([...out].map(([name, { code }]) => [name, importedBy(code)]));
}

/** `names` for every case of `cases`. */
function every(cases: Record<string, string>, names: string[]): Record<string, string[]> {
  return Object.fromEntries(Object.keys(cases).map((name) => [name, names]));
}

/** What declares `name` at the top of a module. */
function declarationsOf(code: string, name: string): string[] {
  const found: string[] = [];
  for (const node of parseSync("module.js", code).program.body) {
    const statement = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    if (statement?.type === "ImportDeclaration") {
      for (const specifier of statement.specifiers) {
        if (specifier.local.name === name) found.push(`import ${statement.source.value}`);
      }
    } else if (statement?.type === "VariableDeclaration") {
      for (const { id } of statement.declarations) {
        if (id.type === "Identifier" && id.name === name) found.push("variable");
      }
    } else if (statement?.type === "FunctionDeclaration") {
      if (statement.id?.name === name) found.push("function");
    } else if (statement?.type === "ClassDeclaration") {
      if (statement.id?.name === name) found.push("class");
    }
  }
  return found;
}

/** What the built game at `entry` gives when it runs, or the error it throws at load. */
async function played(entry: string): Promise<object> {
  try {
    const built: unknown = await import(/* @vite-ignore */ pathToFileURL(entry).href);
    if (typeof built !== "object" || built === null || !("T" in built) || !("f" in built)) {
      throw new Error("the built game exports no T and f");
    }
    if (typeof built.f !== "function") throw new Error("f is not a function");
    const two: unknown = built.f({ n: 1 });
    return { T: built.T, frozen: Object.isFrozen(built.T), two };
  } catch (error) {
    return { thrown: String(error) };
  }
}

describe("gwen:auto-imports and local names", { timeout: 120_000 }, () => {
  it("a built game with a local definePrefab calls the one of core at the top", async () => {
    const root = game({ "src/main.ts": LOCAL_IN_A_FUNCTION });
    await build({
      configFile: false,
      root,
      mode: "production",
      logLevel: "silent",
      plugins: gwen(),
      build: {
        outDir: "dist",
        lib: { entry: "src/main.ts", formats: ["es"], fileName: () => "main.js" },
      },
    });
    expect(await played(join(root, "dist", "main.js"))).toEqual({
      T: { __prefabName__: "T", components: [] },
      frozen: true,
      two: 2,
    });
  });

  it("adds the import when the name is local only inside a function", async () => {
    const atTop = "export const T = definePrefab([]);\n";
    const locals = {
      const:
        "export function f(o: { n: number }) { const definePrefab = o.n; return definePrefab; }",
      destructuring:
        "export function f(o: { definePrefab: number }) { const { definePrefab } = o; return definePrefab; }",
      parameter: "export function f(definePrefab: number) { return definePrefab; }",
      "destructured parameter":
        "export function f({ definePrefab }: { definePrefab: number }) { return definePrefab; }",
      for: "export function f(n: number) { for (let definePrefab = 0; definePrefab < n; definePrefab++) n--; return n; }",
      "for...of":
        "export function f(list: number[]) { for (const definePrefab of list) list.push(definePrefab); }",
      "function in a block":
        "export function f(on: boolean) { if (on) { function definePrefab() { return 1; } return definePrefab(); } return 0; }",
    };
    const cases = Object.fromEntries(
      Object.entries(locals).map(([name, local]) => [name, `${local}\n${atTop}`]),
    );
    expect(await importsOf(cases)).toEqual(every(cases, ["definePrefab"]));
  });

  it("adds no import when every use is inside the reach of the local", async () => {
    const cases = {
      const: LOCAL_IN_A_FUNCTION.replace("export const T = definePrefab([]);", ""),
      "parameter with a block body":
        "export function f(definePrefab: number) { return definePrefab; }\n",
      "parameter without a block body":
        "export const f = (definePrefab: number) => definePrefab;\n",
      "destructured parameter":
        "export function f({ definePrefab }: { definePrefab: number }) { return definePrefab; }\n",
      "catch variable":
        "export function f(g: () => void) { try { g(); } catch (definePrefab) { return definePrefab; } return 0; }\n",
    };
    expect(await importsOf(cases)).toEqual(every(cases, []));
  });

  it("adds no import for a key, a member or a type", async () => {
    const param = "export function g(definePrefab: number) { return definePrefab; }\n";
    const cases = {
      key: `export const o = { definePrefab: 1 };\n${param}`,
      member: `export const read = (o: Record<string, number>) => o.definePrefab;\n${param}`,
      type: `export const t: typeof definePrefab | null = null;\n${param}`,
    };
    expect(await importsOf(cases)).toEqual(every(cases, []));
  });

  it("keeps the own top-level name of the file and declares it once", async () => {
    const owns = {
      const:
        "const definePrefab = (entries: unknown[]) => entries;\nexport const T = definePrefab([]);",
      "function after its use":
        "export const T = definePrefab([]);\nfunction definePrefab(entries: unknown[]) { return entries; }",
      class: "class definePrefab {}\nexport const T = new definePrefab();",
      enum: "enum definePrefab { A }\nexport const T = definePrefab.A;",
      import: 'import { definePrefab } from "./own";\nexport const T = definePrefab([]);',
    };
    const cases = Object.fromEntries(
      Object.entries(owns).map(([name, own]) => [name, `${own}\n${OTHER_LOCAL}`]),
    );
    const out = await served(cases, {
      "src/own.ts": "export const definePrefab = (entries: unknown[]) => entries;\n",
    });
    const got = Object.fromEntries(
      [...out].map(([name, { code }]) => [
        name,
        {
          errors: parseSync("module.js", code, { showSemanticErrors: true }).errors,
          declared: declarationsOf(code, "definePrefab"),
          other: importedBy(code).includes("defineSystem"),
        },
      ]),
    );
    const once = (declared: string) => ({ errors: [], declared: [declared], other: true });
    expect(got).toEqual({
      const: once("variable"),
      "function after its use": once("function"),
      class: once("class"),
      enum: once("variable"),
      import: once("import /src/own.ts"),
    });
  });

  it("still imports a shorthand, a return and both export forms", async () => {
    const forms = {
      shorthand: "export const bag = { definePrefab };",
      return: "export function get() { return definePrefab; }",
      "export default": "export default definePrefab;",
      "export list": "export { definePrefab };",
    };
    const local = LOCAL_IN_A_FUNCTION.replace("export const T = definePrefab([]);", "");
    const cases = Object.fromEntries(
      Object.entries(forms).map(([name, form]) => [name, `${local}${OTHER_LOCAL}${form}\n`]),
    );
    expect(await importsOf(cases)).toEqual(every(cases, AUTO));
  });

  it("maps a game source position after an import is added", async () => {
    const source = `${LOCAL_IN_A_FUNCTION}export const marker = "find-me";\n`;
    const module = (await served({ game: source })).get("game");
    if (!module) throw new Error("the game was not served");
    const lines = module.code.split("\n");
    const line = lines.findIndex((text) => text.includes('"find-me"'));
    const column = lines[line]?.indexOf('"find-me"') ?? -1;
    const at = originalPositionFor(new TraceMap(module.map), { line: line + 1, column });
    expect({
      imports: importedBy(module.code),
      line: at.line,
      column: at.column,
    }).toEqual({ imports: ["definePrefab"], line: 7, column: 22 });
  });

  it("the unimport range refuses the versions with the fault", () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    const found = JSON.stringify(manifest).match(/"unimport":"([^"]*)"/);
    const range = found?.[1] ?? "";
    // One caret range and nothing else: its lower bound is the oldest version a game can get.
    const floor = /^\^(\d+)\.(\d+)\.\d+$/.exec(range);
    const major = Number(floor?.[1]);
    const minor = Number(floor?.[2]);
    expect({ range, refusesBelow71: major > 7 || (major === 7 && minor >= 1) }).toEqual({
      range,
      refusesBelow71: true,
    });
  });

  it("the name of a class expression still hides the auto-import in the whole file", async () => {
    const source = `export const A = class definePrefab {};
export const T = definePrefab;
${OTHER_LOCAL}`;
    expect(await importsOf({ "class expression": source })).toEqual({
      "class expression": ["defineSystem"],
    });
  });

  it("a loop without braces and a default parameter still hide the auto-import", async () => {
    // In both, the call of `definePrefab` means the one of core and still gets no import.
    const cases = {
      "loop without braces": `for (const definePrefab of [1]) console.log(definePrefab);
export const T = definePrefab([]);
${OTHER_LOCAL}`,
      "default parameter": `export function f(a: unknown = definePrefab([])) {
  const definePrefab = 1;
  return [a, definePrefab];
}
${OTHER_LOCAL}`,
    };
    expect(await importsOf(cases)).toEqual(every(cases, ["defineSystem"]));
  });
});
