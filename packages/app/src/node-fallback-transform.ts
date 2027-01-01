/**
 * @file A file Node cannot strip as an ES module: jiti writes CommonJS, Node links it. Node.js only.
 *
 * Limit: a template inside a template is read as code. Its text can add a name that is `undefined`,
 * ask for a package, or be refused. No real export is lost.
 *
 * A `require` that the file declares at its top is `_require` in that text, and stays its own. One
 * that is a parameter of a function keeps its name: the file is refused.
 */

import { dirname } from "node:path";
import { GwenError } from "@gwenjs/schema";
import { createJiti } from "jiti";
import { AppErrorCodes } from "./error-codes";
import { isPlainRecord } from "./merge";

/** The jiti whose text is read here. `node-fallback.test.ts` fails when the pin changes. */
const JITI = "2.6.1";

const NAME = String.raw`[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*`;

/**
 * What is read in the text of jiti. Comments, strings and regex literals are taken too, so that no
 * name is read in them. `unknown` is a use of `exports` in a shape this file does not know.
 */
const TEXT = new RegExp(
  [
    String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`,
    // What jiti writes for an `import`: `var _name = require("…")`, the same inside
    // `_interopRequire…(`, and a bare `require("…");`. Any other call is one of the author.
    String.raw`(?<![\w$.])var (?<to>${NAME}) = (?<wrap>_interopRequire\w+\()?require\("(?<spec>(?:\\.|[^"\\])*)"\)`,
    String.raw`(?<=(?:^|[;}])\s*)require\("(?<bare>(?:\\.|[^"\\])*)"\);`,
    String.raw`(?<written>(?<![\w$.])require\s*(?:\?\.\s*)?\((?![^()\n]*\)\s*\{))`,
    String.raw`Object\.keys\((?<star>${NAME})\)\.forEach\(function \(key\) \{if \(key === "default"`,
    String.raw`Object\.defineProperty\(exports, "(?<got>${NAME})", \{ enumerable: true, get: function \(\) \{return (?<from>${NAME})\.(?<prop>${NAME});\} \}\)`,
    String.raw`(?<![\w$.])exports\.(?<name>${NAME})(?= =(?!=))`,
    String.raw`(?<unknown>(?<![\w$.])(?:module\.exports\b|exports\[(?!key\])|Object\.defineProperty\(exports, "(?!__esModule")))`,
    String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60`,
    String.raw`(?<=(?:[=(,:?!&|{};[]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/`,
    // jiti's imports are outside any block.
    String.raw`(?<brace>[{}])`,
  ].join("|"),
  "gu",
);

/** The binding of the file that holds the export `name`, so that a `let` that changes is seen. */
function localOf(code: string, name: string): string | undefined {
  const at = String.raw`exports\.${name.replaceAll("$", "\\$")}`;
  const declared = String.raw`(?:(?<![\w$.])(?:var|let|const) |,)(${NAME}) = (?:exports\.${NAME} = )*${at} =\s`;
  const assigned = String.raw`(?<![\w$.])${at} = (?!void\b)(${NAME})(?=[;,])`;
  return (new RegExp(declared, "u").exec(code) ?? new RegExp(assigned, "u").exec(code))?.[1];
}

const quoted = (spec: string): string =>
  `"${spec}"${spec.endsWith(".json") ? ' with { type: "json" }' : ""}`;

/** What jiti's text expects, on line 1 so that the lines of the errors stay. */
const HELPERS =
  'const __gwenNs = (m) => new Proxy({}, { get: (_, k) => k === "__esModule" || m[k], ' +
  'has: (_, k) => k === "__esModule" || k in m, ' +
  "ownKeys: () => Object.keys(m), getOwnPropertyDescriptor: (_, k) => k in m ? " +
  "{ get: () => m[k], enumerable: true, configurable: true } : undefined }), " +
  'jitiImport = async (s) => __gwenNs(await import(s, s.endsWith(".json") ? { with: { type: "json" } } : undefined)), ' +
  "jitiESMResolve = (s) => import.meta.resolve(s), exports = {}, " +
  "__gwenRequire = (s) => __gwenDeps[s], ";

/** `gwenLimit` is what is said of a file that neither Node nor jiti reads. */
function refusal(message: string, gwenLimit?: string): GwenError {
  const error = new GwenError(AppErrorCodes.MODULE_LOAD_FAILED, message);
  return gwenLimit === undefined ? error : Object.assign(error, { gwenLimit });
}

export function transformed(file: string, source: string): string {
  const jiti = createJiti(file, { fsCache: false });
  const code = jiti.transform({ source, filename: file, ts: true, async: false });
  // jiti does not throw on a syntax it cannot transform: it writes the reason in its text.
  const failed = /^exports\.__JITI_ERROR__ = (\{.*\})/s.exec(code)?.[1];
  if (failed !== undefined) {
    const told: unknown = JSON.parse(failed);
    const { line, message } = isPlainRecord(told) ? told : {};
    const limit = `${file}: line ${String(line)}: ${String(message).split("\n")[0]} Rewrite that line.`;
    throw refusal(`jiti cannot transform ${limit}`, limit);
  }
  const unknown = () =>
    refusal(`${file}: Node cannot strip it, and @gwenjs/app cannot read what jiti ${JITI} writes.`);
  const specs: string[] = [];
  const locals = new Map<string, string>();
  const stars: string[] = [];
  const names = new Set<string>();
  const taken = new Map<string, readonly [from: string, prop: string]>();
  const written = `${file}: Node cannot strip it, so its \`require\` cannot be linked. Write \`import\` in its place.`;
  // The text, with the `require` of each import renamed: any other one throws when it runs.
  let body = "";
  let done = 0;
  let depth = 0;
  for (const { 0: text, index, groups = {} } of code.matchAll(TEXT)) {
    const { to, wrap, bare, star, got, from = "", prop = "", name, brace } = groups;
    const spec = groups["spec"] ?? bare;
    if (groups["unknown"] !== undefined) throw unknown();
    // A `var` of the author that is no `_name` of jiti.
    const own = to !== undefined && wrap === undefined && !to.startsWith("_");
    if (groups["written"] !== undefined || own || (spec !== undefined && depth > 0)) {
      throw refusal(written, written);
    }
    if (brace !== undefined) depth += brace === "{" ? 1 : -1;
    // The pattern of `export *` holds the `{` of its function.
    if (star !== undefined) depth += 1;
    if (spec !== undefined) {
      body += code.slice(done, index) + text.replace("require(", "__gwenRequire(");
      done = index + text.length;
    }
    if (spec !== undefined && !specs.includes(spec)) specs.push(spec);
    if (spec !== undefined && to !== undefined) locals.set(to, spec);
    if (star !== undefined) stars.push(star);
    if (got !== undefined) taken.set(got, [from, prop]);
    if (name !== undefined && name !== "__esModule") names.add(name);
  }
  const specOf = (local: string): string => {
    const spec = locals.get(local);
    if (spec === undefined) throw unknown();
    return quoted(spec);
  };
  const head = [
    ...specs.map((spec, at) => `import * as __gwen${at} from ${quoted(spec)};`),
    ...stars.map((star) => `export * from ${specOf(star)};`),
    `${HELPERS}require = () => { throw new Error(${JSON.stringify(written)}) }, __gwenDeps = {${specs.map((spec, at) => `"${spec}": __gwenNs(__gwen${at})`).join()}}, `,
    `__filename = ${JSON.stringify(file)}, __dirname = ${JSON.stringify(dirname(file))};`,
  ];
  const exported = [...names]
    .filter((name) => !taken.has(name))
    .map((name, at) => {
      const local = localOf(code, name);
      return local === undefined
        ? `const __gwenCopy${at} = exports.${name}; export { __gwenCopy${at} as ${name} };`
        : `export { ${local} as ${name} };`;
    });
  for (const [got, [from, prop]] of taken) {
    exported.push(`export { ${prop} as ${got} } from ${specOf(from)};`);
  }
  return `${head.join("")}${body}${code.slice(done)}\n;${exported.join("")}`;
}
