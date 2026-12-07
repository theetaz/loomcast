import type {
  ChatModelId,
  Conversation,
  JobSummary,
  Message,
  ProgressStepKey,
  Workspace,
} from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { ScrollArea } from "@loomcast/ui/components/scroll-area";
import { cn } from "@loomcast/ui/lib/cn";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownIcon, MessagesSquareIcon, SparklesIcon } from "lucide-react";
import { type ReactNode, type Ref, useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { devicesQueryOptions, summarizeStudio } from "@/features/devices/queries";
import { api, errorMessage } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { Composer } from "./Composer";
import { JobStatusLine } from "./JobStatusLine";
import { describeJob, isTerminal, type StudioAvailability } from "./job-status";
import { DraftMessage, TimelineEntry } from "./MessageItem";
import { MessagesSkeleton } from "./MessagesSkeleton";
import { buildTimeline, hasOutsideSources, type PendingMessage, type SendVia } from "./messages";
import {
  addConversation,
  cacheJob,
  cacheMessage,
  jobQueryOptions,
  messagesQueryOptions,
  touchConversation,
} from "./queries";
import { useStickToBottom } from "./scroll";
import { type ConversationStore, type StreamDraft, useConversationStore } from "./store";

/** The job that answers the latest message: tracked in this tab, or read from the messages. */
export function latestJobId(
  messages: readonly Pick<Message, "jobId">[],
  tracked: string | undefined,
): string | undefined {
  if (tracked) return tracked;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const jobId = messages[index]?.jobId;
    if (jobId) return jobId;
  }
  return undefined;
}

/** The text that started a job, so Retry can send it again. */
export function promptFor(
  messages: readonly Message[],
  jobId: string,
  remembered: string | undefined,
): string | undefined {
  if (remembered) return remembered;
  const user = messages.filter((message) => message.role === "user");
  return (user.find((message) => message.jobId === jobId) ?? user.at(-1))?.content.text;
}

function useStudioAvailability(conversation: Conversation | undefined): StudioAvailability {
  const devices = useQuery(devicesQueryOptions());
  if (!devices.isSuccess) return "unknown";
  // A conversation that has a producer session waits for the studio agent that holds it.
  if (conversation?.deviceId) {
    const device = devices.data.find((item) => item.id === conversation.deviceId);
    if (device) return device.online ? "online" : "offline";
  }
  return summarizeStudio(devices.data).state;
}

const EMPTY_MESSAGES: Message[] = [];

export interface ConversationThreadProps {
  workspace: Workspace;
  /** Undefined until the workspace has a conversation; the first message starts one. */
  conversation: Conversation | undefined;
  store: ConversationStore;
  onConversationCreated: (conversation: Conversation) => void;
  composerRef: Ref<HTMLTextAreaElement>;
  /** In a project's chat, the stage the owner is looking at; sent with each message. */
  stage?: ProgressStepKey | undefined;
  /** Shown when the thread has no messages yet. */
  emptyDescription?: string;
  /** In a project's chat, the model chosen for the next turns; `default` sends none. */
  model?: ChatModelId | undefined;
  /** Beside the send button, such as the model menu. */
  composerTools?: ReactNode;
}

