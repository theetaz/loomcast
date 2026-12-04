# Loomcast design guide

How the web app looks and how to build a page that fits. The approved reference is the v4
mockup: calm, neutral greys, colour only where it means something, hairline borders, quiet
buttons, real thumbnails and logos, room to breathe.

## One theme file

`src/styles/theme.css` holds every visual value as a CSS custom property. Components never
hard-code a colour or a size: they use Tailwind utilities, which the `@theme inline` block at
the end of that file maps to the variables. `src/styles/base.css` only wires variants and
motion rules and holds no values (a test checks this).

| Group | Variables | Tailwind |
|---|---|---|
| Raw palette (light on `:root`, dark on `.dark`) | `--lc-bg` app frame, `--lc-side`, `--lc-panel` page, `--lc-surface` cards, `--lc-surface-2/3`, `--lc-popover`, `--lc-border(-strong)`, `--lc-divider`, `--lc-text`, `--lc-text-2/3`, `--lc-text-4` (decoration only), `--lc-accent`, `--lc-on-accent`, `--lc-green/amber/red/blue/violet/gray`, `--lc-ember`, `--lc-media`, `--lc-scrim`, `--lc-channel-*`, shadows | via the contract below |
| shadcn contract | `--background --foreground --card --popover --primary --secondary --muted --muted-foreground --accent --destructive --border --input --ring --sidebar-*` | `bg-card`, `text-muted-foreground`, `border-border`, … |
| Status | `--success --warning --info`, `--lc-*` hues | `text-success`, `bg-status-green`, … |
| Charts | `--chart-1` … `--chart-5`, `--chart-grid`, `--chart-axis` | `fill-chart-1`, `stroke-chart-grid`, `var(--chart-1)` |
| Extras | | `text-text-2`, `bg-divider`, `bg-accent-soft`, `bg-app`, `bg-media`, `text-media-foreground`, `bg-scrim`, `bg-channel-facebook` … |
| Fonts and type | `--lc-font-sans/mono`, `--lc-text-2xs` 11 · `xs` 12 · `sm` 13 · `base` 14 · `lg` 15 · `xl` 20 · `2xl` 26 | `text-xs` … `text-2xl`; roles `text-display` (page title), `text-title`, `text-heading` (card title), `text-body`, `text-control`, `text-small`, `text-mono` |
| Shape | `--radius` (cards); `rounded-md` = 0.8×, `rounded-sm` = 0.6×, `rounded-xl` = 1.2×; `--lc-radius-logo` | `rounded-*`, `rounded-logo` |
| Density | `--lc-spacing-unit` (every `p-*`, `gap-*`, `size-*`), `--control-h(-sm/-lg)`, `--control-px`, `--nav-item-h`, `--menu-item-h`, `--row-h`, `--topbar-h`, `--card-pad`, `--page-pad`, `--grid-gap` | `h-(--control-h)`, `p-(--card-pad)`, `gap-(--grid-gap)` |
| Layout | `--sidebar-w(-mobile/-icon)`, `--content-max`, `--rail-w`, `--chart-h(-sm/-lg)`, `--spark-h` | `max-w-(--content-max)`, `h-(--chart-h)` |
| Shadows | `--lc-shadow-card` (includes the hairline), `-pop`, `-raised`, `-button`, `-media` | `shadow-card`, `shadow-pop`, … |
| Motion | `--lc-ease*`, `--lc-duration-*` | `duration-menu-in`, `ease-out`, `pressable` |

Every text colour clears 4.5:1 on every surface in both modes (`test/tokens.test.ts`). In dark
mode the accent is light enough to read as text, so primary buttons carry dark ink.

Light and dark: the `dark` class on `<html>`, driven by `lib/theme.ts` (`useTheme`).

### Adding a theme

1. Copy `src/styles/themes/compact.css` to `src/styles/themes/<name>.css`. Redeclare only what
   changes, under `:root[data-theme="<name>"]`, and colours again under
   `:root[data-theme="<name>"].dark`.
2. Import it in `src/styles.css` and add the name to `THEME_NAMES` in `lib/theme.ts`.
3. Apply it with `setThemeName("<name>")`, or `localStorage["loomcast-theme-name"] = "<name>"`
   and reload. `test/tokens.test.ts` checks it only overrides variables theme.css declares.

## Components

