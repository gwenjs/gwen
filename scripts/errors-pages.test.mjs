import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts/errors-table.mjs");
const scratch = process.env.TMPDIR ?? tmpdir();
const WRITE = "node scripts/errors-table.mjs --write";
const EN = "docs/api/errors.md";
const FR = "docs/fr/api/errors.md";
const roots = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop(), { recursive: true, force: true });
});

function start(prefix) {
  return `<!-- errors-table:start ${prefix} | ${WRITE} -->`;
}
function end(prefix) {
  return `<!-- errors-table:end ${prefix} -->`;
}
function command(pkg) {
  return pkg === undefined ? WRITE : `${WRITE} --package ${pkg}`;
}
function section(dir, prefix, body) {
  const inner = body === "" ? "" : body.endsWith("\n") ? body : `${body}\n`;
  return `## @gwenjs/${dir}\n\n${start(prefix)}\n${inner}${end(prefix)}\n`;
}
function plant(tables, pages) {
  const root = mkdtempSync(path.join(scratch, "errors-pages-"));
  roots.push(root);
  for (const [dir, body] of Object.entries(tables)) {
    const folder = path.join(root, "packages", dir);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "errors.table.json"), `${JSON.stringify(body)}\n`);
  }
  for (const [rel, text] of Object.entries(pages)) {
    if (text === undefined) continue;
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}
function run(root, args) {
  return spawnSync(process.execPath, [script, ...args, "--root", root], {
    cwd: repo,
    encoding: "utf8",
  });
}
function parsed(result) {
  return JSON.parse((result.stdout ?? "").trim());
}
function page(root, rel) {
  const file = path.join(root, rel);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}
function constants(root, dir) {
  return path.join(root, "packages", dir, "src", "errors.generated.ts");
}
function texts(en, fr) {
  return { en, fr };
}
function row(name, kind, en, fr, extra = {}) {
  return { name, kind, ...texts(en, fr), ...extra };
}

const pairBody = {
  en: "### X:A_B {#x-a-b}\n\nCause. c. Fix. f.\n\n- `X:C` {#x-c} t\n- `X:D` {#x-d}\n",
  fr: "### X:A_B {#x-a-b}\n\nCause. c fr. Fix. f fr.\n\n- `X:C` {#x-c} t fr\n- `X:D` {#x-d}\n",
};
const pairTable = {
  prefix: "X",
  const: "XCodes",
  codes: [
    row("A_B", "error", { cause: "c.", fix: "f." }, { cause: "c fr.", fix: "f fr." }),
    row("C", "listed", { note: "t" }, { note: "t fr" }),
    row("D", "listed", {}, {}),
  ],
};
const pairConstants = `// @generated
export const XCodes = {
  /** c. */
  A_B: "X:A_B",
  C: "X:C",
  D: "X:D",
} as const;

export const ENGINE_CODES = [] as const;
`;

test("pages: two codes in each language region", () => {
  const empty = section("z", "Z", "");
  const root = plant(
    {
      x: pairTable,
      z: { prefix: "Z", const: "ZCodes", codes: [] },
    },
    { [EN]: `${section("x", "X", "")}\n${empty}`, [FR]: `${section("x", "X", "")}\n${empty}` },
  );
  const before = page(root, EN);
  const result = run(root, ["--write"]);
  assert.equal(page(root, EN), `${section("x", "X", pairBody.en)}\n${empty}`);
  assert.equal(page(root, FR), `${section("x", "X", pairBody.fr)}\n${empty}`);
  assert.equal(readFileSync(constants(root, "x"), "utf8"), pairConstants);
  assert.equal(result.status, 0);
  const zBefore = before.slice(before.indexOf(start("Z")));
  assert.equal(page(root, EN).slice(page(root, EN).indexOf(start("Z"))), zBefore);
  const check = run(root, ["--check", "--package", "z"]);
  assert.deepEqual(parsed(check), { pass: true, findings: [] });
});

test("pages: heading with cause and fix", () => {
  const root = plant(
    {
      x: {
        prefix: "X",
        const: "XCodes",
        codes: [row("BOTH", "error", { cause: "c.", fix: "f." }, { cause: "cfr.", fix: "ffr." })],
      },
    },
    { [EN]: section("x", "X", ""), [FR]: section("x", "X", "") },
  );
  const result = run(root, ["--write", "--package", "x"]);
  assert.equal(page(root, EN), section("x", "X", "### X:BOTH {#x-both}\n\nCause. c. Fix. f.\n"));
  assert.equal(
    page(root, FR),
    section("x", "X", "### X:BOTH {#x-both}\n\nCause. cfr. Fix. ffr.\n"),
  );
  assert.equal(result.status, 0);
});

