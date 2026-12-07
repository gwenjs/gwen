import { describe, expect, it } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { ConformanceReport } from "@gwenjs/plugin-conformance";
import { openPeersFixture } from "./helpers/peers.js";

const open = openPeersFixture();

const PEER_RANGE = "CONFORMANCE:PEER_RANGE";
const CORE = "@gwenjs/core";
const KIT = "@gwenjs/kit";
const MATH = "@gwenjs/math";
const PHYSICS2D = "@gwenjs/physics2d";
const APP = "@gwenjs/app";

function run(root: string): Promise<ConformanceReport> {
  return checkPluginPackage({ root, profile: "framework" });
}

describe("framework profile", () => {
  it("reports core in dependencies", async () => {
    const fixture = await open({
      name: PHYSICS2D,
      dependencies: { [CORE]: "workspace:^" },
    });

    const report = await run(fixture.root);
    expect(report.findings.map((finding) => finding.code)).toEqual([PEER_RANGE]);
    expect(report.findings[0]?.message).toContain(CORE);
  });

  it("reports core in optionalDependencies", async () => {
    const fixture = await open({
      name: PHYSICS2D,
      optionalDependencies: { [CORE]: "workspace:^" },
    });

    const report = await run(fixture.root);
    expect(report.findings.map((finding) => finding.code)).toEqual([PEER_RANGE]);
    expect(report.findings[0]?.message).toContain(CORE);
  });

  it("accepts math in dependencies", async () => {
    const fixture = await open({
      name: PHYSICS2D,
      dependencies: { [MATH]: "1.2.3" },
    });

    const report = await run(fixture.root);
    expect(report.findings).toEqual([]);
  });

  it("accepts peers and dev where plugin rejects them", async () => {
    const fixture = await open({
      name: PHYSICS2D,
      peerDependencies: { [CORE]: "workspace:^" },
      devDependencies: { [CORE]: "workspace:^" },
    });

    const plugin = await checkPluginPackage({ root: fixture.root, profile: "plugin" });
    const report = await run(fixture.root);
    expect(plugin.findings.length).toBeGreaterThan(0);
    expect(report.findings).toEqual([]);
  });

  it("accepts a peer with no dev entry", async () => {
    const fixture = await open({
      name: PHYSICS2D,
      peerDependencies: { [CORE]: "workspace:^" },
    });

    const report = await run(fixture.root);
    expect(report.findings).toEqual([]);
  });

  it("runs only the peers check", async () => {
    const fixture = await open({ name: PHYSICS2D });

    const report = await run(fixture.root);
    expect(report.checks).toEqual(["peers"]);
  });

  it("reports kit at workspace star in app", async () => {
    const fixture = await open({
      name: APP,
      dependencies: { [KIT]: "workspace:*" },
    });

    const report = await run(fixture.root);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.message).toContain(KIT);
  });

  it("reports an exact kit in app", async () => {
    const fixture = await open({
      name: APP,
      dependencies: { [KIT]: "0.2.2" },
    });

    const report = await run(fixture.root);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.message).toContain(KIT);
  });

  it("accepts kit at workspace caret in app", async () => {
    const fixture = await open({
      name: APP,
      dependencies: { [KIT]: "workspace:^" },
    });

    const report = await run(fixture.root);
    expect(report.findings).toEqual([]);
  });

  it("accepts core outside the five", async () => {
    const fixture = await open({
      name: APP,
      dependencies: { [CORE]: "workspace:^" },
    });

    const report = await run(fixture.root);
    expect(report.findings).toEqual([]);
  });
});
