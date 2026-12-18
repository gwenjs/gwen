import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, "fixtures");
const judge = join(here, "judge.mjs");
const live = new Set();

const SHARED_CHECKS = [
  "vm_per_instance_le_10_1_gib",
  "ceiling_error_is_typed_range_error",
  "ulimit_16_32_64_formula_pm1",
  "room_cost_le_2ms_1mib_light",
  "room_cost_le_2ms_1mib_physics2d",
  "room_cost_le_2ms_1mib_physics3d",
  "determinism_equal_modes",
  "dropped_3000_rooms_reclaimed_under_64gib",
  "notrap_with_limit_exit_134_recorded",
  "auto_fallback_at_ulimit",
];

/**
 * @param {string} pass
 * @param {string} [overlay]
 */
function stage(pass, overlay) {
  const dir = mkdtempSync(join(tmpdir(), "wasm-capacity-"));
  live.add(dir);
  cpSync(join(fixtures, pass), dir, { recursive: true });
  if (overlay) cpSync(join(fixtures, overlay), dir, { recursive: true });
  return dir;
}

/** @param {string} dir */
function release(dir) {
  rmSync(dir, { recursive: true, force: true });
  live.delete(dir);
}

afterEach(() => {
  for (const dir of live) release(dir);
});

/** @param {string} dir */
function run(dir) {
  const result = spawnSync(process.execPath, [judge, dir], { encoding: "utf8" });
  /** @type {{ arch?: string, metrics?: Record<string, unknown>, checks?: Record<string, { ok?: boolean, measured?: unknown, threshold?: unknown }> } | null} */
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    json = null;
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, json };
}

/**
 * @param {{ checks?: Record<string, { ok?: boolean }> } | null} json
 */
function failedNames(json) {
  return Object.entries(json?.checks ?? {})
    .filter(([, check]) => check?.ok !== true)
    .map(([name]) => name);
}

/**
 * @param {string} arch
 */
function expectedNames(arch) {
  return [...SHARED_CHECKS, `${arch}_ceiling_ge_12000`].sort();
}

/**
 * @param {string} dir
 * @param {string} arch
 */
function assertPass(dir, arch) {
  const result = run(dir);
  assert.equal(result.json?.checks?.vm_per_instance_le_10_1_gib?.ok, true);
  assert.equal(result.json?.checks?.[`${arch}_ceiling_ge_12000`]?.ok, true);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(Object.keys(result.json?.checks ?? {}).sort(), expectedNames(arch));
  assert.deepEqual(failedNames(result.json), []);
  return result;
}

/**
 * @param {string} dir
 * @param {string} name
 * @param {string} arch
 */
function assertFailedOnly(dir, name, arch) {
  const result = run(dir);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.json, result.stderr);
  assert.equal(result.json.checks?.[name]?.ok, false);
  assert.deepEqual(Object.keys(result.json.checks ?? {}).sort(), expectedNames(arch));
  assert.deepEqual(failedNames(result.json), [name]);
  return result;
}

/**
 * @param {string} dir
 * @param {string} file
 * @param {(json: Record<string, unknown>) => void} edit
 */
function patchOut(dir, file, edit) {
  const path = join(dir, file);
  const line = readFileSync(path, "utf8").trim().split("\n").pop() ?? "";
  const json = JSON.parse(line);
  edit(json);
  writeFileSync(path, `${JSON.stringify(json)}\n`);
  return json;
}

/**
 * @param {string} dir
 * @param {"physics2d" | "physics3d"} mode
 * @param {"all_equal" | "moved"} field
 */
function setDetFlag(dir, mode, field) {
  patchOut(dir, "det.out", (json) => {
    const block = json[mode];
    if (!block || typeof block !== "object" || Array.isArray(block)) {
      throw new Error(`missing ${mode}`);
    }
    Object.assign(block, { [field]: false });
  });
}