test("pages: no-fix heading", () => {
  const root = plant(
    {
      x: {
        prefix: "X",
        const: "XCodes",
        knownDifferences: [{ name: "X:NOFIX", difference: "no-fix" }],
        codes: [row("NOFIX", "error", { cause: "c only." }, { cause: "c seul." })],
      },
    },
    { [EN]: section("x", "X", ""), [FR]: section("x", "X", "") },
  );
  run(root, ["--write", "--package", "x"]);
  assert.equal(page(root, EN), section("x", "X", "### X:NOFIX {#x-nofix}\n\nCause. c only.\n"));
  assert.equal(page(root, FR), section("x", "X", "### X:NOFIX {#x-nofix}\n\nCause. c seul.\n"));
});

test("pages: free text and note paragraph", () => {
  const root = plant(
    {
      x: {
        prefix: "X",
        const: "XCodes",
        codes: [
          row("FREE", "warning", { note: "Just the note." }, { note: "Juste la note." }),
          row(
            "WITH",
            "error",
            { cause: "c.", fix: "f.", note: "Note paragraph." },
            { cause: "cfr.", fix: "ffr.", note: "Paragraphe." },
          ),
        ],
      },
    },
    { [EN]: section("x", "X", ""), [FR]: section("x", "X", "") },
  );
  run(root, ["--write", "--package", "x"]);
  assert.equal(
    page(root, EN),
    section(
      "x",
      "X",
      "### X:FREE {#x-free}\n\nJust the note.\n\n### X:WITH {#x-with}\n\nCause. c. Fix. f.\n\nNote paragraph.\n",
    ),
  );
  assert.equal(
    page(root, FR),
    section(
      "x",
      "X",
      "### X:FREE {#x-free}\n\nJuste la note.\n\n### X:WITH {#x-with}\n\nCause. cfr. Fix. ffr.\n\nParagraphe.\n",
    ),
  );
});

test("pages: bullets and heading anchor", () => {
  const root = plant(
    {
      x: {
        prefix: "X",
        const: "XCodes",
        codes: [
          row("A_B", "error", { cause: "c.", fix: "f." }, { cause: "cfr.", fix: "ffr." }),
          row(
            "CAUSE",
            "listed",
            { cause: "c.", fix: "f.", note: "first line\n\nsecond line\n" },
            { cause: "cfr.", fix: "ffr.", note: "ligne\n" },
          ),
          row("PLAIN", "listed", { note: "plain\n" }, { note: "brut\n" }),
        ],
      },
    },
    { [EN]: section("x", "X", ""), [FR]: section("x", "X", "") },
  );
  run(root, ["--write", "--package", "x"]);
  assert.equal(
    page(root, EN),
    section(
      "x",
      "X",
      [
        "### X:A_B {#x-a-b}",
        "",
        "Cause. c. Fix. f.",
        "",
        "- `X:CAUSE` {#x-cause} Cause. c. Fix. f.",
        "",
        "first line",
        "",
        "second line",
        "",
        "- `X:PLAIN` {#x-plain} plain",
        "",
      ].join("\n"),
    ),
  );
  assert.equal(
    page(root, FR),
    section(
      "x",
      "X",
      [
        "### X:A_B {#x-a-b}",
        "",
        "Cause. cfr. Fix. ffr.",
        "",
        "- `X:CAUSE` {#x-cause} Cause. cfr. Fix. ffr.",
        "",
        "ligne",
        "",
        "- `X:PLAIN` {#x-plain} brut",
        "",
      ].join("\n"),
    ),
  );
});

test("pages: separators and indented table", () => {
  const tableNote = "cell\n\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n";
  const root = plant(
    {
      x: {
        prefix: "X",
        const: "XCodes",
        codes: [
          row("TABLE", "listed", { note: tableNote }, { note: tableNote }),
          row("MID", "listed", {}, {}),
          row("LAST", "listed", { note: "end" }, { note: "fin" }),
        ],
      },
    },
    { [EN]: section("x", "X", ""), [FR]: section("x", "X", "") },
  );
  run(root, ["--write", "--package", "x"]);
  assert.equal(
    page(root, EN),
    section(
      "x",
      "X",
      [
        "- `X:TABLE` {#x-table} cell",
        "",
        "  | a | b |",
        "  | - | - |",
        "  | 1 | 2 |",
        "",
        "- `X:MID` {#x-mid}",
        "- `X:LAST` {#x-last} end",
        "",
      ].join("\n"),
    ),
  );
});

test("pages: write twice, exact bodies", () => {
  const outside = "# Keep\n\n";
  const trailer = "\nTrailer stays.\n";
  const root = plant(
    { x: pairTable },
    {
      [EN]: `${outside}${section("x", "X", "OLD\n")}${trailer}`,
      [FR]: `${outside}${section("x", "X", "VIEUX\n")}${trailer}`,
    },
  );
  run(root, ["--write", "--package", "x"]);
  const en = `${outside}${section("x", "X", pairBody.en)}${trailer}`;
  const fr = `${outside}${section("x", "X", pairBody.fr)}${trailer}`;
  assert.equal(page(root, EN), en);
  assert.equal(page(root, FR), fr);
  const firstEn = readFileSync(path.join(root, EN));
  const firstFr = readFileSync(path.join(root, FR));
  const again = run(root, ["--write", "--package", "x"]);
  assert.equal(Buffer.compare(firstEn, readFileSync(path.join(root, EN))), 0);
  assert.equal(Buffer.compare(firstFr, readFileSync(path.join(root, FR))), 0);
  assert.equal(again.status, 0);
});

