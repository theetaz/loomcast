import {
  RUNNABLE_TOOLS,
  type RunnableTool,
  type StudioRun,
  type StudioSource,
  toolRegistry,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
import {
  BookmarkPlusIcon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";
import { formatClock } from "./format";
import { sourcesForTool } from "./RunToolDialog";

const PLATFORM_TONES: Record<string, StatusTone> = {
  instagram: "violet",
  facebook: "blue",
  youtube: "red",
  tiktok: "gray",
  threads: "gray",
  x: "gray",
};

/** A link without its scheme and `www.`: `instagram.com/reel/DAbc…`. */
export function shortLink(url: string): string {
  return url.replace(/^https?:\/\/(www\.|m\.)?/, "").replace(/\/$/, "");
}

/** What a source is and what the tools measured on it, for its second line. */
export function sourceFacts(source: StudioSource): string[] {
  const { facts } = source;
  return [
    source.url ? shortLink(source.url) : source.kind === "upload" ? "Uploaded file" : null,
    facts.handle && `@${facts.handle}` !== source.title ? `@${facts.handle}` : null,
    facts.durationMs !== undefined ? formatClock(facts.durationMs) : null,
    facts.width && facts.height ? `${facts.width}×${facts.height}` : null,
    facts.shots !== undefined ? `${facts.shots} shots` : null,
    facts.words !== undefined ? `${facts.words} words` : null,
  ].filter((part): part is string => Boolean(part));
}

/** The runnable tools that accept a source, in the registry's order: Download, Decode, Analyse. */
export function toolsForSource(source: StudioSource): RunnableTool[] {
  return RUNNABLE_TOOLS.filter((tool) => sourcesForTool(tool, [source]).length > 0);
}

export interface SourceRowProps {
  source: StudioSource;
  runs: readonly StudioRun[];
  readOnly: boolean;
  /** Starts a tool on the source; null while that tool is being started. */
  onRun: (tool: RunnableTool) => void;
  starting: RunnableTool | null;
  onRemove: () => void;
  onSaveToKnowledge: () => void;
  /** Opens the options form of a tool for this source. */
  onRunWithOptions: (tool: RunnableTool) => void;
  /** Its runs, newest first. */
  children?: ReactNode;
}

/**
 * One source: platform, title, link and facts, the tools that run on it, a menu, then its runs.
 */
export function SourceRow({
  source,
  runs,
  readOnly,
  onRun,
  starting,
  onRemove,
  onSaveToKnowledge,
  onRunWithOptions,
  children,
}: SourceRowProps) {
  const tools = toolsForSource(source);
  const facts = sourceFacts(source);
  const tone = source.platform ? (PLATFORM_TONES[source.platform] ?? "gray") : "gray";

  return (
    <li
      aria-label={source.title}
      data-source-id={source.id}
      className="flex flex-col gap-2 border-divider border-b px-(--card-pad) py-3 last:border-b-0"
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="flex min-w-0 items-center gap-2">
            <StatusDot tone={tone} />
            <span className="truncate font-medium text-body text-foreground">{source.title}</span>
            {source.platform ? <span className="sr-only">{`on ${source.platform}`}</span> : null}
          </p>
          {facts.length > 0 ? (
            <p className="truncate text-small text-muted-foreground tabular-nums">
              {facts.join(" · ")}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {readOnly
            ? null
            : [...tools].reverse().map((tool) => (
                <Button
                  key={tool}
                  size="sm"
                  variant="outline"
                  disabled={starting !== null}
                  aria-label={`${toolRegistry[tool].label} ${source.title}`}
                  onClick={() => onRun(tool)}
                >
                  {toolRegistry[tool].label}
                </Button>
              ))}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={`More for ${source.title}`}>
                <EllipsisIcon aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {source.url ? (
                <>
                  <DropdownMenuItem asChild>
                    <a href={source.url} target="_blank" rel="noopener noreferrer">
                      <ExternalLinkIcon aria-hidden="true" />
                      Open original
                    </a>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => void navigator.clipboard?.writeText(source.url ?? "")}
                  >
                    <CopyIcon aria-hidden="true" />
                    Copy link
                  </DropdownMenuItem>
                  {readOnly ? null : (
                    <DropdownMenuItem onSelect={onSaveToKnowledge}>
                      <BookmarkPlusIcon aria-hidden="true" />
                      Save to Knowledge
                    </DropdownMenuItem>
                  )}
                </>
              ) : null}
              {readOnly
                ? null
                : tools.map((tool) => (
                    <DropdownMenuItem key={tool} onSelect={() => onRunWithOptions(tool)}>
                      <SlidersHorizontalIcon aria-hidden="true" />
                      {`${toolRegistry[tool].label} with options…`}
                    </DropdownMenuItem>
                  ))}
              {readOnly ? null : (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                    <Trash2Icon aria-hidden="true" />
                    Remove
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {runs.length > 0 ? (
        <ol
          aria-label={`Runs on ${source.title}`}
          className="ml-1 flex flex-col gap-1 border-border border-l pl-3"
        >
          {children}
        </ol>
      ) : null}
    </li>
  );
}
