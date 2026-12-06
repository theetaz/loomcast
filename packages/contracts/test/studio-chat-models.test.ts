import { describe, expect, it } from "vitest";
import {
  AgentCapabilitiesSchema,
  CHAT_MODELS,
  ChatModelIdSchema,
  chatApprovalQuote,
  chatModelAvailable,
  chatModelById,
  DEFAULT_CHAT_ROUTING,
  getJobDefinition,
  mentionedChatModels,
  messageModel,
  PostMessageRequestSchema,
  planStepProblems,
  resolveChatRouting,
  StudioApproveFromChatInputSchema,
  type StudioPlanStep,
  StudioPlanStepsInputSchema,
  StudioPostMessageInputSchema,
  StudioRecordRunInputSchema,
  StudioSetPlanInputSchema,
  settledPlanStatus,
} from "../src";

const project = "0190f3c2-6b1d-7d55-a3a8-1c2d3e4f5a6b";
const message = "0190f3c2-6b1d-7d55-a3a8-1c2d3e4f5a6c";

describe("chat model registry", () => {
  it("lists the default, the four producer models and the second runtime", () => {
    expect(CHAT_MODELS.map((model) => model.id)).toEqual([
      "default",
      "fable-5.2",
      "opus-5.5",
      "sonnet-5.5",
      "haiku-5.5",
      "codex",
    ]);
    expect(chatModelById("fable-5.2")).toMatchObject({
      label: "Fable 5.2",
      runtime: "claude",
      model: "claude-fable-5-2",
    });
    expect(chatModelById("haiku-5.5")?.model).toBe("claude-haiku-5-5");
    expect(chatModelById("codex")).toMatchObject({ runtime: "codex", model: null });
    expect(ChatModelIdSchema.safeParse("gpt").success).toBe(false);
  });

  it("knows which models a Mac can run", () => {
    expect(chatModelAvailable("opus-5.5", ["claude"])).toBe(true);
    expect(chatModelAvailable("codex", ["claude"])).toBe(false);
    expect(chatModelAvailable("codex", ["claude", "codex"])).toBe(true);
    expect(chatModelAvailable("nope", ["claude", "codex"])).toBe(false);
  });

  it("finds the models a message names, in order", () => {
    expect(
      mentionedChatModels("Using Fable 5.2 create the script, then with Codex fix the scene"),
    ).toEqual(["fable-5.2", "codex"]);
    expect(mentionedChatModels("ask opus, then haiku")).toEqual(["opus-5.5", "haiku-5.5"]);
    expect(mentionedChatModels("a fabled codexes story")).toEqual([]);
    expect(mentionedChatModels("no model here")).toEqual([]);
  });

  it("routes by kind with the Mac's overrides on top", () => {
    expect(DEFAULT_CHAT_ROUTING).toMatchObject({
      script: "default",
      research: "default",
      "3d": "fable-5.2",
      visuals: "fable-5.2",
      code: "codex",
    });
    expect(resolveChatRouting({ code: "opus-5.5" })).toMatchObject({
      code: "opus-5.5",
      "3d": "fable-5.2",
    });
  });

  it("carries the model from the post to the job and the message", () => {
    expect(
      PostMessageRequestSchema.parse({ text: "hi", clientMessageId: message, model: "codex" })
        .model,
    ).toBe("codex");
    expect(
      StudioPostMessageInputSchema.parse({
        studioProjectId: project,
        text: "hi",
        model: "sonnet-5.5",
      }).model,
    ).toBe("sonnet-5.5");
    expect(
      PostMessageRequestSchema.safeParse({ text: "hi", clientMessageId: message, model: "x" })
        .success,
    ).toBe(false);
    const payload = getJobDefinition("producer.chat").payload.parse({
      conversationId: project,
      workspaceId: project,
      messageId: message,
      text: "hi",
      model: "fable-5.2",
    });
    expect(payload.model).toBe("fable-5.2");
    expect(messageModel({ text: "", blocks: [{ type: "chat_model", model: "opus-5.5" }] })).toBe(
      "opus-5.5",
    );
    expect(messageModel({ text: "", blocks: [{ type: "chat_model", model: "x" }] })).toBeNull();
    expect(
      StudioRecordRunInputSchema.parse({
        studioProjectId: project,
        tool: "agent.delegate",
        status: "running",
        model: "codex",
      }).model,
    ).toBe("codex");
  });

  it("lets an agent report its runtimes in hello", () => {
    const base = { slots: { producer: 1, render: 1, tool: 1 }, cm: null, tools: [] };
    expect(AgentCapabilitiesSchema.parse(base).runtimes).toBeUndefined();
    expect(
      AgentCapabilitiesSchema.parse({ ...base, runtimes: ["claude", "codex"] }).runtimes,
    ).toEqual(["claude", "codex"]);
    expect(AgentCapabilitiesSchema.safeParse({ ...base, runtimes: ["other"] }).success).toBe(false);
  });
});

