import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseJobResult } from "@loomcast/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JobContext as AgentJobContext } from "../src/handlers";
import { producerChatHandler } from "../src/jobs/producer-chat";
import { silentLogger } from "../src/logger";
import {
  type ChatShell,
  deniedShellPaths,
  findChatSkill,
  projectFolder,
  resolveChatShell,
} from "../src/producer/chat-shell";
import { qualifiedToolName } from "../src/producer/mcp";
import { checkToolUse, type ToolGuardOptions } from "../src/producer/permissions";
import { chatBrief } from "../src/producer/prompts/chat";
import type { ProducerRunInput, ProducerRuntime } from "../src/producer/runtime";
import { producerEnv, SdkProducerRuntime } from "../src/producer/sdk-runtime";
import { ProducerSessions } from "../src/producer/sessions";
import { ids, tempAgentPaths } from "./helpers";

const PROJECT = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const OTHER = "9c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f";
const LOCAL_PATH = "brands/unfolded/content/2026-12-06-escalator";
const conversationId = "3e9f5cab-b07d-4f4b-8c6e-5d4a7b8c9da3";
const messageId = "4fa06dbc-c18e-4a5c-9d7f-6e5b8c9daeb4";

let base: string;
let cmRoot: string;
let folder: string;
let agentHome: string;
let home: string;

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "loomcast-chat-shell-")));
  cmRoot = join(base, "content-machine");
  folder = join(cmRoot, LOCAL_PATH);
  home = join(base, "home");
  agentHome = join(home, ".config", "loomcast-agent-local");
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(cmRoot, "skills", "toon-bench-reel"), { recursive: true });
  writeFileSync(join(cmRoot, "skills", "toon-bench-reel", "SKILL.md"), "# Toon bench\nShared.");
  mkdirSync(join(cmRoot, "brands", "unfolded", "skills", "toon-bench-reel"), { recursive: true });
  writeFileSync(
    join(cmRoot, "brands", "unfolded", "skills", "toon-bench-reel", "SKILL.md"),
    "# Toon bench\nThe brand's own.",
  );
  mkdirSync(agentHome, { recursive: true });
  writeFileSync(join(agentHome, "config.json"), "{}");
  mkdirSync(join(base, "outside"));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

const info = (localPath: string | null = LOCAL_PATH, skill: string | null = "toon-bench-reel") => ({
  title: "How an escalator works",
  localPath,
  skill,
});

describe("chat shell setup", () => {
  it("is off unless the owner turned chatShell on and cmRoot exists", async () => {
    expect(await resolveChatShell({ cmRoot }, info(), agentHome, home)).toBeNull();
    expect(
      await resolveChatShell({ chatShell: false, cmRoot }, info(), agentHome, home),
    ).toBeNull();
    expect(await resolveChatShell({ chatShell: true }, info(), agentHome, home)).toBeNull();
    expect(
      await resolveChatShell(
        { chatShell: true, cmRoot: join(base, "missing") },
        info(),
        agentHome,
        home,
      ),
    ).toBeNull();
    expect(
      await resolveChatShell({ chatShell: true, cmRoot }, undefined, agentHome, home),
    ).toBeNull();
  });

  it("works in the project's folder under cmRoot with cm on PATH and the brand's skill", async () => {
    const shell = await resolveChatShell(
      { chatShell: true, cmRoot, cmPath: join(agentHome, "bin", "cm") },
      info(),
      agentHome,
      home,
    );
    expect(shell).toMatchObject({
      root: cmRoot,
      cwd: folder,
      inProjectFolder: true,
      pathDirs: [join(agentHome, "bin")],
      skill: { name: "toon-bench-reel", text: "# Toon bench\nThe brand's own.", truncated: false },
    });
    expect(shell?.deniedPaths).toEqual(
      expect.arrayContaining([agentHome, "~/.config/loomcast-agent-local", "~/.config/loomcast"]),
    );
  });

  it("never leaves cmRoot: escaping, absolute or missing folders fall back to cmRoot", async () => {
    symlinkSync(join(base, "outside"), join(cmRoot, "escape"));
    for (const localPath of ["../outside", join(base, "outside"), "escape", "brands/none", ""]) {
      expect(await projectFolder(cmRoot, localPath), localPath).toBeNull();
    }
    const shell = await resolveChatShell(
      { chatShell: true, cmRoot },
      info("escape"),
      agentHome,
      home,
    );
    expect(shell).toMatchObject({ cwd: cmRoot, inProjectFolder: false });
  });

  it("finds the shared skill when the brand has none, and none for a bad name", async () => {
    expect((await findChatSkill(cmRoot, "toon-bench-reel", "projects/x"))?.text).toContain(
      "Shared.",
    );
    expect(await findChatSkill(cmRoot, "../toon-bench-reel", LOCAL_PATH)).toBeNull();
    expect(await findChatSkill(cmRoot, "missing", LOCAL_PATH)).toBeNull();
  });

  it("denies the agent home and the token folder in both spellings", async () => {
    expect(await deniedShellPaths(agentHome, home)).toEqual([
      agentHome,
      "~/.config/loomcast-agent-local",
      join(home, ".config", "loomcast"),
      "~/.config/loomcast",
    ]);
  });
});

