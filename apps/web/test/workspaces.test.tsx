import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { createMockDb, mockWorkspace } from "@/mocks/db";
import { renderApp } from "./support/render";
import { server } from "./support/server";

function signedInDb(
  workspaces = [
    mockWorkspace({
      name: "Rust in 60 seconds",
      slug: "rust-in-60-seconds",
      updatedAt: "2026-10-12T09:00:00.000Z",
    }),
    mockWorkspace({
      name: "Agents for small teams",
      slug: "agents-for-small-teams",
      updatedAt: "2026-10-11T09:00:00.000Z",
    }),
    mockWorkspace({
      name: "Shell one-liners",
      slug: "shell-one-liners",
      status: "archived",
      updatedAt: "2026-10-01T09:00:00.000Z",
    }),
  ],
) {
  return createMockDb({ signedIn: true, workspaces });
}

describe("new workspace dialog", () => {
  it("previews the slug, calls the API and opens the new workspace", async () => {
    const db = signedInDb();
    const posted: unknown[] = [];
    server.events.on("request:start", async ({ request }) => {
      if (request.method === "POST" && new URL(request.url).pathname === "/api/workspaces") {
        posted.push(await request.clone().json());
      }
    });
    const { user, router } = renderApp("/workspaces", db);

    await user.click(await screen.findByRole("button", { name: "New workspace" }));
    const dialog = await screen.findByRole("dialog", { name: "New workspace" });
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveFocus();

    await user.type(name, "Café Crème: Señor's guide");
    expect(within(dialog).getByTestId("slug-preview")).toHaveTextContent(
      "cafe-creme-senor-s-guide",
    );

    await user.type(within(dialog).getByLabelText(/description/i), "  Coffee shorts  ");
    await user.click(within(dialog).getByRole("button", { name: "Create workspace" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(posted).toEqual([{ name: "Café Crème: Señor's guide", description: "Coffee shorts" }]);
    expect(db.workspaces[0]?.slug).toBe("cafe-creme-senor-s-guide");

    await waitFor(() => expect(router.state.location.pathname).toBe("/w/cafe-creme-senor-s-guide"));
    expect(
      await screen.findByRole("heading", { name: "Café Crème: Señor's guide", level: 1 }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Workspace created")).toBeInTheDocument();
  });

  it("requires a name and shows API errors inline", async () => {
    const { user } = renderApp("/workspaces", signedInDb(), [
      http.post("*/api/workspaces", () =>
        HttpResponse.json(
          { error: { code: "conflict", message: "A workspace with that slug already exists." } },
          { status: 409 },
        ),
      ),
    ]);

    await user.click(await screen.findByRole("button", { name: "New workspace" }));
    const dialog = await screen.findByRole("dialog", { name: "New workspace" });

    await user.click(within(dialog).getByRole("button", { name: "Create workspace" }));
    expect(within(dialog).getByText("Give the workspace a name.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");

    await user.type(within(dialog).getByLabelText("Name"), "Rust in 60 seconds{Enter}");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("already exists");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
