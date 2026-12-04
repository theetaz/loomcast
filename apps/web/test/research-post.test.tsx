import { routes, STUDIO_WAIT_REASONS } from "@loomcast/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectBriefFor, projectTitleFor } from "@/features/research/post/StartProjectDialog";
import {
  beatSegments,
  captionsText,
  capturedText,
  ctaText,
  failureOf,
  frameRole,
  hashText,
  madeWithLabel,
  madeWithText,
  musicText,
  numbersAtCapture,
  pacingText,
  sfxText,
  styleGroups,
  taskWaitText,
  textStyleText,
  unavailableText,
  voiceText,
} from "@/features/research/post/words";
import { mockStoredIntel } from "@/mocks/research";
import { mockStudioOf } from "@/mocks/studio-handlers";
import { recordRequests } from "./support/kb";
import { currentPath, renderApp } from "./support/render";
import { postPath, researchPostsSetup } from "./support/research-posts";

const NOW = "2026-12-04T12:00:00.000Z";

beforeEach(() => {
  // Only the clock is fixed; timers stay real for the router, MSW and user-event.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

function extraction() {
  return screen.getByRole("region", { name: "Extraction" });
}

describe("post page words", () => {
  it("lays the beats on a bar as long as the post", () => {
    const beats = [
      { label: "Fix", role: "info", startS: 30, endS: 60, summary: "" },
      { label: "Setup", role: "hook", startS: 0, endS: 2.4, summary: "" },
      { label: "Late", role: null, startS: 70, endS: 90, summary: "" },
    ] as const;
    expect(beatSegments(beats, 80)).toEqual([
      { label: "Setup", role: "hook", left: 0, width: 3, startS: 0, endS: 2.4 },
      { label: "Fix", role: "info", left: 37.5, width: 37.5, startS: 30, endS: 60 },
      // Past the post's end, clipped.
      { label: "Late", role: null, left: 87.5, width: 12.5, startS: 70, endS: 90 },
    ]);
    // A post without a length is as long as its last beat; no beats, no bar.
    expect(beatSegments([{ ...beats[0] }], null)[0]).toMatchObject({ left: 50, width: 50 });
    expect(beatSegments([], 60)).toEqual([]);
  });

  it("names production classes and frame roles", () => {
    expect(madeWithLabel("3d_render")).toBe("3D render");
    expect(madeWithLabel("screen_recording")).toBe("Screen recording");
    expect(madeWithLabel("ai_video")).toBe("AI video");
    expect(madeWithLabel(null)).toBe("Unknown");
    const shots = [{ role: "proof" }] as never;
    expect(frameRole({ role: "shot", shotIdx: 0 }, shots)).toBe("proof");
    expect(frameRole({ role: "hook", shotIdx: 0 }, shots)).toBe("hook");
    expect(frameRole({ role: "shot", shotIdx: 4 }, shots)).toBe("shot");
  });

  it("says why a queued extraction waits, for every reason", () => {
    const { seed } = researchPostsSetup(Date.parse(NOW));
    const words = Object.fromEntries(
      STUDIO_WAIT_REASONS.map((reason) => [
        reason,
        taskWaitText(seed.tasks.waiting[reason], Date.parse(NOW)),
      ]),
    );
    expect(words).toEqual({
      no_agent: "No studio Mac is online. It starts when one connects.",
      no_capable_agent:
        "A studio Mac is online but cannot extract posts. It starts when a Mac with cm extract connects.",
      busy: "Waiting for a free studio Mac. 2 tasks ahead.",
      device_offline: "Waits for Mac mini, which is offline.",
      device_busy: "Waits for Mac mini, which is busy.",
      backoff: expect.stringMatching(/^The platform asked us to slow down\. It tries again at /),
    });
    const overCap = { ...seed.tasks.waiting.backoff, error: null, attempt: 1 };
    expect(taskWaitText(overCap, Date.parse(NOW))).toMatch(
      /^Today's extractions are used up\. It starts at \d\d:\d\d\.$/,
    );
  });

  it("words each failure with the way on", () => {
    const { seed } = researchPostsSetup(Date.parse(NOW));
    const detail = (post: typeof seed.posts.done) => ({ ...seed.postDetailListedOnly, post });
    expect(failureOf(detail(seed.posts.failedLogin))).toEqual({
      title: "TikTok wants a login for this post",
      message:
        "We never sign in to platforms. Paste the link into a project and upload the video file to study it there.",
      way: "paste_into_project",
    });
    expect(failureOf(detail(seed.posts.failedNetwork))).toEqual({
      title: "The download was cut off",
      message: "The connection was reset while downloading.",
      way: "extract_again",
    });
    expect(failureOf(detail(seed.posts.done))).toBeNull();
    expect(unavailableText(detail(seed.posts.unavailable))).toBe(
      "The post was removed or made private on 2 Dec 2026. What we measured is kept.",
    );
    expect(unavailableText(detail(seed.posts.done))).toBeNull();
  });
});

describe("post page", () => {
  it("shows the keyframes, hook, beats and shots of an extracted post", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { user } = renderApp(postPath(seed.posts.done.id), db);

    expect(
      await screen.findByRole("heading", { level: 1, name: "How a hole becomes a tunnel" }),
    ).toBeVisible();
    expect(screen.getByText("We keep the link, not the video.")).toBeVisible();
    // In the header, and again in the numbers.
    expect(screen.getAllByText("47×")).toHaveLength(2);
    expect(screen.getByText("Breakdown: full · checked by eye")).toBeVisible();
    expect(screen.getByText(/cm v0\.21\.0 ·/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open original" })).toHaveAttribute(
      "href",
      seed.posts.done.url,
    );
    expect(screen.getByRole("link", { name: "@mildly.elsewhere · TikTok" })).toHaveAttribute(
      "href",
      `/w/unfolded/research/pages/${seed.pages.tiktok.id}`,
    );
    expect(screen.queryByRole("region", { name: "Extraction" })).not.toBeInTheDocument();

    // Eight frames from the sprite, each with its time and the role of its shot.
    const strip = screen.getByRole("list", { name: "Keyframes" });
    const frames = within(strip).getAllByRole("button");
    expect(frames).toHaveLength(8);
    expect(frames[0]).toHaveAccessibleName("Enlarge the frame at 0.5 s, hook");
    expect(frames[2]).toHaveAccessibleName("Enlarge the frame at 0:18, context");
    expect(frames[7]).toHaveAccessibleName("Enlarge the frame at 1:10, end");
    const cell = frames[7]?.querySelector<HTMLElement>("[data-slot=sprite-frame]");
    expect(cell?.style.backgroundPosition).toBe("20% 100%");
    expect(cell?.style.aspectRatio).toBe("320 / 568");

    await user.click(frames[2] as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Frame at 0:18" });
    expect(within(dialog).getByRole("img", { name: "0:18, context" })).toBeVisible();
    await user.keyboard("{Escape}");

    const hook = screen.getByRole("region", { name: /^Hook · first 2 seconds/ });
    expect(within(hook).getByText("“If you dig a hole sideways, you have a cave.”")).toBeVisible();
    expect(within(hook).getByText("A shovel cutting into a hillside")).toBeVisible();
    expect(within(hook).getByText("HOW A HOLE BECOMES A TUNNEL")).toBeVisible();
    expect(within(hook).getByText("if-you")).toBeVisible();

    const beats = screen.getByRole("region", { name: /^Beats and shots/ });
    expect(within(beats).getByText("6 shots · 5.1 cuts a minute")).toBeVisible();
    const timeline = within(beats).getByRole("list", { name: "Beats" });
    const segments = within(timeline).getAllByRole("listitem");
    expect(segments.map((segment) => segment.getAttribute("aria-label"))).toEqual([
      "Setup, 0.0 s–2.4 s",
      "Problem, 2.4 s–0:30",
      "Fix, 0:30–1:00",
      "Payoff, 1:00–1:11",
    ]);
    expect(segments[2]).toHaveStyle({ left: "42.25%", width: "42.26%" });

    const shots = within(beats).getByRole("table", { name: "Shots" });
    const rows = within(shots).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(6);
    expect(within(rows[0] as HTMLElement).getByText("3D render")).toBeVisible();
    expect(within(rows[0] as HTMLElement).getByText("with blender")).toBeVisible();
    expect(within(rows[1] as HTMLElement).getByText("Screen recording")).toBeVisible();

    const transcript = within(beats).getByRole("button", { name: "Transcript (19 words)" });
    expect(transcript).toHaveAttribute("aria-expanded", "false");
    expect(within(beats).getByRole("list", { name: "Transcript", hidden: true })).not.toBeVisible();
    await user.click(transcript);
    expect(within(beats).getByRole("list", { name: "Transcript" })).toBeVisible();
    expect(within(beats).getByText("But caves collapse.")).toBeVisible();
  });

  it("keeps the last card of the column growing so the page ends level", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { container } = renderApp(postPath(seed.posts.done.id), db);
    await screen.findByRole("list", { name: "Keyframes" });
    const main = container.querySelector("[data-slot=post-main]");
    expect(main).toHaveClass("flex", "flex-col", "*:last:flex-1");
  });

  it("offers an extraction for a post only listed", async () => {
    const { db, seed, state } = researchPostsSetup(Date.parse(NOW));
    const requests = recordRequests();
    const { user } = renderApp(postPath(seed.posts.listedOnly.id), db);

    expect(await screen.findByText("Extract to see how it was made")).toBeVisible();
    expect(screen.getByRole("region", { name: /^Caption/ })).toHaveTextContent(
      "How a hole becomes a tunnel",
    );
    await user.click(screen.getByRole("button", { name: "Extract" }));
    await waitFor(() => expect(within(extraction()).getByText("Extraction queued")).toBeVisible());
    expect(
      within(extraction()).getByText("Waiting for a free studio Mac. It is next."),
    ).toBeVisible();
    expect(
      requests.find((request) => request.path === routes["research.posts.extract"].path)?.body,
    ).toEqual({ videoIds: [seed.posts.listedOnly.id] });
    expect(state.posts.find((post) => post.id === seed.posts.listedOnly.id)?.extractStatus).toBe(
      "queued",
    );
  });

  it("says why a queued extraction waits", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    renderApp(postPath(seed.posts.queued.id), db);
    await screen.findByRole("region", { name: "Extraction" });
    expect(within(extraction()).getByText("Extraction queued")).toBeVisible();
    expect(
      within(extraction()).getByText("Waiting for a free studio Mac. 2 tasks ahead."),
    ).toBeVisible();
  });

  it("shows how far an extraction is and on which Mac", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    renderApp(postPath(seed.posts.extracting.id), db);
    await screen.findByRole("region", { name: "Extraction" });
    expect(within(extraction()).getByText("Extracting")).toBeVisible();
    expect(within(extraction()).getByText(/Step: signature/)).toHaveTextContent(
      "Step: signature · 62%",
    );
    expect(within(extraction()).getByRole("button", { name: "Mac mini" })).toBeVisible();
    expect(
      within(extraction()).getByRole("progressbar", { name: "Extraction progress" }),
    ).toBeVisible();
  });

  it("offers to take a post behind a login wall in by hand", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    renderApp(postPath(seed.posts.failedLogin.id), db);
    await screen.findByRole("region", { name: "Extraction" });
    expect(within(extraction()).getByText("TikTok wants a login for this post")).toBeVisible();
    expect(
      within(extraction()).getByRole("link", { name: "Paste into a project" }),
    ).toHaveAttribute("href", "/w/unfolded/studio/projects?new=1");
    // It can still be tried again.
    expect(screen.getByRole("button", { name: "Extract again" })).toBeVisible();
  });

  it("shows a network failure with the server's words and Extract again", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { user } = renderApp(postPath(seed.posts.failedNetwork.id), db);
    await screen.findByRole("region", { name: "Extraction" });
    expect(within(extraction()).getByText("The download was cut off")).toBeVisible();
    expect(
      within(extraction()).getByText("The connection was reset while downloading."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Extract again" }));
    await waitFor(() => expect(within(extraction()).getByText("Extraction queued")).toBeVisible());
  });

  it("says why keyframes are missing when the frames budget refused them", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    renderApp(postPath(seed.posts.doneWithWarnings.id), db);
    expect(await screen.findByText("No keyframes kept")).toBeVisible();
    expect(
      within(extraction()).getByText(
        "Keyframes were not kept: the workspace's frames budget is full. The cover was.",
      ),
    ).toBeVisible();
    // The rest of the breakdown is there.
    expect(screen.getByRole("table", { name: "Shots" })).toBeVisible();
  });

  it("keeps what we measured of a removed post", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    renderApp(postPath(seed.posts.unavailable.id), db);
    await screen.findByRole("region", { name: "Extraction" });
    expect(
      within(extraction()).getByText(
        "The post was removed or made private on 2 Dec 2026. What we measured is kept.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("list", { name: "Keyframes" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Extract/ })).not.toBeInTheDocument();
  });

  it("saves a post to Knowledge once", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { user } = renderApp(postPath(seed.posts.done.id), db);
    await screen.findByRole("list", { name: "Keyframes" });

    await user.click(screen.getByRole("button", { name: "Save to Knowledge" }));
    expect(await screen.findByText("Saved to Knowledge as a reference")).toBeVisible();
    const entry = db.kbEntries.find((candidate) => candidate.sourceUrl === seed.posts.done.url);
    expect(entry).toMatchObject({ kind: "reference", tags: ["research"] });

    await user.click(screen.getByRole("button", { name: "Save to Knowledge" }));
    expect(await screen.findByText("Already in Knowledge")).toBeVisible();
    expect(
      db.kbEntries.filter((candidate) => candidate.sourceUrl === seed.posts.done.url),
    ).toHaveLength(1);
  });

  it("says when a post does not exist", async () => {
    const { db } = researchPostsSetup(Date.parse(NOW));
    renderApp(postPath("f3142536-4758-496a-8bbc-0000000fffff"), db);
    expect(await screen.findByRole("heading", { name: "Post not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All posts" })).toHaveAttribute(
      "href",
      "/w/unfolded/research/posts",
    );
  });

  it("extracts nothing in an archived workspace", async () => {
    const { db, seed, workspace } = researchPostsSetup(Date.parse(NOW));
    workspace.status = "archived";
    renderApp(postPath(seed.posts.listedOnly.id), db);
    expect(await screen.findByText("Extract to see how it was made")).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Extract/ })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("button", { name: "Save to Knowledge" })).not.toBeInTheDocument();
  });
});

