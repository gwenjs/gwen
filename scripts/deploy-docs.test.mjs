import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflow = readFileSync(join(root, ".github/workflows/deploy-docs.yml"), "utf8");

/**
 * The value of the `if` key of one job, `undefined` when the job has none.
 * @param {string} name
 * @returns {string | undefined}
 */
function jobCondition(name) {
  const block = new RegExp(`\n {2}${name}:\n((?:(?: {4}.*)?\n)*)`).exec(`${workflow}\n`)?.[1];
  assert.notEqual(block, undefined, name);
  return /^ {4}if: (.*)$/m.exec(block ?? "")?.[1];
}

test("the deploy job of the site runs only on refs/heads/main", () => {
  assert.equal(jobCondition("deploy"), "github.ref == 'refs/heads/main'");
  assert.equal(jobCondition("build"), undefined);
});