test("a passing results dir exits 0", () => {
  for (const arch of ["x64", "arm64"]) {
    const dir = stage(`pass-${arch}`);
    try {
      const result = assertPass(dir, arch);
      assert.equal(result.json?.arch, arch);
      assert.equal(result.json?.metrics && result.json.metrics["unlimited"]?.failed_at, 24147);
    } finally {
      release(dir);
    }
  }
});

test("x64 ceiling 11000 exits 1 and names x64_ceiling_ge_12000", () => {
  const dir = stage("pass-x64", "x64-ceiling-11000");
  try {
    const result = assertFailedOnly(dir, "x64_ceiling_ge_12000", "x64");
    assert.equal(result.json?.checks?.x64_ceiling_ge_12000?.measured, 11000);
    assert.equal(result.json?.checks?.x64_ceiling_ge_12000?.threshold, 12000);
  } finally {
    release(dir);
  }
});

test("x64 ceiling exactly 12000 exits 0", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "unl-default.out", (json) => {
      json.failed_at = 12000;
      json.held = 11999;
    });
    const result = assertPass(dir, "x64");
    assert.equal(result.json?.checks?.x64_ceiling_ge_12000?.measured, 12000);
    assert.equal(result.json?.checks?.x64_ceiling_ge_12000?.threshold, 12000);
  } finally {
    release(dir);
  }
});

test("vm per instance exactly 10.1 exits 0", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "unl-default.out", (json) => {
      json.vm_per_inst_gib_avg = 10.1;
    });
    const result = assertPass(dir, "x64");
    assert.equal(result.json?.checks?.vm_per_instance_le_10_1_gib?.measured, 10.1);
  } finally {
    release(dir);
  }
});

test("vm per instance above 10.1 exits 1 and names vm_per_instance_le_10_1_gib", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "unl-default.out", (json) => {
      json.vm_per_inst_gib_avg = 10.11;
    });
    const result = assertFailedOnly(dir, "vm_per_instance_le_10_1_gib", "x64");
    assert.equal(result.json?.checks?.vm_per_instance_le_10_1_gib?.measured, 10.11);
    assert.equal(result.json?.checks?.vm_per_instance_le_10_1_gib?.threshold, 10.1);
  } finally {
    release(dir);
  }
});

test("room cost exactly 2.0 ms and 1.0 MiB exits 0", () => {
  const dir = stage("pass-x64");
  try {
    for (const variant of ["light", "physics2d", "physics3d"]) {
      patchOut(dir, `start-${variant}.out`, (json) => {
        json.ms_per_room = 2.0;
        json.rss_per_room_mib = 1.0;
      });
    }
    const result = assertPass(dir, "x64");
    assert.equal(result.json?.checks?.room_cost_le_2ms_1mib_light?.ok, true);
  } finally {
    release(dir);
  }
});

test("room cost above 2.0 ms exits 1 and names room_cost_le_2ms_1mib_light", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "start-light.out", (json) => {
      json.ms_per_room = 2.01;
    });
    assertFailedOnly(dir, "room_cost_le_2ms_1mib_light", "x64");
  } finally {
    release(dir);
  }
});

/**
 * @param {string} dir
 * @param {unknown} samples
 * @param {number} stale
 */
function setSamples(dir, samples, stale) {
  patchOut(dir, "start-physics3d.out", (json) => {
    json.ms_samples = samples;
    json.ms_per_room = stale;
  });
}

test("room cost judges the minimum of ms_samples, one noisy sample passes", () => {
  const dir = stage("pass-x64");
  try {
    setSamples(dir, [2.4, 0.4, 0.4, 0.4, 0.4], 2.4);
    const result = assertPass(dir, "x64");
    assert.equal(result.json?.checks?.room_cost_le_2ms_1mib_physics3d?.measured?.ms_per_room, 0.4);
  } finally {
    release(dir);
  }
});

test("room cost fails when every ms_sample is over 2.0 ms despite a low ms_per_room", () => {
  const dir = stage("pass-x64");
  try {
    setSamples(dir, [2.3, 2.4, 2.5, 2.6, 2.4], 0.5);
    const result = assertFailedOnly(dir, "room_cost_le_2ms_1mib_physics3d", "x64");
    assert.equal(result.json?.checks?.room_cost_le_2ms_1mib_physics3d?.measured?.ms_per_room, 2.3);
  } finally {
    release(dir);
  }
});