/** Colour 0.5, layout 0.1, pacing 1, production 0 and 0.25 alternating, sound 0.8. */
function fixedVector(): number[] {
  return [
    ...Array<number>(16).fill(0.5),
    ...Array<number>(13).fill(0.1),
    ...Array<number>(6).fill(1),
    ...Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? 0 : 0.25)),
    ...Array<number>(5).fill(0.8),
  ];
}

describe("what a post is made of", () => {
  it("words each part of the intel", () => {
    const intel = mockStoredIntel(Date.parse(NOW));
    expect(pacingText(intel.pacing)).toBe(
      "5.1 cuts a minute · 11.8 s a shot · 168 words a minute · speech 92%",
    );
    expect(voiceText(intel.voice)).toBe("A person, male, English");
    expect(voiceText({ present: true, source: "tts", gender: null, language: null })).toBe(
      "Text to speech",
    );
    expect(voiceText(null)).toBe("No voice");
    expect(musicText(intel.music)).toBe("92 BPM · A minor · ambient · licensed");
    expect(musicText({ ...intel.music, present: false } as never)).toBe("None");
    expect(sfxText(intel.sfx)).toBe("Whoosh ×3, impact ×1");
    expect(sfxText([])).toBe("None");
    expect(textStyleText(intel.textStyle)).toBe(
      "Caps, bold, animated · top and middle · covers 6%",
    );
    expect(captionsText(intel.captions)).toBe("Burned in, 3 words a line, middle, pop");
    expect(madeWithText(intel.madeWith)).toBe("3D render 70%, Screen recording 30%");
    expect(ctaText(intel.cta)).toBe("“Follow to build the next one” (follow, at 1:08)");
    expect(ctaText(null)).toBe("None");
    expect(hashText("8f3a1c0e5b7d2946")).toBe("8f3a·1c0e·5b7d·2946");
  });

  it("cuts the style vector into its five groups", () => {
    const groups = styleGroups(fixedVector());
    expect(groups?.map((group) => [group.label, group.values.length, group.mean])).toEqual([
      ["Colour", 16, 0.5],
      ["Layout", 13, 0.1],
      ["Pacing", 6, 1],
      ["Production", 8, 0.13],
      ["Sound", 5, 0.8],
    ]);
    expect(styleGroups(null)).toBeNull();
    expect(styleGroups([0.1, 0.2])).toBeNull();
  });

  it("shows the palette and the style groups as bars beside the breakdown", async () => {
    const { db, seed, state } = researchPostsSetup(Date.parse(NOW));
    const facts = state.facts[seed.posts.done.id];
    if (!facts?.intel) throw new Error("no intel");
    facts.intel = { ...facts.intel, styleVec: fixedVector() };
    const { container } = renderApp(postPath(seed.posts.done.id), db);

    const made = await screen.findByRole("region", { name: "Made of" });
    expect(within(made).getByText("A person, male, English")).toBeVisible();
    expect(within(made).getByText("9:16 · 1:11")).toBeVisible();
    expect(within(made).getByRole("list", { name: "Takeaways" })).toHaveTextContent(
      "One problem per beat.",
    );

    const signature = screen.getByRole("region", { name: /^Signature/ });
    expect(within(signature).getByText("pHash 8f3a·1c0e·5b7d·2946")).toBeVisible();
    const palette = within(signature).getByRole("img", { name: /^Palette:/ });
    expect(palette).toHaveAccessibleName(
      "Palette: #1a1c20 48%, #c8a26b 24%, #f2efe9 14%, #5b6b7a 9%, #9a3b2e 5%",
    );
    const swatches = Array.from(palette.querySelectorAll<HTMLElement>("[data-hex]"));
    expect(swatches.map((swatch) => swatch.style.flexGrow)).toEqual([
      "0.48",
      "0.24",
      "0.14",
      "0.09",
      "0.05",
    ]);

    const vector = within(signature).getByRole("list", { name: "Style vector" });
    expect(within(vector).getByRole("img", { name: "Colour: 16 values, mean 0.50" })).toBeVisible();
    const production = within(vector).getByRole("img", { name: /^Production/ });
    expect(Array.from(production.children).map((bar) => (bar as HTMLElement).style.height)).toEqual(
      ["0%", "25%", "0%", "25%", "0%", "25%", "0%", "25%"],
    );
    expect(within(vector).getByRole("img", { name: /^Sound/ }).children).toHaveLength(5);

    // Two columns that end level: they stretch, and each one's last card grows.
    const grid = container.querySelector("[data-slot=post-grid]");
    expect(grid).toHaveClass("grid", "items-stretch");
    for (const slot of ["post-main", "post-side"]) {
      expect(container.querySelector(`[data-slot=${slot}]`)).toHaveClass("*:last:flex-1");
    }
    expect(container.querySelector("[data-slot=post-side]")?.lastElementChild).toBe(signature);
  });

  it("says when there is no style vector", async () => {
    const { db, seed, state } = researchPostsSetup(Date.parse(NOW));
    const facts = state.facts[seed.posts.done.id];
    if (!facts?.intel) throw new Error("no intel");
    facts.intel = { ...facts.intel, styleVec: null, hookPhash: null };
    renderApp(postPath(seed.posts.done.id), db);
    expect(
      await screen.findByText("No style vector: this extraction kept no frames to measure it on."),
    ).toBeVisible();
  });
});

