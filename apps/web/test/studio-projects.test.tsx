import { routes } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { mockStudioProject, mockStudioRun } from "@/mocks/studio";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { currentPath, renderApp } from "./support/render";
import { ids, projectPath, projectsPath, studioSetup } from "./support/studio";

function cards() {
  return within(screen.getByRole("list", { name: "Projects" }))
    .getAllByRole("article")
    .map((card) => card.getAttribute("aria-label"));
}

describe("studio projects list", () => {
  it("shows the active projects as cards with their stage, counts and running tool", async () => {
    const { db } = studioSetup();
    renderApp(projectsPath, db);

    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    await waitFor(() =>
      expect(cards()).toEqual(["How a hole becomes a tunnel", "B-2 Spirit build ladder"]),
    );
    expect(screen.getByText("2 projects")).toBeInTheDocument();
    const tunnel = screen.getByRole("article", { name: "How a hole becomes a tunnel" });
    expect(within(tunnel).getByText("Research")).toBeInTheDocument();
    expect(
      within(tunnel).getByText("2 sources · 4 runs · 1 note · 2 comments"),
    ).toBeInTheDocument();
    // The newest active run is the queued decode.
    expect(within(tunnel).getByText("cm decode · waiting")).toBeInTheDocument();
    const b2 = screen.getByRole("article", { name: "B-2 Spirit build ladder" });
    expect(within(b2).getByText("cm decode · transcribe")).toBeInTheDocument();
    expect(within(b2).getByRole("list", { name: "Stages" }).children).toHaveLength(10);
  });

  it("switches to the table and keeps the view in the address", async () => {
    const { db } = studioSetup();
    const { user, router } = renderApp(projectsPath, db);
    await screen.findByRole("article", { name: "B-2 Spirit build ladder" });

    await user.click(screen.getByRole("radio", { name: "Table" }));
    const table = await screen.findByRole("table", { name: "Projects" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[2] as HTMLElement).getByText("Checks")).toBeInTheDocument();
    expect(currentPath(router)).toBe(`${projectsPath}?view=table`);
  });

  it("writes search, status and stage into the address", async () => {
    const { db } = studioSetup();
    const { user, router } = renderApp(projectsPath, db);
    await screen.findByRole("article", { name: "B-2 Spirit build ladder" });

    await user.type(screen.getByRole("searchbox", { name: "Search projects" }), "spirit");
    await waitFor(() => expect(currentPath(router)).toBe(`${projectsPath}?q=spirit`));
    await waitFor(() => expect(cards()).toEqual(["B-2 Spirit build ladder"]));
    await user.clear(screen.getByRole("searchbox", { name: "Search projects" }));
    await waitFor(() => expect(currentPath(router)).toBe(projectsPath));

    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "All" }));
    await waitFor(() => expect(currentPath(router)).toBe(`${projectsPath}?status=all`));
    await waitFor(() => expect(cards()).toHaveLength(4));

    await user.click(screen.getByRole("combobox", { name: "Stage" }));
    await user.click(await screen.findByRole("option", { name: "Checks" }));
    await waitFor(() =>
      expect(currentPath(router)).toBe(`${projectsPath}?status=all&stage=checks`),
    );
    await waitFor(() => expect(cards()).toEqual(["B-2 Spirit build ladder"]));
  });

  it("reads further pages", async () => {
    const { db, workspace, studio } = studioSetup();
    for (let index = 0; index < 20; index += 1) {
      studio.projects.push(
        mockStudioProject({
          id: `0a0b0c0d-0e0f-4a1b-8c2d-${String(index).padStart(12, "0")}`,
          workspaceId: workspace.id,
          title: `Project ${index + 1}`,
          updatedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
        }),
      );
    }
    const { user, router } = renderApp(projectsPath, db);
    await waitFor(() => expect(cards()).toHaveLength(15));
    expect(screen.getByText("22 projects")).toBeInTheDocument();

    await user.click(screen.getAllByRole("link", { name: "Last page, 2" })[0] as HTMLElement);
    await waitFor(() => expect(currentPath(router)).toBe(`${projectsPath}?page=2`));
    await waitFor(() => expect(cards()).toHaveLength(7));
  });

  it("says when there are no projects, none match, or the list failed", async () => {
    const empty = studioSetup({ empty: true });
    const first = renderApp(projectsPath, empty.db);
    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
    first.unmount();

    const { db } = studioSetup();
    const { user, router } = renderApp(`${projectsPath}?q=submarine`, db);
    expect(await screen.findByText("No project matches")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(currentPath(router)).toBe(projectsPath));
    await waitFor(() => expect(cards()).toHaveLength(2));
  });

  it("offers a retry when the list fails", async () => {
    const { db } = studioSetup();
    let fail = true;
    renderApp(projectsPath, db, [
      http.get(`*${routes["studio.projects.page"].path}`, () =>
        fail
          ? HttpResponse.json({ error: { code: "internal", message: "Boom" } }, { status: 500 })
          : undefined,
      ),
    ]);
    expect(await screen.findByText("Couldn't load the projects")).toBeInTheDocument();
    fail = false;
    screen.getByRole("button", { name: /Retry|Try again/ }).click();
    await waitFor(() => expect(cards()).toHaveLength(2));
  });

  it("follows a running tool on its card", async () => {
    const { db, workspace } = studioSetup();
    const stream = fakeStream(db);
    renderApp(projectsPath, db, [], { createEventSource: stream.factory });
    const tunnel = await screen.findByRole("article", { name: "How a hole becomes a tunnel" });
    await within(tunnel).findByText("cm decode · waiting");

    stream.latest().emit({
      type: "studio.run.updated",
      payload: {
        run: mockStudioRun({
          id: ids.decodeQueued,
          studioProjectId: ids.tunnel,
          workspaceId: workspace.id,
          sourceId: ids.tunnelUpload,
          tool: "cm.decode",
          status: "running",
          progress: { phase: "frames", fraction: 0.3 },
          createdAt: new Date().toISOString(),
        }),
      },
    });
    expect(await within(tunnel).findByText("cm decode · 30%")).toBeInTheDocument();
  });
});

