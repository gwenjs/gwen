import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CAST_RULE = "typescript-eslint(consistent-type-assertions)";
const CAST_OFF = "typescript/consistent-type-assertions";
// A pattern entry is reported alone: no existence check and no cast check on it.
const PATTERN = /[*?[{!]/;

const PREFIX = "cast exemptions: ";

/**
 * Every problem in `list` (the parsed exemption config), not only the first.
 * @param {object} list
 * @param {string} root
 * @returns {string[]}
 */
export function checkCastExemptions(list, root) {
  /** @type {string[]} */
  const messages = [];
  for (const key of Object.keys(list)) {
    if (key !== "$schema" && key !== "overrides") {
      messages.push(`${PREFIX}unexpected key "${key}"`);
    }
  }

  const overrides = Array.isArray(list.overrides) ? list.overrides : [];
  if (overrides.length !== 1) {
    messages.push(`${PREFIX}expected exactly one override, found ${overrides.length}`);
    return messages;
  }

  const entry = overrides[0];
  const rules = entry.rules;
  const ruleKeys = rules !== null && typeof rules === "object" ? Object.keys(rules) : [];
  const castOff = ruleKeys.length === 1 && ruleKeys[0] === CAST_OFF && rules[CAST_OFF] === "off";
  if (!castOff) {
    messages.push(
      `${PREFIX}the override must set only typescript/consistent-type-assertions to "off"`,
    );
  }

  const files = Array.isArray(entry.files) ? entry.files : [];
  if (files.length === 0) {
    messages.push(`${PREFIX}the list is empty`);
    return messages;
  }

  /** @type {string[]} */
  const toLint = [];
  for (const file of files) {
    const path = String(file);
    if (PATTERN.test(path)) {
      messages.push(`${PREFIX}"${path}" is a pattern, list one file`);
      continue;
    }
    if (!existsSync(join(root, path))) {
      messages.push(`${PREFIX}"${path}" does not exist`);
      continue;
    }
    toLint.push(path);
  }

  if (toLint.length === 0) return messages;
  const holding = filesHoldingCast(root, toLint);
  for (const path of toLint) {
    if (!holding.has(path)) messages.push(`${PREFIX}"${path}" holds no cast`);
  }
  return messages;
}

/**
 * Files among `files` that oxlint reports under the cast rule, with that rule on.
 * @param {string} root
 * @param {string[]} files
 * @returns {Set<string>}
 */
function filesHoldingCast(root, files) {
  const dir = mkdtempSync(join(tmpdir(), "cast-exemptions-"));
  const configPath = join(dir, "oxlint.json");
  try {
    writeFileSync(
      configPath,
      JSON.stringify({
        rules: {
          [CAST_OFF]: ["error", { assertionStyle: "never" }],
        },
      }),
    );
    const result = spawnSync(
      join(root, "node_modules", ".bin", "oxlint"),
      ["--config", configPath, "-f", "json", ...files],
      { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 },
    );
    if (result.error) throw result.error;
    /** @type {{ diagnostics?: { code: string, filename: string }[] }} */
    let report;
    try {
      report = JSON.parse(result.stdout);
    } catch {
      throw new Error(result.stderr || result.stdout || "oxlint returned no report");
    }
    const holding = new Set();
    for (const diagnostic of report.diagnostics ?? []) {
      if (diagnostic.code === CAST_RULE) holding.add(diagnostic.filename);
    }
    return holding;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
