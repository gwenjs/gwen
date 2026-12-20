#!/usr/bin/env node
/**
 * PR contract: Acceptance -> test table, Red proof, Breaking changes section,
 * BREAKING CHANGE: footer when the title contains "!", no unfinished markers,
 * no verdict, approve, or self-review heading, no bare APPROVE line,
 * no closing keyword next to a "no test" cell. `Red proof: n/a (no code change)`
 * is accepted only when every changed path is under docs/, a markdown file, or .github/.
 * A repo-root `wasm-size.json` diff (alone or with those docs paths) needs no changed
 * test file when the body has a non-empty "## WASM size budget" section and only
 * finite non-negative values under `variants.<name>` change. Its Acceptance table
 * cites `node scripts/check-wasm-size.mjs`, and the Red proof check is skipped.
 * A baseline shrink, or a pure move of production lines, may omit the changed
 * test file. The shrink is red on the merge-base tree and green on the head,
 * the other edits are the removal, the Acceptance table cites
 * `node scripts/arch-check.mjs`, and the Red proof table has one row per
 * removed file and rule. A pure move needs no extra evidence. A missing
 * structural input, or a baseline absent at the base, is no exception.
 * A matched test file is a moved test file: its entry in the move proof has
 * moved lines and no failure. It needs no Red proof row and no other test
 * file. A test file with a changed line is not matched and keeps its row.
 *
 * Tests pass the body in. CI (`pull_request`) reads `gh pr view`.
 * The body has a Blast radius heading: one Unit.id per list item, or None.
 * Run: node scripts/check-pr-contract.mjs
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { blastRadius, spread, undeclared } from './arch-spread.mjs';
import { judgeStructural, loadStructural, unmatchedTestFiles } from './check-pr-contract-structural.mjs';
import * as wasmSize from './check-wasm-size.mjs';
import { generatedPaths } from './generated-files.mjs';

const PLACEHOLDER = ['MISS', 'ING'].join('');
const UNFINISHED = /not done/i;

/**
 * @typedef {{
 *   title: string,
 *   body: string,
 *   exists: (file: string) => boolean,
 *   changedTestFiles?: string[],
 *   changedFiles?: string[],
 *   baseWasmSize?: string | null,
 *   headWasmSize?: string | null,
 * }} Input
 */

const DOCS_ONLY_LINE = 'Red proof: n/a (no code change)';

/**
 * @param {string} line
 * @returns {boolean}
 */
function isRow(line) {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|');
}

/**
 * @param {string} line
 * @returns {boolean}
 */
function isSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

/**
 * @param {string} line
 * @returns {string[]}
 */
function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/**
 * @param {string} cell
 * @returns {{ file: string, name: string }[]}
 */
