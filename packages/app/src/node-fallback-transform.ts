/**
 * @file A file Node cannot strip as an ES module: jiti writes CommonJS, Node links it. Node.js only.
 *
 * Limit: a template inside a template is read as code. Its text can add a name that is `undefined`,
 * ask for a package, or be refused. No real export is lost.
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
    String.raw`(?<![\w$.])(?:(?:var|const) (?<to>${NAME}) = )?(?:_interopRequire\w+\()?require\(["'](?<spec>(?:\\.|[^"'\\])*)["']\)`,
    String.raw`Object\.keys\((?<star>${NAME})\)\.forEach\(function \(key\) \{if \(key === "default"`,
    String.raw`Object\.defineProperty\(exports, "(?<got>${NAME})", \{ enumerable: true, get: function \(\) \{return (?<from>${NAME})\.(?<prop>${NAME});\} \}\)`,
    String.raw`(?<![\w$.])exports\.(?<name>${NAME})(?= =(?!=))`,
    String.raw`(?<unknown>(?<![\w$.])(?:module\.exports\b|exports\[(?!key\])|Object\.defineProperty\(exports, "(?!__esModule")))`,
    String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60`,
    String.raw`(?<=(?:[=(,:?!&|{};[]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/`,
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

/** The `require` of a name that is no string in the text of jiti: no module is linked for it. */
const NO_REQUIRE: unique symbol = Symbol.for("gwen:node-fallback:require");
const shared: NodeJS.Process & { [NO_REQUIRE]?: (path: string, name: unknown) => never } = process;

/** What jiti's text expects, on line 1 so that the lines of the errors stay. */
const HELPERS =
  'const __gwenNs = (m) => new Proxy({}, { get: (_, k) => k === "__esModule" || m[k], ' +
  'has: (_, k) => k === "__esModule" || k in m, ' +
  "ownKeys: () => Object.keys(m), getOwnPropertyDescriptor: (_, k) => k in m ? " +
  "{ get: () => m[k], enumerable: true, configurable: true } : undefined }), " +
  'jitiImport = async (s) => __gwenNs(await import(s, s.endsWith(".json") ? { with: { type: "json" } } : undefined)), ' +
  "jitiESMResolve = (s) => import.meta.resolve(s), exports = {}, " +
  'require = (s) => __gwenDeps[s] ?? process[Symbol.for("gwen:node-fallback:require")](__filename, s), ';

/** `gwenLimit` is what is said of a file that neither Node nor jiti reads. */
function refusal(message: string, gwenLimit?: string): GwenError {
  const error = new GwenError(AppErrorCodes.MODULE_LOAD_FAILED, message);
  return gwenLimit === undefined ? error : Object.assign(error, { gwenLimit });
}

export function transformed(file: string, source: string): string {
  shared[NO_REQUIRE] = (path, name) => {
    const limit = `${path}: Node cannot link \`require(${JSON.stringify(name)})\`. Write \`import\` in its place.`;
    throw refusal(limit, limit);
  };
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
  for (const { groups = {} } of code.matchAll(TEXT)) {
    const { spec, to, star, got, from = "", prop = "", name } = groups;
    if (groups["unknown"] !== undefined) throw unknown();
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
    `${HELPERS}__gwenDeps = {__proto__: null, ${specs.map((spec, at) => `"${spec}": __gwenNs(__gwen${at})`).join()}}, `,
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
  return `${head.join("")}${code}\n;${exported.join("")}`;
}
