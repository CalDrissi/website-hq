import { describe, it, expect } from "vitest";
import { deriveDeployState, toSiteDeployStatus } from "../src/status.js";
import type { CfDeployment, CfStageName, CfStageStatus } from "../src/types.js";

function dep(name: CfStageName, status: CfStageStatus, extra: Partial<CfDeployment> = {}): CfDeployment {
  return {
    id: "dep-1",
    short_id: "dep-1",
    project_id: "p",
    project_name: "proj",
    environment: "production",
    url: "https://proj.pages.dev",
    created_on: "2026-11-16T10:00:00Z",
    modified_on: "2026-11-16T10:05:00Z",
    latest_stage: { name: name, status: status, started_on: null, ended_on: null },
    stages: [],
    aliases: null,
    ...extra,
  };
}

describe("deriveDeployState", () => {
  it("maps a successful deploy stage to live", () => {
    expect(deriveDeployState(dep("deploy", "success"))).toBe("live");
  });

  it("maps any failure to failed", () => {
    expect(deriveDeployState(dep("build", "failure"))).toBe("failed");
    expect(deriveDeployState(dep("deploy", "failure"))).toBe("failed");
  });

  it("maps canceled and skipped", () => {
    expect(deriveDeployState(dep("build", "canceled"))).toBe("canceled");
    expect(deriveDeployState(dep("deploy", "skipped"))).toBe("skipped");
    expect(deriveDeployState(dep("build", "active", { is_skipped: true }))).toBe("skipped");
  });

  it("maps queued and in-flight build stages", () => {
    expect(deriveDeployState(dep("queued", "active"))).toBe("queued");
    expect(deriveDeployState(dep("initialize", "active"))).toBe("building");
    expect(deriveDeployState(dep("clone_repo", "active"))).toBe("building");
    expect(deriveDeployState(dep("build", "active"))).toBe("building");
  });

  it("maps an active deploy stage to deploying", () => {
    expect(deriveDeployState(dep("deploy", "active"))).toBe("deploying");
  });

  it("returns unknown when there is no latest stage", () => {
    expect(deriveDeployState(dep("deploy", "success", { latest_stage: null }))).toBe("unknown");
  });
});

describe("toSiteDeployStatus", () => {
  it("normalizes a live deployment with trigger metadata", () => {
    const status = toSiteDeployStatus({
      site: "acme",
      projectName: "acme-marketing",
      source: "cloudflare-api",
      deployment: dep("deploy", "success", {
        deployment_trigger: { type: "github:push", metadata: { branch: "main", commit_hash: "abc123" } },
      }),
    });
    expect(status).toMatchObject({
      site: "acme",
      projectName: "acme-marketing",
      state: "live",
      isLive: true,
      inProgress: false,
      branch: "main",
      commitHash: "abc123",
      source: "cloudflare-api",
      error: null,
    });
  });

  it("flags in-progress states", () => {
    const status = toSiteDeployStatus({
      site: "nimbus",
      projectName: "nimbus-store",
      source: "stub",
      deployment: dep("build", "active"),
    });
    expect(status.inProgress).toBe(true);
    expect(status.isLive).toBe(false);
  });

  it("returns state 'none' when there is no deployment", () => {
    const status = toSiteDeployStatus({
      site: "fresh",
      projectName: "fresh-proj",
      source: "stub",
      deployment: null,
    });
    expect(status.state).toBe("none");
    expect(status.deploymentId).toBeNull();
  });
});
