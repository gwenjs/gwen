/**
 * Prove that every changed production line is a move.
 * Lines match across hunks and files. Each removed line is used once.
 * A leftover added line pairs with the leftover removed line that sits
 * beside the removed line its neighbour matched. One pair is one failure
 * on the added side.
 *
 * @typedef {'changed' | 'visibility-widened' | 'different-symbol'} MoveReason
 * @typedef {{ file: string, side: 'added' | 'removed', line: number, text: string, reason: MoveReason }} MoveFailure
 * @typedef {{ file: string, line: number }} MovedLine
 * @typedef {{
 *   pass: boolean,
 *   moved: number,
 *   glue: number,
 *   edited: number,
 *   failures: MoveFailure[],
 *   exempt: MovedLine[],
 *   files: string[],
 * }} MoveProof
 */

import { appendFileSync } from "node:fs";
import { isChangedTestFile } from "./check-pr-contract.mjs";

/**
 * Same exclusions as isDocsPath in the PR contract. isDocsPath stays private.
 * @param {string} file
 * @returns {boolean}
 */
function isDocsPath(file) {
  const normalized = String(file).split("\\").join("/");
  if (normalized.startsWith(".github/workflows/") || normalized.startsWith(".github/actions/"))
    return false;
  if (
    /\.(?:[cm]?[jt]s|tsx|jsx|vue|sh)$/.test(normalized) ||
    /(?:^|\/)package\.json$/.test(normalized)
  )
    return false;
  return (
    normalized.startsWith("docs/") ||
    normalized.endsWith(".md") ||
    normalized.startsWith(".github/")
  );
}

/**
 * Production when the path is not docs and not a test file.
 * The test-file check gets no diff, so an inline Rust test module stays production.
 * @param {string} file
 * @returns {boolean}
 */
export function isProductionPath(file) {
  if (isDocsPath(file)) return false;
  return !isChangedTestFile(file);
}

/**
 * @param {string} text
 * @returns {string}
 */
function normalize(text) {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (quote) {
      out += c;
      if (c === "\\" && i + 1 < text.length) {
        out += next;
        i += 1;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      out += c;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") continue;
    out += c;
  }
  return out;
}

/**
 * @param {string} text
 * @returns {string}
 */
function stripVisibility(text) {
  return text
    .replace(/\bpub\s*\(\s*crate\s*\)\s*/g, "")
    .replace(/\bpub\s*\(\s*super\s*\)\s*/g, "")
    .replace(/\bpub\s*\(\s*in\s+[^)]*\)\s*/g, "")
    .replace(/\bpub\s+/g, "")
    .replace(/\bexport\s+/g, "");
}

/**
 * @param {string} text
 * @returns {string}
 */
function visibilityOf(text) {
  if (/\bpub\s*\(\s*super\s*\)/.test(text)) return "super";
  if (/\bpub\s*\(\s*crate\s*\)/.test(text)) return "crate";
  if (/\bpub\s*\(\s*in\s+/.test(text)) return "in";
  if (/\bexport\b/.test(text)) return "export";
  if (/\bpub\b/.test(text)) return "pub";
  return "private";
}

const RANK = { private: 0, super: 1, crate: 2, in: 2, export: 3, pub: 3 };

/**
 * @param {string} text
 * @returns {string}
 */
function codeTokens(text) {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (quote) {
      if (c === "\\") {
        i += 1;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === "/" && next === "/") break;
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      continue;
    }
    out += c;
  }
  const ids = out.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  const skip = new Set(["pub", "crate", "super", "export", "in"]);
  return ids.filter((id) => !skip.has(id)).join("\0");
}

/**
 * @param {string} text
 * @returns {string}
 */
function itemName(text) {
  const match = stripVisibility(text).match(
    /\b(?:fn|function|const|let|class|struct|enum|type|interface)\s+([A-Za-z_][A-Za-z0-9_]*)/,
  );
  return match?.[1] ?? "";
}

/**
 * Module path of a Rust file. `lib.rs` and `main.rs` are the crate root.
 * `mod.rs` is the directory's module. Other files use their path after `src/`.
 * @param {string} file
 * @returns {string[]}
 */
