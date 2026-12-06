import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
/** `<file>.<ext>:<line>`, also `:<from>-<to>`. A line number rots with every edit of the file. */
const LINE_CITE = /[\w./-]+\.(?:rs|tsx?|mts|cjs|mjs|js|json|toml|md|sh|ya?ml|vue):\d+/g;
/** A cite that kept only the line: `` `:48` ``. */
const BARE_CITE = /`:\d+(?:-\d+)?`/;

const W2 = "crates/gwen-core/src/physics2d/world.rs";
const W3 = "crates/gwen-core/src/physics3d/world.rs";
const T3 = "crates/gwen-core/tests/physics3d_rapier_036.rs";
const T2 = "crates/gwen-core/tests/physics2d_rapier_036.rs";
const RAPIER = "rapier3d-0.36.1/src/dynamics/rigid_body_components.rs";
const API2 = "packages/physics2d/src/types/api.ts";
const BODY3 = "packages/physics3d/src/plugin/body-management.ts";
const BRIDGE_TYPES = "packages/core/src/engine/wasm-bridge-types.ts";

/** A source file (null: a vendored crate that is not in the repo), a symbol, and the name the doc gives the file. */
type Pin = readonly [file: string | null, symbol: string, named?: string];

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
      ["packages/physics2d/src/plugin/index.ts", "SUSPECT_COLLIDER_MIN_METRES"],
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
  { doc: "docs/physics/physics3d-composables.md", pins: SPEED_PINS },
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

/** Line cites that remain, per EN page. The FR twin must hold the same count. Lower an entry when a cite is pinned. */
const BASELINE: Readonly<Record<string, number>> = {
  "docs/advanced/build-pipeline.md": 40,
  "docs/api/app.md": 8,
  "docs/api/camera-core.md": 4,
  "docs/api/core.md": 1,
  "docs/api/errors.md": 121,
  "docs/api/vite.md": 35,
  "docs/essentials/engine.md": 88,
  "docs/essentials/scenes.md": 11,
  "docs/kit/custom-module.md": 7,
  "docs/kit/custom-plugin.md": 18,
  "internals-docs/adr/0004-trust-model.md": 80,
  "internals-docs/adr/0005-asset-management.md": 15,
  "internals-docs/adr/0006-wasm-size-baselines-rapier-0-36.md": 38,
  "internals-docs/crate-builds.md": 67,
};

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function twin(file: string): string {
  return `docs/fr/${file.slice("docs/".length)}`;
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
    "$file names each file and symbol, and the source holds the symbol",
    ({ file, pins, full }) => {
      const text = read(file);
      if (full !== false) {
        expect(text.match(LINE_CITE) ?? [], `${file} cites a line number`).toEqual([]);
        expect(text, `${file} cites a bare line number`).not.toMatch(BARE_CITE);
      }
      for (const [source, symbol, named = source ?? symbol] of pins) {
        expect(text, `${file} does not name ${named}`).toContain(named);
        expect(text, `${file} does not name ${symbol}`).toContain(symbol);
        if (source === null) continue;
        expect(existsSync(path.join(repoRoot, source)), `${source} is gone`).toBe(true);
        expect(read(source), `${source} lost ${symbol}`).toContain(symbol);
      }
    },
  );

  it("ADR 0004 gives InitWasmOptions the bytes and module options the source declares", () => {
    const options = read(BRIDGE_TYPES);
    const body = options.slice(options.indexOf("export interface InitWasmOptions"));
    const adr = read("internals-docs/adr/0004-trust-model.md");
    for (const field of ["wasmBytes", "wasmModule"]) {
      expect(body.slice(0, body.indexOf("\n}")), `${field} left InitWasmOptions`).toContain(
        `${field}?:`,
      );
      expect(adr, `ADR 0004 denies ${field}`).not.toMatch(new RegExp(`no \`${field}\` field`));
    }
  });
});

describe("line cite ratchet", () => {
  it("no page gains a line cite, and a page that lost one lowers its baseline", () => {
    const expected = new Map<string, number>();
    for (const [file, count] of Object.entries(BASELINE)) {
      expected.set(file, count);
      if (file.startsWith("docs/")) expected.set(twin(file), count);
    }
    const drift: string[] = [];
    for (const file of pages()) {
      const count = (read(file).match(LINE_CITE) ?? []).length;
      const allowed = expected.get(file) ?? 0;
      if (count !== allowed) drift.push(`${file}: ${count} line cites, baseline ${allowed}`);
    }
    expect(drift, "pin the symbol, or lower the baseline").toEqual([]);
  });
});
