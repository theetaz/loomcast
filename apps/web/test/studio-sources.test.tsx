import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { recordRequests } from "./support/kb";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

async function openTunnel(db: ReturnType<typeof studioSetup>["db"]) {
  const view = renderApp(projectPath(ids.tunnel), db);
  await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
  return view;
}

const sourcesCard = () => screen.getByRole("region", { name: /^Sources/ });

describe("studio project sources", () => {
  it("lists each source with its facts and runs", async () => {
    const { db } = studioSetup();
    await openTunnel(db);
    const reel = within(sourcesCard()).getByRole("listitem", { name: "@mildly.elsewhere" });
    expect(
      within(reel).getByText("instagram.com/reel/DAbcTunnel1 · 1:11 · 182 words"),
    ).toBeInTheDocument();
    expect(
      within(within(reel).getByRole("list", { name: "Runs on @mildly.elsewhere" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(3);
    // Download runs on links only.
    expect(within(reel).getByRole("button", { name: "Download @mildly.elsewhere" })).toBeVisible();
    const upload = within(sourcesCard()).getByRole("listitem", { name: "site-footage.mp4" });
    expect(
      within(upload).queryByRole("button", { name: "Download site-footage.mp4" }),
    ).not.toBeInTheDocument();
    expect(within(upload).getByRole("button", { name: "Analyse site-footage.mp4" })).toBeVisible();
  });

  it("refuses a link that is not a public post and adds one that is", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    await user.click(within(sourcesCard()).getByRole("button", { name: "Link" }));
    const box = within(sourcesCard()).getByRole("textbox", { name: "Post link" });
    await user.type(box, "https://example.com/watch?v=1{Enter}");
    expect(within(sourcesCard()).getByRole("alert")).toHaveTextContent(
      "Use a public https link to an Instagram, Facebook, Threads, TikTok, YouTube or X post.",
    );
    expect(requests.some((request) => request.path.endsWith("/sources"))).toBe(false);

    await user.clear(box);
    await user.type(box, "https://www.tiktok.com/@maker/video/7311111111111111111{Enter}");
    expect(
      await within(sourcesCard()).findByRole("listitem", {
        name: "tiktok.com/@maker/video/7311111111111111111",
      }),
    ).toBeInTheDocument();
    expect(studio.sources.filter((source) => source.studioProjectId === ids.tunnel)).toHaveLength(
      3,
    );
    expect(studio.runs.filter((run) => run.studioProjectId === ids.tunnel)).toHaveLength(4);
  });

  it("starts Analyse on a source", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    await user.click(
      within(sourcesCard()).getByRole("button", { name: "Analyse @mildly.elsewhere" }),
    );
    await waitFor(() =>
      expect(requests.find((request) => request.path.endsWith("/runs"))?.body).toEqual({
        tool: "cm.analyze",
        sourceId: ids.tunnelReel,
      }),
    );
    const reel = within(sourcesCard()).getByRole("listitem", { name: "@mildly.elsewhere" });
    await waitFor(() =>
      expect(
        within(within(reel).getByRole("list", { name: "Runs on @mildly.elsewhere" })).getAllByRole(
          "listitem",
        ),
      ).toHaveLength(4),
    );
    expect(studio.runs[0]?.status).toBe("queued");
  });

  it("runs a tool with options from the source's menu", async () => {
    const { db } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    await user.click(
      within(sourcesCard()).getByRole("button", { name: "More for @mildly.elsewhere" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Decode with options…" }));
    const dialog = await screen.findByRole("dialog", { name: "Decode with options" });
    await user.click(within(dialog).getByLabelText("Decode again even when the outputs exist."));
    await user.type(within(dialog).getByLabelText("Most frames to sample."), "40");
    await user.click(within(dialog).getByRole("button", { name: "Decode" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(requests.find((request) => request.path.endsWith("/runs"))?.body).toEqual({
      tool: "cm.decode",
      sourceId: ids.tunnelReel,
      args: { force: true, maxFrames: 40 },
    });
  });

  it("uploads a file as a source and removes a source", async () => {
    const { db, studio } = studioSetup();
    const requests = recordRequests();
    const { user } = await openTunnel(db);
    const file = new File([new Uint8Array([1, 2, 3, 4])], "tbm-reference.mp4", {
      type: "video/mp4",
    });
    await user.upload(screen.getByLabelText("Upload a source file"), file);
    expect(
      await within(sourcesCard()).findByRole("listitem", { name: "tbm-reference.mp4" }),
    ).toBeInTheDocument();
    const createUpload = requests.find((request) => request.path === "/api/assets/uploads");
    expect(createUpload?.body).toMatchObject({ kind: "reference_media", mime: "video/mp4" });
    const added = studio.sources.find((source) => source.title === "tbm-reference.mp4");
    expect(added?.kind).toBe("upload");

    await user.click(
      within(sourcesCard()).getByRole("button", { name: "More for site-footage.mp4" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await waitFor(() =>
      expect(
        within(sourcesCard()).queryByRole("listitem", { name: "site-footage.mp4" }),
      ).not.toBeInTheDocument(),
    );
    // Its queued decode stays, without a source.
    expect(
      within(sourcesCard()).getByRole("listitem", { name: "Runs without a source" }),
    ).toBeInTheDocument();
  });
});
