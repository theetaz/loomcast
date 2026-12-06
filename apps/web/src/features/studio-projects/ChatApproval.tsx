import { chatApprovalQuote, type StudioStageReview } from "@loomcast/contracts";
import { MessageSquareQuoteIcon } from "lucide-react";

/**
 * A decision note, or for a review the owner approved in the project chat, "Approved in chat"
 * with the words of the message that asked for the work past the gate.
 */
export function ReviewDecisionNote({
  review,
  inline = false,
}: {
  review: Pick<StudioStageReview, "decisionNote">;
  inline?: boolean;
}) {
  const quote = chatApprovalQuote(review);
  if (quote === null) {
    if (!review.decisionNote) return null;
    return inline ? (
      `: ${review.decisionNote}`
    ) : (
      <p className="m-0 text-text-2">{review.decisionNote}</p>
    );
  }
  const Tag = inline ? "span" : "p";
  return (
    <Tag
      data-slot="approved-in-chat"
      className={
        inline ? "ml-1 inline-flex items-baseline gap-1" : "m-0 flex items-baseline gap-1.5"
      }
    >
      <MessageSquareQuoteIcon
        aria-hidden="true"
        className="size-3 shrink-0 self-center text-status-green"
      />
      <span className="font-medium text-foreground">Approved in chat</span>
      <q className="text-text-2">{quote}</q>
    </Tag>
  );
}