describe("studio plans", () => {
  it("accepts a chain with parallel steps", () => {
    const steps = StudioPlanStepsInputSchema.parse([
      { id: "research", title: "Research", stage: "research", kind: "research" },
      {
        id: "script",
        title: "Script",
        stage: "script",
        model: "fable-5.2",
        dependsOn: ["research"],
      },
      { id: "scene", title: "3D scene", stage: "visuals", kind: "3d", dependsOn: ["research"] },
      { id: "render", title: "Render", stage: "render", dependsOn: ["script", "scene"] },
    ]);
    expect(steps).toHaveLength(4);
    expect(
      StudioSetPlanInputSchema.safeParse({
        studioProjectId: project,
        goal: "Make the reel",
        steps,
      }).success,
    ).toBe(true);
  });

  it("refuses repeated ids, unknown or self dependencies and cycles", () => {
    expect(planStepProblems([{ id: "a" }, { id: "a" }])).toEqual([
      { index: 1, message: 'Step id "a" repeats' },
    ]);
    expect(planStepProblems([{ id: "a", dependsOn: ["b"] }])[0]?.message).toMatch(/No step "b"/);
    expect(planStepProblems([{ id: "a", dependsOn: ["a"] }])[0]?.message).toMatch(/itself/);
    const cycle = planStepProblems([
      { id: "a", dependsOn: ["c"] },
      { id: "b", dependsOn: ["a"] },
      { id: "c", dependsOn: ["b"] },
      { id: "d" },
    ]);
    expect(cycle.map((problem) => problem.index)).toEqual([0, 1, 2]);
    expect(StudioPlanStepsInputSchema.safeParse([]).success).toBe(false);
    expect(StudioPlanStepsInputSchema.safeParse([{ id: "Bad Id", title: "x" }]).success).toBe(
      false,
    );
    expect(
      StudioPlanStepsInputSchema.safeParse([{ id: "a", title: "x", model: "gpt-9" }]).success,
    ).toBe(false);
  });

  it("settles a plan from its steps", () => {
    const step = (status: StudioPlanStep["status"]): StudioPlanStep => ({
      id: "a",
      title: "A",
      stage: null,
      kind: null,
      model: null,
      dependsOn: [],
      status,
      summary: null,
      runId: null,
      artifactIds: [],
      cancelRequested: false,
      startedAt: null,
      finishedAt: null,
    });
    expect(settledPlanStatus([step("done"), step("running")])).toBe("active");
    expect(settledPlanStatus([step("done"), step("skipped")])).toBe("done");
    expect(settledPlanStatus([step("done"), step("failed")])).toBe("failed");
    expect(settledPlanStatus([step("cancelled")])).toBe("cancelled");
  });
});

describe("approval in chat", () => {
  it("needs a quote of some length and reads it back from the note", () => {
    const base = { studioProjectId: project, stage: "script", messageId: message };
    expect(StudioApproveFromChatInputSchema.safeParse({ ...base, quote: "go" }).success).toBe(
      false,
    );
    expect(
      StudioApproveFromChatInputSchema.safeParse({
        ...base,
        quote: "the script and then the voice",
      }).success,
    ).toBe(true);
    expect(chatApprovalQuote({ decisionNote: "Approved in chat: then the voice" })).toBe(
      "then the voice",
    );
    expect(chatApprovalQuote({ decisionNote: "Looks good" })).toBeNull();
    expect(chatApprovalQuote({ decisionNote: null })).toBeNull();
  });
});