test("room cost ms_samples minimum 2.0 passes", () => {
  const dir = stage("pass-x64");
  try {
    setSamples(dir, [2.0, 2.2, 2.3, 2.4, 2.5], 2.4);
    const result = assertPass(dir, "x64");
    assert.equal(result.json?.checks?.room_cost_le_2ms_1mib_physics3d?.measured?.ms_per_room, 2.0);
  } finally {
    release(dir);
  }
});

test("room cost ms_samples minimum 2.01 fails", () => {
  const dir = stage("pass-x64");
  try {
    setSamples(dir, [2.01, 2.2, 2.3, 2.4, 2.5], 0.5);
    const result = assertFailedOnly(dir, "room_cost_le_2ms_1mib_physics3d", "x64");
    assert.equal(result.json?.checks?.room_cost_le_2ms_1mib_physics3d?.measured?.ms_per_room, 2.01);
  } finally {
    release(dir);
  }
});

test("room cost fails on empty or invalid ms_samples", () => {
  // patchOut writes JSON, so a NaN sample becomes null.
  for (const samples of [[], "abc", [0.4, "x"], [0.4, null]]) {
    const dir = stage("pass-x64");
    try {
      setSamples(dir, samples, 0.5);
      const result = assertFailedOnly(dir, "room_cost_le_2ms_1mib_physics3d", "x64");
      assert.equal(
        result.json?.checks?.room_cost_le_2ms_1mib_physics3d?.measured?.ms_per_room,
        null,
        JSON.stringify(samples),
      );
    } finally {
      release(dir);
    }
  }
});

test("room cost above 1.0 MiB exits 1 and names room_cost_le_2ms_1mib_light", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "start-light.out", (json) => {
      json.rss_per_room_mib = 1.01;
    });
    assertFailedOnly(dir, "room_cost_le_2ms_1mib_light", "x64");
  } finally {
    release(dir);
  }
});

const ROOM_CHECK = "room_cost_le_2ms_1mib_physics3d";

/**
 * @param {string} dir
 * @param {unknown} ms
 * @param {unknown} ref
 * @param {number} [rss]
 */
function setRatioRow(dir, ms, ref, rss = 0.59) {
  patchOut(dir, "start-physics3d.out", (json) => {
    json.ms_samples = ms;
    json.ms_per_room = 0.5;
    json.ref_samples = ref;
    json.rss_per_room_mib = rss;
  });
}

test("room cost passes when rooms and reference are slow by the same factor", () => {
  const dir = stage("pass-x64");
  try {
    setRatioRow(dir, [1.5, 1.5, 1.5, 1.5, 1.5], [6, 6, 6, 6, 6]);
    const result = assertPass(dir, "x64");
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio, 0.25);
  } finally {
    release(dir);
  }
});

test("room cost fails with slow rooms and a normal reference and names room_cost_le_2ms_1mib_physics3d", () => {
  const dir = stage("pass-x64");
  try {
    setRatioRow(dir, [6, 9, 7, 8, 12], [1, 2, 1, 1, 1]);
    const result = assertFailedOnly(dir, ROOM_CHECK, "x64");
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio, 4.5);
  } finally {
    release(dir);
  }
});

test("room ratio 0.25 passes and 0.26 fails", () => {
  const at = stage("pass-x64");
  try {
    setRatioRow(at, [0.25, 9, 9, 9, 9], [1, 1, 1, 1, 1]);
    const result = assertPass(at, "x64");
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio, 0.25);
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.threshold?.room_ratio, 0.25);
  } finally {
    release(at);
  }
  const above = stage("pass-x64");
  try {
    setRatioRow(above, [0.26, 9, 9, 9, 9], [1, 1, 1, 1, 1]);
    const result = assertFailedOnly(above, ROOM_CHECK, "x64");
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio, 0.26);
  } finally {
    release(above);
  }
});

