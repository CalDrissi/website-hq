#!/usr/bin/env bash
# qa-gate — Website HQ Quality gate (owner: qa-verify agent).
# Runs the production build + lint for the app, captures output, and reports pass/fail.
# Exit code is the gate: 0 = all configured steps passed (or soft-skipped), 1 = a step failed.
#
# Steps are AUTO-DETECTED from the target package.json. A step runs only if its npm
# script is defined; otherwise it is reported as "n/a" and does not fail the gate.
#   build : the `build` script  (production build — must be clean to ship)
#   lint  : the `lint`  script  (static analysis — must be clean to ship)
#
# Until app-infra lands a root package.json, the gate SOFT-SKIPS (exit 0) with a clear
# notice so Foundation PRs that legitimately have no app yet do not go red. Set
# QA_REQUIRE_APP=1 to make a missing app a hard failure instead.
#
# Env:
#   QA_TARGET_DIR   dir containing the package.json to gate (default: repo root)
#   QA_REQUIRE_APP  1 = fail if no package.json/build script found (default: 0, soft-skip)
#   QA_STEPS        space-separated step list to run (default: "build lint")
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
TARGET="${QA_TARGET_DIR:-$ROOT}"
REQUIRE_APP="${QA_REQUIRE_APP:-0}"
STEPS="${QA_STEPS:-build lint}"
LOG_DIR="$ROOT/qa/.qa-logs"

say() { echo "[qa-gate] $*"; }

mkdir -p "$LOG_DIR"
rm -f "$LOG_DIR"/*.log 2>/dev/null || true

PKG="$TARGET/package.json"
if [[ ! -f "$PKG" ]]; then
  if [[ "$REQUIRE_APP" == "1" ]]; then
    say "FAIL: no package.json at $TARGET (QA_REQUIRE_APP=1)."
    exit 1
  fi
  say "SKIP: no package.json at $TARGET yet — app scaffold (app-infra) not merged."
  say "SKIP: gate is a no-op until the app lands. Set QA_REQUIRE_APP=1 to hard-fail instead."
  exit 0
fi

# Pick the package manager: pnpm if the repo uses it, else npm.
if [[ -f "$TARGET/pnpm-lock.yaml" || -f "$ROOT/pnpm-lock.yaml" ]] && command -v pnpm >/dev/null 2>&1; then
  PM="pnpm"
else
  PM="npm"
fi
say "target=$TARGET  pm=$PM  steps=[$STEPS]"

# True if the named npm script exists in the target package.json.
has_script() {
  node -e 'const s=require(process.argv[1]).scripts||{};process.exit(s[process.argv[2]]?0:1)' \
    "$PKG" "$1" >/dev/null 2>&1
}

declare -a NAMES STATES DURS
overall=0
ran_any=0

for step in $STEPS; do
  if ! has_script "$step"; then
    NAMES+=("$step"); STATES+=("n/a"); DURS+=("-")
    say "· $step: n/a (no \"$step\" script defined)"
    continue
  fi
  ran_any=1
  log="$LOG_DIR/$step.log"
  say "▶ $step: $PM run $step"
  start=$(date +%s)
  if ( cd "$TARGET" && $PM run "$step" ) >"$log" 2>&1; then
    state="pass"
  else
    state="FAIL"; overall=1
  fi
  end=$(date +%s)
  dur="$((end - start))s"
  NAMES+=("$step"); STATES+=("$state"); DURS+=("$dur")
  if [[ "$state" == "FAIL" ]]; then
    say "✗ $step FAILED (${dur}). Last 20 log lines:"
    tail -n 20 "$log" | sed 's/^/    /'
  else
    say "✓ $step passed (${dur})."
  fi
done

echo
say "──────── QA GATE SUMMARY ────────"
for i in "${!NAMES[@]}"; do
  printf '[qa-gate]   %-6s %-5s %s\n' "${NAMES[$i]}" "${STATES[$i]}" "${DURS[$i]}"
done
say "logs: $LOG_DIR"

if [[ "$ran_any" == "0" ]]; then
  if [[ "$REQUIRE_APP" == "1" ]]; then
    say "FAIL: no build/lint scripts defined (QA_REQUIRE_APP=1)."
    exit 1
  fi
  say "SKIP: no build/lint scripts defined yet — nothing to gate."
  exit 0
fi

if [[ "$overall" == "0" ]]; then
  say "RESULT: PASS ✓"
else
  say "RESULT: FAIL ✗"
fi
exit "$overall"
