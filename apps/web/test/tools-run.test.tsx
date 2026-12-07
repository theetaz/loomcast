import {
  type CreateStudioProjectRequest,
  type CreateStudioRunRequest,
  routes,
  type StudioProject,
  type StudioSource,
  toolArgsJsonSchema,
} from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { argFields, buildArgs } from "@/features/tools/args-form";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { mockStudioProject, mockStudioRun } from "@/mocks/studio";
import { currentPath, renderApp } from "./support/render";

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

const PROJECT = "5d1f0a2b-3c4d-4e5f-8a6b-7c8d9e0f1a01";
const SOURCE = "6e2a1b3c-4d5e-4f60-9b7c-8d9e0f1a2b01";
const NEW_PROJECT = "5d1f0a2b-3c4d-4e5f-8a6b-7c8d9e0f1a09";
const NEW_SOURCE = "6e2a1b3c-4d5e-4f60-9b7c-8d9e0f1a2b09";

function source(id: string, studioProjectId: string, url: string): StudioSource {
  return {
    id,
    studioProjectId,
    kind: "link",
    url,
    platform: "instagram",
    assetId: null,
    itemId: null,
    kbEntryId: null,
    title: "@mildly.elsewhere",
    note: null,
    facts: {},
    createdAt: "2026-12-01T10:00:00.000Z",
  };
}

/** A minimal stand-in for the studio routes, written from the contract, recording what it got. */
function studioRoutes(workspaceId: string) {
  const projects: StudioProject[] = [
    mockStudioProject({ id: PROJECT, workspaceId, title: "How a hole becomes a tunnel" }),
  ];
  const sources: StudioSource[] = [
    source(SOURCE, PROJECT, "https://www.instagram.com/reel/DAbcTunnel1/"),
  ];
  const runs: { projectId: string; body: CreateStudioRunRequest }[] = [];
  const created: CreateStudioProjectRequest[] = [];
  const handlers = [
    http.get(path("studio.projects.page"), () =>
      HttpResponse.json({
        items: projects,
        total: projects.length,
        page: 1,
        pageSize: 50,
        pageCount: 1,
      }),
    ),
    http.post(path("studio.projects.create"), async ({ request }) => {
      const body = (await request.json()) as CreateStudioProjectRequest;
      created.push(body);
      const project = mockStudioProject({ id: NEW_PROJECT, workspaceId, title: body.title });
      projects.push(project);
      if (body.source && "url" in body.source) {
        sources.push(source(NEW_SOURCE, NEW_PROJECT, body.source.url));
      }
      return HttpResponse.json(project, { status: 201 });
    }),
    http.get(path("studio.projects.get"), ({ params }) => {
      const project = projects.find((entry) => entry.id === params.id);
      if (!project)
        return HttpResponse.json({ error: { code: "not_found", message: "No." } }, { status: 404 });
      return HttpResponse.json({
        project,
        sources: sources.filter((entry) => entry.studioProjectId === project.id),
        runs: [],
        artifacts: [],
        notes: [],
        comments: [],
        reviews: [],
        items: [],
      });
    }),
    http.post(path("studio.runs.create"), async ({ params, request }) => {
      const body = (await request.json()) as CreateStudioRunRequest;
      runs.push({ projectId: String(params.id), body });
      return HttpResponse.json(
        {
          run: mockStudioRun({
            id: "7f3b2c4d-5e6f-4071-ac8d-9e0f1a2b3c99",
            studioProjectId: String(params.id),
            workspaceId,
            tool: body.tool,
            status: "queued",
            sourceId: body.sourceId ?? null,
          }),
          reused: false,
        },
        { status: 201 },
      );
    }),
  ];
  return { handlers, runs, created };
}

function setup(status: "active" | "archived" = "active") {
  const unfolded = mockWorkspace({ name: "Unfolded", slug: "unfolded", status });
  const db = createMockDb({ signedIn: true, workspaces: [unfolded] });
  return { db, studio: studioRoutes(unfolded.id) };
}

async function row(id: string) {
  return waitFor(() => {
    const found = document.getElementById(`tool-${id}`);
    if (!found) throw new Error(`no row for ${id}`);
    return found;
  });
}

