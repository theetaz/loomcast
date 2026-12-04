import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { itemSetup, renderItem } from "./support/content-item";
import { renderApp } from "./support/render";

/** The trail's items as text, the workspace crumb's avatar letter included. */
async function trailOf(last: string) {
  const trail = await screen.findByRole("navigation", { name: "Breadcrumb" });
  await waitFor(() =>
    expect(within(trail).getAllByRole("listitem").at(-1)).toHaveTextContent(last),
  );
  return trail;
}

const labels = (trail: HTMLElement) =>
  within(trail)
    .getAllByRole("listitem")
    .map((item) => item.textContent);

function open(search: string, originHref?: string) {
  const setup = itemSetup();
  const { review } = setup.items;
  const view = renderItem(setup.db, review.id, search);
  if (originHref !== undefined) {
    // What `ItemLink` leaves in the history entry when the page is opened from a list.
    act(() => view.history.replace(view.history.location.href, { originHref }));
  }
  return { ...view, ...setup, slug: setup.workspace.slug, title: review.title };
}

describe("video page breadcrumbs", () => {
  it("runs through Review when opened from it, back to the page it was on", async () => {
    const { slug, title } = open("?from=review", "/w/rust-in-60-seconds/review?page=2");
    const trail = await trailOf(title);
    expect(labels(trail)).toEqual(["RRust in 60 seconds", "Review", title]);
    expect(within(trail).getByRole("link", { name: "Review" })).toHaveAttribute(
      "href",
      `/w/${slug}/review?page=2`,
    );
  });

  it("opens Review's plain address in a new tab, where there is no history state", async () => {
    const { slug, title } = open("?from=review");
    const trail = await trailOf(title);
    expect(labels(trail)).toEqual(["RRust in 60 seconds", "Review", title]);
    expect(within(trail).getByRole("link", { name: "Review" })).toHaveAttribute(
      "href",
      `/w/${slug}/review`,
    );
  });

  it("keeps the Library's filters on the Library crumb", async () => {
    const { slug, title } = open("", "/w/rust-in-60-seconds/library?states=script&sort=-updated");
    const trail = await trailOf(title);
    expect(labels(trail)).toEqual(["RRust in 60 seconds", "Library", title]);
    const videos = within(trail).getByRole("link", { name: "Library" });
    const href = new URL(videos.getAttribute("href") ?? "", "http://x");
    expect(href.pathname).toBe(`/w/${slug}/library`);
    expect(href.searchParams.get("states")).toBe("script");
    expect(href.searchParams.get("sort")).toBe("-updated");
  });

  it("falls back to the Library without a `from` or with an unknown one", async () => {
    for (const search of ["", "?from=bogus", "?from=series.not-an-id"]) {
      const { slug, title, unmount } = open(search);
      const trail = await trailOf(title);
      expect(labels(trail), search).toEqual(["RRust in 60 seconds", "Library", title]);
      expect(within(trail).getByRole("link", { name: "Library" })).toHaveAttribute(
        "href",
        `/w/${slug}/library`,
      );
      unmount();
    }
  });

  it("ignores an originHref of another page", async () => {
    const { slug, title } = open("?from=review", "/w/rust-in-60-seconds/calendar");
    const trail = await trailOf(title);
    expect(within(trail).getByRole("link", { name: "Review" })).toHaveAttribute(
      "href",
      `/w/${slug}/review`,
    );
  });

  it("goes through Series and the series' name", async () => {
    const { db, items, series, workspace } = itemSetup();
    renderItem(db, items.review.id, `?from=series.${series.id}`);
    const trail = await trailOf(items.review.title);
    await waitFor(() =>
      expect(labels(trail)).toEqual([
        "RRust in 60 seconds",
        "Series",
        "Ownership basics",
        items.review.title,
      ]),
    );
    expect(within(trail).getByRole("link", { name: "Series" })).toHaveAttribute(
      "href",
      `/w/${workspace.slug}/series`,
    );
    expect(within(trail).getByRole("link", { name: "Ownership basics" })).toHaveAttribute(
      "href",
      `/w/${workspace.slug}/series/${series.id}`,
    );
  });

  it("keeps the trail when the tab changes", async () => {
    const { slug, title, user, router } = open(
      "?from=review",
      "/w/rust-in-60-seconds/review?page=2",
    );
    const trail = await trailOf(title);
    await user.click(await screen.findByRole("tab", { name: "Voice" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ tab: "voice" }));
    expect(router.state.location.search).toMatchObject({ from: "review" });
    expect(labels(trail)).toEqual(["RRust in 60 seconds", "Review", title]);
    expect(within(trail).getByRole("link", { name: "Review" })).toHaveAttribute(
      "href",
      `/w/${slug}/review?page=2`,
    );
  });

  it("records the list's address when a video is opened from it, and a series as the origin", async () => {
    const { db, items, series, workspace } = itemSetup();
    const { user, router } = renderApp(`/w/${workspace.slug}/series/${series.id}`, db);
    const link = await screen.findByRole("link", { name: items.review.title });
    expect(link).toHaveAttribute(
      "href",
      `/w/${workspace.slug}/content/${items.review.id}?from=series.${series.id}`,
    );
    await user.click(link);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/w/${workspace.slug}/content/${items.review.id}`,
      ),
    );
    expect(router.state.location.state.originHref).toBe(`/w/${workspace.slug}/series/${series.id}`);
    const trail = await trailOf(items.review.title);
    await waitFor(() =>
      expect(labels(trail)).toEqual([
        "RRust in 60 seconds",
        "Series",
        "Ownership basics",
        items.review.title,
      ]),
    );
  });
});
