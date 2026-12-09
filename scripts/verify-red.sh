#!/usr/bin/env bash
# Copy the PR's changed test files onto a detached worktree of the PR base
# and require each NEW test name to fail there. A name is the describe path
# plus the title. A name that already exists in the base copy of the same file
# may pass (KEEP, with a warning). A dynamic title (template with ${}, it.each
# placeholder, variable) is matched as a pattern; it may pass only when the
# base copy has the same title. A NEW name that the runner never reports, and a
# passing runner name that matches no source name (renamed or aliased runner,
# test.extend), fail the check. A file with no new name prints KEEP-ONLY.
# A file with no describe/it/test call (tests built by a helper) is skipped
# with a warning. In a file with its own calls, a passing name the scan cannot
# place blocks, unless the base copy of the file, run on the base, passes it
# too (an old test a helper registers): then it warns. Those are the limits of
# this check.
#
# A file that does not load on the base is run on the base again with the
# test-support files the PR adds (added files under a tests/, test/,
# __tests__/, fixtures/, __fixtures__/, helpers/ or __mocks__/ directory,
# under no src/ directory, and not a test file): a missing fixture or helper
# is not proof of behaviour. Production code (any src/ path) is never copied. When the file
# still does not load (it imports a module the PR adds), it is run on this
# checkout: when it loads here, its new names count red; when it fails here
# as well, it exits 2 (not verifiable).
#
# tests/integration-wasm runs with vitest.wasm.config.ts when that config and
# a packages/core/wasm/**/gwen_core_bg.wasm artifact are present. The untracked
# packages/*/wasm and packages/*/build-tools directories are copied from this
# checkout (CI: the verify-red job downloads them from the rust job). A new
# test name with no config or no artifact exits 2 (not verifiable). A file
# whose names all exist on the base, and that cannot run, warns and continues.
#
# A package with no vitest config of its own whose script has --config X (an
# examples/* example:test) runs with X and the @gwenjs/* source aliases.
#
# A dedicated config (vitest.<name>.config.*) runs a file the default excludes.
# select-config decides. The default wins when it selects the file too.
# Two selectors, a config Vitest cannot load, or a missing file, exit 2.
#
# Cost: an extra git worktree. A Vitest file also runs
# `pnpm install --frozen-lockfile` once in that worktree. A default-config
# run is not built. Each dedicated-config run builds the base, then drops
# packages/*/dist. A failed build exits 2. This checkout is never built here.
# A Cargo integration test (crates/<crate>/tests/<stem>.rs) runs
# `cargo test -p <crate> --test <stem>`; when it does not compile on the base
# (it uses an API the PR adds) it is a load error, run on the head as above.
# A Cargo group whose new tests are all #[wasm_bindgen_test] or
# cfg(target_arch = "wasm32"), or that runs 0 tests natively on the base and
# on the head, prints KEEP-ONLY (not verifiable natively) and does not block.
# Each tree builds in its own Cargo target dir.
# Any other changed .rs file whose diff adds a #[test] function (inline
# #[cfg(test)] tests, *_test.rs modules) cannot be run by test name: it prints
# KEEP-ONLY (not verifiable) and does not block.
# A Playwright spec (examples/*/e2e/*.spec.ts) needs a built dist/ and a
# browser. It is routed to Vitest like any .spec.ts, which finds no test in it:
# the check exits 2 (not verifiable, "no test results"). A PR that changes one
# needs the label no-red-check.
# A Playwright *.pw.* file is not routed here (the file filter lists only
# *.test.* and *.spec.*); its Red proof row in the PR body is written by hand.
# node:test files only need node. Skip when the PR has the label no-red-check.
#
# A test file that git records as a rename of at least 90 % (-M90%) follows
# its previous path. The base copy is that file. The same names print
# KEEP-ONLY and the file is not run on the base. Below 90 % the file is new,
# unless the move proof matches it: scripts/verify-red-moved.mjs calls
# moveProof (the rule of the PR contract check), and a matched file (moved
# lines, no failure, whatever the rename score) prints KEEP-ONLY and is not
# run. When that helper fails, the check exits 2.

set -u

# A hook exports GIT_DIR for the parent repo. This script's git calls use cwd.
unset GIT_DIR GIT_WORK_TREE GIT_IMPLICIT_WORK_TREE GIT_INDEX_FILE GIT_INDEX_VERSION \
  GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR GIT_PREFIX \
  GIT_NAMESPACE GIT_QUARANTINE_PATH

