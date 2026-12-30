import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { listFrameworkPackages } from "./stack/pack.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflowFile = join(root, ".github/workflows/stack-all.yml");
const playground = join(root, ".github/selftest/stack-playground");
const satellites = [
  "renderer-html",
  "input",
  "camera2D",
  "camera3D",
  "cli",
  "renderer-three",
  "renderer-canvas",
  "assets",
  "audio",
  "inspector",
  "sprite",
];
const modules = [
  "@gwenjs/input",
  "@gwenjs/renderer-html",
  "@gwenjs/camera2d",
  "@gwenjs/camera3d",
  "@gwenjs/renderer-three",
  "@gwenjs/assets",
];

/**
 * @param {string} file
 * @returns {string}
 */
function read(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

test("the stack run workflow publishes every satellite from its integration/hooks branch", () => {
  const text = read(workflowFile);
  for (const name of satellites) {
    assert.equal(text.includes(`--publish https://github.com/gwenjs/${name}`), true, name);
  }
  assert.equal(text.includes("--publish-branch"), false);
});

test("the stack run workflow checks the registry entries of modules through the stack registry", () => {
  const text = read(workflowFile);
  assert.equal(text.includes("--repo https://github.com/gwenjs/modules"), true);
  assert.equal(text.includes("node scripts/validate.mjs --tag integration"), true);
});

test("the stack run workflow starts on a pull request and on a push to v1-alpha, never on a schedule", () => {
  const text = read(workflowFile);
  assert.match(text, /^on:\n(?:.*\n)*? {2}pull_request:/m);
  assert.match(text, /^ {2}push:\n {4}branches: \[v1-alpha\]/m);
  assert.equal(/^ {2}schedule:/m.test(text), false);
});

test("the stack run workflow reads the stack tarballs of the latest green push run of ci.yml", () => {
  const text = read(workflowFile);
  assert.match(text, /^permissions:\n {2}contents: read\n {2}actions: read$/m);
  const call = 'node scripts/stack/latest-run.mjs --branch v1-alpha >> "$GITHUB_OUTPUT"';
  assert.equal(text.split(call).length - 1, 2);
  assert.equal(text.includes("name: stack-tarballs"), true);
});

test("the playground installs every satellite and names no other package outside the framework", () => {
  const manifest = JSON.parse(read(join(playground, "package.json")) || "{}");
  const declared = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).filter(
    (name) => name.startsWith("@gwenjs/"),
  );
  const framework = listFrameworkPackages(root).map((pkg) => pkg.name);
  const published = [
    "@gwenjs/renderer-html",
    "@gwenjs/input",
    "@gwenjs/camera2d",
    "@gwenjs/camera3d",
    "@gwenjs/cli",
    "@gwenjs/renderer-three",
    "@gwenjs/assets",
  ];
  for (const name of published) assert.equal(declared.includes(name), true, name);
  for (const name of declared) {
    assert.equal([...framework, ...published].includes(name), true, name);
  }
});

test("the playground configures the module of every satellite that runs in the game", () => {
  const config = read(join(playground, "gwen.config.ts"));
  for (const name of modules) {
    assert.equal(config.includes(` from "${name}/module";`), true, name);
    assert.equal(config.includes(`    "${name}",`), false, name);
  }
  assert.equal(config.includes("rendererHtml: {"), false, "rendererHtml section");
});

test("the playground job builds with gwen build, between the plugin build and the smoke test", () => {
  const text = read(workflowFile);
  const job = text.slice(text.indexOf("\n  playground:"));
  const at = (cmd) => job.indexOf(`--cmd "${cmd}"`);
  assert.notEqual(at("pnpm exec gwen build"), -1);
  assert.notEqual(at("! grep -q gwen-entry dist/index.html"), -1);
  assert.equal(at("node build.mjs") < at("pnpm exec gwen build"), true);
  assert.equal(at("pnpm exec gwen build") < at("node smoke.mjs"), true);
});

test("the playground and the example harness strip no entry tag", () => {
  const tag = '<script type="module" src="/@gwenjs/gwen-entry"></script>';
  for (const file of [join(playground, "build.mjs"), join(root, "examples/_harness/config.mjs")]) {
    const text = read(file);
    assert.equal(text.includes(tag), true, file);
    assert.equal(text.includes("transformIndexHtml"), false, file);
  }
});

test("the playground job checks the page of each renderer alone", () => {
  const text = read(workflowFile);
  const job = text.slice(text.indexOf("\n  playground:"));
  const games = { html: "@gwenjs/renderer-html", three: "@gwenjs/renderer-three" };
  for (const [game, renderer] of Object.entries(games)) {
    assert.notEqual(job.indexOf(`--cmd "node page-size.mjs ${game}"`), -1, game);
    const config = read(join(playground, "games", game, "gwen.config.ts"));
    const listed = [...config.matchAll(/from "(@gwenjs\/renderer-[\w-]+)\/module";/g)];
    assert.deepEqual(
      listed.map((match) => match[1]),
      [renderer],
      game,
    );
  }
  assert.equal(existsSync(join(playground, "page-size.mjs")), true);
});

test("the stack run workflow publishes the platformer-2d kit last, after its peers", () => {
  const text = read(workflowFile);
  const published = [...text.matchAll(/--publish https:\/\/github\.com\/gwenjs\/([\w-]+)$/gm)].map(
    (match) => match[1],
  );
  assert.equal(published.at(-1), "platformer-2d");
  for (const peer of ["input", "camera2D", "renderer-html", "sprite"]) {
    assert.equal(published.slice(0, -1).includes(peer), true, peer);
  }
  assert.equal(text.includes("twelve satellites"), true);
});

test("the conformance matrix runs a kit with the profile kit, beside the plugins", () => {
  const text = read(join(root, ".github/workflows/ci.yml"));
  const [before, after = ""] = text.split("\n  plugin-conformance-matrix:\n");
  const comment = /(?:\n {2}#.*)+$/.exec(before)?.[0].split("\n");
  const line =
    "  # A kit takes `profile: kit`, and `publish` names the repositories its peers come from.";
  assert.equal(comment?.includes(line), true);
  const repositories = /^ {8}repository: \[(.*)\]$/m.exec(after)?.[1].split(", ");
  assert.equal(repositories?.includes("sprite"), true);
  assert.equal(repositories?.includes("platformer-2d"), true);
});

test("the conformance matrix runs renderer-canvas with the profile plugin", () => {
  const text = read(join(root, ".github/workflows/ci.yml"));
  const [, after = ""] = text.split("\n  plugin-conformance-matrix:\n");
  const [job = ""] = after.split("\n    uses: ./.github/workflows/plugin-conformance.yml\n");
  const repositories = /^ {8}repository: \[(.*)\]$/m.exec(job)?.[1].split(", ") ?? [];
  assert.equal(repositories.includes("renderer-canvas"), true);
  // An `include` entry is the only way to give a repository another profile or a `publish`.
  assert.equal(job.includes("- repository: renderer-canvas"), false);
});

test("the stack run workflow publishes renderer-canvas before the kit, as one of twelve satellites", () => {
  const text = read(workflowFile);
  const published = [...text.matchAll(/--publish https:\/\/github\.com\/gwenjs\/([\w-]+)$/gm)].map(
    (match) => match[1],
  );
  assert.equal(published.includes("renderer-canvas"), true);
  assert.equal(published.indexOf("renderer-canvas") < published.indexOf("platformer-2d"), true);
  assert.equal(published.length, 12);
  assert.equal(text.includes("twelve satellites"), true);
});
