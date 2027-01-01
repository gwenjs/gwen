// The check `free-names`. A game applies no auto-import to `node_modules`, and `gwenLibrary()` adds
// none: a name a published script reads with no import is a `ReferenceError` for the player.
import path from "node:path";
import ts from "typescript";
import { reachedScripts } from "./check-kit-entries.js";
import { ConformanceErrorCodes } from "./errors.generated.js";
import { FRAMEWORK_ENTRIES, FRAMEWORK_TEST_ONLY_ENTRIES } from "./framework-entries.generated.js";
import { isRecord } from "./json.js";
import type { PackageContext } from "./package-context.js";
import { lineOf, parseSource, readTextIfPresent } from "./source-files.js";
import type { ConformanceFinding } from "./types.js";

/** Each name of an entry, with the first entry a published file may import it from, if one may. */
function importsByName(): ReadonlyMap<string, string | undefined> {
  // `@gwenjs/schema` goes last: a name of another entry is imported from that entry.
  const entries = Object.entries(FRAMEWORK_ENTRIES).sort(
    ([left], [right]) => Number(left === "@gwenjs/schema") - Number(right === "@gwenjs/schema"),
  );
  const imports = new Map<string, string | undefined>();
  for (const [entry, names] of entries) {
    const from = FRAMEWORK_TEST_ONLY_ENTRIES.includes(entry) ? undefined : entry;
    for (const name of names) imports.set(name, imports.get(name) ?? from);
  }
  return imports;
}

const IMPORTS = importsByName();

/** Whether `name` can read a binding, as opposed to naming a property, a label or an export. */
function isRead(name: ts.Identifier): boolean {
  const { parent } = name;
  if (ts.isPropertyAccessExpression(parent)) return parent.name !== name;
  if (ts.isBindingElement(parent)) return parent.propertyName !== name;
  if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return false;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return false;
  // `typeof name` does not throw for a name that nothing declares.
  return !ts.isTypeOfExpression(parent);
}

/** The checker of one file alone: no library and no import, so a global has no declaration. */
function checkerOf(source: ts.SourceFile): ts.TypeChecker {
  const host: ts.CompilerHost = {
    getSourceFile: (file) => (file === source.fileName ? source : undefined),
    fileExists: (file) => file === source.fileName,
    readFile: () => undefined,
    writeFile: () => undefined,
    getDefaultLibFileName: () => "lib.d.ts",
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (file) => file,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
  };
  const options = { allowJs: true, noLib: true, noResolve: true };
  return ts.createProgram([source.fileName], options, host).getTypeChecker();
}

/** The names of `IMPORTS` that `code` reads and binds nowhere, in source order. */
function freeNames(code: string): readonly { readonly name: string; readonly line: number }[] {
  // A fixed name: a built script of any extension is read as JavaScript.
  const source = parseSource({ full: "/built.js", relative: "/built.js" }, code);
  const checker = checkerOf(source);
  const free: { name: string; line: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && IMPORTS.has(node.text) && isRead(node)) {
      // The symbol of `{ name }` is the property: ask for the value it reads.
      const symbol = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
      if (symbol?.declarations === undefined) {
        free.push({ name: node.text, line: lineOf(source, node) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return free;
}

function finding(name: string, file: string, line: number): ConformanceFinding {
  const from = IMPORTS.get(name);
  return {
    code: ConformanceErrorCodes.FREE_NAME,
    message: `${file} reads ${name}, which it neither declares nor imports: the game gets a ReferenceError`,
    hint:
      from === undefined
        ? `Only a test entry exports ${name}, and a published file may not import it: remove the read.`
        : `Write import { ${name} } from "${from}" in the source, and build the package again.`,
    file,
    line,
  };
}

/** One finding for each free name of the package, at its first use: by file path, then position. */
export async function checkFreeNames(
  context: PackageContext,
): Promise<readonly ConformanceFinding[]> {
  const root = path.resolve(context.root);
  const manifest = isRecord(context.manifest) ? context.manifest : {};
  const found = new Map<string, ConformanceFinding>();
  for (const full of await reachedScripts(root, manifest)) {
    const code = await readTextIfPresent(full);
    if (code === undefined) continue;
    const file = path.relative(root, full).split(path.sep).join("/");
    for (const { name, line } of freeNames(code)) {
      if (!found.has(name)) found.set(name, finding(name, file, line));
    }
  }
  return [...found.values()];
}
