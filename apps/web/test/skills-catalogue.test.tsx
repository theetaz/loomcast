import type { SkillCatalogEntry } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SKILL_FILTER,
  filterSkills,
  groupCounts,
  stageSpan,
  toolLabel,
} from "@/features/skills/catalogue";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { mockSkillCatalogEntry } from "@/mocks/skills";
import { currentPath, renderApp } from "./support/render";

const at = "2026-11-24T10:00:00.000Z";

function catalogue(): SkillCatalogEntry[] {
  return [
    mockSkillCatalogEntry({
      name: "unfolded-explainer-reel",
      kind: "recipe",
      latestVersion: 12,
      produces: { type: "reel", label: "Explainer reel" },
      stages: ["research", "script", "voice", "visuals", "render", "checks", "scheduled"],
      tools: ["cm.say", "cm.sfx", "cm.reel.check", "threejs-renderer"],
      scope: "workspace",
      workspaceSlug: "unfolded",
      usage: { items: 18, lastUsedAt: at },
      sampleStrip: {
        thumbnails: ["B-2", "Night vision", "SR-71", "Seat"].map((title, index) => ({
          itemId: `00000000-0000-4000-8000-00000000000${index}`,
          title,
          format: "reel" as const,
          preview: null,
        })),
        excerpt: null,
        producedCount: 18,
      },
    }),
    mockSkillCatalogEntry({
      name: "build-ladder",
      latestVersion: 7,
      produces: { type: "script", label: "Build Ladder script" },
      stages: ["script"],
      usage: { items: 9, lastUsedAt: at },
      sampleStrip: {
        thumbnails: [],
        excerpt: "If you want a plane radar can't see, you take off its tail.",
        producedCount: 0,
      },
    }),
    mockSkillCatalogEntry({
      name: "content-machine",
      produces: { type: "router", label: "Entry point" },
    }),
    mockSkillCatalogEntry({ name: "old-notes" }),
    mockSkillCatalogEntry({
      name: "maths-carousel",
      produces: { type: "carousel", label: "Maths carousel" },
      scope: "workspace",
      workspaceSlug: "maths",
    }),
    mockSkillCatalogEntry({
      name: "agent-browser",
      produces: { type: "automation", label: "Browser automation" },
      scope: "vendor",
      origin: "upstream",
    }),
  ];
}

function setup() {
  const unfolded = mockWorkspace({ name: "Unfolded", slug: "unfolded" });
  const maths = mockWorkspace({ name: "Maths is Beautiful", slug: "maths" });
  const db = createMockDb({ signedIn: true, workspaces: [unfolded, maths] });
  db.skillCatalog = catalogue();
  return { db, unfolded };
}

const cardNames = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((card) => card.getAttribute("data-skill"));

describe("skills catalogue logic", () => {
  it("filters by group, type, text, scope and use, and counts each group", () => {
    const entries = catalogue();
    const names = (filter: Partial<typeof DEFAULT_SKILL_FILTER>) =>
      filterSkills(entries, { ...DEFAULT_SKILL_FILTER, ...filter }, "unfolded").map(
        (entry) => entry.name,
      );
    expect(names({})).toEqual([
      "build-ladder",
      "content-machine",
      "old-notes",
      "unfolded-explainer-reel",
    ]);
    expect(names({ group: "posts" })).toEqual(["unfolded-explainer-reel"]);
    expect(names({ group: "posts", scope: "all" })).toEqual([
      "maths-carousel",
      "unfolded-explainer-reel",
    ]);
    expect(names({ group: "posts", type: "carousel", scope: "all" })).toEqual(["maths-carousel"]);
    expect(names({ group: "undeclared" })).toEqual(["old-notes"]);
    expect(names({ scope: "vendor" })).toEqual(["agent-browser"]);
    expect(names({ usedHere: true })).toEqual(["build-ladder", "unfolded-explainer-reel"]);
    expect(names({ q: "LADDER" })).toEqual(["build-ladder"]);
    expect(groupCounts(entries, DEFAULT_SKILL_FILTER, "unfolded")).toEqual({
      all: 4,
      posts: 1,
      parts: 1,
      findings: 0,
      operations: 1,
      undeclared: 1,
    });
  });

  it("names stage spans and tools as people say them", () => {
    expect(stageSpan(["research", "script", "scheduled"])).toBe("Research → Scheduled (3)");
    expect(stageSpan(["script"])).toBe("Script");
    expect(stageSpan([])).toBeNull();
    expect(toolLabel("cm.reel.check")).toBe("cm reel check");
    expect(toolLabel("blender")).toBe("blender");
  });
});

