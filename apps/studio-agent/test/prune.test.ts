import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, setConfigValue, unsetConfigValue } from "../src/config";
import { silentLogger } from "../src/logger";
import { CmAvailability } from "../src/tools/availability";
import type { RunCmOptions } from "../src/tools/cm";
import { CmError } from "../src/tools/cm";
import { LibraryPruner, PRUNE_ARGV, PRUNE_INTERVAL_MS } from "../src/tools/prune";
import { testConfig } from "./helpers";
import { tempDir } from "./production-fakes";

// The weekly `cm library prune` against a fake `cm` runner: nothing here runs the real `cm`.

const NOW = Date.parse("2026-12-04T12:00:00.000Z");

function cmWith(commands: string[] | null): CmAvailability {
  const cm = new CmAvailability();
  if (commands !== null) {
    cm.set({
      cmPath: "/opt/cm",
      cmRoot: "/srv/content-machine",
      setCmRoot: true,
      cmVersion: "0.21.0",
      analyzeReady: true,
      commands,
    });
  }
  return cm;
}

function pruner(
  options: {
    enabled?: boolean;
    commands?: string[] | null;
    idle?: () => boolean;
    now?: () => number;
    fail?: boolean;
  } = {},
) {
  const dir = tempDir("loomcast-prune-");
  const calls: RunCmOptions[] = [];
  const instance = new LibraryPruner({
    enabled: options.enabled ?? true,
    cm: cmWith(options.commands === undefined ? ["cm.library.prune"] : options.commands),
    idle: options.idle ?? (() => true),
    stateFile: join(dir, "prune.json"),
    log: silentLogger,
    now: options.now ?? (() => NOW),
    run: async (run) => {
      calls.push(run);
      if (options.fail === true) throw new CmError("failed", "disk busy", 1);
      return { output: { totals: { items: 3, files: 12, bytes: 1_000_000 } }, log: [] };
    },
  });
  return { instance, calls, stateFile: join(dir, "prune.json") };
}

describe("weekly library prune", () => {
  it("prunes with the fixed command when enabled, supported, due and idle", async () => {
    const { instance, calls, stateFile } = pruner();
    expect(await instance.check()).toBe("pruned");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.argv).toEqual([...PRUNE_ARGV]);
    expect(calls[0]?.argv).toEqual([
      "library",
      "prune",
      "--older-than",
      "30d",
      "--keep",
      "intel,reports",
      "--yes",
      "--json",
    ]);
    expect(calls[0]).toMatchObject({ cmPath: "/opt/cm", cmRoot: "/srv/content-machine" });
    expect(JSON.parse(readFileSync(stateFile, "utf8"))).toEqual({
      lastPrunedAt: "2026-12-04T12:00:00.000Z",
    });
  });

  it("never prunes when cmPrune is off", async () => {
    const { instance, calls } = pruner({ enabled: false });
    expect(await instance.check()).toBe("disabled");
    expect(calls).toHaveLength(0);
  });

  it("waits while a job runs", async () => {
    let idle = false;
    const { instance, calls } = pruner({ idle: () => idle });
    expect(await instance.check()).toBe("busy");
    expect(calls).toHaveLength(0);
    idle = true;
    expect(await instance.check()).toBe("pruned");
  });

  it("prunes once a week", async () => {
    let now = NOW;
    const { instance, calls } = pruner({ now: () => now });
    expect(await instance.check()).toBe("pruned");
    now += PRUNE_INTERVAL_MS - 1;
    expect(await instance.check()).toBe("not_due");
    now += 1;
    expect(await instance.check()).toBe("pruned");
    expect(calls).toHaveLength(2);
  });

  it("does not retry a failed prune until next week", async () => {
    const { instance, calls } = pruner({ fail: true });
    expect(await instance.check()).toBe("failed");
    expect(await instance.check()).toBe("not_due");
    expect(calls).toHaveLength(1);
  });

  it("needs a cm that lists cm library prune", async () => {
    expect(await pruner({ commands: [] }).instance.check()).toBe("unsupported");
    expect(await pruner({ commands: null }).instance.check()).toBe("unsupported");
  });

  it("prunes again when the saved state cannot be read", async () => {
    const { instance, stateFile } = pruner();
    writeFileSync(stateFile, "not json");
    expect(instance.lastPrunedAt()).toBeNull();
    expect(await instance.check()).toBe("pruned");
  });
});

describe("cmPrune setting", () => {
  it("is set with true or false and unset back to off", () => {
    const config = testConfig();
    expect(setConfigValue(config, "cmPrune", "true").cmPrune).toBe(true);
    expect(setConfigValue(config, "cmPrune", " FALSE ").cmPrune).toBe(false);
    expect(() => setConfigValue(config, "cmPrune", "weekly")).toThrow(ConfigError);
    expect(unsetConfigValue({ ...config, cmPrune: true }, "cmPrune").cmPrune).toBeUndefined();
  });
});
