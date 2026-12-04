import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { manifestMeta } from "@/features/skills/SkillSamples";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { mockSkillCatalogEntry } from "@/mocks/skills";
import { currentPath, renderApp } from "./support/render";

const at = "2026-11-24T10:00:00.000Z";

function setup() {
  const unfolded = mockWorkspace({ name: "Unfolded", slug: "unfolded" });
  const maths = mockWorkspace({ name: "Maths is Beautiful", slug: "maths" });
  const db = createMockDb({ signedIn: true, workspaces: [unfolded, maths] });
  db.skillCatalog = [
    mockSkillCatalogEntry({
      name: "unfolded-explainer-reel",
      kind: "recipe",
      latestVersion: 2,
      produces: { type: "reel", label: "Explainer reel" },
      stages: ["research", "script", "voice"],
      tools: ["cm.say", "blender"],
      inputs: ["A machine or mechanism"],
    }),
    mockSkillCatalogEntry({
      name: "content-machine",
      produces: { type: "router", label: "Entry" },
    }),
  ];
  const sample = (workspaceId: string, workspaceSlug: string, title: string, index: number) => ({
    itemId: `00000000-0000-4000-8000-00000000000${index}`,
    workspaceId,
    workspaceSlug,
    title,
    format: "reel" as const,
    itemState: "published" as const,
    preview: null,
    permalink: "https://www.instagram.com/reel/abc/",
    views: 12_400,
    publishedAt: at,
    steps: ["script" as const],
    lastUsedAt: at,
  });
  db.skillSamples = {
    "unfolded-explainer-reel": {
      produced: [
        sample(unfolded.id, "unfolded", "Build a B-2 Spirit", 1),
        sample(maths.id, "maths", "Fourier circles", 2),
      ],
      declared: [
        {
          title: "B-2 Spirit script",
          path: "samples/b2.txt",
          url: null,
          text: "If you want a plane radar can't see <script>alert(1)</script>",
        },
        {
          title: "B-2 on Instagram",
          path: null,
          url: "https://www.instagram.com/reel/xyz/",
          text: null,
        },
      ],
    },
  };
  return { db, unfolded };
}

describe("skill page", () => {
  it("shows what the skill makes and the samples this workspace produced", async () => {
    const { db } = setup();
    renderApp("/w/unfolded/studio/skills/unfolded-explainer-reel", db);
    const facts = await screen.findByRole("region", { name: "What it makes" });
    expect(within(facts).getByText("Reel · Explainer reel")).toBeInTheDocument();
    expect(within(facts).getByText("A machine or mechanism")).toBeInTheDocument();
    expect(within(facts).getByText("Research → Script → Voice")).toBeInTheDocument();
    expect(within(facts).getByRole("link", { name: "cm say" })).toHaveAttribute(
      "href",
      "/w/unfolded/studio/tools#tool-cm.say",
    );

    const samples = screen.getByRole("region", { name: /^Samples/ });
    const produced = await within(samples).findByRole("list", { name: "Produced" });
    // Only this workspace's items, each opening its page with the skill as where it came from.
    expect(within(produced).getAllByRole("listitem")).toHaveLength(1);
    expect(within(produced).getByRole("link", { name: "Build a B-2 Spirit" })).toHaveAttribute(
      "href",
      "/w/unfolded/content/00000000-0000-4000-8000-000000000001?from=skill.unfolded-explainer-reel",
    );
    expect(within(produced).getByText("12K views")).toBeInTheDocument();

    const declared = within(samples).getByRole("list", { name: "Declared" });
    expect(within(declared).getByRole("link", { name: "B-2 on Instagram" })).toHaveAttribute(
      "href",
      "https://www.instagram.com/reel/xyz/",
    );
    // A sample's text is shown as text: markup in it never becomes HTML.
    expect(within(declared).getByText(/If you want a plane radar/)).toBeInTheDocument();
    expect(declared.querySelector("script")).toBeNull();
  });

  it("lays out one stretching card each side", async () => {
    const { db } = setup();
    renderApp("/w/unfolded/studio/skills/unfolded-explainer-reel", db);
    await screen.findByRole("region", { name: "What it makes" });
    const layout = document.querySelector("[data-skill-layout]") as HTMLElement;
    expect(layout).toHaveClass("items-stretch", "lg:grid-cols-[minmax(0,1fr)_var(--rail-w)]");
    expect(layout.children).toHaveLength(2);
    for (const column of layout.children) expect(column).toHaveClass("h-full", "flex-col");
  });

  it("starts a project with the skill, but not with a router", async () => {
    const { db } = setup();
    const { user, router, unmount } = renderApp(
      "/w/unfolded/studio/skills/unfolded-explainer-reel",
      db,
    );
    await user.click(await screen.findByRole("button", { name: "Use in a new project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await waitFor(() => expect(currentPath(router)).toBe("/w/unfolded/studio/projects"));
    expect(within(dialog).getByRole("combobox", { name: "Skill" })).toHaveTextContent(
      "unfolded-explainer-reel",
    );
    unmount();

    renderApp("/w/unfolded/studio/skills/content-machine", db);
    await screen.findByRole("region", { name: "What it makes" });
    expect(screen.queryByRole("button", { name: "Use in a new project" })).not.toBeInTheDocument();
  });

  it("says when there are no samples yet", async () => {
    const { db } = setup();
    renderApp("/w/unfolded/studio/skills/content-machine", db);
    expect(
      await screen.findByText(/No samples yet. Items made with this skill appear here/),
    ).toBeInTheDocument();
  });

  it("reads an old or missing manifest as declaring nothing", () => {
    expect(manifestMeta({ files: [] }).produces).toBeNull();
    expect(manifestMeta({ files: [{ path: "skill.json", content: "{not json" }] }).stages).toEqual(
      [],
    );
  });
});
