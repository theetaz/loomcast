import type { Message } from "@loomcast/contracts";
import { cn } from "@loomcast/ui/lib/cn";
import { PageCard } from "./PageCard";
import { PostCard } from "./PostCard";
import { researchRefs } from "./research-refs";

/** The research posts and pages a message names, as cards; nothing when it names none. */
export function ResearchCards({
  message,
  className,
}: {
  message: Pick<Message, "content">;
  className?: string;
}) {
  const refs = researchRefs(message);
  if (refs.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {refs.map((ref) =>
        ref.kind === "post" ? (
          <PostCard key={`post:${ref.id}`} videoId={ref.id} />
        ) : (
          <PageCard key={`page:${ref.id}`} pageId={ref.id} />
        ),
      )}
    </div>
  );
}