function pairsFromCell(cell) {
  const clean = cell.replace(/`/g, '').trim();
  const idx = clean.indexOf('::');
  if (idx === -1) return [];
  const file = clean.slice(0, idx).trim();
  const name = clean.slice(idx + 2).trim();
  if (!file || !name) return [];
  if (!/^[A-Za-z0-9_./@+-]+$/.test(file) || !file.includes('/') || !file.includes('.')) return [];
  if (file.startsWith('/') || file.includes('..')) return [{ file, name }];
  return [{ file, name }];
}

/**
 * @param {Input} input
 * @returns {string[]}
 */
export function reviewPrContract(input) {
  /** @type {string[]} */
  const errors = [];
  const body = input.body ?? '';
  const title = input.title ?? '';

  if (body.includes(PLACEHOLDER) || UNFINISHED.test(body)) {
    errors.push('body contains a forbidden unfinished marker');
  }

  const lines = body.split(/\r?\n/);
  /** @type {{ file: string, name: string }[]} */
  const pairs = [];
  let sawTable = false;
  let citesWasmCommand = false;
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i] ?? '') || i + 1 >= lines.length || !isSeparator(lines[i + 1] ?? '')) continue;
    const header = splitRow(lines[i] ?? '').join(' ').toLowerCase();
    if (!header.includes('acceptance') || !header.includes('test')) continue;
    sawTable = true;
    for (let j = i + 2; j < lines.length && isRow(lines[j] ?? ''); j++) {
      for (const cell of splitRow(lines[j] ?? '')) {
        pairs.push(...pairsFromCell(cell));
        if (cellCitesWasmSizeCommand(cell)) citesWasmCommand = true;
      }
    }
  }
  if (!sawTable) errors.push('no Acceptance -> test table');

  for (const pair of pairs) {
    if (pair.file.startsWith('/') || pair.file.includes('..')) {
      errors.push(`test path escapes the repo: ${pair.file}`);
      continue;
    }
    if (!input.exists(pair.file)) errors.push(`test path is not in the PR head: ${pair.file}`);
  }

  const heading = lines.findIndex((line) => /^#{1,6}\s+Breaking changes\b/i.test(line));
  if (heading === -1) {
    errors.push('no Breaking changes section');
  } else {
    let filled = false;
    for (let i = heading + 1; i < lines.length; i++) {
      if (/^#{1,6}\s+/.test(lines[i] ?? '')) break;
      if ((lines[i] ?? '').trim() !== '') {
        filled = true;
        break;
      }
    }
    if (!filled) errors.push('Breaking changes section is empty');
  }

  if (title.includes('!') && !body.includes('BREAKING CHANGE:')) {
    errors.push('title has ! but the body has no BREAKING CHANGE: footer');
  }

  const visible = visibleLines(lines);
  const visibleText = visible.join('\n');
  const structural = judgeStructural(input, visible);
  for (const error of structural.errors) errors.push(error);
  const wasmExempt = wasmSizeExemption(input, visibleText, errors);
  if (sawTable && pairs.length === 0 && !wasmExempt && !structural.lift) {
    errors.push('Acceptance table has no test file::test name pair');
  }
  if (wasmExempt && !citesWasmCommand) {
    errors.push(
      'wasm-size.json-only diff: the Acceptance table must cite the command node scripts/check-wasm-size.mjs',
    );
  }
  if (!wasmExempt) checkRedProof(visible, errors, unmatchedTestFiles(input), input.changedFiles, structural.lift);
  checkVerdict(visible, errors);
  checkNoTestCloses(visible, visibleText, errors);
  if (blastRadius(body) === null) {
    errors.push('add a Blast radius heading, one Unit.id per list item, or None.');
  }

  return errors;
}

/**
 * @param {string[]} lines
 * @returns {string[][] | null}
 */
function redProofRows(lines) {
  const heading = lines.findIndex((line) => /^#{1,6}\s+Red proof\b/i.test(line));
  if (heading === -1) return null;
  /** @type {string[][]} */
  const rows = [];
  for (let i = heading + 1; i < lines.length; i++) {
    if (/^#{1,6}\s+/.test(lines[i] ?? '')) break;
    if (!isRow(lines[i] ?? '') || i + 1 >= lines.length || !isSeparator(lines[i + 1] ?? '')) continue;
    for (let j = i + 2; j < lines.length && isRow(lines[j] ?? ''); j++) {
      rows.push(splitRow(lines[j] ?? ''));
    }
    break;
  }
  return rows;
}

/**
 * @param {string[]} lines
 * @param {string[]} errors
 * @param {string[] | undefined} changedTestFiles
 */
const NA_ONLY =
  'Red proof n/a is only allowed when every changed path is static docs under docs/, a markdown file, or .github/ outside workflows and actions';

/**
 * @param {string[]} lines
 * @returns {string[]}
 */
function visibleLines(lines) {
  /** @type {string[]} */
  const out = [];
  /** @type {string | null} */
  let fence = null;
  for (const line of lines) {
    // CommonMark: a fence is indented by at most three spaces. A line with
    // four spaces is text (an indented code block renders, but it never
    // opens a fence that hides the lines after it).
    // GFM: a backtick fence has no backtick in its info string; such a line
    // (```note```) is inline code and opens nothing.
    const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    const marker = match && !(match[1]?.[0] === '`' && (match[2] ?? '').includes('`')) ? (match[1] ?? null) : null;
    if (fence === null && marker) {
      fence = marker;
      continue;
    }
    if (fence !== null) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null;
      continue;
    }
    out.push(line);
  }
  return out;
}

/**
 * @param {string} file
 * @returns {boolean}
 */
function isDocsPath(file) {
  const normalized = String(file).split('\\').join('/');
  if (normalized.startsWith('.github/workflows/') || normalized.startsWith('.github/actions/')) return false;
  if (/\.(?:[cm]?[jt]s|tsx|jsx|vue|sh)$/.test(normalized) || /(?:^|\/)package\.json$/.test(normalized)) return false;
  return normalized.startsWith('docs/') || normalized.endsWith('.md') || normalized.startsWith('.github/');
}

/**
 * @param {string[] | undefined} changedFiles
 * @returns {boolean}
 */
function docsOnly(changedFiles) {
  return Array.isArray(changedFiles) && changedFiles.length > 0 && changedFiles.every(isDocsPath);
}

/**
 * @param {string} file
 * @returns {boolean}
 */
function isRootWasmSize(file) {
  return String(file).split('\\').join('/') === 'wasm-size.json';
}

/**
 * Root wasm-size.json, alone or with docs paths.
 * @param {string[] | undefined} changedFiles
 * @returns {boolean}
 */
function isWasmSizeCandidate(changedFiles) {
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) return false;
  if (!changedFiles.some((file) => isRootWasmSize(file))) return false;
  return changedFiles.every((file) => isDocsPath(file) || isRootWasmSize(file));
}

/**
 * Whole token after backticks are stripped, so a longer name does not count.
 * @param {string} cell
 * @returns {boolean}
 */
function cellCitesWasmSizeCommand(cell) {
  const text = cell.replace(/`/g, '');
  const needle = 'node scripts/check-wasm-size.mjs';
  let from = 0;
  while (from <= text.length - needle.length) {
    const at = text.indexOf(needle, from);
    if (at === -1) return false;
    const before = at === 0 ? '' : text[at - 1];
    const after = text[at + needle.length] ?? '';
    if (!/[\w./-]/.test(before) && !/[\w./-]/.test(after)) return true;
    from = at + 1;
  }
  return false;
}

