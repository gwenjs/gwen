import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/miri-lists.mjs");

// Loaded inside each test: on a tree without the script the test fails on this assertion.
async function load() {
  const lists = await import("./miri-lists.mjs").catch(() => null);
  assert.ok(lists, "scripts/miri-lists.mjs does not load");
  return lists;
}

const TURN = "a_turned_platform_holds_on_its_own_upper_side";
const HELD = "the_held_side_faces_against_the_sign_of_gravity_y";
const CC_LONG = "hostile_character_and_joint_inputs_never_panic";
const CC_JOINT_LONG = "hostile_joint_inputs_never_make_a_body_state_non_finite";

/** The names libtest runs among `names` for the arguments after `--`. */
function libtest(names, args) {
  const skips = args.filter((_, at) => args[at - 1] === "--skip");
  const wanted = args.filter((arg, at) => !arg.startsWith("--") && args[at - 1] !== "--skip");
  const hit = (name) => (filter) =>
    args.includes("--exact") ? name === filter : name.includes(filter);
  return names.filter(
    (name) => (wanted.length === 0 || wanted.some(hit(name))) && !skips.some(hit(name)),
  );
}

/** A table that names a test that is not in the file would run it in two legs, or never. */
function assertHasTest(file, name) {
  const source = readFileSync(join(root, "crates/gwen-core/tests", `${file}.rs`), "utf8");
  assert.match(source, new RegExp(`^fn ${name}\\b`, "m"), `no test ${file}::${name}`);
}

/** Runs the CLI with a fake cargo first on PATH. `calls` holds one argv line per cargo call. */
function runCli(
  args,
  { out = "test result: ok. 2 passed; 0 failed; 1 ignored;", exit = 0, cargo = true } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "miri-cargo-"));
  try {
    const log = join(dir, "calls");
    writeFileSync(log, "");
    if (cargo) {
      writeFileSync(
        join(dir, "cargo"),
        '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$FAKE_LOG"\nprintf \'%s\\n\' "$FAKE_OUT"\nexit "$FAKE_EXIT"\n',
      );
      chmodSync(join(dir, "cargo"), 0o755);
    }
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: cargo ? `${dir}${delimiter}${process.env.PATH}` : dir,
        MIRI_TOOLCHAIN: "nightly-fake",
        FAKE_LOG: log,
        FAKE_OUT: out,
        FAKE_EXIT: String(exit),
      },
    });
    return { ...result, calls: readFileSync(log, "utf8").split("\n").filter(Boolean) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("split legs run each test once by exact name", async () => {
  const { LEGS, legRuns } = await load();
  // `turn` is a part of `turn_twice`: a filter without --exact takes both.
  const legs = [
    { name: "named", feature: "physics2d", files: [{ file: "split", tests: ["turn"] }] },
    { name: "rest", feature: "physics2d", files: [{ file: "split" }] },
  ];
  const args = (name) => legRuns(name, legs, [])[0].args;
  assert.deepEqual(args("named"), ["--exact", "turn"]);
  assert.deepEqual(args("rest"), ["--exact", "--skip", "turn"]);
  const names = ["turn", "turn_twice", "added_later"];
  assert.deepEqual(libtest(names, args("named")), ["turn"]);
  assert.deepEqual(libtest(names, args("rest")), ["turn_twice", "added_later"]);

  const split = LEGS.flatMap((leg) => leg.files.filter((entry) => entry.tests));
  assert.ok(split.length >= 3, "the real tables split no file");
  for (const { file, tests } of split) {
    for (const name of tests) assertHasTest(file, name);
  }
});

test("left out tests run in no leg and have a reason and time", async () => {
  const { LEGS, LEFT_OUT, legRuns } = await load();
  assert.deepEqual(
    LEFT_OUT.map((entry) => [entry.file, entry.test ?? "*"].join("::")).sort(),
    [
      `one_way_3d::${HELD}`,
      `physics3d_cc_joint_probe::${CC_LONG}`,
      `physics3d_cc_joint_probe::${CC_JOINT_LONG}`,
      "physics3d_cc_joint_results::*",
      "physics3d_collider_results::*",
    ].sort(),
  );
  for (const entry of LEFT_OUT) {
    assert.match(entry.reason, /\w/, entry.file);
    assert.ok(entry.seconds > 0, `${entry.file}: no measured time`);
    if (entry.test) assertHasTest(entry.file, entry.test);
    for (const leg of LEGS) {
      for (const run of legRuns(leg.name).filter((found) => found.file === entry.file)) {
        assert.ok(entry.test, `leg ${leg.name} runs the left out file ${entry.file}`);
        assert.deepEqual(libtest([entry.test], run.args), [], `leg ${leg.name} runs ${entry.test}`);
      }
    }
  }
});

test("--run gives cargo the feature, release and name filters", async () => {
  await load();
  const call = (feature, file, rest = "") =>
    `+nightly-fake miri test -p gwen-core --features ${feature} ${file}${rest}`;
  const rest = runCli(["--run", "2d-one-way"]);
  assert.equal(rest.status, 0, rest.stderr);
  assert.deepEqual(rest.calls, [
    call("physics2d", "--test physics2d_one_way", ` -- --exact --skip ${TURN} --skip ${HELD}`),
  ]);
  assert.match(rest.stdout, /physics2d_one_way: 2 tests, \d+ s/);
  const named = runCli(["--run", "2d-one-way-long"]);
  assert.deepEqual(named.calls, [
    call("physics2d", "--test physics2d_one_way", ` -- --exact ${TURN} ${HELD}`),
  ]);
  const whole = runCli(["--run", "3d"]);
  assert.equal(whole.status, 0, whole.stderr);
  for (const line of [
    call("physics3d", "--test physics3d_body_node"),
    call("physics3d", "--release --test physics3d_step_alloc"),
    call(
      "physics3d",
      "--test physics3d_cc_joint_probe",
      ` -- --exact --skip ${CC_LONG} --skip ${CC_JOINT_LONG}`,
    ),
  ]) {
    assert.ok(whole.calls.includes(line), line);
  }
});

test("--run fails on no executed test, a failed command, a bad leg", async () => {
  await load();
  const ignored = runCli(["--run", "3d-magnitude"], {
    out: "running 1 test\ntest result: ok. 0 passed; 0 failed; 1 ignored; 0 measured",
  });
  assert.notEqual(ignored.status, 0);
  assert.match(ignored.stderr, /physics3d_magnitude_probe ran 0 tests/);
  const failed = runCli(["--run", "3d-floats"], {
    out: "test result: FAILED. 1 passed; 1 failed;",
    exit: 101,
  });
  assert.notEqual(failed.status, 0);
  assert.equal(failed.calls.length, 2, "the next file runs after a failure");
  assert.match(failed.stderr, /physics3d_float_probe failed \(101\)/);
  assert.match(failed.stderr, /physics3d_rapier_036 failed \(101\)/);
  const missing = runCli(["--run", "3d-magnitude"], { cargo: false });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /physics3d_magnitude_probe failed/);
  const unknown = runCli(["--run", "nope"]);
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /unknown leg: nope/);
});