describe("chat shell guard", () => {
  function guardFor(shell: boolean): ToolGuardOptions {
    return shell
      ? {
          workspaceDir: folder,
          writeRoot: cmRoot,
          protectedDirs: [agentHome],
          jobType: "producer.chat_shell",
          shellDeniedPaths: [agentHome, "~/.config/loomcast"],
          mcpScope: { studioProjectId: PROJECT },
        }
      : { workspaceDir: folder, protectedDirs: [agentHome], jobType: "producer.chat" };
  }
  const decide = async (shell: boolean, tool: string, input: Record<string, unknown>) =>
    (await checkToolUse(guardFor(shell), tool, input)).behavior;

  it("runs commands only with the shell on, and never ones naming private paths", async () => {
    expect(await decide(false, "Bash", { command: "pwd" })).toBe("deny");
    expect(await decide(true, "Bash", { command: "pwd" })).toBe("allow");
    expect(await decide(true, "Bash", { command: "cm doctor --json" })).toBe("allow");
    expect(await decide(true, "Bash", { command: `cat ${agentHome}/config.json` })).toBe("deny");
    expect(await decide(true, "Bash", { command: "cat ~/.config/loomcast/mcp.env" })).toBe("deny");
    expect(await decide(true, "Bash", { command: "ls", dangerouslyDisableSandbox: true })).toBe(
      "deny",
    );
  });

  it("writes anywhere in cmRoot with the shell on, never outside or in the agent home", async () => {
    expect(await decide(true, "Write", { file_path: join(folder, "notes.md") })).toBe("allow");
    expect(await decide(true, "Write", { file_path: "notes.md" })).toBe("allow");
    expect(await decide(true, "Write", { file_path: join(cmRoot, "skills", "x.md") })).toBe(
      "allow",
    );
    expect(await decide(true, "Write", { file_path: join(base, "outside", "x") })).toBe("deny");
    expect(await decide(true, "Edit", { file_path: join(agentHome, "config.json") })).toBe("deny");
    expect(await decide(true, "Read", { file_path: join(agentHome, "config.json") })).toBe("deny");
    // Without the shell, writes stay in the session's own folder.
    expect(await decide(false, "Write", { file_path: join(cmRoot, "skills", "x.md") })).toBe(
      "deny",
    );
  });

  it("holds the project tools to the chat's own project", async () => {
    const mcp = (tool: string) => qualifiedToolName(tool);
    expect(
      await decide(true, mcp("studio.request_review"), {
        studioProjectId: PROJECT,
        stage: "script",
        summary: "x",
      }),
    ).toBe("allow");
    for (const tool of ["studio.request_review", "studio.record_run", "studio.read_chat"]) {
      expect(await decide(true, mcp(tool), { studioProjectId: OTHER }), tool).toBe("deny");
      // A chat that is not a project's has no project tools at all.
      expect(await decide(false, mcp(tool), { studioProjectId: PROJECT }), tool).toBe("deny");
    }
    const output = { kind: "data", role: "visuals.shotlist", title: "Shots", text: "{}" };
    expect(
      await decide(true, mcp("studio.add_artifact"), { ...output, studioProjectId: PROJECT }),
    ).toBe("allow");
    expect(
      await decide(true, mcp("studio.add_artifact"), { ...output, studioProjectId: OTHER }),
    ).toBe("deny");
    expect(
      await decide(true, mcp("studio.add_artifact"), {
        studioProjectId: OTHER,
        kind: "document",
        role: "script.draft",
        title: "v2",
        text: "x",
      }),
    ).toBe("allow");
  });
});

describe("chat shell runtime options", () => {
  const shell = () => ({
    root: cmRoot,
    pathDirs: [join(agentHome, "bin")],
    deniedPaths: [agentHome],
  });

  it("keeps today's isolated tool set without a shell", () => {
    const runtime = new SdkProducerRuntime({ env: { PATH: "/usr/bin" } });
    const options = runtime.options(
      { cwd: folder, jobType: "producer.chat" },
      new AbortController(),
    );
    expect(options.settingSources).toEqual([]);
    expect(options.tools).not.toContain("Bash");
    expect(options.disallowedTools).toContain("Bash");
  });

  it("gives a shell session Bash, the project settings and cm first on PATH", () => {
    const runtime = new SdkProducerRuntime({
      env: {
        PATH: "/usr/bin:/bin",
        LOOMCAST_TOKEN: "lc_mcp_secret",
        LOOMCAST_AGENT_HOME: agentHome,
        GITHUB_TOKEN: "x",
        CLAUDE_CODE_OAUTH_TOKEN: "login",
        HOME: home,
      },
    });
    const options = runtime.options(
      { cwd: folder, jobType: "producer.chat_shell", shell: shell() },
      new AbortController(),
    );
    expect(options.cwd).toBe(folder);
    expect(options.settingSources).toEqual(["project"]);
    expect(options.tools).toEqual(expect.arrayContaining(["Bash", "Write", "Edit", "Read"]));
    expect(options.disallowedTools).not.toContain("Bash");
    expect(options.strictMcpConfig).toBe(true);
    expect(options.env?.PATH).toBe(`${join(agentHome, "bin")}:/usr/bin:/bin`);
    expect(options.env).not.toHaveProperty("LOOMCAST_TOKEN");
    expect(options.env).not.toHaveProperty("LOOMCAST_AGENT_HOME");
    expect(options.env).not.toHaveProperty("GITHUB_TOKEN");
    expect(options.env?.CLAUDE_CODE_OAUTH_TOKEN).toBe("login");
    expect(options.env?.HOME).toBe(home);
  });

  it("strips token variables only for shell sessions", () => {
    expect(producerEnv({ GITHUB_TOKEN: "x" })).toHaveProperty("GITHUB_TOKEN");
    expect(producerEnv({ GITHUB_TOKEN: "x" }, { pathDirs: [] })).not.toHaveProperty("GITHUB_TOKEN");
  });
});