test("pages: check names stale page", () => {
  const edits = [
    [EN, "Cause. c.", "Cause. x."],
    [FR, "Cause. c fr.", "Cause. x fr."],
  ];
  for (const [rel, from, to] of edits) {
    const root = plant(
      { x: pairTable },
      { [EN]: section("x", "X", pairBody.en), [FR]: section("x", "X", pairBody.fr) },
    );
    run(root, ["--write", "--package", "x"]);
    const file = path.join(root, rel);
    const mutated = readFileSync(file, "utf8").replace(from, to);
    writeFileSync(file, mutated);
    const result = run(root, ["--check", "--package", "x"]);
    assert.deepEqual(parsed(result), {
      pass: false,
      findings: [{ rule: "stale", subject: rel, command: command("x") }],
    });
    assert.equal(result.status, 1);
    assert.equal(readFileSync(file, "utf8"), mutated);
  }
});

test("pages: marker defects fail, nothing written", () => {
  const valid = section("x", "X", "");
  const cases = [
    ["no start", "## @gwenjs/x\n\nHand.\n"],
    ["start no end", `## @gwenjs/x\n\n${start("X")}\n`],
    ["end no start", `## @gwenjs/x\n\n${end("X")}\n`],
    ["end before start", `## @gwenjs/x\n\n${end("X")}\n${start("X")}\n`],
    ["duplicate start", `## @gwenjs/x\n\n${start("X")}\n${start("X")}\n${end("X")}\n`],
    ["two pairs", `## @gwenjs/x\n\n${start("X")}\n${end("X")}\n${start("X")}\n${end("X")}\n`],
    ["page absent", undefined],
  ];
  for (const [, broken] of cases) {
    for (const mode of ["--write", "--check"]) {
      for (const rel of [EN, FR]) {
        const root = plant({ x: pairTable }, { [EN]: valid, [FR]: valid, [rel]: broken });
        const beforeEn = page(root, EN);
        const beforeFr = page(root, FR);
        const result = run(root, [mode, "--package", "x"]);
        assert.deepEqual(parsed(result), {
          pass: false,
          findings: [{ rule: "region", subject: `${rel}:X`, command: command("x") }],
        });
        assert.equal(result.status, 1);
        assert.equal(existsSync(constants(root, "x")), false);
        assert.equal(page(root, EN), beforeEn);
        assert.equal(page(root, FR), beforeFr);
      }
    }
  }
});

test("pages: region without table untouched", () => {
  const orphan = `${start("NOPE")}\nunpaired\n`;
  const root = plant(
    { x: pairTable },
    {
      [EN]: `# Top\n\n${section("x", "X", "OLD\n")}\n${orphan}`,
      [FR]: `# Haut\n\n${section("x", "X", "VIEUX\n")}\n${orphan}`,
    },
  );
  const result = run(root, ["--write", "--package", "x"]);
  assert.equal(page(root, EN), `# Top\n\n${section("x", "X", pairBody.en)}\n${orphan}`);
  assert.equal(result.status, 0);
  const edited = page(root, EN).replace("unpaired\n", "unpaired!\n");
  writeFileSync(path.join(root, EN), edited);
  const check = run(root, ["--check", "--package", "x"]);
  assert.deepEqual(parsed(check), { pass: true, findings: [] });
  assert.equal(readFileSync(path.join(root, EN), "utf8"), edited);
});

test("pages: --package one region only", () => {
  const other = {
    prefix: "Y",
    const: "YCodes",
    codes: [row("ONE", "error", { cause: "y.", fix: "yf." }, { cause: "yfr.", fix: "yff." })],
  };
  const oldY = "OLD Y\n";
  const root = plant(
    { x: pairTable, y: other },
    {
      [EN]: `${section("x", "X", "OLD X\n")}\n${section("y", "Y", oldY)}`,
      [FR]: `${section("x", "X", "VIEUX X\n")}\n${section("y", "Y", oldY)}`,
    },
  );
  const result = run(root, ["--write", "--package", "x"]);
  assert.equal(page(root, EN), `${section("x", "X", pairBody.en)}\n${section("y", "Y", oldY)}`);
  assert.equal(page(root, FR), `${section("x", "X", pairBody.fr)}\n${section("y", "Y", oldY)}`);
  assert.equal(existsSync(constants(root, "y")), false);
  assert.equal(result.status, 0);
});