function modulePath(file) {
  const norm = file.split("\\").join("/");
  const at = norm.lastIndexOf("/src/");
  let rel = at === -1 ? norm.replace(/^src\//, "") : norm.slice(at + "/src/".length);
  if (rel === "lib.rs" || rel === "main.rs") return [];
  rel = rel.replace(/\.rs$/, "");
  if (rel.endsWith("/mod")) rel = rel.slice(0, -4);
  if (rel === "mod" || rel === "") return [];
  return rel.split("/");
}

/**
 * `pub(super)` is accepted when the parent module of the new file is the
 * former module or one of its ancestors. Child and sibling pass. A grandchild
 * or an unrelated module does not.
 * @param {string} formerFile
 * @param {string} newFile
 * @returns {boolean}
 */
function pubSuperReaches(formerFile, newFile) {
  const parent = modulePath(newFile).slice(0, -1);
  const former = modulePath(formerFile);
  if (parent.length > former.length) return false;
  return parent.every((part, index) => former[index] === part);
}

/**
 * @param {string} text
 * @returns {{ sideEffect: boolean, names: string[] } | null}
 */
function parseImport(text) {
  const trimmed = text.trim();
  if (/^import\s+['"][^'"]+['"]\s*;?$/.test(trimmed)) return { sideEffect: true, names: [] };
  const ts = trimmed.match(/^import\s+(?:type\s+)?([\s\S]+?)\s+from\s+['"][^'"]+['"]\s*;?$/);
  if (ts) return { sideEffect: false, names: clauseNames(ts[1] ?? "") };
  const rust = trimmed.match(/^(?:pub(?:\s*\([^)]*\))?\s+)?use\s+([^;]+);$/);
  if (rust) return { sideEffect: false, names: rustNames(rust[1] ?? "") };
  return null;
}

/**
 * @param {string} clause
 * @returns {string[]}
 */
function clauseNames(clause) {
  /** @type {string[]} */
  const names = [];
  const brace = clause.match(/\{([^}]*)\}/);
  if (brace) {
    for (const part of (brace[1] ?? "").split(",")) {
      const bit = part.trim();
      if (bit === "") continue;
      names.push((bit.split(/\s+as\s+/)[0] ?? "").trim());
    }
  }
  const before = clause
    .replace(/\{[^}]*\}/, "")
    .trim()
    .replace(/,$/, "")
    .trim();
  if (before === "") return names;
  const star = before.match(/\*\s+as\s+([A-Za-z_][A-Za-z0-9_]*)/);
  if (star?.[1]) names.push(star[1]);
  else if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(before)) names.push(before);
  return names;
}

/**
 * @param {string} body
 * @returns {string[]}
 */
function rustNames(body) {
  /** @type {string[]} */
  const names = [];
  const brace = body.match(/\{([^}]*)\}/);
  const head = (brace ? body.slice(0, brace.index) : body).replace(/\s+as\s+\w+\s*$/, "").trim();
  if (brace) {
    for (const part of (brace[1] ?? "").split(",")) {
      const bit = part.trim().replace(/\s+as\s+\w+$/, "");
      if (bit === "" || bit === "*") continue;
      const segs = bit.split("::");
      const last = (segs[segs.length - 1] ?? "").trim();
      if (last) names.push(last);
    }
    return names;
  }
  if (head.endsWith("::*") || head === "") return names;
  const segs = head.split("::");
  const last = (segs[segs.length - 1] ?? "").trim();
  if (last) names.push(last);
  return names;
}

/**
 * @param {string} file
 * @param {string} name
 * @returns {string[]}
 */
function modCandidates(file, name) {
  const norm = file.split("\\").join("/");
  const slash = norm.lastIndexOf("/");
  const dir = slash === -1 ? "" : norm.slice(0, slash);
  const base = (slash === -1 ? norm : norm.slice(slash + 1)).replace(/\.rs$/, "");
  const prefix = dir === "" ? "" : `${dir}/`;
  /** @type {string[]} */
  const paths = [`${prefix}${name}.rs`, `${prefix}${name}/mod.rs`];
  if (base !== "mod" && base !== "lib" && base !== "main") {
    paths.push(`${prefix}${base}/${name}.rs`, `${prefix}${base}/${name}/mod.rs`);
  }
  return paths;
}

