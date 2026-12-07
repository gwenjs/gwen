/**
 * Prove that every changed production line is a move.
 * Lines match across hunks and files. Each removed line is used once.
 * Leftovers of one hunk pair in order. One pair is one failure on the
 * added side. Glue is 0. A visibility or import difference is `changed`.
 *
 * @typedef {'changed' | 'different-symbol'} MoveReason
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
function parseDiff(diffText) {
    const files = [];
    const added = [];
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
      if (headPath) {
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
      if (oldPath) {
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
function pairBlocks(added, removed, failures) {
  const groups = new Map();
  for (const line of added) {
    if (line.kind !== "moved" || !line.match) continue;
    const key = `${line.match.file}\0${line.file}`;
    const list = groups.get(key) ?? [];
    list.push(line);
    groups.set(key, list);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.match.line - b.match.line);
    for (let i = 0; i < group.length - 1; i += 1) {
      const left = group[i];
      const right = group[i + 1];
      const rem = removed.filter((line) => !line.used && line.file === left.match.file && line.text.trim() !== "" && line.line > left.match.line && line.line < right.match.line);
      const lo = Math.min(left.line, right.line);
      const hi = Math.max(left.line, right.line);
      const add = added.filter((line) => !line.used && line.file === left.file && line.text.trim() !== "" && line.line > lo && line.line < hi);
      const count = Math.min(rem.length, add.length);
      for (let k = 0; k < count; k += 1) {
        const line = add[k];
        const partner = rem[k];
        if (!line || !partner) continue;
        partner.used = true;
        line.used = true;
        line.kind = "fail";
        line.match = partner;
        failures.push({ file: line.file, side: "added", line: line.line, text: line.text, reason: pairReason(partner, line) });
      }
    }
  }
}
function pairReason(oldLine, newLine) {
  if (codeTokens(oldLine.text) !== codeTokens(newLine.text)) return "different-symbol";
  return "changed";
}
function pairSameHunk(added, removed, failures) {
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
        reason: pairReason(partner, line),
      });
    }
  }
}
export function moveProof(diffText) {
  const { files, added, removed } = parseDiff(diffText);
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
  pairSameHunk(added, removed, failures);
  pairBlocks(added, removed, failures);
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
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
  const glue = 0;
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
export function formatMoveSummary(proof) {
  const head = `moved ${proof.moved} glue ${proof.glue} edited ${proof.edited}`;
  const rows = proof.failures.map(
    (failure) =>
      `${failure.file} ${failure.side} ${failure.line} ${failure.reason} ${failure.text}`,
  );
  return [head, ...rows].join("\n");
}
