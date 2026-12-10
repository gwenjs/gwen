/**
 * Prove that every changed production line is a move or glue.
 * Lines match across hunks and files. Each removed line is used once.
 * Leftovers of one hunk pair in order. One pair is one failure on the
 * added side. Glue counts added lines only. A removed import paired with
 * a glue line is consumed. A same-file visibility edit stays `changed`.
 * Production lines and test lines are judged apart: `tests` holds one entry
 * per test path, the other fields count production lines only.
 * `baseText` (path to text) adds Rust glue, each guarded by the base text of
 * the former file: in a created child module `impl T {` with its attributes,
 * its `}` and a `use` line; and a removed `#[cfg(x)]` the diff adds above
 * `mod m;` when the base line under it moved into `m`. For a TypeScript former file it guards
 * the imports of a created part (case 10 a, see `move-proof-imports.mjs`). Without it, none of these.
 * An inline `mod m {` of a Rust file that becomes `mod n;` plus a created `n.rs` passes:
 * the wrapper is the `mod` line and the first removed `}` that balances braces by depth
 * (counted on removed lines only). Another name than `m` needs the created file to hold
 * the removed body lines as a multiset; a wrapper that fails is reported with its lines.
 * A TypeScript re-export (`export { a } from "./m"`, `export type {..}`, `export *`) at the old
 * path is glue when the target received moved lines from it and each name moved, exported at
 * the base. An `export {` ... `} from "./m";` multi-line statement is read as one.
 * An import or Rust `use` whose only change is its path is glue in a file with no moved line
 * when the old path lost moved lines to the new one; names must be moved declarations.
 * `move-proof-imports.mjs` adds the `"<path>",` line of the cast exemption list (case 9) and the
 * import of moved names in the source file (case 10 b).
 *
 * @typedef {'changed' | 'different-symbol' | 'visibility-widened'} MoveReason
 * @typedef {{ file: string, side: 'added' | 'removed', line: number, text: string, reason: MoveReason }} MoveFailure
 * @typedef {{ file: string, line: number }} MovedLine
 * @typedef {{ file: string, moved: number, failures: MoveFailure[] }} TestMove
 * @typedef {{
 *   pass: boolean,
 *   moved: number,
 *   glue: number,
 *   edited: number,
 *   failures: MoveFailure[],
 *   exempt: MovedLine[],
 *   files: string[],
 *   tests: TestMove[],
 * }} MoveProof
 */
import { createImportRules } from "./move-proof-imports.mjs";
import { isProductionPath, isTestPath } from "./move-proof-paths.mjs";
import { parseDiff } from "./move-proof-diff.mjs";
import { normalize } from "./move-proof-syntax.mjs";
import { maskModulePath } from "./move-proof-syntax.mjs";
import { aliasKey } from "./move-proof-syntax.mjs";
import { codeTokens } from "./move-proof-syntax.mjs";
import { parentDir } from "./move-proof-syntax.mjs";
import { joinPath } from "./move-proof-syntax.mjs";
import { isModRoot } from "./move-proof-syntax.mjs";
import { moduleFiles } from "./move-proof-syntax.mjs";
import { isChildModule } from "./move-proof-syntax.mjs";
import { visRank } from "./move-proof-syntax.mjs";
import { declaredName } from "./move-proof-syntax.mjs";
import { declKey } from "./move-proof-syntax.mjs";
import { parseTsImport } from "./move-proof-syntax.mjs";
import { nameKey } from "./move-proof-syntax.mjs";
import { specifierFiles } from "./move-proof-syntax.mjs";
import { parseRustUse } from "./move-proof-syntax.mjs";
import { parseMod } from "./move-proof-syntax.mjs";
import { markGlue } from "./move-proof-syntax.mjs";
import { touchesMove } from "./move-proof-syntax.mjs";
import { tsFile } from "./move-proof-syntax.mjs";
import { createGapRules, readExportFrom, tailOf } from "./move-proof-gaps.mjs";
import { acceptJoinedImports, acceptRemovedImports } from "./move-proof-joined.mjs";
import { acceptSiblingImports, acceptSideEffectImports } from "./move-proof-siblings.mjs";
import { baseLinesOf } from "./move-proof-rust.mjs";
import { acceptRustImpls } from "./move-proof-rust.mjs";
import { acceptRustMods } from "./move-proof-rust.mjs";
import { releaseTwins } from "./move-proof-rust.mjs";
import { acceptRustUses } from "./move-proof-rust.mjs";
import { acceptCfgLines } from "./move-proof-rust.mjs";

