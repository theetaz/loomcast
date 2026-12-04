import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { computeSkillDraftChecks } from "@/mocks/skill-draft-handlers";
import { currentPath, renderApp } from "./support/render";
import { draftIds, draftPath, draftsPath, skillDraftsSetup } from "./support/skill-drafts";

const rowNames = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.getAttribute("data-draft"));

describe("skill drafts list", () => {
  it("lists every draft but discarded ones, newest change first, with status and origin", async () => {
    const { db } = skillDraftsSetup();
    renderApp(draftsPath, db);
    const table = await screen.findByRole("table", { name: "Skill drafts" });
    expect(rowNames(table)).toEqual([
      "unfolded-gears-style",
      "unfolded-mildly-elsewhere-style",
      "unfolded-b2-cutaway-style",
      "unfolded-hole-ladder-style",
    ]);
    const ready = table.querySelector('[data-draft="unfolded-mildly-elsewhere-style"]');
    expect(within(ready as HTMLElement).getByText("Ready to review")).toBeInTheDocument();
    expect(within(ready as HTMLElement).getByText("4 files · 2 KB")).toBeInTheDocument();
    const drafting = table.querySelector('[data-draft="unfolded-gears-style"]') as HTMLElement;
    expect(within(drafting).getByText("Drafting")).toBeInTheDocument();
    expect(within(drafting).getByText("None yet")).toBeInTheDocument();
    const published = table.querySelector('[data-draft="unfolded-hole-ladder-style"]');
    expect(within(published as HTMLElement).getByText("Published as v1")).toBeInTheDocument();
    // The project a draft came from, by its title.
    expect(
      await within(ready as HTMLElement).findByRole("link", { name: "B-2 Spirit build ladder" }),
    ).toBeInTheDocument();
  });

  it("filters by status, shows discarded drafts on request and opens a draft", async () => {
    const { db } = skillDraftsSetup();
    const { user, router } = renderApp(draftsPath, db);
    await screen.findByRole("table", { name: "Skill drafts" });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Discarded" }));
    await waitFor(() =>
      expect(rowNames(screen.getByRole("table", { name: "Skill drafts" }))).toEqual([
        "unfolded-first-try-style",
      ]),
    );
    expect(currentPath(router)).toBe(`${draftsPath}?status=discarded`);

    await user.click(screen.getByRole("link", { name: "unfolded-first-try-style" }));
    await waitFor(() => expect(currentPath(router)).toBe(draftPath(draftIds.discarded)));
    expect(
      await screen.findByRole("heading", { level: 1, name: "unfolded-first-try-style" }),
    ).toBeInTheDocument();
  });

  it("explains how drafts are made when there are none", async () => {
    const { db } = skillDraftsSetup({ empty: true });
    renderApp(draftsPath, db);
    expect(await screen.findByText("No skill drafts yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open projects" })).toHaveAttribute(
      "href",
      "/w/unfolded/studio/projects",
    );
  });

  it("links the catalogue and the drafts, counting the drafts still open", async () => {
    const { db } = skillDraftsSetup();
    const { user, router } = renderApp("/w/unfolded/studio/skills", db);
    const nav = await screen.findByRole("navigation", { name: "Skills sections" });
    expect(within(nav).getByRole("link", { name: "Catalogue" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Drafting, ready and failed are open; published and discarded are not.
    const drafts = await within(nav).findByRole("link", { name: "Drafts, 3 open" });
    await user.click(drafts);
    await waitFor(() => expect(currentPath(router)).toBe(draftsPath));
    expect(
      within(screen.getByRole("navigation", { name: "Skills sections" })).getByRole("link", {
        name: "Drafts, 3 open",
      }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("points from How to add a skill to drafting one in the app", async () => {
    const { db } = skillDraftsSetup();
    const { user } = renderApp("/w/unfolded/studio/skills", db);
    await user.click(await screen.findByRole("button", { name: "How to add a skill" }));
    const dialog = await screen.findByRole("dialog", { name: "How to add a skill" });
    expect(within(dialog).getByRole("link", { name: "Skills › Drafts" })).toHaveAttribute(
      "href",
      draftsPath,
    );
  });
});

describe("skill draft mock checks", () => {
  it("checks the manifest, front matter, name, tools and samples, and finds source lines", () => {
    const { db, drafts } = skillDraftsSetup();
    const ready = drafts.drafts.find((draft) => draft.id === draftIds.ready);
    if (!ready) throw new Error("no ready draft");
    const { checks, canPublish } = computeSkillDraftChecks(db, ready);
    expect(checks.map((check) => [check.id, check.level])).toEqual([
      ["manifest", "ok"],
      ["skill_md", "ok"],
      ["name", "ok"],
      ["size", "ok"],
      ["tools", "ok"],
      ["samples", "ok"],
      ["source_match", "warning"],
    ]);
    // A warning does not block publishing; it points at the lines.
    expect(canPublish).toBe(true);
    expect(checks.at(-1)?.lines).toEqual([
      { path: "SKILL.md", line: 14, text: "If you dig a hole sideways, you have a cave." },
      { path: "samples/hole-breakdown.md", line: 3, text: "But the roof falls in." },
    ]);

    const broken = {
      ...ready,
      files: ready.files.map((file) =>
        file.path === "skill.json"
          ? { ...file, content: file.content.replace('"cm.say"', '"cm.teleport"') }
          : file,
      ),
    };
    const result = computeSkillDraftChecks(db, broken);
    expect(result.checks.find((check) => check.id === "tools")).toMatchObject({
      level: "error",
      message: "Not in the tools catalogue: cm.teleport",
    });
    expect(result.canPublish).toBe(false);
  });
});