/**
 * @typedef {{
 *   text: string,
 *   file: string,
 *   line: number,
 *   used: boolean,
 *   kind: string,
 *   match: DiffLine | null,
 *   hunk: number,
 * }} DiffLine
 */

/**
 * @param {string} diffText
 * @returns {{ files: string[], added: DiffLine[], removed: DiffLine[], created: Set<string> }}
 */
function parseDiff(diffText) {
  /** @type {string[]} */
  const files = [];
  /** @type {DiffLine[]} */
  const added = [];
  /** @type {DiffLine[]} */
  const removed = [];
  const created = new Set();
  let oldPath = "";
  let headPath = "";
  let sawHead = false;
  let deleted = false;
  let isNew = false;
  let binary = false;
  let inHunk = false;
  let newLine = 1;
  let oldLine = 1;
  let hunk = 0;

  const finish = () => {
    if (sawHead && headPath && !deleted) files.push(headPath);
    if (isNew && headPath && !deleted) created.add(headPath);
    oldPath = "";
    headPath = "";
    sawHead = false;
    deleted = false;
    isNew = false;
    binary = false;
    inHunk = false;
  };

  for (const line of String(diffText).split("\n")) {
    if (line.startsWith("diff --git ")) {
      finish();
      const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (match) {
        oldPath = match[1] ?? "";
        headPath = match[2] ?? "";
        sawHead = true;
      }
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      deleted = true;
      continue;
    }
    if (line.startsWith("new file mode")) {
      isNew = true;
      continue;
    }
    if (line.startsWith("rename from ")) {
      oldPath = line.slice("rename from ".length).trim();
      continue;
    }
    if (line.startsWith("rename to ")) {
      headPath = line.slice("rename to ".length).trim();
      sawHead = true;
      deleted = false;
      continue;
    }
    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
      binary = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      const next = line.slice(4).trim();
      if (next === "/dev/null") isNew = true;
      else oldPath = next.replace(/^a\//, "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      const next = line.slice(4).trim();
      if (next === "/dev/null") deleted = true;
      else {
        headPath = next.replace(/^b\//, "");
        sawHead = true;
        deleted = false;
      }
      continue;
    }
    if (line.startsWith("@@")) {
      const match = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)/);
      oldLine = match ? Number(match[1]) : 1;
      newLine = match ? Number(match[2]) : 1;
      hunk += 1;
      inHunk = true;
      continue;
    }
    if (binary || !inHunk || line.startsWith("\\")) continue;
    if (line.startsWith("+")) {
      if (headPath && isProductionPath(headPath)) {
        added.push({
          text: line.slice(1),
          file: headPath,
          line: newLine,
          used: false,
          kind: "",
          match: null,
          hunk,
        });
      }
      newLine += 1;
      continue;
    }
    if (line.startsWith("-")) {
      if (oldPath && isProductionPath(oldPath)) {
        removed.push({
          text: line.slice(1),
          file: oldPath,
          line: oldLine,
          used: false,
          kind: "",
          match: null,
          hunk,
        });
      }
      oldLine += 1;
      continue;
    }
    if (line.startsWith(" ")) {
      oldLine += 1;
      newLine += 1;
    }
  }
  finish();
  return { files, added, removed, created };
}

/**
 * @param {DiffLine} line
 * @param {DiffLine[]} lines
 * @returns {DiffLine[]}
 */
function adjacent(line, lines) {
  const same = lines.filter((item) => item.file === line.file);
  const index = same.indexOf(line);
  /** @type {DiffLine[]} */
  const found = [];
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const item = same[cursor];
    if (!item || item.text.trim() === "") continue;
    found.push(item);
    break;
  }
  for (let cursor = index + 1; cursor < same.length; cursor += 1) {
    const item = same[cursor];
    if (!item || item.text.trim() === "") continue;
    found.push(item);
    break;
  }
  return found;
}

/**
 * @param {DiffLine} line
 * @param {DiffLine[]} added
 * @param {DiffLine[]} removed
 * @returns {DiffLine | null}
 */
function pairWith(line, added, removed) {
  for (const neighbour of adjacent(line, added)) {
    if (!neighbour.match) continue;
    for (const beside of adjacent(neighbour.match, removed)) {
      if (!beside.used) return beside;
    }
  }
  return null;
}

/**
 * @param {DiffLine} line
 * @param {Set<string>} created
 * @returns {boolean}
 */
