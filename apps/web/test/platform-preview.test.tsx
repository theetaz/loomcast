import { type Channel, routes } from "@loomcast/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";
import { PreviewPlayer } from "@/features/player/PreviewPlayer";
import { PREVIEW_PLATFORM_KEY } from "@/features/player/PreviewSwitcher";
import { mockChannel } from "@/mocks/calendar";
import { mockAsset } from "@/mocks/content-item";
import { mockId } from "@/mocks/db";
import { server } from "./support/server";

const path = (name: keyof typeof routes) => `*${routes[name].path}`;
const workspace = { id: mockId(), name: "Kitchen Physics" };
const render_ = mockAsset({
  workspaceId: workspace.id,
  itemId: mockId(),
  kind: "render",
  durationMs: 58_000,
});

function channel(overrides: Partial<Channel> & Pick<Channel, "platform">): Channel {
  return mockChannel({ workspaceId: workspace.id, displayName: "Kitchen Physics", ...overrides });
}

function serve(channels: Channel[]) {
  server.use(
    http.get(path("assets.get"), () => HttpResponse.json(render_)),
    http.get(path("assets.url"), () =>
      HttpResponse.json({
        url: `https://media.test/${render_.id}.mp4`,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    ),
    http.get(path("channels.list"), () => HttpResponse.json({ items: channels })),
  );
}

function renderPreview(channels: Channel[] = []) {
  serve(channels);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  const view = render(
    <QueryClientProvider client={client}>
      <PreviewPlayer
        assetId={render_.id}
        title="Toast lands"
        workspace={workspace}
        caption="Why does toast land butter-side down?"
        scheduled={["instagram"]}
      />
    </QueryClientProvider>,
  );
  return { ...view, user };
}

async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("combobox", { name: "Platform preview" }));
  await user.click(await screen.findByRole("option", { name }));
}

const overlay = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[data-slot=platform-overlay]");

describe("platform previews", () => {
  it("starts clean, with no overlay and no layer toggles", () => {
    const { container } = renderPreview();
    expect(screen.getByRole("combobox", { name: "Platform preview" })).toHaveTextContent("Clean");
    expect(overlay(container)).toBeNull();
    expect(screen.queryByRole("button", { name: "Interface" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Keep text inside/)).not.toBeInTheDocument();
  });

  it("draws Instagram's interface and safe area and says where to keep text", async () => {
    const { container, user } = renderPreview([
      channel({ platform: "instagram", username: "kitchen.physics" }),
    ]);
    await choose(user, "Instagram Reels · scheduled");
    const drawn = overlay(container) as HTMLElement;
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(drawn).toHaveAttribute("data-platform", "instagram");
    expect(drawn.querySelector("[data-layer=interface]")).not.toBeNull();
    expect(drawn.querySelector("[data-layer=safe-area]")).not.toBeNull();
    expect(within(drawn).getByText("Reels")).toBeInTheDocument();
    expect(within(drawn).getByText("Why does toast land butter-side down?")).toBeInTheDocument();
    await waitFor(() => expect(within(drawn).getByText("kitchen.physics")).toBeInTheDocument());
    expect(
      screen.getByText(
        "Keep text inside the dashed box: 269 px from the top, 672 from the bottom, 65 from each side.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Official")).toBeInTheDocument();
    // The overlay says nothing to assistive technology.
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("hides each layer with its toggle", async () => {
    const { container, user } = renderPreview();
    await choose(user, "Facebook Reels");
    const interfaceToggle = screen.getByRole("button", { name: "Interface" });
    const safeToggle = screen.getByRole("button", { name: "Safe area" });
    expect(interfaceToggle).toHaveAttribute("aria-pressed", "true");
    expect(safeToggle).toHaveAttribute("aria-pressed", "true");

    await user.click(interfaceToggle);
    expect(container.querySelector("[data-layer=interface]")).toBeNull();
    expect(container.querySelector("[data-layer=safe-area]")).not.toBeNull();
    await user.click(safeToggle);
    expect(container.querySelector("[data-layer=safe-area]")).toBeNull();
    // Choosing again turns both back on.
    await choose(user, "Threads");
    expect(container.querySelector("[data-layer=interface]")).not.toBeNull();
    expect(container.querySelector("[data-layer=safe-area]")).not.toBeNull();
    expect(screen.getByText("Estimate")).toBeInTheDocument();
  });

  it("offers only the safe area for all platforms", async () => {
    const { container, user } = renderPreview();
    await choose(user, "All platforms");
    expect(screen.queryByRole("button", { name: "Interface" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Safe area" })).toBeInTheDocument();
    expect(container.querySelector("[data-layer=interface]")).toBeNull();
    expect(container.querySelector("[data-layer=safe-area]")).not.toBeNull();
  });

  it("remembers the choice for the next video", async () => {
    const { user, unmount } = renderPreview();
    await choose(user, "TikTok · preview only");
    expect(window.localStorage.getItem(PREVIEW_PLATFORM_KEY)).toBe("tiktok");
    unmount();
    const { container } = renderPreview();
    expect(screen.getByRole("combobox", { name: "Platform preview" })).toHaveTextContent("TikTok");
    expect(overlay(container)).toHaveAttribute("data-platform", "tiktok");
    expect(screen.getByText("From the ad spec")).toBeInTheDocument();
  });

  it("names the account after the channel, else the workspace", async () => {
    const { container, user } = renderPreview([
      channel({ platform: "facebook", username: null, displayName: "Kitchen Physics Page" }),
    ]);
    await choose(user, "Facebook Reels");
    const drawn = overlay(container) as HTMLElement;
    await waitFor(() =>
      expect(within(drawn).getByText("Kitchen Physics Page")).toBeInTheDocument(),
    );
    await choose(user, "Instagram Reels · scheduled");
    expect(
      within(overlay(container) as HTMLElement).getByText("Kitchen Physics"),
    ).toBeInTheDocument();
    await choose(user, "YouTube Shorts · preview only");
    expect(
      within(overlay(container) as HTMLElement).getByText("Kitchen Physics"),
    ).toBeInTheDocument();
  });
});
