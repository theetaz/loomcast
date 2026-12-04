import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockDevicesCapacity } from "@/mocks/studio-runs";
import { setMockCapacity } from "@/mocks/studio-runs-handlers";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";
import { ids, projectPath, studioSetup } from "./support/studio";

const strip = () => {
  const element = document.querySelector<HTMLElement>("[data-slot=studio-macs]");
  if (!element) throw new Error("No Studio Macs strip");
  return element;
};

async function openTunnel(capacity?: ReturnType<typeof mockDevicesCapacity>["one"]) {
  const setup = studioSetup();
  if (capacity) setMockCapacity(setup.db, capacity);
  const stream = fakeStream(setup.db);
  const view = renderApp(projectPath(ids.tunnel), setup.db, [], {
    createEventSource: stream.factory,
  });
  await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" });
  return { ...setup, ...view, stream };
}

describe("the Studio Macs strip", () => {
  it("reserves its height in the Sources card's footer before the load arrives", async () => {
    await openTunnel();
    const sources = screen.getByRole("region", { name: /^Sources/ });
    expect(sources).toContainElement(strip());
    expect(strip()).toHaveClass("min-h-9", "flex-wrap", "border-t");
    // The paired Mac from the db, idle.
    expect(await within(strip()).findByRole("list", { name: "Studio Macs" })).toHaveTextContent(
      /· online · tools 0\/1 · sessions 0\/1/,
    );
  });

  it("says when no Mac is paired", async () => {
    await openTunnel(mockDevicesCapacity().none);
    expect(await within(strip()).findByText(/No studio Mac is paired\./)).toBeVisible();
    expect(within(strip()).getByRole("link", { name: "Pair one" })).toHaveAttribute(
      "href",
      "/settings/devices",
    );
  });

  it("shows one busy Mac and what waits", async () => {
    await openTunnel(mockDevicesCapacity().one);
    const list = await within(strip()).findByRole("list", { name: "Studio Macs" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(
      'Mac mini· online · tools 1/1 · sessions 1/1 · running "cm analyze", "Eye review"',
    );
    expect(within(strip()).getByText("3 queued")).toBeVisible();
  });

  it("shows two Macs, each on its own line on a phone, and follows the load live", async () => {
    const capacity = mockDevicesCapacity();
    const { stream } = await openTunnel(capacity.two);
    const list = await within(strip()).findByRole("list", { name: "Studio Macs" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      'Mac mini· online · tools 1/1 · sessions 1/1 · running "cm analyze", "Eye review"',
      "MacBook Pro· online · tools 0/1 · sessions 0/1",
    ]);
    for (const item of items) expect(item).toHaveClass("max-sm:basis-full");

    stream.latest().emit({
      type: "devices.capacity.changed",
      payload: {
        capacity: {
          devices: capacity.two.devices.map((device) =>
            device.name === "MacBook Pro" ? { ...device, online: false } : device,
          ),
          queued: { producer: 0, render: 0, tool: 0 },
        },
      },
    });
    await waitFor(() => expect(within(strip()).getByText("Nothing queued")).toBeVisible());
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("MacBook Pro· offline");
  });

  it("gives each paired device its load in Account settings", async () => {
    const { db } = studioSetup();
    const capacity = mockDevicesCapacity().one;
    const [device] = db.devices;
    if (!device) throw new Error("No device");
    setMockCapacity(db, {
      ...capacity,
      devices: capacity.devices.map((entry) => ({ ...entry, id: device.id, name: device.name })),
    });
    renderApp("/settings/devices", db);
    const list = await screen.findByRole("list", { name: "Paired devices" });
    const load = await within(list).findByText(
      'tools 1/1 · sessions 1/1 · running "cm analyze", "Eye review"',
    );
    expect(load.closest("div")).toHaveTextContent(/^Load/);
  });
});