function isModGlue(line, created) {
  const match = line.text.match(/^\s*(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z0-9_]+)\s*;/);
  if (!match?.[1]) return false;
  return modCandidates(line.file, match[1]).some((candidate) => created.has(candidate));
}

/**
 * @param {DiffLine} line
 * @param {DiffLine[]} added
 * @param {DiffLine[]} removed
 * @returns {boolean}
 */
function isGlueImport(line, added, removed) {
  const parsed = parseImport(line.text);
  if (!parsed || parsed.sideEffect || parsed.names.length === 0) return false;
  /** @type {Set<string>} */
  const sources = new Set();
  for (const addedLine of added) {
    if (addedLine.file === line.file && addedLine.match) sources.add(addedLine.match.file);
  }
  for (const source of sources) {
    /** @type {Set<string>} */
    const had = new Set();
    for (const old of removed) {
      if (old.file !== source) continue;
      const imp = parseImport(old.text);
      if (!imp || imp.sideEffect) continue;
      for (const name of imp.names) had.add(name);
    }
    if (parsed.names.every((name) => had.has(name))) return true;
  }
  /** @type {Set<string>} */
  const movedHere = new Set();
  /** @type {Set<string>} */
  const allMoved = new Set();
  for (const old of removed) {
    if (!old.used) continue;
    const name = itemName(old.text);
    if (!name) continue;
    allMoved.add(name);
    if (old.file === line.file) movedHere.add(name);
  }
  if (parsed.names.some((name) => movedHere.has(name))) return true;
  for (const old of removed) {
    const imp = parseImport(old.text);
    if (!imp || imp.sideEffect) continue;
    if (!parsed.names.every((name) => imp.names.includes(name))) continue;
    if (parsed.names.some((name) => allMoved.has(name))) return true;
  }
  return false;
}

/**
 * @param {DiffLine} oldLine
 * @param {DiffLine} newLine
 * @param {DiffLine[]} added
 * @returns {boolean}
 */
function visibilityAllowed(oldLine, newLine, added) {
  const oldRank = RANK[visibilityOf(oldLine.text)];
  const newRank = RANK[visibilityOf(newLine.text)];
  if (newRank <= oldRank) return true;
  const next = visibilityOf(newLine.text);
  if (next === "super" && pubSuperReaches(oldLine.file, newLine.file)) return true;
  if (next !== "export") return false;
  const name = itemName(newLine.text);
  if (!name) return false;
  return added.some((line) => {
    if (line.file !== oldLine.file) return false;
    const parsed = parseImport(line.text);
    return Boolean(parsed && !parsed.sideEffect && parsed.names.includes(name));
  });
}

/**
 * @param {DiffLine} oldLine
 * @param {DiffLine} newLine
 * @param {DiffLine[]} added
 * @returns {MoveReason}
 */
function pairReason(oldLine, newLine, added) {
  if (codeTokens(oldLine.text) !== codeTokens(newLine.text)) return "different-symbol";
  if (!visibilityAllowed(oldLine, newLine, added)) return "visibility-widened";
  return "changed";
}

/**
 * @param {string} diffText
 * @returns {MoveProof}
 */

/**
 * Unmatched lines of one hunk pair in order. One pair is one added failure.
 * Only a surplus line stays on its own side.
 * @param {DiffLine[]} added
 * @param {DiffLine[]} removed
 * @param {MoveFailure[]} failures
 */
function pairSameHunk(added, removed, failures) {
  /** @type {Set<number>} */
  const ids = new Set();
  for (const line of added) if (!line.used && line.text.trim() !== "") ids.add(line.hunk);
  for (const line of removed) if (!line.used && line.text.trim() !== "") ids.add(line.hunk);
  for (const id of ids) {
    const nextAdded = added.filter((line) => !line.used && line.hunk === id && line.text.trim() !== "");
    const nextRemoved = removed.filter((line) => !line.used && line.hunk === id && line.text.trim() !== "");
    const count = Math.min(nextAdded.length, nextRemoved.length);
    for (let index = 0; index < count; index += 1) {
      const line = nextAdded[index];
      const partner = nextRemoved[index];
      if (!line || !partner) continue;
      partner.used = true;
      line.used = true;
      line.kind = "fail";
      line.match = partner;
      failures.push({
        file: line.file,
        side: "added",
        line: line.line,
        text: line.text,
        reason: pairReason(partner, line, added),
      });
    }
  }
}