Import from `@loomcast/ui/components/<file>`. All are shadcn (new-york, Radix) restyled to the
theme.

| Need | Use |
|---|---|
| Actions | `button`: one `default` (primary) per view; `outline` for the rest; `ghost` in rows and toolbars; icon-only buttons need `aria-label` |
| Page section | `section-card` `SectionCard` (title, `note`, `action`, `flush` for edge-to-edge tables and lists); `card` for anything custom |
| KPI figures | `stat-tile` `StatGroup` + `StatTile` + `Delta`; `sparkline` `Sparkline` inside a tile |
| Charts | `chart` `ChartContainer`, `ChartTooltip(Content)`, `ChartLegend(Content)` |
| Tables | `table` (hairline rows at `--row-h`, figures `tnum` and right-aligned) |
| Choose one of a few (period, view) | `toggle-group` (segmented by default; `appearance="outline"` joins buttons); `tabs` for page sections (`variant="line"`) |
| Status | `StatusPill` (label beside a tone dot), `StatusDot` (`kind`+`status`, or `tone`) |
| Empty places | `empty` primitives; in the app, `EmptyState` / `ErrorState` |
| Forms | `input`, `input-group` (icons, hints, buttons inside the field), `textarea`, `select`, `checkbox`, `radio-group`, `switch`, `label` |
| Overlays | `dialog`, `alert-dialog`, `sheet`, `popover`, `hover-card` (previews only), `dropdown-menu`, `context-menu` (same items on right-click), `tooltip`, `command` |
| Misc | `badge` (counts), `kbd`, `progress`, `breadcrumb`, `avatar`, `skeleton`, `separator`, `scroll-area` (every scrolling region) |

App-level blocks (`apps/web/src/components/`): `PageHeader`, `EmptyState`, `ErrorState`,
`RelativeTime`, and `layout/PageColumn` (`PageColumn`, `PageState`, `columnBleed`).

## Page patterns

- **Page**: the app layout renders every page inside the one content column (`PageColumn`), so a
  page starts with `<PageHeader title description actions />` and never sets its own width. One
  h1 per page (`text-display`), one line of context in `text-muted-foreground`. A page that is a
  single state (loading, not found, an error) wraps it in `PageState` to centre it.
- **Rhythm**: sections are `gap-(--grid-gap)` apart; inside a card, content is
  `p-(--card-pad)`; rows inside a card are split by `border-divider` hairlines, not boxes.
- **Section card**: `SectionCard title="Needs attention" note="5" action={<Button variant="ghost" size="sm">Open</Button>}`.
- **KPI row**: one `StatGroup` of 2–4 `StatTile`s; figures from the API only.
- **Segmented control**: `ToggleGroup type="single" aria-label="Period"` with 2–4 items.
- **Status dot**: `StatusPill` in lists; `StatusDot` with the status said in the row's text.
- **Empty state**: quiet icon, one line of what is missing, one of what to do, one action.
- **Loading**: `Skeleton` shapes the size of the real content, so nothing shifts.
- **Two columns**: main column plus a `w-(--rail-w)` rail on `xl`, stacked below.

## Charts

- Always shadcn charts: Recharts inside `ChartContainer`. No hand-drawn SVG charts.
- Colours come from the config: `{ views: { label: "Views", color: "var(--chart-1)" } }`, then
  `fill="var(--color-views)"`. Series 1 leads; use 2–5 in order; never a hex.
- Grid and axes are styled by the container (`--chart-grid`, `--chart-axis`); keep the grid
  horizontal only, axes without lines, `tickLine={false}`.
- Label values: a tooltip (`ChartTooltipContent`) on every chart, and a legend
  (`ChartLegendContent`) when there is more than one series. Say the headline figure in text
  next to the chart.
- Height from `h-(--chart-h)` (or `-sm`/`-lg`) with `aspect-auto`. Set
  `isAnimationActive={false}` when the chart updates live.

## Don'ts

- No hex, rgb or px colour values in components; no inline styles for visual values.
- No rows of pill chips; use a segmented control, a select or plain text.
- No loud banners or tinted alert boxes for system state; it lives at the foot of the sidebar.
- No dense data walls: show the few figures that matter, link to the detail.
- No colour without meaning: neutral icons, neutral active states.
- No `text-text-4` (or `--lc-text-4`) for text; it is decoration only.
- No invented or illustrative numbers.
