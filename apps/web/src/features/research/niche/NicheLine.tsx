import type { WorkspaceNiche } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@loomcast/ui/components/dialog";
import { Skeleton } from "@loomcast/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { nicheQueryOptions } from "../queries";
import { NicheForm } from "./NicheForm";
import { hasNiche, nicheSummary } from "./words";

/** Wraps a trigger button. Edits the workspace's niche. */
export function NicheDialog({
  workspaceId,
  niche,
  children,
}: {
  workspaceId: string;
  niche: WorkspaceNiche | undefined;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setFormKey((key) => key + 1);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Your niche</DialogTitle>
          <DialogDescription>
            Every page's relevance is measured against it. Saving it scores the pages again.
          </DialogDescription>
        </DialogHeader>
        <NicheForm
          key={formKey}
          workspaceId={workspaceId}
          niche={niche}
          onSaved={() => {
            setOpen(false);
            toast.success("Niche saved", { description: "Relevance is being scored again." });
          }}
          footer={
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
          }
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The line under Research's title: "Niche: 3D explainers of how machines work · topics: engines,
 * aircraft [Edit]", or an invitation to name it. Its height is one line of text while it loads.
 */
export function NicheLine({ workspaceId }: { workspaceId: string }) {
  const niche = useQuery(nicheQueryOptions(workspaceId));
  if (niche.data === undefined) {
    return niche.isError ? (
      <span>Couldn't read the niche.</span>
    ) : (
      <Skeleton aria-hidden="true" className="h-[1lh] w-80 max-w-full" />
    );
  }
  const named = hasNiche(niche.data);
  return (
    <span className="inline">
      <span>
        {named
          ? nicheSummary(niche.data)
          : "Name your niche, so relevance has something to measure."}
      </span>{" "}
      <NicheDialog workspaceId={workspaceId} niche={niche.data}>
        <Button
          variant="link"
          className="h-auto p-0 align-baseline text-base"
          aria-label={named ? "Edit the niche" : "Set the niche"}
        >
          {named ? "Edit" : "Set the niche"}
        </Button>
      </NicheDialog>
    </span>
  );
}