export function moveProof(diffText) {
  const { files, added, removed, created } = parseDiff(diffText);
  /** @type {MoveFailure[]} */
  const failures = [];
  for (const line of added) {
    if (line.text.trim() === "") continue;
    const hit = removed.find(
      (old) => !old.used && old.text.trim() !== "" && normalize(old.text) === normalize(line.text),
    );
    if (!hit) continue;
    hit.used = true;
    line.used = true;
    line.kind = "moved";
    line.match = hit;
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const stripped = normalize(stripVisibility(line.text));
    if (stripped === "") continue;
    const hit = removed.find(
      (old) => !old.used && normalize(stripVisibility(old.text)) === stripped,
    );
    if (!hit) continue;
    hit.used = true;
    line.used = true;
    line.match = hit;
    if (visibilityAllowed(hit, line, added)) line.kind = "moved";
    else {
      line.kind = "fail";
      failures.push({
        file: line.file,
        side: "added",
        line: line.line,
        text: line.text,
        reason: "visibility-widened",
      });
    }
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    if (isModGlue(line, created)) {
      line.used = true;
      line.kind = "glue";
      continue;
    }
    const parsed = parseImport(line.text);
    if (parsed) {
      line.used = true;
      if (!parsed.sideEffect && isGlueImport(line, added, removed)) line.kind = "glue";
      else {
        line.kind = "fail";
        failures.push({
          file: line.file,
          side: "added",
          line: line.line,
          text: line.text,
          reason: "changed",
        });
      }
      continue;
    }
  }
  pairSameHunk(added, removed, failures);
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const partner = pairWith(line, added, removed);
    if (partner) {
      partner.used = true;
      line.used = true;
      line.kind = "fail";
      failures.push({
        file: line.file,
        side: "added",
        line: line.line,
        text: line.text,
        reason: pairReason(partner, line, added),
      });
      continue;
    }
    line.used = true;
    line.kind = "fail";
    failures.push({
      file: line.file,
      side: "added",
      line: line.line,
      text: line.text,
      reason: "changed",
    });
  }
  for (const line of removed) {
    if (line.used || line.text.trim() === "") continue;
    const parsed = parseImport(line.text);
    const accepted =
      parsed &&
      !parsed.sideEffect &&
      parsed.names.length > 0 &&
      added.some((other) => {
        const imp = parseImport(other.text);
        return Boolean(
          imp && !imp.sideEffect && parsed.names.every((name) => imp.names.includes(name)),
        );
      });
    if (accepted) continue;
    failures.push({
      file: line.file,
      side: "removed",
      line: line.line,
      text: line.text,
      reason: "changed",
    });
  }
  const counted = added.filter((line) => line.text.trim() !== "");
  const moved = counted.filter((line) => line.kind === "moved").length;
  const glue = counted.filter((line) => line.kind === "glue").length;
  return {
    pass: failures.length === 0,
    moved,
    glue,
    edited: failures.length,
    failures,
    exempt: counted
      .filter(
        (line) => line.kind === "moved" && line.match !== null && line.match.file !== line.file,
      )
      .map((line) => ({ file: line.file, line: line.line })),
    files,
  };
}

/**
 * Counts, then one line per failure: file, side, line, reason, text.
 * @param {MoveProof} proof
 * @returns {string}
 */
export function formatMoveSummary(proof) {
  const head = `moved ${proof.moved} glue ${proof.glue} edited ${proof.edited}`;
  const rows = proof.failures.map(
    (failure) =>
      `${failure.file} ${failure.side} ${failure.line} ${failure.reason} ${failure.text}`,
  );
  return [head, ...rows].join("\n");
}

/**
 * Append the summary. An empty or undefined path writes nothing.
 * An existing file keeps its first content.
 * @param {MoveProof} proof
 * @param {string | undefined} summaryPath
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function writeMoveSummary(proof, summaryPath, env = process.env) {
  if (env == null || typeof summaryPath !== "string" || summaryPath === "") return false;
  appendFileSync(summaryPath, `${formatMoveSummary(proof)}\n`);
  return true;
}
