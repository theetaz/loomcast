import { type CalendarResponse, routes } from "@loomcast/contracts";
import { configure, getConfig, render, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PeriodSummary } from "@/features/calendar/CalendarRail";
import { mockPost, updatePost } from "@/mocks/calendar";
import { publish } from "@/mocks/db";
import { CALENDAR_NOW, CALENDAR_ZONE, calendarSetup } from "./support/calendar";
import { recordRequests } from "./support/kb";
import { fakeStream } from "./support/live";
import { renderApp } from "./support/render";

const previousZone = process.env.TZ;

const previousTimeout = getConfig().asyncUtilTimeout;

beforeAll(() => {
  // The browser's time zone, the same as the workspace's unless a test changes it.
  process.env.TZ = CALENDAR_ZONE;
  // These screens wait on several queries and a drag; shared CI runners need the extra room.
  configure({ asyncUtilTimeout: 10_000 });
});
afterAll(() => {
  process.env.TZ = previousZone;
  configure({ asyncUtilTimeout: previousTimeout });
});
beforeEach(() => {
  // Only the clock is fixed; timers stay real for the router, MSW and user-event.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(CALENDAR_NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

type Setup = ReturnType<typeof calendarSetup>;

/** The calendar of the setup's workspace, whose time zone is London. */
const CALENDAR = "/w/rust-in-60-seconds/calendar";

function renderCalendar(
  setup: Setup,
  path = CALENDAR,
  overrides: Parameters<typeof renderApp>[2] = [],
) {
  const stream = fakeStream(setup.db);
  const view = renderApp(path, setup.db, overrides, { createEventSource: stream.factory });
  return { ...view, stream };
}

function chip(title: RegExp | string) {
  return screen.getByRole("button", {
    name: typeof title === "string" ? new RegExp(`^${title}`) : title,
  });
}

function cellOf(element: HTMLElement): string | undefined {
  return (element.closest("[data-cell]") as HTMLElement | null)?.dataset.cell;
}

function liveRegion(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[id^="DndLiveRegion"]');
  if (!region) throw new Error("dnd-kit's live region is missing");
  return region;
}

const MOVES = "Moves explained with a cup";

describe("calendar week view", () => {
  it("shows the week's posts with their channel, time and state, and open slots", async () => {
    const setup = calendarSetup();
    setup.posts.logging.dryRun = false;
    setup.posts.logging.permalink = "https://example.com/post";
    renderCalendar(setup);

    expect(await screen.findByRole("heading", { name: "12 – 18 Oct 2026" })).toBeInTheDocument();
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    expect(moves).toHaveAccessibleName(
      `${MOVES}. @rustin60 (Instagram), Friday 16 October, 09:00. Queued.`,
    );
    expect(cellOf(moves)).toBe("cell:2026-10-16:6");
    // The usual states stay quiet on the chip; its name says them.
    expect(moves).toHaveAttribute("data-status", "queued");

    const published = chip("What to log when it fails");
    expect(published).toHaveAccessibleName(/\. Published\.$/);
    expect(published).toHaveAttribute("data-status", "published");
    // Published posts open their video but can't be dragged.
    expect(published).not.toHaveAttribute("aria-roledescription");
    expect(moves).toHaveAttribute("aria-roledescription", "draggable");

    // Friday's Threads slot is open; Wednesday's 09:00 slot is now, too soon to fill.
    expect(
      await screen.findByRole("button", {
        name: "Open slot, Friday 16 October at 09:00: Ownership basics on Rust threads (Threads). Schedule an approved video.",
      }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", {
        name: /^Open slot, Wednesday 14 October at 09:00: Ownership basics on Rust threads/,
      }),
    ).toBeDisabled();
    expect(screen.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  });

  it("identifies an older simulation in both the chip and the period summary", async () => {
    const setup = calendarSetup();
    setup.posts.logging.dryRun = false;
    setup.posts.logging.externalId = null;
    renderCalendar(setup);
    expect(
      await screen.findByRole("button", { name: /^What to log when it fails.*Dry run\.$/ }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Dry runs", { selector: "dt" })).toBeInTheDocument();
    expect(screen.queryByText("Published", { selector: "dt" })).not.toBeInTheDocument();
  });

  it("sends channel and series filters comma-separated and keeps them in the address", async () => {
    const setup = calendarSetup();
    const requests = recordRequests();
    const { user, router } = renderCalendar(setup);
    await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });

    await user.click(screen.getByRole("button", { name: "Channels: All channels" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: /Rust threads/ }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: /@rustin60/ }));
    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        channels: `${setup.channels.threads.id},${setup.channels.instagram.id}`,
      }),
    );
    const last = requests.filter((request) => request.path === "/api/calendar").at(-1);
    expect(last?.query.get("channelIds")?.split(",").sort()).toEqual(
      [setup.channels.instagram.id, setup.channels.threads.id].sort(),
    );
    expect(last?.query.get("from")).toBe("2026-10-11T23:00:00.000Z");
    expect(last?.query.get("to")).toBe("2026-10-18T23:00:00.000Z");
    expect(screen.getByRole("button", { name: "Channels: 2 channels" })).toBeInTheDocument();
  });

  it("changes the week with the arrow keys and comes back with t", async () => {
    const setup = calendarSetup();
    const { user } = renderCalendar(setup);
    await screen.findByRole("heading", { name: "12 – 18 Oct 2026" });

    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("heading", { name: "19 – 25 Oct 2026" })).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(await screen.findByRole("heading", { name: "5 – 11 Oct 2026" })).toBeInTheDocument();
    await user.keyboard("t");
    expect(await screen.findByRole("heading", { name: "12 – 18 Oct 2026" })).toBeInTheDocument();
  });

  it("follows the workspace's time zone, or yours or the series' when asked", async () => {
    const setup = calendarSetup();
    process.env.TZ = "Asia/Colombo";
    try {
      const { user, router } = renderCalendar(setup);
      const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
      // The workspace's time zone, London, not the browser's.
      expect(cellOf(moves)).toBe("cell:2026-10-16:6");
      const zone = screen.getByRole("button", { name: "Time zone: Europe/London" });
      expect(zone).toHaveTextContent("Workspace time");

      await user.click(zone);
      await user.click(await screen.findByRole("menuitemradio", { name: /Your time zone/ }));
      await waitFor(() =>
        expect(cellOf(screen.getByRole("button", { name: new RegExp(`^${MOVES}`) }))).toBe(
          "cell:2026-10-16:15",
        ),
      );
      expect(router.state.location.search).toMatchObject({ zone: "local" });

      await user.click(screen.getByRole("button", { name: "Time zone: Asia/Colombo" }));
      await user.click(await screen.findByRole("menuitemradio", { name: /Series time zone/ }));
      await waitFor(() =>
        expect(cellOf(screen.getByRole("button", { name: new RegExp(`^${MOVES}`) }))).toBe(
          "cell:2026-10-16:6",
        ),
      );
      expect(screen.getByRole("button", { name: "Time zone: Europe/London" })).toHaveTextContent(
        "Series time",
      );
    } finally {
      process.env.TZ = CALENDAR_ZONE;
    }
  });
});