const imports = createImportRules({ specifierFiles, tsFile, declaredName, markGlue, baseLinesOf });
const gaps = createGapRules({ statementAt: imports.statementAt, baseLinesOf, normalize });

export { isProductionPath, isTestPath };

// The names of the re-export statements of `old` that moved whole into `home`: each line of the
// statement is a moved line of `old`, and the lines follow one another at the base, in order.
function reexportedNames(added, home, old) {
  const names = new Set();
  const lines = added
    .filter((line) => line.file === home && line.kind === "moved" && line.match?.file === old)
    .map((line) => ({ ...line, used: false }));
  lines.forEach((_, index) => {
    const statement = imports.statementAt(lines, index, "export");
    if (statement === null) return;
    const rows = statement.rows.map((row) => row.line);
    const parts = [...statement.shell, ...rows].sort((a, b) => a.line - b.line);
    if (!parts.every((line, i) => i === 0 || line.match.line === parts[i - 1].match.line + 1)) return;
    for (const row of statement.rows) for (const name of row.names) names.add(name);
  });
  return names;
}

// Case 5, after the moves: a re-export at the old path of names that moved, exported at the base.
// A statement kept in part as context rows of its hunk is read with them.
function acceptReexports(added, created, context) {
  const from = (home, old) => (line) => line.file === home && line.match !== null && line.match.file === old;
  const rows = gaps.withContext(added, context.filter((line) => tsFile(line.file)));
  rows.forEach((head, index) => {
    if (head.used || !tsFile(head.file)) return;
    const statement = imports.statementAt(rows, index, "export");
    if (statement === null) return;
    const home = specifierFiles(head.file, statement.spec).find((file) =>
      added.some((line) => line.kind === "moved" && from(file, head.file)(line)),
    );
    if (home === undefined) return;
    if (statement.star) {
      const own = added.filter((line) => line.file === home && line.text.trim() !== "");
      const only = own.every((line) => line.kind === "moved" && line.match.file === head.file);
      if (!created.has(home) || !only) return;
    }
    const kept = reexportedNames(added, home, head.file);
    const moved = (name) =>
      kept.has(name) ||
      added.some(
        (line) =>
          line.kind === "moved" &&
          from(home, head.file)(line) &&
          declaredName(line.text) === name &&
          visRank(line.match.text) === 5,
      );
    for (const line of statement.shell) markGlue(line.src);
    for (const row of statement.rows) if (row.names.every(moved)) markGlue(row.line.src);
  });
}