describe("a post's numbers over time", () => {
  it("says when the numbers were captured and which ones", () => {
    const { seed } = researchPostsSetup(Date.parse(NOW));
    expect(capturedText(seed.postDetail)).toBe("captured 3 Dec, 9 days after posting");
    expect(numbersAtCapture(seed.postDetail)).toEqual({
      views: 801_000,
      likes: 61_000,
      comments: 900,
      shares: 4_000,
      saves: 7_000,
    });
    // Before an extraction: the post as last listed.
    expect(capturedText(seed.postDetailListedOnly)).toBe("captured 26 Nov, 1 day after posting");
    expect(numbersAtCapture(seed.postDetailListedOnly).views).toBe(20_000);
  });

  it("shows the numbers at capture and the views over the snapshots", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { container } = renderApp(postPath(seed.posts.done.id), db);
    const numbers = await screen.findByRole("region", { name: /^Numbers at capture/ });
    expect(within(numbers).getByText("captured 3 Dec, 9 days after posting")).toBeVisible();
    const value = (label: string) =>
      within(numbers).getByText(label).nextElementSibling?.textContent;
    expect(value("Views")).toBe("801K");
    expect(value("Likes")).toBe("61K");
    expect(value("Comments")).toBe("900");
    expect(value("Shares")).toBe("4K");
    expect(value("Saves")).toBe("7K");
    expect(value("Outlier")).toBe("47×");
    expect(within(numbers).getByText("Views over 6 captures: 120K to 770K")).toBeVisible();
    // The first card of the column beside the breakdown.
    expect(container.querySelector("[data-slot=post-side]")?.firstElementChild).toBe(numbers);
  });

  it("shows a listed post's numbers beside its caption, both columns level", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const { container } = renderApp(postPath(seed.posts.listedOnly.id), db);
    const numbers = await screen.findByRole("region", { name: /^Numbers at capture/ });
    expect(within(numbers).getByText("Views over 2 captures: 120K to 250K")).toBeVisible();
    expect(within(numbers).getByText("Views").nextElementSibling).toHaveTextContent("20K");
    const grid = container.querySelector("[data-slot=post-grid]");
    expect(grid).toHaveClass("items-stretch");
    expect(container.querySelector("[data-slot=post-side]")).toHaveClass("*:last:flex-1");
    expect(container.querySelector("[data-slot=post-main]")).toHaveClass("*:last:flex-1");
  });
});

