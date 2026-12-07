import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "@loomcast/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  allowedMcpTools,
  deniedMcpTools,
  MCP_TOOL_ALLOW_LIST,
  mcpServersFor,
  normalizeMcpName,
  PRODUCER_JOB_TYPES,
  type ProducerJobType,
  qualifiedToolName,
} from "../src/producer/mcp";
import {
  builtinToolsFor,
  checkToolUse,
  deniedBuiltinTools,
  type McpToolOrigin,
  type ToolGuardOptions,
} from "../src/producer/permissions";
import { testJobToken } from "./helpers";

let base: string;
let workspace: string;
let outside: string;
let agentHome: string;
let guard: ToolGuardOptions;

beforeEach(() => {
  // Not realpath'd on purpose: on macOS the temporary directory is itself behind a symlink.
  base = mkdtempSync(join(tmpdir(), "loomcast-producer-guard-"));
  workspace = join(base, "Loomcast", "projects", "p1");
  outside = join(base, "outside");
  agentHome = join(base, "agent-home");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(outside);
  mkdirSync(agentHome);
  writeFileSync(join(workspace, "script.md"), "draft");
  writeFileSync(join(outside, "secret.txt"), "secret");
  writeFileSync(join(agentHome, "config.json"), "{}");
  guard = { workspaceDir: workspace, protectedDirs: [agentHome] };
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

async function behavior(tool: string, input: Record<string, unknown>): Promise<string> {
  return (await checkToolUse(guard, tool, input)).behavior;
}

describe("producer tool guard", () => {
  it("denies Bash and every tool outside the allow-list, with a reason", async () => {
    for (const tool of ["Bash", "NotebookEdit", "Agent", "Task", "mcp__server__tool", "Unknown"]) {
      const decision = await checkToolUse(guard, tool, { command: "ls" });
      expect(decision).toMatchObject({ behavior: "deny" });
      expect(decision.behavior === "deny" && decision.message).toContain(tool);
    }
  });

  it("allows reads, searches and web tools", async () => {
    expect(await behavior("Read", { file_path: join(workspace, "script.md") })).toBe("allow");
    expect(await behavior("Read", { file_path: join(outside, "secret.txt") })).toBe("allow");
    expect(await behavior("Glob", { pattern: "**/*.md" })).toBe("allow");
    expect(await behavior("Grep", { pattern: "hook", path: workspace })).toBe("allow");
    expect(await behavior("WebSearch", { query: "short video hooks" })).toBe("allow");
    expect(await behavior("WebFetch", { url: "https://example.com", prompt: "x" })).toBe("allow");
  });

  it("passes the input through unchanged when it allows", async () => {
    const input = { file_path: join(workspace, "new.md"), content: "hello" };
    expect(await checkToolUse(guard, "Write", input)).toEqual({
      behavior: "allow",
      updatedInput: input,
    });
  });

  it("allows writes and edits inside the workspace", async () => {
    expect(await behavior("Write", { file_path: join(workspace, "new.md"), content: "" })).toBe(
      "allow",
    );
    expect(await behavior("Write", { file_path: "relative/dir/new.md", content: "" })).toBe(
      "allow",
    );
    expect(
      await behavior("Edit", {
        file_path: join(workspace, "script.md"),
        old_string: "draft",
        new_string: "final",
      }),
    ).toBe("allow");
  });

  it("rejects writes outside the workspace and paths with ../", async () => {
    const cases = [
      join(outside, "x.md"),
      "../p2/x.md",
      "notes/../../p2/x.md",
      `${workspace}/../p2/x.md`,
      join(workspace, ".."),
      workspace,
      "/etc/hosts",
    ];
    for (const file_path of cases) {
      expect(await behavior("Write", { file_path, content: "" }), file_path).toBe("deny");
      expect(await behavior("Edit", { file_path, old_string: "a", new_string: "b" })).toBe("deny");
    }
  });

  it("rejects a missing or malformed path", async () => {
    expect(await behavior("Write", { content: "" })).toBe("deny");
    expect(await behavior("Write", { file_path: 42 })).toBe("deny");
    expect(await behavior("Edit", { file_path: "" })).toBe("deny");
    expect(await behavior("Write", { file_path: "a\0b" })).toBe("deny");
  });

  it("rejects symlink escapes", async () => {
    symlinkSync(outside, join(workspace, "linked-dir"));
    symlinkSync(join(outside, "secret.txt"), join(workspace, "linked-file.txt"));
    symlinkSync(join(outside, "missing.txt"), join(workspace, "dangling.txt"));

    // A symlinked parent of a new file.
    expect(await behavior("Write", { file_path: join(workspace, "linked-dir", "x.md") })).toBe(
      "deny",
    );
    // A new file deeper below a symlinked directory.
    expect(await behavior("Write", { file_path: "linked-dir/a/b/c.md" })).toBe("deny");
    // A symlinked file.
    expect(
      await behavior("Edit", {
        file_path: join(workspace, "linked-file.txt"),
        old_string: "secret",
        new_string: "x",
      }),
    ).toBe("deny");
    // A dangling symlink whose target would be created outside.
    expect(await behavior("Write", { file_path: join(workspace, "dangling.txt") })).toBe("deny");
  });

  it("allows a symlink that stays inside the workspace", async () => {
    mkdirSync(join(workspace, "drafts"));
    symlinkSync(join(workspace, "drafts"), join(workspace, "current"));
    expect(await behavior("Write", { file_path: join(workspace, "current", "v2.md") })).toBe(
      "allow",
    );
  });

  it("keeps reads and searches out of the agent's private directory", async () => {
    expect(await behavior("Read", { file_path: join(agentHome, "config.json") })).toBe("deny");
    expect(await behavior("Grep", { pattern: "lc_dev_", path: agentHome })).toBe("deny");
    expect(await behavior("Grep", { pattern: "lc_dev_", path: base })).toBe("deny");
    expect(await behavior("Glob", { pattern: "**/*.json", path: base })).toBe("deny");

    symlinkSync(agentHome, join(workspace, "sneaky"));
    expect(await behavior("Read", { file_path: join(workspace, "sneaky", "config.json") })).toBe(
      "deny",
    );
  });
});

const PLATFORM: McpToolOrigin = { name: "loomcast", source: "dynamic" };
const DRAFT = "0d1e2f3a-4b5c-4d6e-8f7a-9b0c1d2e3f4a";
const SCOPE = {
  studioProjectId: "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  runId: "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e",
  draftId: DRAFT,
};
const SCOPED_INPUT = { ...SCOPE, text: "x", role: "script.draft", kind: "document" };

async function decide(
  jobType: ProducerJobType,
  tool: string,
  input: Record<string, unknown> = {},
  origin?: McpToolOrigin,
): Promise<string> {
  return (await checkToolUse({ ...guard, jobType }, tool, input, origin)).behavior;
}

describe("platform MCP tool names", () => {
  it("qualifies tool names the way the producer runtime does", () => {
    expect(qualifiedToolName("kb.search")).toBe("mcp__loomcast__kb_search");
    expect(qualifiedToolName("kb.save_brainstorm")).toBe("mcp__loomcast__kb_save_brainstorm");
    expect(qualifiedToolName("workspace.get")).toBe("mcp__loomcast__workspace_get");
    expect(normalizeMcpName("a.b c/d-e_f")).toBe("a_b_c_d-e_f");
  });

  it("keeps qualified names unique across the platform's tools", () => {
    const names = Object.keys(mcpTools).map(qualifiedToolName);
    expect(new Set(names).size).toBe(names.length);
  });

  it("allow-lists only tools that job tokens may call, and only reads for analysis", () => {
    for (const [jobType, tools] of Object.entries(MCP_TOOL_ALLOW_LIST)) {
      for (const tool of tools) {
        const policy = mcpTools[tool].jobTokens;
        // `project_chat` tools reach only chat sessions, which the server holds to their project.
        expect(
          policy === "allow" || (policy === "project_chat" && jobType.startsWith("producer.chat")),
          `${jobType}: ${tool}`,
        ).toBe(true);
      }
    }
    for (const tool of MCP_TOOL_ALLOW_LIST["kb.analyze_reference"]) {
      expect(mcpTools[tool].scope).toBe("mcp:read");
    }
  });

  it("builds the platform server entry with the job token, or none without access", () => {
    const token = testJobToken();
    expect(mcpServersFor(undefined)).toEqual({});
    expect(mcpServersFor({ url: new URL("https://loomcast.example.com/mcp"), token })).toEqual({
      loomcast: {
        type: "http",
        url: "https://loomcast.example.com/mcp",
        headers: { Authorization: `Bearer ${token}` },
        alwaysLoad: true,
      },
    });
  });
});

describe("permission matrix per job type", () => {
  // The documented chat list: phase 1's studio tools, plus saving scripts and notes as text,
  // the eye review, a text stage's skill and a skill draft.
  const studioMcp = [
    "studio.list_projects",
    "studio.get_project",
    "studio.create_project",
    "studio.add_source",
    "studio.run_tool",
    "studio.review_run",
    "studio.run_skill",
    "studio.get_run",
    "studio.get_artifact",
    "studio.add_artifact",
    "studio.add_note",
    "studio.add_comment",
    "studio.set_stage",
    "skill.create_draft",
    "tool.list",
    "skill.list",
  ];
  // The documented research list (spec 9c): the read-only research tools and extractions,
  // never adding or scanning pages, the niche or a job's ingest tools.
  const chatResearchMcp = [
    "research.list_videos",
    "research.top_topics",
    "research.list_accounts",
    "research.get_page",
    "research.list_pages",
    "research.search_posts",
    "research.get_post",
    "research.page_schedule",
    "research.get_task",
    "research.usage",
    "research.extract_posts",
  ];
  // In a project's own chat, for that project only (the guard and the server check the id).
  const projectChatMcp = [
    "studio.record_run",
    "studio.finalize_artifact",
    "studio.request_review",
    "studio.get_review",
    "studio.update_project",
    "studio.read_chat",
    "studio.set_plan",
    "studio.update_plan_step",
    "studio.get_plan",
    "studio.approve_from_chat",
  ];
  const chatMcp = [
    "kb.search",
    "kb.get",
    "kb.save_brainstorm",
    "kb.add_decision",
    "kb.add_reference",
    "workspace.get",
    ...studioMcp,
    ...chatResearchMcp,
    ...projectChatMcp,
  ];
  const analysisMcp = ["kb.search", "kb.get", "workspace.get"];
  const productionMcp = ["content.get", "format.get_rules", "kb.search", "kb.get", "workspace.get"];
  const researchReads = Object.keys(mcpTools).filter(
    (tool) =>
      (tool.startsWith("research.") || tool.startsWith("graph.")) &&
      mcpTools[tool as keyof typeof mcpTools].scope === "mcp:read",
  );
  const skillDraftMcp = [
    "studio.get_project",
    "studio.get_artifact",
    "kb.search",
    "kb.get",
    "tool.list",
    "skill.get_draft",
    "skill.save_draft",
    ...researchReads,
  ];
  const skillRunMcp = [
    "studio.get_project",
    "studio.get_artifact",
    "studio.add_artifact",
    "studio.add_note",
    "kb.search",
    "kb.get",
    // The read-only research and graph tools, once they exist.
    ...Object.keys(mcpTools).filter(
      (tool) =>
        (tool.startsWith("research.") || tool.startsWith("graph.")) &&
        mcpTools[tool as keyof typeof mcpTools].scope === "mcp:read",
    ),
  ];

  it("allows exactly the allow-listed platform tools for each job type", async () => {
    const matrix: Record<ProducerJobType, readonly string[]> = {
      "producer.chat": chatMcp,
      "producer.chat_shell": chatMcp,
      "kb.analyze_reference": analysisMcp,
      "kb.competitor_report": analysisMcp,
      "research.refine_ideas": [],
      "content.write_script": productionMcp,
      "content.storyboard": productionMcp,
      "content.revise": productionMcp,
      "studio.review": [],
      "studio.run_skill": skillRunMcp,
      "studio.skill_draft": skillDraftMcp,
    };
    for (const [jobType, allowed] of Object.entries(matrix) as [
      ProducerJobType,
      readonly string[],
    ][]) {
      for (const tool of Object.keys(mcpTools)) {
        const expected = allowed.includes(tool) ? "allow" : "deny";
        // A call with valid arguments for the session's own project and run.
        const decision = await checkToolUse(
          { ...guard, jobType, mcpScope: SCOPE },
          qualifiedToolName(tool),
          { ...SCOPED_INPUT },
          PLATFORM,
        );
        expect(decision.behavior, `${jobType} ${tool}`).toBe(expected);
      }
      expect(allowedMcpTools(jobType)).toEqual(allowed.map(qualifiedToolName));
      expect(deniedMcpTools(jobType)).toHaveLength(Object.keys(mcpTools).length - allowed.length);
    }
  });

  it("gives the studio tools to chat sessions only, never Bash or a scheduling tool", async () => {
    for (const jobType of PRODUCER_JOB_TYPES) {
      const elsewhere = [...skillRunMcp, ...skillDraftMcp];
      for (const tool of studioMcp.filter((name) => !elsewhere.includes(name))) {
        expect(await decide(jobType, qualifiedToolName(tool), {}, PLATFORM), tool).toBe(
          jobType === "producer.chat" || jobType === "producer.chat_shell" ? "allow" : "deny",
        );
      }
    }
    const chatDenied = [
      "studio.send_to_library",
      "studio.post_message",
      "skill.save_draft",
      "skill.publish_draft",
      "studio.cancel_run",
      "studio.link_item",
      "tool.publish_catalog",
      "research.set_niche",
      "research.add_page",
      "research.scan_page",
      "research.track_account",
      "research.add_videos",
      "research.tag_video",
      "research.ingest_listing",
      "research.ingest_intel",
      "research.put_frames",
      "research.finalize_frames",
      ...Object.keys(mcpTools).filter((tool) => tool.startsWith("calendar.")),
    ];
    for (const tool of chatDenied) {
      expect(await decide("producer.chat", qualifiedToolName(tool), {}, PLATFORM), tool).toBe(
        "deny",
      );
    }
    expect(await decide("producer.chat", "Bash", { command: "cm analyze x" })).toBe("deny");
  });

  it("denies other MCP servers and unknown MCP tools", async () => {
    for (const jobType of PRODUCER_JOB_TYPES) {
      expect(await decide(jobType, "mcp__other__kb_search")).toBe("deny");
      expect(
        await decide(jobType, "mcp__loomcast__kb_search", {}, { name: "other", source: "user" }),
      ).toBe("deny");
      expect(await decide(jobType, "mcp__loomcast__shell_exec", {}, PLATFORM)).toBe("deny");
      const search = allowedMcpTools(jobType).includes("mcp__loomcast__kb_search")
        ? "allow"
        : "deny";
      expect(await decide(jobType, "mcp__loomcast__kb_search", {}, PLATFORM)).toBe(search);
      expect(await decide(jobType, "mcp__loomcast__kb_search")).toBe(search);
    }
  });

  it("gives chat every producer tool and analysis only reads", async () => {
    expect(builtinToolsFor("producer.chat")).toEqual([
      "Read",
      "Glob",
      "Grep",
      "Write",
      "Edit",
      "WebSearch",
      "WebFetch",
    ]);
    expect(builtinToolsFor("kb.analyze_reference")).toEqual(["Read", "Glob", "Grep"]);
    expect(builtinToolsFor("kb.competitor_report")).toEqual(["Read", "Glob", "Grep"]);
    expect(builtinToolsFor("content.write_script")).toEqual(["Read", "Glob", "Grep"]);
    expect(builtinToolsFor("content.revise")).toEqual(["Read", "Glob", "Grep"]);
    expect(builtinToolsFor("content.storyboard")).toEqual(["Read", "Glob", "Grep", "Bash"]);
    expect(deniedBuiltinTools("producer.chat")).toEqual(["Bash"]);
    expect(deniedBuiltinTools("kb.analyze_reference")).toEqual([
      "Write",
      "Edit",
      "WebSearch",
      "WebFetch",
      "Bash",
    ]);
    expect(deniedBuiltinTools("content.storyboard")).toEqual([
      "Write",
      "Edit",
      "WebSearch",
      "WebFetch",
    ]);

    const inside = join(workspace, "notes.md");
    const writes: [string, Record<string, unknown>][] = [
      ["Write", { file_path: inside, content: "x" }],
      ["Edit", { file_path: join(workspace, "script.md"), old_string: "a", new_string: "b" }],
      ["WebFetch", { url: "https://example.com", prompt: "x" }],
      ["WebSearch", { query: "x" }],
    ];
    for (const [tool, input] of writes) {
      expect(await decide("producer.chat", tool, input), tool).toBe("allow");
      const decision = await checkToolUse(
        { ...guard, jobType: "kb.analyze_reference" },
        tool,
        input,
      );
      expect(decision.behavior, tool).toBe("deny");
      expect(decision.behavior === "deny" && decision.message).toContain("read-only");
    }
    for (const tool of ["Bash", "NotebookEdit", "Task"]) {
      expect(await decide("kb.analyze_reference", tool, { command: "ls" })).toBe("deny");
    }
  });

  it("keeps production-step reads inside the workspace and denies their writes", async () => {
    for (const jobType of [
      "kb.competitor_report",
      "content.write_script",
      "content.storyboard",
      "content.revise",
    ] as const) {
      expect(await decide(jobType, "Read", { file_path: join(workspace, "script.md") })).toBe(
        "allow",
      );
      expect(await decide(jobType, "Read", { file_path: "/etc/hosts" })).toBe("deny");
      expect(await decide(jobType, "Glob", { pattern: "../**" })).toBe("deny");
      expect(
        await decide(jobType, "Write", { file_path: join(workspace, "x.md"), content: "x" }),
      ).toBe("deny");
      expect(await decide(jobType, "WebFetch", { url: "https://example.com", prompt: "x" })).toBe(
        "deny",
      );
    }
  });

  it("confines a skill run's platform calls to its own project and run, text only", async () => {
    const PROJECT = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const RUN = "8b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e";
    const OTHER = "9c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e6f";
    const scoped = async (tool: string, input: Record<string, unknown>) =>
      (
        await checkToolUse(
          {
            ...guard,
            jobType: "studio.run_skill",
            mcpScope: { studioProjectId: PROJECT, runId: RUN },
          },
          qualifiedToolName(tool),
          input,
          PLATFORM,
        )
      ).behavior;
    const text = { studioProjectId: PROJECT, runId: RUN, kind: "document", role: "script.draft" };
    expect(await scoped("studio.add_artifact", { ...text, title: "v1", text: "Hook" })).toBe(
      "allow",
    );
    expect(
      await scoped("studio.add_artifact", { ...text, studioProjectId: OTHER, text: "x" }),
    ).toBe("deny");
    expect(await scoped("studio.add_artifact", { ...text, runId: OTHER, text: "x" })).toBe("deny");
    expect(await scoped("studio.add_artifact", { ...text, runId: undefined, text: "x" })).toBe(
      "deny",
    );
    expect(
      await scoped("studio.add_artifact", {
        ...text,
        upload: { filename: "a.mp4", mime: "video/mp4", bytes: 1, sha256: "0".repeat(64) },
      }),
    ).toBe("deny");
    expect(await scoped("studio.add_note", { studioProjectId: PROJECT, bodyMd: "n" })).toBe(
      "allow",
    );
    expect(await scoped("studio.add_note", { studioProjectId: OTHER, bodyMd: "n" })).toBe("deny");
    expect(await scoped("studio.get_project", { studioProjectId: OTHER })).toBe("deny");
    expect(await scoped("studio.get_artifact", { artifactId: OTHER })).toBe("allow");
    expect(await scoped("kb.search", { query: "hooks" })).toBe("allow");
    for (const tool of [
      "studio.run_tool",
      "studio.run_skill",
      "skill.save_draft",
      "post.schedule",
    ]) {
      expect(await scoped(tool, {}), tool).toBe("deny");
    }
    expect(builtinToolsFor("studio.run_skill")).toEqual(["Read", "Glob", "Grep"]);
    expect(await decide("studio.run_skill", "Read", { file_path: "/etc/hosts" })).toBe("deny");
    expect(
      await decide("studio.run_skill", "Write", { file_path: join(workspace, "x"), content: "" }),
    ).toBe("deny");
  });

  it("lets chat add only text script versions and notes", async () => {
    const chat = async (input: Record<string, unknown>) =>
      decide("producer.chat", qualifiedToolName("studio.add_artifact"), input, PLATFORM);
    const base = { studioProjectId: SCOPE.studioProjectId, kind: "document", title: "Script v4" };
    expect(await chat({ ...base, role: "script.draft", text: "01 Do you know…?" })).toBe("allow");
    expect(await chat({ ...base, role: "notes.hooks", text: "n" })).toBe("allow");
    expect(await chat({ ...base, role: "script.final", text: "x" })).toBe("deny");
    expect(await chat({ ...base, role: "analysis.workflow", text: "x" })).toBe("deny");
    expect(await chat({ ...base, role: "notes.", text: "x" })).toBe("deny");
    expect(await chat({ ...base, role: "script.draft" })).toBe("deny");
    expect(
      await chat({
        ...base,
        role: "script.draft",
        upload: { filename: "a.mp4", mime: "video/mp4", bytes: 1, sha256: "0".repeat(64) },
      }),
    ).toBe("deny");
  });

  it("lets a skill-author session read and save only its own draft, never publish", async () => {
    const OTHER = "9c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e6f";
    const author = async (tool: string, input: Record<string, unknown>, draftId?: string) =>
      (
        await checkToolUse(
          {
            ...guard,
            jobType: "studio.skill_draft",
            mcpScope: { ...SCOPE, ...(draftId === undefined ? {} : { draftId }) },
          },
          qualifiedToolName(tool),
          input,
          PLATFORM,
        )
      ).behavior;
    const files = [{ path: "SKILL.md", content: "---\nname: x\n---\n" }];
    expect(await author("skill.save_draft", { draftId: DRAFT, files })).toBe("allow");
    expect(await author("skill.get_draft", { draftId: DRAFT })).toBe("allow");
    expect(await author("skill.save_draft", { draftId: OTHER, files })).toBe("deny");
    expect(await author("skill.get_draft", { draftId: OTHER })).toBe("deny");
    expect(await author("skill.save_draft", { files })).toBe("deny");
    for (const tool of [
      "skill.publish_draft",
      "skill.create_draft",
      "studio.add_artifact",
      "studio.run_skill",
    ]) {
      expect(await author(tool, { ...SCOPE }), tool).toBe("deny");
    }
    // A stage run never gets the draft tools, whatever it passes.
    expect(
      (
        await checkToolUse(
          { ...guard, jobType: "studio.run_skill", mcpScope: SCOPE },
          qualifiedToolName("skill.save_draft"),
          { draftId: DRAFT, files },
          PLATFORM,
        )
      ).behavior,
    ).toBe("deny");
  });

  it("lets the eye review only look at files inside its analysis folder", async () => {
    expect(builtinToolsFor("studio.review")).toEqual(["Read", "Glob"]);
    expect(deniedBuiltinTools("studio.review")).toEqual([
      "Grep",
      "Write",
      "Edit",
      "WebSearch",
      "WebFetch",
      "Bash",
    ]);
    expect(allowedMcpTools("studio.review")).toEqual([]);
    const review = (tool: string, input: Record<string, unknown>) =>
      decide("studio.review", tool, input);
    expect(await review("Read", { file_path: join(workspace, "storyboard.jpg") })).toBe("allow");
    expect(await review("Read", { file_path: "shots/shot_001.jpg" })).toBe("allow");
    expect(await review("Glob", { pattern: "shots/*.jpg" })).toBe("allow");
    expect(await review("Read", { file_path: join(outside, "secret.txt") })).toBe("deny");
    expect(await review("Read", { file_path: "../breakdown.json" })).toBe("deny");
    expect(await review("Glob", { pattern: "**/*", path: base })).toBe("deny");
    expect(await review("Grep", { pattern: "x" })).toBe("deny");
    expect(await review("Write", { file_path: join(workspace, "a.json"), content: "{}" })).toBe(
      "deny",
    );
    expect(await review("Bash", { command: "ls" })).toBe("deny");
    expect(await review("WebFetch", { url: "https://example.com", prompt: "x" })).toBe("deny");
    expect(await review("mcp__loomcast__studio_add_artifact", {})).toBe("deny");
  });

  it("keeps analysis reads and searches inside the workspace", async () => {
    const analysis = (tool: string, input: Record<string, unknown>) =>
      decide("kb.analyze_reference", tool, input);
    expect(await analysis("Read", { file_path: join(workspace, "script.md") })).toBe("allow");
    expect(await analysis("Read", { file_path: "script.md" })).toBe("allow");
    expect(await analysis("Glob", { pattern: "**/*.md" })).toBe("allow");
    expect(await analysis("Grep", { pattern: "hook" })).toBe("allow");
    expect(await analysis("Grep", { pattern: "hook", path: workspace, glob: "*.txt" })).toBe(
      "allow",
    );

    expect(await analysis("Read", { file_path: join(outside, "secret.txt") })).toBe("deny");
    expect(await analysis("Read", { file_path: "../outside/secret.txt" })).toBe("deny");
    expect(await analysis("Read", {})).toBe("deny");
    expect(await analysis("Glob", { pattern: "**/*", path: base })).toBe("deny");
    expect(await analysis("Glob", { pattern: `${outside}/**` })).toBe("deny");
    expect(await analysis("Glob", { pattern: "../**/*.txt" })).toBe("deny");
    expect(await analysis("Grep", { pattern: "x", path: "/etc" })).toBe("deny");
    expect(await analysis("Grep", { pattern: "x", glob: "../../**" })).toBe("deny");

    symlinkSync(outside, join(workspace, "escape"));
    expect(await analysis("Read", { file_path: join(workspace, "escape", "secret.txt") })).toBe(
      "deny",
    );
    expect(await analysis("Grep", { pattern: "x", path: "escape" })).toBe("deny");
  });
});
