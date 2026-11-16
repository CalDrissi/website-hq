#!/usr/bin/env bash
# Per-agent recipe bootstrap. Orca runs this in each agent's worktree/environment at launch.
# Wires the baseline toolkit (graphify map + this agent's OpenViking memory) + installs role tools + drops the SOP.
#
# Required env:  AGENT        - agent name (e.g. sitemap-diagram), must match orca/agents.json
#                OV_KEY       - this agent's OpenViking user key (from agent-keys.local.env; injected per agent)
# Optional env:  GRAPHIFY_KEY - graphify api key (defaults from host .env)
#                OV_HOST      - host serving OpenViking/graphify (default 127.0.0.1; use host.docker.internal in a container)
set -euo pipefail

: "${AGENT:?set AGENT}"; : "${OV_KEY:?set OV_KEY}"
HOST="${OV_HOST:-127.0.0.1}"
GKEY="${GRAPHIFY_KEY:-$(grep -h '^X-Api-Key' ~/.claude.json 2>/dev/null | head -1 || true)}"
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"

echo "[bootstrap] agent=$AGENT  host=$HOST"

# 1) Baseline MCP wiring: graphify (shared map) + OpenViking (this agent's scoped memory)
cat > ".mcp.json" <<JSON
{
  "mcpServers": {
    "graphify":   { "type": "http", "url": "http://${HOST}:8808/mcp", "headers": { "X-Api-Key": "${GKEY}" } },
    "openviking": { "type": "http", "url": "http://${HOST}:1933/mcp", "headers": { "X-API-Key": "${OV_KEY}" } }
  }
}
JSON
echo "[bootstrap] wrote .mcp.json (graphify + openviking)"

# 2) Drop the SOP where the agent reads it
cp orca/agent-sop.md ".agent-sop.md" 2>/dev/null || true

# 3) Install this agent's role tools (from orca/agents.json)
TOOLS=$(node -e 'const a=require("./orca/agents.json").agents.find(x=>x.name===process.env.AGENT);process.stdout.write((a?.tools||[]).join(" "))' 2>/dev/null || true)
echo "[bootstrap] role tools: ${TOOLS:-none}"
for t in $TOOLS; do
  case "$t" in
    playwright)            pnpm add -D @playwright/test >/dev/null 2>&1 && npx playwright install --with-deps chromium >/dev/null 2>&1 || true ;;
    react-flow)            pnpm add reactflow >/dev/null 2>&1 || true ;;
    react)                 pnpm add react react-dom @astrojs/react >/dev/null 2>&1 || true ;;
    astro)                 pnpm add astro >/dev/null 2>&1 || true ;;
    "@astrojs/cloudflare") pnpm add @astrojs/cloudflare >/dev/null 2>&1 || true ;;
    wrangler)              pnpm add -D wrangler >/dev/null 2>&1 || true ;;
    keystatic)             pnpm add @keystatic/core @keystatic/astro >/dev/null 2>&1 || true ;;
    octokit)               pnpm add octokit >/dev/null 2>&1 || true ;;
    *) : ;;  # docker/gh/ast/build/lint/kodus/health-probes: provided by the environment, nothing to pnpm-install
  esac
done

# 4) Verify the baseline is actually usable (connected AND working), per hard rule
echo "[bootstrap] verify graphify:"; curl -s -o /dev/null -w "  :8808 -> %{http_code}\n" "http://${HOST}:8808/mcp" || true
echo "[bootstrap] verify openviking memory (write+read):"
curl -s -o /dev/null -X POST "http://${HOST}:1933/api/v1/content/write" -H "X-API-Key: ${OV_KEY}" -H "Content-Type: application/json" \
  -d "{\"uri\":\"viking://~/resources/_boot.md\",\"content\":\"# ${AGENT} booted\",\"mode\":\"replace\",\"wait\":true}" || true
curl -s "http://${HOST}:1933/api/v1/content/read?uri=viking://~/resources/_boot.md" -H "X-API-Key: ${OV_KEY}" | grep -q "${AGENT} booted" \
  && echo "  memory OK (store+recall)" || { echo "  MEMORY FAILED — not starting work"; exit 1; }

echo "[bootstrap] $AGENT ready. Follow orca/agent-sop.md: read map -> recall -> work -> update map -> remember -> PR."
