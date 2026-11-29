import type { AccessToken } from "@loomcast/contracts";
import { Button } from "@loomcast/ui/components/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@loomcast/ui/components/table";
import { useQuery } from "@tanstack/react-query";
import { KeyRoundIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { CreateTokenDialog } from "./CreateTokenDialog";
import { McpConfigSnippet } from "./McpConfigSnippet";
import { SCOPE_LABELS, tokensQueryOptions, useRevokeToken } from "./queries";
import { RevokeDialog } from "./RevokeDialog";
import { SettingsCard, TableSkeleton } from "./SettingsCard";

/** MCP access tokens: list, create with a one-time reveal, revoke, and a client config example. */
export function TokensSettings() {
  const query = useQuery(tokensQueryOptions());
  const revoke = useRevokeToken();
  // The target outlives `confirming` so the dialog keeps its title while it fades out.
  const [target, setTarget] = useState<AccessToken | null>(null);
  const [confirming, setConfirming] = useState(false);

  const confirmRevoke = () => {
    if (!target) return;
    revoke.mutate(target, {
      onSuccess: () => {
        setConfirming(false);
        toast.success("Token revoked", { description: target.name });
      },
    });
  };

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <SettingsCard
        title="Access tokens"
        count={query.isSuccess ? query.data.length : null}
        busy={query.isPending}
        action={
          <CreateTokenDialog>
            <Button variant="outline" size="sm">
              <PlusIcon aria-hidden="true" />
              New token
            </Button>
          </CreateTokenDialog>
        }
      >
        {query.isPending ? (
          <TableSkeleton columns={["w-24", "w-20", "w-10", "w-10"]} />
        ) : query.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load access tokens"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : query.data.length === 0 ? (
          <EmptyState
            icon={KeyRoundIcon}
            title="No access tokens"
            description="Create a token for each tool that should create or read workspaces over MCP."
            action={
              <CreateTokenDialog>
                <Button>
                  <PlusIcon aria-hidden="true" />
                  New token
                </Button>
              </CreateTokenDialog>
            }
          />
        ) : (
          <Table aria-label="Access tokens" className="table-fixed">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Name</TableHead>
                <TableHead className="hidden w-1/5 md:table-cell">Token</TableHead>
                <TableHead className="hidden w-1/4 sm:table-cell">Scopes</TableHead>
                <TableHead className="w-24 text-right">Last used</TableHead>
                <TableHead className="hidden w-24 text-right md:table-cell">Created</TableHead>
                <TableHead className="w-14">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.map((token) => (
                <TokenRow
                  key={token.id}
                  token={token}
                  onRevoke={() => {
                    revoke.reset();
                    setTarget(token);
                    setConfirming(true);
                  }}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </SettingsCard>

      <McpConfigSnippet />

      <RevokeDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Revoke ${target?.name ?? "this token"}?`}
        description="Tools using it lose access right away. This can't be undone."
        confirmLabel="Revoke token"
        pendingLabel="Revoking…"
        pending={revoke.isPending}
        error={revoke.error}
        onConfirm={confirmRevoke}
      />
    </div>
  );
}

function TokenRow({ token, onRevoke }: { token: AccessToken; onRevoke: () => void }) {
  return (
    <TableRow>
      <TableCell>
        <span className="block truncate font-medium text-foreground">{token.name}</span>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <span className="block truncate font-mono text-mono text-muted-foreground">
          {token.prefix}…
        </span>
      </TableCell>
      <TableCell className="hidden sm:table-cell">
        <span className="flex items-center gap-1.5 overflow-hidden text-text-2">
          {token.scopes.map((scope, index) => (
            <span key={scope} title={scope} className="flex items-center gap-1.5">
              {index > 0 ? (
                <span aria-hidden="true" className="text-muted-foreground">
                  ·
                </span>
              ) : null}
              <span className={scope === "mcp:admin" ? "font-medium text-foreground" : undefined}>
                {SCOPE_LABELS[scope]}
              </span>
            </span>
          ))}
        </span>
      </TableCell>
      <TableCell className="text-right text-text-2 tnum">
        {token.lastUsedAt ? <RelativeTime value={token.lastUsedAt} /> : "Never"}
      </TableCell>
      <TableCell className="hidden text-right text-text-2 tnum md:table-cell">
        <RelativeTime value={token.createdAt} />
      </TableCell>
      <TableCell className="text-right">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Revoke ${token.name}`}
          title="Revoke"
          onClick={onRevoke}
        >
          <Trash2Icon aria-hidden="true" />
        </Button>
      </TableCell>
    </TableRow>
  );
}
