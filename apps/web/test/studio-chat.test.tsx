import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { studioRunsSeed } from "@/mocks/studio-runs";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

// No browser here: the Chat tab and the Discussion | Chat column are asserted by structure and
// class. Under `xl` Chat is a tab; at `xl` and up the Discussion column switches to it, keeping
// the column's height rule so both columns end level.

const original = window.matchMedia;

function setWidth(width: number) {
  window.matchMedia = (query: string) => {
    const min = /min-width: (\d+)px/.exec(query)?.[1];
    return {
      ...original(query),
      matches: min ? width >= Number(min) : original(query).matches,
    } as MediaQueryList;
  };
}

const slot = (name: string) => {
  const element = document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
  if (!element) throw new Error(`No ${name}`);
  return element;
};

async function openB2() {
  const setup = studioSetup();
  setup.studio.artifacts.push(...studioRunsSeed(setup.workspace.id).scripts);
  const view = renderApp(projectPath(ids.b2), setup.db);
  await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
  return { ...setup, ...view };
}

describe("chat on a project", () => {
  afterEach(() => {
    window.matchMedia = original;
  });

  it("is a tab under xl that opens the project's own conversation", async () => {
    setWidth(1100);
    const requests = recordRequests();
    const { user, db, studio } = await openB2();
    const tabs = screen.getByRole("tablist", { name: "Project sections" });
    expect(within(tabs).queryByRole("tab", { name: /Discussion/ })).not.toBeInTheDocument();
    await user.click(within(tabs).getByRole("tab", { name: "Chat" }));
    const chat = await screen.findByRole("region", { name: "Chat" });
    expect(await within(chat).findByText("No messages yet")).toBeVisible();
    expect(within(chat).getByRole("textbox")).toBeVisible();
    expect(
      requests.filter((request) => request.path === `/api/studio/projects/${ids.b2}/conversation`),
    ).toHaveLength(1);
    // Created once and kept on the project.
    expect(db.conversations).toHaveLength(1);
    expect(studio.projects.find((project) => project.id === ids.b2)?.conversationId).toBe(
      db.conversations[0]?.id,
    );
  });

  it("switches the Discussion column to Chat at xl, keeping the column's height rule", async () => {
    setWidth(1440);
    const { user } = await openB2();
    const tabs = screen.getByRole("tablist", { name: "Project sections" });
    expect(within(tabs).queryByRole("tab", { name: "Chat" })).not.toBeInTheDocument();
    const column = slot("project-discussion");
    const toggle = within(column).getByRole("radiogroup", { name: "Show in the column" });
    expect(within(toggle).getByRole("radio", { name: "Discussion" })).toBeChecked();
    await user.click(within(toggle).getByRole("radio", { name: "Chat" }));

    const chat = await within(column).findByRole("region", { name: "Chat" });
    expect(chat).toHaveClass("flex", "h-full", "min-h-110", "flex-col");
    expect(slot("project-grid")).toHaveClass("grid", "items-stretch");
    expect(within(column).queryByRole("region", { name: "Discussion" })).not.toBeInTheDocument();
    // Back to Discussion, which keeps its own height rule.
    await user.click(within(chat).getByRole("radio", { name: "Discussion" }));
    expect(slot("discussion")).toHaveClass("flex", "h-full", "flex-col");
  });

  it("opens Chat from the Script card's Ask in chat", async () => {
    setWidth(1440);
    const { user } = await openB2();
    const script = screen.getByRole("region", { name: "Script" });
    await user.click(within(script).getByRole("button", { name: "Ask in chat" }));
    expect(
      await within(slot("project-discussion")).findByRole("region", { name: "Chat" }),
    ).toBeVisible();
  });

  it("opens the Chat tab from Ask in chat under xl", async () => {
    setWidth(800);
    const { user, router } = await openB2();
    await user.click(screen.getByRole("tab", { name: "Workspace" }));
    const script = screen.getByRole("region", { name: "Script" });
    await user.click(within(script).getByRole("button", { name: "Ask in chat" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ tab: "chat" }));
    expect(await screen.findByRole("region", { name: "Chat" })).toBeVisible();
  });
});
