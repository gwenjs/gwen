# ADR 0011 — Separate crates trial: 3D physics in its own crate

Contributor note. Not an end-user guide.

## Status

Accepted (no-go). 2026-12-10. Owner: Jonathan Moutier.

The maintainer decided no-go (see "Decision"). This record closes #842.
The trial branches were deleted after the decision.

## Context

Feature #761 asks whether the engine and each physics engine should ship as separate Rust crates. Today `gwen-core` is one crate. Building or testing the entity engine alone compiles physics, and the physics binaries ship from the core package.

Product correction of #842: a build without a physics feature already skips Rapier. So the trial does not only measure the cold build. It also measures the rebuild after a one-line change in the 3D physics source, and the physics test run, both under the `physics3d` feature.

The decision on separate crates follows the trial. The trial was done early and is not merged.

## Trial

- Branch: `trial/842-physics3d-crate`. It has no pull request and is never merged.
- Head: `4a00ac7e3`. Base: `284e9dd0d` (`v1-alpha`).
- The trial moves the `crates/gwen-core/src/physics3d` module into a new rlib crate, `crates/gwen-physics3d`. The `gwen-core` feature `physics3d` enables it as an optional dependency.
- No budget in `wasm-size.json` is edited on the trial.
- Before = the base. After = the trial head.

## Measurements

Numbers are inline. Each row is one measure, before and after, with the command that gives it.

CI numbers come from the push CI on `ubuntu-latest` with a warm Rust cache on both sides. Before: push run 48538497185 on `284e9dd0d`. After: run 48542348849, attempt 2, on `4a00ac7e3` (branch `hardening/842-physics3d-trial`). Attempt 1 had a cold cache and is not used. To read a job: `gh run view --repo gwenjs/gwen --job <job id> --log`.

Local numbers come from the maintainer's Mac (Apple Silicon), median of 3. The Mac is shared with other jobs. The load average was 15 to 21 during the build measures and 2 to 7 during the bench.

