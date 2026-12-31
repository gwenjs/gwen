import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const action = "pnpm/action-setup@fc06bc1257f339d1d5d8b3a19a8cae5388b55320 # v5";
const pinned = JSON.stringify({ packageManager: "pnpm@10.33.0" });

/** Findings of the check, or null while the check does not exist. */
async function findings(at) {
  try {
    const { checkPnpmVersion } = await import("./check-pnpm-version.mjs");
    return checkPnpmVersion(at);
  } catch (error) {
    if (error.code === "ERR_MODULE_NOT_FOUND") return null;
    throw error;
  }
}

async function planted(files, run) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-pnpm-version-"));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    return await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The file each finding names, or null while the check does not exist. */
async function named(files) {
  const found = await planted(files, findings);
  return found && found.map((finding) => finding.split(":")[0]);
}

function steps(...lines) {
  return `jobs:\n  one:\n    steps:\n${lines.map((line) => `      ${line}\n`).join("")}`;
}

function setup(value) {
  return steps(`- uses: ${action}`, "  with:", `    version: ${value}`);
}

function command(text) {
  return steps(`- run: ${text}`);
}

test("another pnpm version or a range is refused with the file name", async () => {
  const bad = {
    major: setup('"10"'),
    number: setup("10"),
    range: setup("^10.33.0"),
    newer: setup('"10.34.11"'),
    latest: setup("latest"),
    candidate: setup("10.33.0-rc.1"),
    longer: setup("'10.33.01'"),
    expression: setup("${{ inputs.pnpm-version }}"),
    flow: steps(`- uses: ${action}`, '  with: { version: "10" }'),
    named: steps("- name: Setup pnpm", "  with:", '    version: "10"', `  uses: ${action}`),
    key: steps("- uses: ./.github/actions/setup-node-pnpm", "  with:", '    pnpm-version: "10"'),
    declared: "inputs:\n  pnpm-version:\n    description: pnpm version\n",
    short: command("npm i -g pnpm@10"),
    install: command("npm install -g pnpm@latest"),
    global: command("npm install --global pnpm@^10.33.0"),
    corepack: command("corepack prepare pnpm@10.34.11 --activate"),
    npx: command('npx -y "pnpm@10" install'),
    block: steps("- run: |", "    corepack enable", "    corepack use pnpm@9.0.0"),
  };
  for (const [name, text] of Object.entries(bad)) {
    for (const file of [`.github/workflows/${name}.yml`, `.github/actions/${name}/action.yaml`]) {
      assert.deepEqual(await named({ "package.json": pinned, [file]: text }), [file], name);
    }
  }
  assert.deepEqual(
    await named({
      "package.json": pinned,
      ".github/workflows/a.yml": `${setup('"10"')}${command("npx pnpm@9 -v")}`,
      ".github/workflows/b.yaml": setup("latest"),
    }),
    [".github/workflows/a.yml", ".github/workflows/b.yaml"],
  );
});

test("an equal version, no version and a comment pass", async () => {
  const good = {
    double: setup('"10.33.0"'),
    single: setup("'10.33.0'"),
    bare: setup("10.33.0 # not 10.34.11"),
    flow: steps(`- uses: ${action}`, "  with: { version: 10.33.0 }"),
    none: steps(`- uses: ${action}`, "- run: pnpm install"),
    other: steps(
      `- uses: ${action}`,
      "- uses: actions/setup-thing@v1",
      "  with:",
      "    version: 2",
    ),
    env: steps(`- uses: ${action}`, "  env:", "    version: 2"),
    dependabot: "version: 2\nupdates: []\n",
    comment: steps(
      `# - uses: ${action}`,
      "# npm i -g pnpm@9",
      "- run: npm i -g pnpm # pnpm@10 before",
      '# pnpm-version: "10"',
    ),
    command: command("npm install --global pnpm@10.33.0 && corepack enable pnpm"),
  };
  for (const [name, text] of Object.entries(good)) {
    const file = `.github/workflows/${name}.yml`;
    assert.deepEqual(await named({ "package.json": pinned, [file]: text }), [], name);
  }
  assert.deepEqual(await named({ "package.json": pinned }), []);
});

test("a packageManager that is not an exact pnpm version is refused", async () => {
  const fields = [
    undefined,
    "",
    "pnpm",
    "pnpm@10",
    "pnpm@^10.33.0",
    "pnpm@latest",
    "npm@10.33.0",
    "pnpm@10.33.0-rc.1",
    "pnpm@10.33.0+sha512.abc",
  ];
  for (const packageManager of fields) {
    const files = {
      "package.json": JSON.stringify({ packageManager }),
      ".github/workflows/a.yml": setup('"10"'),
    };
    assert.deepEqual(await named(files), ["package.json"], String(packageManager));
  }
});

test("the repository gives pnpm one version", async () => {
  assert.deepEqual(await findings(root), []);
});

test("only plugin-conformance gives pnpm a version", () => {
  const given = ["workflows", "actions"].flatMap((folder) =>
    readdirSync(join(root, ".github", folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.ya?ml$/.test(entry.name))
      .flatMap((entry) => {
        const file = join(entry.parentPath, entry.name);
        const lines = readFileSync(file, "utf8").split("\n");
        return lines.flatMap((line, index) => {
          if (!/^\s*(pnpm-)?version\s*:/.test(line)) return [];
          let first = index;
          while (/^\s*#/.test(lines[first - 1] ?? "")) first -= 1;
          const comment = lines.slice(first, index).join("\n");
          return [{ file: relative(root, file), line: line.trim(), comment }];
        });
      }),
  );
  assert.deepEqual(
    given.map(({ file, line }) => `${file} ${line}`),
    ['.github/workflows/plugin-conformance.yml version: "10.33.0"'],
  );
  assert.match(given[0].comment, /packageManager/);
});
