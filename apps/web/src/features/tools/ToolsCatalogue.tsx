import type { PublishedToolCatalog, ToolDependency, Workspace } from "@loomcast/contracts";
import { Badge } from "@loomcast/ui/components/badge";
import { Button } from "@loomcast/ui/components/button";
import { Input } from "@loomcast/ui/components/input";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { Toggle } from "@loomcast/ui/components/toggle";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { ChevronRightIcon, FilterXIcon, SearchIcon, WrenchIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { RelativeTime } from "@/components/RelativeTime";
import { Markdown } from "@/features/conversation/Markdown";
import {
  type CatalogCommand,
  type CommandGroup,
  commandCount,
  commandForHash,
  commandOf,
  groupCommands,
  type ToolsFilter,
  toolRowId,
} from "./catalog";
import { toolCatalogQueryOptions } from "./queries";
import { RunCommandDialog } from "./RunCommandDialog";

const SOURCE_TITLES: Record<PublishedToolCatalog["source"], { title: string; about: string }> = {
  "content-machine": {
    title: "Content Machine (cm)",
    about:
      "The CLI that downloads, decodes, analyses, researches, voices and publishes. Every command takes --json.",
  },
};

const KIND_LABELS: Record<ToolDependency["kind"], string> = {
  binary: "Binary",
  model: "Model",
  service: "Service",
  library: "Library",
};

export interface ToolsCatalogueProps {
  workspace?: Pick<Workspace, "id" | "slug" | "status"> | null;
}

/**
 * Studio > Tools: every command production uses, published from Content Machine, by group, with
 * what each does, its flags, outputs and needs, and how this workspace used it; then the engines
 * and binaries they need. A `#tool-<id>` address opens that command's row.
 */
export function ToolsCatalogue({ workspace = null }: ToolsCatalogueProps) {
  // Run appears only on the tools the platform may run, in an active workspace.
  const runAction = (command: CatalogCommand) =>
    workspace !== null && workspace.status === "active" && command.runnable ? (
      <RunCommandDialog command={command} workspace={workspace} />
    ) : null;
  const query = useQuery(toolCatalogQueryOptions(workspace?.id ?? null));
  const catalog = query.data ?? null;
  const [filter, setFilter] = useState<ToolsFilter>({ q: "", usedHere: false });
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const hash = useLocation({ select: (location) => location.hash });
  const groups = useMemo(() => (catalog ? groupCommands(catalog, filter) : []), [catalog, filter]);

  // A link to one command (`#tool-cm.say`, or an old `#tool-cm-say`) opens and shows its row.
  const target = useMemo(
    () => (catalog ? commandForHash(catalog.tools, hash) : null),
    [catalog, hash],
  );
  useEffect(() => {
    if (target === null) return;
    setOpen((current) => new Set(current).add(target));
    const frame = requestAnimationFrame(() =>
      document.getElementById(toolRowId(target))?.scrollIntoView({ block: "center" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [target]);

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <PageHeader
        title="Tools"
        description="Every tool production uses, with its commands and what each does."
        actions={
          catalog ? (
            <p className="text-muted-foreground text-sm">
              cm {catalog.version} · published <RelativeTime value={catalog.publishedAt} />
            </p>
          ) : null
        }
      />
      {query.isPending ? (
        <ToolsSkeleton />
      ) : query.isError ? (
        <ErrorState
          title="Couldn't load the tools"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : catalog === null ? (
        <EmptyState
          icon={WrenchIcon}
          title="No tool catalogue yet"
          description={
            <>
              On the studio Mac, run <code className="font-mono">cm tools sync --yes</code>. The
              catalogue is built from cm's own commands.
            </>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="relative w-full sm:w-72">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                aria-label="Search commands"
                placeholder="Search commands"
                value={filter.q}
                onChange={(event) => setFilter({ ...filter, q: event.target.value })}
                className="pl-8"
              />
            </div>
            <JumpLink target="tools-source">
              Content Machine{" "}
              <span className="text-muted-foreground tabular-nums">{commandCount(catalog)}</span>
            </JumpLink>
            <JumpLink target="tools-engines">
              Engines & binaries{" "}
              <span className="text-muted-foreground tabular-nums">
                {catalog.dependencies.length}
              </span>
            </JumpLink>
            {workspace ? (
              <Toggle
                variant="outline"
                pressed={filter.usedHere}
                onPressedChange={(pressed) => setFilter({ ...filter, usedHere: pressed })}
              >
                Used here
              </Toggle>
            ) : null}
          </div>
          <section
            id="tools-source"
            aria-labelledby="tools-source-title"
            className="flex scroll-mt-4 flex-col gap-(--grid-gap)"
          >
            <div className="flex flex-col gap-1">
              <h2 id="tools-source-title" className="text-heading text-foreground">
                {SOURCE_TITLES[catalog.source].title}
              </h2>
              <p className="text-muted-foreground text-sm">{SOURCE_TITLES[catalog.source].about}</p>
            </div>
            {groups.length === 0 ? (
              <EmptyState
                size="compact"
                icon={FilterXIcon}
                title="No command matches"
                description="Try fewer words, or show every command."
                action={
                  <Button variant="outline" onClick={() => setFilter({ q: "", usedHere: false })}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              groups.map((entry) => (
                <GroupTable
                  key={entry.group.id}
                  entry={entry}
                  open={open}
                  onToggle={toggle}
                  showUsed={workspace !== null}
                  dependencies={catalog.dependencies}
                  runAction={runAction}
                />
              ))
            )}
          </section>
          <Engines dependencies={catalog.dependencies} />
        </>
      )}
    </>
  );
}

/** Scrolls to a section of the page; a plain button, so the address keeps its own hash. */
function JumpLink({ target, children }: { target: string; children: ReactNode }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => document.getElementById(target)?.scrollIntoView({ block: "start" })}
    >
      {children}
    </Button>
  );
}

function GroupTable({
  entry,
  open,
  onToggle,
  showUsed,
  dependencies,
  runAction,
}: {
  entry: CommandGroup;
  open: ReadonlySet<string>;
  onToggle: (id: string) => void;
  showUsed: boolean;
  dependencies: readonly ToolDependency[];
  runAction?: (command: CatalogCommand) => ReactNode;
}) {
  const headingId = `tool-group-${entry.group.id}`;
  return (
    <section
      aria-labelledby={headingId}
      data-tool-group={entry.group.id}
      className="overflow-hidden rounded-xl bg-card shadow-card"
    >
      <div className="flex flex-col gap-0.5 px-(--card-pad) pt-(--card-pad) pb-3">
        <h3 id={headingId} className="font-medium text-base text-foreground">
          {entry.group.title}
        </h3>
        <p className="text-muted-foreground text-sm">{entry.group.description}</p>
      </div>
      <ScrollArea orientation="horizontal">
        <table className="w-full table-fixed border-collapse text-left text-sm">
          <caption className="sr-only">{entry.group.title} commands</caption>
          <thead>
            <tr className="h-9 border-divider border-y text-muted-foreground text-xs">
              <th scope="col" className="pl-(--card-pad) font-medium">
                Command
              </th>
              <th scope="col" className="hidden w-[38%] px-2 font-medium md:table-cell">
                Does
              </th>
              {showUsed ? (
                <th scope="col" className="hidden w-32 px-2 font-medium sm:table-cell">
                  Used
                </th>
              ) : null}
              <th scope="col" className="w-24 pr-(--card-pad) text-right font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {entry.commands.map((command) => (
              <CommandRows
                key={command.id}
                command={command}
                expanded={open.has(command.id)}
                onToggle={() => onToggle(command.id)}
                showUsed={showUsed}
                dependencies={dependencies}
                action={runAction?.(command)}
              />
            ))}
          </tbody>
        </table>
      </ScrollArea>
    </section>
  );
}

function CommandRows({
  command,
  expanded,
  onToggle,
  showUsed,
  dependencies,
  action,
}: {
  command: CatalogCommand;
  expanded: boolean;
  onToggle: () => void;
  showUsed: boolean;
  dependencies: readonly ToolDependency[];
  action: ReactNode;
}) {
  const detailsId = `${toolRowId(command.id)}-details`;
  const planned = command.status === "planned";
  const columns = showUsed ? 4 : 3;
  return (
    <Fragment>
      <tr
        id={toolRowId(command.id)}
        data-tool={command.id}
        data-planned={planned || undefined}
        className={cn(
          "scroll-mt-16 border-divider border-t align-top first:border-t-0",
          planned && "text-muted-foreground",
        )}
      >
        <td className="py-2.5 pl-(--card-pad)">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={onToggle}
            className="flex w-full min-w-0 items-start gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRightIcon
              aria-hidden="true"
              className={cn(
                "mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
                expanded && "rotate-90",
              )}
            />
            <span className="flex min-w-0 flex-col gap-1">
              <code
                className={cn(
                  "font-mono text-xs [overflow-wrap:anywhere]",
                  planned ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {command.usageLine}
              </code>
              <span className="flex flex-wrap items-center gap-1.5">
                {command.aliases.map((alias) => (
                  <span key={alias} className="font-mono text-muted-foreground text-xs">
                    {alias}
                  </span>
                ))}
                {planned ? <Badge variant="outline">Planned</Badge> : null}
              </span>
              <span className="text-text-2 text-xs md:hidden">{command.summary}</span>
            </span>
          </button>
        </td>
        <td className="hidden px-2 py-2.5 text-text-2 md:table-cell">{command.summary}</td>
        {showUsed ? (
          <td className="hidden px-2 py-2.5 text-muted-foreground text-xs tabular-nums sm:table-cell">
            {command.used && command.used.items > 0 ? (
              <>
                {command.used.items} {command.used.items === 1 ? "item" : "items"}
                {command.used.lastUsedAt ? (
                  <>
                    {" · "}
                    <RelativeTime value={command.used.lastUsedAt} />
                  </>
                ) : null}
              </>
            ) : (
              "n/a"
            )}
          </td>
        ) : null}
        <td className="py-2 pr-(--card-pad) text-right">{action}</td>
      </tr>
      <tr id={detailsId} hidden={!expanded} className="border-divider border-t bg-muted/40">
        <td colSpan={columns} className="px-(--card-pad) py-3">
          {expanded ? <CommandDetails command={command} dependencies={dependencies} /> : null}
        </td>
      </tr>
    </Fragment>
  );
}

/** What an expanded row shows: description, flags, subcommands, outputs, needs and its doc. */
function CommandDetails({
  command,
  dependencies,
}: {
  command: CatalogCommand;
  dependencies: readonly ToolDependency[];
}) {
  const byId = new Map(dependencies.map((dependency) => [dependency.id, dependency.name]));
  return (
    <div className="grid gap-4 text-sm lg:grid-cols-2">
      {command.descriptionMd ? (
        <div className="lg:col-span-2">
          <Markdown text={command.descriptionMd} className="leading-relaxed" />
        </div>
      ) : null}
      <DetailBlock title="Flags">
        {command.flags.length === 0 ? (
          <p className="text-muted-foreground">None.</p>
        ) : (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
            {command.flags.map((flag) => (
              <Fragment key={flag.name}>
                <dt className="font-mono text-foreground text-xs">
                  --{flag.name}
                  {flag.short ? `, -${flag.short}` : ""}
                </dt>
                <dd className="text-text-2">
                  {flag.description}{" "}
                  <span className="text-muted-foreground text-xs">
                    ({flag.type}
                    {flag.default !== null ? `, default ${flag.default}` : ""})
                  </span>
                </dd>
              </Fragment>
            ))}
          </dl>
        )}
      </DetailBlock>
      <DetailBlock title="Subcommands">
        {command.subcommands.length === 0 ? (
          <p className="text-muted-foreground">None.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {command.subcommands.map((sub) => (
              <li key={sub.id}>
                <code className="font-mono text-foreground text-xs">{sub.usage}</code>
                <span className="text-text-2"> {sub.summary}</span>
              </li>
            ))}
          </ul>
        )}
      </DetailBlock>
      <DetailBlock title="Writes">
        {command.outputs.length === 0 ? (
          <p className="text-muted-foreground">Nothing declared.</p>
        ) : (
          <ul className="flex flex-col gap-1 font-mono text-text-2 text-xs">
            {command.outputs.map((output) => (
              <li key={output} className="[overflow-wrap:anywhere]">
                {output}
              </li>
            ))}
          </ul>
        )}
      </DetailBlock>
      <DetailBlock title="Needs">
        {command.needs.length === 0 ? (
          <p className="text-muted-foreground">Nothing else.</p>
        ) : (
          <p className="text-text-2">{command.needs.map((id) => byId.get(id) ?? id).join(" · ")}</p>
        )}
        {command.docs ? (
          <p className="mt-2 text-muted-foreground text-xs">
            Docs: <code className="font-mono">{command.docs}</code> in Content Machine
          </p>
        ) : null}
      </DetailBlock>
    </div>
  );
}

function DetailBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">{title}</h4>
      {children}
    </div>
  );
}

/** The engines, models, services and libraries the commands need, as cards of one size. */
function Engines({ dependencies }: { dependencies: readonly ToolDependency[] }) {
  if (dependencies.length === 0) return null;
  return (
    <section
      id="tools-engines"
      aria-labelledby="tools-engines-title"
      className="flex scroll-mt-4 flex-col gap-(--grid-gap)"
    >
      <h2 id="tools-engines-title" className="text-heading text-foreground">
        Engines & binaries
      </h2>
      <ul
        aria-label="Engines & binaries"
        className="grid grid-cols-[repeat(auto-fill,minmax(min(16rem,100%),1fr))] gap-(--grid-gap)"
      >
        {dependencies.map((dependency) => (
          <li
            key={dependency.id}
            data-engine={dependency.id}
            className="flex h-full min-w-0 flex-col gap-2 rounded-xl bg-card p-(--card-pad) shadow-card"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 truncate font-medium text-foreground">
                {dependency.url ? (
                  <a
                    href={dependency.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="rounded-sm underline decoration-border underline-offset-2 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {dependency.name}
                  </a>
                ) : (
                  dependency.name
                )}
              </span>
              <Badge variant="secondary" className="ml-auto shrink-0">
                {KIND_LABELS[dependency.kind]}
              </Badge>
            </div>
            <p className="line-clamp-3 text-sm text-text-2">{dependency.summary}</p>
            <p className="mt-auto truncate text-muted-foreground text-xs">
              {dependency.usedBy.length > 0
                ? `Needed by ${dependency.usedBy.map(commandOf).join(" · ")}`
                : "Used by skills directly"}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ToolsSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-(--grid-gap)">
      <Skeleton className="h-(--control-h) w-72" />
      {[0, 1].map((group) => (
        <div
          key={group}
          className="flex flex-col gap-3 rounded-xl bg-card p-(--card-pad) shadow-card"
        >
          <Skeleton className="h-4 w-40" />
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-10 w-full" />
          ))}
        </div>
      ))}
    </div>
  );
}
