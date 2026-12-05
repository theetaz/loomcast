import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetFlagDetection } from "@/features/clocks/Flag";
import { nearestZones, project, zonePoint } from "@/features/clocks/map";
import { createMockDb, MOCK_USER, type MockDb, mockWorkspace } from "@/mocks/db";
import { renderApp } from "./support/render";

/** 4 Dec 2026, 14:12 UTC: 19:42 in Colombo, 09:12 in New York, 03:12 Saturday in Auckland. */
const NOW = Date.UTC(2026, 11, 4, 14, 12, 30);
const WORKSPACE = mockWorkspace({
  name: "Unfolded",
  slug: "unfolded",
  timeZone: "America/New_York",
});

function clocksDb(clockTimeZones: string[] = [], workspaceZone = "America/New_York"): MockDb {
  return createMockDb({
    signedIn: true,
    user: { ...MOCK_USER, clockTimeZones },
    workspaces: [{ ...WORKSPACE, timeZone: workspaceZone }],
  });
}

const realResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;

/** Makes the browser report `zone` as its own. */
function browserIn(zone: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
    this: Intl.DateTimeFormat,
  ) {
    return { ...realResolvedOptions.call(this), timeZone: zone };
  });
}

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
}

async function topbarClocks() {
  return screen.findByTestId("topbar-clocks");
}

function chipZones(button: HTMLElement): string[] {
  return Array.from(button.querySelectorAll<HTMLElement>("[data-clock]")).map(
    (chip) => chip.dataset.clock ?? "",
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  browserIn("Asia/Colombo");
  setWidth(1700);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetFlagDetection();
  setWidth(1024);
});

describe("top bar clocks", () => {
  it("shows the workspace, local time, then the added zones, in 24-hour time", async () => {
    renderApp("/w/unfolded", clocksDb(["Europe/London", "Pacific/Auckland"]));
    const button = await topbarClocks();
    await waitFor(() =>
      expect(chipZones(button)).toEqual([
        "America/New_York",
        "Asia/Colombo",
        "Europe/London",
        "Pacific/Auckland",
      ]),
    );
    expect(button).toHaveTextContent("09:12");
    expect(button).toHaveTextContent("19:42");
    expect(button).toHaveTextContent("14:12");
    expect(button).toHaveTextContent("03:12");
    // The button's name carries who each clock is for, and the weekday where the date differs.
    expect(button).toHaveAccessibleName(
      "Clocks. Unfolded time: New York 09:12, Local time: Colombo 19:42, London 14:12, Auckland Saturday 03:12",
    );
    // Only Auckland is on another day.
    const auckland = button.querySelector('[data-clock="Pacific/Auckland"]');
    expect(auckland).toHaveTextContent("Sat");
    expect(button.querySelector('[data-clock="Europe/London"]')).not.toHaveTextContent("Fri");
    expect(document.querySelector("header [aria-live]")).toBeNull();
  });

  it("merges the workspace into local time when they show the same time", async () => {
    renderApp("/w/unfolded", clocksDb([], "Asia/Kolkata"));
    const button = await topbarClocks();
    await waitFor(() => expect(chipZones(button)).toEqual(["Asia/Colombo"]));
    // The local clock shows before the workspace loads, so wait for the merged title.
    await waitFor(() =>
      expect(button.querySelector('[data-clock="Asia/Colombo"]')).toHaveAttribute(
        "title",
        expect.stringMatching(
          /^Local time, and Unfolded publishes in the same time · Asia\/Colombo · Sri Lanka · UTC\+5:30 · Fri 4 Dec$/,
        ),
      ),
    );
  });

  it("has no workspace clock on the all-workspaces page", async () => {
    renderApp("/workspaces", clocksDb(["Europe/London"]));
    const button = await topbarClocks();
    await waitFor(() => expect(chipZones(button)).toEqual(["Asia/Colombo", "Europe/London"]));
  });

  it("fits fewer clocks on narrow screens and counts the rest", async () => {
    setWidth(390);
    renderApp("/w/unfolded", clocksDb(["Europe/London", "Asia/Tokyo"]));
    const button = await topbarClocks();
    await waitFor(() => expect(chipZones(button)).toEqual(["America/New_York"]));
    expect(button).toHaveTextContent("+3");
    // Compact chips drop the city name from view; the spoken name keeps it.
    expect(within(button).queryByText("New York")).toBeNull();
    expect(button).toHaveAccessibleName("Clocks. Unfolded time: New York 09:12, 3 more");
  });

  it("lists every clock in the popover and links to settings", async () => {
    setWidth(390);
    const { user, router } = renderApp("/w/unfolded", clocksDb([]));
    await user.click(await topbarClocks());
    const list = await screen.findByRole("list", { name: "Clocks" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.dataset.clock)).toEqual(["America/New_York", "Asia/Colombo"]);
    expect(rows[0]).toHaveTextContent("Workspace");
    expect(rows[0]).toHaveTextContent("United States · UTC−5");
    expect(rows[1]).toHaveTextContent("Local");
    expect(rows[1]).toHaveTextContent("Sri Lanka · UTC+5:30");
    expect(rows[1]).toHaveTextContent("Today");
    expect(screen.getByText("Add up to 5 more time zones in settings.")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Edit clocks" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/clocks"));
  });

  it("shows emoji flags, and country codes on Windows Chrome", async () => {
    renderApp("/w/unfolded", clocksDb(["UTC"], "Asia/Colombo"));
    const button = await topbarClocks();
    await waitFor(() => expect(chipZones(button)).toEqual(["Asia/Colombo", "UTC"]));
    expect(button.querySelector('[data-flag="LK"]')).toHaveTextContent("🇱🇰");
    expect(button.querySelector('[data-flag="none"]')).not.toBeNull();
  });

  it("draws the country code where flags would show as letters", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
    );
    resetFlagDetection();
    renderApp("/w/unfolded", clocksDb([], "Asia/Colombo"));
    const button = await topbarClocks();
    await waitFor(() => expect(button.querySelector('[data-flag="LK"]')).toHaveTextContent("LK"));
  });
});

