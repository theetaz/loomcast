import { RESEARCH_TASK_END_BLOCK } from "@loomcast/contracts";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RESEARCH_CARDS_MAX, researchRefs } from "@/features/conversation/cards/research-refs";
import { mockConversation, mockMessage } from "@/mocks/conversations";
import { MOCK_USER } from "@/mocks/db";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";
import { RESEARCH_WORKSPACE_SLUG, researchPostsSetup } from "./support/research-posts";

const chatPath = `/w/${RESEARCH_WORKSPACE_SLUG}/chat`;
const NOW = Date.parse("2026-12-04T10:00:00.000Z");

const content = (text: string, blocks: Record<string, unknown>[] = []) => ({
  content: { text, blocks: blocks as { type: string }[] },
});

describe("research cards in the chat thread", () => {
  it("reads the posts and pages a message names", () => {
    const { seed } = researchPostsSetup(NOW);
    const post = seed.posts.done.id;
    const other = seed.posts.listedOnly.id;
    const page = seed.pages.tiktok.id;
    expect(
      researchRefs(
        content(`See [the reel](/w/${RESEARCH_WORKSPACE_SLUG}/research/posts/${other}).`, [
          {
            type: RESEARCH_TASK_END_BLOCK,
            taskId: seed.tasks.succeeded.id,
            kind: "extract",
            status: "succeeded",
            pageId: page,
            postId: post,
          },
          { type: "tool_use", name: "research.get_page", input: { pageId: page } },
          { type: "research.post", videoId: post },
        ]),
      ),
    ).toEqual([
      { kind: "post", id: post },
      { kind: "page", id: page },
      { kind: "post", id: other },
    ]);
    // A listing that ended names its page.
    expect(
      researchRefs(
        content("", [
          {
            type: RESEARCH_TASK_END_BLOCK,
            taskId: seed.tasks.listRunning.id,
            kind: "list",
            status: "failed",
            pageId: page,
            postId: null,
          },
        ]),
      ),
    ).toEqual([{ kind: "page", id: page }]);
    const many = Object.values(seed.posts)
      .map((entry) => `/research/posts/${entry.id}`)
      .join(" ");
    expect(researchRefs(content(many))).toHaveLength(RESEARCH_CARDS_MAX);
    expect(researchRefs(content("No research here, nor /research/posts/not-an-id."))).toEqual([]);
  });

  it("shows a post without a cover and a page without numbers, with links", async () => {
    const { db, workspace, seed } = researchPostsSetup(NOW);
    const post = seed.posts.listedOnly;
    const page = seed.pages.neverListed;
    const conversation = mockConversation({
      workspaceId: workspace.id,
      createdBy: MOCK_USER.id,
      title: "Research",
      createdAt: "2026-12-04T09:00:00.000Z",
      lastMessageAt: "2026-12-04T09:02:00.000Z",
    });
    db.conversations.push(conversation);
    db.messages.push(
      mockMessage({
        conversationId: conversation.id,
        role: "assistant",
        content: {
          text: `Here is [the post](/w/${workspace.id}/research/posts/${post.id}) and [the page](/w/${workspace.id}/research/pages/${page.id}).`,
        },
        createdAt: "2026-12-04T09:01:00.000Z",
      }),
    );
    const stream = fakeStream(db);
    renderApp(chatPath, db, [], { createEventSource: stream.factory });

    const postCard = await screen.findByRole("region", { name: "Research post" });
    expect(await within(postCard).findByText("Listed only")).toBeVisible();
    expect(within(postCard).getByText("20K views")).toBeVisible();
    expect(postCard.querySelector("[data-slot=post-cover] img")).toBeNull();
    expect(within(postCard).getByRole("link", { name: "Open post" })).toHaveAttribute(
      "href",
      `/w/${RESEARCH_WORKSPACE_SLUG}/research/posts/${post.id}`,
    );

    const pageCard = await screen.findByRole("region", { name: "Research page" });
    expect(await within(pageCard).findByText("No numbers yet")).toBeVisible();
    expect(within(pageCard).getByText("@newcomer.mech · TikTok")).toBeVisible();
    expect(within(pageCard).getByRole("link", { name: "Open page" })).toHaveAttribute(
      "href",
      `/w/${RESEARCH_WORKSPACE_SLUG}/research/pages/${page.id}`,
    );
  });

  it("shows the post an extraction asked for in Chat broke down, under its event", async () => {
    const { db, workspace, seed } = researchPostsSetup(NOW);
    const post = seed.posts.done;
    const conversation = mockConversation({
      workspaceId: workspace.id,
      createdBy: MOCK_USER.id,
      title: "Research",
      createdAt: "2026-12-04T09:00:00.000Z",
      lastMessageAt: "2026-12-04T09:05:00.000Z",
    });
    db.conversations.push(conversation);
    db.messages.push(
      mockMessage({
        conversationId: conversation.id,
        role: "event",
        content: {
          text: `Extract ${post.externalId}: done.`,
          blocks: [
            {
              type: RESEARCH_TASK_END_BLOCK,
              taskId: seed.tasks.succeeded.id,
              kind: "extract",
              status: "succeeded",
              pageId: post.accountId,
              postId: post.id,
            },
          ],
        },
        createdAt: "2026-12-04T09:05:00.000Z",
      }),
    );
    const stream = fakeStream(db);
    renderApp(chatPath, db, [], { createEventSource: stream.factory });

    expect(await screen.findByText(`Extract ${post.externalId}: done.`)).toBeVisible();
    const card = await screen.findByRole("region", { name: "Research post" });
    expect(await within(card).findByText("Breakdown")).toBeVisible();
    expect(card.querySelector("[data-slot=post-cover] img")).toHaveAttribute(
      "src",
      post.coverUrl ?? "",
    );
  });
});
