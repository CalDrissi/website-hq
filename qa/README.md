# QA gate

The Quality gate for Website HQ (owner: **qa-verify** agent). Runs the production
**build** + **lint** and reports pass/fail. The exit code *is* the gate.

## Run locally

```bash
bash qa/qa-gate.sh          # gate the repo-root app
bash qa/self-test.sh        # prove the gate itself still gates (pass/fail/skip)
```

## What it does

- Auto-detects steps from the target `package.json`. A step runs only if its npm
  script exists (`build`, `lint`); a missing script is reported `n/a` and does not fail.
- Picks `pnpm` when the repo has a `pnpm-lock.yaml`, else `npm`.
- Tees each step's output to `qa/.qa-logs/<step>.log` (gitignored) and prints a summary.
- Exits `1` if any step that ran failed, else `0`.

### No app yet? (soft-skip)

Until **app-infra** lands a root `package.json`, there is nothing to build, so the gate
**soft-skips green** (exit 0) with a clear notice — Foundation PRs don't go falsely red.
Set `QA_REQUIRE_APP=1` to turn a missing app into a hard failure instead. The gate
lights up automatically the moment a root `package.json` with a `build`/`lint` script appears.

## Env knobs

| var             | default        | meaning                                            |
| --------------- | -------------- | -------------------------------------------------- |
| `QA_TARGET_DIR` | repo root      | dir whose `package.json` to gate                   |
| `QA_STEPS`      | `build lint`   | space-separated steps to run                       |
| `QA_REQUIRE_APP`| `0`            | `1` = fail when no app/build script is found       |

## CI

`.github/workflows/qa-gate.yml` runs on every `pull_request`:

- **gate** — installs deps (if a lockfile exists) and runs `qa/qa-gate.sh`; uploads logs.
- **self-test** — runs `qa/self-test.sh`, asserting the gate returns green on the pass
  fixture, red on the fail fixture, and soft-skips on a missing app.

Fixtures live in `qa/_stub/{pass,fail}` and need no dependency install.
