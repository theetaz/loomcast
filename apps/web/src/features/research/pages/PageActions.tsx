import {
  RESEARCH_REFRESH_CADENCES,
  type ResearchPage,
  type ResearchRefreshCadence,
} from "@loomcast/contracts";
import {
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@loomcast/ui/components/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { useNavigate } from "@tanstack/react-router";
import {
  CalendarClockIcon,
  CopyIcon,
  ExternalLinkIcon,
  PanelRightOpenIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { toast } from "sonner";
import { errorMessage, isApiError } from "@/lib/api";
import { CADENCE_LABELS, pageName } from "../format";
import { researchPagePath } from "../links";
import { useRefreshPage, useUpdatePage } from "../queries";

// One page's actions, shown twice: in the row's "More" menu and on a right-click of the row. The
// same items render with either menu's parts.

interface MenuKit {
  Item: ComponentType<{
    children: ReactNode;
    disabled?: boolean;
    variant?: "default" | "destructive";
    onSelect?: (event: Event) => void;
  }>;
  Separator: ComponentType;
  Sub: ComponentType<{ children: ReactNode }>;
  SubTrigger: ComponentType<{ children: ReactNode }>;
  SubContent: ComponentType<{ children: ReactNode }>;
  RadioGroup: ComponentType<{
    children: ReactNode;
    value?: string;
    onValueChange?: (value: string) => void;
  }>;
  RadioItem: ComponentType<{ children: ReactNode; value: string }>;
}

export const DROPDOWN_KIT: MenuKit = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
};

export const CONTEXT_KIT: MenuKit = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem,
};

/** Why "Refresh now" is off for a page, or null when it can be refreshed. */
export function refreshBlocked(page: Pick<ResearchPage, "platform" | "status" | "activeScan">) {
  if (page.platform === "facebook") return "Facebook pages take pasted links";
  if (page.status !== "active") return "Resume the page first";
  if (page.activeScan) return "A scan is running";
  return null;
}

/** The items of a page's menu. `onRemove` opens the confirmation; nothing is removed here. */
export function PageMenuItems({
  kit,
  page,
  workspaceSlug,
  onRemove,
}: {
  kit: MenuKit;
  page: ResearchPage;
  workspaceSlug: string;
  onRemove: () => void;
}) {
  const navigate = useNavigate();
  const refresh = useRefreshPage();
  const update = useUpdatePage();
  const { Item, Separator, Sub, SubTrigger, SubContent, RadioGroup, RadioItem } = kit;
  const name = pageName(page);
  const blocked = refreshBlocked(page);
  const following = page.status === "active" || page.status === "paused";

  const refreshNow = () => {
    refresh.mutate(page, {
      onSuccess: () => toast.success(`${name} is being listed`),
      onError: (error) =>
        toast.error(
          isApiError(error, 409) ? `${name} is already being listed` : errorMessage(error),
        ),
    });
  };
  const setStatus = (status: "active" | "paused") => {
    update.mutate(
      { page, body: { status } },
      {
        onSuccess: () => toast.success(status === "paused" ? `${name} paused` : `${name} resumed`),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };
  const setCadence = (value: string) => {
    const refreshCadence = value as ResearchRefreshCadence;
    if (refreshCadence === page.refreshCadence) return;
    update.mutate(
      { page, body: { refreshCadence } },
      {
        onSuccess: () =>
          toast.success(`${name} refreshes ${CADENCE_LABELS[refreshCadence].toLowerCase()}`),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(page.profileUrl);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy the link");
    }
  };

  return (
    <>
      <Item onSelect={() => void navigate({ to: researchPagePath(workspaceSlug, page.id) })}>
        <PanelRightOpenIcon aria-hidden="true" />
        Open page in Research
      </Item>
      <Item onSelect={() => window.open(page.profileUrl, "_blank", "noopener,noreferrer")}>
        <ExternalLinkIcon aria-hidden="true" />
        Open on platform
      </Item>
      <Separator />
      <Item disabled={blocked !== null} onSelect={refreshNow}>
        <RefreshCwIcon aria-hidden="true" />
        {blocked === null ? "Refresh now" : `Refresh now (${blocked.toLowerCase()})`}
      </Item>
      {page.status === "paused" ? (
        <Item onSelect={() => setStatus("active")}>
          <PlayIcon aria-hidden="true" />
          Resume
        </Item>
      ) : (
        <Item disabled={page.status !== "active"} onSelect={() => setStatus("paused")}>
          <PauseIcon aria-hidden="true" />
          Pause
        </Item>
      )}
      {following ? (
        <Sub>
          <SubTrigger>
            <CalendarClockIcon aria-hidden="true" />
            Refresh cadence
          </SubTrigger>
          <SubContent>
            <RadioGroup value={page.refreshCadence} onValueChange={setCadence}>
              {RESEARCH_REFRESH_CADENCES.map((cadence) => (
                <RadioItem key={cadence} value={cadence}>
                  {CADENCE_LABELS[cadence]}
                </RadioItem>
              ))}
            </RadioGroup>
          </SubContent>
        </Sub>
      ) : null}
      <Item onSelect={() => void copyLink()}>
        <CopyIcon aria-hidden="true" />
        Copy link
      </Item>
      <Separator />
      <Item variant="destructive" onSelect={onRemove}>
        <Trash2Icon aria-hidden="true" />
        Remove…
      </Item>
    </>
  );
}
