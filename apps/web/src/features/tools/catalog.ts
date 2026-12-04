import type {
  PublishedToolCatalog,
  ToolCatalogTool,
  ToolCatalogUsage,
  ToolGroup,
} from "@loomcast/contracts";

// The Tools catalogue as the page reads it, kept apart from the page so it can be tested without
// rendering.

/**
 * A catalogue command as the page shows it. The served entry names its usage line `usage` and
 * the workspace's use of it `used`; an older answer put the use under `usage` and sent no line,
 * so both shapes read here.
 */
export interface CatalogCommand extends Omit<ToolCatalogTool, "usage"> {
  /** The usage line, such as `cm analyze <url|item-dir|video-file>`. */
  usageLine: string;
  /** How this workspace's reports used it; null outside a workspace. */
  used: ToolCatalogUsage | null;
}

function isUsage(value: unknown): value is ToolCatalogUsage {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { items?: unknown }).items === "number"
  );
}

/** A command id as typed: `cm.reel.check` is `cm reel check`. */
export function commandOf(id: string): string {
  return id.startsWith("cm.") ? id.replaceAll(".", " ") : id;
}

export function readCommand(tool: ToolCatalogTool): CatalogCommand {
  const raw = tool as unknown as { usage?: unknown; used?: unknown };
  const { usage: _usage, ...rest } = tool as ToolCatalogTool & { used?: unknown };
  return {
    ...(rest as Omit<ToolCatalogTool, "usage">),
    usageLine: typeof raw.usage === "string" ? raw.usage : commandOf(tool.id),
    used: isUsage(raw.used) ? raw.used : isUsage(raw.usage) ? raw.usage : null,
  };
}

/** The anchor of a command's row: `tool-cm.say`. */
export function toolRowId(id: string): string {
  return `tool-${id}`;
}

/** The old Skills & tools anchors joined words with hyphens: `tool-cm-say`. */
function legacyAnchor(id: string): string {
  return `tool-${id.replace(/[^a-z0-9]+/g, "-")}`;
}

/** The command an address's hash points at, also through an old `#tool-cm-say` link. */
export function commandForHash(
  commands: readonly Pick<CatalogCommand, "id">[],
  hash: string,
): string | null {
  const anchor = hash.replace(/^#/, "");
  if (!anchor.startsWith("tool-")) return null;
  const exact = commands.find((command) => toolRowId(command.id) === anchor);
  if (exact) return exact.id;
  return commands.find((command) => legacyAnchor(command.id) === anchor)?.id ?? null;
}

export interface CommandGroup {
  group: ToolGroup;
  commands: CatalogCommand[];
}

export interface ToolsFilter {
  q: string;
  usedHere: boolean;
}

function matches(command: CatalogCommand, filter: ToolsFilter): boolean {
  if (filter.usedHere && (command.used?.items ?? 0) === 0) return false;
  const q = filter.q.trim().toLowerCase();
  if (!q) return true;
  return [command.id, command.usageLine, command.summary, ...command.aliases].some((text) =>
    text.toLowerCase().includes(q),
  );
}

/**
 * The catalogue's commands by group, in the catalogue's group order, keeping only the commands a
 * filter matches and only the groups with one left.
 */
export function groupCommands(
  catalog: Pick<PublishedToolCatalog, "groups" | "tools">,
  filter: ToolsFilter,
): CommandGroup[] {
  const commands = catalog.tools.map(readCommand);
  return catalog.groups.flatMap((group) => {
    const kept = commands.filter(
      (command) => command.group === group.id && matches(command, filter),
    );
    return kept.length > 0 ? [{ group, commands: kept }] : [];
  });
}

/** How many commands the catalogue lists, planned ones included. */
export function commandCount(catalog: Pick<PublishedToolCatalog, "tools">): number {
  return catalog.tools.length;
}