describe("rescheduling", () => {
  it("moves a post with the keyboard alone, without animating, and saves it", async () => {
    const setup = calendarSetup();
    const loadedAt = setup.posts.moves.updatedAt;
    const requests = recordRequests();
    const { user } = renderCalendar(setup);
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });

    moves.focus();
    await user.keyboard(" ");
    await waitFor(() => expect(liveRegion()).toHaveTextContent(`Picked up ${MOVES}`));
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowLeft}");

    // The marker jumps to Thursday 10:00; no lifted copy follows the keys.
    const over = document.querySelector<HTMLElement>("[data-over]");
    expect(over?.dataset.cell).toBe("cell:2026-10-15:8");
    expect(within(over as HTMLElement).getByText("→ 10:00")).toBeInTheDocument();
    expect(document.querySelector("[data-drag-overlay]")).toBeNull();
    await waitFor(() =>
      expect(liveRegion()).toHaveTextContent(`${MOVES} is over Thursday 15 October, 10:00.`),
    );

    await user.keyboard(" ");
    await waitFor(() =>
      expect(cellOf(screen.getByRole("button", { name: new RegExp(`^${MOVES}`) }))).toBe(
        "cell:2026-10-15:8",
      ),
    );
    expect(liveRegion()).toHaveTextContent(`${MOVES} moved to Thursday 15 October, 10:00.`);
    await waitFor(() =>
      expect(requests.find((request) => request.method === "PATCH")?.body).toEqual({
        scheduledAt: "2026-10-15T09:00:00.000Z",
        expectedUpdatedAt: loadedAt,
      }),
    );
    await waitFor(() =>
      expect(setup.db.posts.find((post) => post.id === setup.posts.moves.id)?.scheduledAt).toBe(
        "2026-10-15T09:00:00.000Z",
      ),
    );
    // Focus follows the post to its new cell, and stays there once the save settles. The chip is
    // looked up again on every check: the move, the save and the live event re-render it.
    const movedChip = () =>
      document.querySelector<HTMLElement>(`[data-post-chip="${setup.posts.moves.id}"]`);
    await waitFor(
      () => {
        expect(cellOf(movedChip() as HTMLElement)).toBe("cell:2026-10-15:8");
        expect(movedChip()).not.toHaveAttribute("aria-busy");
        expect(document.activeElement).toBe(movedChip());
      },
      { timeout: 10_000 },
    );
  });

  it("cancels a keyboard move with Escape", async () => {
    const setup = calendarSetup();
    const requests = recordRequests();
    const { user } = renderCalendar(setup);
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    moves.focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowRight}{Escape}");
    await waitFor(() => expect(liveRegion()).toHaveTextContent("Moving cancelled."));
    expect(cellOf(chip(MOVES))).toBe("cell:2026-10-16:6");
    expect(document.querySelector("[data-over]")).toBeNull();
    expect(requests.some((request) => request.method === "PATCH")).toBe(false);
  });

  it("puts the post back and says why when saving fails", async () => {
    const setup = calendarSetup();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = renderCalendar(setup, CALENDAR, [
      http.patch(`*${routes["scheduledPosts.reschedule"].path}`, async () => {
        await held;
        return HttpResponse.json({ error: { code: "internal", message: "Boom" } }, { status: 500 });
      }),
    ]);
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    moves.focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowDown}");
    await user.keyboard(" ");

    // Optimistic: the post shows at 09:30 while the move is saving.
    await waitFor(() => expect(cellOf(chip(MOVES))).toBe("cell:2026-10-16:7"));
    release();
    expect(await screen.findByText("Couldn't move the post")).toBeInTheDocument();
    await waitFor(() => expect(cellOf(chip(MOVES))).toBe("cell:2026-10-16:6"));
  });

  it("refetches and explains when the post changed elsewhere", async () => {
    const setup = calendarSetup();
    const { user } = renderCalendar(setup, CALENDAR, [
      http.patch(`*${routes["scheduledPosts.reschedule"].path}`, () => {
        // Someone else moved it to Saturday first.
        const post = setup.db.posts.find((entry) => entry.id === setup.posts.moves.id);
        if (post) {
          post.scheduledAt = "2026-10-17T10:00:00.000Z";
          post.updatedAt = "2026-10-14T07:59:00.000Z";
        }
        return HttpResponse.json(
          { error: { code: "conflict", message: "The post changed since you loaded it." } },
          { status: 409 },
        );
      }),
    ]);
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    moves.focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowLeft}");
    await user.keyboard(" ");

    expect(
      await screen.findByText(
        "This post changed somewhere else. The calendar now shows the latest times.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(cellOf(chip(MOVES))).toBe("cell:2026-10-17:10"));
  });

  it("does not drop into the past", async () => {
    const setup = calendarSetup();
    const requests = recordRequests();
    const { user } = renderCalendar(setup);
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    moves.focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    expect(
      within(document.querySelector("[data-over]") as HTMLElement).getByText("Too soon"),
    ).toBeInTheDocument();
    await user.keyboard(" ");
    expect(await screen.findByText("Pick a later time")).toBeInTheDocument();
    expect(cellOf(chip(MOVES))).toBe("cell:2026-10-16:6");
    expect(requests.some((request) => request.method === "PATCH")).toBe(false);
  });

  it("moves a post when another tab or the scheduler changes it", async () => {
    const setup = calendarSetup();
    renderCalendar(setup);
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    expect(cellOf(moves)).toBe("cell:2026-10-16:6");

    updatePost(setup.db, setup.posts.moves.id, (post) => {
      post.scheduledAt = "2026-10-18T17:00:00.000Z";
      post.status = "publishing";
    });
    await waitFor(() => expect(cellOf(chip(MOVES))).toBe("cell:2026-10-18:24"));
    expect(within(chip(MOVES)).getByText("Publishing")).toBeInTheDocument();
    expect(chip(MOVES)).not.toHaveAttribute("aria-roledescription");
  });
});

