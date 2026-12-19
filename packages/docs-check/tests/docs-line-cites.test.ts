import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findRustPin } from "../src/rust-pin.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
/**
 * `<file>.<ext>:<line>` or `<file>.<ext>#L<line>`, also a range (`:12-15`, `#L12-L15`).
 * A line number rots with every edit of the file.
 */
const LINE_CITE =
  /[\w./-]+\.(?:rs|tsx?|mts|cjs|mjs|js|jsonc?|wgsl|css|html|py|toml|md|sh|ya?ml|vue)(?::\d+|#L\d+(?:-L\d+)?)/g;
/** A cite that kept only the line: `` `:48` `` or `` `:12-15` ``. */
const BARE_CITE = /`:\d+(?:-\d+)?`/g;

const W2 = "crates/gwen-core/src/physics2d/world.rs";
const W3 = "crates/gwen-core/src/physics3d/world.rs";
const T3 = "crates/gwen-core/tests/physics3d_rapier_036.rs";
const T2 = "crates/gwen-core/tests/physics2d_rapier_036.rs";
const RAPIER = "rapier3d-0.36.1/src/dynamics/rigid_body_components.rs";
const API2 = "packages/physics2d/src/types/api.ts";
const BODY3 = "packages/physics3d/src/plugin/body-management.ts";
const BRIDGE_TYPES = "packages/core/src/bridge/wasm-bridge-types.ts";

/** A source file (null: a vendored crate that is not in the repo), a symbol, and the name the doc gives the file. */
type Pin = readonly [file: string | null, symbol: string, named?: string];

/**
 * Definition text the source must hold when the pin's name is not itself a definition.
 * An expression pin (`physics.pixelsPerMeter / 2`) has no entry: the source is matched literally.
 * A vendored pin (`file: null`) is checked on the doc only.
 */
const SOURCE_DEF: Readonly<Record<string, string>> = {
  set_max_linear_velocity: "pub fn set_max_linear_velocity(",
  DEFAULT_MAX_LINEAR_VELOCITY: "pub const DEFAULT_MAX_LINEAR_VELOCITY:",
  a_resting_box_sleeps_after_half_a_second: "fn a_resting_box_sleeps_after_half_a_second(",
  an_island_sleeps_only_when_every_body_is_eligible:
    "fn an_island_sleeps_only_when_every_body_is_eligible(",
  low_preset_does_not_tunnel_a_fast_box: "fn low_preset_does_not_tunnel_a_fast_box(",
  solver_config: "pub fn solver_config(",
  ccd_off_with_zero_substeps_tunnels: "fn ccd_off_with_zero_substeps_tunnels(",
  additionalSolverIterations: "additionalSolverIterations?:",
  MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS: "const MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS:",
  set_body_solver_iterations: "pub fn set_body_solver_iterations(",
  QUALITY_ITER_MAP: "const QUALITY_ITER_MAP:",
  physics_init: "pb.physics_init(",
  SUSPECT_COLLIDER_MIN_METRES: "const SUSPECT_COLLIDER_MIN_METRES =",
  record_rapier_quarantine: "fn record_rapier_quarantine(",
  readGravityAxis: "export function readGravityAxis(",
  useConvexCollider: "export function useConvexCollider(",
  trimesh_builder: "fn trimesh_builder(",
  check_collider_coordinate: "fn check_collider_coordinate(",
  decoded_mesh_is_valid: "fn decoded_mesh_is_valid(",
  load_bvh_collider: "pub fn load_bvh_collider(",
};

/** The max speed, sleep, CCD and solver paragraphs, written the same in four pages. */
const SPEED_PINS: readonly Pin[] = [
  [W2, "set_max_linear_velocity"],
  [W3, "set_max_linear_velocity"],
  [W2, "DEFAULT_MAX_LINEAR_VELOCITY"],
  [W3, "DEFAULT_MAX_LINEAR_VELOCITY"],
  [null, "default_time_until_sleep", RAPIER],
  [T3, "a_resting_box_sleeps_after_half_a_second"],
  [T3, "an_island_sleeps_only_when_every_body_is_eligible"],
  [T2, "low_preset_does_not_tunnel_a_fast_box"],
  ["crates/gwen-core/src/physics_common/quality.rs", "solver_config"],
  [W2, "ccd_off_with_zero_substeps_tunnels"],
  [API2, "additionalSolverIterations"],
  [W2, "MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS"],
  [W3, "MAX_BODY_ADDITIONAL_SOLVER_ITERATIONS"],
  [W3, "set_body_solver_iterations"],
  [BODY3, "QUALITY_ITER_MAP"],
];

/** An EN page and its FR twin hold the same pins. `full: false` keeps cites outside the pins. */
const DOCS: readonly { doc: string; pins: readonly Pin[]; full?: false }[] = [
  {
    doc: "docs/api/physics2d.md",
    pins: [
      ...SPEED_PINS,
      ["packages/physics2d/src/plugin/index.ts", "physics_init"],
      ["packages/physics2d/src/plugin/collider-management.ts", "SUSPECT_COLLIDER_MIN_METRES"],
      ["packages/physics2d/src/composables/use-dynamic-body.ts", "physics.pixelsPerMeter / 2"],
      [W2, "record_rapier_quarantine"],
    ],
  },
  {
    doc: "docs/api/physics3d.md",
    pins: [
      ...SPEED_PINS,
      ["packages/physics3d/src/config.ts", "readGravityAxis"],
      ["packages/physics3d/src/composables/use-convex-collider.ts", "useConvexCollider"],
      [W3, "record_rapier_quarantine"],
    ],
  },
  { doc: "docs/physics/physics2d-composables.md", pins: SPEED_PINS },
  {
    doc: "docs/physics/physics3d-composables.md",
    pins: [...SPEED_PINS, [W3, "record_rapier_quarantine"]],
  },
  {
    doc: "docs/advanced/error-bus.md",
    pins: [
      [W3, "trimesh_builder"],
      [W3, "check_collider_coordinate"],
      [W3, "decoded_mesh_is_valid"],
      [W3, "load_bvh_collider"],
      [null, "impl PointQuery for TriMesh", "parry3d-0.31.1"],
    ],
  },
  {
    doc: "internals-docs/adr/0004-trust-model.md",
    full: false,
    pins: [[BRIDGE_TYPES, "export interface InitWasmOptions", "wasm-bridge-types.ts"]],
  },
];

/**
 * Line cites that remain, per EN page: path cites plus bare `` `:48` `` cites.
 * The FR twin must hold the same count. Lower an entry when a cite is pinned.
 */
const BASELINE: Readonly<Record<string, number>> = {
  "docs/advanced/build-pipeline.md": 42,
  "docs/api/app.md": 8,
  "docs/api/camera-core.md": 4,
  "docs/api/core.md": 1,
  "docs/api/errors.md": 116,
  "docs/api/vite.md": 34,
  "docs/essentials/engine.md": 93,
  "docs/essentials/scenes.md": 11,
  "docs/kit/custom-module.md": 7,
  "docs/kit/custom-plugin.md": 18,
  "internals-docs/adr/0004-trust-model.md": 123,
  "internals-docs/adr/0005-asset-management.md": 25,
  "internals-docs/adr/0006-wasm-size-baselines-rapier-0-36.md": 51,
  "internals-docs/crate-builds.md": 67,
};

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function twin(file: string): string {
  return `docs/fr/${file.slice("docs/".length)}`;
}

/** Whole word. A longer identifier that only contains the name does not count. */
function word(text: string): RegExp {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w])${escaped}(?![\\w])`);
}

function citeCount(text: string): number {
  return (text.match(LINE_CITE) ?? []).length + (text.match(BARE_CITE) ?? []).length;
}

function pages(): string[] {
  const found = ["docs", "internals-docs"].flatMap((dir) =>
    readdirSync(path.join(repoRoot, dir), { recursive: true, encoding: "utf8" })
      .map((entry) => `${dir}/${entry.split(path.sep).join("/")}`)
      // `docs/superpowers/` is local only (gitignored).
      .filter((file) => file.endsWith(".md") && !/node_modules|\.vitepress|superpowers/.test(file)),
  );
  return [...found, "CLAUDE.md"].sort();
}

describe("doc cites name a symbol, not a line", () => {
  const rows = DOCS.flatMap(({ doc, pins, full }) =>
    (doc.startsWith("docs/") ? [doc, twin(doc)] : [doc]).map((file) => ({ file, pins, full })),
  );

  it.each(rows)(
    "$file cites no line, names each file and symbol, and the source holds the symbol",
    ({ file, pins, full }) => {
      const text = read(file);
      if (full !== false) {
        expect(text.match(LINE_CITE) ?? [], `${file} cites a line number`).toEqual([]);
        expect(text.match(BARE_CITE) ?? [], `${file} cites a bare line number`).toEqual([]);
      }
      for (const [source, symbol, named = source ?? symbol] of pins) {
        expect(text, `${file} does not name ${named}`).toMatch(word(named));
        expect(text, `${file} does not name ${symbol}`).toMatch(word(symbol));
        if (source === null) continue;
        expect(existsSync(path.join(repoRoot, source)), `${source} is gone`).toBe(true);
        const def = SOURCE_DEF[symbol];
        if (source.endsWith(".rs")) {
          const dir = path.join(repoRoot, path.dirname(source));
          const needle = def ?? symbol;
          expect(
            findRustPin({ dir, text: needle }).count,
            `${source} lost ${symbol}`,
          ).toBeGreaterThan(0);
        } else {
          const sourceText = read(source);
          if (def !== undefined) {
            expect(sourceText, `${source} lost ${symbol}`).toContain(def);
          } else {
            expect(sourceText, `${source} lost ${symbol}`).toContain(symbol);
          }
        }
      }
    },
  );

  it("ADR 0004 lists every InitWasmOptions field the source declares", () => {
    const options = read(BRIDGE_TYPES);
    const body = options.slice(options.indexOf("export interface InitWasmOptions"));
    const inside = body.slice(body.indexOf("{") + 1, body.indexOf("\n}"));
    const fields: string[] = [];
    for (const match of inside.matchAll(/^\s+(\w+)\??:/gm)) {
      const name = match[1];
      if (name !== undefined) fields.push(name);
    }
    expect(fields, "InitWasmOptions declares no fields").not.toEqual([]);
    const adr = read("internals-docs/adr/0004-trust-model.md");
    const sentence = adr
      .split("\n")
      .filter((line) => line.includes("`InitWasmOptions` accepts"))
      .join("\n");
    expect(sentence, "ADR 0004 lists InitWasmOptions fields").toContain(
      "`InitWasmOptions` accepts",
    );
    for (const field of fields) {
      expect(sentence, `ADR 0004 omits ${field}`).toContain(field);
    }
    for (const field of ["wasmBytes", "wasmModule"]) {
      expect(adr, `ADR 0004 denies ${field}`).not.toMatch(new RegExp(`no \`${field}\` field`));
    }
  });
});

describe("line cite ratchet", () => {
  it("errors pages hold 118 line cites", () => {
    // The title keeps its base name: the count is 116 since the scene router row left.
    expect(citeCount(read("docs/api/errors.md"))).toBe(116);
    expect(citeCount(read("docs/fr/api/errors.md"))).toBe(116);
  });

  it("no page gains a line cite, and a page that lost one lowers its baseline", () => {
    const expected = new Map<string, number>();
    for (const [file, count] of Object.entries(BASELINE)) {
      expected.set(file, count);
      if (file.startsWith("docs/")) expected.set(twin(file), count);
    }
    const drift: string[] = [];
    for (const file of pages()) {
      const count = citeCount(read(file));
      const allowed = expected.get(file) ?? 0;
      if (count !== allowed) drift.push(`${file}: ${count} line cites, baseline ${allowed}`);
    }
    expect(drift, "pin the symbol, or lower the baseline").toEqual([]);
  });
});
