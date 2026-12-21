import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { engineFindings } from "./errors-engine.mjs";
import {
  anchorFindings,
  duplicateFindings,
  isListable,
  languageFindings,
  pagesFindings,
} from "./errors-rules.mjs";
const WRITE = "node scripts/errors-table.mjs --write";
function commandOf(pkg) {
  return pkg === undefined ? WRITE : `${WRITE} --package ${pkg}`;
}
function present(value) {
  return typeof value === "string" && value !== "";
}
function packageNames(root) {
  const dir = path.join(root, "packages");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(path.join(dir, entry.name, "errors.table.json")),
    )
    .map((entry) => entry.name)
    .sort();
}
function textFinding(table, entry, pkg) {
  const hit = { rule: "text", subject: `${table.prefix}:${entry.name}`, command: commandOf(pkg) };
  if (entry.constant !== false && !present(entry.const || table.const)) return hit;
  if (entry.kind !== "error") return undefined;
  const en = entry.en ?? {};
  const fr = entry.fr ?? {};
  if (!present(en.cause) || !present(fr.cause)) return hit;
  const exempt =
    Array.isArray(table.knownDifferences) &&
    table.knownDifferences.some(
      (item) => item.name === hit.subject && item.difference === "no-fix",
    );
  if (exempt) return present(en.fix) || present(fr.fix) ? hit : undefined;
  if (!present(en.fix) || !present(fr.fix)) return hit;
  return undefined;
}
function constLines(name, members) {
  if (members.length === 0) return [`export const ${name} = {} as const;`, ""];
  const lines = [`export const ${name} = {`];
  for (const member of members) {
    if (member.cause !== undefined) lines.push(`  /** ${member.cause} */`);
    lines.push(`  ${member.key}: ${JSON.stringify(member.code)},`);
  }
  lines.push("} as const;", "");
  return lines;
}
/** One `export const KEY = "CODE";` per member: a bundler keeps the codes a game reads. */
function shakeLines(members) {
  const lines = [];
  for (const member of members) {
    if (member.cause !== undefined) lines.push(`/** ${member.cause} */`);
    lines.push(`export const ${member.key} = ${JSON.stringify(member.code)};`);
  }
  lines.push("");
  return lines;
}
function kebab(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}
/** The module a shaken group without `emitTo` is written to, from the repo root. */
function moduleRel(pkg, name) {
  return `packages/${pkg}/src/${kebab(name)}.generated.ts`;
}
/** The package that owns `packages/<dir>/src/...`, as its import specifier. */
function specifierOf(rel) {
  return `@gwenjs/${rel.split("/")[1]}`;
}
/** The text of the table file, and of each const the table emits into another file. */
function render(table, pkg) {
  const groups = new Map();
  const codes = [];
  const emitTo = table.emitTo ?? {};
  const shake = new Set(Array.isArray(table.shake) ? table.shake : []);
  const read = new Set();
  for (const entry of table.codes) {
    const code = `${table.prefix}:${entry.name}`;
    if (entry.engine === true && entry.constant === false) codes.push(JSON.stringify(code));
    if (entry.constant === false) continue;
    const name = entry.const || table.const;
    if (entry.engine === true) {
      codes.push(`${name}.${entry.key ?? entry.name}`);
      read.add(name);
    }
    if (!groups.has(name)) groups.set(name, []);
    const member = { key: entry.key ?? entry.name, code };
    if (present(entry.en?.cause)) member.cause = entry.en.cause;
    groups.get(name).push(member);
  }
  if (groups.size === 0 && present(table.const)) groups.set(table.const, []);
  const lines = ["// @generated"];
  const emitted = [];
  const bySpecifier = new Map();
  const shaken = (name, members) => shake.has(name) && members.length > 0;
  for (const [name, members] of groups) {
    if (!present(emitTo[name])) continue;
    const body = shaken(name, members) ? shakeLines(members) : constLines(name, members);
    emitted.push({ rel: emitTo[name], text: ["// @generated", ...body].join("\n") });
    const specifier = specifierOf(emitTo[name]);
    bySpecifier.set(specifier, [...(bySpecifier.get(specifier) ?? []), name]);
  }
  for (const [specifier, names] of bySpecifier) {
    lines.push(`import { ${names.join(", ")} } from ${JSON.stringify(specifier)};`);
    lines.push(`export { ${names.join(", ")} };`, "");
  }
  let spaced = false;
  for (const [name, members] of groups) {
    if (present(emitTo[name]) || !shaken(name, members)) continue;
    const rel = moduleRel(pkg, name);
    const file = `./${path.posix.basename(rel, ".ts")}.js`;
    emitted.push({ rel, text: ["// @generated", ...shakeLines(members)].join("\n") });
    if (read.has(name))
      lines.push(`import * as ${name} from ${JSON.stringify(file)};`, `export { ${name} };`);
    else lines.push(`export * as ${name} from ${JSON.stringify(file)};`);
    spaced = true;
  }
  if (spaced) lines.push("");
  for (const [name, members] of groups) {
    if (!present(emitTo[name]) && !shaken(name, members)) lines.push(...constLines(name, members));
  }
  lines.push(`export const ENGINE_CODES = [${codes.join(", ")}] as const;`);
  lines.push("");
  return { text: lines.join("\n"), emitted };
}
const PAGES = [
  ["docs/api/errors.md", "en"],
  ["docs/fr/api/errors.md", "fr"],
];
function anchorOf(code) {
  return code.toLowerCase().replace(/[:_]/g, "-");
}
function trimNote(note) {
  return note.endsWith("\n") ? note.slice(0, -1) : note;
}
function entryBlock(prefix, entry, lang) {
  const code = `${prefix}:${entry.name}`;
  const anchor = anchorOf(code);
  const text = entry[lang] ?? {};
  const cause = present(text.cause) ? text.cause : undefined;
  const fix = present(text.fix) ? text.fix : undefined;
  const note = present(text.note) ? trimNote(text.note) : "";
  if (entry.kind === "listed") {
    let line = `- \`${code}\` {#${anchor}}`;
    let extra = "";
    if (cause !== undefined) {
      line += ` Cause. ${cause}`;
      if (fix !== undefined) line += ` Fix. ${fix}`;
      extra = note;
    } else if (note !== "") {
      const split = note.indexOf("\n\n");
      if (split === -1) line += ` ${note}`;
      else {
        line += ` ${note.slice(0, split)}`;
        extra = note.slice(split + 2);
      }
    }
    const tight = extra === "";
    return { line: tight ? line : `${line}\n\n${extra}`, bullet: true, tight };
  }
  const head = `### ${code} {#${anchor}}`;
  let body = "";
  if (cause !== undefined) {
    body = `Cause. ${cause}`;
    if (fix !== undefined) body += ` Fix. ${fix}`;
    if (note !== "") body += `\n\n${note}`;
  } else if (note !== "") body = note;
  return { line: body === "" ? head : `${head}\n\n${body}`, bullet: false, tight: false };
}
function regionBody(table, lang) {
  const blocks = table.codes.map((entry) => entryBlock(table.prefix, entry, lang));
  if (blocks.length === 0) return "";
  let out = blocks[0].line;
  for (let index = 1; index < blocks.length; index += 1) {
    const prev = blocks[index - 1];
    const next = blocks[index];
    out += `${prev.bullet && prev.tight && next.bullet ? "\n" : "\n\n"}${next.line}`;
  }
  return `${out}\n`;
}
function startLine(prefix) {
  return `<!-- errors-table:start ${prefix} | ${WRITE} -->`;
}
function endLine(prefix) {
  return `<!-- errors-table:end ${prefix} -->`;
}
function readOptional(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (typeof error !== "object" || error === null || error.code !== "ENOENT") throw error;
    return undefined;
  }
}
function findMarkers(text, prefix) {
  if (text === undefined) return { ok: false, lines: [] };
  const lines = text.split("\n");
  const starts = [];
  const ends = [];
  const open = startLine(prefix);
  const close = endLine(prefix);
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index] === open) starts.push(index);
    else if (lines[index] === close) ends.push(index);
  }
  return {
    ok: starts.length === 1 && ends.length === 1 && starts[0] < ends[0],
    lines,
    starts,
    ends,
  };
}
function writeRegion(text, prefix, body) {
  const found = findMarkers(text, prefix);
  const inner = body === "" ? [] : body.slice(0, -1).split("\n");
  return [
    ...found.lines.slice(0, found.starts[0] + 1),
    ...inner,
    ...found.lines.slice(found.ends[0]),
  ].join("\n");
}
function readRegion(text, prefix) {
  const found = findMarkers(text, prefix);
  const inner = found.lines.slice(found.starts[0] + 1, found.ends[0]);
  return inner.length === 0 ? "" : `${inner.join("\n")}\n`;
}
const SOURCE = /\.(ts|mjs)$/;
const NOT_SOURCE = /(^errors\.generated\.ts$|\.d\.ts$|\.(test|spec|test-d)\.(ts|mjs)$)/;
/** The entries of `dir`, or none when it vanished between the listing of its parent and now. */
function entriesOf(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}
/** The text of `file`, or nothing when it vanished after it was listed; any other error throws. */
function readSource(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
}
function sourceFiles(dir, out, skip = new Set()) {
  if (!existsSync(dir)) return out;
  for (const item of entriesOf(dir)) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      if (!["tests", "__tests__", "node_modules"].includes(item.name)) sourceFiles(full, out, skip);
    } else if (SOURCE.test(item.name) && !NOT_SOURCE.test(item.name) && !skip.has(full))
      out.push(full);
  }
  return out;
}
/** The text after `{` at `start` up to its matching `}`. */
function braceBody(text, start) {
  let depth = 1;
  let index = start;
  while (index < text.length && depth > 0) {
    if (text[index] === "{") depth += 1;
    else if (text[index] === "}") depth -= 1;
    index += 1;
  }
  return text.slice(start, index);
}
/** Every name that reads `name.KEY`: itself, and each object literal that spreads it. */
function aliasesOf(text, name) {
  const names = new Set([name]);
  const literals = [];
  for (const hit of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]*)?=\s*\{/g))
    literals.push([hit[1], braceBody(text, hit.index + hit[0].length)]);
  let grown = true;
  while (grown) {
    grown = false;
    for (const [alias, body] of literals) {
      if (names.has(alias)) continue;
      if ([...names].some((known) => new RegExp(`\\.\\.\\.\\s*${known}\\b`).test(body))) {
        names.add(alias);
        grown = true;
      }
    }
  }
  return names;
}
/** Rule `emitter`, check only: a code no hand-written source reads is a phantom. */
function emitterFindings(rootDir, tables) {
  const files = [];
  const dir = path.join(rootDir, "packages");
  const emitted = new Set();
  for (const name of packageNames(rootDir)) {
    const own = readTable(rootDir, name);
    for (const rel of Object.values(own.emitTo ?? {})) emitted.add(path.join(rootDir, rel));
    for (const group of own.shake ?? []) emitted.add(path.join(rootDir, moduleRel(name, group)));
  }
  for (const pkg of existsSync(dir) ? readdirSync(dir) : [])
    sourceFiles(path.join(dir, pkg, "src"), files, emitted);
  const text = files.map(readSource).join("\n");
  const literals = new Set(
    [...text.matchAll(/(?<![A-Z0-9_:])[A-Z][A-Z0-9_]*:[A-Z0-9_]+(?![A-Z0-9_])/g)].map(
      (hit) => hit[0],
    ),
  );
  const members = new Set(
    [...text.matchAll(/(?<![\w$])([A-Za-z_$][\w$]*)(?=\s*\??\.\s*([A-Za-z_$][\w$]*))/g)].map(
      (hit) => `${hit[1]}.${hit[2]}`,
    ),
  );
  const findings = [];
  for (const { name, table } of tables) {
    if (sourceFiles(path.join(rootDir, "packages", name, "src"), [], emitted).length === 0)
      continue;
    const aliases = new Map();
    for (const entry of table.codes) {
      if (!isListable(entry)) continue;
      const code = `${table.prefix}:${entry.name}`;
      if (literals.has(code)) continue;
      const owner = entry.constant === false ? undefined : entry.const || table.const;
      if (present(owner) && !aliases.has(owner)) aliases.set(owner, aliasesOf(text, owner));
      const key = entry.key ?? entry.name;
      const read =
        present(owner) && [...aliases.get(owner)].some((k) => members.has(`${k}.${key}`));
      if (!read) findings.push({ rule: "emitter", subject: code });
    }
  }
  return findings.sort((a, b) => (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0));
}
function relativeFile(dir) {
  return `packages/${dir}/src/errors.generated.ts`;
}
function readTable(rootDir, name) {
  return JSON.parse(
    readFileSync(path.join(rootDir, "packages", name, "errors.table.json"), "utf8"),
  );
}
export function generate(options) {
  const pkg = options.package;
  const rootDir = path.resolve(options.root ?? process.cwd());
  const command = commandOf(pkg);
  if (pkg !== undefined) {
    const folder = path.join(rootDir, "packages", pkg);
    if (!existsSync(folder) || !existsSync(path.join(folder, "errors.table.json"))) {
      return { pass: false, findings: [], missing: pkg };
    }
  }
  const names = pkg === undefined ? packageNames(rootDir) : [pkg];
  const tables = [];
  for (const name of names) {
    const table = readTable(rootDir, name);
    if (!Array.isArray(table.codes)) return { pass: false, findings: [], invalid: name };
    tables.push({ name, table });
  }
  const duplicate = duplicateFindings(tables);
  if (duplicate.length > 0) return { pass: false, findings: duplicate };
  const pageText = new Map();
  const regionFindings = [];
  if (tables.length > 0) {
    for (const [rel] of PAGES) pageText.set(rel, readOptional(path.join(rootDir, rel)));
    for (const item of tables) {
      for (const [rel] of PAGES) {
        if (!findMarkers(pageText.get(rel), item.table.prefix).ok)
          regionFindings.push({ rule: "region", subject: `${rel}:${item.table.prefix}`, command });
      }
    }
  }
  if (regionFindings.length > 0) return { pass: false, findings: regionFindings };
  const findings = [];
  const ready = [];
  for (const item of tables) {
    let bad = false;
    for (const entry of item.table.codes) {
      const hit = textFinding(item.table, entry, pkg);
      if (hit !== undefined) {
        findings.push(hit);
        bad = true;
      }
    }
    if (!bad) {
      const { text, emitted } = render(item.table, item.name);
      ready.push({ name: item.name, table: item.table, text, emitted });
    }
  }
  if (findings.length > 0) return { pass: false, findings };
  const engine = engineFindings(rootDir, tables, command);
  if (engine.length > 0) return { pass: false, findings: engine };
  if (options.mode !== "write") {
    const emitter = emitterFindings(rootDir, tables);
    if (emitter.length > 0) return { pass: false, findings: emitter };
    const language = languageFindings(tables, pageText);
    if (language.length > 0) return { pass: false, findings: language };
  }
  if (options.mode === "write") {
    for (const item of ready) {
      const file = path.join(rootDir, relativeFile(item.name));
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, item.text);
      for (const out of item.emitted) {
        const target = path.join(rootDir, out.rel);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, out.text);
      }
      for (const [rel, lang] of PAGES) {
        const next = writeRegion(
          pageText.get(rel),
          item.table.prefix,
          regionBody(item.table, lang),
        );
        pageText.set(rel, next);
      }
    }
    for (const [rel, text] of pageText) writeFileSync(path.join(rootDir, rel), text);
    return { pass: true, findings: [] };
  }
  for (const item of ready) {
    const current = readOptional(path.join(rootDir, relativeFile(item.name)));
    if (current !== item.text)
      findings.push({ rule: "stale", subject: relativeFile(item.name), command });
    for (const out of item.emitted) {
      if (readOptional(path.join(rootDir, out.rel)) !== out.text)
        findings.push({ rule: "stale", subject: out.rel, command });
    }
  }
  const stalePages = new Set();
  for (const item of ready) {
    for (const [rel, lang] of PAGES) {
      if (readRegion(pageText.get(rel), item.table.prefix) !== regionBody(item.table, lang))
        stalePages.add(rel);
    }
  }
  for (const rel of stalePages) findings.push({ rule: "stale", subject: rel, command });
  if (tables.length > 0 && pkg === undefined) {
    findings.push(...pagesFindings(pageText), ...anchorFindings(rootDir, pageText));
  }
  return { pass: findings.length === 0, findings };
}
function parseArgs(argv) {
  let mode;
  let pkg;
  let root;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--write" || argument === "--check") mode = argument.slice(2);
    else if (argument === "--package" || argument === "--root") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--"))
        throw new Error(`${argument} needs a value`);
      if (argument === "--package") pkg = value;
      else root = value;
      index += 1;
    } else throw new Error(`unknown argument ${argument}`);
  }
  if (mode !== "write" && mode !== "check") throw new Error("pass one of --write, --check");
  return { mode, package: pkg, root };
}
function main() {
  const result = generate(parseArgs(process.argv.slice(2)));
  if (result.missing !== undefined || result.invalid !== undefined) {
    const name = result.missing ?? result.invalid;
    const text =
      result.missing !== undefined
        ? `no errors table for ${name}`
        : `codes must be an array in ${name}`;
    process.stderr.write(`${text}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ pass: result.pass, findings: result.findings })}\n`);
  process.exit(result.pass ? 0 : 1);
}
const launched = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (launched === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
