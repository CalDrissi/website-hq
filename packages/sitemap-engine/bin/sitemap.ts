#!/usr/bin/env node
/**
 * CLI: emit a site's normalized sitemap tree as JSON.
 *
 *   sitemap-engine <siteRoot> [--name "5K IPTV"] [--base-url https://...]
 *                             [--no-drafts] [--stamp] [--pretty]
 *
 * Prints the JSON to stdout so it can be piped to a file the sitemap-diagram
 * consumes:  sitemap-engine ./my-site --pretty > sitemap.json
 */

import { buildSitemap } from "../src/index.ts";
import type { BuildOptions } from "../src/types.ts";

interface CliArgs {
  siteRoot?: string;
  name?: string;
  baseUrl?: string;
  includeDrafts: boolean;
  stamp: boolean;
  pretty: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { includeDrafts: true, stamp: false, pretty: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "--name": {
        const v = argv[++i];
        if (v !== undefined) args.name = v;
        break;
      }
      case "--base-url": {
        const v = argv[++i];
        if (v !== undefined) args.baseUrl = v;
        break;
      }
      case "--no-drafts":
        args.includeDrafts = false;
        break;
      case "--stamp":
        args.stamp = true;
        break;
      case "--pretty":
        args.pretty = true;
        break;
      case "-h":
      case "--help":
        printHelp();
        process.exit(0);
        break;
      default:
        if (a && !a.startsWith("-") && !args.siteRoot) args.siteRoot = a;
    }
  }
  return args;
}

function printHelp(): void {
  process.stdout.write(
    [
      "Usage: sitemap-engine <siteRoot> [options]",
      "",
      "Options:",
      "  --name <name>       Site display name (root node title)",
      "  --base-url <url>    Public base URL, recorded on the output",
      "  --no-drafts         Exclude entries/pages marked draft: true",
      "  --stamp             Set generatedAt to the current time (non-deterministic)",
      "  --pretty            Pretty-print the JSON",
      "  -h, --help          Show this help",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.siteRoot) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  const options: BuildOptions = {
    siteRoot: args.siteRoot,
    includeDrafts: args.includeDrafts,
    now: args.stamp ? new Date().toISOString() : null,
  };
  if (args.name) options.siteName = args.name;
  if (args.baseUrl) options.baseUrl = args.baseUrl;

  const tree = await buildSitemap(options);
  process.stdout.write(JSON.stringify(tree, null, args.pretty ? 2 : 0) + "\n");

  for (const w of tree.warnings) {
    process.stderr.write(`[sitemap-engine] warning (${w.code}): ${w.message}\n`);
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`[sitemap-engine] error: ${String(err)}\n`);
  process.exitCode = 1;
});
