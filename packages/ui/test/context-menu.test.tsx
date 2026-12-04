// @vitest-environment jsdom
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@loomcast/ui/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

function Row({ onOpen = () => {} }: { onOpen?: () => void }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div data-testid="row">Toast lands butter-side down</div>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label="Actions">
        <ContextMenuItem onSelect={onOpen}>
          Open
          <ContextMenuShortcut>Enter</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive">Archive…</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

describe("ContextMenu", () => {
  it("opens on contextmenu with its items, separator and shortcut", () => {
    render(<Row />);
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.contextMenu(screen.getByTestId("row"), { clientX: 40, clientY: 20 });

    const menu = screen.getByRole("menu");
    expect(menu.getAttribute("data-slot")).toBe("context-menu-content");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "OpenEnter",
      "Archive…",
    ]);
    expect(screen.getByRole("separator")).toBeTruthy();
    expect(screen.getByText("Enter").getAttribute("data-slot")).toBe("context-menu-shortcut");
    expect(menu.className).toContain("origin-(--radix-context-menu-content-transform-origin)");
  });

  it("marks a destructive item with its variant", () => {
    render(<Row />);
    fireEvent.contextMenu(screen.getByTestId("row"));

    const archive = screen.getByRole("menuitem", { name: "Archive…" });
    expect(archive.getAttribute("data-variant")).toBe("destructive");
    expect(archive.className).toContain("data-[variant=destructive]:text-destructive");
    expect(screen.getByRole("menuitem", { name: "OpenEnter" }).getAttribute("data-variant")).toBe(
      "default",
    );
  });

  it("runs an item and closes", () => {
    const onOpen = vi.fn();
    render(<Row onOpen={onOpen} />);
    fireEvent.contextMenu(screen.getByTestId("row"));

    fireEvent.click(screen.getByRole("menuitem", { name: "OpenEnter" }));

    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shares its item styles with the dropdown menu", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Copy link</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const dropdownItem = screen.getByRole("menuitem", { name: "Copy link" });
    cleanup();
    render(<Row />);
    fireEvent.contextMenu(screen.getByTestId("row"));
    const contextItem = screen.getByRole("menuitem", { name: "OpenEnter" });

    const classes = (element: Element) =>
      element.className.split(" ").filter((name) => !name.startsWith("group/"));
    expect(classes(contextItem)).toEqual(classes(dropdownItem));
  });
});
