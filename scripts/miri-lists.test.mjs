import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

/** One export of the script: on a tree without it the test fails on this assertion. */
async function exported(name) {
  const found = (await load())[name];
  assert.equal(typeof found, "function", `scripts/miri-lists.mjs exports no ${name}`);
  return found;
}

/** Runs `body` on a temporary tree with its own ci.yml and gwen-core test files. */
function withTree(ci, files, body) {
  const dir = mkdtempSync(join(tmpdir(), "miri-lists-"));
  try {
    mkdirSync(join(dir, ".github/workflows"), { recursive: true });
    mkdirSync(join(dir, "crates/gwen-core/tests"), { recursive: true });
    writeFileSync(join(dir, ".github/workflows/ci.yml"), ci);
    for (const [name, source] of Object.entries(files)) {
      writeFileSync(join(dir, "crates/gwen-core/tests", `${name}.rs`), source);
    }
    return body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A workflow with one full shard that has these steps. */
function workflow(...steps) {
  return [
    "name: CI",
    "jobs:",
    "  full:",
    "    if: needs.changes.outputs.miri_full == 'true'",
    "    steps:",
    ...steps.flatMap((step) => ["      - name: Miri", `        ${step}`]),
    "",
  ].join("\n");
}

/** A full shard with one gwen-core command per argument. */
function shard(...commands) {
  return workflow(
    ...commands.map(
      (args) =>
        `run: cargo +\${{ env.MIRI_TOOLCHAIN }} miri test --no-fail-fast -p gwen-core ${args}`,
    ),
  );
}

const one = (name) => `#[test]\nfn ${name}() {}\n`;
const gated = (feature, names) => `#![cfg(feature = "${feature}")]\n${names.map(one).join("")}`;
const NO_TABLES = { legs: [], leftOut: [] };

const TURN = "a_turned_platform_holds_on_its_own_upper_side";
const HELD = "the_held_side_faces_against_the_sign_of_gravity_y";
const CC_LONG = "hostile_character_and_joint_inputs_never_panic";
const CC_JOINT_LONG = "hostile_joint_inputs_never_make_a_body_state_non_finite";

const sourceOf = (file) => readFileSync(join(root, "crates/gwen-core/tests", `${file}.rs`), "utf8");

/** The names each leg executes: one `file::test` list per leg, from the real tables and files. */
function legNames({ LEGS, legRuns, testsRun }) {
  return LEGS.map((leg) => ({
    ...leg,
    names: legRuns(leg.name).flatMap(({ file, feature, release, args }) =>
      testsRun(sourceOf(file), { features: [feature], release, args }).map(
        (name) => `${file}::${name}`,
      ),
    ),
  }));
}

/** Runs `body` on a copy of the real test files with this ci.yml. */
function withRealTree(ci, body) {
  return withTree(ci, {}, (dir) => {
    cpSync(join(root, "crates/gwen-core/tests"), join(dir, "crates/gwen-core/tests"), {
      recursive: true,
    });
    return body(dir);
  });
}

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
  const character =
    "step_climb slope_limit ground_snap rest_no_slide solid_only pixel_scale never_stuck"
      .split(" ")
      .map((name) => `physics2d_character::${name}`);
  const platform =
    "carried_sideways carried_up carried_down two_heroes_carried one_way_from_below one_way_from_side one_way_from_above one_way_turned one_way_moving jump_on_rising_platform"
      .split(" ")
      .map((name) => `physics2d_character_platform::${name}`);
  const meet = ["ground", "same_move", "near"].map((name) => `physics2d_character_meet::${name}`);
  const push = "door_listed guide_loop with_gravity top_view thin_wall enemy_pushes"
    .split(" ")
    .map((name) => `physics2d_character_push::${name}`);
  const meet3d = ["same_move", "ground", "near", "behind"].map(
    (t) => `physics3d_character_meet::${t}`,
  );
  const joint =
    "limits_stop full_turn_is_free velocity_respects_max_force position_reaches_and_stays no_accepted_number_panics"
      .split(" ")
      .map((name) => `physics2d_joint::${name}`);
  const motors =
    "slider_velocity_follows_its_axis slider_reaches_its_target motor_respects_its_maximum speed_zero_holds_a_slider only_a_pushing_motor_wakes hinge_position_ends_as_before other_kinds_answer_as_before"
      .split(" ")
      .map((name) => `physics3d_joint::${name}`);
  // The results tests are named one by one in "each left out results test has its own time".
  assert.deepEqual(
    LEFT_OUT.filter(({ file }) => !file.endsWith("_results"))
      .map((entry) => [entry.file, entry.test ?? "*"].join("::"))
      .sort(),
    [
      `one_way_3d::${HELD}`,
      `physics3d_cc_joint_probe::${CC_LONG}`,
      "physics2d_character_as_today::*",
      ...character,
      ...platform,
      ...meet,
      ...push,
      ...meet3d,
      ...joint,
      ...motors,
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
      ` -- --exact --skip ${CC_JOINT_LONG} --skip ${CC_LONG}`,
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

test("--table prints feature, job and count per listed file", async () => {
  const miriTable = await exported("miriTable");
  const legs = [{ name: "2d", feature: "physics2d", files: [{ file: "flat" }] }];
  const files = { plain: one("a") + one("b"), flat: gated("physics2d", ["a", "b", "c"]) };
  const table = withTree(shard("--test plain"), files, (dir) =>
    miriTable(dir, { legs, leftOut: [] }),
  );
  assert.deepEqual(table.split("\n"), [
    "| File | Feature needed | Job | Tests run |",
    "| --- | --- | --- | --- |",
    "| flat | physics2d | rust-miri-physics-files 2d | 3 |",
    "| plain | none | full | 2 |",
  ]);
  const real = runCli(["--table"]);
  assert.equal(real.status, 0, real.stderr);
  assert.match(real.stdout, /^\| build_tools_test \| build-tools \| \S+ build-tools \| \d+ \|$/m);
  assert.match(
    real.stdout,
    /^\| archetype_storage \| none \| rust-miri-full-archetype \| \d+ \|$/m,
  );
});

test("every file of every miri list runs at least one test", async () => {
  const miriProblems = await exported("miriProblems");
  assert.deepEqual(miriProblems(root), []);
  // Each matrix entry is one command: the second one filters every test out.
  const ci = [
    shard("--lib"),
    "  build:",
    "    if: needs.changes.outputs.miri_full == 'true'",
    "    strategy:",
    "      matrix:",
    "        include:",
    "          - feature: physics2d",
    '            filter: ""',
    "          - feature: physics3d",
    '            filter: "-- --skip slow"',
    "    steps:",
    "      - name: Miri",
    "        run: cargo miri test -p gwen-core --features ${{ matrix.feature }} --test ${{ matrix.feature }}_build ${{ matrix.filter }}",
    "",
  ].join("\n");
  const files = {
    physics2d_build: gated("physics2d", ["slow"]),
    physics3d_build: gated("physics3d", ["slow"]),
  };
  const found = withTree(ci, files, (dir) => miriProblems(dir, NO_TABLES));
  assert.deepEqual(found, ["build: physics3d_build runs 0 tests"]);
});

test("a feature file added to a featureless list is named", async () => {
  const miriProblems = await exported("miriProblems");
  const real = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const ci = real.replace(
    "--test no_global_state ",
    "--test no_global_state --test physics2d_errors ",
  );
  assert.notEqual(ci, real, "the tail list moved");
  const found = withRealTree(ci, (dir) => miriProblems(dir));
  assert.deepEqual(found, ["rust-miri-full-tail: physics2d_errors runs 0 tests"]);
});

test("miri test count follows cfg, ignore and release", async () => {
  const testsRun = await exported("testsRun");
  const source = [
    '#![cfg(not(target_arch = "wasm32"))]',
    "// #[test] fn in_a_comment() {}",
    'const TEXT: &str = "#[test]\\nfn in_a_string() {}";',
    one("plain"),
    '#[cfg(feature = "physics2d")]\nmod m {\n    #[test]\n    fn inner() {}\n}',
    '#[test]\n#[cfg(any(feature = "physics3d", feature = "build-tools"))]\nfn only_3d() {}',
    '#[cfg(all(feature = "physics3d", not(feature = "build-tools")))]\n#[test]\nfn not_tools() {}',
    '#[test]\n#[ignore = "on demand"]\nfn never() {}',
    '#[test]\n#[cfg_attr(debug_assertions, ignore = "debug")]\nfn release_only() {}',
    "#[test]\n#[cfg_attr(miri, ignore)]\nfn not_under_miri() {}",
    '#[test]\n#[cfg_attr(\n    all(miri, not(target_arch = "x86_64")),\n    ignore = "aarch64"\n)]\nfn x86() {}',
    "proptest! {\n    #![proptest_config(Config { cases: 4 })]\n    #[test]\n    fn prop(x in 0..4) { let c = '{'; }\n}",
  ].join("\n");
  assert.deepEqual(testsRun(source), ["plain", "x86", "prop"]);
  assert.deepEqual(testsRun(source, { features: ["physics2d"] }), [
    "plain",
    "m::inner",
    "x86",
    "prop",
  ]);
  assert.deepEqual(testsRun(source, { features: ["physics3d"], release: true }), [
    "plain",
    "only_3d",
    "not_tools",
    "release_only",
    "x86",
    "prop",
  ]);
  // build-tools turns physics3d on.
  assert.deepEqual(testsRun(source, { features: ["build-tools"] }), [
    "plain",
    "only_3d",
    "x86",
    "prop",
  ]);
  assert.deepEqual(testsRun('#![cfg(target_arch = "wasm32")]\n' + one("a")), []);
});

test("miri test count follows the name filters", async () => {
  const testsRun = await exported("testsRun");
  const miriProblems = await exported("miriProblems");
  const source = `${["turn", "turn_twice", "other"].map(one).join("")}mod m {\n${one("deep")}}\n`;
  const run = (...args) => testsRun(source, { args });
  assert.deepEqual(run("turn"), ["turn", "turn_twice"]);
  assert.deepEqual(run("--exact", "turn"), ["turn"]);
  assert.deepEqual(run("--skip", "turn"), ["other", "m::deep"]);
  assert.deepEqual(run("--exact", "--skip", "turn"), ["turn_twice", "other", "m::deep"]);
  assert.deepEqual(run("m::", "other"), ["other", "m::deep"]);
  // A name before `--` filters every target of the command, the `--test` ones too.
  for (const args of ["--lib zzz --test a", "--test a zzz"]) {
    assert.throws(
      () => withTree(shard(args), { a: one("a") }, (dir) => miriProblems(dir, NO_TABLES)),
      /zzz/,
      args,
    );
  }
});

test("a cfg or a command form the reader does not know is an error", async () => {
  const testsRun = await exported("testsRun");
  const miriProblems = await exported("miriProblems");
  for (const [attribute, error] of [
    ["cfg(unix)", /unknown cfg predicate: unix/],
    ['cfg(target_os = "linux")', /unknown cfg predicate: target_os/],
    ["cfg(one_of(miri))", /unknown cfg predicate: one_of/],
    ['cfg_attr(miri, cfg(feature = "physics2d"))', /cfg_attr adds a cfg/],
  ]) {
    assert.throws(() => testsRun(`#[${attribute}]\n${one("a")}`), error, attribute);
  }
  const direct = "run: cargo miri test -p gwen-core --test a";
  for (const [ci, error] of [
    [workflow(`run: MIRIFLAGS=-x ${direct.slice(5)}`), /command not read/],
    [workflow(`run: |\n          ${direct.slice(5)}`), /command not read/],
    [workflow(`run: cargo build && ${direct.slice(5)}`), /command not read/],
    [workflow(`run: cargo miri test -p gwen-wasm-utils && ${direct.slice(5)}`), /&&/],
    [workflow("run: cargo miri test --test a"), /no -p/],
    [shard("--features physics2d"), /no --lib and no --test/],
    [shard("--test a -- --skip ${{ matrix.nope }}"), /matrix\.nope/],
    [shard("--lib -- --skip ${{ env.SLOW }}"), /env\.SLOW/],
    [shard("--test a --tests"), /unhandled flag: --tests/],
    [shard("--lib -- --ignored"), /unhandled flag: --ignored/],
  ]) {
    assert.throws(
      () => withTree(ci, { a: one("a") }, (dir) => miriProblems(dir, NO_TABLES)),
      error,
      ci,
    );
  }
});

test("the miri check names an unlisted file and a missing lib run", async () => {
  const miriProblems = await exported("miriProblems");
  const files = { listed: one("a"), orphan: one("a") };
  const missing = ["orphan: in no Miri list and not left out", "no full Miri shard runs --lib"];
  // A filtered --lib run is not the lib run.
  for (const lib of ["--lib chunk_store", "--lib -- a", "--lib -- --skip a"]) {
    const found = withTree(shard(lib, "--test listed"), files, (dir) =>
      miriProblems(dir, NO_TABLES),
    );
    assert.deepEqual(found, missing, lib);
  }
  const good = withTree(shard("--lib", "--test listed"), files, (dir) =>
    miriProblems(dir, { legs: [], leftOut: [{ file: "orphan", reason: "slow", seconds: 1 }] }),
  );
  assert.deepEqual(good, []);
});

test("the miri check names a stale table entry", async () => {
  const miriProblems = await exported("miriProblems");
  const tables = {
    legs: [
      { name: "named", feature: "physics2d", files: [{ file: "split", tests: ["a", "renamed"] }] },
      { name: "rest", feature: "physics2d", files: [{ file: "split" }, { file: "gone" }] },
    ],
    leftOut: [
      { file: "split", test: "removed", reason: "slow", seconds: 1 },
      { file: "deleted", reason: "slow", seconds: 1 },
    ],
  };
  const files = { split: gated("physics2d", ["a", "b"]) };
  const found = withTree(shard("--lib"), files, (dir) => miriProblems(dir, tables));
  assert.deepEqual(found, [
    "leg rest: no file gone.rs",
    "leg named: no test split::renamed",
    "left out: no test split::removed",
    "left out: no file deleted.rs",
  ]);
});

// Seconds on a Mac under Miri, fbb7221ed: the whole run of the tests that are not left out, and the
// tests over 100 s. The other tests are short.
const RESULTS = [
  {
    file: "physics3d_collider_results",
    legs: 3,
    tests: 27,
    seconds: 2540,
    long: {
      a_missing_body_is_reported_before_a_registered_id: 277,
      a_value_error_is_reported_before_a_registered_id: 266,
      rebuild_mesh_with_indices_not_a_multiple_of_three_keeps_the_old_collider: 200,
      rebuild_mesh_accepted_replaces_the_old_collider: 197,
      bulk_spawn_with_a_duplicate_slot_in_the_batch_writes_nothing: 196,
      bulk_spawn_on_a_registered_slot_returns_body_already_exists_and_writes_nothing: 195,
      bvh_bad_magic_is_reported_before_a_version_mismatch: 179,
      update_heightfield_accepted_replaces_the_old_collider: 176,
      bvh_with_this_build_version_is_accepted: 173,
      remove_collider_not_found_leaves_the_world_unchanged: 169,
      mesh_positions_length_is_reported_before_the_indices_length: 159,
      add_collider_exports_return_true_and_the_collider_changes_the_simulation: 156,
      bvh_with_an_index_outside_the_vertex_list_is_refused: 141,
    },
  },
  {
    file: "physics3d_cc_joint_results",
    legs: 2,
    tests: 28,
    seconds: 1070,
    long: {
      add_character_controller_on_a_missing_body_returns_body_not_found: 276,
      an_accepted_joint_changes_the_simulation: 268,
      move_on_a_controller_whose_body_was_removed_returns_body_not_found: 249,
      a_refused_joint_leaves_the_simulation_untouched: 227,
    },
  },
];

test("the results files run in three and two legs", async () => {
  const lists = await load();
  const legs = legNames(lists);
  for (const { file, legs: count, tests, seconds, long } of RESULTS) {
    const holders = legs.filter((leg) => leg.files.some((entry) => entry.file === file));
    assert.equal(holders.length, count, `${file}: legs`);
    const entries = holders.map((leg) => leg.files.find((entry) => entry.file === file));
    assert.equal(entries.filter((entry) => !entry.tests).length, 1, `${file}: one takes the rest`);
    const run = holders.flatMap((leg) => leg.names.filter((name) => name.startsWith(`${file}::`)));
    assert.equal(run.length, tests, `${file}: tests run`);
    assert.equal(new Set(run).size, tests, `${file}: a test runs twice`);
    for (const name of Object.keys(long)) assert.ok(run.includes(`${file}::${name}`), name);
    const named = entries.flatMap((entry) =>
      entry.tests ? [entry.tests.reduce((sum, name) => sum + (long[name] ?? 0), 0)] : [],
    );
    const rest = seconds - named.reduce((sum, time) => sum + time, 0);
    for (const time of [...named, rest]) assert.ok(time <= 850, `${file}: a leg of ${time} s`);
  }
});

test("the hostile joint test runs alone in its leg", async () => {
  const hostile = `physics3d_cc_joint_probe::${CC_JOINT_LONG}`;
  const holders = legNames(await load()).filter((leg) => leg.names.includes(hostile));
  assert.deepEqual(
    holders.map((leg) => leg.names),
    [[hostile]],
  );
});

test("each left out results test has its own time and reason", async () => {
  const { LEFT_OUT } = await load();
  const finished = {
    add_heightfield_collider_on_a_registered_id_is_refused: 560,
    convex_density_is_validated: 494,
    add_mesh_collider_on_a_registered_id_is_refused: 385,
    add_sphere_collider_on_a_registered_id_is_refused: 359,
    add_convex_collider_on_a_registered_id_is_refused: 346,
    add_compound_collider_with_a_repeated_id_inserts_nothing: 345,
    add_capsule_collider_on_a_registered_id_is_refused: 338,
    add_compound_collider_with_a_registered_id_inserts_nothing: 307,
    add_box_collider_on_a_registered_id_is_refused: 297,
  };
  const at2700 = [
    "sphere_and_capsule_sizes_are_validated",
    "offsets_are_validated_for_every_collider_export",
    "friction_and_restitution_are_validated_for_every_collider_export",
    "box_half_extents_are_validated",
  ];
  const at300 = {
    physics3d_collider_results: `
      bulk_spawn_short_buffers_return_buffer_length_mismatch
      bulk_spawn_values_are_validated_before_any_body_is_created
      bulk_step_kinematic_rotations_length_mismatch_names_the_buffer_and_moves_nothing
      bulk_step_kinematics_length_mismatch_names_the_buffer_and_moves_nothing
      bvh_header_failures_are_typed
      bvh_payload_failures_are_typed
      compound_length_not_a_multiple_of_twelve_is_refused
      compound_with_an_invalid_part_inserts_nothing
      compound_with_an_unknown_shape_type_inserts_nothing
      convex_clouds_rejected_by_try_convex_hull_are_refused
      convex_coordinates_are_validated
      convex_with_fewer_than_four_points_is_refused
      heightfield_sample_count_must_equal_rows_times_columns
      heightfield_scale_and_heights_are_validated
      heightfield_with_fewer_than_two_rows_or_columns_is_refused
      load_bvh_collider_on_a_registered_id_is_refused
      mesh_index_outside_the_vertex_list_is_refused
      mesh_indices_length_not_a_multiple_of_three_is_refused
      mesh_positions_length_not_a_multiple_of_three_is_refused
      mesh_vertex_coordinates_are_validated
      mesh_without_vertices_or_triangles_is_refused
      rebuild_mesh_refused_keeps_the_old_collider
      update_heightfield_refused_keeps_the_old_collider`,
    physics3d_cc_joint_results: `
      a_joint_with_both_ends_on_one_entity_keeps_body_states_finite
      add_joint_refuses_a_non_finite_value_and_consumes_nothing
      joint_operations_on_an_unknown_id_return_joint_not_found
      motor_position_refuses_a_non_finite_value_and_changes_nothing
      motor_velocity_refuses_a_non_finite_value_and_changes_nothing
      move_and_remove_on_a_slot_without_a_controller_return_not_found`,
  };
  const left = new Map(
    LEFT_OUT.filter(({ file }) => RESULTS.some((results) => results.file === file)).map((entry) => [
      `${entry.file}::${entry.test ?? "*"}`,
      entry,
    ]),
  );
  const collider = (name) => `physics3d_collider_results::${name}`;
  const stopped = [
    ...at2700.map((name) => [collider(name), 2700]),
    ...Object.entries(at300).flatMap(([file, names]) =>
      names
        .trim()
        .split(/\s+/)
        .map((name) => [`${file}::${name}`, 300]),
    ),
  ];
  assert.equal(stopped.length, 33);
  assert.deepEqual(
    [...left.keys()].sort(),
    [...Object.keys(finished).map(collider), ...stopped.map(([key]) => key)].sort(),
  );
  for (const [name, seconds] of Object.entries(finished)) {
    const entry = left.get(collider(name));
    assert.equal(entry.seconds, seconds, name);
    assert.equal(
      entry.reason,
      "too slow: finished in this time, left out to keep the legs near 850 s",
      name,
    );
    assert.doesNotMatch(entry.reason, /did not finish|over the 30 minutes/, name);
  }
  for (const [key, seconds] of stopped) {
    assert.equal(left.get(key).seconds, seconds, key);
    assert.match(left.get(key).reason, /did not finish/, key);
  }
});

test("the CI times comment says 1.0 to 1.5 times", () => {
  const comments = [...readFileSync(script, "utf8").matchAll(/^\/\/ (.+)$/gm)]
    .map((match) => match[1])
    .join(" ");
  assert.match(comments, /CI takes 1\.0 to 1\.5 times/);
  assert.doesNotMatch(comments, /twice/);
});

test("a file named only in a pull request job is not listed", async () => {
  const miriProblems = await exported("miriProblems");
  const real = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  // The list of rust-miri-full-rest only: the pull request job still names the file.
  const ci = real.replace(
    "--test chunk_exports --test doc_plain_exports",
    "--test doc_plain_exports",
  );
  assert.notEqual(ci, real, "the rest list moved");
  assert.match(ci, /--test chunk_exports /, "no pull request job names the file");
  const found = withRealTree(ci, (dir) => miriProblems(dir));
  assert.deepEqual(found, ["chunk_exports: in no Miri list and not left out"]);
});

test("the full run has overlap bulk and the unsafe sites of both features", async () => {
  const legs = legNames(await load());
  const { testsRun } = await load();
  for (const [name, file] of [
    ["3d", "physics3d_overlap_bulk"],
    ["2d", "unsafe_sites"],
    ["3d", "unsafe_sites"],
  ]) {
    const leg = legs.find((candidate) => candidate.name === name);
    const all = testsRun(sourceOf(file), { features: [leg.feature] });
    assert.ok(all.length > 0, `${file}: no test`);
    assert.deepEqual(
      leg.names.filter((found) => found.startsWith(`${file}::`)),
      all.map((test) => `${file}::${test}`),
      `leg ${name}: ${file}`,
    );
  }
});