/** A promise the test resolves when it wants a mocked response to go out. */
function gate() {
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

// Every order in which the save, a live event and a refetch can land after a keyboard move. The
// chip re-mounts or re-renders at each step; focus must end on it in its new cell every time.
const FOCUS_ORDERS = [
  "save, then the live event",
  "live event, then the save",
  "save, then a slow refetch",
  "a refetch started before the save lands after it",
  "a refetch started before the save lands before it",
] as const;

describe("focus after a keyboard move", () => {
  it.each(FOCUS_ORDERS)("returns to the post: %s", async (order) => {
    const setup = calendarSetup();
    const { db } = setup;
    const id = setup.posts.moves.id;
    const save = gate();
    const refetch = gate();
    let calendarRequests = 0;
    let saveRequested = false;
    const requests = recordRequests();
    const { user } = renderCalendar(setup, CALENDAR, [
      http.patch(`*${routes["scheduledPosts.reschedule"].path}`, async ({ request }) => {
        const body = (await request.json()) as { scheduledAt: string };
        saveRequested = true;
        await save.opened;
        const post = db.posts.find((entry) => entry.id === id);
        if (!post) return HttpResponse.json({}, { status: 404 });
        post.scheduledAt = body.scheduledAt;
        post.updatedAt = "2026-10-14T08:00:05.000Z";
        return HttpResponse.json({ ...post });
      }),
      // The first load answers at once; later ones wait for the test, then read the db.
      http.get(`*${routes["calendar.get"].path}`, async () => {
        calendarRequests += 1;
        if (calendarRequests > 1) await refetch.opened;
        return undefined;
      }),
    ]);
    const liveEvent = () => {
      const post = db.posts.find((entry) => entry.id === id);
      if (post) publish(db, { type: "post.updated", payload: { post: { ...post } } });
    };
    // `resync` refetches every query, like a reconnect would.
    const startRefetch = () => publish(db, { type: "resync", payload: {} });
    const movedChip = () => document.querySelector<HTMLElement>(`[data-post-chip="${id}"]`);
    const saved = () => waitFor(() => expect(movedChip()).not.toHaveAttribute("aria-busy"));

    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    moves.focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowLeft}");
    await user.keyboard(" ");
    await waitFor(() => expect(saveRequested).toBe(true));

    switch (order) {
      case "save, then the live event":
        save.open();
        await saved();
        liveEvent();
        break;
      case "live event, then the save": {
        const post = db.posts.find((entry) => entry.id === id);
        if (post) {
          post.scheduledAt = "2026-10-15T09:00:00.000Z";
          post.updatedAt = "2026-10-14T08:00:04.000Z";
        }
        liveEvent();
        save.open();
        await saved();
        break;
      }
      case "save, then a slow refetch":
        save.open();
        await saved();
        startRefetch();
        await waitFor(() => expect(calendarRequests).toBeGreaterThan(1));
        refetch.open();
        break;
      case "a refetch started before the save lands after it":
        startRefetch();
        await waitFor(() => expect(calendarRequests).toBeGreaterThan(1));
        save.open();
        await saved();
        refetch.open();
        break;
      case "a refetch started before the save lands before it":
        startRefetch();
        await waitFor(() => expect(calendarRequests).toBeGreaterThan(1));
        // The refetch still reads the old time: the post jumps back, then forward with the save.
        refetch.open();
        await waitFor(() =>
          expect(requests.filter((request) => request.path === "/api/calendar").length).toBe(2),
        );
        save.open();
        await saved();
        break;
    }

    await waitFor(
      () => {
        expect(cellOf(movedChip() as HTMLElement)).toBe("cell:2026-10-15:8");
        expect(movedChip()).not.toHaveAttribute("aria-busy");
        expect(document.activeElement).toBe(movedChip());
      },
      { timeout: 10_000 },
    );
  });
});

