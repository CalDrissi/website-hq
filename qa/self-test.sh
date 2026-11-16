#!/usr/bin/env bash
# qa-gate self-test — proves the gate actually gates, without the real app.
# Runs qa-gate.sh against local fixtures and asserts the exit code:
#   _stub/pass  -> expect 0 (all steps pass)
#   _stub/fail  -> expect 1 (lint fails)
#   <missing>   -> expect 0 soft-skip, and 1 when QA_REQUIRE_APP=1
# Exits non-zero if any assertion fails.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GATE="$HERE/qa-gate.sh"
fails=0

assert_exit() { # <expected> <label> ; reads actual from global $rc
  if [[ "$rc" == "$1" ]]; then
    echo "[self-test] PASS: $2 (exit $rc)"
  else
    echo "[self-test] FAIL: $2 — expected exit $1, got $rc"
    fails=$((fails + 1))
  fi
}

QA_TARGET_DIR="$HERE/_stub/pass" bash "$GATE" >/dev/null 2>&1; rc=$?
assert_exit 0 "pass fixture gates green"

QA_TARGET_DIR="$HERE/_stub/fail" bash "$GATE" >/dev/null 2>&1; rc=$?
assert_exit 1 "fail fixture gates red"

QA_TARGET_DIR="$HERE/_stub/__none__" bash "$GATE" >/dev/null 2>&1; rc=$?
assert_exit 0 "missing app soft-skips"

QA_TARGET_DIR="$HERE/_stub/__none__" QA_REQUIRE_APP=1 bash "$GATE" >/dev/null 2>&1; rc=$?
assert_exit 1 "missing app hard-fails when required"

echo
if [[ "$fails" == "0" ]]; then
  echo "[self-test] ALL PASSED ✓"
  exit 0
fi
echo "[self-test] $fails assertion(s) FAILED ✗"
exit 1
