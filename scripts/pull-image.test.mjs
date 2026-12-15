import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, ".github/actions/pull-image/pull-image.sh");
const IMAGE = `mcr.microsoft.com/playwright:v1.63.0-noble@sha256:${"a".repeat(64)}`;

/**
 * Runs the script with a stub `timeout` and a stub `docker` first on PATH.
 * `timeout` records its arguments and runs the rest. `docker` records its
 * arguments and fails until it has been called `succeedOn` times (0 = never).
 *
 * @param {number} succeedOn
 * @returns {{ status: number | null, calls: string[] }}
 */
function run(succeedOn) {
  const dir = mkdtempSync(join(tmpdir(), "pull-image-"));
  try {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const log = join(dir, "calls.log");
    const count = join(dir, "docker.count");
    writeFileSync(
      join(bin, "timeout"),
      `#!/bin/sh\necho "timeout $*" >> "${log}"\nshift\nexec "$@"\n`,
    );
    writeFileSync(
      join(bin, "docker"),
      [
        "#!/bin/sh",
        `echo "docker $*" >> "${log}"`,
        `n=$(cat "${count}" 2>/dev/null || echo 0)`,
        "n=$((n + 1))",
        `echo "$n" > "${count}"`,
        `[ "${succeedOn}" -ne 0 ] && [ "$n" -ge "${succeedOn}" ]`,
        "",
      ].join("\n"),
    );
    chmodSync(join(bin, "timeout"), 0o755);
    chmodSync(join(bin, "docker"), 0o755);
    const result = spawnSync("bash", [script, IMAGE], {
      encoding: "utf8",
      env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` },
    });
    let calls = [];
    try {
      calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
    } catch {
      calls = [];
    }
    return { status: result.status, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("three failing tries make three calls through timeout 180 and exit non-zero", () => {
  const { status, calls } = run(0);
  assert.deepEqual(calls, [
    `timeout 180 docker pull ${IMAGE}`,
    `docker pull ${IMAGE}`,
    `timeout 180 docker pull ${IMAGE}`,
    `docker pull ${IMAGE}`,
    `timeout 180 docker pull ${IMAGE}`,
    `docker pull ${IMAGE}`,
  ]);
  assert.notEqual(status, 0);
});

test("a success on try 2 makes two calls and exits zero", () => {
  const { status, calls } = run(2);
  assert.deepEqual(calls, [
    `timeout 180 docker pull ${IMAGE}`,
    `docker pull ${IMAGE}`,
    `timeout 180 docker pull ${IMAGE}`,
    `docker pull ${IMAGE}`,
  ]);
  assert.equal(status, 0);
});
