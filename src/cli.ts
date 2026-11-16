#!/usr/bin/env node
/**
 * cf-hq — surface and drive Cloudflare Pages deploys per site from the terminal.
 *
 *   cf-hq status [site]        Normalized deploy status (all sites, or one)
 *   cf-hq deploys <site>       Recent deployment history for a site
 *   cf-hq trigger <site>       Trigger a new build (deploy hook or API)
 *   cf-hq retry <site> <id>    Retry a deployment
 *   cf-hq rollback <site> <id> Roll production back to a deployment
 *
 * Runs against the stub automatically when CF_ACCOUNT_ID / CF_API_TOKEN are
 * unset, so it is useful before live credentials exist. `--json` emits machine
 * output for all commands.
 */

import { createDeployStatusService } from "./factory.js";
import type { SiteDeployStatus } from "./types.js";

const STATE_LABEL: Record<SiteDeployStatus["state"], string> = {
  live: "● live",
  building: "◐ building",
  deploying: "◑ deploying",
  queued: "○ queued",
  failed: "✖ failed",
  canceled: "– canceled",
  skipped: "– skipped",
  none: "· no deploys",
  unknown: "? unknown",
};

async function main(argv: string[]): Promise<number> {
  const json = argv.includes("--json");
  const args = argv.filter((a) => a !== "--json");
  const [command, ...rest] = args;

  const { service, usingStub } = createDeployStatusService();
  const banner = usingStub ? "(stub — no Cloudflare credentials configured)" : "(live Cloudflare API)";

  switch (command) {
    case undefined:
    case "status": {
      const site = rest[0];
      const statuses = site ? [await service.getSiteStatus(site)] : await service.getAllSiteStatuses();
      if (json) {
        printJson(statuses);
      } else {
        console.log(`Deploy status ${banner}\n`);
        for (const s of statuses) printStatus(s);
        if (statuses.length === 0) console.log("  No sites configured.");
      }
      return 0;
    }

    case "deploys": {
      const site = requireArg(rest[0], "site");
      const history = await service.getSiteHistory(site);
      if (json) {
        printJson(history);
      } else {
        console.log(`Recent deployments for "${site}" ${banner}\n`);
        for (const d of history) {
          const stage = d.latest_stage ? `${d.latest_stage.name}/${d.latest_stage.status}` : "unknown";
          console.log(`  ${d.short_id}  ${d.environment.padEnd(10)} ${stage.padEnd(18)} ${d.created_on}`);
        }
        if (history.length === 0) console.log("  No deployments.");
      }
      return 0;
    }

    case "trigger": {
      const site = requireArg(rest[0], "site");
      const result = await service.triggerDeploy(site);
      if (json) printJson(result);
      else console.log(`Triggered build for "${site}" via ${result.method} ${banner}`);
      return 0;
    }

    case "retry": {
      const site = requireArg(rest[0], "site");
      const id = requireArg(rest[1], "deployment-id");
      const status = await service.retryDeploy(site, id);
      if (json) printJson(status);
      else {
        console.log(`Retried ${id} for "${site}" ${banner}\n`);
        printStatus(status);
      }
      return 0;
    }

    case "rollback": {
      const site = requireArg(rest[0], "site");
      const id = requireArg(rest[1], "deployment-id");
      const status = await service.rollbackDeploy(site, id);
      if (json) printJson(status);
      else {
        console.log(`Rolled "${site}" back to ${id} ${banner}\n`);
        printStatus(status);
      }
      return 0;
    }

    case "help":
    case "--help":
    case "-h":
      printUsage();
      return 0;

    default:
      console.error(`Unknown command: ${command}\n`);
      printUsage();
      return 1;
  }
}

function printStatus(s: SiteDeployStatus): void {
  const label = STATE_LABEL[s.state];
  const url = s.url ? ` ${s.url}` : "";
  const extra = s.error ? ` — error: ${s.error}` : s.branch ? ` [${s.branch}@${s.commitHash ?? "?"}]` : "";
  console.log(`  ${s.site.padEnd(12)} ${label.padEnd(14)} ${s.projectName}${url}${extra}`);
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function requireArg(value: string | undefined, name: string): string {
  if (!value) {
    console.error(`Missing required argument: <${name}>`);
    process.exit(1);
  }
  return value;
}

function printUsage(): void {
  console.log(
    [
      "cf-hq — Cloudflare Pages deploy status for Website HQ",
      "",
      "Usage:",
      "  cf-hq status [site]          Normalized deploy status",
      "  cf-hq deploys <site>         Recent deployment history",
      "  cf-hq trigger <site>         Trigger a new build",
      "  cf-hq retry <site> <id>      Retry a deployment",
      "  cf-hq rollback <site> <id>   Roll production back to a deployment",
      "",
      "Flags:",
      "  --json   Emit JSON",
      "",
      "Env: CF_ACCOUNT_ID, CF_API_TOKEN, CF_SITES / CF_SITES_FILE (./sites.json).",
      "     Without credentials, runs against the local stub.",
    ].join("\n"),
  );
}

main(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
