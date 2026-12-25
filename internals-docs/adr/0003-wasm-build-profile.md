# ADR 0003 — WASM build profile

Contributor note. Not an end-user guide.

## Status

Accepted. 2026-12-14. The maintainer chose the profiles on 2026-12-14. This record holds the numbers, the recommendation and the decision. The choice is applied by P-93-3.

Owner: Jonathan Moutier. Issue: #93. Supersedes no ADR. ADR 0006 kept this number free for this record.

## Context

#93 asks which build profile each WASM variant should ship. The cells of the matrix have three axes.

Axes:

- Optimisation profile. `P1`: `opt-level` z and `wasm-opt -Oz`, the profile of today. `P2`: `opt-level` 3 and `wasm-opt -O3`. `P3`: `opt-level` 3 and `wasm-opt -Os`. The mapping is in `scripts/build-wasm.sh` (symbol `--cell`).
- SIMD. `S0`: no SIMD. `S1`: `-C target-feature=+simd128`. `S1R`: `S1` plus the Rapier `simd8` feature, physics variants only.
- LTO. `L0`: the build as it is today. `L1`: the winning profile built with `-C lto`. An `L1` cell whose log shows no `-C lto` is void.

The rule is `decideWinner` in `scripts/wasm-profile-table.mjs`. A candidate replaces the cell it is compared to when its bench sum is at most the bench cap times that cell, and its brotli size is at most the brotli cap times that cell. The script holds these constants:

- `P3_BENCH_MAX` = 0.9
- `P3_BROTLI_MAX` = 1.15
- `S1_BENCH_MAX` = 0.9
- `S1_BROTLI_MAX` = 1.03
- `P2_BENCH_MAX` = 0.95
- `P2_BROTLI_MAX` = 1.1
- `S1R_BENCH_MAX` = 0.95
- `S1R_BROTLI_MAX` = 1.05

`P3` is compared to `P1`, `P2` only to `P3`, `S1` to `S0` of the winning profile, `S1R` to `S1`. The cell metric is the sum of the medians of the included bench rows. A spread above 5 % is flagged `re-run`.

Two defects were found while measuring. Both were fixed before the numbers below were taken:

- #1188: `wasm-opt` lacked `--enable-simd` on the `S1` cells.
- #1190: the bench restored only `gwen_core_bg.wasm` and not the factory glue.

