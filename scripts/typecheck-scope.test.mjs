import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const camera = join(root, "packages/camera-core");

function readJson(file) {
  assert.ok(existsSync(file), `${file} exists`);
  return JSON.parse(readFileSync(file, "utf8"));
}

test("the root typecheck covers the tests of camera-core", () => {
  const steps = readJson(join(root, "package.json")).scripts.typecheck.split("&&");
  const tests = steps.find((step) => step.includes("-p tsconfig.test.json"));
  assert.ok(tests, "no step of the root typecheck runs a tsconfig.test.json");
  assert.match(tests, /--filter @gwenjs\/camera-core(\s|$)/);
});

test("the typecheck script of camera-core runs its test config too", () => {
  const { typecheck } = readJson(join(camera, "package.json")).scripts;
  assert.match(typecheck, /tsc --noEmit -p tsconfig\.test\.json/);
});

test("the test config of camera-core includes the tests directory and excludes no file", () => {
  const config = readJson(join(camera, "tsconfig.test.json"));
  assert.ok(config.include.includes("tests"), "tests is in include");
  assert.deepEqual(config.exclude ?? [], []);
  assert.equal(config.compilerOptions.noEmit, true);
});

test("the test config of core includes the tests directory and does not exclude the determinism test", () => {
  const file = join(root, "packages/core/tsconfig.test.json");
  assert.ok(existsSync(file), `${file} exists`);
  const text = readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.replace(/^\s*\/\/.*$/, ""))
    .join("\n");
  const config = JSON.parse(text);
  assert.ok(config.include.includes("tests"), "tests is in include");
  assert.ok(
    !(config.exclude ?? []).includes("tests/integration-wasm/determinism.test.ts"),
    "determinism.test.ts is not excluded",
  );
});

test("the root typecheck covers the tests of plugin-conformance", () => {
  const steps = readJson(join(root, "package.json")).scripts.typecheck.split("&&");
  const tests = steps.find(
    (step) => step.includes("-p tsconfig.test.json") && step.includes("@gwenjs/plugin-conformance"),
  );
  assert.ok(tests, "no tsconfig.test.json step names plugin-conformance");
  assert.match(tests, /--filter @gwenjs\/plugin-conformance(\s|$)/);
  const config = readJson(join(root, "packages/plugin-conformance/tsconfig.test.json"));
  assert.ok(config.include.includes("tests"), "tests is in include");
});