| metric       | subject                                                         | command                                                                                                                                     | before  | after   | unit  | source                                                                                       |
| ------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- | ----- | -------------------------------------------------------------------------------------------- |
| test-time    | job `Rust tests + WASM build`                                   | `gh run view --repo gwenjs/gwen --job <job id> --log`                                                                                       | 117     | 123     | s     | CI runs 48538497185 / 48542348849 attempt 2, jobs 149124422178 / 149147392832                |
| test-time    | step `Rust tests — gwen-core physics3d`                         | `cargo test -p gwen-core --features physics3d`                                                                                              | 32      | 29      | s     | CI runs 48538497185 / 48542348849 attempt 2, jobs 149124422178 / 149147392832                |
| test-time    | step `Rust tests — gwen-core physics2d`                         | `cargo test -p gwen-core --features physics2d`                                                                                              | 16      | 15      | s     | CI runs 48538497185 / 48542348849 attempt 2, jobs 149124422178 / 149147392832                |
| test-time    | step `Rust tests — gwen-core`                                   | `cargo test -p gwen-core`                                                                                                                   | 10      | 9       | s     | CI runs 48538497185 / 48542348849 attempt 2, jobs 149124422178 / 149147392832                |
| test-time    | job `Miri physics step`                                         | `gh run view --repo gwenjs/gwen --job <job id> --log`                                                                                       | 85      | 92      | s     | CI runs 48538497185 / 48542348849 attempt 2, jobs 149124422063 / 149147393033                |
| test-time    | local, no source change, 881 tests                              | `cargo test -p gwen-core --features physics3d` before, `cargo test -p gwen-core --features physics3d && cargo test -p gwen-physics3d` after | 7.3     | 7.1     | s     | Mac, `CARGO_BUILD_JOBS=4`, median of 3                                                       |
| test-time    | local, after a one-line comment in the 3D `world.rs`, 881 tests | `cargo test -p gwen-core --features physics3d` before, `cargo test -p gwen-core --features physics3d && cargo test -p gwen-physics3d` after | 27.4    | 32.3    | s     | Mac, `CARGO_BUILD_JOBS=4`, median of 3 (before 27.2 / 27.4 / 27.9, after 30.7 / 34.4 / 32.3) |
| binary-size  | physics3d raw                                                   | `pnpm check:wasm-size`                                                                                                                      | 1325356 | 1326748 | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | physics3d gzip                                                  | `pnpm check:wasm-size`                                                                                                                      | 571645  | 572317  | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | physics3d brotli                                                | `pnpm check:wasm-size`                                                                                                                      | 442356  | 442685  | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | physics3d-bvh raw                                               | `pnpm check:wasm-size`                                                                                                                      | 1587877 | 1589281 | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | physics3d-bvh gzip                                              | `pnpm check:wasm-size`                                                                                                                      | 678534  | 679440  | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | physics3d-bvh brotli                                            | `pnpm check:wasm-size`                                                                                                                      | 520139  | 520212  | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | light raw                                                       | `pnpm check:wasm-size`                                                                                                                      | 95820   | 95820   | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | light gzip                                                      | `pnpm check:wasm-size`                                                                                                                      | 40745   | 40745   | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | light brotli                                                    | `pnpm check:wasm-size`                                                                                                                      | 34009   | 34009   | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | physics2d raw                                                   | `pnpm check:wasm-size`                                                                                                                      | 1019451 | 1019451 | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | physics2d gzip                                                  | `pnpm check:wasm-size`                                                                                                                      | 438827  | 438827  | bytes | CI jobs 149125790062 / 149148676627                                                          |
| binary-size  | physics2d brotli                                                | `pnpm check:wasm-size`                                                                                                                      | 346466  | 346466  | bytes | CI jobs 149125790062 / 149148676627                                                          |
| build-time   | light cold, wall                                                | `rm -rf target && ./scripts/build-wasm.sh --only light`                                                                                     | 10.8    | 18.6    | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | light cold, cargo                                               | `rm -rf target && ./scripts/build-wasm.sh --only light`                                                                                     | 9.93    | 9.58    | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | light incremental, wall                                         | `./scripts/build-wasm.sh --only light`                                                                                                      | 0.7     | 8.8     | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | light incremental, cargo                                        | `./scripts/build-wasm.sh --only light`                                                                                                      | 0.02    | 0.02    | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | physics2d cold, wall                                            | `rm -rf target && ./scripts/build-wasm.sh --only physics2d`                                                                                 | 53.9    | 38.9    | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | physics2d cold, cargo                                           | `rm -rf target && ./scripts/build-wasm.sh --only physics2d`                                                                                 | 39.52   | 23.80   | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | physics2d incremental, wall                                     | `./scripts/build-wasm.sh --only physics2d`                                                                                                  | 5.3     | 13.1    | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | physics2d incremental, cargo                                    | `./scripts/build-wasm.sh --only physics2d`                                                                                                  | 0.04    | 0.03    | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | physics3d cold, wall                                            | `rm -rf target && ./scripts/build-wasm.sh --only physics3d`                                                                                 | 55.7    | 44.9    | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | physics3d cold, cargo                                           | `rm -rf target && ./scripts/build-wasm.sh --only physics3d`                                                                                 | 45.93   | 32.06   | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | physics3d incremental, wall                                     | `./scripts/build-wasm.sh --only physics3d`                                                                                                  | 7.9     | 17.2    | s     | Mac, median of 3, load average 15 to 21                                                      |
| build-time   | physics3d incremental, cargo                                    | `./scripts/build-wasm.sh --only physics3d`                                                                                                  | 2.99    | 2.85    | s     | Mac, median of 3, load average 15 to 21                                                      |
| physics-step | physics2d N=500                                                 | `pnpm --filter @gwenjs/core exec vitest bench --run --project prod bench/physics-step-wasm.bench.ts -t physics2d --outputJson <file>`       | 4.573   | 4.547   | ms    | Mac, median of 3 pass medians, spread 0.9 % / 0.6 %                                          |
| physics-step | physics2d N=2000                                                | `pnpm --filter @gwenjs/core exec vitest bench --run --project prod bench/physics-step-wasm.bench.ts -t physics2d --outputJson <file>`       | 19.288  | 19.367  | ms    | Mac, median of 3 pass medians, spread 0.2 % / 0.3 %                                          |
| physics-step | physics3d N=500                                                 | `pnpm --filter @gwenjs/core exec vitest bench --run --project prod bench/physics-step-wasm.bench.ts -t physics3d --outputJson <file>`       | 16.458  | 16.285  | ms    | Mac, median of 3 pass medians, spread 0.9 % / 1.3 %                                          |
| physics-step | physics3d N=2000                                                | `pnpm --filter @gwenjs/core exec vitest bench --run --project prod bench/physics-step-wasm.bench.ts -t physics3d --outputJson <file>`       | 65.680  | 65.438  | ms    | Mac, median of 3 pass medians, spread 0.7 % / 1.6 %                                          |

How to build the rows:

