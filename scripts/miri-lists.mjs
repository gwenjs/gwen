#!/usr/bin/env node
// Miri legs for the test files that need a feature (#1811). Node built-ins only: the CI job installs
// no package.
//   node scripts/miri-lists.mjs --run <leg>

import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const named = (prefix, names) => names.split(" ").map((name) => ({ file: `${prefix}${name}` }));
const leg = (name, feature, ...files) => ({ name, feature, files });
const TURN_3D = "a_turned_body_rests_on_a_one_way_platform_under_positive_gravity";
const HELD = "the_held_side_faces_against_the_sign_of_gravity_y";
const ISLAND = "an_island_sleeps_only_when_every_body_is_eligible";
const SHARED = "instance_state physics_common physics_unsync_callbacks";

// An entry with `tests` runs those tests only. The entry of a file without `tests` runs the rest,
// so a new test runs with no change here. Each leg stays under about 30 minutes in CI.
export const LEGS = [
  leg(
    "2d",
    "physics2d",
    ...named(
      "physics2d_",
      "body_node bulk_path collider_purge collider_remove dormant_body errors export_results float_probe hierarchy_pose length_unit panic_results parent_move pose_ownership rapier_036 read_scratch removed_end world_layout",
    ),
    ...named("", `deterministic_maps ${SHARED}`),
    // Its one test is ignored while debug_assertions is on. The 3D file is the same.
    { file: "physics_step_alloc", release: true },
  ),
  leg("2d-one-way-long", "physics2d", {
    file: "physics2d_one_way",
    tests: ["a_turned_platform_holds_on_its_own_upper_side", HELD],
  }),
  leg("2d-one-way", "physics2d", { file: "physics2d_one_way" }),
  leg(
    "3d",
    "physics3d",
    ...named(
      "physics3d_",
      "body_node dormant_body errors export_results extended_tests navgrid_path panic_results removed_end world_layout cc_joint_probe",
    ),
    ...named("", SHARED),
    { file: "physics3d_step_alloc", release: true },
  ),
  leg("3d-magnitude", "physics3d", { file: "physics3d_magnitude_probe" }),
  leg("3d-collider", "physics3d", { file: "physics3d_collider_probe" }),
  leg("3d-floats", "physics3d", ...named("physics3d_", "float_probe rapier_036")),
  leg("3d-island", "physics3d", { file: "physics3d_rapier_036", tests: [ISLAND] }),
  leg("3d-one-way-turned", "physics3d", { file: "one_way_3d", tests: [TURN_3D] }),
  leg("3d-one-way", "physics3d", { file: "one_way_3d" }),
  leg("build-tools", "build-tools", { file: "build_tools_test" }),
];

// Too slow for a leg. Seconds: measured on a Mac under Miri. CI takes about twice as long in 3D.
const OVER = "over the 30 minutes of a leg in CI";
const STOPPED = "did not finish, stopped at this time";
export const LEFT_OUT = [
  {
    file: "physics3d_cc_joint_probe",
    test: "hostile_character_and_joint_inputs_never_panic",
    seconds: 1850,
    reason: OVER,
  },
  {
    file: "physics3d_cc_joint_probe",
    test: "hostile_joint_inputs_never_make_a_body_state_non_finite",
    seconds: 1225,
    reason: OVER,
  },
  { file: "one_way_3d", test: HELD, seconds: 1490, reason: STOPPED },
  { file: "physics3d_cc_joint_results", seconds: 5400, reason: STOPPED },
  { file: "physics3d_collider_results", seconds: 5400, reason: STOPPED },
];

/** The cargo targets of one leg: the feature, `--release` and the name filters of each file. */
export function legRuns(name, legs = LEGS, leftOut = LEFT_OUT) {
  const found = legs.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`unknown leg: ${name}`);
  return found.files.map(({ file, tests, release = false }) => {
    const elsewhere = [
      ...legs
        .filter((other) => other.feature === found.feature)
        .flatMap((other) => other.files)
        .filter((entry) => entry.file === file)
        .flatMap((entry) => entry.tests ?? []),
      ...leftOut.filter((entry) => entry.file === file && entry.test).map((entry) => entry.test),
    ];
    // --exact: `--skip name` alone also skips every test whose name contains it.
    let args = [];
    if (tests) args = ["--exact", ...tests];
    else if (elsewhere.length > 0)
      args = ["--exact", ...elsewhere.flatMap((test) => ["--skip", test])];
    return { file, feature: found.feature, release, args };
  });
}

/** Runs cargo, copies its output as it comes and returns it with the exit status. */
function cargo(args) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn("cargo", args, { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] });
    child.stdout.on("data", (chunk) => {
      out += chunk;
      process.stdout.write(chunk);
    });
    // A cargo that cannot start, or that a signal kills, is a failure too.
    child.on("error", (error) => resolve({ status: error.message, out }));
    child.on("close", (status, signal) => resolve({ status: status ?? signal, out }));
  });
}

/** Runs every file of a leg, also after a failure. Returns the exit code. */
async function runLeg(name) {
  let code = 0;
  for (const { file, feature, release, args } of legRuns(name)) {
    const start = Date.now();
    const command = `+${process.env.MIRI_TOOLCHAIN} miri test -p gwen-core --features ${feature}`;
    const flags = release ? ["--release"] : [];
    const filters = args.length > 0 ? ["--", ...args] : [];
    const { status, out } = await cargo([
      ...command.split(" "),
      ...flags,
      "--test",
      file,
      ...filters,
    ]);
    // Executed tests: an ignored test is not one.
    const executed = [...out.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed;/gm)].reduce(
      (sum, [, passed, failed]) => sum + Number(passed) + Number(failed),
      0,
    );
    const seconds = Math.round((Date.now() - start) / 1000);
    console.log(`miri-lists: ${file}: ${executed} tests, ${seconds} s`);
    if (status !== 0 || executed === 0) {
      console.error(`miri-lists: ${file} ${status !== 0 ? `failed (${status})` : "ran 0 tests"}`);
      code = 1;
    }
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag, name] = process.argv.slice(2);
  if (flag !== "--run") throw new Error("usage: miri-lists.mjs --run <leg>");
  process.exitCode = await runLeg(name);
}
