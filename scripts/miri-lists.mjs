#!/usr/bin/env node
// Miri legs for the test files that need a feature (#1811). Node built-ins only: the CI job installs
// no package.
//   node scripts/miri-lists.mjs --run <leg>
//   node scripts/miri-lists.mjs --table
// The counts read the `#[test]` written in the file of a target, not one of a `mod x;` file or one
// that a macro_rules makes.

import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const named = (prefix, names) => names.split(" ").map((name) => ({ file: `${prefix}${name}` }));
const leg = (name, feature, ...files) => ({ name, feature, files });
const TURN_3D = "a_turned_body_rests_on_a_one_way_platform_under_positive_gravity";
const HELD = "the_held_side_faces_against_the_sign_of_gravity_y";
const ISLAND = "an_island_sleeps_only_when_every_body_is_eligible";
const SHARED = "instance_state physics_common physics_unsync_callbacks unsafe_sites";
const COLLIDER = "physics3d_collider_results";
const CC_JOINT = "physics3d_cc_joint_results";
const CC_JOINT_LONG = "hostile_joint_inputs_never_make_a_body_state_non_finite";

// An entry with `tests` runs those tests only. The entry of a file without `tests` runs the rest,
// so a new test runs with no change here. Each leg stays under about 30 minutes in CI.
export const LEGS = [
  leg(
    "2d",
    "physics2d",
    ...named(
      "physics2d_",
      "body_node bulk_path collider_purge collider_remove dormant_body errors export_results float_probe gravity hierarchy_pose length_unit panic_results parent_move pose_ownership rapier_036 read_scratch removed_end world_layout",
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
    "2d-character",
    "physics2d",
    ...named("", "physics2d_character physics2d_character_platform physics2d_character_meet"),
    { file: "physics2d_character_pairs" },
    { file: "physics2d_character_push" },
  ),
  leg("2d-joint", "physics2d", { file: "physics2d_joint" }),
  // One scene only: the others are far too slow, and the seam code has no unsafe. 691 s on a Mac.
  leg("2d-tilemap-seam", "physics2d", {
    file: "physics2d_tilemap_seam",
    tests: ["only_chunk_seams_change_and_a_one_way_chunk_box_holds"],
  }),
  leg(
    "3d",
    "physics3d",
    ...named(
      "physics3d_",
      "body_node character_exact dormant_body errors export_results extended_tests navgrid_path overlap_bulk panic_results removed_end velocity_axes world_layout cc_joint_probe",
    ),
    ...named("", SHARED),
    { file: "physics3d_step_alloc", release: true },
  ),
  leg("3d-character", "physics3d", { file: "physics3d_character_meet" }),
  leg("3d-magnitude", "physics3d", { file: "physics3d_magnitude_probe" }),
  leg("3d-collider", "physics3d", { file: "physics3d_collider_probe" }),
  leg("3d-floats", "physics3d", ...named("physics3d_", "float_probe rapier_036")),
  leg("3d-island", "physics3d", { file: "physics3d_rapier_036", tests: [ISLAND] }),
  leg("3d-one-way-turned", "physics3d", { file: "one_way_3d", tests: [TURN_3D] }),
  leg("3d-one-way", "physics3d", { file: "one_way_3d" }),
  // About 850 s of Mac time per results leg: the long tests are named, the last leg takes the rest.
  leg("3d-collider-results-1", "physics3d", {
    file: COLLIDER,
    tests: [
      "a_missing_body_is_reported_before_a_registered_id",
      "rebuild_mesh_with_indices_not_a_multiple_of_three_keeps_the_old_collider",
      "bulk_spawn_with_a_duplicate_slot_in_the_batch_writes_nothing",
      "update_heightfield_accepted_replaces_the_old_collider",
    ],
  }),
  leg("3d-collider-results-2", "physics3d", {
    file: COLLIDER,
    tests: [
      "bulk_spawn_on_a_registered_slot_returns_body_already_exists_and_writes_nothing",
      "bvh_bad_magic_is_reported_before_a_version_mismatch",
      "remove_collider_not_found_leaves_the_world_unchanged",
      "mesh_positions_length_is_reported_before_the_indices_length",
      "bvh_with_an_index_outside_the_vertex_list_is_refused",
    ],
  }),
  leg("3d-collider-results", "physics3d", { file: COLLIDER }),
  leg("3d-cc-joint-results-long", "physics3d", {
    file: CC_JOINT,
    tests: [
      "add_character_controller_on_a_missing_body_returns_body_not_found",
      "move_on_a_controller_whose_body_was_removed_returns_body_not_found",
    ],
  }),
  leg("3d-cc-joint-results", "physics3d", { file: CC_JOINT }),
  leg("3d-joint-hostile", "physics3d", {
    file: "physics3d_cc_joint_probe",
    tests: [CC_JOINT_LONG],
  }),
  leg("3d-joint", "physics3d", { file: "physics3d_joint" }),
  leg("build-tools", "build-tools", { file: "build_tools_test" }),
];

// Too slow for a leg. Seconds: measured on a Mac under Miri. CI takes 1.0 to 1.5 times as long in 3D
// (run 51733709707).
const OVER = "over the 30 minutes of a leg in CI";
const STOPPED = "did not finish, stopped at this time";
const SLOW = "too slow: finished in this time, left out to keep the legs near 850 s";
/** One entry per name of `tests`, one name per line. */
const left = (file, seconds, reason, tests) =>
  tests
    .trim()
    .split(/\s+/)
    .map((test) => ({ file, test, seconds, reason }));

export const LEFT_OUT = [
  // Prints of hundreds of runs per test. stomp_on_a_walking_enemy_as_today alone, the shortest
  // natively, was stopped.
  { file: "physics2d_character_as_today", seconds: 900, reason: STOPPED },
  ...left(
    "physics2d_joint",
    180,
    SLOW,
    "limits_stop full_turn_is_free velocity_respects_max_force",
  ),
  ...left("physics2d_joint", 420, STOPPED, "position_reaches_and_stays no_accepted_number_panics"),
  // No unsafe in the character move, and no time of one test: 960 s had not run the whole file.
  ...left(
    "physics2d_character",
    960,
    "60-frame scenes, more than 16 minutes for the whole file, not finished, measured on a Mac",
    "step_climb slope_limit ground_snap rest_no_slide solid_only pixel_scale never_stuck",
  ),
  // Not timed one by one: the three tests with the fewest frames stay in the leg.
  ...left(
    "physics2d_character_platform",
    41,
    "not timed, more frames than carried_into_wall, which took this time on a Mac",
    `
      carried_sideways carried_up carried_down two_heroes_carried one_way_from_below
      one_way_from_side one_way_from_above one_way_turned one_way_moving jump_on_rising_platform`,
  ),
  ...left(
    "physics2d_character_push",
    1278,
    "door_listed took this time on a Mac, the others have more frames",
    "door_listed guide_loop with_gravity top_view thin_wall enemy_pushes",
  ),
  ...left("physics2d_character_meet", 600, "over 10 min", "ground"),
  ...left("physics2d_character_meet", 371, SLOW, "same_move"),
  ...left("physics2d_character_meet", 196, SLOW, "near"),
  ...left("physics3d_character_meet", 398, SLOW, "same_move"),
  ...left("physics3d_character_meet", 334, SLOW, "ground"),
  ...left("physics3d_character_meet", 194, SLOW, "near"),
  ...left("physics3d_character_meet", 414, SLOW, "behind"),
  ...left("physics3d_cc_joint_probe", 1850, OVER, "hostile_character_and_joint_inputs_never_panic"),
  ...left("one_way_3d", 1490, STOPPED, HELD),
  ...left(COLLIDER, 560, SLOW, "add_heightfield_collider_on_a_registered_id_is_refused"),
  ...left(COLLIDER, 494, SLOW, "convex_density_is_validated"),
  ...left(COLLIDER, 385, SLOW, "add_mesh_collider_on_a_registered_id_is_refused"),
  ...left(COLLIDER, 359, SLOW, "add_sphere_collider_on_a_registered_id_is_refused"),
  ...left(COLLIDER, 346, SLOW, "add_convex_collider_on_a_registered_id_is_refused"),
  ...left(COLLIDER, 345, SLOW, "add_compound_collider_with_a_repeated_id_inserts_nothing"),
  ...left(COLLIDER, 338, SLOW, "add_capsule_collider_on_a_registered_id_is_refused"),
  ...left(COLLIDER, 307, SLOW, "add_compound_collider_with_a_registered_id_inserts_nothing"),
  ...left(COLLIDER, 297, SLOW, "add_box_collider_on_a_registered_id_is_refused"),
  ...left(
    COLLIDER,
    2700,
    STOPPED,
    `
      sphere_and_capsule_sizes_are_validated
      offsets_are_validated_for_every_collider_export
      friction_and_restitution_are_validated_for_every_collider_export
      box_half_extents_are_validated`,
  ),
  ...left(
    COLLIDER,
    300,
    STOPPED,
    `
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
  ),
  ...left(
    CC_JOINT,
    300,
    STOPPED,
    `
      a_joint_with_both_ends_on_one_entity_keeps_body_states_finite
      add_joint_refuses_a_non_finite_value_and_consumes_nothing
      joint_operations_on_an_unknown_id_return_joint_not_found
      motor_position_refuses_a_non_finite_value_and_changes_nothing
      motor_velocity_refuses_a_non_finite_value_and_changes_nothing
      move_and_remove_on_a_slot_without_a_controller_return_not_found`,
  ),
  ...left(
    "physics3d_joint",
    1830,
    "the whole file, not each test, was stopped at this time on a Mac",
    `
      slider_velocity_follows_its_axis slider_reaches_its_target motor_respects_its_maximum
      speed_zero_holds_a_slider only_a_pushing_motor_wakes hinge_position_ends_as_before
      other_kinds_answer_as_before`,
  ),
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

// Comments, strings and chars are one token each, so their text is never read as code.
const TOKEN =
  /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[bc]?r(#*)"[\s\S]*?"\1|[bc]?"(?:\\[\s\S]|[^"\\])*"|b?'(?:\\.[^']*|[^'\\\n])'|[A-Za-z_]\w*|[\s\S]/g;

/** Reads the cfg predicate at `tokens[at]`: its value and the index after it. */
function predicate(tokens, at, build) {
  const word = tokens[at];
  if (tokens[at + 1] === "(") {
    const values = [];
    let next = at + 2;
    while (next < tokens.length && tokens[next] !== ")") {
      const [value, after] = predicate(tokens, next, build);
      values.push(value);
      next = tokens[after] === "," ? after + 1 : after;
    }
    if (word === "all") return [values.every(Boolean), next + 1];
    if (word === "any") return [values.some(Boolean), next + 1];
    if (word === "not") return [!values[0], next + 1];
  } else if (tokens[at + 1] === "=") {
    const value = tokens[at + 2].slice(1, -1);
    if (word === "feature") return [build.features.includes(value), at + 3];
    if (word === "target_arch") return [value === "x86_64", at + 3];
  } else if (Object.hasOwn(build.flags, word)) {
    return [build.flags[word], at + 1];
  }
  throw new Error(`unknown cfg predicate: ${word}`);
}

/** Whether the attributes of one item keep it in the build, and ignore it. No build keeps all. */
function read(attributes, build) {
  let kept = true;
  let ignored = false;
  for (const attribute of build ? attributes : []) {
    if (attribute[0] === "cfg") kept &&= predicate(attribute, 2, build)[0];
    if (attribute[0] === "ignore") ignored = true;
    if (attribute[0] !== "cfg_attr") continue;
    if (attribute.includes("cfg")) throw new Error(`cfg_attr adds a cfg: ${attribute.join("")}`);
    if (attribute.includes("ignore")) ignored ||= predicate(attribute, 2, build)[0];
  }
  return { kept, ignored };
}

/** Every `#[test]` of one source that the build keeps: `{ name: "module::fn", ignored }`. */
function listTests(source, build) {
  const tokens = [...source.matchAll(TOKEN)]
    .map((match) => match[0])
    .filter((token) => !/^(\s|\/\/|\/\*)/.test(token));
  const close = (open) => {
    let depth = 0;
    for (let at = open; at < tokens.length; at++) {
      if ("([{".includes(tokens[at])) depth++;
      else if (")]}".includes(tokens[at]) && --depth === 0) return at;
    }
    return tokens.length;
  };
  const tests = [];
  const scope = (from, end, path) => {
    let attributes = [];
    let at = from;
    while (at < end) {
      const token = tokens[at];
      const inner = tokens[at + 1] === "!";
      if (token === "#" && tokens[at + (inner ? 2 : 1)] === "[") {
        const open = at + (inner ? 2 : 1);
        const last = close(open);
        const attribute = tokens.slice(open + 1, last);
        if (!inner) attributes.push(attribute);
        // `#![cfg]` removes the rest of its module or file.
        else if (!read([attribute], build).kept) return;
        at = last + 1;
      } else if (token === "fn" && /^[A-Za-z_]/.test(tokens[at + 1])) {
        const { kept, ignored } = read(attributes, build);
        if (kept && attributes.some((attribute) => attribute.join("") === "test")) {
          tests.push({ name: [...path, tokens[at + 1]].join("::"), ignored });
        }
        let body = at + 2;
        while (body < end && tokens[body] !== "{" && tokens[body] !== ";") {
          body = "([".includes(tokens[body]) ? close(body) + 1 : body + 1;
        }
        at = tokens[body] === "{" ? close(body) + 1 : body + 1;
        attributes = [];
      } else if (token === "{") {
        // A module, or any other block: `proptest! { #[test] fn .. }` holds tests too.
        const last = close(at);
        const inside = tokens[at - 2] === "mod" ? [...path, tokens[at - 1]] : path;
        if (read(attributes, build).kept) scope(at + 1, last, inside);
        at = last + 1;
        attributes = [];
      } else {
        if (token === ";") attributes = [];
        at++;
      }
    }
  };
  scope(0, tokens.length, []);
  return tests;
}

/** The name filters of libtest: the arguments after `--`. */
function filters(args) {
  const names = [];
  const skips = [];
  let exact = false;
  for (let at = 0; at < args.length; at++) {
    if (args[at] === "--exact") exact = true;
    else if (args[at] === "--skip" && args[at + 1]) skips.push(args[++at]);
    else if (args[at].startsWith("-")) throw new Error(`unhandled flag: ${args[at]}`);
    else names.push(args[at]);
  }
  return { names, skips, exact };
}

/** The names of the tests one command executes in a file. `args`: what follows `--`. */
export function testsRun(source, { features = [], release = false, args = [] } = {}) {
  const build = {
    features: features.includes("build-tools") ? [...features, "physics3d"] : features,
    flags: { test: true, miri: true, debug_assertions: !release },
  };
  const { names, skips, exact } = filters(args);
  return listTests(source, build)
    .filter(({ name, ignored }) => {
      const hit = (filter) => (exact ? name === filter : name.includes(filter));
      return !ignored && (names.length === 0 || names.some(hit)) && !skips.some(hit);
    })
    .map(({ name }) => name);
}

/** The matrix entries of one job, or one empty entry. */
function matrixEntries(job) {
  const include = job.match(/^ {8}include:\n((?: {10,}.*\n)+)/m)?.[1];
  if (!include) return [{}];
  return include
    .split(/^ {10}- /m)
    .filter(Boolean)
    .map((entry) =>
      Object.fromEntries(
        [...entry.matchAll(/^ *([\w-]+): "?(.*?)"?$/gm)].map((match) => match.slice(1)),
      ),
    );
}

/** The gwen-core command of the words after `miri test`, or null for another package. */
function gwenCore(words) {
  const split = [...words, "--"].indexOf("--");
  const cargo = words.slice(0, split);
  const packages = cargo.filter((_, at) => cargo[at - 1] === "-p");
  if (packages.length === 0) throw new Error("miri test with no -p");
  if (!packages.includes("gwen-core")) return null;
  const values = { "-p": [], "--test": [], "--features": [] };
  const names = [];
  for (let at = 0; at < cargo.length; at++) {
    const word = cargo[at];
    if (Object.hasOwn(values, word)) values[word].push(...(cargo[++at] ?? "").split(","));
    else if (!word.startsWith("-")) names.push(word);
    else if (!/^--(lib|release|no-fail-fast)$/.test(word))
      throw new Error(`unhandled flag: ${word}`);
  }
  const files = values["--test"];
  const lib = cargo.includes("--lib");
  if (!lib && files.length === 0) throw new Error("gwen-core with no --lib and no --test");
  // A name before `--` filters every target of the command.
  if (names.length > 0 && files.length > 0) throw new Error(`name before --: ${names.join(" ")}`);
  const args = words.slice(split + 1);
  const after = filters(args);
  const all = lib && [...names, ...after.names, ...after.skips].length === 0;
  const release = cargo.includes("--release");
  return { lib: all, files, features: values["--features"], release, args };
}

/** Every `cargo miri test -p gwen-core` of ci.yml, one per matrix entry. */
function ciCommands(ci) {
  const commands = [];
  for (const block of ci.split("\njobs:\n")[1].split(/^(?= {2}[\w-]+:$)/m)) {
    const job = block.match(/^ {2}([\w-]+):/)?.[1];
    const full = /^ {4}if: needs\.changes\.outputs\.miri_full == 'true'$/m.test(block);
    for (const line of block.split("\n")) {
      if (line.trim().startsWith("#") || !line.includes("miri test")) continue;
      // A form this reader does not know must not pass unread.
      const text = line.match(
        /^\s*(?:- )?run: cargo (?:\+(?:\$\{\{ env\.\w+ \}\}|\S+) )?miri test (.+)$/,
      )?.[1];
      if (!text) throw new Error(`${job}: miri command not read: ${line.trim()}`);
      for (const entry of matrixEntries(block)) {
        const resolved = text
          .replace(/\$\{\{ matrix\.([\w-]+) \}\}/g, (all, key) => entry[key] ?? all)
          .trim();
        const left = resolved.match(/\$\{\{.*?\}\}/)?.[0];
        if (left) throw new Error(`${job}: ${left} is not resolved`);
        const words = resolved.split(/\s+/);
        const odd = words.find((word) => !/^[\w:,.-]+$/.test(word));
        if (odd) throw new Error(`${job}: miri command not read, word ${odd}`);
        const command = gwenCore(words);
        if (command) commands.push({ job, full, ...command });
      }
    }
  }
  return commands;
}

/** The test files of a tree, the ci.yml commands, and one run per file of each command and leg. */
function collect(root, legs, leftOut) {
  const folder = join(root, "crates/gwen-core/tests");
  const sources = new Map(
    readdirSync(folder)
      .filter((file) => file.endsWith(".rs"))
      .map((file) => [file.slice(0, -3), readFileSync(join(folder, file), "utf8")]),
  );
  const commands = ciCommands(readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"));
  const runs = [
    ...commands.flatMap(({ job, full, files, features, release, args }) =>
      files.map((file) => ({ file, full, features, release, args, where: job, job })),
    ),
    ...legs.flatMap(({ name }) =>
      legRuns(name, legs, leftOut).map(({ feature, ...run }) => ({
        ...run,
        full: true,
        features: [feature],
        where: `leg ${name}`,
        job: `rust-miri-physics-files ${name}`,
      })),
    ),
  ];
  return { sources, commands, runs };
}

/** What is wrong with the Miri lists of a tree. Empty: the full run has every file, no name is stale. */
export function miriProblems(root = ROOT, { legs = LEGS, leftOut = LEFT_OUT } = {}) {
  const { sources, commands, runs } = collect(root, legs, leftOut);
  const problems = [];
  for (const run of runs) {
    if (!sources.has(run.file)) problems.push(`${run.where}: no file ${run.file}.rs`);
    else if (testsRun(sources.get(run.file), run).length === 0) {
      problems.push(`${run.where}: ${run.file} runs 0 tests`);
    }
  }
  for (const file of sources.keys()) {
    // A pull request job runs only a part of some files: it does not count.
    if (runs.some((run) => run.full && run.file === file)) continue;
    if (leftOut.some((entry) => entry.file === file && !entry.test)) continue;
    problems.push(`${file}: in no Miri list and not left out`);
  }
  if (!commands.some((command) => command.full && command.lib)) {
    problems.push("no full Miri shard runs --lib");
  }
  for (const { name, feature, files } of legs) {
    for (const { file, tests = [], release } of files) {
      if (!sources.has(file)) continue;
      const known = testsRun(sources.get(file), { features: [feature], release });
      for (const test of tests.filter((wanted) => !known.includes(wanted))) {
        problems.push(`leg ${name}: no test ${file}::${test}`);
      }
    }
  }
  for (const { file, test } of leftOut) {
    if (!sources.has(file)) problems.push(`left out: no file ${file}.rs`);
    else if (test && !listTests(sources.get(file)).some(({ name }) => name === test)) {
      problems.push(`left out: no test ${file}::${test}`);
    }
  }
  return problems;
}

/** One markdown row per file and job: the feature the file needs and the tests it runs there. */
export function miriTable(root = ROOT, { legs = LEGS, leftOut = LEFT_OUT } = {}) {
  const { sources, runs } = collect(root, legs, leftOut);
  const need = (file) => {
    const has = (features) => testsRun(sources.get(file), { features, release: true }).length > 0;
    if (has([])) return "none";
    return ["physics2d", "physics3d"].filter((f) => has([f])).join(" or ") || "build-tools";
  };
  const rows = new Map();
  for (const run of runs) {
    const row = `| ${run.file} | ${need(run.file)} | ${run.job} |`;
    rows.set(row, (rows.get(row) ?? 0) + testsRun(sources.get(run.file), run).length);
  }
  return [
    "| File | Feature needed | Job | Tests run |",
    "| --- | --- | --- | --- |",
    ...[...rows].sort().map(([row, count]) => `${row} ${count} |`),
  ].join("\n");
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
  if (flag === "--table") console.log(miriTable());
  else if (flag === "--run") process.exitCode = await runLeg(name);
  else throw new Error("usage: miri-lists.mjs --run <leg> | --table");
}
