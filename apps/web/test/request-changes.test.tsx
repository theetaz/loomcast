import { type ContentProgress, completeSteps, progressStage, routes } from "@loomcast/contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { landingPlace, useChangesRequestedToast } from "@/features/content-item/landing";
import {
  RequestChangesDialog,
  type RequestChangesTarget,
} from "@/features/content-item/RequestChangesDialog";
import { progressKeys } from "@/features/production/queries";
import { ApiError } from "@/lib/api";
import { createQueryClient } from "@/lib/query-client";
import { createMockDb } from "@/mocks/db";
import { createHandlers } from "@/mocks/handlers";
import { server } from "./support/server";

const WORKSPACE = "00000000-0000-4000-8000-000000000001";
const ITEM = "00000000-0000-4000-8000-0000000000c1";
const at = "2026-11-24T10:00:00.000Z";

const item: RequestChangesTarget["item"] = {
  id: ITEM,
  title: "Toast really does land butter-side down",
  versionNo: 2,
  workspaceId: WORKSPACE,
};

function reportedProgress(): ContentProgress {
  const steps = completeSteps([
    {
      key: "idea",
      status: "done",
      skill: null,
      tool: null,
      startedAt: null,
      finishedAt: null,
      note: null,
      error: null,
    },
  ]);
  return {
    itemId: ITEM,
    workspaceId: WORKSPACE,
    title: item.title,
    itemState: "review",
    source: "content-machine",
    path: "brands/unfolded/content/toast",
    style: null,
    steps,
    checks: [],
    previewAssetId: null,
    revision: 1,
    inferred: false,
    ...progressStage(steps),
    changesRequested: null,
    reportedAt: at,
    updatedAt: at,
  };
}

interface HarnessProps {
  atMs?: RequestChangesTarget["atMs"];
  pending?: boolean;
  error?: unknown;
  onSubmit?: (comment: string, enqueueRevision: boolean) => void;
}

/** A trigger button and the dialog, as a list row or the video page would have them. */
function Harness({ atMs, pending = false, error = null, onSubmit = () => {} }: HarnessProps) {
  const [target, setTarget] = useState<RequestChangesTarget | null>(null);
  return (
    <>
      <button type="button" onClick={() => setTarget({ item, atMs })}>
        Request changes to {item.title}
      </button>
      <RequestChangesDialog
        target={target}
        pending={pending}
        error={error}
        onSubmit={onSubmit}
        onCancel={() => setTarget(null)}
      />
    </>
  );
}

function setup(props: HarnessProps = {}, options: { progress?: ContentProgress[] } = {}) {
  const db = createMockDb({ signedIn: true, progress: options.progress ?? [] });
  server.use(...createHandlers(db));
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });
  const wrap = (node: ReactNode) => (
    <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
  );
  const view = render(wrap(<Harness {...props} />));
  const user = userEvent.setup();
  return {
    ...view,
    user,
    rerender: (next: HarnessProps) => view.rerender(wrap(<Harness {...props} {...next} />)),
  };
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.getByRole("button", { name: `Request changes to ${item.title}` });
  await user.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "Request changes" });
  return { trigger, dialog };
}

const field = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "What should change?" });
const box = () =>
  screen.getByRole("checkbox", { name: "Also ask the studio agent to rewrite the script now" });