test("room cost fails with a 2.3 ms room over a 7.7 ms reference and names room_cost_le_2ms_1mib_physics3d", () => {
  const dir = stage("pass-x64");
  try {
    setRatioRow(dir, [2.3, 2.3, 2.3, 2.3, 2.3], [7.7, 7.7, 7.7, 7.7, 7.7]);
    const result = assertFailedOnly(dir, ROOM_CHECK, "x64");
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio, 2.3 / 7.7);
  } finally {
    release(dir);
  }
});

test("room ratio at the threshold passes and just above fails", () => {
  const probe = stage("pass-x64");
  let threshold = null;
  try {
    setRatioRow(probe, [1, 1, 1, 1, 1], [1, 1, 1, 1, 1]);
    threshold = run(probe).json?.checks?.[ROOM_CHECK]?.threshold?.room_ratio ?? null;
  } finally {
    release(probe);
  }
  assert.equal(typeof threshold, "number", "threshold.room_ratio must be a number");
  const at = stage("pass-x64");
  try {
    setRatioRow(at, [threshold, 9, 9, 9, 9], [1, 1, 1, 1, 1]);
    const result = assertPass(at, "x64");
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio, threshold);
  } finally {
    release(at);
  }
  const above = stage("pass-x64");
  try {
    setRatioRow(above, [threshold + 0.01, 9, 9, 9, 9], [1, 1, 1, 1, 1]);
    const result = assertFailedOnly(above, ROOM_CHECK, "x64");
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio, threshold + 0.01);
  } finally {
    release(above);
  }
});

test("room cost fails on empty, zero, negative, null, string or mismatched ref_samples", () => {
  const bad = [
    [],
    [0, 1, 1, 1, 1],
    [1, 1, 1, 1, -1],
    [1, 1, null, 1, 1],
    [1, "x", 1, 1, 1],
    "abc",
    null,
    [1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1],
  ];
  for (const ref of bad) {
    const dir = stage("pass-x64");
    try {
      setRatioRow(dir, [0.5, 0.5, 0.5, 0.5, 0.5], ref);
      const result = assertFailedOnly(dir, ROOM_CHECK, "x64");
      assert.equal(
        result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio,
        null,
        JSON.stringify(ref),
      );
    } finally {
      release(dir);
    }
  }
});

test("room cost rss 1.0 passes and 1.01 fails on the ratio branch", () => {
  const pass = stage("pass-x64");
  try {
    setRatioRow(pass, [1.5, 1.5, 1.5, 1.5, 1.5], [6, 6, 6, 6, 6], 1.0);
    assertPass(pass, "x64");
  } finally {
    release(pass);
  }
  const fail = stage("pass-x64");
  try {
    setRatioRow(fail, [1.5, 1.5, 1.5, 1.5, 1.5], [6, 6, 6, 6, 6], 1.01);
    const result = assertFailedOnly(fail, ROOM_CHECK, "x64");
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.measured?.room_ratio, 0.25);
    assert.equal(result.json?.checks?.[ROOM_CHECK]?.threshold?.rss_per_room_mib, 1.0);
  } finally {
    release(fail);
  }
});

test("ulimit failed_at one off the formula exits 0", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "ul16-default.out", (json) => {
      const base = Number(json.base_vm_gib);
      const expect = Math.floor((16 - base) / 10) + 1;
      json.failed_at = expect + 1;
    });
    assertPass(dir, "x64");
  } finally {
    release(dir);
  }
});

test("notrap exit codes other than 134 stay ok when recorded", () => {
  const dir = stage("pass-x64");
  try {
    for (const limit of [16, 32, 64]) writeFileSync(join(dir, `ul${limit}-notrap.code`), "139\n");
    const result = assertPass(dir, "x64");
    assert.deepEqual(result.json?.checks?.notrap_with_limit_exit_134_recorded?.measured, {
      16: 139,
      32: 139,
      64: 139,
    });
  } finally {
    release(dir);
  }
});