ROOT=$(git rev-parse --show-toplevel)
# scripts/check-verify-red-git-dir.test.mjs sets this. The base script has no branch.
if [ "${VERIFY_RED_GIT_DIR_CHECK:-}" = 1 ]; then
  if [ -z "$ROOT" ]; then
    echo 'verify-red: git rev-parse failed' >&2
    exit 2
  fi
  echo 'verify-red: git toplevel ok'
  exit 0
fi
cd "$ROOT"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
JUDGE="$SCRIPT_DIR/verify-red-judge.mjs"
MOVED="$SCRIPT_DIR/verify-red-moved.mjs"

gh_args=(pr view)
if [ -n "${PR_NUMBER:-}" ]; then
  gh_args+=("$PR_NUMBER")
fi
if [ -n "${PR_REPO:-}" ]; then
  gh_args+=(--repo "$PR_REPO")
fi
gh_args+=(--json labels --jq '.labels[].name')
if labels=$(gh "${gh_args[@]}" 2>/dev/null); then
  if printf '%s\n' "$labels" | grep -qx 'no-red-check'; then
    echo 'verify-red: skip (label no-red-check)'
    exit 0
  fi
fi

BASE=${HYGIENE_BASE:-origin/v1-alpha}
if ! git rev-parse --verify "$BASE" >/dev/null 2>&1; then
  git fetch --no-tags origin v1-alpha:refs/remotes/origin/v1-alpha
fi

# crates/<crate>/tests/<stem>.rs: a Cargo integration test target.
is_cargo_test() {
  [[ "$1" =~ ^crates/[^/]+/tests/[^/]+\.rs$ ]]
}

files=()
rename_to=()
rename_from=()
# Previous path of a test file git renamed at 90 % or more.
base_of() {
  local i=0
  local n=${#rename_to[@]}
  while [ "$i" -lt "$n" ]; do
    if [ "${rename_to[$i]}" = "$1" ]; then
      printf '%s' "${rename_from[$i]}"
      return 0
    fi
    i=$((i + 1))
  done
  return 1
}
diff_lines=$(git diff --no-color --name-status -M90% --diff-filter=AMR "$BASE...HEAD") || {
  echo 'verify-red: git diff failed' >&2
  exit 2
}
while IFS= read -r line; do
  [ -n "$line" ] || continue
  status=${line%%$'\t'*}
  rest=${line#*$'\t'}
  case "$status" in
    A|M)
      f=$rest
      ;;
    R*)
      f=${rest#*$'\t'}
      rename_to+=("$f")
      rename_from+=("${rest%%$'\t'*}")
      ;;
    *)
      continue
      ;;
  esac
  case "$f" in
    *.test.mjs | *.test.js | *.test.cjs | *.test.ts | *.test.tsx | *.test.mts | *.spec.ts | *.spec.tsx | *.spec.mjs | *.spec.js)
      if [ -f "$ROOT/$f" ]; then
        files+=("$f")
      fi
      ;;
    *.rs)
      [ -f "$ROOT/$f" ] || continue
      if is_cargo_test "$f"; then
        files+=("$f")
      elif case "$f" in *_test.rs | *.test.rs) true ;; *) false ;; esac ||
        git diff "$BASE...HEAD" -- "$f" | grep -v '^+++' | grep -qE '^\+.*#\[(tokio::)?(test|wasm_bindgen_test|rstest|test_case)\b'; then
        files+=("$f")
      fi
      ;;
  esac
done <<EOF
$diff_lines
EOF

if [ "${#files[@]}" -eq 0 ]; then
  echo 'verify-red: no changed test files'
  exit 0
fi

# Test files the move proof matches (scripts/verify-red-moved.mjs). A failing
# helper is not verifiable: no file is kept on a guess.
moved_out=$(node "$MOVED" "$BASE") || {
  echo 'verify-red: move proof failed' >&2
  exit 2
}
matched=()
while IFS= read -r line; do
  [ -n "$line" ] && matched+=("$line")
done <<MATCHED
$moved_out
MATCHED
is_matched() {
  local m
  for m in ${matched[@]+"${matched[@]}"}; do
    [ "$m" = "$1" ] && return 0
  done
  return 1
}

