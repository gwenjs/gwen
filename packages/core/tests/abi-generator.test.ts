import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(pkg, "../..");
const script = path.join(pkg, "scripts/generate-expected-abi.mjs");
const rustPath = path.join(repo, "crates/gwen-core/src/fingerprint.rs");
const generated = path.join(pkg, "src/engine/expected-abi.generated.ts");
const COMMAND = "pnpm --filter @gwenjs/core generate";

function withLiteral(source: string, value: string): string {
  const start = source.indexOf("macro_rules! gwen_core_abi");
  const end = source.indexOf("};", start);
  if (start < 0 || end < 0) throw new Error("gwen_core_abi! is missing");
  const block = source.slice(start, end).replace(/"([^"]*)"/, `"${value}"`);
  return source.slice(0, start) + block + source.slice(end);
}

function run(args: readonly string[]): { status: number | null; text: string } {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: pkg, encoding: "utf8" });
  return { status: result.status, text: `${result.stdout}${result.stderr}` };
}

it("generator --check fails naming the command when the Rust literal changed and passes on a clean tree", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "abi-"));
  const rustCopy = path.join(dir, "fingerprint.rs");
  const outCopy = path.join(dir, "expected-abi.generated.ts");
  const source = readFileSync(rustPath, "utf8");
  writeFileSync(rustCopy, withLiteral(source, "3"));
  writeFileSync(outCopy, "export const EXPECTED_CORE_ABI = 2;\n");
  const drifted = run(["--check", "--rust", rustCopy, "--out", outCopy]);
  expect(drifted.status).not.toBe(0);
  expect(drifted.text).toContain(COMMAND);

  const badRust = path.join(dir, "bad.rs");
  const badOut = path.join(dir, "bad-out.ts");
  writeFileSync(badRust, withLiteral(source, "02"));
  const bad = run(["--check", "--rust", badRust, "--out", badOut]);
  expect(bad.status).not.toBe(0);
  expect(bad.text).toContain("not a canonical u32");

  const before = readFileSync(generated, "utf8");
  const clean = run(["--check"]);
  expect(clean.status).toBe(0);
  expect(readFileSync(generated, "utf8")).toBe(before);
});

it("package.json wires generate and prebuild --check to the generated file", () => {
  const parsed: unknown = JSON.parse(readFileSync(path.join(pkg, "package.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("scripts" in parsed)) {
    throw new Error("package.json has no scripts");
  }
  const scripts = parsed.scripts;
  if (typeof scripts !== "object" || scripts === null) throw new Error("scripts is not an object");
  expect(Reflect.get(scripts, "generate")).toBe("node scripts/generate-expected-abi.mjs");
  expect(Reflect.get(scripts, "prebuild")).toBe("node scripts/generate-expected-abi.mjs --check");
  expect(Reflect.get(scripts, "postbuild")).toBe("node ../../scripts/fix-dts-extensions.mjs .");
  expect(readFileSync(generated, "utf8")).toContain("export const EXPECTED_CORE_ABI = 2;");
});