test("a missing results file fails its check instead of crashing", () => {
  const dir = stage("pass-x64");
  try {
    rmSync(join(dir, "leak64.out"));
    const result = assertFailedOnly(dir, "dropped_3000_rooms_reclaimed_under_64gib", "x64");
    assert.equal(result.json?.checks?.dropped_3000_rooms_reclaimed_under_64gib?.measured, null);
  } finally {
    release(dir);
  }
});

test("vm_per_instance_le_10_1_gib failing fixture exits 1 and names vm_per_instance_le_10_1_gib", () => {
  const dir = stage("pass-x64", "vm_per_instance_le_10_1_gib");
  try {
    assertFailedOnly(dir, "vm_per_instance_le_10_1_gib", "x64");
  } finally {
    release(dir);
  }
});

test("arm64_ceiling_ge_12000 failing fixture exits 1 and names arm64_ceiling_ge_12000", () => {
  const dir = stage("pass-arm64", "arm64_ceiling_ge_12000");
  try {
    const result = assertFailedOnly(dir, "arm64_ceiling_ge_12000", "arm64");
    assert.equal(result.json?.checks?.arm64_ceiling_ge_12000?.measured, 11000);
    assert.equal(result.json?.checks?.arm64_ceiling_ge_12000?.threshold, 12000);
  } finally {
    release(dir);
  }
});

test("ceiling_error_is_typed_range_error failing fixture exits 1 and names ceiling_error_is_typed_range_error", () => {
  const dir = stage("pass-x64", "ceiling_error_is_typed_range_error");
  try {
    assertFailedOnly(dir, "ceiling_error_is_typed_range_error", "x64");
  } finally {
    release(dir);
  }
});

test("ulimit_16_32_64_formula_pm1 failing fixture exits 1 and names ulimit_16_32_64_formula_pm1", () => {
  const dir = stage("pass-x64", "ulimit_16_32_64_formula_pm1");
  try {
    assertFailedOnly(dir, "ulimit_16_32_64_formula_pm1", "x64");
  } finally {
    release(dir);
  }
});

test("room_cost_le_2ms_1mib_light failing fixture exits 1 and names room_cost_le_2ms_1mib_light", () => {
  const dir = stage("pass-x64", "room_cost_le_2ms_1mib_light");
  try {
    assertFailedOnly(dir, "room_cost_le_2ms_1mib_light", "x64");
  } finally {
    release(dir);
  }
});

test("room_cost_le_2ms_1mib_physics2d failing fixture exits 1 and names room_cost_le_2ms_1mib_physics2d", () => {
  const dir = stage("pass-x64", "room_cost_le_2ms_1mib_physics2d");
  try {
    assertFailedOnly(dir, "room_cost_le_2ms_1mib_physics2d", "x64");
  } finally {
    release(dir);
  }
});

test("room_cost_le_2ms_1mib_physics3d failing fixture exits 1 and names room_cost_le_2ms_1mib_physics3d", () => {
  const dir = stage("pass-x64", "room_cost_le_2ms_1mib_physics3d");
  try {
    assertFailedOnly(dir, "room_cost_le_2ms_1mib_physics3d", "x64");
  } finally {
    release(dir);
  }
});

test("determinism_equal_modes failing fixture exits 1 and names determinism_equal_modes", () => {
  const dir = stage("pass-x64", "determinism_equal_modes");
  try {
    assertFailedOnly(dir, "determinism_equal_modes", "x64");
  } finally {
    release(dir);
  }
});

test("dropped_3000_rooms_reclaimed_under_64gib failing fixture exits 1 and names dropped_3000_rooms_reclaimed_under_64gib", () => {
  const dir = stage("pass-x64", "dropped_3000_rooms_reclaimed_under_64gib");
  try {
    assertFailedOnly(dir, "dropped_3000_rooms_reclaimed_under_64gib", "x64");
  } finally {
    release(dir);
  }
});

