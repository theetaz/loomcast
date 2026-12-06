import {
  CHAT_MODELS,
  type ChatModelId,
  ChatModelIdSchema,
  type ChatRuntime,
  type DevicesCapacity,
} from "@loomcast/contracts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loomcast/ui/components/select";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { devicesCapacityQueryOptions } from "@/features/devices/queries";

/** The runtime every studio agent has; the second one only where a Mac reports it. */
const BASE_RUNTIMES: readonly ChatRuntime[] = ["claude"];

/**
 * The chat runtimes some online Mac can run. Macs that report none run the producer runtime only.
 */
export function availableRuntimes(capacity: DevicesCapacity | undefined): ChatRuntime[] {
  const found = new Set<ChatRuntime>(BASE_RUNTIMES);
  for (const device of capacity?.devices ?? []) {
    if (!device.online) continue;
    for (const runtime of device.runtimes ?? []) found.add(runtime);
  }
  return [...found];
}

/** Where a project's chat remembers its model, per browser. */
export function chatModelStorageKey(projectId: string): string {
  return `loomcast.chatModel.${projectId}`;
}

export function readStoredChatModel(projectId: string): ChatModelId {
  try {
    const stored = window.localStorage.getItem(chatModelStorageKey(projectId));
    const parsed = ChatModelIdSchema.safeParse(stored);
    return parsed.success ? parsed.data : "default";
  } catch {
    return "default";
  }
}

export function writeStoredChatModel(projectId: string, model: ChatModelId): void {
  try {
    if (model === "default") window.localStorage.removeItem(chatModelStorageKey(projectId));
    else window.localStorage.setItem(chatModelStorageKey(projectId), model);
  } catch {
    // Private windows and blocked storage simply forget the choice.
  }
}

/** The model a project's chat sends, remembered per project in this browser. */
export function useChatModel(projectId: string): [ChatModelId, (model: ChatModelId) => void] {
  const [state, setState] = useState(() => ({
    projectId,
    model: readStoredChatModel(projectId),
  }));
  const model = state.projectId === projectId ? state.model : readStoredChatModel(projectId);
  const set = (next: ChatModelId) => {
    writeStoredChatModel(projectId, next);
    setState({ projectId, model: next });
  };
  return [model, set];
}

const UNAVAILABLE_HINT = "Not installed on any online Mac";

/**
 * The model the next turns run on, beside the chat box. A model whose runtime no online Mac has
 * is greyed out with the reason.
 */
export function ChatModelMenu({
  value,
  onChange,
  disabled,
}: {
  value: ChatModelId;
  onChange: (model: ChatModelId) => void;
  disabled?: boolean;
}) {
  const capacity = useQuery(devicesCapacityQueryOptions());
  const runtimes = availableRuntimes(capacity.data);
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const parsed = ChatModelIdSchema.safeParse(next);
        if (parsed.success) onChange(parsed.data);
      }}
      {...(disabled ? { disabled } : {})}
    >
      <SelectTrigger
        size="sm"
        aria-label="Model"
        data-slot="chat-model-menu"
        className="max-w-36 shadow-none ring-1 ring-border"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start">
        {CHAT_MODELS.map((model) => {
          const unavailable = !runtimes.includes(model.runtime);
          return (
            <SelectItem
              key={model.id}
              value={model.id}
              disabled={unavailable}
              {...(unavailable ? { title: UNAVAILABLE_HINT } : {})}
            >
              {model.label}
              {unavailable ? (
                <span className="text-2xs text-muted-foreground">{` · ${UNAVAILABLE_HINT}`}</span>
              ) : null}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}
