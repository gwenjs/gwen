import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const OLD_HOME = "The test lives under `packages/core/tests/integration-wasm/`.";
const OWNED_HOME =
  "The test lives under `tests/integration-wasm/` of the package that owns the behaviour.";
const EXCEPTION =
  "A baseline shrink, or a pure move of production lines, may omit the changed test file.";
const CONDITIONS =
  "The shrink is red on the merge-base tree and green on the head, the other edits are the removal, the Acceptance table cites `node scripts/arch-check.mjs`, and the Red proof table has one row per removed file and rule; a pure move needs a passing move proof, moved lines above zero, an unchanged baseline and a clean head run.";
const CONTRACT_START = "`scripts/check-pr-contract.mjs` strips fenced code";
const CITE = /\S+\.[A-Za-z0-9]+:\d+/;

/** @param {string} rel */
function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

/**
 * Lines from `heading` up to, and not including, the next `## ` heading.
 * @param {string} text
 * @param {string} heading
 */
function section(text, heading) {
  const lines = text.split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith("## ")) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

/** @param {string} text */
function rule6(text) {
  const line = section(text, "## Absolute rules")
    .split("\n")
    .find((row) => row.startsWith("6. "));
  return line ?? "";
}

/**
 * One sentence per time `EXCEPTION` is stated. The span runs from the
 * previous sentence end to the next period, so a `file.ext:NN` cite in
 * that sentence is visible.
 * @param {string} text
 */
function exceptionSentences(text) {
  /** @type {string[]} */
  const found = [];
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf(EXCEPTION, from);
    if (at < 0) break;
    const lineBreak = text.lastIndexOf("\n", at);
    const period = text.lastIndexOf(". ", at);
    const start = period > lineBreak ? period + 2 : lineBreak + 1;
    const stop = text.indexOf(".", at + EXCEPTION.length);
    const end = stop < 0 ? text.length : stop + 1;
    found.push(text.slice(start, end).trim());
    from = at + EXCEPTION.length;
  }
  return found;
}

/** @param {string} text */
function contractParagraph(text) {
  const block = section(text, "## PR contract");
  const paragraph = block.split(/\n\s*\n/).find((part) => part.startsWith(CONTRACT_START));
  return paragraph ?? "";
}

test("rule 6 sends boundary tests to the package that owns the behaviour", () => {
  const rule = rule6(read("CLAUDE.md"));
  assert.equal(rule.includes(OLD_HOME), false);
  assert.equal(rule.includes(OWNED_HOME), true);
});

test("the contract paragraph states the baseline shrink and pure move exception", () => {
  const text = read("CLAUDE.md");
  const stated = exceptionSentences(text);
  assert.equal(stated.length, 1);
  const sentence = stated[0] ?? "";
  const paragraph = contractParagraph(text);
  assert.equal(paragraph.includes(sentence), true);
  const placed =
    "the Red proof check is skipped. " + EXCEPTION + " " + CONDITIONS + " Format characters";
  assert.equal(paragraph.includes(placed), true);
  assert.equal(CITE.exec(EXCEPTION + " " + CONDITIONS), null);
});