describe("skills catalogue", () => {
  it("shows what each skill produces, its samples at one height, and filters by group", async () => {
    const { db } = setup();
    const { user } = renderApp("/w/unfolded/studio/skills", db);
    const list = await screen.findByRole("list", { name: "Skills" });
    // This workspace's and the shared skills; another workspace's and vendors' stay out.
    expect(cardNames(list)).toEqual([
      "build-ladder",
      "content-machine",
      "old-notes",
      "unfolded-explainer-reel",
    ]);

    const reel = list.querySelector('[data-skill="unfolded-explainer-reel"]') as HTMLElement;
    expect(reel).toHaveTextContent("Reel · Explainer reel");
    expect(within(reel).getByText("Custom")).toBeInTheDocument();
    expect(within(reel).getByText("Research → Scheduled (7)")).toBeInTheDocument();
    expect(
      within(reel).getByText("cm say · cm sfx · cm reel check · threejs-renderer"),
    ).toBeInTheDocument();
    expect(reel).toHaveTextContent("18 items · last used");
    expect(within(reel).getByText("+14 made")).toBeInTheDocument();
    expect(within(reel).getByRole("link", { name: "unfolded-explainer-reel" })).toHaveAttribute(
      "href",
      "/w/unfolded/studio/skills/unfolded-explainer-reel",
    );
    const ladder = list.querySelector('[data-skill="build-ladder"]') as HTMLElement;
    expect(within(ladder).queryByText("Custom")).not.toBeInTheDocument();
    expect(ladder).toHaveTextContent("If you want a plane radar can't see");
    const notes = list.querySelector('[data-skill="old-notes"]') as HTMLElement;
    expect(notes).toHaveTextContent("No samples yet.");
    expect(notes).toHaveTextContent("Not declared");
    // Every strip keeps one height, whatever it holds.
    for (const strip of list.querySelectorAll("[data-sample-strip]")) {
      expect(strip).toHaveClass("h-20");
    }

    const groups = screen.getByRole("radiogroup", { name: "Produces" });
    await user.click(within(groups).getByRole("radio", { name: "Not declared, 1" }));
    await waitFor(() => expect(cardNames(list)).toEqual(["old-notes"]));
    await user.click(within(groups).getByRole("radio", { name: "Posts, 1" }));
    await waitFor(() => expect(cardNames(list)).toEqual(["unfolded-explainer-reel"]));
    // A group shows its exact types as a second row.
    const types = screen.getByRole("radiogroup", { name: "Type" });
    await user.click(within(types).getByRole("radio", { name: "Carousel" }));
    expect(await screen.findByText("No skill matches")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(cardNames(await screen.findByRole("list", { name: "Skills" }))).toHaveLength(4);
  });

  it("keeps the skills this workspace used, and widens to every workspace or the vendors", async () => {
    const { db } = setup();
    const { user } = renderApp("/w/unfolded/studio/skills", db);
    await screen.findByRole("list", { name: "Skills" });
    await user.click(screen.getByRole("button", { name: "Used here" }));
    await waitFor(() =>
      expect(cardNames(screen.getByRole("list", { name: "Skills" }))).toEqual([
        "build-ladder",
        "unfolded-explainer-reel",
      ]),
    );
    await user.click(screen.getByRole("button", { name: "Used here" }));

    await user.click(screen.getByRole("combobox", { name: "Scope" }));
    await user.click(await screen.findByRole("option", { name: "Vendor" }));
    await waitFor(() =>
      expect(cardNames(screen.getByRole("list", { name: "Skills" }))).toEqual(["agent-browser"]),
    );
  });

  it("starts a project with a skill, but not with a router or an automation", async () => {
    const { db } = setup();
    const { user, router } = renderApp("/w/unfolded/studio/skills", db);
    const list = await screen.findByRole("list", { name: "Skills" });
    expect(
      within(list).queryByRole("button", { name: "Use content-machine" }),
    ).not.toBeInTheDocument();
    await user.click(within(list).getByRole("button", { name: "Use build-ladder" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await waitFor(() => expect(currentPath(router)).toBe("/w/unfolded/studio/projects"));
    expect(within(dialog).getByRole("combobox", { name: "Skill" })).toHaveTextContent(
      "build-ladder",
    );
  });

  it("lays the cards out as one stretching grid and offers a table", async () => {
    const { db } = setup();
    const { user } = renderApp("/w/unfolded/studio/skills", db);
    const list = await screen.findByRole("list", { name: "Skills" });
    expect(list.className).toContain("grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))]");
    for (const card of within(list).getAllByRole("listitem")) {
      expect(card).toHaveClass("h-full", "flex-col");
    }
    await user.click(screen.getByRole("radio", { name: "Table" }));
    const table = await screen.findByRole("table", { name: "Skills" });
    expect(within(table).getAllByRole("row")).toHaveLength(5);
    expect(within(table).getByText("Custom")).toBeInTheDocument();
  });

  it("explains how to add a skill, also when none is published", async () => {
    const { db } = setup();
    db.skillCatalog = [];
    const { user } = renderApp("/w/unfolded/studio/skills", db);
    expect(await screen.findByText("No skills published yet")).toBeInTheDocument();
    await user.click(
      screen.getAllByRole("button", { name: "How to add a skill" })[0] as HTMLElement,
    );
    const dialog = await screen.findByRole("dialog", { name: "How to add a skill" });
    expect(within(dialog).getByText("cm skills ls")).toBeInTheDocument();
    expect(within(dialog).getByText("cm skills sync --only <name> --yes")).toBeInTheDocument();
  });
});
