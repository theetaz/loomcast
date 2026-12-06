import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const outputsCard = () => screen.getByRole("region", { name: /^Outputs/ });
const chips = () =>
  within(within(outputsCard()).getByRole("list", { name: "Outputs of the run" }))
    .getAllByRole("button")
    .map((chip) => chip.textContent);

async function open(db: ReturnType<typeof studioSetup>["db"], projectId: string, title: string) {
  const view = renderApp(projectPath(projectId, "research"), db);
  await screen.findByRole("heading", { level: 1, name: title });
  return view;
}

describe("studio project outputs", () => {
  it("shows the newest succeeded run's outputs, the first open", async () => {
    const { db } = studioSetup();
    await open(db, ids.tunnel, "How a hole becomes a tunnel");
    expect(within(outputsCard()).getByText(/on @mildly\.elsewhere/)).toBeInTheDocument();
    expect(chips()).toEqual(["Frame 1", "Frame 2", "Timeline", "Transcript"]);
    expect(
      await within(outputsCard()).findByRole("button", { name: "Frame 1, open full size" }),
    ).toBeInTheDocument();
  });

  it("draws each kind of output with its viewer", async () => {
    const { db, studio } = studioSetup();
    // Give the decode run one output of every file kind.
    for (const artifact of studio.artifacts.filter((entry) => entry.origin === "upload")) {
      artifact.runId = ids.decodeDone;
      artifact.role = `decode.${artifact.kind}`;
    }
    const { user } = await open(db, ids.tunnel, "How a hole becomes a tunnel");
    const card = outputsCard();

    await user.click(within(card).getByRole("button", { name: "Transcript" }));
    expect(await within(card).findByText(/Do you know how a hole becomes a tunnel/)).toBeVisible();

    await user.click(within(card).getByRole("button", { name: "Timeline" }));
    const data = await within(card).findByRole("region", { name: "Data" });
    expect(data).toHaveTextContent("durationMs: 71000");
    expect(within(card).getByRole("button", { name: "Copy" })).toBeVisible();

    await user.click(within(card).getByRole("button", { name: "Scratch voice-over" }));
    expect(await within(card).findByLabelText("Scratch voice-over")).toHaveProperty(
      "tagName",
      "AUDIO",
    );

    await user.click(within(card).getByRole("button", { name: "Sources list" }));
    expect(await within(card).findByText("sources.txt")).toBeVisible();
    expect(within(card).getByText("2.1 KB")).toBeVisible();

    await user.click(within(card).getByRole("button", { name: "Cutter head test render" }));
    expect(
      (await within(card).findAllByLabelText("Cutter head test render")).some(
        (element) => element.tagName === "VIDEO",
      ),
    ).toBe(true);
  });

  it("keeps third-party markdown as text and warns about an unchecked analysis", async () => {
    const { db } = studioSetup();
    const { user } = await open(db, ids.b2, "B-2 Spirit build ladder");
    const card = outputsCard();
    expect(
      within(card).getByText(
        "Not checked by eye yet. Filmed shots on downloaded reels often read as AI.",
      ),
    ).toBeVisible();
    await user.click(within(card).getByRole("button", { name: "VIDEO.md" }));
    expect(await within(card).findByText(/alert\("third-party text stays text"\)/)).toBeVisible();
    expect(card.querySelector("script")).toBeNull();
    expect(within(card).getByRole("table")).toBeInTheDocument();
  });

  it("lists pinned outputs first and pins another", async () => {
    const { db, studio } = studioSetup();
    const { user } = await open(db, ids.b2, "B-2 Spirit build ladder");
    expect(chips()).toEqual([
      "Remake workflow",
      "voiceover.txt",
      "Storyboard",
      "VIDEO.md",
      "workflow.json",
    ]);
    await user.click(within(outputsCard()).getByRole("button", { name: "VIDEO.md" }));
    await user.click(within(outputsCard()).getByRole("button", { name: "Pin" }));
    await waitFor(() => expect(chips()[0]).toBe("VIDEO.md"));
    expect(studio.artifacts.find((artifact) => artifact.title === "VIDEO.md")?.pinned).toBe(true);
  });

  it("steps through a run's outputs with [ and ] and picks a run from its row", async () => {
    const { db } = studioSetup();
    const { user } = await open(db, ids.tunnel, "How a hole becomes a tunnel");
    const pressed = () =>
      within(outputsCard())
        .getAllByRole("button", { pressed: true })
        .map((chip) => chip.textContent);
    expect(pressed()).toEqual(["Frame 1"]);
    fireEvent.keyDown(document.body, { key: "]" });
    fireEvent.keyDown(document.body, { key: "]" });
    await waitFor(() => expect(pressed()).toEqual(["Timeline"]));
    fireEvent.keyDown(document.body, { key: "[" });
    await waitFor(() => expect(pressed()).toEqual(["Frame 2"]));

    // A chip under the run's row opens that output.
    const row = document.querySelector<HTMLElement>(`[data-run-id="${ids.decodeDone}"]`);
    await user.click(within(row as HTMLElement).getByRole("button", { name: "Transcript" }));
    await waitFor(() => expect(pressed()).toEqual(["Transcript"]));
    // j moves focus to the run's own button; Enter selects it.
    fireEvent.keyDown(document.body, { key: "j" });
    expect(
      within(row as HTMLElement).getByRole("button", { name: "cm decode, outputs" }),
    ).toHaveFocus();
  });
});