describe("run form fields", () => {
  it("builds fields from a tool's args schema and sends only what was set", () => {
    const decode = argFields(toolArgsJsonSchema("cm.decode"));
    expect(decode.map((field) => [field.key, field.kind])).toEqual([
      ["force", "boolean"],
      ["interval", "number"],
      ["maxFrames", "number"],
    ]);
    expect(decode[2]).toMatchObject({ integer: true, min: 1, max: 200 });
    const analyze = argFields(toolArgsJsonSchema("cm.analyze"));
    expect(analyze.find((field) => field.key === "lang")).toMatchObject({
      kind: "enum",
      options: ["en", "zh"],
    });
    expect(buildArgs(decode, { force: false, interval: " ", maxFrames: "40" })).toEqual({
      maxFrames: 40,
    });
    expect(buildArgs(analyze, { noOcr: true, lang: "__default" })).toEqual({ noOcr: true });
    expect(argFields(null)).toEqual([]);
  });
});

describe("run from the tools catalogue", () => {
  it("offers Run only on the tools the platform may run", async () => {
    const { db, studio } = setup();
    renderApp("/w/unfolded/studio/tools", db, studio.handlers);
    for (const id of ["cm.download", "cm.decode", "cm.analyze"]) {
      expect(within(await row(id)).getByRole("button", { name: /^Run / })).toBeInTheDocument();
    }
    for (const id of ["cm.say", "cm.post.schedule", "cm.skills.sync", "cm.library.show"]) {
      expect(
        within(await row(id)).queryByRole("button", { name: /^Run / }),
      ).not.toBeInTheDocument();
    }
  });

  it("offers no Run in an archived workspace", async () => {
    const { db, studio } = setup("archived");
    renderApp("/w/unfolded/studio/tools", db, studio.handlers);
    expect(within(await row("cm.analyze")).queryByRole("button", { name: /^Run / })).toBeNull();
  });

  it("runs on a project's source with the chosen options and opens the project", async () => {
    const { db, studio } = setup();
    const { user, router } = renderApp("/w/unfolded/studio/tools", db, studio.handlers);
    await user.click(
      within(await row("cm.analyze")).getByRole("button", { name: "Run cm analyze" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Analyse" });
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox", { name: "Project" })).toHaveTextContent(
        "How a hole becomes a tunnel",
      ),
    );
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox", { name: "Source" })).toHaveTextContent(
        "https://www.instagram.com/reel/DAbcTunnel1/",
      ),
    );
    await user.click(
      within(dialog).getByRole("checkbox", { name: "Skip reading on-screen text." }),
    );
    await user.click(
      within(dialog).getByRole("combobox", { name: "The spoken language, when known." }),
    );
    await user.click(await screen.findByRole("option", { name: "zh" }));
    await user.click(within(dialog).getByRole("button", { name: "Analyse" }));

    await waitFor(() => expect(studio.runs).toHaveLength(1));
    expect(studio.runs[0]).toEqual({
      projectId: PROJECT,
      body: { tool: "cm.analyze", args: { noOcr: true, lang: "zh" }, sourceId: SOURCE },
    });
    await waitFor(() => expect(currentPath(router)).toBe(`/w/unfolded/studio/projects/${PROJECT}`));
  });

  it("starts a new project from a link and runs on it", async () => {
    const { db, studio } = setup();
    const { user, router } = renderApp("/w/unfolded/studio/tools", db, studio.handlers);
    await user.click(within(await row("cm.decode")).getByRole("button", { name: "Run cm decode" }));
    const dialog = await screen.findByRole("dialog", { name: "Decode" });
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox", { name: "Project" })).not.toBeDisabled(),
    );
    await user.click(within(dialog).getByRole("combobox", { name: "Project" }));
    await user.click(await screen.findByRole("option", { name: "New project…" }));
    await user.type(within(dialog).getByLabelText("Title"), "Gear trains");
    await user.type(within(dialog).getByLabelText("Link"), "http://example.com/x");
    await user.click(within(dialog).getByRole("button", { name: "Decode" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Use a public https link");
    expect(studio.created).toHaveLength(0);

    await user.clear(within(dialog).getByLabelText("Link"));
    await user.type(
      within(dialog).getByLabelText("Link"),
      "https://www.instagram.com/reel/Gears1/",
    );
    await user.type(within(dialog).getByLabelText("Most frames to sample."), "40");
    await user.click(within(dialog).getByRole("button", { name: "Decode" }));

    await waitFor(() => expect(studio.runs).toHaveLength(1));
    expect(studio.created).toEqual([
      { title: "Gear trains", source: { url: "https://www.instagram.com/reel/Gears1/" } },
    ]);
    expect(studio.runs[0]).toEqual({
      projectId: NEW_PROJECT,
      body: { tool: "cm.decode", args: { maxFrames: 40 }, sourceId: NEW_SOURCE },
    });
    await waitFor(() =>
      expect(currentPath(router)).toBe(`/w/unfolded/studio/projects/${NEW_PROJECT}`),
    );
  });
});
