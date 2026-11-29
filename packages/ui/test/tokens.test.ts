import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postcss, { type Root } from "postcss";
import { describe, expect, it } from "vitest";

// theme.css is the one file that holds the look. These tests keep it complete,
// keep text readable in both modes, keep other themes to overrides of it, and
// keep design values out of the wiring stylesheet.
const stylesDir = join(import.meta.dirname, "../src/styles");
const read = (file: string) => readFileSync(join(stylesDir, file), "utf8");
const theme = postcss.parse(read("theme.css"));
const brandHtml = readFileSync(
  join(import.meta.dirname, "../../../design/brand/loomcast-brand.html"),
  "utf8",
);

/** Custom properties of every top-level rule whose selector list includes `selector`. */
function declarationsFor(root: Root, selector: string): Map<string, string> {
  const result = new Map<string, string>();
  root.walkRules((rule) => {
    if (rule.parent?.type !== "root") return;
    if (!rule.selectors.map((s) => s.trim()).includes(selector)) return;
    rule.walkDecls((decl) => {
      result.set(decl.prop, decl.value);
    });
  });
  return result;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/(^|[^\d.])0\.(\d)/g, "$1.$2");
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((char) => char + char)
          .join("")
      : value;
  return [0, 2, 4].map((index) => Number.parseInt(full.slice(index, index + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const light = declarationsFor(theme, ":root");
const dark = declarationsFor(theme, ".dark");

const PALETTE = [
  "bg",
  "side",
  "panel",
  "surface",
  "surface-2",
  "surface-3",
  "popover",
  "border",
  "border-strong",
  "divider",
  "text",
  "text-2",
  "text-3",
  "text-4",
  "accent",
  "on-accent",
  "ember",
  "green",
  "amber",
  "red",
  "blue",
  "violet",
  "gray",
  "media",
  "on-media",
  "scrim",
  "shadow-card",
  "shadow-pop",
  "shadow-raised",
  "shadow-button",
  "shadow-media",
  "channel-facebook",
  "channel-instagram",
  "channel-threads",
  "channel-x",
  "on-channel",
];

const SHADCN = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--border",
  "--input",
  "--ring",
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
  "--sidebar",
  "--sidebar-foreground",
  "--sidebar-primary",
  "--sidebar-primary-foreground",
  "--sidebar-accent",
  "--sidebar-accent-foreground",
  "--sidebar-border",
  "--sidebar-ring",
  "--radius",
];

const SCALES = [
  "--lc-font-sans",
  "--lc-font-mono",
  "--lc-text-xs",
  "--lc-text-sm",
  "--lc-text-base",
  "--lc-text-lg",
  "--lc-text-xl",
  "--lc-text-2xl",
  "--lc-spacing-unit",
  "--control-h",
  "--control-h-sm",
  "--control-h-lg",
  "--nav-item-h",
  "--row-h",
  "--topbar-h",
  "--card-pad",
  "--page-pad",
  "--grid-gap",
  "--sidebar-w",
  "--content-max",
  "--lc-duration-press",
  "--lc-duration-menu-in",
  "--lc-duration-menu-out",
  "--lc-duration-tabs",
  "--lc-duration-color",
];

describe("theme.css", () => {
  it("declares the whole palette for light and for dark", () => {
    for (const name of PALETTE) {
      expect(light.has(`--lc-${name}`), `light --lc-${name}`).toBe(true);
      expect(dark.has(`--lc-${name}`), `dark --lc-${name}`).toBe(true);
    }
    expect(normalize(light.get("color-scheme") ?? "")).toBe("light");
    expect(normalize(dark.get("color-scheme") ?? "")).toBe("dark");
  });

  it("maps the palette onto the shadcn contract and holds every scale", () => {
    for (const name of [...SHADCN, ...SCALES]) {
      expect(light.has(name), name).toBe(true);
    }
  });

  it("keeps the brand easing curves", () => {
    const brand = postcss.parse(brandHtml.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "");
    const expected = declarationsFor(brand, ":root");
    for (const name of ["--lc-ease", "--lc-ease-io"]) {
      expect(normalize(light.get(name) ?? "")).toBe(normalize(expected.get(name) ?? "missing"));
    }
  });

  // Text colours and the surfaces they sit on, in each mode.
  const TEXT = ["text", "text-2", "text-3", "accent", "red", "green", "amber", "blue", "violet"];
  const SURFACES = ["bg", "side", "panel", "surface", "surface-2", "popover"];

  for (const [mode, tokens] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    it(`keeps text at 4.5:1 or more on every ${mode} surface`, () => {
      const failures: string[] = [];
      for (const text of TEXT) {
        for (const surface of SURFACES) {
          const fg = tokens.get(`--lc-${text}`) ?? "";
          const bg = tokens.get(`--lc-${surface}`) ?? "";
          const ratio = contrast(fg, bg);
          if (ratio < 4.5) failures.push(`${text} on ${surface}: ${ratio.toFixed(2)}`);
        }
      }
      const onAccent = contrast(
        tokens.get("--lc-on-accent") ?? "",
        tokens.get("--lc-accent") ?? "",
      );
      if (onAccent < 4.5) failures.push(`on-accent on accent: ${onAccent.toFixed(2)}`);
      expect(failures).toEqual([]);
    });
  }
});

describe("other themes", () => {
  const themes = readdirSync(join(stylesDir, "themes")).filter((file) => file.endsWith(".css"));
  const known = new Set([...light.keys(), ...dark.keys()]);

  it("exist", () => {
    expect(themes).toContain("compact.css");
  });

  for (const file of themes) {
    it(`${file} only overrides variables theme.css declares, under its data-theme`, () => {
      const name = file.replace(/\.css$/, "");
      const root = postcss.parse(read(`themes/${file}`));
      let count = 0;
      root.walkRules((rule) => {
        for (const selector of rule.selectors) {
          expect(selector).toContain(`[data-theme="${name}"]`);
        }
        rule.walkDecls((decl) => {
          count++;
          expect(known.has(decl.prop), decl.prop).toBe(true);
        });
      });
      expect(count).toBeGreaterThan(0);
    });
  }
});

describe("base.css", () => {
  it("holds no colour or size of its own", () => {
    const base = read("base.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(base).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(base).not.toMatch(/\brgba?\(|\bhsla?\(|\boklch\(/i);
    expect(base).not.toMatch(/\b\d+(\.\d+)?(px|rem|ms)\b/);
  });
});
