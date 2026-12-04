import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PUBLISH_GLOBAL_NOTE } from "@/features/skill-drafts/PublishDialog";
import { recordRequests } from "./support/kb";
import { currentPath, renderApp } from "./support/render";
import { draftIds, draftPath, skillDraftsSetup } from "./support/skill-drafts";

describe("publish a skill draft", () => {
  it("confirms with the global note and a changelog, then opens the new skill", async () => {
    const { db, drafts } = skillDraftsSetup();
    const requests = recordRequests();
    const { user, router } = renderApp(draftPath(draftIds.ready), db);
    await user.click(await screen.findByRole("button", { name: "Publish v1" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Publish unfolded-mildly-elsewhere-style v1",
    });
    expect(within(dialog).getByText(PUBLISH_GLOBAL_NOTE)).toBeInTheDocument();
    // The source-match warning does not stop publishing.
    expect(
      await within(dialog).findByText(/A warning does not stop publishing/),
    ).toBeInTheDocument();
    const changelog = within(dialog).getByRole("textbox", { name: /Changelog/ });
    expect(changelog).toHaveValue("First version.");
    await user.clear(changelog);
    await user.type(changelog, "Learned from the hole series.");
    await user.click(within(dialog).getByRole("button", { name: "Publish v1" }));

    await waitFor(() =>
      expect(currentPath(router)).toBe("/w/unfolded/studio/skills/unfolded-mildly-elsewhere-style"),
    );
    expect(requests.find((request) => request.path.endsWith("/publish"))?.body).toEqual({
      changelog: "Learned from the hole series.",
    });
    expect(drafts.drafts.find((draft) => draft.id === draftIds.ready)).toMatchObject({
      status: "published",
      publishedSkill: { name: "unfolded-mildly-elsewhere-style", version: 1 },
    });
    expect(
      await screen.findByRole("heading", { level: 1, name: /unfolded-mildly-elsewhere-style/ }),
    ).toBeInTheDocument();
  });

  it("holds publishing back while there are unsaved edits or errors", async () => {
    const { db, drafts } = skillDraftsSetup();
    const requests = recordRequests();
    const { user } = renderApp(draftPath(draftIds.ready), db);
    const editor = await screen.findByRole("textbox", { name: "SKILL.md" });
    fireEvent.change(editor, { target: { value: "# No front matter\n" } });
    await user.click(screen.getByRole("button", { name: "Publish v1" }));
    let dialog = await screen.findByRole("dialog", { name: /^Publish/ });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Save your edits first");
    expect(within(dialog).getByRole("button", { name: "Publish v1" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() =>
      expect(drafts.drafts.find((draft) => draft.id === draftIds.ready)?.files[0]?.content).toBe(
        "# No front matter\n",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Publish v1" }));
    dialog = await screen.findByRole("dialog", { name: /^Publish/ });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Fix the error in Checks first: SKILL.md needs front matter with a name.",
    );
    expect(within(dialog).getByRole("button", { name: "Publish v1" })).toBeDisabled();
    expect(requests.some((request) => request.path.endsWith("/publish"))).toBe(false);
  });

  it("publishes the next version of this workspace's skill", async () => {
    const { db, drafts } = skillDraftsSetup();
    // A ready draft named like the published one.
    drafts.drafts = drafts.drafts.map((draft) =>
      draft.id === draftIds.ready
        ? {
            ...draft,
            name: "unfolded-hole-ladder-style",
            files: draft.files.map((file) =>
              file.path === "skill.json"
                ? {
                    ...file,
                    content: file.content.replace(
                      "unfolded-mildly-elsewhere-style",
                      "unfolded-hole-ladder-style",
                    ),
                  }
                : file.path === "SKILL.md"
                  ? {
                      ...file,
                      content: file.content.replace(
                        "unfolded-mildly-elsewhere-style",
                        "unfolded-hole-ladder-style",
                      ),
                    }
                  : file,
            ),
          }
        : draft,
    );
    const { user } = renderApp(draftPath(draftIds.ready), db);
    await user.click(await screen.findByRole("button", { name: "Publish v2" }));
    const dialog = await screen.findByRole("dialog", { name: /v2$/ });
    expect(
      within(dialog).getByText("It becomes version 2 of this workspace's skill."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Publish v2" }));
    await waitFor(() =>
      expect(drafts.drafts.find((draft) => draft.id === draftIds.ready)?.publishedSkill).toEqual({
        name: "unfolded-hole-ladder-style",
        version: 2,
      }),
    );
  });

  it("links a published draft to its skill and forks it into a new draft", async () => {
    const { db, drafts } = skillDraftsSetup();
    const { user, router } = renderApp(draftPath(draftIds.published), db);
    const banner = await screen.findByText(/This draft is read only; fork it/);
    expect(
      within(banner.closest('[role="status"]') as HTMLElement).getByRole("link", {
        name: "Open the skill",
      }),
    ).toHaveAttribute("href", "/w/unfolded/studio/skills/unfolded-hole-ladder-style?version=1");
    expect(screen.queryByRole("button", { name: /^Publish/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Fork into a new draft" }));
    await waitFor(() => expect(currentPath(router)).not.toBe(draftPath(draftIds.published)));
    const fork = drafts.drafts[0];
    expect(fork).toMatchObject({
      name: "unfolded-hole-ladder-style",
      status: "ready",
      basedOn: { name: "unfolded-hole-ladder-style", version: 1 },
    });
    expect(currentPath(router)).toBe(draftPath(fork?.id ?? ""));
    expect(await screen.findByRole("region", { name: "Forked from" })).toHaveTextContent(
      "unfolded-hole-ladder-style v1",
    );
  });
});
