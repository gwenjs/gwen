import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The two files that hold the numeric serializer and the descriptors.
const FILES = ["packages/core/src/schema.ts", "packages/schema/src/component-types.ts"];

// The words are split so that this file holds none of the patterns it looks for.
const AT = "@";
const DIRECTIVE = new RegExp(`(//|/\\*).*${AT}ts-(expect-error|ignore|nocheck)`);
const ANY = "an" + "y";
const UNKNOWN = "un" + "known";
const BANNED = "Ref" + "lect";

/** The unsafe constructs of one source text, as `{ rule, line }` rows. The AST ignores strings and comments. */
export function findViolations(source) {
  const file = ts.createSourceFile("x.ts", source, ts.ScriptTarget.Latest, true);
  const found = [];
  const add = (rule, pos) =>
    found.push({ rule, line: file.getLineAndCharacterOfPosition(pos).line + 1 });
  const visit = (node) => {
    const isConst =
      ts.isAsExpression(node) &&
      ts.isTypeReferenceNode(node.type) &&
      node.type.typeName.getText(file) === "const";
    if ((ts.isAsExpression(node) && !isConst) || ts.isTypeAssertionExpression(node)) {
      add("cast", node.getStart(file));
    } else if (ts.isNonNullExpression(node)) {
      add("non-null", node.getStart(file));
    } else if (node.kind === ts.SyntaxKind.AnyKeyword) {
      add("any", node.getStart(file));
    } else if (
      ts.isIdentifier(node) &&
      node.text === BANNED &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
    ) {
      add(BANNED, node.getStart(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  source.split("\n").forEach((text, n) => {
    if (DIRECTIVE.test(text)) found.push({ rule: "directive", line: n + 1 });
  });
  return found;
}

/** The scan sees every unsafe construct and none of the safe ones: it cannot pass on nothing. */
function checkTheScan() {
  const unsafe = [
    ["cast", "const a = b as number;"],
    ["cast", `const a = b as ${UNKNOWN} as number;`, 2],
    ["cast", "const a = <number>b;"],
    [BANNED, `${BANNED}.get(view, name);`],
    ["any", `const a: ${ANY} = 1;`],
    ["non-null", "const a = map.get(key)!;"],
    ["directive", `// ${AT}ts-expect-error nope\nconst a: number = 'x';`],
    ["directive", `/* ${AT}ts-ignore */ foo();`],
  ];
  for (const [rule, source, count = 1] of unsafe) {
    assert.deepEqual(
      findViolations(source).map((row) => row.rule),
      Array.from({ length: count }, () => rule),
      source,
    );
  }
  const safe = [
    "const a = ['x'] as const;",
    "import { a as b } from './c';",
    "import * as ns from './c';",
    "export { a as b } from './c';",
    "if (a !== b || c != d) run();",
    "const ok = !flag && !(a || b);",
    `const s = 'a as b, ${ANY}, ${BANNED}, x!';`,
    `const t = \`a as b \${one} ${ANY} ${BANNED}\`;`,
    "const r = /^[gs]et!any$/;",
    `// as ${ANY} ${BANNED} x!\nconst a = 1;`,
    `const x = obj.${BANNED};`,
  ];
  for (const source of safe) {
    assert.deepEqual(findViolations(source), [], source);
  }
}

test("schema files hold no cast, banned global, any-type, non-null or directive", () => {
  checkTheScan();
  const own = readFileSync(fileURLToPath(import.meta.url), "utf8");
  assert.equal(own.includes(BANNED), false, "this file spells the banned global in one piece");
  for (const file of FILES) {
    const rows = findViolations(readFileSync(path.join(root, file), "utf8"));
    assert.deepEqual(
      rows,
      [],
      `${file}: ${rows.map((row) => `${row.rule}@${row.line}`).join(" ")}`,
    );
  }
});