test("notrap_with_limit_exit_134_recorded failing fixture exits 1 and names notrap_with_limit_exit_134_recorded", () => {
  const dir = stage("pass-x64", "notrap_with_limit_exit_134_recorded");
  try {
    assertFailedOnly(dir, "notrap_with_limit_exit_134_recorded", "x64");
  } finally {
    release(dir);
  }
});

test("ceiling process exit code other than 0 exits 1 and names ceiling_error_is_typed_range_error", () => {
  const dir = stage("pass-x64");
  try {
    writeFileSync(join(dir, "unl-default.code"), "134\n");
    assertFailedOnly(dir, "ceiling_error_is_typed_range_error", "x64");
  } finally {
    release(dir);
  }
});

test("ul32 non-typed error exits 1 and names ulimit_16_32_64_formula_pm1", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "ul32-default.out", (json) => {
      json.error = "Error: not a typed RangeError";
    });
    assertFailedOnly(dir, "ulimit_16_32_64_formula_pm1", "x64");
  } finally {
    release(dir);
  }
});

test("missing base_vm_gib exits 1 and names ulimit_16_32_64_formula_pm1", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "ul32-default.out", (json) => {
      delete json.base_vm_gib;
    });
    assertFailedOnly(dir, "ulimit_16_32_64_formula_pm1", "x64");
  } finally {
    release(dir);
  }
});

test("physics3d all_equal false exits 1 and names determinism_equal_modes", () => {
  const dir = stage("pass-x64");
  try {
    setDetFlag(dir, "physics3d", "all_equal");
    assertFailedOnly(dir, "determinism_equal_modes", "x64");
  } finally {
    release(dir);
  }
});

test("physics2d moved false exits 1 and names determinism_equal_modes", () => {
  const dir = stage("pass-x64");
  try {
    setDetFlag(dir, "physics2d", "moved");
    assertFailedOnly(dir, "determinism_equal_modes", "x64");
  } finally {
    release(dir);
  }
});

test("physics3d moved false exits 1 and names determinism_equal_modes", () => {
  const dir = stage("pass-x64");
  try {
    setDetFlag(dir, "physics3d", "moved");
    assertFailedOnly(dir, "determinism_equal_modes", "x64");
  } finally {
    release(dir);
  }
});

test("arch other than x64 or arm64 exits 1", () => {
  const dir = stage("pass-x64");
  try {
    writeFileSync(join(dir, "arch.txt"), "ia32\n");
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.json, null);
    assert.match(result.stderr, /ia32/);
    assert.match(result.stderr, /x64/);
    assert.match(result.stderr, /arm64/);
  } finally {
    release(dir);
  }
});

test("empty arch.txt exits 1", () => {
  const dir = stage("pass-x64");
  try {
    writeFileSync(join(dir, "arch.txt"), "\n");
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.json, null);
  } finally {
    release(dir);
  }
});

test("missing arch.txt uses process.arch", () => {
  const dir = stage("pass-x64");
  try {
    rmSync(join(dir, "arch.txt"));
    const result = assertPass(dir, process.arch);
    assert.equal(result.json?.arch, process.arch);
  } finally {
    release(dir);
  }
});

test("auto_fallback_under_ulimit failing fixture exits 1", () => {
  const dir = stage("pass-x64", "auto_fallback_at_ulimit");
  try {
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.json, result.stderr);
    assert.deepEqual(failedNames(result.json), ["auto_fallback_at_ulimit"]);
    const row = result.json.checks?.auto_fallback_at_ulimit;
    const measured = row?.measured;
    const rejectedAt =
      typeof measured === "object" && measured !== null && "rejected_at" in measured
        ? measured.rejected_at
        : undefined;
    assert.equal(rejectedAt, 7);
    const ul64 = JSON.parse(readFileSync(join(dir, "ul64-default.out"), "utf8"));
    const threshold = row?.threshold;
    const fallbackAt =
      typeof threshold === "object" && threshold !== null && "fallback_at" in threshold
        ? threshold.fallback_at
        : undefined;
    assert.equal(fallbackAt, ul64.failed_at);
  } finally {
    release(dir);
  }
});

