import { describe, it, expect } from "vitest";
import { DeployStatusService, UnknownSiteError } from "../service.js";
import { StubPagesClient } from "../stub/stub-client.js";
import { defaultStubSites } from "../stub/fixtures.js";

function makeService() {
  const client = new StubPagesClient({ now: () => "2026-11-16T12:00:00Z" });
  const service = new DeployStatusService(client, defaultStubSites());
  return { client, service };
}

describe("DeployStatusService", () => {
  it("lists configured sites", () => {
    const { service } = makeService();
    expect(service.listSites()).toEqual(["site-1", "site-2", "site-3"]);
  });

  it("reads normalized status per site from fixtures", async () => {
    const { service } = makeService();
    const site1 = await service.getSiteStatus("site-1");
    expect(site1.state).toBe("live");
    expect(site1.source).toBe("stub");

    const site2 = await service.getSiteStatus("site-2");
    expect(site2.state).toBe("building");
    expect(site2.inProgress).toBe(true);

    const site3 = await service.getSiteStatus("site-3");
    expect(site3.state).toBe("failed");
  });

  it("returns statuses for all sites concurrently", async () => {
    const { service } = makeService();
    const all = await service.getAllSiteStatuses();
    expect(all.map((s) => s.site)).toEqual(["site-1", "site-2", "site-3"]);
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
    const status = await service.getSiteStatus("site-1");
    expect(status.state).toBe("unknown");
    expect(status.error).toBe("boom");
  });

  it("triggers via API and prepends a new deployment", async () => {
    const { service, client } = makeService();
    const before = (await client.listDeployments("site-1")).length;
    const result = await service.triggerDeploy("site-1");
    expect(result.method).toBe("api");
    expect(result.deploymentId).toBeTruthy();
    const after = (await client.listDeployments("site-1")).length;
    expect(after).toBe(before + 1);
  });

  it("triggers via deploy hook when one is configured", async () => {
    const client = new StubPagesClient();
    const service = new DeployStatusService(client, [
      { site: "site-1", projectName: "site-1", deployHookUrl: "https://hook.example/abc" },
    ]);
    const result = await service.triggerDeploy("site-1");
    expect(result.method).toBe("deploy-hook");
    expect(client.triggeredHooks).toEqual(["https://hook.example/abc"]);
  });

  it("retries a deployment and returns a fresh in-progress status", async () => {
    const { service } = makeService();
    const status = await service.retryDeploy("site-3", "dep-site3-0012");
    expect(status.inProgress).toBe(true);
    expect(status.source).toBe("stub");
  });

  it("rolls back to a prior deployment and reports live", async () => {
    const { service } = makeService();
    const status = await service.rollbackDeploy("site-1", "dep-site1-0002");
    expect(status.state).toBe("live");
  });
});