describe("producer.chat with chatShell", () => {
  function context(payload: Record<string, unknown>): AgentJobContext<"producer.chat"> {
    return {
      job: {
        id: ids.job,
        type: "producer.chat",
        attempt: 1,
        workspaceId: ids.workspace,
        conversationId,
        payload: {
          conversationId,
          workspaceId: ids.workspace,
          messageId,
          text: "Reply with pwd",
          ...payload,
        } as AgentJobContext<"producer.chat">["job"]["payload"],
      },
      credentials: {},
      emit: () => {},
      stream: () => {},
      signal: new AbortController().signal,
      log: silentLogger,
    };
  }

  function recorder(): ProducerRuntime & { inputs: ProducerRunInput[] } {
    const inputs: ProducerRunInput[] = [];
    return {
      inputs,
      run: async (input) => {
        inputs.push(input);
        return { sessionId: "s1", finalText: "ok", numTurns: 1, durationMs: 1 };
      },
    };
  }

  const projectPayload = {
    studioProjectId: PROJECT,
    stage: "script",
    studioProject: info(),
  };

  it("runs as today with chatShell off", async () => {
    const runtime = recorder();
    const workspaceRoot = join(base, "Loomcast");
    const handler = producerChatHandler({
      runtime,
      sessions: new ProducerSessions(tempAgentPaths()),
      workspaceRoot,
      shell: { chatShell: false, cmRoot },
      agentHome,
    });
    const result = await handler(context(projectPayload));
    expect(parseJobResult("producer.chat", result).success).toBe(true);
    const input = runtime.inputs[0];
    expect(input?.jobType).toBe("producer.chat");
    expect(input?.cwd).toBe(realpathSync(join(workspaceRoot, "projects", ids.workspace)));
    expect(input?.shell).toBeUndefined();
    expect(input?.mcpScope).toEqual({ studioProjectId: PROJECT });
    expect(input?.brief).toContain("The owner is looking at the Script stage (`script`)");
    expect(input?.brief).toContain("There is no shell");
    expect(input?.brief).toContain("follows the skill `toon-bench-reel`");
    expect(input?.brief).not.toContain("The brand's own.");
  });

  it("gives a project's turn a shell in its folder with chatShell on", async () => {
    const runtime = recorder();
    const handler = producerChatHandler({
      runtime,
      sessions: new ProducerSessions(tempAgentPaths()),
      workspaceRoot: join(base, "Loomcast"),
      shell: { chatShell: true, cmRoot },
      agentHome,
    });
    await handler(context(projectPayload));
    // A workspace conversation still gets no shell.
    await handler(context({ studioProjectId: null }));

    const input = runtime.inputs[0];
    expect(input?.jobType).toBe("producer.chat_shell");
    expect(input?.cwd).toBe(folder);
    expect(input?.shell).toMatchObject({ root: cmRoot });
    expect(input?.shell?.deniedPaths).toContain(agentHome);
    const brief = input?.brief ?? "";
    expect(brief).toContain(`Your working directory is the project's folder \`${folder}\``);
    expect(brief).toContain(`Write and edit files only inside\n  \`${cmRoot}\``);
    expect(brief).toContain("The owner is looking at the Script stage (`script`)");
    expect(brief).toContain("# Project skill: toon-bench-reel");
    expect(brief).toContain("The brand's own.");
    expect(brief).toContain("mcp__loomcast__studio_request_review");
    expect(brief).toContain("Never record the voice, render or go on past a stage");
    expect(brief).toContain("never use `sleep`");
    expect(runtime.inputs[1]?.jobType).toBe("producer.chat");
    expect(runtime.inputs[1]?.shell).toBeUndefined();
  });

  it("keeps the brief of a chat outside a project unchanged", () => {
    const brief = chatBrief(ids.workspace);
    expect(brief).toContain("You can add no other artifacts.");
    expect(brief).not.toContain("review gates");
    const shell: ChatShell = {
      root: cmRoot,
      cwd: cmRoot,
      inProjectFolder: false,
      pathDirs: [],
      skill: null,
      deniedPaths: [],
    };
    expect(chatBrief(ids.workspace, PROJECT, { project: info(), shell })).toContain(
      "which was not found in the Content Machine",
    );
  });
});