// Case 6, after the moves: an import or `use` whose only change is its path, in a file
// with no moved line. The old path lost moved lines to the new one, and each name is
// declared by one of them; with the old file deleted, a name in the text of one is enough.
function acceptImportSwaps(added, removed, parsed, baseText) {
  const deleted = (file) => parsed.touched.includes(file) && !parsed.files.includes(file);
  const moves = (from, to) => added.filter((line) => line.kind === "moved" && line.file === to && line.match.file === from);
  const rustFiles = (file, name) => [
    ...moduleFiles(file, name),
    joinPath(parentDir(file), `${name}.rs`),
    joinPath(parentDir(file), `${name}/mod.rs`),
  ];
  const read = (text, file) => {
    if (tsFile(file)) {
      const found = parseTsImport(text) ?? readExportFrom(text);
      const names = found?.names.map((name) => name.replace(/^type\s+(?=\w)/, ""));
      return found && { names, files: specifierFiles(file, found.spec) };
    }
    const found = file.endsWith(".rs") ? parseRustUse(text) : null;
    return found && { names: found.names, files: rustFiles(file, found.module) };
  };
  // The `} from "<path>"` tail of a multi-line export: its names come from the base statement.
  const readTail = (line, old) => {
    const [next, prev] = [tailOf(line.text), tailOf(old.text)];
    const names = next === null || prev === null ? null : gaps.baseNames(baseText, old.file, old);
    if (names === null || !tsFile(line.file)) return null;
    return [next, prev].map((spec, i) => ({ names, files: specifierFiles(i === 0 ? line.file : old.file, spec) }));
  };
  const swaps = (line, old) => {
    const [next, prev] = readTail(line, old) ?? [read(line.text, line.file), read(old.text, line.file)];
    if (next === null || prev === null || next.names.length === 0) return false;
    return prev.files.some((from) =>
      next.files.some((to) => {
        const lines = moves(from, to);
        const kept = reexportedNames(added, to, from);
        const named = (name) =>
          kept.has(name) ||
          lines.some((item) => declaredName(item.text) === name || (deleted(from) && new RegExp(`\\b${name}\\b`).test(item.text)));
        return lines.length > 0 && next.names.every(named);
      }),
    );
  };
  for (const line of added) {
    const masked = line.used || line.text.trim() === "" ? null : maskModulePath(line.text);
    if (masked === null) continue;
    const hit = removed.find((old) => {
      if (old.used || old.file !== line.file || old.text.trim() === "") return false;
      const other = maskModulePath(old.text);
      return other !== null && normalize(other) === normalize(masked) && swaps(line, old);
    });
    if (!hit) continue;
    hit.used = true;
    markGlue(line);
  }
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
function judgeClass(parsed, keep, baseText = null) {
  const added = parsed.added.filter((line) => keep(line.file));
  const removed = parsed.removed.filter((line) => keep(line.file));
  const created = parsed.created;
  const context = parsed.context.filter((line) => keep(line.file));
    const failures = [];
  acceptRustImpls(added, removed, created, baseText);
  acceptRustMods(added, removed, created, keep);
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const hit = removed.find(
      (old) => !old.used && old.text.trim() !== "" && normalize(old.text) === normalize(line.text),
    );
    if (!hit) continue;
    hit.used = true;
    line.used = true;
    line.kind = "moved";
    line.match = hit;
  }
  releaseTwins(added, removed, baseText);
  gaps.acceptContextTwins(added, removed, context);
  acceptJoinedImports(added, removed, parsed, imports.statementAt);
  // The (file, masked row) pairs of the rows that still wait for a removed row of their file.
  const waits = new Set();
  for (const line of added) {
    const masked = line.used || line.text.trim() === "" ? null : maskModulePath(line.text);
    if (masked !== null) waits.add(`${line.file}\0${normalize(masked)}`);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const masked = maskModulePath(line.text);
    if (masked === null) continue;
    const key = normalize(masked);
    const equal = (old) => {
      if (old.used || old.text.trim() === "") return false;
      const other = maskModulePath(old.text);
      return other !== null && normalize(other) === key;
    };
    // The row of the file itself, or of a file it received moved lines from, comes first; then
    // a row no other file waits for: the row of another file is the one its own path swap needs.
    const sources = new Set(
      added.filter((item) => item.file === line.file && item.match).map((item) => item.match.file),
    );
    sources.add(line.file);
    const hit =
      removed.find((old) => sources.has(old.file) && equal(old)) ??
      removed.find((old) => equal(old) && !waits.has(`${old.file}\0${key}`));
    if (!hit || !touchesMove(line.file, added)) continue;
    hit.used = true;
    markGlue(line);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const parsedImport = parseTsImport(line.text);
    if (!parsedImport || parsedImport.names.length === 0) continue;
    const key = nameKey(parsedImport.names);
    const hit = removed.find((old) => {
      if (old.used || old.text.trim() === "") return false;
      const other = parseTsImport(old.text);
      return (
        other !== null &&
        other.names.length > 0 &&
        nameKey(other.names) === key &&
        aliasKey(old.text) === aliasKey(line.text)
      );
    });
    if (!hit) continue;
    if (!touchesMove(line.file, added)) continue;
    hit.used = true;
    markGlue(line);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const name = parseMod(line.text);
    if (!name) continue;
    if (!moduleFiles(line.file, name).some((target) => created.has(target))) continue;
    markGlue(line);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const key = declKey(line.text);
    if (!key) continue;
    const hit = removed.find((old) => !old.used && old.file !== line.file && declKey(old.text) === key);
    if (!hit) continue;
    const oldRank = visRank(hit.text);
    const newRank = visRank(line.text);
    const name = declaredName(line.text);
    let pass = newRank <= oldRank;
    if (!pass && !tsFile(line.file)) {
      const sibling = parentDir(hit.file) === parentDir(line.file) && !isModRoot(hit.file);
      const needed = isChildModule(hit.file, line.file) || sibling ? 3 : 4;
      pass = newRank === needed;
    }
    if (!pass && tsFile(line.file)) {
      const evidence = added.find((item) => {
        if (item.used || item.file !== hit.file) return false;
        const imported = parseTsImport(item.text);
        if (!imported || !imported.names.includes(name ?? "")) return false;
        return specifierFiles(item.file, imported.spec).includes(line.file);
      });
      if (evidence) {
        markGlue(evidence);
        pass = true;
      }
    }
    hit.used = true;
    line.used = true;
    line.match = hit;
    if (pass) {
      line.kind = "moved";
      continue;
    }
    line.kind = "fail";
    failures.push({
      file: line.file,
      side: "added",
      line: line.line,
      text: line.text,
      reason: "visibility-widened",
    });
  }
  acceptReexports(added, created, context);
  const movedNames = new Map();
  for (const line of added) {
    if (line.kind !== "moved") continue;
    const name = declaredName(line.text);
    if (!name) continue;
    const homes = movedNames.get(name) ?? [];
    homes.push(line.file);
    movedNames.set(name, homes);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const use = parseRustUse(line.text);
    if (!use || use.names.length === 0) continue;
    const targets = moduleFiles(line.file, use.module);
    const ok = use.names.every((name) => (movedNames.get(name) ?? []).some((home) => targets.includes(home)));
    if (!ok) continue;
    markGlue(line);
  }
  acceptImportSwaps(added, removed, parsed, baseText);
  imports.accept(added, removed, created, parsed, baseText);
  acceptSiblingImports(added, created, imports.statementAt);
  acceptSideEffectImports(added);
  acceptRemovedImports(added, removed, imports.statementAt);
  acceptRustUses(added, removed, created, baseText, movedNames);
  acceptCfgLines(added, removed, baseText);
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
    if ((line.used && line.kind !== "held") || line.text.trim() === "") continue;
    failures.push({
      file: line.file,
      side: "removed",
      line: line.line,
      text: line.text,
      reason: "changed",
    });
  }
  return { added, failures };
}
export function moveProof(diffText, baseText) {
  const parsed = parseDiff(diffText);
  const files = parsed.files.filter((file) => isProductionPath(file));
  const prod = judgeClass(parsed, isProductionPath, baseText ?? null);
  const test = judgeClass(parsed, isTestPath);
  const { failures } = prod;
  const counted = prod.added.filter((line) => line.text.trim() !== "");
  const tests = parsed.touched
    .filter((file) => isTestPath(file))
    .map((file) => ({
      file,
      moved: test.added.filter(
        (line) => line.file === file && line.kind === "moved" && line.text.trim() !== "",
      ).length,
      failures: test.failures.filter((failure) => failure.file === file),
    }));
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
    tests,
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

/** The base text of the `.rs` and TypeScript files a diff names, from `read(path)`. A path it cannot read gives no entry. */
export function baseTextOf(diffText, read) {
  const out = {};
  for (const line of String(diffText).split("\n")) {
    const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    const file = match ? (match[1] ?? "") : "";
    if (!(file.endsWith(".rs") || tsFile(file)) || Object.hasOwn(out, file)) continue;
    let text = null;
    try {
      text = read(file);
    } catch {
      text = null;
    }
    if (typeof text === "string") out[file] = text;
  }
  return out;
}
