import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { runRefs } from "@/features/conversation/RunCard";
import { mockConversation, mockMessage } from "@/mocks/conversations";
import { MOCK_USER } from "@/mocks/db";
import { mockStudioRun } from "@/mocks/studio";
import { fakeStream } from "./support/live";
import { currentPath, renderApp } from "./support/render";
import { ids, projectPath, STUDIO_WORKSPACE_SLUG, studioSetup } from "./support/studio";

const chatPath = `/w/${STUDIO_WORKSPACE_SLUG}/chat`;

describe("tool runs in the chat thread", () => {
  it("reads the runs a message started from its blocks", () => {
    const content = (blocks: Record<string, unknown>[]) => ({
      content: { text: "", blocks: blocks as { type: string }[] },
    });
    expect(
      runRefs(
        content([
          { type: "studio.run", runId: ids.analyzeRunning, studioProjectId: ids.tunnel },
          { type: "tool_result", name: "studio.run_tool", run: { id: ids.decodeDone } },
          { type: "tool_use", name: "studio.get_run", runId: ids.decodeQueued },
          { type: "studio.run", runId: ids.analyzeRunning },
        ]),
      ),
    ).toEqual([
      { runId: ids.analyzeRunning, studioProjectId: ids.tunnel },
      { runId: ids.decodeDone, studioProjectId: null },
    ]);
    expect(runRefs({ content: { text: "No tools." } })).toEqual([]);
  });

  it("shows a run card that follows the run live and links to the project", async () => {
    const { db, workspace, studio } = studioSetup();
    const conversation = mockConversation({
      workspaceId: workspace.id,
      createdBy: MOCK_USER.id,
      title: "Tunnel reel",
      createdAt: "2026-12-01T09:00:00.000Z",
      lastMessageAt: "2026-12-01T09:01:00.000Z",
    });
    db.conversations.push(conversation);
    db.messages.push(
      mockMessage({
        conversationId: conversation.id,
        role: "user",
        content: { text: "Analyse the tunnel reel" },
        createdAt: "2026-12-01T09:00:00.000Z",
      }),
      mockMessage({
        conversationId: conversation.id,
        role: "assistant",
        content: {
          text: "I started cm analyze on the reel.",
          blocks: [{ type: "studio.run", runId: ids.analyzeRunning, studioProjectId: ids.tunnel }],
        },
        createdAt: "2026-12-01T09:01:00.000Z",
      }),
    );
    const stream = fakeStream(db);
    renderApp(chatPath, db, [], { createEventSource: stream.factory });

    const card = await screen.findByRole("region", { name: "Tool run" });
    expect(await within(card).findByText("breakdown 62%")).toBeVisible();
    expect(await within(card).findByText("How a hole becomes a tunnel")).toBeVisible();
    expect(within(card).getByRole("link", { name: "Open project" })).toHaveAttribute(
      "href",
      projectPath(ids.tunnel),
    );

    const running = studio.runs.find((run) => run.id === ids.analyzeRunning);
    stream.latest().emit({
      type: "studio.run.updated",
      payload: {
        run: mockStudioRun({
          ...(running ?? {}),
          id: ids.analyzeRunning,
          studioProjectId: ids.tunnel,
          workspaceId: workspace.id,
          tool: "cm.analyze",
          status: "succeeded",
          startedAt: "2026-12-01T09:01:00.000Z",
          finishedAt: "2026-12-01T09:03:00.000Z",
          artifactCount: 6,
        }),
      },
    });
    expect(await within(card).findByText("6 outputs")).toBeVisible();
  });

  it("opens the project's own conversation from Open in Chat", async () => {
    const { db, studio } = studioSetup();
    const { user, router } = renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    const open = screen.getByRole("link", { name: "Open in Chat" });
    expect(open).toHaveAttribute("href", `${chatPath}?project=${ids.tunnel}`);

    await user.click(open);
    const linked = () =>
      studio.projects.find((project) => project.id === ids.tunnel)?.conversationId ?? null;
    await waitFor(() => expect(linked()).not.toBeNull());
    await waitFor(() => expect(currentPath(router)).toBe(`${chatPath}?conversation=${linked()}`));
    // The same conversation as the project page's Chat, not a new one about it.
    expect(db.conversations.filter((entry) => entry.id === linked())).toHaveLength(1);
    expect(db.conversations.some((entry) => entry.title?.startsWith("Project: "))).toBe(false);
  });
});
