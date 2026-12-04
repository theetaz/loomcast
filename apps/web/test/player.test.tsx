import { type AssetDetail, routes } from "@loomcast/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { createRef, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { playerKeyAction } from "@/features/player/keys";
import {
  type PlayerMarker,
  ReelPlayer,
  type ReelPlayerHandle,
  type ReelPlayerProps,
} from "@/features/player/ReelPlayer";
import { formatPlayerTime, playerValueText } from "@/features/player/time";
import { mockAsset } from "@/mocks/content-item";
import { mockId } from "@/mocks/db";
import { server } from "./support/server";

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

/** Serves `assets` and their links; `notReady` ids answer 409, `broken` ids 500. */
function serveAssets(
  assets: AssetDetail[],
  options: { notReady?: string[]; broken?: string[] } = {},
) {
  server.use(
    http.get(path("assets.get"), ({ params }) => {
      const asset = assets.find((entry) => entry.id === params.id);
      return asset ? HttpResponse.json(asset) : new HttpResponse(null, { status: 404 });
    }),
    http.get(path("assets.url"), ({ params }) => {
      const id = String(params.id);
      if (options.notReady?.includes(id)) {
        return HttpResponse.json(
          { error: { code: "not_ready", message: "The file is still being processed." } },
          { status: 409 },
        );
      }
      if (options.broken?.includes(id)) {
        return HttpResponse.json(
          { error: { code: "internal", message: "Storage is down." } },
          { status: 500 },
        );
      }
      return HttpResponse.json({
        url: `https://media.test/${id}.mp4`,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
    }),
  );
}

const owner = { workspaceId: mockId(), itemId: mockId() };

function renderAsset() {
  return mockAsset({ ...owner, kind: "render", durationMs: 58_000 });
}

function withQueries(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

async function renderPlayer(props: Partial<ReelPlayerProps> = {}) {
  const asset = renderAsset();
  serveAssets([asset]);
  const ref = createRef<ReelPlayerHandle>();
  const user = userEvent.setup();
  const view = render(
    withQueries(
      <ReelPlayer ref={ref} assetId={asset.id} title="Toast lands" fps={30} {...props} />,
    ),
  );
  const video = screen.getByLabelText("Toast lands") as HTMLVideoElement;
  await waitFor(() => expect(video.getAttribute("src")).toContain(asset.id));
  await waitFor(() => expect(screen.getByRole("button", { name: "Play" })).toBeEnabled());
  // The length comes from the asset until the element reads its own.
  await waitFor(() =>
    expect(screen.getByRole("slider", { name: "Seek" })).toHaveAttribute("aria-valuemax", "58"),
  );
  return { ...view, user, video, handle: () => ref.current as ReelPlayerHandle, asset };
}

/** Moves the fake clock of the element and tells the player, as a browser would. */
function advance(video: HTMLVideoElement, ms: number) {
  act(() => {
    video.currentTime = ms / 1000;
    video.dispatchEvent(new Event("timeupdate"));
  });
}

describe("ReelPlayer", () => {
  it("shows the frame with its poster and no native controls", async () => {
    const asset = renderAsset();
    const poster = mockAsset({ ...owner, kind: "poster" });
    serveAssets([asset, poster]);
    render(withQueries(<ReelPlayer assetId={asset.id} posterAssetId={poster.id} title="Toast" />));
    const video = screen.getByLabelText("Toast") as HTMLVideoElement;
    await waitFor(() => expect(video.getAttribute("poster")).toContain(poster.id));
    expect(video).not.toHaveAttribute("controls");
    expect(video).not.toHaveAttribute("autoplay");
    expect(video).toHaveAttribute("playsinline");
    expect(video).toHaveAttribute("preload", "metadata");
    expect(video).toHaveAttribute("aria-keyshortcuts", ", .");
  });

  it("plays a range from its start and pauses on its last frame", async () => {
    const { video, handle } = await renderPlayer();
    act(() => handle().playRange(3000, 7000));
    expect(video.currentTime).toBe(3);
    expect(video.paused).toBe(false);
    advance(video, 5000);
    expect(video.paused).toBe(false);
    advance(video, 6990);
    expect(video.paused).toBe(true);
    expect(video.currentTime * 1000).toBeCloseTo(7000 - 1000 / 30, 3);
    // Play again restarts the range.
    act(() => handle().play());
    expect(video.currentTime).toBe(3);
    expect(video.paused).toBe(false);
  });

  it("loops a range back to its start", async () => {
    const { video, handle } = await renderPlayer();
    act(() => handle().playRange(1000, 2000, { loop: true }));
    advance(video, 1990);
    expect(video.paused).toBe(false);
    expect(video.currentTime).toBe(1);
    expect(screen.getByRole("button", { name: "Loop the range" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("ends the range on a seek outside it, or when cleared", async () => {
    const { video, handle } = await renderPlayer();
    act(() => handle().playRange(1000, 2000));
    act(() => handle().seek(1500));
    advance(video, 1990);
    expect(video.paused).toBe(true);

    act(() => handle().playRange(1000, 2000));
    act(() => handle().seek(10_000));
    expect(video.currentTime).toBe(10);
    advance(video, 12_000);
    expect(video.paused).toBe(false);

    act(() => handle().playRange(1000, 2000));
    act(() => handle().clearRange());
    advance(video, 2500);
    expect(video.paused).toBe(false);
  });

  it("publishes the time to subscribers", async () => {
    const { video, handle } = await renderPlayer();
    const times: number[] = [];
    const unsubscribe = handle().subscribe((ms) => times.push(ms));
    act(() => handle().seek(4200));
    advance(video, 4500);
    unsubscribe();
    advance(video, 5000);
    expect(times).toEqual([4200, 4500]);
    expect(handle().currentMs()).toBe(5000);
  });

  it("drives playback from the keys and ignores them with a modifier", async () => {
    const markers: PlayerMarker[] = [
      { id: "a", startMs: 0, endMs: 3000, label: "Hook" },
      { id: "b", startMs: 3000, endMs: 8000, label: "Setup" },
      { id: "c", startMs: 8000, endMs: 12_000, label: "Payoff" },
    ];
    const { video, user } = await renderPlayer({ markers });
    video.focus();

    await user.keyboard(" ");
    expect(video.paused).toBe(false);
    await user.keyboard("k");
    expect(video.paused).toBe(true);
    await user.keyboard("{Meta>} {/Meta}");
    await user.keyboard("{Control>}k{/Control}");
    expect(video.paused).toBe(true);

    await user.keyboard("{ArrowRight}");
    expect(video.currentTime).toBe(1);
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(video.currentTime).toBe(6);
    await user.keyboard("{ArrowLeft}");
    expect(video.currentTime).toBe(5);

    await user.keyboard(".");
    expect(video.currentTime * 1000).toBeCloseTo(5000 + 1000 / 30, 3);
    await user.keyboard(",");
    await user.keyboard(",");
    expect(video.currentTime * 1000).toBeCloseTo(5000 - 1000 / 30, 3);
    video.play();
    await user.keyboard(".");
    expect(video.paused).toBe(true);

    advance(video, 5000);
    await user.keyboard("]");
    expect(video.currentTime).toBe(8);
    await user.keyboard("[[");
    expect(video.currentTime).toBe(3);
    await user.keyboard("[[");
    expect(video.currentTime).toBe(0);
    await user.keyboard("{Alt>}]{/Alt}");
    expect(video.currentTime).toBe(0);

    expect(video.muted).toBe(false);
    await user.keyboard("m");
    expect(video.muted).toBe(true);
    expect(screen.getByRole("button", { name: "Unmute" })).toBeInTheDocument();
    await user.keyboard("{Control>}m{/Control}");
    expect(video.muted).toBe(true);

    expect(video.loop).toBe(false);
    await user.keyboard("l");
    expect(video.loop).toBe(true);
  });

  it("marks the scrubber with ticks and reads the time", async () => {
    const markers: PlayerMarker[] = [
      { id: "a", startMs: 0, endMs: 3000, label: "Hook" },
      { id: "b", startMs: 3000, endMs: 8000, label: "Setup" },
    ];
    const { video, container, user } = await renderPlayer({ markers });
    const slider = screen.getByRole("slider", { name: "Seek" });
    expect(slider).toHaveAttribute("aria-valuetext", "0:00 of 0:58");
    advance(video, 12_400);
    expect(slider).toHaveAttribute("aria-valuetext", "0:12 of 0:58");
    expect(slider).toHaveAttribute("aria-valuenow", "12");
    expect(slider).toHaveAttribute("aria-valuemax", "58");
    expect(container.querySelectorAll("[data-marker]")).toHaveLength(2);
    expect(screen.getByText("0:12")).toBeInTheDocument();

    slider.focus();
    await user.keyboard("{ArrowRight}");
    expect(video.currentTime).toBeCloseTo(13.4, 5);
    await user.keyboard("{Home}");
    expect(video.currentTime).toBe(0);
  });

  it("plays one video at a time", async () => {
    const first = renderAsset();
    const second = renderAsset();
    serveAssets([first, second]);
    render(
      withQueries(
        <>
          <ReelPlayer assetId={first.id} title="First" />
          <ReelPlayer assetId={second.id} title="Second" />
        </>,
      ),
    );
    const a = screen.getByLabelText("First") as HTMLVideoElement;
    const b = screen.getByLabelText("Second") as HTMLVideoElement;
    await waitFor(() => expect(b.getAttribute("src")).toContain(second.id));
    act(() => void a.play());
    expect(a.paused).toBe(false);
    act(() => void b.play());
    expect(b.paused).toBe(false);
    expect(a.paused).toBe(true);
  });

  it("starts on its own only when asked", async () => {
    const asset = renderAsset();
    serveAssets([asset]);
    render(withQueries(<ReelPlayer assetId={asset.id} title="Auto" autoPlay />));
    const video = screen.getByLabelText("Auto") as HTMLVideoElement;
    await waitFor(() => expect(video.paused).toBe(false));
  });

  it("says when the video is still being processed", async () => {
    const asset = renderAsset();
    serveAssets([asset], { notReady: [asset.id] });
    render(withQueries(<ReelPlayer assetId={asset.id} title="Busy" />));
    expect(await screen.findByText("The video is still being processed.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a load error with Try again", async () => {
    const asset = renderAsset();
    serveAssets([asset], { broken: [asset.id] });
    const user = userEvent.setup();
    render(withQueries(<ReelPlayer assetId={asset.id} title="Broken" />));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The video couldn't be loaded.");
    serveAssets([asset]);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    const video = screen.getByLabelText("Broken");
    await waitFor(() => expect(video.getAttribute("src")).toContain(asset.id));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a file the element can't play", async () => {
    const { video } = await renderPlayer();
    fireEvent.error(video);
    expect(await screen.findByRole("alert")).toHaveTextContent("The video couldn't be loaded.");
    expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
  });

  it("plays and pauses from the picture in compact mode", async () => {
    const asset = renderAsset();
    serveAssets([asset]);
    const user = userEvent.setup();
    render(withQueries(<ReelPlayer assetId={asset.id} title="Card" controls="compact" />));
    const video = screen.getByLabelText("Card") as HTMLVideoElement;
    const play = screen.getByRole("button", { name: "Play Card" });
    await waitFor(() => expect(play).toBeEnabled());
    await user.click(play);
    expect(video.paused).toBe(false);
    await user.click(screen.getByRole("button", { name: "Pause Card" }));
    expect(video.paused).toBe(true);
    await user.click(screen.getByRole("button", { name: "Mute" }));
    expect(video.muted).toBe(true);
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  });
});

describe("player keys and time", () => {
  it("maps keys to actions and ignores modifiers", () => {
    const key = (k: string, extra: Partial<KeyboardEvent> = {}) =>
      playerKeyAction({
        key: k,
        shiftKey: false,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        ...extra,
      });
    expect(key(" ")).toEqual({ type: "toggle" });
    expect(key("ArrowLeft", { shiftKey: true })).toEqual({ type: "seekBy", ms: -5000 });
    expect(key("[")).toEqual({ type: "marker", direction: -1 });
    expect(key("f")).toEqual({ type: "fullscreen" });
    expect(key("k", { metaKey: true })).toBeNull();
    expect(key("m", { shiftKey: true })).toBeNull();
    expect(key("x")).toBeNull();
  });

  it("formats times like a player", () => {
    expect(formatPlayerTime(12_999)).toBe("0:12");
    expect(formatPlayerTime(3_725_000)).toBe("1:02:05");
    expect(formatPlayerTime(Number.NaN)).toBe("0:00");
    expect(playerValueText(12_000, 58_000)).toBe("0:12 of 0:58");
  });
});

describe("reel player first frame", () => {
  it("draws the full-screen button with the first frame, not a frame later", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
    try {
      // Only the first render: no effect has run, as before the browser's first paint.
      const html = renderToStaticMarkup(
        withQueries(<ReelPlayer assetId={mockId()} title="Toast lands" fps={30} />),
      );
      expect(html).toContain('aria-label="Full screen"');
    } finally {
      Reflect.deleteProperty(document, "fullscreenEnabled");
    }
  });
});