describe("request changes dialog", () => {
  it("names the video and version and starts in the field", async () => {
    const { user } = setup();
    const { dialog } = await open(user);
    expect(dialog).toHaveAccessibleDescription(`${item.title} · v2`);
    expect(field()).toHaveFocus();
  });

  it("refuses an empty note, says so and keeps focus in the field", async () => {
    const onSubmit = vi.fn();
    const { user } = setup({ onSubmit });
    await open(user);
    await user.type(field(), "   ");
    await user.click(screen.getByRole("button", { name: "Request changes" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Say what should change.");
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field()).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(field(), "Open on the toast");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sends with ⌘Enter and Ctrl+Enter, the note trimmed", async () => {
    const onSubmit = vi.fn();
    const { user } = setup({ onSubmit });
    await open(user);
    await waitFor(() => expect(box()).toBeEnabled());
    await user.type(field(), "  The hook runs long.  ");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onSubmit).toHaveBeenLastCalledWith("The hook runs long.", true);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("asks the studio agent by default for a video made in Loomcast", async () => {
    const { user } = setup();
    await open(user);
    await waitFor(() => expect(box()).toBeEnabled());
    expect(box()).toBeChecked();
    expect(screen.getByRole("note")).toHaveTextContent("Goes back to Script in the Library.");
  });

  it("leaves the box off for a reported video and names its producer", async () => {
    const onSubmit = vi.fn();
    const { user } = setup({ onSubmit }, { progress: [reportedProgress()] });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(`*${routes["progress.get"].path}`, async () => {
        await gate;
        return HttpResponse.json(reportedProgress());
      }),
    );
    await open(user);
    // Disabled while the progress loads, so its default does not flip under the cursor.
    expect(box()).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(/^Goes back to Script\.$/);
    release();
    await waitFor(() => expect(box()).toBeEnabled());
    expect(box()).not.toBeChecked();
    expect(screen.getByRole("note")).toHaveTextContent(
      "Goes back to Script. Made by content-machine. It shows under Script on the Production board with your note until content-machine reports again.",
    );

    await user.type(field(), "Tighter cut");
    await user.click(screen.getByRole("button", { name: "Request changes" }));
    expect(onSubmit).toHaveBeenLastCalledWith("Tighter cut", false);
    await user.click(box());
    await user.click(screen.getByRole("button", { name: "Request changes" }));
    expect(onSubmit).toHaveBeenLastCalledWith("Tighter cut", true);
  });

  it("inserts the player's time at the caret", async () => {
    let now = 12_400;
    const { user } = setup({ atMs: () => now });
    await open(user);
    await user.type(field(), "Hook runs long");
    act(() => field().setSelectionRange(0, 0));
    await user.click(screen.getByRole("button", { name: "Add 0:12" }));
    expect(field()).toHaveValue("[0:12] Hook runs long");
    await waitFor(() => expect(field()).toHaveFocus());
    expect(field().selectionStart).toBe("[0:12] ".length);

    // A function is read again at the click.
    now = 47_000;
    act(() => field().setSelectionRange(field().value.length, field().value.length));
    await user.click(screen.getByRole("button", { name: /^Add / }));
    expect(field()).toHaveValue("[0:12] Hook runs long[0:47] ");
  });

  it("offers no time without a player", async () => {
    const { user } = setup();
    await open(user);
    expect(screen.queryByRole("button", { name: /^Add / })).not.toBeInTheDocument();
  });

  it("explains a 409 and other errors above the buttons", async () => {
    const { user, rerender } = setup({
      error: new ApiError(409, "conflict", "A newer version arrived."),
    });
    await open(user);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The video changed since you opened it. Close this and look at the latest version.",
    );
    rerender({ error: new ApiError(500, "internal", "boom") });
    expect(screen.getByRole("alert")).toHaveTextContent(/Loomcast had a problem/);
  });

  it("cannot be dismissed while sending, and says so", async () => {
    const { user } = setup({ pending: true });
    await open(user);
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Request changes" })).toBeInTheDocument();
  });

  it("closes with Esc or Cancel and gives focus back to what opened it", async () => {
    const { user } = setup();
    const { trigger } = await open(user);
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Request changes" })).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();

    await open(user);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Request changes" })).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });

  it("shows a counter near the limit", async () => {
    const { user } = setup();
    await open(user);
    expect(screen.queryByText(/\/ 5,000/)).not.toBeInTheDocument();
    act(() => {
      // Typing 4,000 characters one by one is slow; paste them.
      field().focus();
    });
    await user.paste("x".repeat(4_000));
    expect(screen.getByText("4,000 / 5,000")).toBeInTheDocument();
  });
});

describe("after changes are requested", () => {
  it("lands a reported video on Production and any other on Videos filtered to Script", () => {
    expect(landingPlace(item, reportedProgress())).toEqual({
      label: "Script",
      to: "/w/$workspace/production",
      search: { focus: ITEM },
    });
    expect(landingPlace(item, null)).toEqual({
      label: "Script",
      to: "/w/$workspace/library",
      search: { states: "script", focus: ITEM },
    });
  });

  /** A page in a workspace that shows the toast, the way the review list or the video page would. */
  function renderToast(progress: ContentProgress | null | undefined) {
    const queryClient = createQueryClient();
    if (progress !== undefined) queryClient.setQueryData(progressKeys.item(ITEM), progress);
    const root = createRootRoute({ component: Outlet });
    const page = createRoute({
      getParentRoute: () => root,
      path: "/w/$workspace/review",
      component: function Page() {
        const show = useChangesRequestedToast();
        return (
          <button type="button" onClick={() => show(item)}>
            Send
          </button>
        );
      },
    });
    const elsewhere = createRoute({ getParentRoute: () => root, path: "$", component: () => null });
    const router = createRouter({
      routeTree: root.addChildren([page, elsewhere]),
      history: createMemoryHistory({ initialEntries: ["/w/unfolded/review"] }),
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    return { router, user: userEvent.setup() };
  }

  afterEach(() => vi.restoreAllMocks());

  /**
   * Shows the toast and follows its action. The toast is read from sonner's call rather than its
   * DOM: the toaster's timers and swipe handling make clicking it in jsdom unreliable.
   */
  async function sendAndShow(
    router: ReturnType<typeof renderToast>["router"],
    user: ReturnType<typeof userEvent.setup>,
  ) {
    const success = vi.spyOn(toast, "success");
    const button = await screen.findByRole("button", { name: "Send" });
    await waitFor(() => expect(router.state.status).toBe("idle"));
    await user.click(button);
    expect(success).toHaveBeenCalledTimes(1);
    const [title, options] = success.mock.calls[0] ?? [];
    expect(title).toBe("Changes requested");
    expect(options?.description).toBe(`${item.title} is back in Script.`);
    const action = options?.action as { label: string; onClick: (event: unknown) => void };
    expect(action.label).toBe("Show on board");
    act(() => action.onClick({}));
  }

  it("says the video is back in Script and shows it on the Production board", async () => {
    const { router, user } = renderToast(reportedProgress());
    await sendAndShow(router, user);
    await waitFor(() =>
      expect(router.state.location.href).toBe(`/w/unfolded/production?focus=${ITEM}`),
    );
  });

  it("shows a video made in Loomcast on Videos filtered to Script", async () => {
    const { router, user } = renderToast(null);
    await sendAndShow(router, user);
    await waitFor(() => expect(router.state.location.pathname).toBe("/w/unfolded/library"));
    expect(router.state.location.search).toEqual({ states: "script", focus: ITEM });
  });
});
