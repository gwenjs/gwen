import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const NAME = /^[A-Z0-9_]+$/;

function matchLiteral(content, prefixes) {
  for (const prefix of prefixes) {
    const head = `${prefix}:`;
    if (!content.startsWith(head)) continue;
    const name = content.slice(head.length);
    if (NAME.test(name)) return `${prefix}:${name}`;
    return undefined;
  }
  return undefined;
}

function skipBlock(text, start) {
  let depth = 1;
  let i = start;
  while (i < text.length) {
    if (text[i] === "/" && text[i + 1] === "*") {
      depth += 1;
      i += 2;
      continue;
    }
    if (text[i] === "*" && text[i + 1] === "/") {
      depth -= 1;
      i += 2;
      if (depth === 0) return i;
      continue;
    }
    i += 1;
  }
  return i;
}

function readString(text, start) {
  let content = "";
  let i = start;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      content += text[i + 1] ?? "";
      i += 2;
      continue;
    }
    if (c === '"') return { content, next: i + 1 };
    if (c === "\n") return { content: "", next: i };
    content += c;
    i += 1;
  }
  return { content, next: i };
}

function codesIn(text, prefixes) {
  const found = new Set();
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const d = text[i + 1];
    if (c === "/" && d === "/") {
      const next = text.indexOf("\n", i + 2);
      i = next === -1 ? text.length : next + 1;
      continue;
    }
    if (c === "/" && d === "*") {
      i = skipBlock(text, i + 2);
      continue;
    }
    if (c === '"') {
      const read = readString(text, i + 1);
      const code = matchLiteral(read.content, prefixes);
      if (code !== undefined) found.add(code);
      i = read.next;
      continue;
    }
    i += 1;
  }
  return found;
}

function collectRs(dir, files) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectRs(full, files);
    else if (entry.isFile() && entry.name.endsWith(".rs")) files.push(full);
  }
}

function foundCodes(rootDir, prefixes) {
  const found = new Set();
  const crates = path.join(rootDir, "crates");
  if (!existsSync(crates)) return found;
  for (const entry of readdirSync(crates, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const files = [];
    collectRs(path.join(crates, entry.name, "src"), files);
    for (const file of files) {
      for (const code of codesIn(readFileSync(file, "utf8"), prefixes)) found.add(code);
    }
  }
  return found;
}

export function engineFindings(rootDir, tables, command) {
  const prefixes = tables.map((item) => item.table.prefix).sort((a, b) => b.length - a.length);
  const expected = new Set();
  const stale = new Set();
  for (const item of tables) {
    const marked = new Set();
    for (const entry of item.table.codes) {
      if (entry.engine === true) marked.add(`${item.table.prefix}:${entry.name}`);
    }
    for (const code of marked) expected.add(code);
    const known = Array.isArray(item.table.knownDifferences) ? item.table.knownDifferences : [];
    for (const diff of known) {
      if (diff.difference !== "engine-only") continue;
      if (marked.has(diff.name)) stale.add(diff.name);
      else expected.add(diff.name);
    }
  }
  const found = foundCodes(rootDir, prefixes);
  const subjects = new Set(stale);
  for (const code of found) if (!expected.has(code)) subjects.add(code);
  for (const code of expected) if (!found.has(code)) subjects.add(code);
  return [...subjects].sort().map((subject) => ({ rule: "engine", subject, command }));
}
