import { describe, it, expect } from "vitest";
import { DeployStatusService, UnknownSiteError } from "../src/service.js";
import { StubPagesClient } from "../src/stub/stub-client.js";
import { defaultStubSites } from "../src/stub/fixtures.js";

function makeService() {
  const client = new StubPagesClient({ now: () => "2026-11-16T12:00:00Z" });
  const service = new DeployStatusService(client, defaultStubSites());
  return { client, service };
}

describe("DeployStatusService", () => {
  it("lists configured sites", () => {
    const { service } = makeService();
    expect(service.listSites()).toEqual(["acme", "nimbus", "orbit"]);
  });

  it("reads normalized status per site from fixtures", async () => {
    const { service } = makeService();
    const acme = await service.getSiteStatus("acme");
    expect(acme.state).toBe("live");
    expect(acme.source).toBe("stub");

    const nimbus = await service.getSiteStatus("nimbus");
    expect(nimbus.state).toBe("building");
    expect(nimbus.inProgress).toBe(true);

    const orbit = await service.getSiteStatus("orbit");
    expect(orbit.state).toBe("failed");
  });

  it("returns statuses for all sites concurrently", async () => {
    const { service } = makeService();
    const all = await service.getAllSiteStatuses();
    expect(all.map((s) => s.site)).toEqual(["acme", "nimbus", "orbit"]);
  });

  it("throws UnknownSiteError for unconfigured sites via trigger", async () => {
    const { service } = makeService();
    await expect(service.triggerDeploy("ghost")).rejects.toBeInstanceOf(UnknownSiteError);
  });

  it("captures fetch errors into an error status instead of throwing", async () => {
    const client = new StubPagesClient();
    // Force the underlying call to reject.
    client.getLatestDeployment = async () => {
      throw new Error("boom");
    };
    const service = new DeployStatusService(client, defaultStubSites());
    const status = await service.getSiteStatus("acme");
    expect(status.state).toBe("unknown");
    expect(status.error).toBe("boom");
  });

  it("triggers via API and prepends a new deployment", async () => {
    const { service, client } = makeService();
    const before = (await client.listDeployments("acme-marketing")).length;
    const result = await service.triggerDeploy("acme");
    expect(result.method).toBe("api");
    expect(result.deploymentId).toBeTruthy();
    const after = (await client.listDeployments("acme-marketing")).length;
    expect(after).toBe(before + 1);
  });

  it("triggers via deploy hook when one is configured", async () => {
    const client = new StubPagesClient();
    const service = new DeployStatusService(client, [
      { site: "acme", projectName: "acme-marketing", deployHookUrl: "https://hook.example/abc" },
    ]);
    const result = await service.triggerDeploy("acme");
    expect(result.method).toBe("deploy-hook");
    expect(client.triggeredHooks).toEqual(["https://hook.example/abc"]);
  });

  it("retries a deployment and returns a fresh in-progress status", async () => {
    const { service } = makeService();
    const status = await service.retryDeploy("orbit", "dep-orbit-0012");
    expect(status.inProgress).toBe(true);
    expect(status.source).toBe("stub");
  });

  it("rolls back to a prior deployment and reports live", async () => {
    const { service } = makeService();
    const status = await service.rollbackDeploy("acme", "dep-acme-0002");
    expect(status.state).toBe("live");
  });
});