describe("focus after a keyboard move, later", () => {
  async function keyboardMove(setup: Setup) {
    const id = setup.posts.moves.id;
    const view = renderCalendar(setup);
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    moves.focus();
    await view.user.keyboard(" ");
    await view.user.keyboard("{ArrowDown}{ArrowDown}{ArrowLeft}");
    await view.user.keyboard(" ");
    const movedChip = () => document.querySelector<HTMLElement>(`[data-post-chip="${id}"]`);
    await waitFor(() => {
      expect(cellOf(movedChip() as HTMLElement)).toBe("cell:2026-10-15:8");
      expect(movedChip()).not.toHaveAttribute("aria-busy");
      expect(document.activeElement).toBe(movedChip());
    });
    return { ...view, movedChip };
  }

  it("follows the post when a live event moves it again after the save", async () => {
    const setup = calendarSetup();
    const { movedChip } = await keyboardMove(setup);
    // The chip re-mounts in another cell, after its save settled.
    updatePost(setup.db, setup.posts.moves.id, (post) => {
      post.scheduledAt = "2026-10-17T10:00:00.000Z";
    });
    await waitFor(() => {
      expect(cellOf(movedChip() as HTMLElement)).toBe("cell:2026-10-17:10");
      expect(document.activeElement).toBe(movedChip());
    });
  });

  it("leaves focus alone once the user tabs away", async () => {
    const setup = calendarSetup();
    const { user, movedChip } = await keyboardMove(setup);
    await user.tab();
    const elsewhere = document.activeElement;
    expect(elsewhere).not.toBe(movedChip());
    updatePost(setup.db, setup.posts.moves.id, (post) => {
      post.scheduledAt = "2026-10-17T10:00:00.000Z";
    });
    await waitFor(() => expect(cellOf(movedChip() as HTMLElement)).toBe("cell:2026-10-17:10"));
    expect(document.activeElement).not.toBe(movedChip());
  });
});