describe("starting a project from a post", () => {
  it("names the project after the post's format and page", () => {
    const { seed } = researchPostsSetup(Date.parse(NOW));
    expect(projectTitleFor(seed.postDetail)).toBe("Video in the style of @mildly.elsewhere");
    expect(
      projectTitleFor({ ...seed.postDetail, post: { ...seed.posts.done, format: "Build Ladder" } }),
    ).toBe("Build Ladder in the style of @mildly.elsewhere");
    expect(projectBriefFor(seed.postDetail)).toBe(
      "A build ladder: each beat is a failure on the machine, then the fix.",
    );
    expect(projectBriefFor(seed.postDetailListedOnly)).toBe("");
  });

  it("posts once and opens the new project", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const requests = recordRequests();
    const { user, router } = renderApp(postPath(seed.posts.done.id), db);
    await screen.findByRole("list", { name: "Keyframes" });

    await user.click(screen.getByRole("button", { name: "Start a project" }));
    const dialog = await screen.findByRole("dialog", { name: "Start a project from this post" });
    expect(within(dialog).getByText(/Its breakdown and keyframes come along/)).toBeVisible();
    expect(within(dialog).getByLabelText("Title")).toHaveValue(
      "Video in the style of @mildly.elsewhere",
    );
    expect(within(dialog).getByLabelText("Brief")).toHaveValue(
      "A build ladder: each beat is a failure on the machine, then the fix.",
    );
    await user.clear(within(dialog).getByLabelText("Title"));
    await user.type(within(dialog).getByLabelText("Title"), "How a dam becomes a lake");
    await user.dblClick(within(dialog).getByRole("button", { name: "Start project" }));

    const project = await waitFor(() => {
      const created = mockStudioOf(db).projects.find(
        (candidate) => candidate.title === "How a dam becomes a lake",
      );
      if (!created) throw new Error("not created");
      return created;
    });
    await waitFor(() =>
      expect(currentPath(router)).toBe(`/w/unfolded/studio/projects/${project.id}`),
    );
    const posts = requests.filter(
      (request) => request.method === "POST" && request.path.endsWith("/project"),
    );
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      path: `/api/research/posts/${seed.posts.done.id}/project`,
      body: {
        title: "How a dam becomes a lake",
        brief: "A build ladder: each beat is a failure on the machine, then the fix.",
        clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    });
    expect(mockStudioOf(db).projects.filter((p) => p.title === project.title)).toHaveLength(1);
  });

  it("asks for a title", async () => {
    const { db, seed } = researchPostsSetup(Date.parse(NOW));
    const requests = recordRequests();
    const { user } = renderApp(postPath(seed.posts.listedOnly.id), db);
    await screen.findByText("Extract to see how it was made");
    await user.click(screen.getByRole("button", { name: "Start a project" }));
    const dialog = await screen.findByRole("dialog", { name: "Start a project from this post" });
    expect(within(dialog).getByText(/Extract it first to bring its breakdown along/)).toBeVisible();
    expect(within(dialog).getByLabelText("Brief")).toHaveValue("");
    await user.clear(within(dialog).getByLabelText("Title"));
    await user.click(within(dialog).getByRole("button", { name: "Start project" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Give the project a title.");
    expect(within(dialog).getByLabelText("Title")).toHaveFocus();
    expect(requests.some((request) => request.path.endsWith("/project"))).toBe(false);
  });
});