Reproducibility is already enforced. The `wasm-repro` job (#1186) rebuilds the artifacts and compares them. `wasm-opt` 133 is pinned and required: `scripts/build-wasm.sh` reads the pin with `read_pin wasmOpt` and fails when the installed `wasm-opt --version` differs.

Machine limit. The numbers come from a local run of the steps of `.github/workflows/wasm-profile-matrix.yml` on macOS arm64 (Apple M4 Max), not the CI runner. The workflow cannot be dispatched: it is not on the default branch. Pins met: rustc 1.99.0, wasm-pack 0.13.1, wasm-opt 133. One variant at a time, `VITEST_MAX_WORKERS=1`, three bench passes. Absolute times do not transfer to the CI runner.

## Measurements

Source: <https://github.com/gwenjs/gwen/issues/93#issuecomment-7708078450>. The numbers are copied unchanged. Sizes are in bytes, bench sums in ns, ratios are against `P1:S0` at `L0`. Raw files are in the private ops repository, `projects/gwen/briefs/p93-matrix/run2/` and `run3/light/`.

### physics2d

Commit d6cfc21e0. Rule winner `P1:S1`.

| cell | level | raw | gzip | brotli | brotli/P1S0 | sum median ns | bench/P1S0 | max spread % | flag |
|---|---|--:|--:|--:|--:|--:|--:|--:|---|
| P1:S0 | L0 | 1018930 | 438492 | 346444 | 1.000 | 23780792 | 1.000 | 2.47 |  |
| P1:S0 | L1 | 934250 | 405119 | 327228 | 0.945 | 23762792 | 0.999 | 2.77 |  |
| P1:S1 | L0 | 996681 | 427338 | 339991 | 0.981 | 12770229 | 0.537 | 0.67 |  |
| P1:S1 | L1 | 912874 | 394853 | 320490 | 0.925 | 11839229 | 0.498 | 4.93 |  |
| P2:S0 | L0 | 1432931 | 586529 | 443688 | 1.281 | 5004354 | 0.210 | 2.54 |  |
| P2:S1 | L0 | 1442671 | 581657 | 443766 | 1.281 | 2722480 | 0.114 | 1.82 |  |
| P2:S1R | L0 | 1467313 | 591083 | 449356 | 1.297 | 3133313 | 0.132 | 3.47 |  |
| P3:S0 | L0 | 1430624 | 587883 | 444401 | 1.283 | 4953001 | 0.208 | 1.03 |  |
| P3:S1 | L0 | 1437716 | 582135 | 444059 | 1.282 | 2695062 | 0.113 | 3.95 |  |
| P3:S1R | L0 | 1461736 | 591400 | 449821 | 1.298 | 3205353 | 0.135 | 4.46 |  |

### physics3d

Commit d6cfc21e0. Rule winner `P1:S1`.

| cell | level | raw | gzip | brotli | brotli/P1S0 | sum median ns | bench/P1S0 | max spread % | flag |
|---|---|--:|--:|--:|--:|--:|--:|--:|---|
| P1:S0 | L0 | 1325968 | 571741 | 442165 | 1.000 | 84486459 | 1.000 | 9.77 | re-run |
| P1:S0 | L1 | 1201213 | 521922 | 414555 | 0.938 | 83433937 | 0.988 | 8.18 | re-run |
| P1:S1 | L0 | 1299583 | 558493 | 433779 | 0.981 | 57809563 | 0.684 | 4.70 |  |
| P1:S1 | L1 | 1173889 | 508035 | 406017 | 0.918 | 56236833 | 0.666 | 13.43 | re-run |
| P2:S0 | L0 | 2013855 | 829381 | 613417 | 1.387 | 18054709 | 0.214 | 3.39 |  |
| P2:S1 | L0 | 2141878 | 797035 | 593785 | 1.343 | 6096750 | 0.072 | 4.85 |  |
| P2:S1R | L0 | 2215862 | 819963 | 610321 | 1.380 | 9482708 | 0.112 | 4.31 |  |
| P3:S0 | L0 | 2009699 | 830278 | 615753 | 1.393 | 18120666 | 0.214 | 1.83 |  |
| P3:S1 | L0 | 2131141 | 796578 | 594647 | 1.345 | 5999897 | 0.071 | 4.21 |  |
| P3:S1R | L0 | 2204770 | 820662 | 611132 | 1.382 | 9382853 | 0.111 | 4.02 |  |

### light

Commit 66f5a6f28. Rule winner `P3:S0`. Every cell is flagged `re-run`: spread above 5 %, machine load 15 at the start.

| cell | level | raw | gzip | brotli | brotli/P1S0 | sum median ns | bench/P1S0 | max spread % | flag |
|---|---|--:|--:|--:|--:|--:|--:|--:|---|
| P1:S0 | L0 | 96144 | 40835 | 34055 | 1.000 | 512757317 | 1.000 | 21.05 | re-run |
| P1:S1 | L0 | 95641 | 40604 | 33920 | 0.996 | 513606375 | 1.002 | 7.49 | re-run |
| P2:S0 | L0 | 108099 | 42225 | 34016 | 0.999 | 426006397 | 0.831 | 33.20 | re-run |
| P2:S1 | L0 | 109445 | 42823 | 34439 | 1.011 | 422016939 | 0.823 | 34.89 | re-run |
| P3:S0 | L0 | 107882 | 42360 | 34106 | 1.001 | 426426856 | 0.832 | 14.76 | re-run |
| P3:S0 | L1 | 112057 | 42893 | 34425 | 1.011 | 416650565 | 0.813 | 27.16 | re-run |
| P3:S1 | L0 | 109051 | 42928 | 34621 | 1.017 | 421408001 | 0.822 | 34.15 | re-run |
| P3:S1 | L1 | 111960 | 43079 | 34722 | 1.020 | 416773249 | 0.813 | 34.93 | re-run |

### Reading

- physics2d and physics3d: `P3` is about 5x faster than `P1`, but its brotli size is 1.28x and 1.39x `P1:S0`. That is above the cap of 1.15, so the rule keeps `P1` and takes `S1`, which is smaller and 1.5 to 2x faster.
- `L1` saves a further 5 to 7 % brotli at the winning profile, with no speed loss. It needs the crate split of D-93-c.
- light: the rule picks `P3:S0` (bench 0.83, brotli 1.00), but every spread is above 5 %.

## Recommendation

This section holds the recommendation that was made before the decision. The Decision section below is what applies.

- physics2d and physics3d: `P1:S1`, the rule winner on both.
- light: `P3:S0` by the rule, but every cell is flagged `re-run`. Run the light matrix again on a quiet machine, or on CI, before applying it.
- `L1`: only together with the D-93-c crate split. Without the split, LTO is not applied.
- `S1` means WebAssembly SIMD (`simd128`). Every browser the engine supports must run it. The maintainer confirms that baseline.

## Decision

The maintainer decided on 2026-12-14. Three decisions:

- physics2d and physics3d ship `P1:S1`: `opt-level` z, `wasm-opt -Oz` and WebAssembly SIMD (`-C target-feature=+simd128`). It is the rule winner on both. The default comes from the key `targetFeature` of the two rows of `builds` in `wasm-size.json`, not from a name in `scripts/build-wasm.sh`. `--cell` still overrides it.
- The browser baseline is Chrome 91, Firefox 89 and Safari 16.4, the first versions with WebAssembly SIMD. The physics builds need it. The light build needs no SIMD.
- light keeps `P1:S0`. The rule picks `P3:S0` (bench 0.828, brotli 1.001), but no cell is under the 5 % spread in two runs. In run-3 (macOS arm64, load 15 at the start) every cell is flagged `re-run`, with a spread of 7.49 % to 34.93 %. In run-4 (commit 72278ddbb, load 2.09 at the start) every cell is flagged `re-run`, with a spread of 23.83 % to 288.04 %. A quieter machine did not give a stable bench, so the gain of `P3:S0` is not proven and the profile of today stays.

Effect on the physics results: `simd128` changes the result of physics3d bit for bit. The golden state hash of the integration test moves from 2972392379 (`P1:S0`) to 70152735 (`P1:S1`), measured on a local physics3d build in the dev and the prod project. The replays recorded with an older physics3d build do not match the new build. One build stays deterministic in every instance mode: alone, interleaved, shared, auto and isolated give the same hash. The physics2d hash 1648044585 is unchanged. The size baselines of `wasm-size.json` are re-recorded from the CI measure of the `P1:S1` build (`https://github.com/gwenjs/gwen/actions/runs/49489739781/job/152357057709`, job `WASM size budget`). physics3d: raw 1299348, gzip 558545 (was 568084), brotli 434123 (was 439634). physics2d is +0.2 % brotli on CI (339834 against 339179), within budget, so its baseline is kept.

Not changed: physics3d-bvh, physics3d-fracture and build-tools keep `P1:S0`, and so does every `-dev` build. The Rapier `simd8` feature (`S1R`) stays off. `L1` waits for the D-93-c crate split.

## Note 2026-12-25: L1 applied by #1866

`crates/gwen-core-wasm` applies LTO. It is the crate split of D-93-c: a `cdylib`-only crate that re-exports `gwen-core`. The five `gwen_core` rows of `wasm-size.json` and `scripts/build-wasm-tools.sh` build it. `gwen-core` stays `cdylib` and `rlib` for its tests and benches. The size baselines and budgets did not move.

Sizes in bytes, gzip / brotli, before and after. Measured locally on macOS arm64 with the whole `scripts/build-wasm.sh` at the pinned toolchain. The CI numbers come from CI on the pull request of #1866, job `WASM size budget`: [run 51787008161, job 160104233911](https://github.com/gwenjs/gwen/actions/runs/51787008161/job/160104233911).

| variant | before | after | after, CI |
|---|---|---|---|
| light | 41540 / 34549 | 36340 / 30693 | 36273 / 30613 |
| physics2d | 441839 / 350434 | 406068 / 328891 | 406387 / 328986 |
| physics3d | 567614 / 440424 | 517760 / 412075 | 517829 / 412032 |
| physics3d-bvh | 687143 / 526363 | 623179 / 491048 | 623496 / 491335 |
| build-tools | 654924 / 505085 | 618664 / 487911 | 618808 / 488278 |
