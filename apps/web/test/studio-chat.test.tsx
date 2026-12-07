import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { studioRunsSeed } from "@/mocks/studio-runs";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

// No browser here: the Chat tab and the side column are asserted by structure and class. Under
// `lg` Chat is a tab; from `lg` up it is the side column beside every tab and stage.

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

async function openB2(stage?: string) {
  const setup = studioSetup();
  setup.studio.artifacts.push(...studioRunsSeed(setup.workspace.id).scripts);
  const view = renderApp(projectPath(ids.b2, stage), setup.db);
  await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
  return { ...setup, ...view };
}

describe("chat on a project", () => {
  afterEach(() => {
    window.matchMedia = original;
  });

  it("is a tab under lg that opens the project's own conversation", async () => {
    setWidth(900);
    const requests = recordRequests();
    const { user, db, studio } = await openB2();
    const tabs = screen.getByRole("tablist", { name: "Project sections" });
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

  it("is the side column from lg up, and sends the open stage with each message", async () => {
    setWidth(1440);
    const requests = recordRequests();
    const { user } = await openB2("research");
    const chat = within(slot("project-side")).getByRole("region", { name: "Chat" });
    expect(within(chat).getByText("About Research")).toBeVisible();
    await within(chat).findByText("No messages yet");

    await user.type(within(chat).getByRole("textbox"), "Which facts are weakest?");
    await user.click(within(chat).getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(
        requests.find((request) => request.method === "POST" && request.path.endsWith("/messages"))
          ?.body,
      ).toMatchObject({
        text: "Which facts are weakest?",
        stage: "research",
      }),
    );
    const bubble = await within(chat).findByText("Which facts are weakest?");
    const sent = bubble.closest("div.flex-col");
    expect(within(sent as HTMLElement).getByText("About: Research")).toBeVisible();

    // Another stage: the header and the next message follow it.
    await user.click(screen.getByRole("tab", { name: /^Script, / }));
    expect(within(chat).getByText("About Script")).toBeVisible();
  });

  it("opens Chat from the Script card's Ask in chat", async () => {
    setWidth(1440);
    const { user } = await openB2("script");
    await user.click(within(slot("project-side")).getByRole("radio", { name: "Discussion" }));
    const script = screen.getByRole("region", { name: "Script" });
    await user.click(within(script).getByRole("button", { name: "Ask in chat" }));
    expect(await within(slot("project-side")).findByRole("region", { name: "Chat" })).toBeVisible();
  });

  it("opens the Chat tab from Ask in chat under lg", async () => {
    setWidth(800);
    const { user, router } = await openB2("script");
    const script = screen.getByRole("region", { name: "Script" });
    await user.click(within(script).getByRole("button", { name: "Ask in chat" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ tab: "chat" }));
    expect(await screen.findByRole("region", { name: "Chat" })).toBeVisible();
  });
});
