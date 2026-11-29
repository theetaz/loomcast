import type { Me, UserSummary } from "@loomcast/contracts";
import { Avatar, AvatarFallback } from "@loomcast/ui/components/avatar";
import { Button } from "@loomcast/ui/components/button";
import { Card } from "@loomcast/ui/components/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loomcast/ui/components/dropdown-menu";
import { StatusDot, type StatusTone } from "@loomcast/ui/components/StatusPill";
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
import {
  BanIcon,
  EllipsisIcon,
  Link2Icon,
  ShieldIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { RelativeTime } from "@/components/RelativeTime";
import { useMe } from "@/features/auth/queries";
import { RevokeDialog } from "@/features/settings/RevokeDialog";
import { SettingsCard, TableSkeleton } from "@/features/settings/SettingsCard";
import { initials } from "@/lib/format";
import { InviteDialog } from "./InviteDialog";
import { type MemberStatus, memberStatus, membersQueryOptions, useDisableMember } from "./queries";
import { ResetLinkDialog } from "./ResetLinkDialog";

/** Owner only: the people who can sign in, invitations, reset links and disabling access. */
export function MembersSettings() {
  const me = useMe();
  if (me.role !== "owner") return <OwnerOnly />;
  return <MembersList me={me} />;
}

function OwnerOnly() {
  return (
    <Card className="py-0">
      <EmptyState
        icon={ShieldIcon}
        title="Only the owner manages members"
        description="Ask the workspace owner to invite someone or to send a new password link."
      />
    </Card>
  );
}

function InviteButton({ size }: { size?: "sm" }) {
  return (
    <InviteDialog>
      <Button size={size} variant={size === "sm" ? "outline" : "default"}>
        <UserPlusIcon aria-hidden="true" />
        Invite member
      </Button>
    </InviteDialog>
  );
}

function MembersList({ me }: { me: Me }) {
  const query = useQuery(membersQueryOptions());
  const disable = useDisableMember();
  // Targets outlive the open flags so dialogs keep their titles while they fade out.
  const [disableTarget, setDisableTarget] = useState<UserSummary | null>(null);
  const [confirmingDisable, setConfirmingDisable] = useState(false);
  const [resetTarget, setResetTarget] = useState<UserSummary | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  const confirmDisable = () => {
    if (!disableTarget) return;
    disable.mutate(disableTarget, {
      onSuccess: (user) => {
        setConfirmingDisable(false);
        toast.success("Access disabled", { description: user.name || user.email });
      },
    });
  };

  return (
    <div className="flex flex-col gap-(--grid-gap)">
      <SettingsCard
        title="Members"
        count={query.isSuccess ? query.data.length : null}
        busy={query.isPending}
        action={<InviteButton size="sm" />}
      >
        {query.isPending ? (
          <TableSkeleton columns={["w-12", "w-10", "w-12"]} />
        ) : query.isError ? (
          <ErrorState
            size="compact"
            title="Couldn't load members"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : (
          <>
            <MembersTable
              members={query.data}
              me={me}
              onReset={(user) => {
                setResetTarget(user);
                setResetOpen(true);
              }}
              onDisable={(user) => {
                disable.reset();
                setDisableTarget(user);
                setConfirmingDisable(true);
              }}
            />
            {query.data.length <= 1 ? (
              <EmptyState
                size="compact"
                icon={UsersIcon}
                title="It's just you so far"
                description="Invite the people you make videos with. Each gets a link to choose a password."
                className="border-divider border-t"
              />
            ) : null}
          </>
        )}
      </SettingsCard>

      <ResetLinkDialog user={resetTarget} open={resetOpen} onOpenChange={setResetOpen} />

      <RevokeDialog
        open={confirmingDisable}
        onOpenChange={setConfirmingDisable}
        title={`Disable ${disableTarget?.name || disableTarget?.email || "this member"}?`}
        description="They are signed out everywhere and can't sign in again. Their access tokens and unused links stop working, and the studio devices they paired are disconnected and revoked; their work stays in the workspace."
        confirmLabel="Disable access"
        pendingLabel="Disabling…"
        pending={disable.isPending}
        error={disable.error}
        onConfirm={confirmDisable}
      />
    </div>
  );
}

interface MembersTableProps {
  members: UserSummary[];
  me: Me;
  onReset: (user: UserSummary) => void;
  onDisable: (user: UserSummary) => void;
}

function MembersTable({ members, me, onReset, onDisable }: MembersTableProps) {
  return (
    <Table aria-label="Members" className="table-fixed">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Member</TableHead>
          <TableHead className="hidden w-24 sm:table-cell">Role</TableHead>
          <TableHead className="hidden w-28 text-right md:table-cell">Last sign-in</TableHead>
          <TableHead className="w-28">Status</TableHead>
          <TableHead className="w-14">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {members.map((user) => (
          <MemberRow
            key={user.id}
            user={user}
            isMe={user.id === me.id}
            onReset={() => onReset(user)}
            onDisable={() => onDisable(user)}
          />
        ))}
      </TableBody>
    </Table>
  );
}

const STATUS_META: Record<MemberStatus, { label: string; tone: StatusTone }> = {
  active: { label: "Active", tone: "green" },
  pending: { label: "Invited", tone: "amber" },
  disabled: { label: "Disabled", tone: "gray" },
};

function StatusLabel({ status }: { status: MemberStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      data-status={status}
      className="inline-flex items-center gap-2 whitespace-nowrap text-sm text-text-2"
    >
      <StatusDot tone={meta.tone} />
      {meta.label}
    </span>
  );
}

interface MemberRowProps {
  user: UserSummary;
  isMe: boolean;
  onReset: () => void;
  onDisable: () => void;
}

function MemberRow({ user, isMe, onReset, onDisable }: MemberRowProps) {
  const status = memberStatus(user);
  const label = user.name || user.email;
  // The owner's account and your own can't be disabled or reset from here (the API answers 409).
  const manageable = user.role !== "owner" && !isMe;
  const disabled = status === "disabled";

  return (
    <TableRow data-status={status} className="data-[status=disabled]:text-muted-foreground">
      <TableCell>
        <div className="flex min-w-0 items-center gap-3">
          <Avatar className={cn("size-8 shrink-0", disabled && "opacity-60")}>
            <AvatarFallback className="text-2xs">{initials(label)}</AvatarFallback>
          </Avatar>
          <div className="grid min-w-0 leading-snug">
            <span className="flex min-w-0 items-center gap-1.5">
              <span
                className={cn(
                  "truncate font-medium",
                  disabled ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {user.name || user.email}
              </span>
              {isMe ? <span className="shrink-0 text-muted-foreground text-xs">(you)</span> : null}
            </span>
            <span className="truncate text-muted-foreground text-xs">{user.email}</span>
          </div>
        </div>
      </TableCell>
      <TableCell className="hidden text-text-2 sm:table-cell">
        {user.role === "owner" ? "Owner" : "Admin"}
      </TableCell>
      <TableCell className="hidden text-right text-text-2 tnum md:table-cell">
        {user.lastLoginAt ? <RelativeTime value={user.lastLoginAt} /> : "Never"}
      </TableCell>
      <TableCell>
        <StatusLabel status={status} />
      </TableCell>
      <TableCell className="text-right">
        {manageable && !disabled ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Manage ${label}`}>
                <EllipsisIcon aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem onSelect={onReset}>
                <Link2Icon aria-hidden="true" />
                New password link
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDisable}>
                <BanIcon aria-hidden="true" />
                Disable access
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
