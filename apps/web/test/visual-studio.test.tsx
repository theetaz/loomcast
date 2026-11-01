import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  clockOf,
  EXTRA_PAGES,
  FINISHED_EDIT_CUTS,
  SCENE_TYPES,
  sceneTypes,
  sourceAt,
  visualStudioMarkdown,
} from "@/features/visual-studio/scenes";
import { createMockDb } from "@/mocks/db";
import { currentPath, renderApp } from "./support/render";

function signedInDb() {
  return createMockDb({ signedIn: true });
}

const ALL_SLUGS = [
  ...SCENE_TYPES.map((scene) => scene.slug),
  EXTRA_PAGES.overview.slug,
  EXTRA_PAGES.finishedEdit.slug,
];

describe("visual studio pages", () => {
  it("bundles a page for every scene type, numbered 1 to 10 in order", () => {
    expect(sceneTypes.map((scene) => scene.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const slug of ALL_SLUGS) {
      expect(visualStudioMarkdown(slug), slug).toBeDefined();
    }
  });

  it("gives every scene type the same sections", () => {
    for (const scene of sceneTypes) {
      const markdown = visualStudioMarkdown(scene.slug) ?? "";
      for (const heading of ["Summary", "Frame log", "Anatomy", "Motion", "Recreate recipe"]) {
        expect(markdown, `${scene.slug}: ${heading}`).toContain(`\n## ${heading}`);
      }
    }
  });

  // The repository is public: no local paths, frames of the source or private details.
  it("keeps local paths and private details out of the text", () => {
    const patterns: [string, RegExp][] = [
      ["a temporary path", /\/tmp\//],
      ["a home directory", /\/(?:Users|home)\/[\w.-]+/],
      ["an embedded image", /!\[[^\]]*\]\(/],
      ["an IP address", /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/],
      ["an email address", /[\w.+-]+@[\w-]+\.[\w.]+/],
    ];
    for (const slug of ALL_SLUGS) {
      const markdown = visualStudioMarkdown(slug) ?? "";
      for (const [label, pattern] of patterns) {
        expect(pattern.test(markdown), `${slug} contains ${label}`).toBe(false);
      }
    }
  });

  it("lists the finished edit's cuts end to end", () => {
    let previousEnd = 0;
    for (const cut of FINISHED_EDIT_CUTS) {
      expect(cut.start).toBeCloseTo(previousEnd, 5);
      expect(cut.end).toBeGreaterThan(cut.start);
      previousEnd = cut.end;
    }
  });

  it("links to the source video at a moment", () => {
    expect(clockOf(149)).toBe("2:29");
    expect(sourceAt(149.7)).toMatch(/&t=149s$/);
  });

  it("lists the scene types and moves between them", async () => {
    const { user, router } = renderApp("/visual-studio", signedInDb());

    expect(
      await screen.findByRole("heading", { name: "Visual Studio", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Painting and text diagram" })).toBeInTheDocument();

    const types = screen.getByRole("region", { name: "Scene types" });
    await user.click(within(types).getByRole("link", { name: /Painting and text/ }));
    expect(
      await screen.findByRole("heading", { name: "Painting and text", level: 1 }),
    ).toBeInTheDocument();
    expect(currentPath(router)).toBe("/visual-studio/paintings");
    expect(screen.getByRole("link", { name: /Watch from 2:29/ })).toHaveAttribute(
      "href",
      sourceAt(149),
    );

    const more = screen.getByRole("navigation", { name: "More scene types" });
    await user.click(within(more).getByRole("link", { name: /Line and text/ }));
    expect(
      await screen.findByRole("heading", { name: "Line and text", level: 1 }),
    ).toBeInTheDocument();
  });

  it("shows the finished edit's cut list", async () => {
    renderApp(`/visual-studio/${EXTRA_PAGES.finishedEdit.slug}`, signedInDb());
    expect(
      await screen.findByRole("heading", { name: EXTRA_PAGES.finishedEdit.title, level: 1 }),
    ).toBeInTheDocument();
    const strip = screen.getByRole("list", { name: "Scenes of the finished edit" });
    expect(within(strip).getAllByRole("listitem")).toHaveLength(FINISHED_EDIT_CUTS.length);
  });

  it("explains an unknown page", async () => {
    renderApp("/visual-studio/missing", signedInDb());
    expect(await screen.findByText("No such scene")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All scene types" })).toHaveAttribute(
      "href",
      "/visual-studio",
    );
  });
});
