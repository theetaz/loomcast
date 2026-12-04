import type { ContentItem } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useRef, useState } from "react";
import { ErrorState } from "@/components/ErrorState";
import { MessagesSkeleton } from "@/features/conversation/MessagesSkeleton";
import { createConversationStore } from "@/features/conversation/store";
import { useConversationLive } from "@/features/conversation/use-conversation-live";
import { useWorkspace } from "@/features/workspace/queries";
import { itemConversationQueryOptions } from "./queries";

// The thread brings the markdown renderer; it loads with the chat, not with the page.
const ConversationThread = lazy(() =>
  import("@/features/conversation/ConversationThread").then((module) => ({
    default: module.ConversationThread,
  })),
);

const noop = () => {};

/**
 * The item's own conversation with the producer (`content.conversation`), in the same thread,
 * streaming and composer as the workspace chat. The thread scrolls inside; the caller sets the
 * height (a column beside the tabs, or the Chat tab).
 */
export function ItemChat({ item, className }: { item: ContentItem; className?: string }) {
  const conversation = useQuery(itemConversationQueryOptions(item.id));
  const workspace = useWorkspace(item.workspaceId);
  const [store] = useState(createConversationStore);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  useConversationLive(item.workspaceId, store, conversation.data?.id);

  const failed = conversation.isError ? conversation : workspace.isError ? workspace : null;

  return (
    <section
      aria-labelledby="item-chat-heading"
      className={cn(
        "flex min-h-0 flex-col overflow-hidden rounded-xl bg-card shadow-card",
        className,
      )}
    >
      <div className="flex shrink-0 items-center border-divider border-b px-(--card-pad) py-3.5">
        <h2 id="item-chat-heading" className="text-heading">
          Producer chat
        </h2>
        <span className="ml-auto truncate pl-3 text-small text-muted-foreground">
          About this video
        </span>
      </div>
      {failed ? (
        <ErrorState
          size="compact"
          className="flex-1"
          title="Couldn't open the chat"
          error={failed.error}
          onRetry={() => void failed.refetch()}
          retrying={failed.isFetching}
        />
      ) : conversation.data && workspace.data ? (
        <Suspense fallback={<MessagesSkeleton />}>
          <ConversationThread
            workspace={workspace.data}
            conversation={conversation.data}
            store={store}
            onConversationCreated={noop}
            composerRef={composerRef}
          />
        </Suspense>
      ) : (
        <MessagesSkeleton />
      )}
    </section>
  );
}
