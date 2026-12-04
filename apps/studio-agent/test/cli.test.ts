import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type CliIo, runCli, startLine } from "../src/cli";
import { loadConfig, saveConfig } from "../src/config";
import { type AgentPaths, resolveAgentPaths } from "../src/paths";
import type { ServiceEnvironment } from "../src/service";
import { TEST_TOKEN, tempAgentPaths, testConfig } from "./helpers";

function captureIo(
  paths: AgentPaths,
  service?: ServiceEnvironment,
): CliIo & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    env: { LOOMCAST_AGENT_HOME: paths.home },
    service,
  };
}

describe("studio-agent cli", () => {
  it("status reports an unpaired agent", async () => {
    const io = captureIo(tempAgentPaths());
    expect(await runCli(["status"], io)).toBe(0);
    expect(io.out.join("")).toContain("not paired");
  });

  it("status prints the config with the token redacted", async () => {
    const paths = tempAgentPaths();
    saveConfig(paths, testConfig());
    const io = captureIo(paths);
    expect(await runCli(["status"], io)).toBe(0);
    const output = io.out.join("");
    expect(output).toContain('"token": "lc_dev_[redacted]"');
    expect(output).toContain('"serverUrl": "http://127.0.0.1:8790"');
    expect(output).not.toContain(TEST_TOKEN);
  });

  it("pair requires --server and --code", async () => {
    const io = captureIo(tempAgentPaths());
    expect(await runCli(["pair", "--code", "ABCD-EFGH"], io)).toBe(1);
    expect(io.err.join("")).toContain("Usage: studio-agent pair");
  });

  it("rejects unknown commands and options", async () => {
    const io = captureIo(tempAgentPaths());
    expect(await runCli(["launch"], io)).toBe(1);
    expect(await runCli(["status", "--verbose"], io)).toBe(1);
    expect(io.err.join("")).toContain('Unknown command "launch"');
  });

  it("service install requires a paired agent", async () => {
    const calls: string[][] = [];
    const service: ServiceEnvironment = {
      platform: "darwin",
      homeDir: "/tmp/loomcast-no-home",
      uid: 501,
      nodePath: "/usr/local/bin/node",
      cliPath: "/tmp/cli.mjs",
      exec: async (file, args) => {
        calls.push([file, ...args]);
        return { code: 0, stdout: "", stderr: "" };
      },
    };
    const io = captureIo(tempAgentPaths(), service);
    expect(await runCli(["service", "install"], io)).toBe(1);
    expect(io.err.join("")).toContain("Pair this Mac");
    expect(calls).toEqual([]);
  });

  it("service rejects unknown actions", async () => {
    const io = captureIo(tempAgentPaths());
    expect(await runCli(["service", "restart"], io)).toBe(1);
    expect(io.err.join("")).toContain("Usage: studio-agent service");
  });

  it("config set writes a valid config and never prints the token", async () => {
    const paths = tempAgentPaths();
    saveConfig(paths, testConfig());
    const io = captureIo(paths);
    expect(await runCli(["config", "set", "cmRoot", "/opt/content-machine"], io)).toBe(0);
    expect(await runCli(["config", "set", "workspaceRoot", "~/Loomcast-local"], io)).toBe(0);
    expect(await runCli(["config", "set", "concurrency.render", "0"], io)).toBe(0);
    expect(await runCli(["config", "set", "ytDlpPath", "yt-dlp"], io)).toBe(0);
    const config = loadConfig(paths);
    expect(config).toMatchObject({
      cmRoot: "/opt/content-machine",
      workspaceRoot: join(homedir(), "Loomcast-local"),
      ytDlpPath: "yt-dlp",
      concurrency: { producer: 1, render: 0, tool: 0 },
      token: TEST_TOKEN,
    });
    expect(io.out.join("")).toContain("Set cmRoot to /opt/content-machine");
    expect(io.out.join("")).toContain("Set concurrency.render to 0");
    expect(io.out.join("") + io.err.join("")).not.toContain(TEST_TOKEN);

    expect(await runCli(["config", "unset", "cmRoot"], io)).toBe(0);
    expect(loadConfig(paths)?.cmRoot).toBeUndefined();
  });

  it("config refuses unknown keys, bad values and the token", async () => {
    const paths = tempAgentPaths();
    saveConfig(paths, testConfig());
    const io = captureIo(paths);
    expect(await runCli(["config", "set", "token", "lc_dev_x"], io)).toBe(1);
    expect(await runCli(["config", "set", "serverUrl", "https://evil.example"], io)).toBe(1);
    expect(await runCli(["config", "unset", "workspaceRoot"], io)).toBe(1);
    expect(await runCli(["config", "set", "cmRoot", "relative"], io)).toBe(1);
    expect(await runCli(["config", "set", "concurrency.tool", "65"], io)).toBe(1);
    expect(await runCli(["config", "set", "concurrency.tool", "1.5"], io)).toBe(1);
    expect(await runCli(["config", "set", "cmPath", "bin/cm"], io)).toBe(1);
    expect(io.err.join("")).toContain("Usage: studio-agent config");
    expect(loadConfig(paths)).toEqual(testConfig());
    const unpaired = captureIo(tempAgentPaths());
    expect(await runCli(["config", "set", "cmRoot", "/x"], unpaired)).toBe(1);
    expect(unpaired.err.join("")).toContain("not paired");
  });

  it("pair refuses an unusable path before calling the server", async () => {
    const paths = tempAgentPaths();
    const io = captureIo(paths);
    // An unusable value fails before the server is called.
    expect(
      await runCli(
        ["pair", "--server", "http://localhost:1", "--code", "ABCD-EFGH", "--cm-root", "x"],
        io,
      ),
    ).toBe(1);
    expect(io.err.join("")).toContain("cmRoot must be an absolute folder path");
    expect(loadConfig(paths)).toBeNull();
  });

  it("prints one start line naming the server, home, workspace and cm", () => {
    const home = "/Users/owner";
    const config = testConfig({
      serverUrl: "http://localhost:8790",
      workspaceRoot: `${home}/Loomcast-local`,
    });
    const paths = resolveAgentPaths({
      LOOMCAST_AGENT_HOME: `${home}/.config/loomcast-agent-local`,
    });
    const probe = {
      cmPath: "cm",
      cmRoot: "/cm",
      setCmRoot: true,
      cmVersion: "0.20.0",
      analyzeReady: true,
    };
    expect(startLine(config, paths, probe, home)).toBe(
      "server http://localhost:8790 · home ~/.config/loomcast-agent-local · workspace ~/Loomcast-local · cm v0.20.0",
    );
    expect(startLine(config, paths, null, home)).toMatch(/· cm not available$/);
  });
});
