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
    ...commands.flatMap(({ job, files, features, release, args }) =>
      files.map((file) => ({ file, features, release, args, where: job, job })),
    ),
    ...legs.flatMap(({ name }) =>
      legRuns(name, legs, leftOut).map(({ feature, ...run }) => ({
        ...run,
        features: [feature],
        where: `leg ${name}`,
        job: `rust-miri-physics-files ${name}`,
      })),
    ),
  ];
  return { sources, commands, runs };
}

/** What is wrong with the Miri lists of a tree. Empty: every test file runs, and no name is stale. */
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
    if (runs.some((run) => run.file === file)) continue;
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
