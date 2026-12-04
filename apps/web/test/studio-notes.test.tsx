import { routes } from "@loomcast/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http, type RequestHandler } from "msw";
import { describe, expect, it } from "vitest";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const notesCard = () => screen.getByRole("region", { name: "Notes & files" });

async function openTunnel(
  db: ReturnType<typeof studioSetup>["db"],
  overrides: RequestHandler[] = [],
) {
  const view = renderApp(projectPath(ids.tunnel), db, overrides);
  await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
  return view;
}

describe("studio project notes and files", () => {
  it("lists notes and files with who added them", async () => {
    const { db } = studioSetup();
    const first = await openTunnel(db);
    const card = notesCard();
    expect(within(card).getByRole("listitem", { name: "Note: Hook options" })).toHaveTextContent(
      "Nipun",
    );
    expect(
      within(card).getByRole("listitem", { name: "File: Scratch voice-over" }),
    ).toHaveTextContent("Audio · 1.2 MB · Nipun");
    first.unmount();

    renderApp(projectPath(ids.b2), db);
    await screen.findByRole("heading", { level: 1, name: "B-2 Spirit build ladder" });
    const agentNote = within(notesCard()).getByRole("listitem", {
      name: "Note: What makes it work",
    });
    expect(agentNote).toHaveTextContent("Claude Code");
    expect(within(agentNote).getByLabelText("Agent")).toBeInTheDocument();
  });

  it("adds a note, saves it when focus leaves and with ⌘S, and deletes it", async () => {
    const { db, studio } = studioSetup();
    const { user } = await openTunnel(db);
    await user.click(within(notesCard()).getByRole("button", { name: "Note" }));
    const title = await within(notesCard()).findByRole("textbox", { name: "Note title" });
    await waitFor(() => expect(title).toHaveFocus());
    await user.type(title, "Rung order");
    await user.type(
      within(notesCard()).getByRole("textbox", { name: "Note" }),
      "Face, spoil, lining.",
    );
    // Leaving the note saves it.
    await user.click(screen.getByRole("heading", { level: 1 }));
    await waitFor(() =>
      expect(studio.notes.find((note) => note.title === "Rung order")?.bodyMd).toBe(
        "Face, spoil, lining.",
      ),
    );
    expect(within(notesCard()).getByText("Saved")).toBeVisible();

    await user.type(within(notesCard()).getByRole("textbox", { name: "Note" }), " Steering last.");
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    await waitFor(() =>
      expect(studio.notes.find((note) => note.title === "Rung order")?.bodyMd).toBe(
        "Face, spoil, lining. Steering last.",
      ),
    );

    await user.click(within(notesCard()).getByRole("button", { name: "Delete note" }));
    await waitFor(() =>
      expect(
        within(notesCard()).queryByRole("listitem", { name: "Note: Rung order" }),
      ).not.toBeInTheDocument(),
    );
    expect(studio.notes.some((note) => note.title === "Rung order")).toBe(false);
  });

  it("says when a note was not saved and retries", async () => {
    const { db, studio } = studioSetup();
    let fail = true;
    const { user } = await openTunnel(db, [
      http.patch(`*${routes["studio.notes.update"].path}`, () =>
        fail
          ? HttpResponse.json({ error: { code: "internal", message: "Boom" } }, { status: 500 })
          : undefined,
      ),
    ]);
    await user.click(within(notesCard()).getByRole("button", { name: /Hook options/ }));
    const body = within(notesCard()).getByRole("textbox", { name: "Note" });
    await user.type(body, "\n- What holds the roof up?");
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    expect(await within(notesCard()).findByRole("alert")).toHaveTextContent(/^Not saved\./);
    fail = false;
    await user.click(within(notesCard()).getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(studio.notes.find((note) => note.id === ids.note)?.bodyMd).toContain(
        "What holds the roof up?",
      ),
    );
  });

  it("adds a note with n, but not while typing", async () => {
    const { db, studio } = studioSetup();
    const { user } = await openTunnel(db);
    const before = studio.notes.length;
    await user.click(
      within(screen.getByRole("region", { name: /^Sources/ })).getByRole("button", {
        name: "Link",
      }),
    );
    await user.type(screen.getByRole("textbox", { name: "Post link" }), "n");
    expect(studio.notes).toHaveLength(before);

    await user.click(screen.getByRole("heading", { level: 1 }));
    fireEvent.keyDown(document.body, { key: "n" });
    await waitFor(() => expect(studio.notes).toHaveLength(before + 1));
  });

  it("uploads a file in two steps", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    const file = new File(["Diameter 7.1 m."], "tbm-facts.txt", { type: "text/plain" });
    await user.upload(screen.getByLabelText("Upload a file to the project"), file);
    expect(
      await within(notesCard()).findByRole("listitem", { name: "File: tbm-facts.txt" }),
    ).toBeInTheDocument();
    const paths = requests.map((request) => `${request.method} ${request.path}`);
    expect(paths).toContain(`POST /api/studio/projects/${ids.tunnel}/artifacts`);
    const artifact = studio.artifacts.find((entry) => entry.title === "tbm-facts.txt");
    expect(paths).toContain(`POST /api/studio/artifacts/${artifact?.id}/finalize`);
    expect(artifact?.asset?.status).toBe("ready");
    expect(artifact?.origin).toBe("upload");
  });
});