/**
 * True when a repo-root wasm-size.json diff may skip the test-file rule and
 * the Red proof check. A failed section or compare pushes its error and
 * returns false, so the normal rules still run.
 * @param {Input} input
 * @param {string} visibleText
 * @param {string[]} errors
 * @returns {boolean}
 */
function wasmSizeExemption(input, visibleText, errors) {
  if (!isWasmSizeCandidate(input.changedFiles)) return false;
  const budget = wasmSize.budgetSection(visibleText);
  if (budget.content !== true) {
    errors.push('wasm-size.json changed without a non-empty "## WASM size budget" section in the PR body');
    return false;
  }
  const compareErrors = compareWasmSize(input.baseWasmSize, input.headWasmSize);
  if (compareErrors.length > 0) {
    errors.push(...compareErrors);
    return false;
  }
  return true;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isFiniteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * @param {string} dotted
 * @returns {string}
 */
function wasmChange(dotted) {
  return `wasm-size.json changes ${dotted}: only values under variants.<name> may change without a test`;
}

/**
 * @param {string} text
 * @returns {{ ok: true, value: unknown } | { ok: false, value: null }}
 */
function parseWasmJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

/**
 * @param {string | null | undefined} baseWasmSize
 * @param {string | null | undefined} headWasmSize
 * @returns {string[]}
 */
function compareWasmSize(baseWasmSize, headWasmSize) {
  if (baseWasmSize == null) {
    return ['wasm-size.json cannot be compared with the base: absent on the base'];
  }
  const baseParsed = parseWasmJson(baseWasmSize);
  if (!baseParsed.ok) return ['wasm-size.json cannot be compared with the base: invalid JSON on the base'];
  if (headWasmSize == null) return ['wasm-size.json cannot be compared with the base: absent on the head'];
  const headParsed = parseWasmJson(headWasmSize);
  if (!headParsed.ok) return ['wasm-size.json cannot be compared with the base: invalid JSON on the head'];
  if (!isPlainObject(baseParsed.value) || !isPlainObject(headParsed.value)) {
    return ['wasm-size.json cannot be compared with the base: not a JSON object'];
  }
  return diffWasmSize(baseParsed.value, headParsed.value);
}

/**
 * @param {string[]} errors
 * @param {unknown} value
 * @param {string} dotted
 */
function rejectBadLeaf(errors, value, dotted) {
  if (!isFiniteNonNegative(value)) errors.push(`wasm-size.json ${dotted} must be a finite non-negative number`);
}

/** Allowed value leaves. Presence of any other key is a structure change. */
const WASM_LEAVES = [['raw'], ['gzip', 'baseline'], ['gzip', 'budget'], ['brotli', 'baseline'], ['brotli', 'budget']];

/**
 * One walk of the allowed leaves. The number check and the mask both use it.
 * @param {Record<string, unknown>} doc
 * @param {(parent: Record<string, unknown>, leaf: string, dotted: string) => void} visit
 */
function eachWasmLeaf(doc, visit) {
  if (!isPlainObject(doc.variants)) return;
  for (const [name, variant] of Object.entries(doc.variants)) {
    for (const path of WASM_LEAVES) {
      let current = variant;
      for (let i = 0; i < path.length - 1 && isPlainObject(current); i++) current = current[path[i]];
      if (!isPlainObject(current)) continue;
      visit(current, path[path.length - 1], `variants.${name}.${path.join('.')}`);
    }
  }
}

/**
 * A leaf present on one side only is one structure error. Both sides then drop it.
 * @param {string[]} errors
 * @param {Record<string, unknown>} base
 * @param {Record<string, unknown>} head
 */
function walkWasmLeaves(errors, base, head) {
  const onBase = new Map();
  eachWasmLeaf(base, (parent, leaf, dotted) => {
    if (Object.prototype.hasOwnProperty.call(parent, leaf)) onBase.set(dotted, { parent, leaf });
  });
  eachWasmLeaf(head, (parent, leaf, dotted) => {
    const prior = onBase.get(dotted);
    const inHead = Object.prototype.hasOwnProperty.call(parent, leaf);
    if ((prior !== undefined) !== inHead) errors.push(wasmChange(dotted));
    else if (inHead) rejectBadLeaf(errors, parent[leaf], dotted);
    if (prior) delete prior.parent[prior.leaf];
    if (inHead) delete parent[leaf];
  });
}

/**
 * One error per key that is only on one side, or whose primitive or array value differs.
 * @param {string[]} errors
 * @param {unknown} base
 * @param {unknown} head
 * @param {string} prefix
 */
function compareMasked(errors, base, head, prefix) {
  if (!isPlainObject(base) || !isPlainObject(head)) {
    if (!isDeepStrictEqual(base, head)) errors.push(wasmChange(prefix));
    return;
  }
  const keys = [...new Set([...Object.keys(base), ...Object.keys(head)])].sort();
  for (const key of keys) {
    const dotted = prefix === '' ? key : `${prefix}.${key}`;
    const inBase = Object.prototype.hasOwnProperty.call(base, key);
    const inHead = Object.prototype.hasOwnProperty.call(head, key);
    if (inBase !== inHead) {
      errors.push(wasmChange(dotted));
      continue;
    }
    compareMasked(errors, base[key], head[key], dotted);
  }
}

/**
 * @param {Record<string, unknown>} base
 * @param {Record<string, unknown>} head
 * @returns {string[]}
 */
function diffWasmSize(base, head) {
  /** @type {string[]} */
  const errors = [];
  const baseClone = structuredClone(base);
  const headClone = structuredClone(head);
  walkWasmLeaves(errors, baseClone, headClone);
  compareMasked(errors, baseClone, headClone, '');
  return errors;
}


/**
 * @param {string} cell
 * @returns {boolean}
 */
function isNaCell(cell) {
  return /^n\/a$/i.test(cell.replace(/`/g, '').trim());
}

/**
 * @param {string[]} row
 * @returns {boolean}
 */
function isNaRow(row) {
  return row.length > 0 && row.every(isNaCell);
}

/**
 * @param {string[]} lines
 * @param {string[]} errors
 * @param {string[] | undefined} changedTestFiles
 * @param {string[] | undefined} changedFiles
 */
function checkRedProof(lines, errors, changedTestFiles, changedFiles, liftTestFile = false) {
  const docs = docsOnly(changedFiles);
  const files = changedTestFiles ?? [];
  const sourceChange = Array.isArray(changedFiles) && changedFiles.some((file) => !isDocsPath(file));
  const naLine = lines.some((line) => line.trim() === DOCS_ONLY_LINE);
  if (naLine) {
    if (files.length > 0) {
      errors.push('Red proof says no code change but test files changed');
      return;
    }
    if (!docs) errors.push(NA_ONLY);
    return;
  }
  const rows = redProofRows(lines);
  if (rows === null) {
    errors.push('no Red proof section');
    return;
  }
  if (rows.length > 0 && rows.every(isNaRow)) {
    if (files.length > 0 || !docs) errors.push(NA_ONLY);
    return;
  }
  if (sourceChange && files.length === 0 && !liftTestFile) errors.push('a source file change needs a changed test file');
  if (files.length === 0) {
    if (rows.length === 0) errors.push('Red proof table has no row');
    return;
  }
  for (const file of files) {
    const found = rows.some((row) => !isNaRow(row) && row.join(' ').replace(/`/g, '').includes(file));
    if (!found) errors.push(`Red proof table is missing a row for ${file}`);
  }
}