describe("clocks settings", () => {
  function puts(db: MockDb) {
    const bodies: unknown[] = [];
    return {
      bodies,
      handler: http.put("*/api/auth/me/clocks", async ({ request }) => {
        const body = (await request.json()) as { timeZones: string[] };
        bodies.push(body);
        db.user = { ...db.user, clockTimeZones: body.timeZones };
        return HttpResponse.json(db.user);
      }),
    };
  }

  it("is a tab in account settings", async () => {
    const { user, router } = renderApp("/settings/devices", clocksDb());
    const tabs = await screen.findByRole("tablist", { name: "Settings sections" });
    await user.click(within(tabs).getByRole("tab", { name: "Clocks" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings/clocks"));
    expect(await screen.findByRole("heading", { name: "World clocks" })).toBeInTheDocument();
  });

  it("adds a zone from the field and updates the top bar before the answer", async () => {
    const db = clocksDb(["Europe/London"]);
    const recorder = puts(db);
    const { user } = renderApp("/settings/clocks", db, [recorder.handler]);
    const field = await screen.findByRole("combobox", { name: "Add a time zone" });
    await user.click(field);
    await user.type(field, "sri lanka");
    // Colombo is local already, so a country search for Sri Lanka offers nothing new.
    expect(screen.queryByRole("option", { name: /Asia\/Colombo/ })).toBeNull();
    await user.clear(field);
    await user.type(field, "tokyo");
    await user.click(await screen.findByRole("option", { name: /Asia\/Tokyo/ }));

    await waitFor(() =>
      expect(recorder.bodies).toEqual([{ timeZones: ["Europe/London", "Asia/Tokyo"] }]),
    );
    const list = screen.getByRole("list", { name: "Clocks, in top bar order" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.dataset.zone),
    ).toEqual(["America/New_York", "Asia/Colombo", "Europe/London", "Asia/Tokyo"]);
    expect(screen.getByText("2 of 5 added")).toBeInTheDocument();
    expect(chipZones(await topbarClocks())).toContain("Asia/Tokyo");
    expect(screen.getByRole("status")).toHaveTextContent("Added Tokyo");
  });

  it("finds zones by country name", async () => {
    const { user } = renderApp("/settings/clocks", clocksDb());
    const field = await screen.findByRole("combobox", { name: "Add a time zone" });
    await user.click(field);
    await user.type(field, "united states");
    // New York is the workspace's clock already, so it is not offered again.
    expect(await screen.findByRole("option", { name: /America\/Los Angeles/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /America\/Chicago/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /America\/New York/ })).toBeNull();
  });

  it("moves and removes zones, keeping focus on the row", async () => {
    const db = clocksDb(["Europe/London", "Asia/Tokyo", "Pacific/Auckland"]);
    const recorder = puts(db);
    const { user } = renderApp("/settings/clocks", db, [recorder.handler]);
    const up = await screen.findByRole("button", { name: "Move London up" });
    expect(up).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Auckland down" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Move Tokyo up" }));
    await waitFor(() =>
      expect(recorder.bodies.at(-1)).toEqual({
        timeZones: ["Asia/Tokyo", "Europe/London", "Pacific/Auckland"],
      }),
    );
    // Tokyo is first now, so its up arrow is disabled and focus moves to its down arrow.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Move Tokyo down" })).toHaveFocus(),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Moved Tokyo up, now 1 of 3");

    await user.click(screen.getByRole("button", { name: "Remove London" }));
    await waitFor(() =>
      expect(recorder.bodies.at(-1)).toEqual({ timeZones: ["Asia/Tokyo", "Pacific/Auckland"] }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Remove Auckland" })).toHaveFocus(),
    );
  });

  it("stops adding at five", async () => {
    const five = ["Europe/London", "Asia/Tokyo", "Pacific/Auckland", "Europe/Paris", "Asia/Dubai"];
    const db = clocksDb(five);
    const recorder = puts(db);
    renderApp("/settings/clocks", db, [recorder.handler]);
    const field = await screen.findByRole("combobox", { name: "Add a time zone" });
    expect(field).toBeDisabled();
    expect(field).toHaveAttribute("placeholder", "5 of 5 added");
    expect(screen.getByText("Remove a clock to add another.")).toBeInTheDocument();
    expect(screen.getByText("5 of 5 added. Remove one to add another.")).toBeInTheDocument();
    const stage = screen.getByTestId("clock-map");
    stubStage(stage);
    const tokyo = zonePoint("America/Chicago");
    if (!tokyo) throw new Error("no Chicago");
    fireEvent.pointerUp(stage, { clientX: tokyo.x, clientY: tokyo.y, pointerType: "mouse" });
    expect(recorder.bodies).toEqual([]);
  });

  it("puts the list and the top bar back when a save fails", async () => {
    const db = clocksDb(["Europe/London"]);
    const { user } = renderApp("/settings/clocks", db, [
      http.put("*/api/auth/me/clocks", () =>
        HttpResponse.json(
          { error: { code: "validation_failed", message: "Add at most 5 time zones" } },
          { status: 400 },
        ),
      ),
    ]);
    await user.click(await screen.findByRole("button", { name: "Remove London" }));
    expect(await screen.findByText("Couldn't save your clocks")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Remove London" })).toBeInTheDocument(),
    );
    expect(chipZones(await topbarClocks())).toContain("Europe/London");
  });

  it("lists a saved zone this browser does not know, so it can be removed", async () => {
    const db = clocksDb(["Mars/Olympus_Mons"]);
    renderApp("/settings/clocks", db);
    expect(await screen.findByText("This browser doesn't know this time zone")).toBeInTheDocument();
    expect(screen.getByText("Time unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Olympus Mons" })).toBeInTheDocument();
    expect(chipZones(await topbarClocks())).not.toContain("Mars/Olympus_Mons");
  });
});

