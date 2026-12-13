/**
 * The public transform context of a kit unit, on the real pipeline.
 * Each unit reports what it saw as a comment inserted at the top of the module.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConfigEnv, Plugin, UserConfig, ViteDevServer } from "vite";
import { describe, expect, it } from "vitest";
import { ViteErrorCodes } from "../../src/errors.generated.js";
import { gwen } from "../../src/index.js";
import { createServer, withoutPrebundle } from "../isolated-server.js";

const serveEnv: ConfigEnv = { command: "serve", mode: "development" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function writeUnit(root: string, unitName: string, runBody: string): void {
  const dir = join(root, "node_modules", "@example", "unit");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ type: "module", exports: { "./module": "./module.js" } }),
  );
  writeFileSync(
    join(dir, "module.js"),
    `export default {
  meta: { name: "@example/unit" },
  setup(_options, kit) {
    kit.addSourceTransform({
      name: ${JSON.stringify(unitName)},
      run(_program, ctx) {
        ${runBody}
      },
    });
  },
};
`,
  );
  writeFileSync(join(root, "gwen.config.ts"), 'export default { modules: ["@example/unit"] };\n');
}

async function loadProject(root: string): Promise<Plugin> {
  const plugins = gwen();
  let main: Plugin | undefined;
  let pipeline: Plugin | undefined;
  for (const plugin of plugins) {
    if (plugin.name === "gwen") main = plugin;
    if (plugin.name === "gwen:transform-pipeline") pipeline = plugin;
  }
  if (main === undefined || pipeline === undefined) throw new Error("missing gwen plugins");
  const hook: unknown = main.config;
  if (typeof hook !== "function") throw new Error("config hook missing");
  await Reflect.apply(hook, undefined, [{ root } satisfies UserConfig, serveEnv]).then(
    () => undefined,
    () => undefined,
  );
  return pipeline;
}

async function openServer(root: string, plugins: Plugin[]): Promise<ViteDevServer> {
  return createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    plugins: [...plugins, withoutPrebundle()],
    server: { middlewareMode: true, hmr: false, watch: null, fs: { strict: false } },
  });
}

interface Outcome {
  readonly code: string | undefined;
  readonly error: unknown;
}

/** Runs one unit on `source`. Returns the transformed text, or the error `transformRequest` threw. */
async function runUnit(unitName: string, runBody: string, source: string): Promise<Outcome> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-kit-context-")));
  mkdirSync(join(root, "src"));
  let server: ViteDevServer | undefined;
  try {
    writeUnit(root, unitName, runBody);
    writeFileSync(join(root, "src", "game.ts"), source);
    const pipeline = await loadProject(root);
    server = await openServer(root, [pipeline]);
    let error: unknown;
    const result = await server.transformRequest("/src/game.ts").catch((caught: unknown) => {
      error = caught;
      return null;
    });
    return { code: result?.code, error };
  } finally {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  }
}

/** The strings a unit reported, read back from the comment it inserted. */
function reported(outcome: Outcome): readonly string[] {
  const text = outcome.code ?? "";
  const open = text.indexOf("/*");
  const close = text.indexOf("*/");
  if (open < 0 || close < open) return [];
  const parsed: unknown = JSON.parse(text.slice(open + 2, close));
  if (!Array.isArray(parsed)) return [];
  const lines: string[] = [];
  for (const entry of parsed) {
    if (typeof entry === "string") lines.push(entry);
  }
  return lines;
}

/** The first line of a message, without its `[...]` prefix. */
const PLAIN = `const plain = (text) => {
          const line = text.split("\\n")[0];
          return line.startsWith("[") ? line.slice(line.indexOf("] ") + 2) : line;
        };`;

const REPORT = 'return [{ kind: "insert", at: 0, text: "/*" + JSON.stringify(report) + "*/" }];';

/** `ctx.raise(code)` per code, caught inside the unit: `<code> => <error code>: <message>`. */
function raiseEach(codes: readonly string[]): string {
  return `${PLAIN}
        const report = [];
        for (const code of ${JSON.stringify(codes)}) {
          try {
            ctx.raise(code, { start: 0, end: 1 }, "probe");
            report.push(code + " => returned");
          } catch (error) {
            report.push(code + " => " + error.code + ": " + plain(error.message));
          }
        }
        ${REPORT}`;
}

function refusal(unitName: string, code: string): string {
  return `${code} => ${ViteErrorCodes.TRANSFORM_UNSUPPORTED}: Transform "${unitName}" raised "${code}", which is not one of its own codes.`;
}

/** Finds the error in the cause chain of `error` whose code is `code`. */
function raisedError(error: unknown, code: string): Record<string, unknown> | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (isRecord(current) && !seen.has(current)) {
    if (current["code"] === code) return current;
    seen.add(current);
    current = current["cause"];
  }
  return undefined;
}