echo "verify-red: extra worktree of $BASE (${#files[@]} test file group(s))"

WT=$(mktemp -d /tmp/gwen-verify-red.XXXXXX)
rmdir "$WT"
# Config files written into a checkout that is not removed on exit (the head).
tmp_configs=()
tmp_log=$(mktemp)
# Dists from the base build. Removed after a dedicated-config run.
base_build=0
clear_base_dists() {
  [ "$base_build" -eq 1 ] || return 0
  local dist
  for dist in "$WT"/packages/*/dist; do
    [ -d "$dist" ] || continue
    rm -rf "$dist"
  done
  base_build=0
}
cleanup() {
  rm -f "$tmp_log"
  git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1 || true
  rm -rf "$WT"
  if [ "${#tmp_configs[@]}" -gt 0 ]; then rm -f "${tmp_configs[@]}"; fi
}
trap cleanup EXIT

if ! git -C "$ROOT" worktree add --detach "$WT" "$BASE"; then
  echo 'verify-red: worktree add failed' >&2
  exit 2
fi

# Build outputs are not tracked. Copy the ones this checkout has (the CI job
# downloads them from the rust job) so the base runs with the same artifacts
# and a missing artifact never looks like a red test.
for artifact in "$ROOT"/packages/*/wasm "$ROOT"/packages/*/build-tools; do
  [ -d "$artifact" ] || continue
  rel_artifact=${artifact#"$ROOT"/}
  [ -e "$WT/$rel_artifact" ] && continue
  mkdir -p "$WT/$rel_artifact"
  cp -R "$artifact/." "$WT/$rel_artifact/"
done
if [ ! -f "$WT/packages/core/vitest.wasm.config.ts" ] && [ -f "$ROOT/packages/core/vitest.wasm.config.ts" ]; then
  mkdir -p "$WT/packages/core"
  cp "$ROOT/packages/core/vitest.wasm.config.ts" "$WT/packages/core/vitest.wasm.config.ts"
fi

installed=0
head_installed=0
not_red=0
skipped=0
keep_only=0

# Test-support files the PR adds: under a test or fixture directory, never
# under src/ (production code stays the base's). A test file is not support:
# copied early, it would become the base copy of a later group.
is_test_support() {
  is_cargo_test "$1" && return 1
  case "/$1" in
    */src/*) return 1 ;;
    *.test.* | *.spec.*) return 1 ;;
    */tests/* | */test/* | */__tests__/* | */fixtures/* | */__fixtures__/* | */helpers/* | */__mocks__/*) return 0 ;;
  esac
  return 1
}

support_copied=0
# copy_test_support: copy the test-support files the PR adds onto the base
# worktree. Runs once: a later group already ran with them. Returns 1 when
# nothing was copied by this call.
copy_test_support() {
  local added f copied=0
  [ "$support_copied" -eq 0 ] || return 1
  support_copied=1
  added=$(git diff --name-only --diff-filter=A "$BASE...HEAD") || return 1
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    is_test_support "$f" || continue
    [ -f "$ROOT/$f" ] || continue
    [ -e "$WT/$f" ] && continue
    mkdir -p "$WT/$(dirname "$f")"
    cp "$ROOT/$f" "$WT/$f"
    echo "verify-red: copied test-support file $f onto the base"
    copied=1
  done <<ADDED
$added
ADDED
  [ "$copied" -eq 1 ]
}

package_dir() {
  local rel="$1"
  local dir="$WT/$(dirname "$rel")"
  while true; do
    if [ -f "$dir/package.json" ]; then
      if [ "$dir" = "$WT" ]; then
        printf '%s' '.'
      else
        printf '%s' "${dir#"$WT"/}"
      fi
      return 0
    fi
    if [ "$dir" = "$WT" ] || [ "$dir" = "/" ]; then
      return 1
    fi
    dir=$(dirname "$dir")
  done
}

# pnpm install once per tree: the base worktree always, this checkout only
# when a base load failure needs a head run and it has no node_modules.
ensure_js() {
  local tree="$1"
  if [ "$tree" = "$WT" ]; then
    [ "$installed" -eq 1 ] && return 0
    installed=1
  else
    [ "$head_installed" -eq 1 ] && return 0
    head_installed=1
    [ -d "$tree/node_modules" ] && return 0
  fi
  echo "verify-red: pnpm install --frozen-lockfile in $tree"
  if ! (cd "$tree" && pnpm install --frozen-lockfile); then
    echo 'verify-red: install failed' >&2
    exit 2
  fi
}

# ensure_built <tree>: build the base before every dedicated-config run.
# A dedicated config may not alias every @gwenjs/* package. The dist is removed
# afterwards, so the next run builds again. A failed build exits 2.
ensure_built() {
  [ "$1" = "$WT" ] || return 0
  base_build=1
  echo "verify-red: pnpm build:ts in $1"
  if ! (cd "$1" && pnpm build:ts) >"$tmp_log" 2>&1; then
    tail -n 30 "$tmp_log"
    echo 'verify-red: not verifiable (pnpm build:ts failed on the base)' >&2
    exit 2
  fi
}

# dedicated_config <package dir> <path in the package>: sets $sel to the
# dedicated vitest.<name>.config.* that selects the file when the default
# config does not. Returns 1 when none does. Exits 2 when Vitest cannot tell.
dedicated_config() {
  local code=0
  sel=$(node "$JUDGE" select-config --package "$1" --file "$2") || code=$?
  [ "$code" -le 1 ] || exit 2
  return "$code"
}

# A .mjs/.js file is Vitest when it imports vitest at the top level, not when
# a string inside it mentions vitest.
is_vitest_file() {
  node "$JUDGE" is-vitest --source "$1"
}

wasm_runnable() {
  local pkg="$1"
  local config="$WT/$pkg/vitest.wasm.config.ts"
  if [ "$pkg" = "." ]; then
    config="$WT/vitest.wasm.config.ts"
  fi
  [ -f "$config" ] || return 1
  find "$WT/packages/core/wasm" -name 'gwen_core_bg.wasm' -type f -print -quit 2>/dev/null | grep -q .
}

# run_tests <tree> <file> <report> <log>: run one test file inside <tree>
# (the base worktree or this checkout). Sets $format.
run_tests() {
  local tree="$1"
  local f="$2"
  local out="$3"
  local log="$4"
  local pkg rel crate_dir stem crate
  case "$f" in
    *.test.mjs | *.test.cjs | *.test.js | *.spec.mjs | *.spec.js)
      if ! is_vitest_file "$ROOT/$f"; then
        (cd "$tree" && node --test --test-reporter=tap "$f") >"$out" 2>&1 || true
        cat "$out" >"$log"
        format=tap
        return 0
      fi
      ;;
    *.test.ts | *.test.tsx | *.test.mts | *.spec.ts | *.spec.tsx) ;;
    *.rs)
      crate_dir=$(printf '%s\n' "$f" | awk -F/ 'NF >= 2 { print $1 "/" $2; exit }')
      stem=$(basename "$f" .rs)
      if [ -z "$crate_dir" ] || [ ! -f "$tree/$crate_dir/Cargo.toml" ]; then
        echo "verify-red: no Cargo.toml for $f" >&2
        exit 2
      fi
      crate=$(awk '/^\[package\]/ { p = 1; next } /^\[/ { p = 0 } p && /^name[[:space:]]*=/ { sub(/^[^"]*"/, ""); sub(/".*$/, ""); print; exit }' "$tree/$crate_dir/Cargo.toml")
      if [ -z "$crate" ]; then
        echo "verify-red: no package name in $crate_dir/Cargo.toml" >&2
        exit 2
      fi
      # One target dir per tree: a shared CARGO_TARGET_DIR would let the head
      # run reuse the test binary built for the base.
      local target="${CARGO_TARGET_DIR:-}"
      if [ "$tree" = "$WT" ]; then
        target="$WT/target"
      fi
      # Plain output: the CI toolchain step sets CARGO_TERM_COLOR=always and
      # the judge reads the Cargo lines as text.
      if [ -n "$target" ]; then
        (cd "$tree" && CARGO_TERM_COLOR=never NO_COLOR=1 CARGO_TARGET_DIR="$target" cargo test --manifest-path "$crate_dir/Cargo.toml" -p "$crate" --test "$stem") >"$out" 2>&1 || true
      else
        (cd "$tree" && env -u CARGO_TARGET_DIR CARGO_TERM_COLOR=never NO_COLOR=1 cargo test --manifest-path "$crate_dir/Cargo.toml" -p "$crate" --test "$stem") >"$out" 2>&1 || true
      fi
      cat "$out" >"$log"
      format=cargo
      return 0
      ;;
    *)
      echo "verify-red: no runner for $f" >&2
      exit 2
      ;;
  esac
  ensure_js "$tree"
  if ! pkg=$(package_dir "$f"); then
    echo "verify-red: no package.json for $f" >&2
    exit 2
  fi
  rel="$f"
  if [ "$pkg" != "." ]; then
    rel=${f#"$pkg"/}
  fi
  : >"$out"
  if [[ "$f" == */tests/integration-wasm/* ]]; then
    (cd "$tree/$pkg" && pnpm exec vitest run --config vitest.wasm.config.ts --reporter=json --outputFile "$out" "$rel") >"$log" 2>&1 || true
  elif [[ "$rel" == bench/*.test.ts || "$rel" == bench/*.test.tsx || "$rel" == bench/*.test.mts ]]; then
    # The package config excludes bench/**. --dir bench does not select those
    # files when the config uses test projects. A one-off config includes them.
    # The unit suite is unchanged.
    # Written next to the package config so ../../vitest.aliases.ts resolves.
    # Those aliases point @gwenjs/* at source. The package dist is not built here.
    local cfg
    cfg="$tree/$pkg/vr-bench.config.ts"
    tmp_configs+=("$cfg")
    cat >"$cfg" <<'CFG'
import { defineConfig } from "vitest/config";
import { gwenSourceAliases } from "../../vitest.aliases.ts";

const alias = gwenSourceAliases();

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        define: { __GWEN_DEV__: "true" },
        test: {
          name: "dev",
          environment: "node",
          include: ["bench/**/*.test.ts", "bench/**/*.test.tsx", "bench/**/*.test.mts"],
          exclude: ["**/node_modules/**", "**/dist/**"],
        },
      },
    ],
  },
});
CFG
    (cd "$tree/$pkg" && pnpm exec vitest run --config "$cfg" --reporter=json --outputFile "$out" "$rel") >"$log" 2>&1 || true
    rm -f "$cfg"
  elif dedicated_config "$tree/$pkg" "$rel"; then
    ensure_built "$tree"
    echo "verify-red: $f runs with $pkg/$sel"
    (cd "$tree/$pkg" && pnpm exec vitest run --config "$sel" --reporter=json --outputFile "$out" "$rel") >"$log" 2>&1 || true
    if [ "$tree" = "$WT" ]; then clear_base_dists; fi
  else
    # A package with no vitest config of its own whose script names one
    # (examples/*: example:test) runs with that config, merged with the
    # @gwenjs/* source aliases. Written next to it so vitest/config resolves.
    local cfg_code=0 ecfg="$tree/$pkg/vr-example.config.mjs"
    tmp_configs+=("$ecfg")
    node "$JUDGE" vitest-config --package "$tree/$pkg" --tree "$tree" --out "$ecfg" || cfg_code=$?
    if [ "$cfg_code" -eq 0 ]; then
      (cd "$tree/$pkg" && pnpm exec vitest run --config vr-example.config.mjs --reporter=json --outputFile "$out" "$rel") >"$log" 2>&1 || true
      rm -f "$ecfg"
    elif [ "$cfg_code" -eq 1 ]; then
      (cd "$tree/$pkg" && pnpm exec vitest run --reporter=json --outputFile "$out" "$rel") >"$log" 2>&1 || true
    else
      exit 2
    fi
  fi
  format=vitest
}

