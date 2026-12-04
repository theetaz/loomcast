import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TRY_AGAIN_INSTRUCTION } from "@/features/skill-drafts/ReviseDialog";
import { mockStudioOf } from "@/mocks/studio-handlers";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { draftIds, draftPath, skillDraftsSetup } from "./support/skill-drafts";

describe("ask the author for changes", () => {
  it("sends the owner's words and shows the draft drafting again", async () => {
    const { db, drafts } = skillDraftsSetup();
    const requests = recordRequests();
    const { user } = renderApp(draftPath(draftIds.ready), db);
    await user.click(await screen.findByRole("button", { name: "Ask for changes" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask for changes" });
    const box = within(dialog).getByRole("textbox", { name: "What should change?" });

    await user.click(within(dialog).getByRole("button", { name: "Ask the author" }));
    expect(box).toHaveAccessibleDescription("Say what should change.");
    expect(requests.some((request) => request.method === "POST")).toBe(false);

    await user.type(box, "Make the hook a question.");
    await user.click(within(dialog).getByRole("button", { name: "Ask the author" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Ask for changes" })).not.toBeInTheDocument(),
    );
    expect(requests.find((request) => request.path.endsWith("/revise"))?.body).toEqual({
      instruction: "Make the hook a question.",
    });
    const draft = drafts.drafts.find((entry) => entry.id === draftIds.ready);
    expect(draft?.status).toBe("drafting");
    const run = mockStudioOf(db).runs.find((entry) => entry.id === draft?.runId);
    expect(run).toMatchObject({
      kind: "skill",
      status: "queued",
      args: { purpose: "skill_draft", instruction: "Make the hook a question." },
    });
    expect(
      await screen.findByText("Waiting for a studio Mac to draft the files."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it("asks for unsaved edits to be saved first", async () => {
    const { db } = skillDraftsSetup();
    const { user } = renderApp(draftPath(draftIds.ready), db);
    const editor = await screen.findByRole("textbox", { name: "SKILL.md" });
    fireEvent.change(editor, { target: { value: "---\nname: x\n---\n" } });
    await user.click(screen.getByRole("button", { name: "Ask for changes" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask for changes" });
    expect(
      within(dialog).getByRole("textbox", { name: "What should change?" }),
    ).toHaveAccessibleDescription("Save your edits first: the author works from the saved files.");
    expect(within(dialog).getByRole("button", { name: "Ask the author" })).toBeDisabled();
  });

  it("tries a failed draft again with a sentence the owner can change", async () => {
    const { db, drafts } = skillDraftsSetup();
    const { user } = renderApp(draftPath(draftIds.failed), db);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    const dialog = await screen.findByRole("dialog", { name: "Try again" });
    expect(within(dialog).getByRole("textbox", { name: "What should change?" })).toHaveValue(
      TRY_AGAIN_INSTRUCTION,
    );
    await user.click(within(dialog).getByRole("button", { name: "Ask the author" }));
    await waitFor(() =>
      expect(drafts.drafts.find((entry) => entry.id === draftIds.failed)?.status).toBe("drafting"),
    );
  });

  it("offers no way to ask a published draft for changes", async () => {
    const { db } = skillDraftsSetup();
    renderApp(draftPath(draftIds.published), db);
    await screen.findByRole("textbox", { name: "SKILL.md" });
    expect(screen.queryByRole("button", { name: "Ask for changes" })).not.toBeInTheDocument();
  });
});
