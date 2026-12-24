// Generates src/framework-entries.generated.ts: the public names of every framework entry that a
// plugin may import, the GwenProvides keys the framework already declares, and the `#gwen/<x>`
// engine entry ids with the module each one stands for (read from the vite table).
// Usage: node scripts/generate-framework-entries.mjs [--stdout] [--check] [--packages <dir>] [--out <file>]
// --check writes nothing: it exits 1 and names the file when it differs from the generator output.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PACKAGES = path.resolve(here, "../..");
const DEFAULT_OUT = path.resolve(here, "../src/framework-entries.generated.ts");
const PRINT_WIDTH = 100;
/** The one table of the `#gwen/<x>` ids, relative to the packages directory. */
const ENGINE_ENTRIES_FILE = "vite/src/pipeline/engine-entries.ts";

/**
 * Allowed-import table (data), by package directory. `src` entries are importable everywhere,
 * `tests` entries only from tests. `modules` adds every `./<x>/module` subpath of the snapshot.
 */
const TABLE = {
  schema: { src: ["."], tests: [] },
  kit: { src: [".", "./plugin", "./module"], tests: [] },
  core: {
    src: [".", "./system", "./actor", "./scene", "./tween", "./zone", "./store"],
    modules: true,
    tests: ["./testing", "./node"],
  },
  math: { src: ["."], tests: [] },
  "renderer-core": { src: [".", "./module"], tests: ["./testing"] },
  "camera-core": { src: [".", "./module"], tests: [] },
  "physics-core": { src: ["."], tests: [] },
};

/**
 * Package sets the conformance checks read (data), as package names. Lists are sorted on output.
 * `forbidden`: never imported by a plugin. `testBuild`: the forbidden ones a test may import
 * to run a real build. `peerPlacement`: must sit in peerDependencies. `hookOwners`: the owner
 * of each framework hook namespace.
 */