/** One conversation: its messages, the streaming reply, the job status and the composer. */
export function ConversationThread({
  workspace,
  conversation,
  store,
  onConversationCreated,
  composerRef,
  stage,
  model,
  composerTools,
  emptyDescription = "Ask the studio agent anything about this workspace. Replies stream in here.",
}: ConversationThreadProps) {
  const queryClient = useQueryClient();
  const conversationId = conversation?.id ?? "";
  const messagesQuery = useQuery({
    ...messagesQueryOptions(conversationId),
    enabled: Boolean(conversation),
  });
  const messages = messagesQuery.data ?? EMPTY_MESSAGES;

  const allPending = useConversationStore(store, (state) => state.pending);
  const sentVia = useConversationStore(store, (state) => state.sentVia);
  const drafts = useConversationStore(store, (state) => state.drafts);
  const tracked = useConversationStore(store, (state) => state.jobs[conversationId]?.jobId);
  const prompts = useConversationStore(store, (state) => state.prompts);

  const pending = useMemo(
    () => allPending.filter((item) => item.conversationId === conversationId),
    [allPending, conversationId],
  );
  const timeline = useMemo(
    () => buildTimeline(messages, pending, sentVia),
    [messages, pending, sentVia],
  );
  // Once someone writes from a Mac terminal or an MCP client, every message names its source.
  const showWeb = useMemo(() => hasOutsideSources(messages), [messages]);
  const threadDrafts = useMemo(
    () => Object.values(drafts).filter((draft) => draft.conversationId === conversationId),
    [drafts, conversationId],
  );

  const jobId = latestJobId(messages, tracked);
  const jobQuery = useQuery({ ...jobQueryOptions(jobId ?? ""), enabled: Boolean(jobId) });
  const job = jobQuery.data;
  const activity = useConversationStore(store, (state) =>
    jobId ? state.activity[jobId] : undefined,
  );
  const studio = useStudioAvailability(conversation);
  const view = job
    ? describeJob(job, {
        studio,
        activity: activity ?? null,
        streaming: threadDrafts.some((draft) => draft.jobId === job.id),
      })
    : null;

  // Scrolling -------------------------------------------------------------

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const { pinned, scrollToBottom } = useStickToBottom(
    scrollRef,
    contentRef,
    `${conversationId}:${messagesQuery.isSuccess}`,
  );

  // Sending ---------------------------------------------------------------

  const [sending, setSending] = useState(false);

  const post = useCallback(
    async (message: PendingMessage) => {
      setSending(true);
      let targetId = message.conversationId;
      try {
        if (!targetId) {
          const created = await api.request("conversations.create", {
            params: { workspaceId: workspace.id },
            body: {},
          });
          addConversation(queryClient, created);
          store.updatePending(message.clientMessageId, { conversationId: created.id });
          onConversationCreated(created);
          targetId = created.id;
        }
        const result = await api.request("messages.post", {
          params: { id: targetId },
          body: {
            text: message.text,
            clientMessageId: message.clientMessageId,
            ...(message.stage ? { stage: message.stage } : {}),
            ...(message.model ? { model: message.model } : {}),
          },
        });
        cacheMessage(queryClient, result.message);
        cacheJob(queryClient, result.job);
        store.trackJob(result.job, message.text);
        touchConversation(queryClient, workspace.id, targetId, result.message.createdAt);
        if (queryClient.getQueryData(queryKeys.conversations.messages(targetId))) {
          store.removePending(message.clientMessageId);
        }
      } catch (error) {
        store.updatePending(message.clientMessageId, { status: "failed", error });
      } finally {
        setSending(false);
      }
    },
    [workspace.id, queryClient, store, onConversationCreated],
  );

  const send = useCallback(
    (text: string, via: SendVia) => {
      store.clearDrafts(conversationId);
      const message: PendingMessage = {
        clientMessageId: crypto.randomUUID(),
        conversationId,
        text,
        status: "sending",
        createdAt: new Date().toISOString(),
        via,
        ...(stage ? { stage } : {}),
        ...(model && model !== "default" ? { model } : {}),
      };
      store.addPending(message);
      scrollToBottom();
      void post(message);
    },
    [conversationId, post, store, scrollToBottom, stage, model],
  );

  /** A message the API never stored goes again with the same id, so it cannot be stored twice. */
  const resend = useCallback(
    (message: PendingMessage) => {
      store.updatePending(message.clientMessageId, { status: "sending", error: undefined });
      void post({ ...message, status: "sending" });
    },
    [post, store],
  );

  /** A reply that failed or was cancelled: the same words, as a new message. */
  function retryJob() {
    if (!job) return;
    const text = promptFor(messages, job.id, prompts[job.id]);
    if (text) send(text, "pointer");
  }

  const cancel = useMutation({
    mutationFn: (id: string) => api.request("jobs.cancel", { params: { id } }),
    onSuccess: (updated) => cacheJob(queryClient, updated),
    onError: (error) =>
      toast.error("Couldn't cancel the reply", { description: errorMessage(error) }),
  });

  // Rendering -------------------------------------------------------------

  const empty = timeline.length === 0 && threadDrafts.length === 0;
  let body: ReactNode;
  if (conversation && messagesQuery.isPending) {
    body = <MessagesSkeleton />;
  } else if (conversation && messagesQuery.isError && messages.length === 0) {
    body = (
      <ErrorState
        size="compact"
        title="Couldn't load the messages"
        error={messagesQuery.error}
        onRetry={() => void messagesQuery.refetch()}
        retrying={messagesQuery.isFetching}
        className="flex-1"
      />
    );
  } else if (empty) {
    body = conversation ? (
      <EmptyState
        size="compact"
        icon={MessagesSquareIcon}
        title="No messages yet"
        description={emptyDescription}
        className="flex-1"
      />
    ) : (
      <EmptyState
        size="compact"
        icon={SparklesIcon}
        title="Start a conversation"
        description="Chat with the studio agent about this workspace: research a topic, draft a script or plan a video."
        className="flex-1"
      />
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        <ScrollArea
          role="region"
          aria-label="Messages"
          className="absolute inset-0"
          viewportRef={scrollRef}
          // The scrolling region must be reachable from the keyboard.
          viewportProps={{ tabIndex: 0 }}
          // Stretch the content to the full height, so a short thread sits at the bottom.
          viewportClassName="overscroll-contain [&>div]:flex! [&>div]:min-h-full [&>div]:flex-col"
        >
          <div ref={contentRef} className="flex flex-1 flex-col">
            {body ?? (
              <ol className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-5 md:px-6">
                {timeline.map((item) => (
                  <li key={item.key}>
                    <TimelineEntry item={item} onRetry={resend} showWeb={showWeb} />
                  </li>
                ))}
                {threadDrafts.map((draft) => (
                  <li key={`draft:${draft.jobId}`}>
                    <Draft draft={draft} stopped={isStopped(draft, job)} />
                  </li>
                ))}
              </ol>
            )}
          </div>
        </ScrollArea>
        <JumpToLatest visible={!pinned && !body} onClick={scrollToBottom} />
      </div>
      <div className="mx-auto w-full max-w-3xl px-3 pb-3 md:px-5">
        <Composer
          draftKey={conversationId || "new"}
          onSend={send}
          sending={sending}
          textareaRef={composerRef}
          tools={composerTools}
          status={
            view && !view.hidden ? (
              <JobStatusLine
                view={view}
                onCancel={() => job && cancel.mutate(job.id)}
                cancelling={cancel.isPending}
                onRetry={retryJob}
                retryDisabled={sending}
              />
            ) : view?.label === "Done" ? (
              <p role="status" className="sr-only">
                The studio agent replied.
              </p>
            ) : null
          }
        />
      </div>
    </div>
  );
}

/** Text streamed for a reply that failed or was cancelled stays, marked as stopped. */
function isStopped(draft: StreamDraft, job: JobSummary | undefined): boolean {
  return Boolean(
    job && job.id === draft.jobId && isTerminal(job.status) && job.status !== "succeeded",
  );
}

function Draft({ draft, stopped }: { draft: StreamDraft; stopped: boolean }) {
  return <DraftMessage text={draft.text} stopped={stopped} />;
}

function JumpToLatest({ visible, onClick }: { visible: boolean; onClick: () => void }) {
  return (
    <div
      inert={!visible}
      aria-hidden={!visible || undefined}
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-3 flex justify-center transition-[opacity,translate] ease-out motion-reduce:translate-y-0",
        visible
          ? "translate-y-0 opacity-100 duration-menu-in"
          : "translate-y-1 opacity-0 duration-menu-out",
      )}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onClick}
        className="pointer-events-auto rounded-full shadow-pop"
      >
        <ArrowDownIcon aria-hidden="true" />
        Jump to latest
      </Button>
    </div>
  );
}
