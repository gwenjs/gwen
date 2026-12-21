import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts/errors-table.mjs");
const oxfmt = path.join(repo, "node_modules/.bin/oxfmt");
const scratch = process.env.TMPDIR ?? tmpdir();
const WRITE = "node scripts/errors-table.mjs --write";
const needsOxfmt = {
  skip:
    process.env.GITHUB_JOB === "agent-hygiene"
      ? "the agent-hygiene job has no node_modules"
      : false,
};
const FRAME = "The frame loop threw.";
const PLUGIN = "Plugin setup failed.";
function writeCmd(pkg) {
  return pkg === undefined ? WRITE : `${WRITE} --package ${pkg}`;
}
function texts(cause) {
  return { en: { cause, fix: "Fix." }, fr: { cause: "Cause fr.", fix: "Fix fr." } };
}
function errorEntry(name, cause, extra = {}) {
  return { name, kind: "error", ...texts(cause), ...extra };
}
function constantEntry(name, cause, extra = {}) {
  return { name, kind: "constant", en: { cause }, ...extra };
}
function table(prefix, constName, codes, known) {
  const body = { prefix, codes };
  if (constName !== undefined) body.const = constName;
  if (known !== undefined) body.knownDifferences = known;
  return body;
}
function coreTable() {
  return table("CORE", "CoreErrorCodes", [
    errorEntry("FRAME_LOOP_ERROR", FRAME, { engine: true }),
    errorEntry("PLUGIN_SETUP_ERROR", PLUGIN),
  ]);
}
function member(key, code, cause) {
  return cause === undefined ? { key, code } : { key, code, cause };
}
function generated(groups, codes) {
  const lines = ["// @generated"];
  for (const group of groups) {
    if (group.members.length === 0) lines.push(`export const ${group.name} = {} as const;`);
    else {
      lines.push(`export const ${group.name} = {`);
      for (const item of group.members) {
        if (item.cause !== undefined) lines.push(`  /** ${item.cause} */`);
        lines.push(`  ${item.key}: ${JSON.stringify(item.code)},`);
      }
      lines.push("} as const;");
    }
    lines.push("");
  }
  const refs = codes.map((code) => {
    for (const group of groups) {
      const hit = group.members.find((item) => item.code === code);
      if (hit !== undefined) return `${group.name}.${hit.key}`;
    }
    return JSON.stringify(code);
  });
  lines.push(`export const ENGINE_CODES = [${refs.join(", ")}] as const;`);
  lines.push("");
  return lines.join("\n");
}
function oneFile(constName, key, code, cause, codes) {
  return generated([{ name: constName, members: [member(key, code, cause)] }], codes);
}
function coreFile() {
  return generated(
    [
      {
        name: "CoreErrorCodes",
        members: [
          member("FRAME_LOOP_ERROR", "CORE:FRAME_LOOP_ERROR", FRAME),
          member("PLUGIN_SETUP_ERROR", "CORE:PLUGIN_SETUP_ERROR", PLUGIN),
        ],
      },
    ],
    ["CORE:FRAME_LOOP_ERROR"],
  );
}
function setup(tables) {
  const root = mkdtempSync(path.join(scratch, "errors-table-"));
  const sections = [];
  for (const [dir, body] of Object.entries(tables)) {
    const folder = path.join(root, "packages", dir);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "errors.table.json"), `${JSON.stringify(body)}\n`);
    if (Array.isArray(body.codes)) {
      const lines = [];
      for (const entry of body.codes) {
        if (entry.engine === true) lines.push(`"${body.prefix}:${entry.name}"`);
      }
      if (lines.length > 0) {
        const src = path.join(root, "crates", dir, "src");
        mkdirSync(src, { recursive: true });
        writeFileSync(path.join(src, "lib.rs"), `${lines.join("\n")}\n`);
      }
    }
    const open = `<!-- errors-table:start ${body.prefix} | ${WRITE} -->`;
    const close = `<!-- errors-table:end ${body.prefix} -->`;
    sections.push(`## @gwenjs/${dir}\n\n${open}\n${close}\n`);
  }
  if (sections.length > 0) {
    const page = `${sections.join("\n")}\n`;
    for (const rel of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      const file = path.join(root, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, page);
    }
  }
  return root;
}
function outFile(root, dir) {
  return path.join(root, "packages", dir, "src", "errors.generated.ts");
}
function textOf(root, dir) {
  const file = outFile(root, dir);
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}
function run(root, args) {
  return spawnSync(process.execPath, [script, ...args, "--root", root], {
    cwd: repo,
    encoding: "utf8",
  });
}
function parsed(result) {
  const line = (result.stdout ?? "").trim();
  if (line === "") return null;
  try {
    const value = JSON.parse(line);
    if (typeof value !== "object" || value === null) return null;
    return value;
  } catch {
    return null;
  }
}
function withRoot(tables, fn) {
  const root = setup(tables);
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function textResult(code, pkg) {
  return { pass: false, findings: [{ rule: "text", subject: code, command: writeCmd(pkg) }] };
}
function staleResult(dir, pkg) {
  const subject = `packages/${dir}/src/errors.generated.ts`;
  return { pass: false, findings: [{ rule: "stale", subject, command: writeCmd(pkg) }] };
}
function without(field) {
  const entry = errorEntry("BROKEN", "Cause en.");
  const [lang, key] = field.split(".");
  delete entry[lang][key];
  return entry;
}
function assertMissingText(entry) {
  withRoot({ core: table("CORE", "CoreErrorCodes", [entry]) }, (root) => {
    const result = run(root, ["--check", "--package", "core"]);
    assert.deepEqual(parsed(result), textResult("CORE:BROKEN", "core"));
    assert.equal(result.status, 1);
  });
}
const pair = {
  a: table("A", "ACodes", [errorEntry("ONE", "One.", { engine: true })]),
  b: table("B", "BCodes", [errorEntry("TWO", "Two.", { engine: true })]),
};
const fileA = oneFile("ACodes", "ONE", "A:ONE", "One.", ["A:ONE"]);
const fileB = oneFile("BCodes", "TWO", "B:TWO", "Two.", ["B:TWO"]);
test("write: two codes", () => {
  withRoot({ core: coreTable() }, (root) => {
    const result = run(root, ["--write", "--package", "core"]);
    assert.equal(textOf(root, "core"), coreFile());
    assert.equal(result.status, 0);
  });
});
test("write: zero codes", () => {
  withRoot({ core: table("CORE", "CoreErrorCodes", []) }, (root) => {
    const result = run(root, ["--write"]);
    assert.equal(textOf(root, "core"), generated([{ name: "CoreErrorCodes", members: [] }], []));
    assert.equal(result.status, 0);
  });
});
test("write: two tables, one skipped", () => {
  withRoot(pair, (root) => {
    mkdirSync(path.join(root, "packages", "c"));
    writeFileSync(path.join(root, "packages", "c", "readme.txt"), "skip\n");
    const result = run(root, ["--write"]);
    assert.equal(textOf(root, "a"), fileA);
    assert.equal(textOf(root, "b"), fileB);
    assert.equal(existsSync(outFile(root, "c")), false);
    assert.equal(result.status, 0);
  });
  const empty = mkdtempSync(path.join(scratch, "errors-table-"));
  try {
    mkdirSync(path.join(empty, "packages"));
    const result = run(empty, ["--write"]);
    assert.equal(result.status, 0);
    assert.deepEqual(readdirSync(path.join(empty, "packages")), []);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});
test("write: --package one only", () => {
  withRoot(pair, (root) => {
    const result = run(root, ["--write", "--package", "a"]);
    assert.equal(textOf(root, "a"), fileA);
    assert.equal(existsSync(outFile(root, "b")), false);
    assert.equal(result.status, 0);
  });
});
test("write: const and key overrides", () => {
  withRoot(
    {
      app: table("APP", "AppCodes", [
        constantEntry("ONE", "First cause.", { const: "ExtraCodes", key: "Custom" }),
        constantEntry("TWO", "Second cause."),
        constantEntry("THREE", "Third cause.", { const: "ExtraCodes" }),
      ]),
    },
    (root) => {
      const result = run(root, ["--write", "--package", "app"]);
      assert.equal(
        textOf(root, "app"),
        generated(
          [
            {
              name: "ExtraCodes",
              members: [
                member("Custom", "APP:ONE", "First cause."),
                member("THREE", "APP:THREE", "Third cause."),
              ],
            },
            { name: "AppCodes", members: [member("TWO", "APP:TWO", "Second cause.")] },
          ],
          [],
        ),
      );
      assert.equal(result.status, 0);
    },
  );
});
test("write: constant false", () => {
  withRoot(
    {
      core: table("CORE", "CoreErrorCodes", [
        errorEntry("HIDDEN", "Hidden cause.", { constant: false, engine: true }),
        errorEntry("SHOWN", "Shown cause."),
      ]),
    },
    (root) => {
      const result = run(root, ["--write"]);
      assert.equal(
        textOf(root, "core"),
        generated(
          [{ name: "CoreErrorCodes", members: [member("SHOWN", "CORE:SHOWN", "Shown cause.")] }],
          ["CORE:HIDDEN"],
        ),
      );
      assert.equal(result.status, 0);
    },
  );
});
test("write: twice same bytes", () => {
  withRoot(
    {
      gw: table("GW", "FirstCodes", [
        constantEntry("ZED", "Zed cause.", { const: "SecondCodes", key: "Zed", engine: true }),
        constantEntry("ALPHA", "Alpha cause.", { engine: true }),
        constantEntry("MID", "Mid cause.", { const: "SecondCodes", key: "Amy" }),
      ]),
    },
    (root) => {
      const expected = generated(
        [
          {
            name: "SecondCodes",
            members: [member("Zed", "GW:ZED", "Zed cause."), member("Amy", "GW:MID", "Mid cause.")],
          },
          { name: "FirstCodes", members: [member("ALPHA", "GW:ALPHA", "Alpha cause.")] },
        ],
        ["GW:ZED", "GW:ALPHA"],
      );
      run(root, ["--write", "--package", "gw"]);
      assert.equal(textOf(root, "gw"), expected);
      const file = outFile(root, "gw");
      const first = readFileSync(file);
      run(root, ["--write", "--package", "gw"]);
      assert.equal(Buffer.compare(first, readFileSync(file)), 0);
    },
  );
});
test("write: oxfmt check", needsOxfmt, () => {
  withRoot({ core: coreTable() }, (root) => {
    run(root, ["--write", "--package", "core"]);
    assert.equal(textOf(root, "core"), coreFile());
    const result = spawnSync(oxfmt, ["--check", outFile(root, "core")], { encoding: "utf8" });
    assert.equal(result.status, 0);
  });
});
test("check: write then check passes", () => {
  withRoot({ core: coreTable() }, (root) => {
    run(root, ["--write", "--package", "core"]);
    const result = run(root, ["--check", "--package", "core"]);
    assert.equal(textOf(root, "core"), coreFile());
    assert.deepEqual(parsed(result), { pass: true, findings: [] });
    assert.equal(result.status, 0);
  });
});
test("check: changed char is stale", () => {
  withRoot({ core: coreTable() }, (root) => {
    run(root, ["--write", "--package", "core"]);
    assert.equal(textOf(root, "core"), coreFile());
    const file = outFile(root, "core");
    const mutated = readFileSync(file, "utf8").replace("@generated", "Xgenerated");
    writeFileSync(file, mutated);
    const result = run(root, ["--check", "--package", "core"]);
    assert.deepEqual(parsed(result), staleResult("core", "core"));
    assert.equal(result.status, 1);
    assert.equal(readFileSync(file, "utf8"), mutated);
  });
});
test("check: missing file is stale", () => {
  withRoot({ core: coreTable() }, (root) => {
    run(root, ["--write", "--package", "core"]);
    assert.equal(textOf(root, "core"), coreFile());
    const file = outFile(root, "core");
    rmSync(file);
    const result = run(root, ["--check", "--package", "core"]);
    assert.deepEqual(parsed(result), staleResult("core", "core"));
    assert.equal(result.status, 1);
    assert.equal(existsSync(file), false);
  });
});
test("check: --package ignores other stale", () => {
  withRoot(pair, (root) => {
    run(root, ["--write"]);
    assert.equal(textOf(root, "a"), fileA);
    const file = outFile(root, "b");
    const mutated = readFileSync(file, "utf8").replace("@generated", "Xgenerated");
    writeFileSync(file, mutated);
    const result = run(root, ["--check", "--package", "a"]);
    assert.deepEqual(parsed(result), { pass: true, findings: [] });
    assert.equal(result.status, 0);
    assert.equal(readFileSync(file, "utf8"), mutated);
  });
});
test("check: unknown package", () => {
  withRoot({}, (root) => {
    mkdirSync(path.join(root, "packages", "bare-pkg"), { recursive: true });
    const missingFolder = run(root, ["--check", "--package", "ghost-pkg"]);
    assert.match(missingFolder.stderr ?? "", /ghost-pkg/);
    assert.equal(missingFolder.status, 1);
    const missingTable = run(root, ["--write", "--package", "bare-pkg"]);
    assert.match(missingTable.stderr ?? "", /bare-pkg/);
    assert.equal(missingTable.status, 1);
    assert.equal(existsSync(outFile(root, "bare-pkg")), false);
  });
});
test("write: no const name", () => {
  withRoot({ core: table("CORE", undefined, [{ name: "LOST", kind: "constant" }]) }, (root) => {
    const result = run(root, ["--write", "--package", "core"]);
    assert.deepEqual(parsed(result), textResult("CORE:LOST", "core"));
    assert.equal(result.status, 1);
    assert.equal(existsSync(outFile(root, "core")), false);
  });
});
test("text: missing en.cause", () => {
  assertMissingText(without("en.cause"));
});
test("text: missing en.fix", () => {
  assertMissingText(without("en.fix"));
});
test("text: missing fr.cause", () => {
  assertMissingText(without("fr.cause"));
});
test("text: missing fr.fix", () => {
  assertMissingText(without("fr.fix"));
});
test("text: write fails, no file", () => {
  withRoot({ core: table("CORE", "CoreErrorCodes", [without("en.cause")]) }, (root) => {
    const result = run(root, ["--write", "--package", "core"]);
    assert.deepEqual(parsed(result), textResult("CORE:BROKEN", "core"));
    assert.equal(existsSync(outFile(root, "core")), false);
  });
});
test("text: warning and listed pass", () => {
  withRoot(
    {
      app: table("APP", "AppCodes", [
        { name: "WARN", kind: "warning" },
        { name: "LIST", kind: "listed" },
      ]),
    },
    (root) => {
      run(root, ["--write", "--package", "app"]);
      const result = run(root, ["--check", "--package", "app"]);
      assert.equal(
        textOf(root, "app"),
        generated(
          [{ name: "AppCodes", members: [member("WARN", "APP:WARN"), member("LIST", "APP:LIST")] }],
          [],
        ),
      );
      assert.deepEqual(parsed(result), { pass: true, findings: [] });
      assert.equal(result.status, 0);
    },
  );
});
test("write: missing codes fails", () => {
  const bodies = [
    { prefix: "CORE", const: "CoreErrorCodes" },
    { prefix: "CORE", const: "CoreErrorCodes", entries: [{ name: "X", engine: true }] },
  ];
  for (const body of bodies) {
    withRoot({ core: body }, (root) => {
      const result = run(root, ["--write", "--package", "core"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr ?? "", /codes must be an array/);
      assert.equal(existsSync(outFile(root, "core")), false);
    });
  }
});
test("text: no-fix then fix", () => {
  const known = [{ name: "APP:OPTIONAL", difference: "no-fix" }];
  const row = (en, fr) =>
    table("APP", "AppCodes", [{ name: "OPTIONAL", kind: "error", en, fr }], known);
  withRoot({ app: row({ cause: "Cause en." }, { cause: "Cause fr." }) }, (root) => {
    const json = path.join(root, "packages", "app", "errors.table.json");
    run(root, ["--write", "--package", "app"]);
    const passed = run(root, ["--check", "--package", "app"]);
    assert.deepEqual(parsed(passed), { pass: true, findings: [] });
    assert.equal(passed.status, 0);
    for (const side of ["en", "fr"]) {
      const en = { cause: "Cause en." };
      const fr = { cause: "Cause fr." };
      if (side === "en") en.fix = "Only one.";
      else fr.fix = "Un seul.";
      writeFileSync(json, `${JSON.stringify(row(en, fr))}\n`);
      const failed = run(root, ["--check", "--package", "app"]);
      assert.deepEqual(parsed(failed), textResult("APP:OPTIONAL", "app"));
      assert.equal(failed.status, 1);
    }
  });
});
test("write: engine codes by reference", () => {
  withRoot({ core: coreTable() }, (root) => {
    const result = run(root, ["--write", "--package", "core"]);
    const text = textOf(root, "core");
    assert.match(
      text,
      /^export const ENGINE_CODES = \[CoreErrorCodes\.FRAME_LOOP_ERROR\] as const;$/m,
    );
    assert.equal(text.slice(text.indexOf("ENGINE_CODES")).includes('"CORE:'), false);
    assert.equal(result.status, 0);
  });
  withRoot({ core: table("CORE", "CoreErrorCodes", []) }, (root) => {
    run(root, ["--write"]);
    assert.match(textOf(root, "core"), /^export const ENGINE_CODES = \[\] as const;$/m);
  });
});
const EMIT = "packages/schema/src/core-codes.generated.ts";
function emitTable() {
  return { ...coreTable(), emitTo: { CoreErrorCodes: EMIT } };
}
function emittedFile() {
  return [
    "// @generated",
    "export const CoreErrorCodes = {",
    `  /** ${FRAME} */`,
    '  FRAME_LOOP_ERROR: "CORE:FRAME_LOOP_ERROR",',
    `  /** ${PLUGIN} */`,
    '  PLUGIN_SETUP_ERROR: "CORE:PLUGIN_SETUP_ERROR",',
    "} as const;",
    "",
  ].join("\n");
}
function importingFile() {
  return [
    "// @generated",
    'import { CoreErrorCodes } from "@gwenjs/schema";',
    "export { CoreErrorCodes };",
    "",
    "export const ENGINE_CODES = [CoreErrorCodes.FRAME_LOOP_ERROR] as const;",
    "",
  ].join("\n");
}
function emittedPair() {
  return {
    core: emitTable(),
    schema: table("SCH", "SchemaErrorCodes", [errorEntry("ONE", "One.")]),
  };
}
function emittedStale(pkg) {
  return { pass: false, findings: [{ rule: "stale", subject: EMIT, command: writeCmd(pkg) }] };
}
test("write: a const emitted into another package", () => {
  withRoot({ core: emitTable() }, (root) => {
    const result = run(root, ["--write", "--package", "core"]);
    const file = path.join(root, EMIT);
    assert.equal(existsSync(file) ? readFileSync(file, "utf8") : "", emittedFile());
    assert.equal(textOf(root, "core"), importingFile());
    assert.equal(result.status, 0);
  });
});
test("write: a shake group emits one const per code and keeps ENGINE_CODES reads", () => {
  const shaken = { ...emitTable(), shake: ["CoreErrorCodes"] };
  withRoot({ core: shaken }, (root) => {
    const result = run(root, ["--write", "--package", "core"]);
    const file = path.join(root, EMIT);
    assert.equal(
      existsSync(file) ? readFileSync(file, "utf8") : "",
      [
        "// @generated",
        `/** ${FRAME} */`,
        'export const FRAME_LOOP_ERROR = "CORE:FRAME_LOOP_ERROR";',
        `/** ${PLUGIN} */`,
        'export const PLUGIN_SETUP_ERROR = "CORE:PLUGIN_SETUP_ERROR";',
        "",
      ].join("\n"),
    );
    assert.equal(textOf(root, "core"), importingFile());
    assert.equal(result.status, 0);
  });
  const empty = { ...table("CORE", "CoreErrorCodes", []), emitTo: { CoreErrorCodes: EMIT } };
  withRoot({ core: { ...empty, shake: ["CoreErrorCodes"] } }, (root) => {
    run(root, ["--write", "--package", "core"]);
    const file = path.join(root, EMIT);
    assert.equal(
      existsSync(file) ? readFileSync(file, "utf8") : "",
      "// @generated\nexport const CoreErrorCodes = {} as const;\n",
    );
  });
});
test("write: a shake group without emitTo gets its own module and a namespace line", () => {
  const body = {
    ...table("APP", "AppCodes", [
      errorEntry("ONE", "One.", { engine: true }),
      errorEntry("TWO", "Two."),
      errorEntry("OTHER", "Other.", { const: "ExtraCodes", key: "ONE" }),
    ]),
    shake: ["AppCodes", "ExtraCodes", "NoSuchGroup"],
  };
  withRoot({ app: body }, (root) => {
    const result = run(root, ["--write", "--package", "app"]);
    const src = path.join(root, "packages", "app", "src");
    const read = (name) =>
      existsSync(path.join(src, name)) ? readFileSync(path.join(src, name), "utf8") : "";
    assert.equal(
      read("app-codes.generated.ts"),
      [
        "// @generated",
        "/** One. */",
        'export const ONE = "APP:ONE";',
        "/** Two. */",
        'export const TWO = "APP:TWO";',
        "",
      ].join("\n"),
    );
    assert.equal(
      read("extra-codes.generated.ts"),
      '// @generated\n/** Other. */\nexport const ONE = "APP:OTHER";\n',
    );
    assert.equal(
      read("errors.generated.ts"),
      [
        "// @generated",
        'import * as AppCodes from "./app-codes.generated.js";',
        "export { AppCodes };",
        'export * as ExtraCodes from "./extra-codes.generated.js";',
        "",
        "export const ENGINE_CODES = [AppCodes.ONE] as const;",
        "",
      ].join("\n"),
    );
    assert.equal(existsSync(path.join(src, "no-such-group.generated.ts")), false);
    assert.equal(result.status, 0);
    const own = run(root, ["--check", "--package", "app"]);
    assert.deepEqual(parsed(own), { pass: true, findings: [] });
    writeFileSync(path.join(src, "use.ts"), "export const used = AppCodes.ONE;\n");
    const phantom = run(root, ["--check", "--package", "app"]);
    assert.deepEqual(parsed(phantom), {
      pass: false,
      findings: [{ rule: "emitter", subject: "APP:OTHER" }],
    });
  });
  withRoot({ app: { ...table("APP", "AppCodes", []), shake: ["AppCodes"] } }, (root) => {
    run(root, ["--write", "--package", "app"]);
    const src = path.join(root, "packages", "app", "src");
    assert.equal(
      existsSync(path.join(src, "app-codes.generated.ts"))
        ? readFileSync(path.join(src, "app-codes.generated.ts"), "utf8")
        : "",
      "// @generated\nexport const AppCodes = {} as const;\n",
    );
  });
});
test("check: --package core names a stale emitted file, --package schema ignores it", () => {
  withRoot(emittedPair(), (root) => {
    run(root, ["--write"]);
    const file = path.join(root, EMIT);
    assert.equal(existsSync(file) ? readFileSync(file, "utf8") : "", emittedFile());
    const mutated = readFileSync(file, "utf8").replace("@generated", "Xgenerated");
    writeFileSync(file, mutated);
    const core = run(root, ["--check", "--package", "core"]);
    assert.deepEqual(parsed(core), emittedStale("core"));
    assert.equal(core.status, 1);
    const schema = run(root, ["--check", "--package", "schema"]);
    assert.deepEqual(parsed(schema), { pass: true, findings: [] });
    assert.equal(schema.status, 0);
    run(root, ["--write", "--package", "schema"]);
    assert.equal(readFileSync(file, "utf8"), mutated);
    const full = run(root, ["--check"]);
    assert.ok(
      parsed(full)?.findings.some((item) => item.subject === EMIT && item.rule === "stale"),
    );
    assert.equal(full.status, 1);
  });
});
test("check: an emitted file is not read as source", () => {
  withRoot({ core: emitTable() }, (root) => {
    run(root, ["--write", "--package", "core"]);
    mkdirSync(path.dirname(path.join(root, EMIT)), { recursive: true });
    writeFileSync(path.join(root, EMIT), emittedFile());
    const own = path.join(root, "packages", "core", "src");
    mkdirSync(own, { recursive: true });
    writeFileSync(
      path.join(own, "use.ts"),
      "export const used = CoreErrorCodes.FRAME_LOOP_ERROR;\n",
    );
    const result = run(root, ["--check", "--package", "core"]);
    assert.deepEqual(parsed(result), {
      pass: false,
      findings: [{ rule: "emitter", subject: "CORE:PLUGIN_SETUP_ERROR" }],
    });
    assert.equal(result.status, 1);
  });
});
