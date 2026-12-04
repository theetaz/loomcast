import { allowedActions, type ContentItem } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { useNavigate } from "@tanstack/react-router";
import { ArchiveIcon, EllipsisIcon, ExternalLinkIcon, WandSparklesIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useMe } from "@/features/auth/queries";
import {
  CONFIRM_DECISION_COPY,
  ConfirmDecisionDialog,
} from "@/features/content-item/ConfirmDecisionDialog";
import { useItemLinkOptions } from "@/features/content-item/ItemLink";
import { useWorkspaceParam } from "@/features/workspace/current";
import { errorMessage } from "@/lib/api";
import { useArchiveItem, useProduceThroughReview } from "./queries";

/**
 * The quick actions of one item: produce it through review, open it, or archive it after a
 * confirmation. What is enabled follows the contracts' `allowedActions`.
 */
export function QuickActions({ item }: { item: ContentItem }) {
  const workspaceParam = useWorkspaceParam();
  const me = useMe();
  const navigate = useNavigate();
  const itemLink = useItemLinkOptions();
  const produce = useProduceThroughReview();
  const archive = useArchiveItem();
  const [confirming, setConfirming] = useState(false);
  // Listed items carry no artifacts; producing and archiving need none.
  const allowed = allowedActions(item.state, "user", me.role, null);
  const canProduce = allowed.includes("produce");
  const canArchive = allowed.includes("archive");

  const startProduction = () =>
    produce.mutate(item, {
      onSuccess: () =>
        toast.success("Production started", {
          description: `${item.title} moves to review once it is rendered.`,
        }),
      onError: (error) =>
        toast.error("Couldn't start production", {
          description: errorMessage(error, "Try again in a moment."),
        }),
    });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-xs" aria-label={`Actions for ${item.title}`}>
            <EllipsisIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem disabled={!canProduce || produce.isPending} onSelect={startProduction}>
            <WandSparklesIcon aria-hidden="true" />
            Produce through review
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() =>
              void navigate(
                itemLink(item.id, { key: "videos" }, undefined, { workspace: workspaceParam }),
              )
            }
          >
            <ExternalLinkIcon aria-hidden="true" />
            Open
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={!canArchive}
            onSelect={() => {
              archive.reset();
              setConfirming(true);
            }}
          >
            <ArchiveIcon aria-hidden="true" />
            Archive
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDecisionDialog
        target={confirming ? { kind: "archive", title: item.title } : null}
        pending={archive.isPending}
        error={
          archive.isError ? errorMessage(archive.error, CONFIRM_DECISION_COPY.archive.failed) : null
        }
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          archive.mutate(item, {
            onSuccess: () => {
              setConfirming(false);
              toast.success("Archived", { description: item.title });
            },
          })
        }
      />
    </>
  );
}
