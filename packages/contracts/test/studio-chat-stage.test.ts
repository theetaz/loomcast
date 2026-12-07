import { describe, expect, it } from "vitest";
import {
  messageStage,
  PostMessageRequestSchema,
  ProducerChatPayloadSchema,
  STUDIO_STAGE_BLOCK,
} from "../src";

const ID = "4f7c2d4e-8b1a-4c3e-9f00-1a2b3c4d5e6f";

describe("the stage a project chat message is about", () => {
  it("takes an optional stage on a posted message and in the chat job", () => {
    expect(
      PostMessageRequestSchema.parse({ text: "hi", clientMessageId: ID, stage: "script" }),
    ).toMatchObject({ stage: "script" });
    expect(
      PostMessageRequestSchema.safeParse({ text: "hi", clientMessageId: ID, stage: "x" }).success,
    ).toBe(false);
    const payload = {
      conversationId: ID,
      workspaceId: ID,
      messageId: ID,
      text: "hi",
      studioProjectId: ID,
    };
    expect(ProducerChatPayloadSchema.parse({ ...payload, stage: "research" }).stage).toBe(
      "research",
    );
    expect(ProducerChatPayloadSchema.parse(payload).stage).toBeUndefined();
  });

  it("reads the stage block of a message", () => {
    expect(messageStage({ blocks: [{ type: STUDIO_STAGE_BLOCK, stage: "checks" }] })).toBe(
      "checks",
    );
    expect(messageStage({ blocks: [{ type: STUDIO_STAGE_BLOCK, stage: "bogus" }] })).toBeNull();
    expect(messageStage({})).toBeNull();
  });
});
