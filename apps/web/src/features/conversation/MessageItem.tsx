import {
  type ChatModelId,
  chatModelLabel,
  type Message,
  type MessageSource,
  messageModel,
  messageSource,
  messageStage,
  PROGRESS_STEP_LABELS,
  type ProgressStepKey,
} from "@loomcast/contracts";
import { LoomcastGlyph } from "@loomcast/ui/brand";
import { Button } from "@loomcast/ui/components/button";
import { cn } from "@loomcast/ui/lib/cn";
import { GlobeIcon, PlugIcon, RotateCwIcon, TerminalIcon } from "lucide-react";
import { memo } from "react";
import { errorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { ResearchCards } from "./cards/ResearchCards";
import { Markdown } from "./Markdown";
import {
  messageSourceLabel,
  type PendingMessage,
  type SendVia,
  type TimelineItem,
} from "./messages";
import { RunCard, runRefs } from "./RunCard";

/**
 * Sent with the pointer, a new message rises in over 160ms; sent from the
 * keyboard it simply appears. Reduced motion keeps only the fade.
 */
const enterMotion = "animate-in fade-in-0 slide-in-from-bottom-1 duration-menu-in";

export interface UserBubbleProps {
  text: string;
  createdAt: string;
  enter?: SendVia | undefined;
  status?: "sending" | "failed" | "sent";
  error?: unknown;
  onRetry?: () => void;
  /** In a project's chat, the stage the message was written about. */
  stage?: ProgressStepKey | null | undefined;
  /**
   * Where the message was written: null for the web app. Messages from a Mac terminal or an MCP
   * client always show it; web messages only when `showWeb` (the thread has others).
   */
  source?: MessageSource | null | undefined;
  showWeb?: boolean | undefined;
  /** In a project's chat, the model the owner chose for the message's turn. */
  model?: ChatModelId | null | undefined;
}

/** "Web", "Mac terminal · …" or "MCP · …", with an icon. */
function SourceChip({ source }: { source: MessageSource | null }) {
  const Icon = source === null ? GlobeIcon : source.via === "terminal" ? TerminalIcon : PlugIcon;
  const label = messageSourceLabel(source);
  return (
    <span
      data-slot="message-source"
      title={`Written in ${label}`}
      className="inline-flex h-5 max-w-full items-center gap-1 truncate rounded-md bg-secondary px-1.5 text-2xs text-text-2 ring-1 ring-border"
    >
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}

/** The user's words, on the right in a muted surface. Stored and pending messages share it. */
export const UserBubble = memo(function UserBubble({
  text,
  createdAt,
  enter,
  status = "sent",
  error,
  onRetry,
  stage,
  source,
  showWeb,
  model,
}: UserBubbleProps) {
  const showSource = source != null || showWeb === true;
  const showModel = model != null && model !== "default";
  return (
    <div
      className={cn(
        "flex flex-col items-end gap-1 pl-10 sm:pl-16",
        enter === "pointer" && enterMotion,
      )}
      aria-busy={status === "sending" || undefined}
    >
      <h3 className="sr-only">You said</h3>
      {stage || showSource || showModel ? (
        <div className="flex max-w-full flex-wrap items-center justify-end gap-1">
          {showSource ? <SourceChip source={source ?? null} /> : null}
          {stage ? (
            <span
              data-slot="message-stage"
              className="inline-flex h-5 items-center rounded-md bg-status-blue/10 px-1.5 text-2xs text-text-2"
            >
              {`About: ${PROGRESS_STEP_LABELS[stage]}`}
            </span>
          ) : null}
          {showModel ? (
            <span
              data-slot="message-model"
              title={`Asked to run on ${chatModelLabel(model)}`}
              className="inline-flex h-5 items-center rounded-md bg-primary/10 px-1.5 text-2xs text-text-2"
            >
              {chatModelLabel(model)}
            </span>
          ) : null}
        </div>
      ) : null}
      <div
        title={formatDateTime(createdAt)}
        className={cn(
          "max-w-full whitespace-pre-wrap break-words rounded-lg bg-secondary px-3 py-2 text-body text-foreground ring-1 ring-border",
          status === "sending" && "text-text-2",
          status === "failed" && "ring-1 ring-destructive/45",
        )}
      >
        {text}
      </div>
      {/* No visible line while sending: the bubble would jump when it went away. */}
      {status === "sending" ? <span className="sr-only">Sending</span> : null}
      {status === "failed" ? (
        <div role="alert" className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          <span className="text-small text-destructive">
            Not sent. {errorMessage(error, "Try again.")}
          </span>
          {onRetry ? (
            <Button type="button" variant="ghost" size="xs" onClick={onRetry}>
              <RotateCwIcon aria-hidden="true" />
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

function AssistantHeader({
  createdAt,
  label = "Studio agent",
}: {
  createdAt?: string;
  label?: string;
}) {
  return (
    <div className="mb-1.5 flex items-center gap-1.5 text-small text-muted-foreground">
      <LoomcastGlyph aria-hidden="true" size={13} className="text-foreground" />
      <h3 className="font-medium text-text-2">{label}</h3>
      {createdAt ? (
        <time dateTime={createdAt} title={formatDateTime(createdAt)} className="sr-only">
          {formatDateTime(createdAt)}
        </time>
      ) : null}
    </div>
  );
}

/**
 * A reply from the studio agent: full width, rendered as markdown, then the tool runs it started
 * and the research posts and pages it names.
 */
export const AssistantMessage = memo(function AssistantMessage({ message }: { message: Message }) {
  const runs = runRefs(message);
  return (
    <div className="flex flex-col">
      <AssistantHeader createdAt={message.createdAt} />
      <Markdown text={message.content.text} />
      {runs.length > 0 ? (
        <div className="mt-2 flex flex-col gap-2">
          {runs.map((ref) => (
            <RunCard key={ref.runId} runId={ref.runId} />
          ))}
        </div>
      ) : null}
      <ResearchCards message={message} className="mt-2" />
    </div>
  );
});

/** Streaming text before the stored reply replaces it. */
export function DraftMessage({ text, stopped }: { text: string; stopped: boolean }) {
  return (
    <div className="flex flex-col" aria-busy={!stopped || undefined}>
      <AssistantHeader label={stopped ? "Studio agent (stopped)" : "Studio agent"} />
      <Markdown text={text} className={cn(stopped && "text-text-2")} />
    </div>
  );
}

/**
 * System notes and job events, as a quiet centred line. A research task's end shows the post it
 * extracted or the page it listed under the line.
 */
export const EventMessage = memo(function EventMessage({ message }: { message: Message }) {
  return (
    <div className="mx-auto flex w-full max-w-prose flex-col gap-2">
      <p className="text-center text-small text-muted-foreground">{message.content.text}</p>
      <ResearchCards message={message} />
    </div>
  );
});

/**
 * One entry of the timeline. A pending message and the stored message that
 * replaces it render the same `UserBubble` under the same key, so the swap
 * keeps the element: no flash, and an enter animation is never replayed.
 */
export function TimelineEntry({
  item,
  onRetry,
  showWeb,
}: {
  item: TimelineItem;
  onRetry: (pending: PendingMessage) => void;
  /** Name the web app on web messages too, because the thread has messages from elsewhere. */
  showWeb?: boolean;
}) {
  if (item.kind === "pending") {
    const { pending } = item;
    return (
      <UserBubble
        text={pending.text}
        createdAt={pending.createdAt}
        enter={pending.via}
        status={pending.status}
        error={pending.error}
        onRetry={() => onRetry(pending)}
        stage={pending.stage}
        model={pending.model}
        showWeb={showWeb}
      />
    );
  }
  const { message } = item;
  if (message.role === "user") {
    return (
      <UserBubble
        text={message.content.text}
        createdAt={message.createdAt}
        enter={item.enter}
        stage={messageStage(message.content)}
        source={messageSource(message.content)}
        model={messageModel(message.content)}
        showWeb={showWeb}
      />
    );
  }
  if (message.role === "assistant") return <AssistantMessage message={message} />;
  return <EventMessage message={message} />;
}