- Cold build: `rm -rf target` first. Incremental build: one comment line appended to the 3D `world.rs`. Wall is the wall time of the build script. Cargo is the `Finished ... in` time that cargo prints.
- Physics step: three interleaved passes, base and trial, run in each worktree. A series where a side had a spread above 5 % was re-run and is not reported. The `physics3d` N=500 series needed two re-runs. Its N=2000 row comes from the second series.
- Sizes: measured by `pnpm check:wasm-size` (job `WASM size budget`). No budget is edited.

## Caveats

- **manual workflows refused.** `gh workflow run ci-full.yml` answered `HTTP 404: workflow ci-full.yml not found on the default branch`. `wasm-profile-matrix.yml` is not on the default branch either. So the CI numbers come from the push CI, which runs every job on a push to `hardening/**`, and the local numbers come from the Mac.
- **wall time unusable.** The trial runs came after the base runs. Every trial run, `light` included, spent about 8 s more in the steps after cargo (wasm-opt, node scripts), although those steps are the same and the `light` compile takes the same 0.02 s on both sides. Cold cargo times are noisy under load (base physics2d 23 / 40 / 52 s), and the trial cannot change the 2D compile, so the cold gap is noise. The usable build row is the incremental `physics3d` cargo time: 2.99 s before, 2.85 s after.
- **CI test step not like for like.** On the trial, the CI step runs only `cargo test -p gwen-core --features physics3d` (726 tests). The 155 tests moved into `gwen-physics3d` are not run by CI, because the workflow pins `-p gwen-core`. The CI step times are therefore not comparable.
- **local test commands differ.** The local rows are like for like in tests (881 on both sides), but the command is not the same. Before: `cargo test -p gwen-core --features physics3d`. After: `cargo test -p gwen-core --features physics3d && cargo test -p gwen-physics3d`.

## Costs

Workarounds the trial needed. All are on the branch only.

1. Copy of `ecs/error.rs` into the new crate (`core_error.rs`). The variant `Physics3DError::Core(CoreError)` needs one `CoreError` type, so the 3D build of `gwen-core` uses the copy. Light and 2D keep the original. Two sources can drift.
2. Copy of `physics_common/*` into the new crate. The 3D build of `gwen-core` re-exports the copy.
3. Orphan rule: the two `impl From<CoreError | Physics3DError> for JsValue` move into the physics crate, which now names JS types.
4. `bulk_len_u32` goes from `pub(crate)` to `#[doc(hidden)] pub` and shows in the 3D public API of `gwen-core`.
5. 11 items of `pathfinding.rs` and `world.rs` go from `pub(crate)` to `pub` because the bindings call them.
6. Re-export as `pub mod physics3d { pub use gwen_physics3d::*; }`. Without it the module direction scan finds no physics module (14 tests fail).
7. The feature `pathfinding-3d` is recreated in the new crate.
8. `gwen-core` still keeps `rapier3d` and `bincode` as optional dependencies: `build_tools.rs` and about 10 integration tests name them.
9. Two `gwen-core` source-scan tests are edited to read the new path. The scans no longer cover the moved 3D code.
10. Unit map: a new entry in `architecture/map.json`, `internals-docs/structure.md` regenerated, the `world.rs` entry moved in `architecture/baseline.json`, and the key of S11 changed in `scripts/arch-size.test.mjs`.
11. CI: 2 jobs are red on the trial (`Docs check`, `TypeScript tests (5)`). 10 doc pages name files under the old path (`docs/api/physics2d.md`, `docs/api/physics3d.md`, `docs/physics/physics2d-composables.md`, `docs/physics/physics3d-composables.md`, `docs/advanced/error-bus.md` and their `docs/fr/` copies). ADR 0006 does too.
12. CI does not run the 155 tests of the new crate. A merged split would need a new step.

## Recommendation

no-go.

The numbers show no measurable gain:

- Build: the usable row is the incremental `physics3d` cargo time, 2.99 s before and 2.85 s after. The wall times are not usable (see "Caveats").
- Physics step: all four rows move by 1.1 % at most (physics3d N=500: 16.458 ms to 16.285 ms). The spreads reach 1.6 %.
- Tests: after a one-line change, the local `physics3d` test run is slower, 27.4 s before and 32.3 s after.
- Size: `physics3d` grows by 1392 bytes raw (1325356 to 1326748). `physics3d-bvh` grows by 1404 bytes raw. `light` and `physics2d` do not change.
- Cost: 12 workarounds, listed above.

## Decision

no-go. Decided by the maintainer on 2026-12-10.

Feature #761 and tickets #843-#850 are closed by the maintainer as not planned.
