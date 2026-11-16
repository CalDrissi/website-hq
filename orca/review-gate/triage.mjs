#!/usr/bin/env node
// Website HQ review gate — triage/summarize Kody findings back to the authoring agent.
// Owner: code-review-gate agent.
//
// Takes a Kody review payload (see fixtures/sample-review.json for the shape),
// groups findings by severity, decides a merge verdict that mirrors
// kodus-config.yml (isRequestChangesActive + severityLevelFilter: medium), and
// prints a per-agent rollup routed to the PR's authoring fleet agent.
//
// Usage:
//   node orca/review-gate/triage.mjs [payload.json]      # defaults to the stub fixture
//   cat payload.json | node orca/review-gate/triage.mjs -
//   node orca/review-gate/triage.mjs payload.json --json # machine-readable output
//
// Until live Kodus is wired (no KODUS_* key yet, 0 PRs open), feed it the stub
// fixture. The input is the integration seam: whatever pulls a real Kody review
// (gh PR comments via github-integration, or the Kodus API) writes this JSON.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SEVERITY_ORDER = ["critical", "high", "medium", "low"];
const BLOCKING = new Set(["critical", "high"]); // matches isRequestChangesActive gate
const MIN_SURFACED = "medium"; // matches suggestionControl.severityLevelFilter

function parseArgs(argv) {
  const args = argv.slice(2);
  const json = args.includes("--json");
  const positional = args.filter((a) => a !== "--json");
  return { json, input: positional[0] ?? resolve(__dirname, "fixtures/sample-review.json") };
}

function loadPayload(input) {
  const raw = input === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(input), "utf8");
  return JSON.parse(raw);
}

// Resolve the authoring agent from the PR head branch (agent/<name>), cross-checked
// against the fleet roster so we never route to a branch that isn't a real agent.
function resolveAuthor(headBranch) {
  const name = typeof headBranch === "string" && headBranch.startsWith("agent/")
    ? headBranch.slice("agent/".length)
    : null;
  let known = false;
  try {
    const roster = JSON.parse(readFileSync(resolve(__dirname, "../agents.json"), "utf8"));
    known = roster.agents?.some((a) => a.name === name) ?? false;
  } catch {
    /* roster unreadable — fall back to branch-derived name */
  }
  return { branch: headBranch ?? "(unknown)", name, known };
}

function triage(payload) {
  const pr = payload.pullRequest ?? {};
  const review = payload.review ?? {};
  const findings = Array.isArray(review.findings) ? review.findings : [];
  const author = resolveAuthor(pr.headBranch);

  const bySeverity = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, []]));
  for (const f of findings) {
    const sev = SEVERITY_ORDER.includes(f.severity) ? f.severity : "low";
    bySeverity[sev].push(f);
  }

  const blockers = SEVERITY_ORDER.filter((s) => BLOCKING.has(s)).flatMap((s) => bySeverity[s]);
  const verdict = blockers.length > 0 ? "BLOCK" : "PASS";

  return { pr, review, author, findings, bySeverity, blockers, verdict };
}

function renderMarkdown(t) {
  const { pr, author, bySeverity, blockers, verdict } = t;
  const counts = SEVERITY_ORDER.map((s) => `${s} ${bySeverity[s].length}`).join(" · ");
  const authorLine = author.name
    ? `@${author.name}${author.known ? "" : " (⚠️ not in fleet roster)"}`
    : `${author.branch} (⚠️ non-agent branch)`;
  const emoji = verdict === "BLOCK" ? "🔴" : "🟢";

  const lines = [
    `## ${emoji} Review gate — ${verdict}`,
    ``,
    `**PR:** #${pr.number ?? "?"} ${pr.title ?? ""}`.trimEnd(),
    `**Authoring agent:** ${authorLine}  (\`${author.branch}\` → \`${pr.baseBranch ?? "main"}\`)`,
    `**Findings:** ${counts}`,
    ``,
    verdict === "BLOCK"
      ? `❌ ${blockers.length} critical/high finding(s) must be addressed before merge.`
      : `✅ No critical/high findings. Medium items below are advisory.`,
    ``,
  ];

  // Surface medium+ in detail; keep low as a one-line tail (per severity filter).
  const minIdx = SEVERITY_ORDER.indexOf(MIN_SURFACED);
  for (const sev of SEVERITY_ORDER.slice(0, minIdx + 1)) {
    const items = bySeverity[sev];
    if (!items.length) continue;
    lines.push(`### ${sev.toUpperCase()} (${items.length})`);
    for (const f of items) {
      lines.push(`- **${f.title}** — \`${f.file}:${f.line}\` _(${f.category})_`);
      if (f.suggestion) lines.push(`  - ↳ ${f.suggestion}`);
    }
    lines.push(``);
  }
  const lows = bySeverity.low.length;
  if (lows) lines.push(`_+ ${lows} low-severity item(s) in the full Kody report._`);

  return lines.join("\n");
}

function main() {
  const { json, input } = parseArgs(process.argv);
  let payload;
  try {
    payload = loadPayload(input);
  } catch (err) {
    console.error(`triage: could not read payload (${input}): ${err.message}`);
    process.exit(2);
  }
  const t = triage(payload);

  if (json) {
    console.log(JSON.stringify({
      verdict: t.verdict,
      author: t.author,
      counts: Object.fromEntries(SEVERITY_ORDER.map((s) => [s, t.bySeverity[s].length])),
      blockers: t.blockers,
    }, null, 2));
  } else {
    console.log(renderMarkdown(t));
  }

  // Exit non-zero on BLOCK so CI / the orchestrator can gate on it.
  process.exit(t.verdict === "BLOCK" ? 1 : 0);
}

main();