# judge_file <file> <base report> <base snapshot> [head report]: prints the
# judge lines and sets $judge_out and $judge_code.
judge_file() {
  local rel="$1"
  local base_report="$2"
  local base_snapshot="$3"
  local head_report="${4:-}"
  local args=(judge --source "$ROOT/$rel" --file "$rel" --format "$format" --report "$base_report")
  if [ -n "$base_snapshot" ]; then
    args+=(--base "$base_snapshot")
  fi
  if [ -n "$head_report" ]; then
    args+=(--head-report "$head_report")
  fi
  if [ -n "$base_run" ]; then
    args+=(--base-run "$base_run")
  fi
  judge_code=0
  judge_out=$(node "$JUDGE" "${args[@]}" 2>&1) || judge_code=$?
  printf '%s\n' "$judge_out"
}

apply_judge() {
  local rel="$1"
  if [ "$judge_code" -eq 2 ] || [ "$judge_code" -eq 3 ]; then
    echo "verify-red: not verifiable $rel"
    exit 2
  fi
  local line
  while IFS= read -r line; do
    case "$line" in
      KEEP\ *)
        echo "::warning::verify-red: $rel keeps ${line#KEEP } without a red proof"
        echo "verify-red: warning $rel keeps ${line#KEEP } (on the base, dynamic, or not run)"
        ;;
      WARN\ *)
        echo "::warning::verify-red: $rel ${line#WARN }"
        echo "verify-red: warning $rel ${line#WARN }"
        ;;
    esac
  done <<JUDGE_LINES
