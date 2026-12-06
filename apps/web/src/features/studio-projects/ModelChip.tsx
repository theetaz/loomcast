import { type ChatModelId, chatModelLabel } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";

/** Which chat model made a run or an output, such as "Fable 5.2". Nothing for none. */
export function ModelChip({
  model,
  className,
}: {
  model: ChatModelId | null | undefined;
  className?: string;
}) {
  if (model == null) return null;
  const label = chatModelLabel(model);
  return (
    <span
      data-slot="model-chip"
      title={`Made by ${label}`}
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-md bg-primary/10 px-1.5 font-sans text-2xs text-text-2",
        className,
      )}
    >
      {label}
    </span>
  );
}
