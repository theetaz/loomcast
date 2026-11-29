import type { ApiClient, Workspace } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import { Card } from "@loomcast/ui/components/card";
import { StatusDot } from "@loomcast/ui/components/StatusPill";
import { SectionCard } from "@loomcast/ui/components/section-card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { cn } from "@loomcast/ui/lib/cn";
import { useQuery } from "@tanstack/react-query";
import { PencilIcon, PlusIcon, ServerIcon, ShieldIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { useMe } from "@/features/auth/queries";
import { channelLabel, PlatformDot } from "@/features/channels/platforms";
import { CodeBlock } from "@/features/settings/CopyButton";
import { RevokeDialog } from "@/features/settings/RevokeDialog";
import { SettingsCard, TableSkeleton } from "@/features/settings/SettingsCard";
import { API_V1_PATH, ApiClientDialog } from "./ApiClientDialog";
import {
  ACCESS_LABELS,
  type ApiClientStatus,
  apiClientsQueryOptions,
  clientStatus,
  useRevokeApiClient,
} from "./queries";

export const KEY_PLACEHOLDER = "<your-api-key>";

/** Owner only: the backends that schedule posts on the workspace's channels through the machine API. */
export function ApiClientsSettings({ workspace }: { workspace: Workspace }) {
  const me = useMe();
  if (me.role !== "owner") return <OwnerOnly />;
  return <ApiClientsList workspace={workspace} />;
}

function OwnerOnly() {
  return (
    <Card className="py-0">
      <EmptyState
        icon={ShieldIcon}
        title="Only the owner manages API clients"
        description="Ask the workspace owner to connect a backend or to change what it may do."
      />
    </Card>
  );
}

function ApiClientsList({ workspace }: { workspace: Workspace }) {
  const query = useQuery(apiClientsQueryOptions(workspace.id));
  const revoke = useRevokeApiClient();
  // Targets outlive the open flags so dialogs keep their titles while they fade out.
  const [editing, setEditing] = useState<ApiClient | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiClient | null>(null);
  const [confirming, setConfirming] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const confirmRevoke = () => {
    if (!revokeTarget) return;
    revoke.mutate(revokeTarget, {
      onSuccess: () => {
        setConfirming(false);
        toast.success("API client revoked", { description: revokeTarget.name });
      },
    });
  };

  const newButton = (size?: "sm") => (
    <Button size={size} variant={size === "sm" ? "outline" : "default"} onClick={openCreate}>
      <PlusIcon aria-hidden="true" />
      New client
    </Button>
  );

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <SettingsCard
        title="API clients"
        count={query.isSuccess ? query.data.length : null}
        busy={query.isPending}
        action={newButton("sm")}
      >
        {query.isPending ? (
          <TableSkeleton columns={["w-20", "w-24", "w-10", "w-12"]} />
        ) : query.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load API clients"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : query.data.length === 0 ? (
          <EmptyState
            icon={ServerIcon}
            title="No API clients"
            description={`Create a client for each backend that should schedule posts on ${workspace.name}'s channels.`}
            action={newButton()}
          />
        ) : (
          <Table aria-label="API clients" className="table-fixed">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Name</TableHead>
                <TableHead className="hidden w-2/5 sm:table-cell">Channels</TableHead>
                <TableHead className="w-24 text-right">Last used</TableHead>
                <TableHead className="hidden w-28 md:table-cell">Status</TableHead>
                <TableHead className="w-24">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.map((client) => (
                <ClientRow
                  key={client.id}
                  client={client}
                  onEdit={() => {
                    setEditing(client);
                    setDialogOpen(true);
                  }}
                  onRevoke={() => {
                    revoke.reset();
                    setRevokeTarget(client);
                    setConfirming(true);
                  }}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </SettingsCard>

      <ApiUsageSnippet />

      <ApiClientDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        client={editing}
        workspace={workspace}
      />

      <RevokeDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Revoke ${revokeTarget?.name ?? "this client"}?`}
        description="Its key stops working right away. Posts it already scheduled stay on the calendar. This can't be undone."
        confirmLabel="Revoke client"
        pendingLabel="Revoking…"
        pending={revoke.isPending}
        error={revoke.error}
        onConfirm={confirmRevoke}
      />
    </div>
  );
}

const STATUS_LABELS: Record<ApiClientStatus, string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};

function ClientRow({
  client,
  onEdit,
  onRevoke,
}: {
  client: ApiClient;
  onEdit: () => void;
  onRevoke: () => void;
}) {
  const status = clientStatus(client);
  const working = status === "active";
  return (
    <TableRow className={cn(!working && "text-muted-foreground")}>
      <TableCell className="py-2">
        <span className="block truncate font-medium text-foreground">{client.name}</span>
        <span className="block truncate font-mono text-muted-foreground text-xs">
          {client.prefix}…
        </span>
      </TableCell>
      <TableCell className="hidden whitespace-normal py-2 sm:table-cell">
        <ul aria-label={`Channels of ${client.name}`} className="flex flex-col gap-0.5">
          {client.grants.map((grant) => (
            <li
              key={grant.channelId}
              title={`${channelLabel({ displayName: grant.channelName, platform: grant.platform })}: ${ACCESS_LABELS[grant.access]}`}
              className="flex min-w-0 items-center gap-2 text-sm"
            >
              <PlatformDot platform={grant.platform} />
              <span className="truncate text-text-2">{grant.channelName}</span>
              <span
                className={cn(
                  "shrink-0",
                  grant.access === "publish" ? "text-foreground" : "text-muted-foreground",
                )}
              >
                · {ACCESS_LABELS[grant.access]}
              </span>
            </li>
          ))}
        </ul>
      </TableCell>
      <TableCell className="text-right text-text-2 tnum">
        {client.lastUsedAt ? <RelativeTime value={client.lastUsedAt} /> : "Never"}
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <span className="grid leading-snug">
          <span className="inline-flex items-center gap-2 text-sm text-text-2">
            <StatusDot tone={working ? "green" : "gray"} />
            {STATUS_LABELS[status]}
          </span>
          {working && client.expiresAt ? (
            <span className="text-muted-foreground text-xs">
              Expires <RelativeTime value={client.expiresAt} />
            </span>
          ) : null}
        </span>
      </TableCell>
      <TableCell className="text-right">
        {status === "revoked" ? null : (
          <span className="inline-flex gap-0.5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${client.name}`}
              title="Edit"
              onClick={onEdit}
            >
              <PencilIcon aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Revoke ${client.name}`}
              title="Revoke"
              onClick={onRevoke}
            >
              <Trash2Icon aria-hidden="true" />
            </Button>
          </span>
        )}
      </TableCell>
    </TableRow>
  );
}

/** A first request with a placeholder key: real keys appear only in the one-time reveal. */
export function apiUsageExample(origin: string): string {
  return [
    `curl ${origin}${API_V1_PATH}/channels \\`,
    `  -H "Authorization: Bearer ${KEY_PLACEHOLDER}"`,
  ].join("\n");
}

function ApiUsageSnippet() {
  return (
    <SectionCard title="Connect a backend" contentClassName="flex flex-col gap-3">
      <p className="text-pretty text-sm text-text-2">
        Backends call the REST API under{" "}
        <code className="font-mono text-foreground text-mono">{API_V1_PATH}</code> with the client's
        key as a bearer header. The full reference for people and language models is at{" "}
        <a
          className="rounded-xs text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href="/llms.txt"
        >
          /llms.txt
        </a>
        .
      </p>
      <CodeBlock
        value={apiUsageExample(window.location.origin)}
        copyLabel="Copy example request"
        overflow="scroll"
        codeClassName="leading-normal"
      />
    </SectionCard>
  );
}