describe("kit transform context", () => {
  it("isModuleScopeBinding is true at module scope and false when shadowed", async () => {
    const source =
      "const a = 1;\nexport function f() { const a = 2; return a; }\nexport const b = a;\n";
    const body = `const code = ctx.code;
        const inner = code.indexOf("return a") + 7;
        const outer = code.lastIndexOf("a;");
        const report = [
          typeof ctx.isModuleScopeBinding === "function"
            ? "outer=" + ctx.isModuleScopeBinding("a", outer) + " inner=" + ctx.isModuleScopeBinding("a", inner)
            : "missing",
        ];
        ${REPORT}`;
    const outcome = await runUnit("tint:scope", body, source);
    expect(reported(outcome)).toEqual(["outer=true inner=false"]);
  });

  it("resolveConstString returns a const string, undefined for let, template, var", async () => {
    const source = [
      'const s = "a";',
      'let l = "b";',
      "const t = `c`;",
      'const v = "d";',
      'function f() { var v = "e"; return v; }',
      "export const use = [s, l, t, v];",
      "",
    ].join("\n");
    const body = `const code = ctx.code;
        const bracket = code.lastIndexOf("[");
        const probe = (name) => ctx.resolveConstString({ type: "Identifier", name, start: code.indexOf(name, bracket), end: code.indexOf(name, bracket) + name.length });
        const report = [];
        if (typeof ctx.resolveConstString !== "function") report.push("missing");
        else {
          for (const name of ["s", "l", "t", "v"]) report.push(name + "=" + String(probe(name)));
        }
        ${REPORT}`;
    const outcome = await runUnit("tint:const", body, source);
    expect(reported(outcome)).toEqual(["s=a", "l=undefined", "t=undefined", "v=undefined"]);
  });

  it("raise sets options.cause on the GwenError and none without it", async () => {
    const withCause = await runUnit(
      "tint:cause",
      'ctx.raise("TINT:X", { start: 0, end: 1 }, "boom", { cause: new Error("root-cause") });',
      "export const c = 1;\n",
    );
    const raised = raisedError(withCause.error, "TINT:X");
    expect(raised?.["code"]).toBe("TINT:X");
    const cause = raised?.["cause"];
    expect(isRecord(cause) ? cause["message"] : undefined).toBe("root-cause");

    const without = await runUnit(
      "tint:cause",
      'ctx.raise("TINT:X", { start: 0, end: 1 }, "boom");',
      "export const c = 1;\n",
    );
    const plain = raisedError(without.error, "TINT:X");
    expect(plain?.["message"]).toContain("boom");
    expect(plain?.["cause"]).toBeUndefined();
  });

  it("a physics3d unit raises and warns PHYSICS3D, is refused PHYSICS2D and VITE", async () => {
    const body = `${PLAIN}
        const report = [];
        const attempt = (verb, code) => {
          try {
            ctx[verb](code, { start: 0, end: 1 }, "probe");
            report.push(verb + " " + code + " => returned");
          } catch (error) {
            report.push(verb + " " + code + " => " + error.code + ": " + plain(error.message));
          }
        };
        for (const verb of ["raise", "warn"]) {
          for (const code of ["PHYSICS3D:X", "PHYSICS2D:X", "VITE:X"]) attempt(verb, code);
        }
        ${REPORT}`;
    const outcome = await runUnit("physics3d:x", body, "export const c = 1;\n");
    const refused = (verb: string, code: string): string =>
      `${verb} ${refusal("physics3d:x", code)}`;
    expect(reported(outcome)).toEqual([
      "raise PHYSICS3D:X => PHYSICS3D:X: probe",
      refused("raise", "PHYSICS2D:X"),
      refused("raise", "VITE:X"),
      "warn PHYSICS3D:X => returned",
      refused("warn", "PHYSICS2D:X"),
      refused("warn", "VITE:X"),
    ]);
  });

  it("a physics2d unit raises PHYSICS2D and is refused PHYSICS3D", async () => {
    const outcome = await runUnit(
      "physics2d:x",
      raiseEach(["PHYSICS2D:X", "PHYSICS3D:X"]),
      "export const c = 1;\n",
    );
    expect(reported(outcome)).toEqual([
      "PHYSICS2D:X => PHYSICS2D:X: probe",
      refusal("physics2d:x", "PHYSICS3D:X"),
    ]);
  });

  it("only exact physics namespaces raise their prefix, others are refused", async () => {
    const source = "export const c = 1;\n";
    const exact = await runUnit("physics3d:x", raiseEach(["PHYSICS3D:X"]), source);
    expect(reported(exact)).toEqual(["PHYSICS3D:X => PHYSICS3D:X: probe"]);

    const cases: readonly (readonly [string, string])[] = [
      ["physics3d-extra:x", "PHYSICS3D:X"],
      ["physics3dx:x", "PHYSICS3D:X"],
      ["tint:x", "PHYSICS3D:X"],
      ["vite:x", "VITE:X"],
      ["core:x", "CORE:X"],
      ["renderer:x", "RENDERER:X"],
    ];
    for (const [unitName, code] of cases) {
      const outcome = await runUnit(unitName, raiseEach([code]), source);
      expect(reported(outcome)).toEqual([refusal(unitName, code)]);
    }
  });
});
