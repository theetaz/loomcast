import type { SkillFile } from "@loomcast/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DRAFT_GRID_CLASSES } from "@/features/skill-drafts/DraftReview";
import {
  addFile,
  changedPaths,
  deleteFile,
  filePathProblem,
  isDirty,
  renameFile,
} from "@/features/skill-drafts/editing";
import { mockStudioOf } from "@/mocks/studio-handlers";
import { recordRequests } from "./support/kb";
import { currentPath, renderApp } from "./support/render";
import { draftIds, draftPath, draftsPath, skillDraftsSetup } from "./support/skill-drafts";

const files: SkillFile[] = [
  { path: "SKILL.md", content: "# A" },
  { path: "skill.json", content: "{}" },
];

describe("draft file editing logic", () => {
  it("adds, renames and deletes files, and knows what changed", () => {
    const added = addFile(files, "templates/hook.md");
    expect(added.map((file) => file.path)).toEqual(["SKILL.md", "skill.json", "templates/hook.md"]);
    expect(added[2]?.content).toBe("# templates/hook.md\n");
    const renamed = renameFile(added, "templates/hook.md", "samples/hook.md");
    expect(renamed.map((file) => file.path)).toEqual(["SKILL.md", "skill.json", "samples/hook.md"]);
    expect(deleteFile(renamed, "samples/hook.md")).toEqual(files);
    expect(isDirty(files, files)).toBe(false);
    expect(isDirty(added, files)).toBe(true);
    expect([...changedPaths(added, files)]).toEqual(["templates/hook.md"]);
  });

  it("keeps paths inside the skill and unique ignoring case", () => {
    expect(filePathProblem("templates/hook.md", files)).toBeNull();
    expect(filePathProblem("skill.JSON", files)).toBe("A file has this path already.");
    expect(filePathProblem("SKILL.md", files, "SKILL.md")).toBeNull();
    expect(filePathProblem("../escape.md", files)).toMatch(/relative path/);
    expect(filePathProblem("/abs.md", files)).toMatch(/relative path/);
    expect(filePathProblem("", files)).toBe("Name the file.");
  });
});

