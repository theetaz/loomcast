import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

describe("studio project page", () => {
  it("shows the header, the stage map on the current stage, and the brief on Idea", async () => {
    const { db } = studioSetup();
    const { user, router } = renderApp(projectPath(ids.tunnel), db);

    expect(
      await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" }),
    ).toBeInTheDocument();
    expect(screen.getByText("unfolded-explainer-reel")).toBeInTheDocument();
    const map = screen.getByRole("tablist", { name: "Stages" });
    expect(within(map).getAllByRole("tab")).toHaveLength(10);
    expect(within(map).getByRole("tab", { name: "Idea, Done" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    // Without ?stage the current stage is open.
    const research = within(map).getByRole("tab", { name: "Research, Active" });
    expect(research).toHaveAttribute("aria-current", "step");
    expect(research).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Research, Active" })).toHaveAttribute(
      "data-stage",
      "research",
    );
    expect(screen.queryByRole("region", { name: "Brief" })).not.toBeInTheDocument();

    await user.click(within(map).getByRole("tab", { name: "Idea, Done" }));
    expect(router.state.location.search).toMatchObject({ stage: "idea" });
    const brief = await screen.findByRole("region", { name: "Brief" });
    expect(within(brief).getByText(/each rung fails on the machine first/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /^How it began/ })).toBeInTheDocument();
    expect(document.title).toBe("How a hole becomes a tunnel · Unfolded Science · Loomcast");
  });

  it("renames the project from its title", async () => {
    const { db, studio } = studioSetup();
    const { user } = renderApp(projectPath(ids.tunnel), db);
    await user.click(await screen.findByRole("button", { name: "How a hole becomes a tunnel" }));
    const input = screen.getByRole("textbox", { name: "Project title" });
    await user.clear(input);
    await user.type(input, "How a tunnel is bored{Enter}");

    expect(
      await screen.findByRole("heading", { level: 1, name: "How a tunnel is bored" }),
    ).toBeInTheDocument();
    expect(studio.projects.find((project) => project.id === ids.tunnel)?.title).toBe(
      "How a tunnel is bored",
    );

    // Escape leaves the title as it was.
    await user.click(screen.getByRole("button", { name: "How a tunnel is bored" }));
    await user.type(screen.getByRole("textbox", { name: "Project title" }), " again{Escape}");
    expect(
      screen.getByRole("heading", { level: 1, name: "How a tunnel is bored" }),
    ).toBeInTheDocument();
  });

  it("marks the project done and edits the brief", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = renderApp(projectPath(ids.tunnel, "idea"), db);
    await user.click(await screen.findByRole("combobox", { name: "Project status" }));
    await user.click(await screen.findByRole("option", { name: "Done" }));
    await waitFor(() =>
      expect(studio.projects.find((project) => project.id === ids.tunnel)?.status).toBe("done"),
    );
    expect(requests.find((request) => request.method === "PATCH")?.body).toEqual({
      status: "done",
    });

    const brief = screen.getByRole("region", { name: "Brief" });
    await user.click(within(brief).getByRole("button", { name: "Edit" }));
    const box = within(brief).getByRole("textbox", { name: "Brief" });
    await user.clear(box);
    await user.type(box, "Five rungs at most.");
    await user.click(within(brief).getByRole("button", { name: "Save" }));
    expect(await within(brief).findByText("Five rungs at most.")).toBeInTheDocument();
  });

  it("sets a stage's status in its header and locks a reported one", async () => {
    const { db, studio } = studioSetup();
    const { user, unmount } = renderApp(projectPath(ids.tunnel), db);
    await user.click(await screen.findByRole("tab", { name: "Script, Pending" }));
    const header = await screen.findByRole("region", { name: "Script stage" });
    expect(within(header).getByText("build-ladder")).toBeInTheDocument();
    await user.click(within(header).getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Active" }));
    await waitFor(() =>
      expect(
        studio.projects
          .find((project) => project.id === ids.tunnel)
          ?.pipeline.find((stage) => stage.key === "script")?.status,
      ).toBe("active"),
    );
    unmount();

    renderApp(projectPath(ids.gears, "voice"), db);
    await screen.findByRole("heading", { level: 1, name: "Why gears have odd teeth" });
    const reported = screen.getByRole("region", { name: "Voice stage" });
    expect(within(reported).getByText("Reported by content-machine")).toBeInTheDocument();
    expect(within(reported).getByRole("combobox", { name: "Status" })).toBeDisabled();
  });

  it("shows an archived project read-only with Restore", async () => {
    const { db, studio } = studioSetup();
    const { user } = renderApp(projectPath(ids.archived, "idea"), db);
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("This project is archived.");
    // The title is not a rename button, and the brief has no Edit.
    expect(
      screen.getByRole("heading", { level: 1, name: "Old idea: how locks work" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Old idea: how locks work" }),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Brief" })).queryByRole("button", {
        name: "Edit",
      }),
    ).not.toBeInTheDocument();

    await user.click(within(banner).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(studio.projects.find((project) => project.id === ids.archived)?.status).toBe("active");
  });

  it("says when a project is not found", async () => {
    const { db } = studioSetup();
    renderApp(projectPath("00000000-0000-4000-8000-00000000dead"), db);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Project not found" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All projects" })).toHaveAttribute(
      "href",
      "/w/unfolded/studio/projects",
    );
  });
});