const PACKAGE_SETS = {
  forbidden: [
    "@gwenjs/app",
    "@gwenjs/vite",
    "@gwenjs/physics2d",
    "@gwenjs/physics3d",
    "@gwenjs/physics3d-fracture",
  ],
  testBuild: ["@gwenjs/app", "@gwenjs/vite"],
  peerPlacement: [
    "@gwenjs/camera-core",
    "@gwenjs/physics-core",
    "@gwenjs/physics2d",
    "@gwenjs/physics3d",
    "@gwenjs/renderer-core",
  ],
  math: "@gwenjs/math",
  hookOwners: {
    viewport: "@gwenjs/renderer-core",
    camera: "@gwenjs/camera-core",
    physics: "@gwenjs/physics-core",
    physics3d: "@gwenjs/physics3d",
  },
};

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function readErrorCode(error) {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

function parseArguments(argv) {
  const options = { stdout: false, check: false, packages: DEFAULT_PACKAGES, out: DEFAULT_OUT };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--stdout") {
      options.stdout = true;
    } else if (argument === "--check") {
      options.check = true;
    } else if (argument === "--packages" || argument === "--out") {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${argument} needs a value`);
      options[argument.slice(2)] = path.resolve(value);
      index += 1;
    } else {
      throw new Error(`unknown argument ${argument}`);
    }
  }
  return options;
}

async function readSnapshot(packagesDir, directory) {
  try {
    const text = await readFile(path.join(packagesDir, directory, "public-api.snap.json"), "utf8");
    return JSON.parse(text);
  } catch (error) {
    // A package that is not published yet has no snapshot.
    if (readErrorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

function stringArray(directory, subpath, field, value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`${directory}/public-api.snap.json: ${subpath}.${field} is not a string array`);
  }
  return value;
}

/** Subpaths that are never importable by a plugin, whatever the table says. */
function isInternalSubpath(subpath) {
  return (
    subpath === "./internal" || subpath.startsWith("./internal/") || subpath.startsWith("./wasm/")
  );
}

function specifierOf(directory, subpath) {
  return subpath === "." ? `@gwenjs/${directory}` : `@gwenjs/${directory}${subpath.slice(1)}`;
}

async function collectEntries(packagesDir) {
  const entries = {};
  const testOnly = [];
  for (const [directory, rule] of Object.entries(TABLE)) {
    const snapshot = await readSnapshot(packagesDir, directory);
    if (snapshot === undefined) continue;
    const moduleEntries =
      rule.modules === true
        ? Object.keys(snapshot).filter(
            (subpath) => /^\.\/[^/]+\/module$/.test(subpath) && !isInternalSubpath(subpath),
          )
        : [];
    const wanted = [
      ...rule.src.map((subpath) => ({ subpath, onlyInTests: false })),
      ...moduleEntries.map((subpath) => ({ subpath, onlyInTests: false })),
      ...rule.tests.map((subpath) => ({ subpath, onlyInTests: true })),
    ];
    for (const { subpath, onlyInTests } of wanted) {
      const entry = snapshot[subpath];
      if (entry === undefined) continue;
      const specifier = specifierOf(directory, subpath);
      const names = [
        ...stringArray(directory, subpath, "values", entry.values),
        ...stringArray(directory, subpath, "types", entry.types),
      ];
      entries[specifier] = [...new Set(names)].sort(compareText);
      if (onlyInTests) testOnly.push(specifier);
    }
  }
  return { entries, testOnly: testOnly.sort(compareText) };
}

async function listSources(directory) {
  let found;
  try {
    found = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    // A package with no src directory declares no GwenProvides key.
    if (readErrorCode(error) === "ENOENT") return [];
    throw error;
  }
  const files = [];
  for (const entry of found) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") files.push(...(await listSources(full)));
    } else if (/\.(ts|tsx|mts)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
      files.push(full);
    }
  }
  return files.sort(compareText);
}

function memberName(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (ts.isComputedPropertyName(name) && ts.isStringLiteral(name.expression)) {
    return name.expression.text;
  }
  return undefined;
}

/**
 * True for `interface GwenProvides` or `interface GwenEngineServices` of schema itself or inside
 * `declare module "@gwenjs/schema"`.
 */
function isFrameworkProvides(node, directory) {
  if (!ts.isInterfaceDeclaration(node)) return false;
  if (node.name.text !== "GwenProvides" && node.name.text !== "GwenEngineServices") return false;
  if (directory === "schema" && ts.isSourceFile(node.parent)) return true;
  const block = node.parent;
  const declaration = ts.isModuleBlock(block) ? block.parent : undefined;
  return (
    declaration !== undefined &&
    ts.isModuleDeclaration(declaration) &&
    ts.isStringLiteral(declaration.name) &&
    declaration.name.text === "@gwenjs/schema"
  );
}

async function collectProvidesKeys(packagesDir) {
  const keys = {};
  const directories = (await readdir(packagesDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(compareText);
  for (const directory of directories) {
    for (const file of await listSources(path.join(packagesDir, directory, "src"))) {
      const text = await readFile(file, "utf8");
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      const visit = (node) => {
        if (isFrameworkProvides(node, directory)) {
          for (const member of node.members) {
            const name =
              ts.isPropertySignature(member) || ts.isMethodSignature(member)
                ? memberName(member.name)
                : undefined;
            if (name === undefined) continue;
            const owner = `@gwenjs/${directory}`;
            if (!Object.hasOwn(keys, name)) {
              keys[name] = owner;
            } else if (keys[name] !== owner) {
              throw new Error(
                `${node.name.text} key "${name}" declared by ${keys[name]} and ${owner}`,
              );
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return keys;
}

/** The array literal behind `expression`, through `as const`, `satisfies` and parentheses. */
function arrayLiteralOf(expression) {
  let current = expression;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression;
  }
  return ts.isArrayLiteralExpression(current) ? current : undefined;
}

function rowProperty(row, wanted) {
  for (const member of row.properties) {
    if (ts.isPropertyAssignment(member) && memberName(member.name) === wanted) {
      return ts.isStringLiteralLike(member.initializer) ? member.initializer.text : undefined;
    }
  }
  return undefined;
}

/**
 * `{ id: target }` of `ENGINE_ENTRY_ROWS` in the vite table, parsed and never imported. A tree
 * with no such file has no engine entry: `{}`. A file whose table is not a list of string rows
 * throws, naming the file.
 */
async function collectEngineEntries(packagesDir) {
  const file = path.join(packagesDir, ENGINE_ENTRIES_FILE);
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (readErrorCode(error) === "ENOENT") return {};
    throw error;
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let rows;
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === "ENGINE_ENTRY_ROWS" &&
        declaration.initializer !== undefined
      ) {
        rows = arrayLiteralOf(declaration.initializer);
      }
    }
  }
  if (rows === undefined) throw new Error(`${file}: ENGINE_ENTRY_ROWS is not an array literal`);
  const targets = {};
  for (const row of rows.elements) {
    const id = ts.isObjectLiteralExpression(row) ? rowProperty(row, "id") : undefined;
    const target = ts.isObjectLiteralExpression(row) ? rowProperty(row, "target") : undefined;
    if (id === undefined || target === undefined) {
      throw new Error(`${file}: an ENGINE_ENTRY_ROWS row has no string id and target`);
    }
    targets[id] = target;
  }
  return targets;
}

function stringList(items, indent, prefix) {
  const quoted = items.map((item) => JSON.stringify(item));
  const inline = `${indent}${prefix}[${quoted.join(", ")}]`;
  if (items.length === 0) return `${indent}${prefix}[]`;
  if (inline.length + 1 <= PRINT_WIDTH) return inline;
  const inner = quoted.map((item) => `${indent}  ${item},`);
  return [`${indent}${prefix}[`, ...inner, `${indent}]`].join("\n");
}

function propertyKey(key) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function render({ entries, testOnly, provides, engine }) {
  const entryLines = Object.keys(entries)
    .sort(compareText)
    .map(
      (specifier) => `${stringList(entries[specifier], "  ", `${JSON.stringify(specifier)}: `)},`,
    );
  const providerLines = Object.keys(provides)
    .sort(compareText)
    .map((key) => `  ${propertyKey(key)}: ${JSON.stringify(provides[key])},`);
  const engineLines = Object.keys(engine)
    .sort(compareText)
    .map((id) => `  ${propertyKey(id)}: ${JSON.stringify(engine[id])},`);
  const object = (lines) => (lines.length === 0 ? "{}" : `{\n${lines.join("\n")}\n}`);
  const ownerLines = Object.keys(PACKAGE_SETS.hookOwners)
    .sort(compareText)
    .map((key) => `  ${propertyKey(key)}: ${JSON.stringify(PACKAGE_SETS.hookOwners[key])},`);
  const sorted = (items) => [...items].sort(compareText);
  return [
    "// @generated",
    "// Generated by scripts/generate-framework-entries.mjs from the public-api.snap.json files and",
    "// the GwenProvides and GwenEngineServices declarations of packages/, and the engine entry table",
    "// of packages/vite. Do not edit.",
    'import type { FrameworkHookNamespace } from "@gwenjs/schema";',
    "",
    `export const FRAMEWORK_ENTRIES: Readonly<Record<string, readonly string[]>> = ${object(entryLines)};`,
    "",
    `${stringList(testOnly, "", "export const FRAMEWORK_TEST_ONLY_ENTRIES: readonly string[] = ")};`,
    "",
    `${stringList(sorted(PACKAGE_SETS.forbidden), "", "export const FRAMEWORK_FORBIDDEN_IMPORTS: readonly string[] = ")};`,
    "",
    `${stringList(sorted(PACKAGE_SETS.testBuild), "", "export const FRAMEWORK_TEST_BUILD_IMPORTS: readonly string[] = ")};`,
    "",
    `${stringList(sorted(PACKAGE_SETS.peerPlacement), "", "export const FRAMEWORK_PEER_PLACEMENT: readonly string[] = ")};`,
    "",
    `export const FRAMEWORK_MATH_PACKAGE = ${JSON.stringify(PACKAGE_SETS.math)};`,
    "",
    `export const FRAMEWORK_HOOK_OWNERS: Readonly<Record<FrameworkHookNamespace, string>> = ${object(ownerLines)};`,
    "",
    `export const FRAMEWORK_PROVIDES_KEYS: Readonly<Record<string, string>> = ${object(providerLines)};`,
    "",
    `export const ENGINE_ENTRY_TARGETS: Readonly<Record<string, string>> = ${object(engineLines)};`,
    "",
  ].join("\n");
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const { entries, testOnly } = await collectEntries(options.packages);
  const provides = await collectProvidesKeys(options.packages);
  const engine = await collectEngineEntries(options.packages);
  const text = render({ entries, testOnly, provides, engine });
  if (options.stdout) {
    process.stdout.write(text);
    return;
  }
  if (options.check) {
    const committed = await readFile(options.out, "utf8").catch((error) => {
      if (readErrorCode(error) === "ENOENT") return undefined;
      throw error;
    });
    if (committed !== text) {
      throw new Error(`${options.out} is out of date: run "pnpm generate" and commit it`);
    }
    return;
  }
  await mkdir(path.dirname(options.out), { recursive: true });
  await writeFile(options.out, text);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
