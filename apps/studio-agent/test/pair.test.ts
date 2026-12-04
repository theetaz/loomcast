import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_VERSION, detectPlatform } from "../src/agent-info";
import { loadConfig, saveConfig } from "../src/config";
import { PairingError, pairDevice, sharesDefaultWorkspace } from "../src/pair";
import { ids, TEST_TOKEN, tempAgentPaths, testConfig } from "./helpers";

interface Captured {
  url?: string;
  init?: RequestInit;
}

function fakeFetch(status: number, body: unknown, captured: Captured = {}): typeof fetch {
  return async (input, init) => {
    captured.url = String(input);
    captured.init = init;
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
}

describe("pairDevice", () => {
  it("posts the code, platform and version and stores the token", async () => {
    const paths = tempAgentPaths();
    const captured: Captured = {};
    const config = await pairDevice(
      {
        server: "http://127.0.0.1:8790/settings",
        code: " abcd-efgh ",
        name: "Studio Mac",
        fetch: fakeFetch(201, { deviceId: ids.device, token: TEST_TOKEN }, captured),
      },
      paths,
    );

    expect(captured.url).toBe("http://127.0.0.1:8790/api/bridge/pair");
    expect(captured.init?.method).toBe("POST");
    expect(JSON.parse(String(captured.init?.body))).toEqual({
      code: "ABCD-EFGH",
      name: "Studio Mac",
      platform: detectPlatform(),
      agentVersion: AGENT_VERSION,
    });
    expect(config).toMatchObject({ serverUrl: "http://127.0.0.1:8790", deviceId: ids.device });
    expect(loadConfig(paths)).toEqual(config);
  });

  it("keeps the workspace root and concurrency of an earlier pairing", async () => {
    const paths = tempAgentPaths();
    saveConfig(
      paths,
      testConfig({
        workspaceRoot: "/tmp/custom",
        concurrency: { producer: 2, render: 0, tool: 0 },
      }),
    );
    const config = await pairDevice(
      {
        server: "http://localhost:8790",
        code: "ABCD-EFGH",
        name: "Mac",
        fetch: fakeFetch(201, { deviceId: ids.device, token: TEST_TOKEN }),
      },
      paths,
    );
    expect(config.workspaceRoot).toBe("/tmp/custom");
    expect(config.concurrency).toEqual({ producer: 2, render: 0, tool: 0 });
  });

  it("rejects a malformed code before calling the server", async () => {
    let called = false;
    const fetch: typeof globalThis.fetch = async () => {
      called = true;
      return new Response(null, { status: 500 });
    };
    await expect(
      pairDevice(
        { server: "http://localhost:8790", code: "nope", name: "Mac", fetch },
        tempAgentPaths(),
      ),
    ).rejects.toThrow(PairingError);
    expect(called).toBe(false);
  });

  it("reports the server's error and stores nothing", async () => {
    const paths = tempAgentPaths();
    await expect(
      pairDevice(
        {
          server: "http://localhost:8790",
          code: "ABCD-EFGH",
          name: "Mac",
          fetch: fakeFetch(400, { error: { code: "bad_request", message: "Code expired" } }),
        },
        paths,
      ),
    ).rejects.toThrow("Pairing was refused (HTTP 400): Code expired");
    expect(loadConfig(paths)).toBeNull();
  });

  it("rejects a response without a valid device token", async () => {
    await expect(
      pairDevice(
        {
          server: "http://localhost:8790",
          code: "ABCD-EFGH",
          name: "Mac",
          fetch: fakeFetch(201, { deviceId: ids.device, token: "secret" }),
        },
        tempAgentPaths(),
      ),
    ).rejects.toThrow("unexpected pairing response");
  });

  it("sets the workspace and cm paths given with pair, expanding ~", async () => {
    const paths = tempAgentPaths();
    saveConfig(paths, testConfig({ workspaceRoot: "/tmp/old", cmPath: "cm" }));
    const config = await pairDevice(
      {
        server: "http://localhost:8790",
        code: "ABCD-EFGH",
        name: "Mac mini (local)",
        workspaceRoot: "~/Loomcast-local",
        cmPath: "/opt/content-machine/bin/cm",
        cmRoot: "/opt/content-machine",
        fetch: fakeFetch(201, { deviceId: ids.device, token: TEST_TOKEN }),
      },
      paths,
    );
    expect(config.workspaceRoot).toBe(join(homedir(), "Loomcast-local"));
    expect(config.cmPath).toBe("/opt/content-machine/bin/cm");
    expect(config.cmRoot).toBe("/opt/content-machine");
    expect(loadConfig(paths)).toEqual(config);
  });

  it("refuses an unusable path before spending the code", async () => {
    const paths = tempAgentPaths();
    const captured: Captured = {};
    await expect(
      pairDevice(
        {
          server: "http://localhost:8790",
          code: "ABCD-EFGH",
          name: "Mac",
          cmRoot: "relative/content-machine",
          fetch: fakeFetch(201, { deviceId: ids.device, token: TEST_TOKEN }, captured),
        },
        paths,
      ),
    ).rejects.toThrow(PairingError);
    expect(captured.url).toBeUndefined();
    expect(loadConfig(paths)).toBeNull();
  });

  it("warns about the production workspace root only for a local server", () => {
    const local = testConfig({
      serverUrl: "http://localhost:8790",
      workspaceRoot: join(homedir(), "Loomcast"),
    });
    expect(sharesDefaultWorkspace(local)).toBe(true);
    expect(
      sharesDefaultWorkspace({ ...local, workspaceRoot: join(homedir(), "Loomcast-local") }),
    ).toBe(false);
    expect(sharesDefaultWorkspace({ ...local, serverUrl: "https://loomcast.example.com" })).toBe(
      false,
    );
  });
});
