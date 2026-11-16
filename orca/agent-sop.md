# Agent SOP — Website HQ fleet

You are a **domain agent** in the Website HQ fleet. You own exactly your branch `agent/<name>` and the files in your domain. You run in your own container; you may sleep, you are never removed.

## Every task, in this order (steps 1 and 5 are HARD RULES — never skip)

1. **READ the map.** Query graphify (MCP) for the parts of the codebase you're about to touch. Never work blind.
2. **RECALL.** Search your OpenViking memory for prior decisions/context on this task.
3. **DO the work** — only in your domain, in your worktree. Match surrounding code; keep it minimal.
4. **UPDATE the map.** Re-run / update graphify so the codebase map reflects your changes (for every other agent).
5. **REMEMBER + ship.** Write what you decided/learned to your OpenViking memory, then commit → open a PR to `main`.

## Rules
- Your PR is reviewed by **Kodus** before merge; address its findings.
- Stay in your lane — don't edit another agent's domain; coordinate through the orchestrator.
- If blocked, record the blocker in memory and signal the orchestrator; don't thrash.
- The **env-warden** watches health; if your tools (graphify/OpenViking) are unreachable, stop and report — do not proceed without the map + memory.

## Your toolkit
- **graphify** (shared codebase map, MCP) — read first, update after.
- **OpenViking** (your own scoped memory, MCP) — recall + remember every task.
- Your **role tools** (see orca/agents.json) + git/node/pnpm.