describe("new studio project", () => {
  it("creates a project from a link, adds the source, starts no run and opens it", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user, router } = renderApp(projectsPath, db);
    await user.click(await screen.findByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });

    await user.type(within(dialog).getByLabelText("Title"), "How a lock is picked");
    await user.type(within(dialog).getByLabelText(/Base idea/), "One pin at a time.");
    await user.click(within(dialog).getByRole("radio", { name: "A link" }));
    await user.type(within(dialog).getByLabelText("Post link"), "http://example.com/reel");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/public https link/);

    await user.clear(within(dialog).getByLabelText("Post link"));
    await user.type(
      within(dialog).getByLabelText("Post link"),
      "https://www.instagram.com/reel/DLock123/",
    );
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    const project = studio.projects.find((entry) => entry.title === "How a lock is picked");
    await waitFor(() => expect(project).toBeDefined());
    await waitFor(() => expect(currentPath(router)).toBe(projectPath(project?.id ?? "")));
    expect(
      await screen.findByRole("heading", { level: 1, name: "How a lock is picked" }),
    ).toBeInTheDocument();
    const create = requests.find((request) => request.method === "POST");
    expect(create?.body).toEqual({
      title: "How a lock is picked",
      brief: "One pin at a time.",
      source: { url: "https://www.instagram.com/reel/DLock123/" },
    });
    expect(studio.sources.filter((source) => source.studioProjectId === project?.id)).toHaveLength(
      1,
    );
    expect(studio.runs.some((run) => run.studioProjectId === project?.id)).toBe(false);
    expect(requests.some((request) => request.path.endsWith("/runs"))).toBe(false);
  });

  it("sends the chosen skill", async () => {
    const { db } = studioSetup();
    const requests = recordRequests();
    const { user } = renderApp(projectsPath, db);
    await user.click(await screen.findByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await user.type(within(dialog).getByLabelText("Title"), "Explainer on radar");
    await user.click(within(dialog).getByRole("radio", { name: "A skill" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Skill" }));
    await user.click(await screen.findByRole("option", { name: "vertical-explainer" }));
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    await screen.findByRole("heading", { level: 1, name: "Explainer on radar" });
    const create = requests.find((request) => request.method === "POST");
    expect(create?.body).toEqual({
      title: "Explainer on radar",
      skill: { name: "vertical-explainer", version: null },
    });
  });

  it("opens from a link with a skill chosen and tidies the address", async () => {
    const { db } = studioSetup();
    const requests = recordRequests();
    const { user, router } = renderApp(`${projectsPath}?new=1&skill=vertical-explainer`, db);
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await waitFor(() => expect(currentPath(router)).toBe(projectsPath));
    expect(within(dialog).getByRole("radio", { name: "A skill" })).toBeChecked();
    expect(within(dialog).getByRole("combobox", { name: "Skill" })).toHaveTextContent(
      "vertical-explainer",
    );
    await user.type(within(dialog).getByLabelText("Title"), "Radar explainer");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    await screen.findByRole("heading", { level: 1, name: "Radar explainer" });
    expect(requests.find((request) => request.method === "POST")?.body).toEqual({
      title: "Radar explainer",
      skill: { name: "vertical-explainer", version: null },
    });
  });

  it("needs a title and is not offered in an archived workspace", async () => {
    const { db, workspace } = studioSetup();
    const { user, unmount } = renderApp(projectsPath, db);
    await user.click(await screen.findByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(within(dialog).getByText("Give the project a title.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Title")).toHaveFocus();
    unmount();

    workspace.status = "archived";
    renderApp(projectsPath, db);
    await screen.findByRole("article", { name: "B-2 Spirit build ladder" });
    expect(screen.queryByRole("button", { name: "New project" })).not.toBeInTheDocument();
  });
});
