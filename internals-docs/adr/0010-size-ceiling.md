# ADR 0010 — Size ceiling

## Status

Accepted.

## Decision

architecture/map.json holds two `size` rules, `size:rust` and `size:ts`. Each sets `max` to 500 code lines.
A code line is not blank and not comment-only. A line with code and a trailing comment counts.
`size:rust` checks the tracked `.rs` files of `crates/*/src`. `size:ts` checks the tracked `.ts`, `.tsx`, `.mts` and `.cts` files of `packages/*/src`.
Test files, files with the git attribute `generated` and `*_tests.rs` are not checked.
In a `.rs` file, an item under a `#[cfg(..)]` that requires `test` is not counted. `not(test)` and `any(test, ..)` do not require it.
A file above `max` is recorded in architecture/baseline.json with its size, a `ticket` and a `reason`.
`node scripts/arch-check.mjs` compares the size by value, in the same run as the dependency check.
Four verdicts fail, each with the file, its size and the ceiling:
- `over`: above `max`, no record. Split the file.
- `grew`: above its record. Split the file.
- `shrank`: between `max` and its record. Lower the record to the size.
- `under`: at or below `max`, or deleted, with a record. Remove the record.
Splitting a file only to pass the check is not the goal: one file holds one responsibility.
