import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import {
  CHAT_TURN_TIMEOUT_MS,
  getJobDefinition,
  type StudioPlan,
  type StudioRun,
} from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { DEFAULT_CHAT_TIMEOUT_S, parseChatArgs } from "../src/chat";
import { setConfigValue, unsetConfigValue } from "../src/config";
import { silentLogger } from "../src/logger";
import type { ChatPlatform } from "../src/producer/chat-platform";
import {
  codexInvocation,
  createDelegateMcp,
  DELEGATE_CALL_TIMEOUT_MS,
  type DelegateDeps,
  type DelegateResult,
  type DelegateStep,
  delegateProblem,
  delegateSteps,
  runClaudeWorker,
  runCodexWorker,
  runDelegatedSteps,
  type Spawner,
  WORKER_TIMEOUT_MS,
} from "../src/producer/delegate";
import { checkToolUse } from "../src/producer/permissions";
import { orchestrationBrief } from "../src/producer/prompts/chat";
import type { ProducerRunInput, ProducerRuntime } from "../src/producer/runtime";
import { detectChatRuntimes, findProgram, loadChatRouting } from "../src/producer/runtimes";
import { SdkProducerRuntime } from "../src/producer/sdk-runtime";
import { testConfig } from "./helpers";

const step = (id: string, overrides: Partial<DelegateStep> = {}): DelegateStep => ({
  id,
  title: `Step ${id}`,
  task: `Do ${id}`,
  model: "default",
  ...overrides,
});

const done = (s: DelegateStep, text = "ok"): DelegateResult => ({
  id: s.id,
  model: s.model,
  status: "done",
  text,
  runId: null,
  durationMs: 1,
});

/** A promise and the function that settles it. */
function gate() {
  let open: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe("parallel delegation", () => {
  it("runs independent steps together and dependent ones after", async () => {
    const order: string[] = [];
    let live = 0;
    let peak = 0;
    const gates = { a: gate(), b: gate() };
    const run = async (s: DelegateStep): Promise<DelegateResult> => {
      order.push(`start ${s.id}`);
      live += 1;
      peak = Math.max(peak, live);
      if (s.id === "a" || s.id === "b") await gates[s.id].promise;
      live -= 1;
      order.push(`end ${s.id}`);
      return done(s);
    };
    const running = runDelegatedSteps(
      [step("a"), step("b"), step("c", { dependsOn: ["a", "b"] })],
      run,
      { signal: new AbortController().signal },
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(order).toEqual(["start a", "start b"]);
    gates.b.open();
    gates.a.open();
    const results = await running;
    expect(peak).toBe(2);
    expect(order.indexOf("start c")).toBeGreaterThan(order.indexOf("end a"));
    expect(results.map((r) => r.status)).toEqual(["done", "done", "done"]);
  });

  it("keeps to maxParallel and skips steps after a failed dependency", async () => {
    let live = 0;
    let peak = 0;
    const results = await runDelegatedSteps(
      [
        step("a"),
        step("b"),
        step("c"),
        step("d", { dependsOn: ["a"] }),
        step("e", { dependsOn: ["d"] }),
      ],
      async (s) => {
        live += 1;
        peak = Math.max(peak, live);
        await new Promise((resolve) => setImmediate(resolve));
        live -= 1;
        if (s.id === "a") throw new Error("boom");
        return done(s);
      },
      { signal: new AbortController().signal, maxParallel: 2 },
    );
    expect(peak).toBe(2);
    expect(results.map((r) => [r.id, r.status])).toEqual([
      ["a", "failed"],
      ["b", "done"],
      ["c", "done"],
      ["d", "skipped"],
      ["e", "skipped"],
    ]);
    expect(results[0]?.text).toBe("boom");
  });

  it("stops one step through its controller and every step with the turn", async () => {
    const controllers = new Map<string, AbortController>();
    const waitAbort = (signal: AbortSignal) =>
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("stopped"))),
      );
    const turn = new AbortController();
    const running = runDelegatedSteps(
      [step("a"), step("b"), step("c", { dependsOn: ["b"] })],
      (_s, signal) => waitAbort(signal),
      { signal: turn.signal, onStart: (id, c) => controllers.set(id, c) },
    );
    await new Promise((resolve) => setImmediate(resolve));
    controllers.get("a")?.abort();
    await new Promise((resolve) => setImmediate(resolve));
    turn.abort();
    const results = await running;
    expect(results.map((r) => [r.id, r.status])).toEqual([
      ["a", "cancelled"],
      ["b", "cancelled"],
      ["c", "cancelled"],
    ]);
  });
});

