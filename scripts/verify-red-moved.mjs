// Prints the test files the move proof matches (the rule of the PR contract
// check): one path per line. Usage: node verify-red-moved.mjs <base>
// A file is matched when `moveProof(diff).tests` has moved lines and no failure
// for it, whatever git scores the rename. Exit 1 when the diff cannot be read.
import { spawnSync } from "node:child_process";
import { matchedTestFiles } from "./check-pr-contract-structural.mjs";
import { moveProof } from "./move-proof.mjs";

const base = process.argv[2];
if (!base) {
  console.error("verify-red-moved: usage: node verify-red-moved.mjs <base>");
  process.exit(1);
}
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
const diff = spawnSync("git", ["diff", "--no-color", "--no-renames", `${base}...HEAD`], {
  encoding: "utf8",
  env,
  maxBuffer: 1 << 26,
});
if (diff.status !== 0) {
  console.error(diff.stderr || "verify-red-moved: git diff failed");
  process.exit(1);
}
for (const file of matchedTestFiles(moveProof(diff.stdout).tests)) console.log(file);