$judge_out
JUDGE_LINES
  if [ "$judge_code" -eq 0 ]; then
    # No new name: nothing was proven red, every name was only kept.
    if [ "$has_new" -eq 0 ]; then
      echo "verify-red: KEEP-ONLY $rel (no new test name)"
      keep_only=$((keep_only + 1))
      return 0
    fi
    echo "verify-red: RED $rel"
    return 0
  fi
  local printed=0
  while IFS= read -r line; do
    case "$line" in
      PASS\ *)
        echo "verify-red: NOT RED $rel :: ${line#PASS }"
        printed=1
        ;;
      ABSENT\ *)
        echo "verify-red: NOT RED $rel :: ${line#ABSENT } (new name not run)"
        printed=1
        ;;
    esac
  done <<JUDGE_LINES
$judge_out
JUDGE_LINES
  if [ "$printed" -eq 0 ]; then
    echo "verify-red: NOT RED $rel"
  fi
  not_red=$((not_red + 1))
}

for f in "${files[@]}"; do
  echo "verify-red: group $f"
  if is_matched "$f"; then
    # moveProof matched every added line of the file to a removed line.
    echo "verify-red: KEEP-ONLY $f"
    keep_only=$((keep_only + 1))
    continue
  fi
  case "$f" in
    *.rs)
      if ! is_cargo_test "$f"; then
        # Inline #[cfg(test)] tests run with the whole crate: no per-name run.
        echo "::warning::verify-red: $f adds inline Rust tests; not verifiable by test name"
        echo "verify-red: KEEP-ONLY $f (inline Rust tests: not verifiable by test name)"
        keep_only=$((keep_only + 1))
        continue
      fi
      ;;
  esac
  base_snapshot=""
  base_file=$f
  if old=$(base_of "$f"); then
    base_file=$old
  fi
  if [ -f "$WT/$base_file" ]; then
    # Keep the file name: the judge picks its scanner from the extension.
    snap_dir=$(mktemp -d "${TMPDIR:-/tmp}/vr-base.XXXXXX")
    base_snapshot="$snap_dir/$(basename "$f")"
    cp "$WT/$base_file" "$base_snapshot"
  fi
  if ! classified=$(node "$JUDGE" classify --source "$ROOT/$f" ${base_snapshot:+--base "$base_snapshot"} 2>&1); then
    # No describe/it/test call in the file: its tests come from a helper,
    # which this check does not read. Nothing here can be judged.
    echo "::warning::verify-red: $f has no test call to judge"
    echo "verify-red: warning $f has no test call to judge ($classified)"
    skipped=$((skipped + 1))
    [ -n "$base_snapshot" ] && rm -rf "$(dirname "$base_snapshot")"
    continue
  fi
  has_new=0
  if printf '%s\n' "$classified" | grep -q '^NEW '; then
    has_new=1
  fi
  if is_cargo_test "$f" && [ "$has_new" -eq 0 ] && printf '%s\n' "$classified" | grep -q '^NEW-WASM '; then
    # Every new test is #[wasm_bindgen_test] or cfg(target_arch = "wasm32"):
    # a native cargo run never reports it.
    echo "::warning::verify-red: $f adds wasm-only Rust tests; not verifiable natively"
    echo "verify-red: KEEP-ONLY $f (wasm-only Rust tests: not verifiable natively)"
    keep_only=$((keep_only + 1))
    [ -n "$base_snapshot" ] && rm -rf "$(dirname "$base_snapshot")"
    continue
  fi
  if old=$(base_of "$f") && cmp -s "$ROOT/$f" "$WT/$old"; then
    # Byte-for-byte move. An edit can hide a new test behind an aliased runner
    # the scan does not see, so only an identical file skips the run.
    echo "verify-red: KEEP-ONLY $f"
    keep_only=$((keep_only + 1))
    [ -n "$base_snapshot" ] && rm -rf "$(dirname "$base_snapshot")"
    continue
  fi

  case "$f" in
    */tests/integration-wasm/*)
      pkg=""
      if pkg=$(package_dir "$f"); then
        :
      else
        pkg=""
      fi
      runnable=1
      if [ -z "$pkg" ] || ! wasm_runnable "$pkg"; then
        runnable=0
      fi
      if [ "$runnable" -eq 0 ]; then
        if [ "$has_new" -eq 1 ]; then
          echo "verify-red: not verifiable $f (wasm config or artifact missing)"
          exit 2
        fi
        echo "::warning::verify-red: $f wasm is not verifiable; every test name already exists on the base"
        echo "verify-red: warning $f wasm not verifiable, names already on the base"
        skipped=$((skipped + 1))
        continue
      fi
      ;;
  esac

  mkdir -p "$WT/$(dirname "$f")"
  cp "$ROOT/$f" "$WT/$f"
  log=$(mktemp)
  report=$(mktemp)
  format=""
  base_run=""
  head_report=""
  run_tests "$WT" "$f" "$report" "$log"
  cat "$log"
  judge_file "$f" "$report" "$base_snapshot"
  if { [ "$judge_code" -eq 3 ] || [ "$judge_code" -eq 4 ]; } && copy_test_support; then
    # The file may only miss a fixture or helper the PR adds: judge it on the
    # base again, with those files and the base's production code.
    echo "verify-red: $f does not load or runs no test on the base; running it on the base with the PR's test-support files"
    run_tests "$WT" "$f" "$report" "$log"
    cat "$log"
    judge_file "$f" "$report" "$base_snapshot"
  fi
  if [ "$judge_code" -eq 3 ] || [ "$judge_code" -eq 4 ]; then
    # The file does not load on the base (for example it imports a module
    # this PR adds). Run it on this checkout: when it loads here, every new
    # name it reports counts red; when it fails here too, it needs something
    # neither tree has (a WASM build) and is not verifiable. Exit 4: a Cargo
    # target that runs no test on the base; 0 tests on the head too is 5.
    echo "verify-red: $f does not load or runs no test on the base; running it on the head"
    head_report=$(mktemp)
    run_tests "$ROOT" "$f" "$head_report" "$log"
    cat "$log"
    judge_file "$f" "$report" "$base_snapshot" "$head_report"
  fi
  if [ "$judge_code" -eq 1 ] && [ -n "$base_snapshot" ] &&
    printf '%s\n' "$judge_out" | grep -q '(runner name not in source)$'; then
    # A passing name the scan cannot place: run the base copy on the base.
    # A name that passes there too is an old test (a helper's) and only warns.
    echo "verify-red: $f has passing names outside the source; running the base copy on the base"
    base_run=$(mktemp)
    cp "$base_snapshot" "$WT/$f"
    run_tests "$WT" "$f" "$base_run" "$log"
    cp "$ROOT/$f" "$WT/$f"
    judge_file "$f" "$report" "$base_snapshot" "$head_report"
    rm -f "$base_run"
  fi
  [ -n "$head_report" ] && rm -f "$head_report"
  if [ "$judge_code" -eq 5 ]; then
    echo "::warning::verify-red: $f runs no test natively on the base or the head; not verifiable"
    echo "verify-red: KEEP-ONLY $f (no test runs natively on the base or the head)"
    keep_only=$((keep_only + 1))
    rm -f "$log" "$report"
    [ -n "$base_snapshot" ] && rm -rf "$(dirname "$base_snapshot")"
    continue
  fi
  apply_judge "$f"
  rm -f "$log" "$report"
  if [ -n "$base_snapshot" ]; then
    rm -rf "$(dirname "$base_snapshot")"
  fi
done

if [ "$not_red" -ne 0 ]; then
  echo "verify-red: $not_red group(s) were not red"
  exit 1
fi
if [ "$skipped" -ne 0 ]; then
  echo "verify-red: $skipped group(s) were not verifiable and were not counted red"
fi
if [ "$keep_only" -ne 0 ]; then
  echo "verify-red: $keep_only group(s) had no new test name (KEEP-ONLY)"
  echo 'verify-red: every checked group with a new test name failed on the base'
  exit 0
fi
echo 'verify-red: every checked test group failed on the base'
exit 0