function fakePlatform(cancelRequested: string[] = []) {
  const runs: unknown[] = [];
  const steps: unknown[] = [];
  const platform: ChatPlatform = {
    async recordRun(input) {
      runs.push(input);
      return { id: "0190f3c2-6b1d-7d55-a3a8-1c2d3e4f5a01" } as StudioRun;
    },
    async updatePlanStep(input) {
      steps.push(input);
      return null;
    },
    async getPlan() {
      return {
        steps: cancelRequested.map((id) => ({ id, cancelRequested: true, status: "running" })),
      } as unknown as StudioPlan;
    },
    async close() {},
  };
  return { platform, runs, steps };
}

const project = "0190f3c2-6b1d-7d55-a3a8-1c2d3e4f5a6b";

function deps(overrides: Partial<DelegateDeps>): DelegateDeps {
  return {
    runtime: { run: async () => ({ sessionId: "s", finalText: "", numTurns: 1, durationMs: 1 }) },
    context: { cwd: "/tmp/project", jobType: "producer.chat_shell" },
    runtimes: ["claude", "codex"],
    codexPath: "/usr/local/bin/codex",
    studioProjectId: project,
    platform: null,
    activity: () => {},
    log: silentLogger,
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("the delegate tool", () => {
  it("records each step's run and plan status with its model, and streams activity", async () => {
    const { platform, runs, steps } = fakePlatform();
    const activity: string[] = [];
    const used: string[] = [];
    const results = await delegateSteps(
      deps({
        platform,
        activity: (line) => activity.push(line),
        runClaude: async (_runtime, _context, s) => {
          used.push(`claude ${s.model}`);
          return "I am Haiku 5.5.";
        },
        runCodex: async ({ step: s }) => {
          used.push(`codex ${s.id}`);
          return "/tmp/project";
        },
      }),
      [
        step("name", { model: "haiku-5.5", title: "Name the model", stage: "script" }),
        step("pwd", { model: "codex", title: "Run pwd" }),
      ],
    );
    expect(results.map((r) => [r.id, r.status, r.text])).toEqual([
      ["name", "done", "I am Haiku 5.5."],
      ["pwd", "done", "/tmp/project"],
    ]);
    expect(used.sort()).toEqual(["claude haiku-5.5", "codex pwd"]);
    expect(activity).toContain("Haiku 5.5 is working on: Name the model");
    expect(activity).toContain("Codex finished: Run pwd");
    expect(runs).toContainEqual(
      expect.objectContaining({
        tool: "agent.delegate",
        status: "running",
        model: "haiku-5.5",
        stage: "script",
      }),
    );
    expect(runs).toContainEqual(expect.objectContaining({ status: "succeeded" }));
    expect(steps).toContainEqual(expect.objectContaining({ stepId: "pwd", status: "running" }));
    expect(steps).toContainEqual(expect.objectContaining({ stepId: "pwd", status: "done" }));
  });

  it("stops a step the owner stopped in the web app", async () => {
    const { platform, steps } = fakePlatform(["slow"]);
    const results = await delegateSteps(
      deps({
        platform,
        pollMs: 5,
        runClaude: (_runtime, _context, _s, signal) =>
          new Promise((_, reject) =>
            signal.addEventListener("abort", () => reject(new Error("aborted"))),
          ),
      }),
      [step("slow")],
    );
    expect(results[0]?.status).toBe("cancelled");
    expect(steps).toContainEqual(expect.objectContaining({ stepId: "slow", status: "cancelled" }));
  });

  it("lets a hand-off run as long as the turn, which may run 3 hours", () => {
    expect(CHAT_TURN_TIMEOUT_MS).toBe(3 * 60 * 60_000);
    expect(getJobDefinition("producer.chat").timeoutMs).toBe(CHAT_TURN_TIMEOUT_MS);
    expect(DELEGATE_CALL_TIMEOUT_MS).toBe(CHAT_TURN_TIMEOUT_MS);
    const mcp = createDelegateMcp(deps({}));
    expect((mcp.server as { timeout?: number }).timeout).toBe(CHAT_TURN_TIMEOUT_MS);
    // A step on the second runtime keeps its own 30-minute cap.
    expect(WORKER_TIMEOUT_MS).toBe(30 * 60_000);
    // The terminal chat waits as long as a turn may run.
    expect(DEFAULT_CHAT_TIMEOUT_S * 1_000).toBe(CHAT_TURN_TIMEOUT_MS);
    expect(parseChatArgs(["p"])).toMatchObject({ value: { timeoutMs: CHAT_TURN_TIMEOUT_MS } });
  });

  it("refuses a model the Mac does not have and bad dependencies", () => {
    expect(delegateProblem([step("a", { model: "codex" })], ["claude"])).toMatch(/not installed/);
    expect(delegateProblem([step("a", { dependsOn: ["a"] })], ["claude"])).toMatch(/itself/);
    expect(delegateProblem([step("a", { codexModel: "x" })], ["claude"])).toMatch(/only for/);
    expect(delegateProblem([step("a", { model: "fable-5.2" })], ["claude"])).toBeNull();
  });
});

describe("workers", () => {
  it("runs a producer-model step with that model, the lead's folder and no platform tools", async () => {
    const inputs: ProducerRunInput[] = [];
    const runtime: ProducerRuntime = {
      run: async (input) => {
        inputs.push(input);
        return { sessionId: "w", finalText: "done", numTurns: 1, durationMs: 1 };
      },
    };
    const shell = { root: "/cm", pathDirs: ["/cm/bin"], deniedPaths: ["/secret"] };
    const text = await runClaudeWorker(
      runtime,
      { cwd: "/cm/brands/x", jobType: "producer.chat_shell", shell },
      step("a", { model: "fable-5.2", task: "Write the script." }),
      new AbortController().signal,
    );
    expect(text).toBe("done");
    expect(inputs[0]).toMatchObject({
      model: "claude-fable-5-2",
      cwd: "/cm/brands/x",
      jobType: "producer.chat_shell",
      shell,
    });
    expect(inputs[0]?.mcp).toBeUndefined();
    expect(inputs[0]?.localMcp).toBeUndefined();
    expect(inputs[0]?.resumeId).toBeUndefined();
    expect(inputs[0]?.prompt).toContain("Write the script.");
    const plain = await runClaudeWorker(
      runtime,
      { cwd: "/w", jobType: "producer.chat" },
      step("b"),
      new AbortController().signal,
    );
    expect(plain).toBe("done");
    expect(inputs[1]?.model).toBeUndefined();
  });

  it("builds the second runtime's sandboxed, tokenless command", () => {
    const invocation = codexInvocation({
      codexPath: "/bin/codex",
      cwd: "/cm/brands/x",
      root: "/cm",
      model: "gpt-x",
      outputFile: "/tmp/out.txt",
      pathDirs: ["/cm/bin"],
      env: {
        PATH: "/usr/bin",
        HOME: "/Users/me",
        LOOMCAST_MCP_TOKEN: "lc_mcp_x",
        GITHUB_TOKEN: "t",
        AWS_SECRET: "s",
        OPENAI_API_KEY: "k",
        ANTHROPIC_AUTH_TOKEN: "a",
        CLAUDE_CODE_OAUTH_TOKEN: "o",
      },
    });
    expect(invocation.command).toBe("/bin/codex");
    expect(invocation.cwd).toBe("/cm/brands/x");
    expect(invocation.args).toEqual([
      "exec",
      "--cd",
      "/cm/brands/x",
      "--add-dir",
      "/cm",
      "--sandbox",
      "workspace-write",
      "-c",
      'approval_policy="never"',
      "--skip-git-repo-check",
      "--ephemeral",
      "--ignore-user-config",
      "--color",
      "never",
      "--output-last-message",
      "/tmp/out.txt",
      "-m",
      "gpt-x",
      "-",
    ]);
    expect(invocation.args).not.toContain("--dangerously-bypass-approvals-and-sandbox");
    expect(Object.keys(invocation.env).sort()).toEqual(["HOME", "PATH"]);
    expect(invocation.env.PATH).toBe("/cm/bin:/usr/bin");
    expect(() =>
      codexInvocation({ codexPath: "c", cwd: "/a", model: "--bad", outputFile: "o", env: {} }),
    ).toThrow();
    // No --add-dir when the step works in the workspace root itself.
    expect(
      codexInvocation({ codexPath: "c", cwd: "/cm", root: "/cm", outputFile: "o", env: {} }).args,
    ).not.toContain("--add-dir");
  });

  it("runs the second runtime with the prompt on stdin and reads its final message", async () => {
    const calls: { command: string; args: string[]; options: { cwd?: string; env?: object } }[] =
      [];
    const spawner = ((command: string, args: string[], options: { cwd?: string; env?: object }) => {
      calls.push({ command, args, options });
      const child = new EventEmitter() as EventEmitter & {
        stdin: PassThrough;
        stderr: PassThrough;
        pid: number | undefined;
        kill: () => boolean;
      };
      child.stdin = new PassThrough();
      child.stderr = new PassThrough();
      child.pid = undefined;
      child.kill = () => true;
      let prompt = "";
      child.stdin.on("data", (chunk: Buffer) => {
        prompt += chunk.toString();
      });
      child.stdin.on("finish", () => {
        const out = args[args.indexOf("--output-last-message") + 1] as string;
        void writeFile(
          out,
          `cwd is /cm/x; prompt had ${prompt.includes("Run pwd") ? "it" : "nothing"}`,
        ).then(() => child.emit("close", 0));
      });
      return child;
    }) as unknown as Spawner;
    const text = await runCodexWorker({
      codexPath: "/bin/codex",
      context: { cwd: "/cm/x", jobType: "producer.chat_shell" },
      step: step("pwd", { model: "codex", task: "Run pwd" }),
      signal: new AbortController().signal,
      env: { PATH: "/usr/bin", LOOMCAST_TOKEN: "secret" },
      spawner,
    });
    expect(text).toBe("cwd is /cm/x; prompt had it");
    expect(calls[0]?.command).toBe("/bin/codex");
    expect(calls[0]?.options.cwd).toBe("/cm/x");
    expect(calls[0]?.options.env).not.toHaveProperty("LOOMCAST_TOKEN");
  });
});

describe("the lead session's runtime", () => {
  it("passes the turn's model and serves the delegate tool to the guard", async () => {
    const runtime = new SdkProducerRuntime();
    const local = {
      server: { type: "sdk", name: "studio_agent" } as never,
      tools: ["mcp__studio_agent__delegate"],
    };
    const options = runtime.options(
      { cwd: "/w", jobType: "producer.chat", model: "claude-opus-5-5", localMcp: local },
      new AbortController(),
    );
    expect(options.model).toBe("claude-opus-5-5");
    expect(Object.keys(options.mcpServers ?? {})).toContain("studio_agent");
    const guard = {
      workspaceDir: "/w",
      jobType: "producer.chat" as const,
      localMcpTools: local.tools,
    };
    expect(
      (
        await checkToolUse(guard, "mcp__studio_agent__delegate", {}, {
          name: "studio_agent",
        } as never)
      ).behavior,
    ).toBe("allow");
    expect((await checkToolUse(guard, "mcp__other__delegate", {})).behavior).toBe("deny");
    expect(
      (await checkToolUse({ workspaceDir: "/w" }, "mcp__studio_agent__delegate", {})).behavior,
    ).toBe("deny");
    expect(runtime.options({ cwd: "/w" }, new AbortController()).model).toBeUndefined();
  });
});

describe("the lead's brief", () => {
  const routing = {
    research: "default",
    script: "default",
    voice: "default",
    visuals: "fable-5.2",
    "3d": "fable-5.2",
    code: "codex",
    render: "default",
    review: "default",
    other: "default",
  } as const;

  it("maps the owner's words to models, lists the routing and the gate rules", () => {
    const brief = orchestrationBrief({
      messageId: "m-1",
      mentioned: ["fable-5.2", "codex"],
      runtimes: ["claude", "codex"],
      routing,
    });
    expect(brief).toContain("The owner's message names: Fable 5.2 (`fable-5.2`), Codex (`codex`)");
    expect(brief).toContain("- 3d: Fable 5.2 (`fable-5.2`)");
    expect(brief).toContain("- code: Codex (`codex`)");
    expect(brief).toContain('`fable-5.2`: Fable 5.2 (named as "fable 5.2"');
    expect(brief).toContain("mcp__studio_agent__delegate");
    expect(brief).toContain("mcp__loomcast__studio_set_plan");
    expect(brief).toContain("mcp__loomcast__studio_approve_from_chat");
    expect(brief).toContain('`messageId: "m-1"`');
    expect(brief).toContain("Without such words, wait for him");
    expect(brief).toContain("?stage=<stage>");
    expect(brief).not.toContain("not installed");
  });

  it("carries on from a plan an earlier turn left unfinished", () => {
    const brief = orchestrationBrief({
      messageId: "m",
      mentioned: [],
      runtimes: ["claude"],
      routing,
    });
    expect(brief).toContain("mcp__loomcast__studio_get_plan");
    expect(brief).toContain("carry on from its unfinished steps unless the owner asks");
    expect(brief).toContain("never redo them");
  });

  it("follows the menu's model and marks missing runtimes", () => {
    const base = { messageId: "m", mentioned: [], runtimes: ["claude"] as const, routing };
    expect(orchestrationBrief({ ...base, turnModel: "opus-5.5" })).toContain(
      "picked Opus 5.5 from the menu for this whole turn, and you are running on it",
    );
    expect(orchestrationBrief({ ...base, turnModel: "codex" })).toContain(
      "hand every step that does the work",
    );
    const none = orchestrationBrief(base);
    expect(none).toContain("No model was picked from the menu");
    expect(none).toContain('`codex`: Codex (named as "codex") — not installed on this Mac');
  });
});

describe("runtimes, routing and settings", () => {
  it("finds the second runtime by path, on PATH or in ~/.local/bin", () => {
    const home = mkdtempSync(join(tmpdir(), "rt-"));
    mkdirSync(join(home, ".local", "bin"), { recursive: true });
    const bin = join(home, ".local", "bin", "codex");
    writeFileSync(bin, "#!/bin/sh\n");
    chmodSync(bin, 0o755);
    expect(findProgram("codex", { PATH: "/nonexistent" }, home)).toBe(bin);
    expect(findProgram(bin, {}, home)).toBe(bin);
    expect(findProgram("nope", { PATH: "" }, home)).toBeNull();
    expect(detectChatRuntimes({}, { PATH: "" }, home)).toEqual({
      runtimes: ["claude", "codex"],
      codexPath: bin,
    });
    expect(detectChatRuntimes({ codexPath: "/nonexistent/codex" }, {}, home).runtimes).toEqual([
      "claude",
    ]);
  });

  it("routes by the defaults, then routing.json, then the config", () => {
    const home = mkdtempSync(join(tmpdir(), "routing-"));
    expect(loadChatRouting(home, undefined).routing.code).toBe("codex");
    writeFileSync(
      join(home, "routing.json"),
      JSON.stringify({ code: "opus-5.5", script: "sonnet-5.5" }),
    );
    const { routing, problem } = loadChatRouting(home, { script: "haiku-5.5" });
    expect(problem).toBeNull();
    expect(routing).toMatchObject({ code: "opus-5.5", script: "haiku-5.5", "3d": "fable-5.2" });
    writeFileSync(join(home, "routing.json"), JSON.stringify({ code: "gpt" }));
    expect(loadChatRouting(home, undefined).problem).toMatch(/ignored/);
  });

  it("sets and unsets routing and codexPath in the config", () => {
    const config = setConfigValue(testConfig(), "routing.code", "opus-5.5");
    expect(config.routing).toEqual({ code: "opus-5.5" });
    expect(() => setConfigValue(config, "routing.code", "gpt")).toThrow(/one of/);
    expect(unsetConfigValue(config, "routing.code").routing).toBeUndefined();
    expect(setConfigValue(config, "codexPath", "/opt/codex").codexPath).toBe("/opt/codex");
  });

  it("takes --model in the terminal chat", () => {
    expect(parseChatArgs(["p", "--model", "haiku-5.5"])).toMatchObject({
      ok: true,
      value: { model: "haiku-5.5" },
    });
    expect(parseChatArgs(["p", "--model", "gpt"])).toMatchObject({ ok: false });
  });
});
