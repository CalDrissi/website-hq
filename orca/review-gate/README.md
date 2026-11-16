# Review gate — Website HQ fleet

Owner: **code-review-gate** agent (branch `agent/code-review-gate`).

The gate makes sure **every fleet PR into `main` is reviewed by Kody** (Kodus'
review bot) and that its findings are triaged and routed back to the agent that
opened the PR.

## Pieces

| File | Role |
|------|------|
| [`../../kodus-config.yml`](../../kodus-config.yml) | Repo-root Kodus config. Turns on automated review for every `agent/<name> → main` PR, enables bug/perf/security/business-logic review, CI evidence, risk routing, and a `medium` severity floor. Schema v2.0 ([canonical ref](https://github.com/kodustech/kodus-ai/blob/main/default-kodus-config.yml)). |
| `triage.mjs` | Takes a Kody review payload, groups findings by severity, resolves the authoring agent from the PR head branch (roster-checked against `orca/agents.json`), and prints a per-agent rollup + merge verdict. |
| `fixtures/sample-review.json` | **Local stub** of a Kody payload used to develop/test triage until live Kodus is wired. |

## Flow

```
agent/<name> opens PR → main
        │
        ▼
kodus-config.yml ⇒ Kody auto-reviews (no manual trigger)
        │  findings + PR summary posted on the PR
        ▼
triage.mjs <payload.json>  ⇒  severity rollup + verdict routed to @<name>
        │
        ├─ BLOCK (critical/high present)  → exit 1, author fixes & re-pushes
        └─ PASS  (medium/low only)        → exit 0, advisory notes
```

## Running the triage

```bash
# Default: the stub fixture (dev/offline)
node orca/review-gate/triage.mjs

# A real payload file, or piped on stdin
node orca/review-gate/triage.mjs path/to/kody-review.json
cat kody-review.json | node orca/review-gate/triage.mjs -

# Machine-readable (verdict + counts + blockers)
node orca/review-gate/triage.mjs path/to/kody-review.json --json
```

Exit code is `1` on **BLOCK** and `0` on **PASS**, so CI or the orchestrator can
gate merges on it.

## Verdict rule

Mirrors `kodus-config.yml`: `isRequestChangesActive` + `severityLevelFilter: medium`.

- **BLOCK** — any `critical` or `high` finding. Must be addressed before merge.
- **PASS** — only `medium`/`low`. Medium surfaced in detail; low summarised.

## Integration seam (the one thing left to wire)

`triage.mjs` reads a JSON payload. Today that's the stub fixture. In production the
same JSON is produced by whatever pulls a **real** Kody review:

1. **Kody PR comments** via the `github-integration` agent (`gh`/octokit) — parse
   Kody's review comment thread into the `{pullRequest, review:{findings[]}}` shape, **or**
2. the **Kodus API** once a `KODUS_*` credential exists in `agent-keys.local.env`.

The payload shape (`fixtures/sample-review.json`) is the contract; either source fills it.

## Current blocker (2026-11-16)

- **No live Kodus credentials** in `agent-keys.local.env` and **no `kodus` MCP** in
  `.mcp.json` yet — so the gate can't call live Kody. Built against the stub.
- **0 PRs open to `main`**; `app-infra` (scaffold, the dependency root) and
  `design-tokens` are still `working`, not merged — nothing to triage for real yet.
- `kodus-config.yml` is live at repo root and will take effect the moment Kodus is
  installed on the repo (it only activates via `kodusConfigFileOverridesWebPreferences: true`).

Status is recorded in this agent's OpenViking memory; unblock = Kodus creds/MCP
wired **and** the first real PR lands.
