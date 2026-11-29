// @vitest-environment jsdom
import { type ChartConfig, ChartContainer } from "@loomcast/ui/components/chart";
import { Checkbox } from "@loomcast/ui/components/checkbox";
import { Kbd } from "@loomcast/ui/components/kbd";
import { Progress } from "@loomcast/ui/components/progress";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Delta, StatGroup, StatTile } from "@loomcast/ui/components/stat-tile";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { ToggleGroup, ToggleGroupItem } from "@loomcast/ui/components/toggle-group";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Bar, BarChart } from "recharts";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

describe("ChartContainer", () => {
  it("declares each series colour from the config, for light and dark", () => {
    const config = {
      views: { label: "Views", color: "var(--chart-1)" },
      likes: { label: "Likes", theme: { light: "var(--chart-2)", dark: "var(--chart-3)" } },
    } satisfies ChartConfig;
    const { container } = render(
      <ChartContainer id="views" config={config}>
        <BarChart data={[{ day: "Mon", views: 3, likes: 1 }]}>
          <Bar dataKey="views" fill="var(--color-views)" />
        </BarChart>
      </ChartContainer>,
    );
    const chart = container.querySelector("[data-slot=chart]");
    expect(chart?.getAttribute("data-chart")).toBe("chart-views");
    const css = container.querySelector("style")?.textContent ?? "";
    expect(css).toContain("[data-chart=chart-views] {\n  --color-views: var(--chart-1);");
    expect(css).toContain(
      ".dark [data-chart=chart-views] {\n  --color-views: var(--chart-1);\n  --color-likes: var(--chart-3);",
    );
  });
});

describe("ToggleGroup", () => {
  it("is a single-choice segmented control operated as radio buttons", () => {
    render(
      <ToggleGroup type="single" defaultValue="7d" aria-label="Period">
        <ToggleGroupItem value="7d">7 days</ToggleGroupItem>
        <ToggleGroupItem value="30d">30 days</ToggleGroupItem>
      </ToggleGroup>,
    );
    const group = screen.getByRole("radiogroup", { name: "Period" });
    expect(group.dataset.appearance).toBe("segmented");
    const thirty = screen.getByRole("radio", { name: "30 days" });
    fireEvent.click(thirty);
    expect(thirty.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "7 days" }).getAttribute("aria-checked")).toBe(
      "false",
    );
  });
});

describe("Table", () => {
  it("renders a real table with column headers", () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Post</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Build a B-2 Spirit</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole("columnheader", { name: "Post" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Build a B-2 Spirit" })).toBeTruthy();
  });
});

describe("small primitives", () => {
  it("exposes progress, checkbox and key hints to assistive technology", () => {
    render(
      <>
        <Progress value={40} aria-label="Render progress" />
        <Checkbox aria-label="Select all" />
        <Kbd>⌘K</Kbd>
      </>,
    );
    expect(
      screen.getByRole("progressbar", { name: "Render progress" }).getAttribute("aria-valuenow"),
    ).toBe("40");
    const checkbox = screen.getByRole("checkbox", { name: "Select all" });
    fireEvent.click(checkbox);
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("⌘K").tagName).toBe("KBD");
  });
});

describe("page building blocks", () => {
  it("names a section card by its title", () => {
    render(
      <SectionCard title="Needs attention" note="5" action={<button type="button">Open</button>}>
        <p>Body</p>
      </SectionCard>,
    );
    const section = screen.getByRole("region", { name: "Needs attention" });
    expect(section.querySelector("h2")?.textContent).toBe("Needs attention");
  });

  it("pairs each stat's label and figure, and colours a change by whether it is good", () => {
    render(
      <StatGroup>
        <StatTile
          label="Posts published"
          value="86"
          delta={
            <Delta direction="up" good={false}>
              3 missed
            </Delta>
          }
        />
      </StatGroup>,
    );
    expect(screen.getByRole("term").textContent).toBe("Posts published");
    expect(screen.getAllByRole("definition")[0]?.textContent).toContain("86");
    expect(screen.getByText("3 missed").className).toContain("text-destructive");
  });
});
