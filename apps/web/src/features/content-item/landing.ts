import type { ContentItem, ContentProgress } from "@loomcast/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { toast } from "sonner";
import { progressKeys } from "@/features/production/queries";
import { useOptionalWorkspaceParam } from "@/features/workspace/current";

/** Where a video sent back for changes shows: always at the script, on the board that lists it. */
export type LandingPlace =
  | { label: "Script"; to: "/w/$workspace/production"; search: { focus: string } }
  | { label: "Script"; to: "/w/$workspace/library"; search: { states: "script"; focus: string } };

/**
 * A reported video (made outside Loomcast) shows under Script on Videos > Production; any other
 * on Videos > All videos filtered to Script, whichever view the reader keeps.
 */
export function landingPlace(
  item: Pick<ContentItem, "id">,
  progress: ContentProgress | null,
): LandingPlace {
  return progress
    ? { label: "Script", to: "/w/$workspace/production", search: { focus: item.id } }
    : {
        label: "Script",
        to: "/w/$workspace/library",
        search: { states: "script", focus: item.id },
      };
}

/**
 * The toast after a request for changes: "Changes requested", "{title} is back in Script.", and
 * **Show on board**, which opens `landingPlace` with the video pointed out. The progress is read
 * from the cache the dialog filled (`progressItemQueryOptions`); an item whose progress was never
 * read counts as made in Loomcast.
 */
export function useChangesRequestedToast(): (
  item: Pick<ContentItem, "id" | "title" | "workspaceId">,
) => void {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const workspaceParam = useOptionalWorkspaceParam();
  return useCallback(
    (item) => {
      const progress =
        queryClient.getQueryData<ContentProgress | null>(progressKeys.item(item.id)) ?? null;
      const place = landingPlace(item, progress);
      toast.success("Changes requested", {
        description: `${item.title} is back in Script.`,
        action: {
          label: "Show on board",
          onClick: () =>
            void navigate({
              to: place.to,
              params: { workspace: workspaceParam ?? item.workspaceId },
              search: place.search,
            }),
        },
      });
    },
    [navigate, queryClient, workspaceParam],
  );
}