test("a missing auto.out fails its check instead of crashing", () => {
  const dir = stage("pass-x64");
  try {
    rmSync(join(dir, "auto.out"), { force: true });
    const result = run(dir);
    assert.ok(result.json, result.stderr);
    assert.equal(result.json.checks?.auto_fallback_at_ulimit?.ok, false);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.json.checks?.auto_fallback_at_ulimit?.measured, null);
    assert.deepEqual(failedNames(result.json), ["auto_fallback_at_ulimit"]);
  } finally {
    release(dir);
  }
});

test("auto_fallback_at_ulimit: fallback_at off the ul64 failed_at exits 1", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "auto.out", (json) => {
      json.fallback_at = 8;
    });
    assertFailedOnly(dir, "auto_fallback_at_ulimit", "x64");
  } finally {
    release(dir);
  }
});

test("auto_fallback_at_ulimit: same_memory false exits 1", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "auto.out", (json) => {
      json.same_memory = false;
    });
    assertFailedOnly(dir, "auto_fallback_at_ulimit", "x64");
  } finally {
    release(dir);
  }
});

test("auto_fallback_at_ulimit: advanced false exits 1", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "auto.out", (json) => {
      json.advanced = false;
    });
    assertFailedOnly(dir, "auto_fallback_at_ulimit", "x64");
  } finally {
    release(dir);
  }
});

test("auto_fallback_at_ulimit: rejected_at set exits 1", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "auto.out", (json) => {
      json.rejected_at = 7;
    });
    assertFailedOnly(dir, "auto_fallback_at_ulimit", "x64");
  } finally {
    release(dir);
  }
});

test("auto_fallback_at_ulimit: a non-zero auto.code exits 1", () => {
  const dir = stage("pass-x64");
  try {
    writeFileSync(join(dir, "auto.code"), "1\n");
    assertFailedOnly(dir, "auto_fallback_at_ulimit", "x64");
  } finally {
    release(dir);
  }
});

test("auto_fallback_at_ulimit: a ul64-default row without failed_at exits 1", () => {
  const dir = stage("pass-x64");
  try {
    patchOut(dir, "ul64-default.out", (json) => {
      delete json.failed_at;
    });
    patchOut(dir, "auto.out", (json) => {
      json.fallback_at = null;
    });
    // judge.mjs:164 also fails ulimit_16_32_64_formula_pm1 when failed_at is absent.
    // fallback_at null matches that null, so only ul64FailedAt !== null (judge.mjs:257) fails the auto check.
    const result = run(dir);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.json, result.stderr);
    assert.equal(result.json.checks?.auto_fallback_at_ulimit?.ok, false);
    assert.deepEqual(failedNames(result.json), [
      "ulimit_16_32_64_formula_pm1",
      "auto_fallback_at_ulimit",
    ]);
  } finally {
    release(dir);
  }
});

test("unlimited_notrap metrics record the run and do not fail the judge", () => {
  const dir = stage("pass-x64");
  try {
    const line = readFileSync(join(dir, "unl-notrap.out"), "utf8").trim().split("\n").pop() ?? "";
    const expected = JSON.parse(line);
    const result = assertPass(dir, "x64");
    assert.deepEqual(result.json?.metrics?.unlimited_notrap, expected);
    assert.equal(result.json?.metrics?.unlimited_notrap_exit, 0);
    writeFileSync(join(dir, "unl-notrap.code"), "134\n");
    const coded = assertPass(dir, "x64");
    assert.equal(coded.json?.metrics?.unlimited_notrap_exit, 134);
    rmSync(join(dir, "unl-notrap.out"));
    rmSync(join(dir, "unl-notrap.code"));
    const missing = assertPass(dir, "x64");
    assert.equal(missing.json?.metrics?.unlimited_notrap, null);
    assert.equal(missing.json?.metrics?.unlimited_notrap_exit, null);
  } finally {
    release(dir);
  }
});