const MAINTAINER_SENTENCE = /reviewed by the maintainer, who will approve or not/gi;

/**
 * The words of a line with markdown and punctuation removed, and the allowed
 * maintainer sentence cut out.
 *
 * @param {string} line
 * @returns {string}
 */
function plainWords(line) {
  return line
    .replace(/\p{Cf}/gu, '')
    .replace(MAINTAINER_SENTENCE, ' ')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const CONCLUSION =
  /^(?:ship|lgtm|looks good|approv|accept|reject|merge|ready|good|ok\b|okay|sound|solid|block|request|changes requested|needs (?:work|changes)|go\b|no-go|green|lg\b)/i;
const BARE_OUTCOME = /^(?:pass(?:ed)?|fail(?:ed)?|ok|yes|no)$/i;

/**
 * True when the text reads as a review conclusion: it starts with a
 * conclusion word (ship it, LGTM, ready to merge, …), or it is a bare pass or
 * fail.
 *
 * @param {string} text
 * @returns {boolean}
 */
function isConclusion(text) {
  const t = text.replace(/^[\s:*_"'>\-\u2014\u2013]+/, '').replace(/[\s.!*_"']+$/, '');
  // `ok only when …`, `green or red`, `rejected when …`: a condition or an
  // alternative right after the first word describes a field, not an outcome.
  if (/^[\w'-]+\s+(?:only\s+when|when|if|unless|or)\b/i.test(t)) return false;
  return t !== '' && (CONCLUSION.test(t) || BARE_OUTCOME.test(t));
}

/**
 * The word verdict before `is`, a dash or an em dash, followed by a
 * conclusion (`Final verdict — ship it`, `My verdict is: ship it`).
 *
 * @param {string} text
 * @returns {boolean}
 */
function verdictThenConclusion(text) {
  const match = text.match(/\bverdict\b[*_\s]*(?:\u2014|\u2013|-(?![\w-])|is\b)(.*)$/i);
  return match !== null && isConclusion(match[1] ?? '');
}

/**
 * The word verdict as a review outcome: in a heading, at the start of a line,
 * before a colon, or before `is` / a dash / an em dash followed by a
 * conclusion. In a table each cell is read on its own: a cell that starts or
 * ends with the word is a label, rejected when its value (the rest of the
 * cell, or the next non-empty cell) is a conclusion. Inline code spans are cut
 * out first, so a field named verdict in code (`verdict === "pass"`) or in
 * prose is allowed.
 *
 * @param {string} line
 * @returns {boolean}
 */
function verdictForm(line) {
  const text = line.replace(/\p{Cf}/gu, '').replace(/(`+)[\s\S]*?\1/g, ' ');
  if (/^\s{0,3}#{1,6}\s/.test(text) && /\bverdict\b/i.test(text)) return true;
  const colon = /\bverdict\b[*_\s]*:/i;
  if (!isRow(text)) {
    return /^[\s>*_\-+]*verdict\b/i.test(text) || colon.test(text) || verdictThenConclusion(text);
  }
  const cells = splitRow(text);
  return cells.some((cell, k) => {
    if (colon.test(cell) || verdictThenConclusion(cell)) return true;
    if (!/^[\s>*_\-+]*verdict\b/i.test(cell) && !/\bverdict[*_\s]*$/i.test(cell)) return false;
    if (isConclusion(cell.replace(/^[\s\S]*?\bverdict\b/i, ''))) return true;
    const next = cells.slice(k + 1).find((other) => other.trim() !== '');
    return next !== undefined && isConclusion(next);
  });
}

/**
 * Reject any line or heading that carries a review outcome. Only the
 * maintainer gives one, outside the body.
 *
 * @param {string[]} lines
 * @param {string[]} errors
 */
function checkVerdict(lines, errors) {
  for (const line of lines) {
    const words = plainWords(line);
    if (/\breviewed[-\s]by\b/i.test(words)) {
      errors.push(`reviewed-by line: ${line.trim()}`);
      return;
    }
    if (/\bself[-\s]review\b/i.test(words)) {
      errors.push(`self-review section: ${line.trim()}`);
      return;
    }
    if (/\bapproved?\b/i.test(words) || verdictForm(line)) {
      errors.push(`self-written verdict or approve: ${line.trim()}`);
      return;
    }
  }
}

/**
 * @param {string[]} lines
 * @param {string} body
 * @param {string[]} errors
 */
const CLOSING =
  /\b(?:clos(?:e|es|ed)|fix(?:es|ed)?|resolv(?:e|es|ed))\b\s*:?\s*(?:#\d+|[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+|https?:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:issues|pull)\/\d+)/i;

/**
 * @param {string} cell
 * @returns {boolean}
 */
function cellHasNoTest(cell) {
  return /\bno(?:[-\s_]+automated)?[-\s_]?tests?\b|\bnot[-\s_]+(?:(?:unit|automatically)[-\s_]+)?tested\b|\buntested\b|\bno[-\s_]+coverage\b/i.test(
    cell.replace(/`/g, ''),
  );
}

/**
 * @param {string[]} lines
 * @param {string} body
 * @param {string[]} errors
 */
function checkNoTestCloses(lines, body, errors) {
  if (!CLOSING.test(body)) return;
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i] ?? '') || i + 1 >= lines.length || !isSeparator(lines[i + 1] ?? '')) continue;
    const header = splitRow(lines[i] ?? '').join(' ').toLowerCase();
    if (!header.includes('acceptance')) continue;
    for (let j = i + 2; j < lines.length && isRow(lines[j] ?? ''); j++) {
      for (const cell of splitRow(lines[j] ?? '')) {
        if (cellHasNoTest(cell)) {
          errors.push('NO TEST cannot use a closing keyword');
          return;
        }
      }
    }
  }
}

/**
 * True when a diff adds a Rust test function (`#[test]`, `#[tokio::test]`,
 * `#[wasm_bindgen_test]`, `#[rstest]`, `#[test_case(…)]`), also on a one-line
 * `mod tests { #[test] … }`.
 *
 * @param {string} diff
 * @returns {boolean}
 */
export function addsRustTest(diff) {
  return /^\+(?!\+\+).*#\[(?:tokio::)?(?:test|wasm_bindgen_test|rstest|test_case)\b/m.test(diff);
}

/**
 * A changed file that needs a Red proof row: a JS/TS test file (`*.test.*`,
 * `*.spec.*` or a Playwright `*.pw.*` file), a Cargo integration test
 * (`crates/<crate>/tests/<name>.rs`), a `*_test.rs` file, an allocation gate
 * (`bench/alloc/<name>.gate.ts`), or any `.rs` file whose diff adds a `#[test]`
 * function (inline tests).
 *
 * @param {string} file
 * @param {string} [diff] the file's diff, read for `.rs` files
 * @returns {boolean}
 */
export function isChangedTestFile(file, diff = '') {
  if (/\.(?:test|spec|pw)\.(?:mjs|cjs|js|ts|tsx|mts)$/.test(file) || /(?:_test|\.test)\.rs$/.test(file)) return true;
  if (/\.test-d\.ts$/.test(file)) return true;
  if (/^crates\/[^/]+\/tests\/[^/]+\.rs$/.test(file)) return true;
  if (/(?:^|\/)bench\/alloc\/[^/]+\.gate\.ts$/.test(file)) return true;
  return file.endsWith('.rs') && addsRustTest(diff);
}

/**
 * @returns {string}
 */
function hygieneBase() {
  return process.env.HYGIENE_BASE ?? 'origin/v1-alpha';
}

/**
 * @param {string} file
 * @returns {string}
 */
function fileDiff(file) {
  return execFileSync('git', ['diff', `${hygieneBase()}...HEAD`, '--', file], { encoding: 'utf8', maxBuffer: 1 << 26 });
}

/**
 * @returns {string[]}
 */
function listChangedFiles() {
  const base = hygieneBase();
  const out = execFileSync('git', ['diff', '--name-only', '--diff-filter=AMR', `${base}...HEAD`], {
    encoding: 'utf8',
  });
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/**
 * @returns {{ title: string, body: string }}
 */
function loadFromGh() {
  const args = ['pr', 'view'];
  if (process.env.PR_NUMBER) args.push(process.env.PR_NUMBER);
  if (process.env.PR_REPO) args.push('--repo', process.env.PR_REPO);
  args.push('--json', 'title,body');
  const out = execFileSync('gh', args, { encoding: 'utf8' });
  const parsed = JSON.parse(out);
  return { title: parsed.title ?? '', body: parsed.body ?? '' };
}


/**
 * Base is the merge-base of HYGIENE_BASE and HEAD, so a moved base cannot fake a diff.
 * A failing git show is null. Read only when the root file is in the diff.
 * @param {string[]} changedFiles
 * @returns {{ baseWasmSize?: string | null, headWasmSize?: string | null }}
 */
function readWasmSizePair(changedFiles) {
  if (!changedFiles.some((file) => isRootWasmSize(file))) return {};
  // A failed merge-base already throws in listChangedFiles.
  const mergeBase = execFileSync('git', ['merge-base', hygieneBase(), 'HEAD'], { encoding: 'utf8' }).trim();
  return {
    baseWasmSize: gitShow(mergeBase, 'wasm-size.json'),
    headWasmSize: gitShow('HEAD', 'wasm-size.json'),
  };
}

/**
 * @param {string} rev
 * @param {string} file
 * @returns {string | null}
 */
function gitShow(rev, file) {
  try {
    return execFileSync('git', ['show', `${rev}:${file}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
  } catch {
    return null;
  }
}


function knownIds(map) {
  const ids = new Set();
  if (typeof map !== 'object' || map === null || !('units' in map) || !Array.isArray(map.units)) return ids;
  for (const unit of map.units) {
    if (typeof unit === 'object' && unit !== null && 'id' in unit && typeof unit.id === 'string') ids.add(unit.id);
  }
  return ids;
}

function listSpreadPaths() {
  const out = execFileSync('git', ['diff', '--name-status', '--no-renames', `${hygieneBase()}...HEAD`], {
    encoding: 'utf8',
  });
  /** @type {string[]} */
  const paths = [];
  for (const line of out.split('\n')) {
    if (line === '') continue;
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    const rest = line.slice(tab + 1);
    if (rest !== '') paths.push(rest);
  }
  return paths;
}

function formatSpread(result, declaredUnits) {
  return [
    `productionFiles: ${result.productionFiles}`,
    `rustAndTypeScript: ${result.rustAndTypeScript}`,
    `contractFiles: ${result.contractFiles}`,
    `generatedFiles: ${result.generatedFiles}`,
    `productionUnits: ${result.productionUnits.length}`,
    `${result.productionUnits.join(' ')} | ${declaredUnits.join(' ')}`,
  ].join('\n');
}

function readArchitectureMap() {
  try {
    return JSON.parse(readFileSync(path.join(process.cwd(), 'architecture/map.json'), 'utf8'));
  } catch {
    return null;
  }
}

function writeSummary(text) {
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (typeof summary === 'string' && summary !== '') appendFileSync(summary, `${text}\n`);
}

function warnUnit(text) {
  console.log(`::warning::${text}`);
  console.log(text);
}

/** Report first, then `PR contract ok`. @param {string} body */
function reportSpread(body) {
  const map = readArchitectureMap();
  if (map === null) {
    console.log('spread skipped');
    writeSummary('spread skipped');
    return;
  }
  const paths = listSpreadPaths();
  const result = spread(map, paths, generatedPaths(process.cwd(), paths));
  const declared = blastRadius(body);
  const declaredUnits = declared === null ? [] : declared.units;
  const text = formatSpread(result, declaredUnits);
  console.log(text);
  writeSummary(text);
  if (declared === null) return;
  const known = knownIds(map);
  for (const id of declared.units) {
    if (!known.has(id)) warnUnit(`unknown unit ${id}`);
  }
  for (const id of undeclared(result, declared.units)) warnUnit(`undeclared unit ${id}`);
}

function main() {
  const bodyFlag = process.argv.indexOf('--body-file');
  const titleFlag = process.argv.indexOf('--title');
  /** @type {string} */
  let title = '';
  /** @type {string} */
  let body = '';
  if (bodyFlag !== -1) {
    const file = process.argv[bodyFlag + 1];
    if (!file) {
      console.error('--body-file needs a path');
      process.exit(1);
    }
    body = readFileSync(file, 'utf8');
    title = titleFlag === -1 ? '' : (process.argv[titleFlag + 1] ?? '');
  } else if (process.env.GITHUB_EVENT_NAME === 'pull_request' || process.env.PR_NUMBER) {
    const view = loadFromGh();
    title = view.title;
    body = view.body;
  } else {
    console.log('no pull request: skip PR contract');
    return;
  }
  const changedFiles = listChangedFiles();
  const changedTestFiles = changedFiles.filter((file) => isChangedTestFile(file, file.endsWith('.rs') ? fileDiff(file) : ''));
  const loaded = loadStructural(process.cwd(), changedFiles, changedTestFiles);
  if (loaded.report !== '') console.log(loaded.report);
  const errors = reviewPrContract({
    title,
    body,
    exists: (file) => existsSync(path.resolve(process.cwd(), file)),
    changedTestFiles,
    changedFiles,
    structural: loaded.structural,
    ...readWasmSizePair(changedFiles),
  });
  reportSpread(body);
  if (errors.length === 0) {
    console.log('PR contract ok');
    return;
  }
  for (const error of errors) console.error(`pr-contract: ${error}`);
  process.exit(1);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry === fileURLToPath(import.meta.url)) main();