/** jsdom lays nothing out: give the map stage a 1000 × 400 box at the page's origin. */
function stubStage(stage: HTMLElement) {
  stage.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: 1000,
      height: 400,
      right: 1000,
      bottom: 400,
      x: 0,
      y: 0,
    }) as DOMRect;
}

describe("clock map", () => {
  function setup(clockTimeZones: string[] = []) {
    const db = clocksDb(clockTimeZones);
    const bodies: unknown[] = [];
    const view = renderApp("/settings/clocks", db, [
      http.put("*/api/auth/me/clocks", async ({ request }) => {
        const body = (await request.json()) as { timeZones: string[] };
        bodies.push(body);
        db.user = { ...db.user, clockTimeZones: body.timeZones };
        return HttpResponse.json(db.user);
      }),
    ]);
    return { ...view, bodies };
  }

  function point(zone: string) {
    const found = zonePoint(zone);
    if (!found) throw new Error(`no ${zone}`);
    return { clientX: found.x, clientY: found.y };
  }

  it("is a labelled image, not a tab stop", async () => {
    setup(["Europe/London"]);
    const stage = await screen.findByTestId("clock-map");
    expect(stage).toHaveAttribute("role", "img");
    expect(stage).not.toHaveAttribute("tabindex");
    await waitFor(() => expect(stage.querySelector('[data-role="workspace"]')).not.toBeNull());
    expect(stage).toHaveAccessibleName(
      "World map of your clocks: London, New York (workspace), Colombo (local)",
    );
  });

  it("adds a lone zone with one click", async () => {
    const { bodies } = setup();
    const stage = await screen.findByTestId("clock-map");
    stubStage(stage);
    fireEvent.pointerUp(stage, { ...point("Pacific/Honolulu"), pointerType: "mouse" });
    await waitFor(() => expect(bodies).toEqual([{ timeZones: ["Pacific/Honolulu"] }]));
  });

  it("offers a chooser where zones are close, and adds the pick", async () => {
    const { bodies, user } = setup(["Europe/Paris"]);
    const stage = await screen.findByTestId("clock-map");
    stubStage(stage);
    fireEvent.pointerUp(stage, { ...point("Europe/Zurich"), pointerType: "mouse" });
    const chooser = await screen.findByTestId("clock-map-chooser");
    expect(within(chooser).getByText("Time zones near here")).toBeInTheDocument();
    const paris = within(chooser).queryByRole("button", { name: /Paris/ });
    if (paris) {
      expect(paris).toBeDisabled();
      expect(paris).toHaveTextContent("Added");
    }
    await user.click(within(chooser).getByRole("button", { name: /Zurich/ }));
    await waitFor(() => expect(bodies).toEqual([{ timeZones: ["Europe/Paris", "Europe/Zurich"] }]));
  });

  it("always asks on touch, even for a lone zone", async () => {
    const { bodies } = setup();
    const stage = await screen.findByTestId("clock-map");
    stubStage(stage);
    fireEvent.pointerUp(stage, { ...point("Pacific/Honolulu"), pointerType: "touch" });
    const chooser = await screen.findByTestId("clock-map-chooser");
    expect(within(chooser).getByRole("button", { name: /Honolulu/ })).toBeEnabled();
    expect(bodies).toEqual([]);
    expect(screen.getByText("Tap the map to add a time zone.")).toBeInTheDocument();
  });

  it("does nothing in open ocean", async () => {
    const { bodies } = setup();
    const stage = await screen.findByTestId("clock-map");
    stubStage(stage);
    // The South Pacific between New Zealand and Chile: no zone within reach.
    const ocean = project(-45, -100);
    expect(nearestZones(ocean.x, ocean.y, 1000, 14)).toEqual([]);
    fireEvent.pointerUp(stage, { clientX: ocean.x, clientY: ocean.y, pointerType: "mouse" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("clock-map-chooser")).toBeNull();
    expect(bodies).toEqual([]);
  });

  it("marks the clocks by role", async () => {
    setup(["Europe/London"]);
    const stage = await screen.findByTestId("clock-map");
    await waitFor(() => expect(stage.querySelector('[data-role="workspace"]')).not.toBeNull());
    const roles = Array.from(stage.querySelectorAll<HTMLElement>("[data-mark]")).map((mark) => [
      mark.dataset.mark,
      mark.dataset.role,
    ]);
    expect(roles).toEqual([
      ["Europe/London", "added"],
      ["America/New_York", "workspace"],
      ["Asia/Colombo", "local"],
    ]);
  });
});
