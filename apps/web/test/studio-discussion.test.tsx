import { routes } from "@loomcast/contracts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const original = window.matchMedia;

/** A window at least `lg` wide, where Discussion shares the side column with Chat. */
function wideWindow() {
  window.matchMedia = (query: string) =>
    ({
      ...original(query),
      matches: query.includes("min-width: 1024px") || original(query).matches,
    }) as MediaQueryList;
}

const discussion = () => screen.getByRole("region", { name: "Discussion" });
const composer = () => within(discussion()).getByRole("textbox", { name: "Comment" });

describe("studio project discussion", () => {
  beforeEach(wideWindow);
  afterEach(() => {
    window.matchMedia = original;
  });

  async function openTunnel(db: ReturnType<typeof studioSetup>["db"]) {
    const view = renderApp(projectPath(ids.tunnel), db);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    // The side column opens on the project's chat; Discussion is its second view.
    await view.user.click(screen.getByRole("radio", { name: "Discussion" }));
    return view;
  }

  it("lists open comments with their targets, then the activity, newest first", async () => {
    const { db } = studioSetup();
    await openTunnel(db);
    expect(within(discussion()).getByText("2 open comments")).toBeVisible();
    const comments = within(discussion()).getByRole("list", { name: "Comments" });
    expect(within(comments).getByText("The hook is the question. Keep it.")).toBeVisible();
    expect(within(comments).getByRole("button", { name: "on Transcript" })).toBeVisible();
    expect(within(comments).getByRole("button", { name: "on cm decode" })).toBeVisible();
    // The resolved one is folded away.
    expect(within(discussion()).queryByText("Add a second reference.")).not.toBeInTheDocument();
    expect(within(discussion()).getByRole("button", { name: "1 resolved" })).toBeVisible();

    const activity = within(within(discussion()).getByRole("list", { name: "Activity" }))
      .getAllByRole("listitem")
      .map((entry) => entry.textContent ?? "");
    expect(activity[0]).toMatch(/^cm decode queued on site-footage\.mp4/);
    expect(activity[1]).toMatch(/^cm analyze started on @mildly\.elsewhere.*Studio Mac$/);
    expect(activity.at(-1)).toMatch(/^Project created/);
  });

  it("comments on the selection with ⌘Enter and on the project without it", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    const outputs = screen.getByRole("region", { name: /^Outputs/ });
    await user.click(within(outputs).getByRole("button", { name: "Transcript" }));
    expect(within(discussion()).getByText("on Transcript", { selector: "span" })).toBeVisible();
    await user.type(composer(), "Keep the first line word for word.");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(composer()).toHaveValue(""));
    const transcript = studio.artifacts.find((artifact) => artifact.title === "Transcript");
    expect(requests.find((request) => request.path.endsWith("/comments"))?.body).toEqual({
      target: { type: "artifact", id: transcript?.id },
      body: "Keep the first line word for word.",
    });
    expect(
      await within(discussion()).findByText("Keep the first line word for word."),
    ).toBeVisible();

    await user.click(
      within(discussion()).getByRole("button", {
        name: "Comment on the project instead of Transcript",
      }),
    );
    expect(within(discussion()).getByText("On the project")).toBeVisible();
    await user.type(composer(), "Five rungs at most.");
    await user.click(within(discussion()).getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(studio.comments.at(-1)).toMatchObject({
        target: { type: "project", id: null },
        body: "Five rungs at most.",
      }),
    );
  });

  it("keeps a comment that failed to send in the box", async () => {
    const { db } = studioSetup();
    const view = renderApp(projectPath(ids.tunnel), db, [
      http.post(`*${routes["studio.comments.create"].path}`, () =>
        HttpResponse.json({ error: { code: "internal", message: "Boom" } }, { status: 500 }),
      ),
    ]);
    await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
    await view.user.click(screen.getByRole("radio", { name: "Discussion" }));
    await view.user.type(composer(), "Does this send?");
    await view.user.click(within(discussion()).getByRole("button", { name: "Send" }));
    expect(await within(discussion()).findByRole("alert")).toHaveTextContent(/^Not sent\./);
    expect(composer()).toHaveValue("Does this send?");
  });

  it("resolves a comment and selects a comment's target from its chip", async () => {
    const { db } = studioSetup();
    const { user } = await openTunnel(db);
    const comments = within(discussion()).getByRole("list", { name: "Comments" });
    await user.click(
      within(comments).getAllByRole("button", { name: "Resolve" })[1] as HTMLElement,
    );
    expect(await within(discussion()).findByRole("button", { name: "2 resolved" })).toBeVisible();
    expect(within(discussion()).getByText("1 open comment")).toBeVisible();
    await user.click(within(discussion()).getByRole("button", { name: "2 resolved" }));
    expect(within(discussion()).getByText("Shots 3 and 7 are filmed, not AI.")).toBeVisible();

    await user.click(within(discussion()).getByRole("button", { name: "on Transcript" }));
    const outputs = screen.getByRole("region", { name: /^Outputs/ });
    await waitFor(() =>
      expect(within(outputs).getByRole("button", { name: "Transcript" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("focuses the comment box with c, but not while typing", async () => {
    const { db } = studioSetup();
    const { user } = await openTunnel(db);
    const sources = screen.getByRole("region", { name: /^Sources/ });
    await user.click(within(sources).getByRole("button", { name: "Link" }));
    const link = within(sources).getByRole("textbox", { name: "Post link" });
    await user.type(link, "c");
    expect(link).toHaveFocus();
    expect(link).toHaveValue("c");

    link.blur();
    fireEvent.keyDown(document.body, { key: "c" });
    await waitFor(() => expect(composer()).toHaveFocus());
  });
});
