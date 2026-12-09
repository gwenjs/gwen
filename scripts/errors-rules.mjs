import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
function present(value) {
  return typeof value === "string" && value !== "";
}
function byText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
/** Rule `duplicate`: one code in two entries, in one table or in two. */
export function duplicateFindings(tables) {
  const seen = new Set();
  const twice = new Set();
  for (const { table } of tables) {
    for (const entry of table.codes) {
      const code = `${table.prefix}:${entry.name}`;
      if (seen.has(code)) twice.add(code);
      seen.add(code);
    }
  }
  return [...twice].sort(byText).map((subject) => ({ rule: "duplicate", subject }));
}
/** The nearest `## ` heading above the start marker of a prefix, or undefined. */
function sectionOf(text, prefix) {
  const lines = text.split("\n");
  const open = `<!-- errors-table:start ${prefix} |`;
  const at = lines.findIndex((line) => line.startsWith(open));
  for (let index = at - 1; index >= 0; index -= 1)
    if (lines[index].startsWith("## ")) return lines[index];
  return undefined;
}
/**
 * Rule `language`: a region outside a package section in a page, a note or a listed cause in one
 * language only. A region may share the section of a neighbour (SCHEMA sits under `## @gwenjs/kit`).
 */
export function languageFindings(tables, pages) {
  const findings = [];
  for (const { table } of tables) {
    if (table.codes.length === 0) continue;
    for (const [rel] of pages) {
      const section = sectionOf(pages.get(rel) ?? "", table.prefix);
      if (section === undefined || !section.startsWith("## @gwenjs/"))
        findings.push({ rule: "language", subject: `${rel}:${table.prefix}` });
    }
  }
  for (const { table } of tables) {
    for (const entry of table.codes) {
      const field = entry.kind === "error" ? "note" : entry.kind === "listed" ? "cause" : undefined;
      if (field === undefined) continue;
      if (present(entry.en?.[field]) !== present(entry.fr?.[field]))
        findings.push({ rule: "language", subject: `${table.prefix}:${entry.name}` });
    }
  }
  return findings;
}
function anchorsIn(text) {
  return [...text.matchAll(/\{#([^}\s]+)\}/g)].map((hit) => hit[1]);
}
/** Rule `pages`: a `{#...}` anchor held by one page only, read from disk. */
export function pagesFindings(pages) {
  const [first, second] = [...pages.values()].map((text) => new Set(anchorsIn(text ?? "")));
  const only = [...first]
    .filter((a) => !second.has(a))
    .concat([...second].filter((a) => !first.has(a)));
  return only.sort(byText).map((subject) => ({ rule: "pages", subject }));
}
/** The VitePress slug of a heading text. */
function slugOf(text) {
  return text
    .replace(/\{#[^}]*\}\s*$/, "")
    .replace(/`/g, "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[\s~!@#$%^&*()\-_+=[\]{}|;:"'“”‘’<>,.?/]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "_$1")
    .toLowerCase();
}
function validAnchors(text) {
  const valid = new Set(anchorsIn(text));
  for (const hit of text.matchAll(/^#{1,6}\s+(.*)$/gm)) valid.add(slugOf(hit[1]));
  return valid;
}
function markdownFiles(dir, out) {
  if (!existsSync(dir)) return out;
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      if (item.name !== "node_modules" && !item.name.startsWith(".")) markdownFiles(full, out);
    } else if (item.name.endsWith(".md")) out.push(full);
  }
  return out;
}
/** Rule `anchor`: a link to an errors page whose target anchor that page lacks. */
export function anchorFindings(rootDir, pages) {
  const docs = path.join(rootDir, "docs");
  const targets = new Map();
  for (const [rel, text] of pages)
    targets.set(path.resolve(rootDir, rel), validAnchors(text ?? ""));
  const missing = new Set();
  for (const file of markdownFiles(docs, [])) {
    const text = readFileSync(file, "utf8");
    for (const hit of text.matchAll(/\]\(([^)\s#]+)#([^)\s]+)\)/g)) {
      const link = hit[1].replace(/\.(md|html)$/, "");
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) continue;
      const base = link.startsWith("/")
        ? path.join(docs, link)
        : path.resolve(path.dirname(file), link);
      const valid = targets.get(`${base}.md`);
      if (valid === undefined) continue;
      let anchor = hit[2];
      try {
        anchor = decodeURIComponent(anchor);
      } catch {
        // keep the raw anchor
      }
      if (!valid.has(anchor)) missing.add(anchor);
    }
  }
  return [...missing].sort(byText).map((subject) => ({ rule: "anchor", subject }));
}
/** Framework prefixes (from the tables) and plugin prefixes (rows of the namespace table with no table). */
export function prefixesOf(rootDir) {
  const dir = path.join(rootDir, "packages");
  const framework = [];
  for (const item of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
    const file = path.join(dir, item.name, "errors.table.json");
    if (item.isDirectory() && existsSync(file))
      framework.push(JSON.parse(readFileSync(file, "utf8")).prefix);
  }
  const page = path.join(rootDir, "docs/api/errors.md");
  const plugin = [];
  if (existsSync(page)) {
    const section =
      readFileSync(page, "utf8")
        .split(/^## /m)
        .find((part) => part.startsWith("Namespaces\n")) ?? "";
    for (const hit of section.matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|/gm))
      if (!framework.includes(hit[1])) plugin.push(hit[1]);
  }
  return { framework: framework.sort(byText), plugin: plugin.sort(byText) };
}
