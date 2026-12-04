import type { KbEntry, Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { StatusPill } from "@loomcast/ui/components/StatusPill";
import { SectionCard } from "@loomcast/ui/components/section-card";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, MessagesSquareIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { PlatformDot, platformLabel, sortChannels } from "@/features/channels/platforms";
import { channelsQueryOptions } from "@/features/channels/queries";
import { conversationTitle } from "@/features/conversation/messages";
import { conversationsQueryOptions } from "@/features/conversation/queries";
import { KIND_META } from "@/features/kb/kinds";

const RECENT_LIMIT = 5;

/** A hairline row inside a flush card: full-width link, keyboard focus drawn inside. */
export const rowLinkClassName =
  "flex min-h-11 items-center gap-3 px-(--card-pad) py-1.5 outline-none transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** A card's quiet "open" action: a ghost button wrapping the link, with a chevron after it. */
function OpenLink({ children }: { children: ReactElement }) {
  return (
    <Button asChild variant="ghost" size="sm">
      {children}
    </Button>
  );
}

function Chevron() {
  return <ChevronRightIcon aria-hidden="true" />;
}

function Quiet({ children }: { children: ReactNode }) {
  return (
    <p className="px-(--card-pad) pb-(--card-pad) text-sm text-muted-foreground">{children}</p>
  );
}

const SKELETON_KEYS = ["a", "b", "c", "d", "e"] as const;

/**
 * Placeholder rows built like the real ones: a hairline above a `min-h-11` row, as the list item's
 * border sits above its link. Lists show up to `RECENT_LIMIT` rows, so that is how many it draws.
 */
export function RowsSkeleton({ rows = RECENT_LIMIT }: { rows?: number }) {
  return (
    <div aria-hidden="true">
      {SKELETON_KEYS.slice(0, rows).map((key, index) => (
        <div key={key} className="border-divider border-t">
          <div className="flex h-11 items-center gap-3 px-(--card-pad)">
            <Skeleton className="size-4 rounded-sm" />
            <Skeleton className={cn("h-3", index % 2 ? "w-2/5" : "w-3/5")} />
            <Skeleton className="ml-auto h-3 w-8" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The latest knowledge entries, newest first. */
export function RecentKnowledge({
  workspace,
  entries,
  query,
}: {
  workspace: Workspace;
  entries: readonly KbEntry[] | undefined;
  query: {
    isPending: boolean;
    isError: boolean;
    isFetching: boolean;
    error: unknown;
    refetch: () => unknown;
  };
}) {
  return (
    <SectionCard
      title="Recent knowledge"
      flush
      action={
        <OpenLink>
          <Link to="/w/$workspace/kb" params={{ workspace: workspace.slug }}>
            Open knowledge
            <Chevron />
          </Link>
        </OpenLink>
      }
    >
      {query.isPending ? (
        <RowsSkeleton />
      ) : query.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load the knowledge base"
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !entries?.length ? (
        <Quiet>Nothing saved yet. Add ideas, references and decisions in Knowledge.</Quiet>
      ) : (
        <ul aria-label="Recent knowledge">
          {entries.slice(0, RECENT_LIMIT).map((entry) => {
            const meta = KIND_META[entry.kind];
            const Icon = meta.icon;
            return (
              <li key={entry.id} className="border-divider border-t">
                <Link
                  to="/w/$workspace/kb/$entryId"
                  params={{ workspace: workspace.slug, entryId: entry.id }}
                  className={rowLinkClassName}
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="sr-only">{meta.label}:</span>
                  <span className="min-w-0 flex-1 truncate text-foreground text-sm">
                    {entry.title}
                  </span>
                  <RelativeTime
                    value={entry.updatedAt}
                    className="shrink-0 text-muted-foreground text-xs"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

/** The latest conversations, each opening in Ideas chat. */
export function RecentConversations({ workspace }: { workspace: Workspace }) {
  const conversations = useQuery(conversationsQueryOptions(workspace.id));
  return (
    <SectionCard
      title="Recent conversations"
      flush
      action={
        <OpenLink>
          <Link to="/w/$workspace/chat" params={{ workspace: workspace.slug }}>
            Open chat
            <Chevron />
          </Link>
        </OpenLink>
      }
    >
      {conversations.isPending ? (
        <RowsSkeleton />
      ) : conversations.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load the conversations"
          error={conversations.error}
          onRetry={() => void conversations.refetch()}
          retrying={conversations.isFetching}
        />
      ) : conversations.data.length === 0 ? (
        <Quiet>No conversations yet. Start one in Ideas chat.</Quiet>
      ) : (
        <ul aria-label="Recent conversations">
          {conversations.data.slice(0, RECENT_LIMIT).map((conversation) => (
            <li key={conversation.id} className="border-divider border-t">
              <Link
                to="/w/$workspace/chat"
                params={{ workspace: workspace.slug }}
                search={{ conversation: conversation.id }}
                className={rowLinkClassName}
              >
                <MessagesSquareIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate text-foreground text-sm">
                  {conversationTitle(conversation)}
                </span>
                <RelativeTime
                  value={conversation.lastMessageAt ?? conversation.createdAt}
                  className="shrink-0 text-muted-foreground text-xs"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** Where the workspace publishes: each channel with its platform and status. */
export function ChannelsCard({ workspace }: { workspace: Workspace }) {
  const channels = useQuery(channelsQueryOptions(workspace.id));
  const list = sortChannels(channels.data?.items ?? []);
  const params = { workspace: workspace.slug };
  return (
    <SectionCard
      title="Channels"
      flush
      action={
        <OpenLink>
          <Link to="/w/$workspace/settings/channels" params={params}>
            Manage
            <Chevron />
          </Link>
        </OpenLink>
      }
    >
      {channels.isPending ? (
        <RowsSkeleton rows={2} />
      ) : channels.isError ? (
        <ErrorState
          size="compact"
          title="Couldn't load the channels"
          error={channels.error}
          onRetry={() => void channels.refetch()}
          retrying={channels.isFetching}
        />
      ) : list.length === 0 ? (
        <Quiet>No channels yet. Connect this workspace's accounts in its channel settings.</Quiet>
      ) : (
        <ul aria-label="Workspace channels">
          {list.map((channel) => (
            <li key={channel.id} className="border-divider border-t">
              <Link
                to="/w/$workspace/calendar"
                params={params}
                search={{ channels: channel.id }}
                className={rowLinkClassName}
              >
                <PlatformDot platform={channel.platform} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-foreground text-sm">{channel.displayName}</span>
                  <span className="text-muted-foreground text-xs">
                    {platformLabel(channel.platform)}
                  </span>
                </span>
                <StatusPill kind="channel" status={channel.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