describe("open slots", () => {
  it("schedules an approved video into an open slot", async () => {
    const setup = calendarSetup();
    const requests = recordRequests();
    const { user } = renderCalendar(setup);
    const slot = await screen.findByRole("button", {
      name: "Open slot, Thursday 15 October at 18:00: Error handling on @rustin60 (Instagram). Schedule an approved video.",
    });
    await user.click(slot);

    const dialog = await screen.findByRole("dialog", { name: "Fill this slot" });
    expect(dialog).toHaveTextContent(
      "Error handling on @rustin60 (Instagram), Thursday 15 October, 18:00.",
    );
    await user.click(await within(dialog).findByRole("radio", { name: /Result is just an enum/ }));
    await user.click(within(dialog).getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(
      requests.find(
        (request) => request.method === "POST" && request.path === "/api/scheduled-posts",
      )?.body,
    ).toEqual({
      itemId: setup.items.result.id,
      channelId: setup.channels.instagram.id,
      scheduledAt: "2026-10-15T17:00:00.000Z",
    });
    const scheduled = await screen.findByRole("button", { name: /^Result is just an enum/ });
    expect(cellOf(scheduled)).toBe("cell:2026-10-15:24");
    expect(
      screen.queryByRole("button", { name: /^Open slot, Thursday 15 October at 18:00/ }),
    ).toBeNull();
    expect(await screen.findByText("Scheduled “Result is just an enum”")).toBeInTheDocument();
  });

  it("leaves out approved posts whose format the slot's channel does not publish", async () => {
    const setup = calendarSetup();
    const { db, channels, items, series } = setup;
    items.result.format = "image";
    db.seriesChannels
      .find((entry) => entry.seriesId === series.errors.id)
      ?.channels.push({ channelId: channels.threads.id, enabled: true });
    const { user } = renderCalendar(setup);

    await user.click(
      await screen.findByRole("button", {
        name: /^Open slot, Thursday 15 October at 18:00: Error handling on Rust threads \(Threads\)/,
      }),
    );
    const threadsDialog = await screen.findByRole("dialog", { name: "Fill this slot" });
    expect(
      await within(threadsDialog).findByText(
        "Threads doesn't publish the formats of the approved posts of Error handling.",
      ),
    ).toBeInTheDocument();
    expect(within(threadsDialog).queryByRole("radio")).toBeNull();
    await user.click(within(threadsDialog).getByRole("button", { name: "Cancel" }));

    await user.click(
      await screen.findByRole("button", {
        name: /^Open slot, Thursday 15 October at 18:00: Error handling on @rustin60 \(Instagram\)/,
      }),
    );
    const instagramDialog = await screen.findByRole("dialog", { name: "Fill this slot" });
    const choice = await within(instagramDialog).findByRole("radio", {
      name: /Result is just an enum/,
    });
    expect(
      within(choice.closest("label") as HTMLElement).getByRole("img", { name: "Photo" }),
    ).toBeInTheDocument();
  });
});

describe("calendar month view", () => {
  it("shows three posts a day, then +n more, which opens that week", async () => {
    const setup = calendarSetup();
    const { channels, items, db } = setup;
    // Saturday has no cadence slots: four posts and nothing else.
    for (const [hour, channel] of [
      [8, channels.threads],
      [9, channels.threads],
      [10, channels.instagram],
      [11, channels.instagram],
    ] as const) {
      db.posts.push(
        mockPost({
          item: hour === 8 ? items.moves : items.result,
          channel,
          scheduledAt: `2026-10-24T${String(hour).padStart(2, "0")}:00:00.000Z`,
          status: "planned",
        }),
      );
    }
    const { user } = renderCalendar(setup, `${CALENDAR}?view=month&date=2026-10-20`);

    expect(await screen.findByRole("heading", { name: "October 2026" })).toBeInTheDocument();
    const day = await waitFor(() => {
      const cell = document.querySelector<HTMLElement>('[data-cell="day:2026-10-24"]');
      expect(cell?.querySelectorAll("[data-post-chip]")).toHaveLength(3);
      return cell as HTMLElement;
    });
    const more = within(day).getByRole("button", {
      name: "1 more on Saturday 24 October. Show the week.",
    });
    expect(more).toHaveTextContent("+1 more");

    await user.click(more);
    expect(await screen.findByRole("heading", { name: "19 – 25 Oct 2026" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Week" })).toHaveAttribute("aria-checked", "true");
    await waitFor(() =>
      expect(
        document.querySelectorAll('[data-cell^="cell:2026-10-24"] [data-post-chip]'),
      ).toHaveLength(4),
    );
  });

  it("moves a post by a week with the keyboard and keeps its time", async () => {
    const setup = calendarSetup();
    const requests = recordRequests();
    const { user } = renderCalendar(setup, `${CALENDAR}?view=month`);
    const moves = await screen.findByRole("button", { name: new RegExp(`^${MOVES}`) });
    expect(cellOf(moves)).toBe("day:2026-10-16");
    moves.focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowDown}");
    await user.keyboard(" ");
    await waitFor(() => expect(cellOf(chip(MOVES))).toBe("day:2026-10-23"));
    await waitFor(() =>
      expect(requests.find((request) => request.method === "PATCH")?.body).toMatchObject({
        scheduledAt: "2026-10-23T08:00:00.000Z",
      }),
    );
  });
});

describe("period summary", () => {
  it("keeps the last period's figures, dimmed, while the next one loads", () => {
    // One open slot: the figures read "Open slots 1".
    const data = {
      posts: [],
      slots: [{ at: "2030-01-01T09:00:00.000Z", postId: null }],
    } as unknown as CalendarResponse;
    render(
      <PeriodSummary title="This week" data={data} pending earliestMs={0} zone="Asia/Colombo" />,
    );
    const card = screen.getByRole("region", { name: "This week" });
    expect(card).toHaveAttribute("aria-busy", "true");
    const figures = within(card).getByRole("definition");
    expect(figures).toHaveTextContent("1");
    expect(figures.closest("dl")).toHaveClass("opacity-60");
  });
});
