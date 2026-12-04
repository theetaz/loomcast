// @vitest-environment jsdom
import { Pagination, pageRangeText, pageWindow } from "@loomcast/ui/components/pagination";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

describe("pageWindow", () => {
  it("shows every page when they fit", () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("keeps seven places as the page moves", () => {
    expect(pageWindow(1, 31)).toEqual([1, 2, 3, 4, 5, "gap-end", 31]);
    expect(pageWindow(2, 31)).toEqual([1, 2, 3, 4, 5, "gap-end", 31]);
    expect(pageWindow(4, 31)).toEqual([1, 2, 3, 4, 5, "gap-end", 31]);
    expect(pageWindow(5, 31)).toEqual([1, "gap-start", 4, 5, 6, "gap-end", 31]);
    expect(pageWindow(15, 31)).toEqual([1, "gap-start", 14, 15, 16, "gap-end", 31]);
    expect(pageWindow(28, 31)).toEqual([1, "gap-start", 27, 28, 29, 30, 31]);
    expect(pageWindow(31, 31)).toEqual([1, "gap-start", 27, 28, 29, 30, 31]);
    for (let page = 1; page <= 31; page += 1) {
      expect(pageWindow(page, 31)).toHaveLength(7);
      expect(pageWindow(page, 31)).toContain(page);
    }
  });

  it("keeps five places on narrower screens", () => {
    expect(pageWindow(1, 31, 5)).toEqual([1, 2, 3, "gap-end", 31]);
    expect(pageWindow(15, 31, 5)).toEqual([1, "gap-start", 15, "gap-end", 31]);
    expect(pageWindow(31, 31, 5)).toEqual([1, "gap-start", 29, 30, 31]);
    for (let page = 1; page <= 31; page += 1) {
      expect(pageWindow(page, 31, 5)).toHaveLength(5);
      expect(pageWindow(page, 31, 5)).toContain(page);
    }
  });
});

describe("pageRangeText", () => {
  const noun = ["video", "videos"] as const;

  it("counts what fits on one page", () => {
    expect(pageRangeText(1, 50, 0, noun)).toBe("0 videos");
    expect(pageRangeText(1, 50, 1, noun)).toBe("1 video");
    expect(pageRangeText(1, 50, 40, noun)).toBe("40 videos");
  });

  it("names the range of a page", () => {
    expect(pageRangeText(3, 50, 1523, noun)).toBe("101–150 of 1,523 videos");
    expect(pageRangeText(31, 50, 1523, noun)).toBe("1,501–1,523 of 1,523 videos");
  });
});

describe("Pagination", () => {
  function renderPagination(page: number, pageCount: number) {
    return render(
      <Pagination
        page={page}
        pageCount={pageCount}
        total={pageCount * 50}
        pageSize={50}
        noun={["video", "videos"]}
        onJump={vi.fn()}
        renderPageLink={(target, props) => (
          <a href={`?page=${target}`} {...props}>
            {props.children}
          </a>
        )}
      />,
    );
  }

  it("links pages and marks the current one", () => {
    renderPagination(3, 31);
    const nav = screen.getByRole("navigation", { name: "Pagination, videos" });
    const current = within(nav).getAllByRole("link", { name: "Page 3, current page" })[0];
    expect(current?.getAttribute("aria-current")).toBe("page");
    expect(current?.getAttribute("href")).toBe("?page=3");
    expect(within(nav).getByRole("link", { name: "Previous page" }).getAttribute("href")).toBe(
      "?page=2",
    );
    expect(within(nav).getByRole("link", { name: "Next page" }).getAttribute("href")).toBe(
      "?page=4",
    );
    expect(within(nav).getAllByRole("link", { name: "Last page, 31" }).length).toBeGreaterThan(0);
    expect(nav.textContent).toContain("101–150 of 1,550 videos");
    expect(nav.textContent).toContain("Page 3 of 31");
  });

  it("does not link past either end", () => {
    renderPagination(1, 2);
    const nav = screen.getByRole("navigation");
    expect(within(nav).queryByRole("link", { name: "Previous page" })).toBeNull();
    expect(nav.textContent).toContain("Previous page, unavailable");
    expect(within(nav).getByRole("link", { name: "Next page" })).toBeDefined();
  });

  it("shows only the count on a single page", () => {
    renderPagination(1, 1);
    const nav = screen.getByRole("navigation");
    expect(within(nav).queryAllByRole("link")).toHaveLength(0);
    expect(nav.textContent).toBe("50 videos");
  });
});