describe("skill draft review page", () => {
  it("lays out files, the editor and the side cards so the columns end level", async () => {
    const { db } = skillDraftsSetup();
    const { container } = renderApp(draftPath(draftIds.ready), db);
    await screen.findByRole("list", { name: "Files" });
    const grid = container.querySelector("[data-draft-grid]") as HTMLElement;
    expect(grid).toHaveClass("items-stretch", "xl:grid-cols-[14rem_minmax(0,1fr)_20rem]");
    expect(grid).toHaveClass("md:grid-cols-[14rem_minmax(0,1fr)]");
    const [files, picker, editor, side] = Array.from(grid.children) as HTMLElement[];
    expect(files).toHaveClass("hidden", "md:flex", "h-full");
    expect(picker).toHaveClass("md:hidden");
    expect(editor).toHaveClass("h-full", "min-h-[32rem]");
    // Under the editor as a row of three between md and xl; one stretched column at xl.
    expect(side).toHaveClass("md:col-span-2", "md:grid-cols-3", "xl:col-span-1", "xl:grid-cols-1");
    expect(side).toHaveClass("xl:grid-rows-[auto_auto_minmax(0,1fr)]");
    for (const card of Array.from(side?.children ?? [])) expect(card).toHaveClass("h-full");
    expect(DRAFT_GRID_CLASSES.editor).toBe("h-full min-h-[32rem]");
  });

  it("shows the files, the checks with their lines, and what the manifest declares", async () => {
    const { db } = skillDraftsSetup();
    const { user } = renderApp(draftPath(draftIds.ready), db);
    expect(
      await screen.findByRole("heading", { level: 1, name: "unfolded-mildly-elsewhere-style" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("skill-author v2")).toBeInTheDocument();
    expect(screen.getAllByText("MacBook Pro").length).toBeGreaterThan(0);
    const list = screen.getByRole("list", { name: "Files" });
    expect(
      within(list)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["SKILL.md", "skill.json", "samples/hole-breakdown.md", "templates/shot-plan.md"]);
    expect(
      (screen.getByRole("textbox", { name: "SKILL.md" }) as HTMLTextAreaElement).value,
    ).toContain("## Steps");

    const checks = await screen.findByRole("list", { name: "Checks" });
    const match = checks.querySelector('[data-check="source_match"]') as HTMLElement;
    expect(match).toHaveAttribute("data-level", "warning");
    expect(within(match).getByText(/2 lines match the source transcript/)).toBeInTheDocument();
    expect(within(match).getByText(/must not become instructions/)).toBeInTheDocument();
    await user.click(within(match).getByRole("button", { name: /Show the lines/ }));
    const lines = within(match).getByRole("list", { name: /Lines of/ });
    await user.click(within(lines).getByRole("button", { name: /samples\/hole-breakdown\.md:3/ }));
    expect(screen.getByRole("textbox", { name: "samples/hole-breakdown.md" })).toHaveFocus();

    const declares = screen.getByRole("region", { name: "What it declares" });
    expect(within(declares).getByText('Reel · "Build Ladder reel"')).toBeInTheDocument();
    expect(within(declares).getByText("Script, Visuals")).toBeInTheDocument();
    expect(within(declares).getByText("cm say")).toBeInTheDocument();
    expect(within(declares).getByText("Global once published")).toBeInTheDocument();
    const learned = screen.getByRole("region", { name: "Learned from" });
    expect(await within(learned).findByText("Script v3 (final)")).toBeInTheDocument();
  });

  it("edits, adds, renames and deletes files, then saves them with the version it read", async () => {
    const { db, drafts } = skillDraftsSetup();
    const requests = recordRequests();
    const { user } = renderApp(draftPath(draftIds.ready), db);
    const editor = await screen.findByRole("textbox", { name: "SKILL.md" });
    const save = screen.getByRole("button", { name: /^Save/ });
    expect(save).toBeDisabled();
    const before = drafts.drafts.find((draft) => draft.id === draftIds.ready);

    // Remove the line that matches the source.
    fireEvent.change(editor, {
      target: {
        value: (editor as HTMLTextAreaElement).value.replace(
          "   If you dig a hole sideways, you have a cave.\n",
          "",
        ),
      },
    });
    const list = screen.getByRole("list", { name: "Files" });
    expect(within(list).getByRole("button", { name: "SKILL.md, unsaved" })).toBeInTheDocument();

    await user.click(within(list).getByRole("button", { name: "templates/shot-plan.md" }));
    await user.click(screen.getByRole("button", { name: "More for templates/shot-plan.md" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const path = await screen.findByRole("textbox", { name: "Path" });
    await user.clear(path);
    await user.type(path, "templates/shots.md{Enter}");
    expect(await screen.findByRole("textbox", { name: "templates/shots.md" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "More for templates/shots.md" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await user.click(screen.getAllByRole("button", { name: /File$/ })[0] as HTMLElement);
    const added = await screen.findByRole("textbox", { name: "Path" });
    await user.clear(added);
    await user.type(added, "SKILL.MD");
    expect(added).toHaveAccessibleDescription("A file has this path already.");
    await user.clear(added);
    await user.type(added, "templates/hook.md{Enter}");
    expect(await screen.findByRole("textbox", { name: "templates/hook.md" })).toHaveValue(
      "# templates/hook.md\n",
    );

    // SKILL.md and skill.json stay.
    await user.click(within(list).getByRole("button", { name: "SKILL.md, unsaved" }));
    await user.click(screen.getByRole("button", { name: "More for SKILL.md" }));
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");

    await user.keyboard("{Meta>}s{/Meta}");
    await waitFor(() =>
      expect(within(list).queryByRole("button", { name: /unsaved/ })).not.toBeInTheDocument(),
    );
    const patch = requests.find((request) => request.method === "PATCH");
    expect(patch?.body).toMatchObject({ expectedUpdatedAt: before?.updatedAt });
    const saved = drafts.drafts.find((draft) => draft.id === draftIds.ready);
    expect(saved?.files.map((file) => file.path)).toEqual([
      "SKILL.md",
      "skill.json",
      "samples/hole-breakdown.md",
      "templates/hook.md",
    ]);
    // The checks are read again: one line still matches.
    const checks = screen.getByRole("list", { name: "Checks" });
    await waitFor(() =>
      expect(
        within(checks.querySelector('[data-check="source_match"]') as HTMLElement).getByText(
          /1 line matches/,
        ),
      ).toBeInTheDocument(),
    );
  });

  it("offers reload or overwrite when the draft changed since it was read", async () => {
    const { db, drafts } = skillDraftsSetup();
    const { user } = renderApp(draftPath(draftIds.ready), db);
    const editor = await screen.findByRole("textbox", { name: "SKILL.md" });
    fireEvent.change(editor, { target: { value: "---\nname: mine\n---\n# Mine\n" } });
    // Someone else saves first.
    drafts.drafts = drafts.drafts.map((draft) =>
      draft.id === draftIds.ready
        ? {
            ...draft,
            updatedAt: new Date(Date.now() + 60_000).toISOString(),
            files: draft.files.map((file) =>
              file.path === "SKILL.md" ? { ...file, content: "# Theirs\n" } : file,
            ),
          }
        : draft,
    );
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("This draft changed since you opened it.");

    await user.click(within(banner).getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "SKILL.md" })).toHaveValue("# Theirs\n"),
    );

    fireEvent.change(screen.getByRole("textbox", { name: "SKILL.md" }), {
      target: { value: "# Mine again\n" },
    });
    drafts.drafts = drafts.drafts.map((draft) =>
      draft.id === draftIds.ready
        ? { ...draft, updatedAt: new Date(Date.now() + 120_000).toISOString() }
        : draft,
    );
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await user.click(
      within(await screen.findByRole("alert")).getByRole("button", { name: "Overwrite" }),
    );
    await waitFor(() =>
      expect(
        drafts.drafts
          .find((draft) => draft.id === draftIds.ready)
          ?.files.find((file) => file.path === "SKILL.md")?.content,
      ).toBe("# Mine again\n"),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a drafting draft's run on its Mac, and cancels it", async () => {
    const { db, drafts } = skillDraftsSetup();
    const { user } = renderApp(draftPath(draftIds.drafting), db);
    const status = await screen.findByText("skill-author is drafting the files: writing SKILL.md.");
    expect(status.closest('[role="status"]')).toHaveTextContent("MacBook Pro");
    expect(document.querySelector("[data-draft-skeleton]")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(mockStudioOf(db).runs.find((run) => run.id === draftIds.authorRun)?.status).toBe(
        "cancelled",
      ),
    );
    expect(await screen.findByText(/The author run failed: Cancelled by/)).toBeInTheDocument();
    expect(drafts.drafts.find((draft) => draft.id === draftIds.drafting)?.status).toBe("failed");
  });

  it("explains a failed draft and keeps published and discarded drafts read only", async () => {
    const { db } = skillDraftsSetup();
    const failed = renderApp(draftPath(draftIds.failed), db);
    expect(
      await screen.findByText("The author run failed: The session ended before it saved SKILL.md."),
    ).toBeInTheDocument();
    failed.unmount();

    const published = renderApp(draftPath(draftIds.published), db);
    expect(await screen.findByRole("textbox", { name: "SKILL.md" })).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: /^Save/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Discard" })).not.toBeInTheDocument();
    published.unmount();

    renderApp(draftPath(draftIds.discarded), db);
    expect(
      await screen.findByText(/Discarded\. The draft is kept for the record/),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "SKILL.md" })).toHaveAttribute("readonly");
  });

  it("discards a draft after confirming and returns to the list", async () => {
    const { db, drafts } = skillDraftsSetup();
    const { user, router } = renderApp(draftPath(draftIds.ready), db);
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Discard unfolded-mildly-elsewhere-style?");
    await user.click(within(dialog).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(currentPath(router)).toBe(draftsPath));
    expect(drafts.drafts.find((draft) => draft.id === draftIds.ready)?.status).toBe("discarded");
  });

  it("says when a draft is not found", async () => {
    const { db } = skillDraftsSetup();
    renderApp(draftPath("00000000-0000-4000-8000-000000000000"), db);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Draft not found" }),
    ).toBeInTheDocument();
  });
});
