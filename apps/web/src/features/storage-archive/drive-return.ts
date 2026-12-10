import { routes } from "@loomcast/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { archiveKeys, driveStatusQueryOptions } from "./queries";

/** Leaves the app for `url`. Tests and mock mode replace it; the app only calls it here. */
export type DriveNavigator = (url: string) => void;

const leavePage: DriveNavigator = (url) => window.location.assign(url);
let navigatePage: DriveNavigator = leavePage;

/** Replaces how the Drive sign-in leaves the page; `null` restores the full-page navigation. */
export function setDriveNavigator(next: DriveNavigator | null) {
  navigatePage = next ?? leavePage;
}

/** Starts the Google Drive sign-in: a full-page navigation to `drive.connectStart`. */
export function startDriveConnect() {
  navigatePage(routes["drive.connectStart"].path);
}

/** What the page knows when it explains a failed sign-in. */
export interface DriveErrorContext {
  plannedRootPath?: string;
  origin?: string;
  previousEmail?: string | null;
}

/** The toast title and the sentence (also shown in the card) for `?drive_error=<code>`. */
export function driveErrorCopy(
  code: string,
  context: DriveErrorContext = {},
): { title: string; description: string; showCode: boolean } {
  const known = (title: string, description: string) => ({ title, description, showCode: false });
  switch (code) {
    case "access_denied":
      return known(
        "Google Drive wasn't connected",
        "You closed the Google sign-in before finishing.",
      );
    case "scope_missing":
      return known(
        "Google Drive wasn't connected",
        "Loomcast needs permission to create files in your Drive. Try again and leave the box checked.",
      );
    case "state_expired":
      return known("The sign-in took too long", "Start again. You have 10 minutes to finish.");
    case "state_invalid":
      return known(
        "Couldn't finish the sign-in",
        "That sign-in link was already used. Start again.",
      );
    case "no_refresh_token":
      return known(
        "Google didn't grant lasting access",
        "Remove Loomcast from your Google account's third-party access, then connect again.",
      );
    case "account_mismatch":
      return known(
        "That's a different Google account",
        `Archived files are in ${context.previousEmail ?? "the previous account"}'s Drive. Connect that account.`,
      );
    case "exchange_failed":
      return known("Google didn't accept the sign-in", "Try again in a minute.");
    case "folder_failed":
      return known(
        "Couldn't create the archive folder",
        `Loomcast signed in but couldn't create ${context.plannedRootPath ?? "the archive folder"}. Try again.`,
      );
    case "redirect_mismatch":
      return known(
        "This address isn't registered with Google",
        `Add ${context.origin ?? "this address"}/api/drive/connect/callback to the Google client's redirect URIs.`,
      );
    case "not_configured":
      return known(
        "Google Drive isn't set up on this server",
        "Add the client ID and secret, then try again.",
      );
    default:
      return {
        title: "Couldn't connect Google Drive",
        description: "Something went wrong. Try again.",
        showCode: true,
      };
  }
}

export interface DriveReturnSearch {
  drive?: "connected" | undefined;
  drive_error?: string | undefined;
}

/**
 * Handles the return from Google once: strips `?drive` and `?drive_error` from the address
 * (replacing history, so a reload or Back does not repeat it), toasts the outcome and keeps a
 * failure's code for the card's inline line. `focus` moves focus to the card's heading on success
 * or to its connect button on failure.
 */
export function useDriveReturn(
  search: DriveReturnSearch,
  clearSearch: () => void,
  focus: { heading: () => void; connect: () => void },
): { error: string | null; clearError: () => void } {
  const queryClient = useQueryClient();
  const handled = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const { drive, drive_error: driveError } = search;

  useEffect(() => {
    if (handled.current || (drive === undefined && driveError === undefined)) return;
    handled.current = true;
    clearSearch();
    if (drive === "connected") {
      void queryClient.invalidateQueries({ queryKey: archiveKeys.driveStatus });
      void queryClient.invalidateQueries({ queryKey: archiveKeys.preview });
      void queryClient
        .fetchQuery(driveStatusQueryOptions())
        .then((status) => {
          const connection = status.connection;
          toast.success(
            "Google Drive connected",
            connection
              ? { description: `${connection.accountEmail} · ${connection.rootFolderPath}` }
              : undefined,
          );
        })
        .catch(() => toast.success("Google Drive connected"));
      focus.heading();
      return;
    }
    if (driveError !== undefined) {
      const status = queryClient.getQueryData(driveStatusQueryOptions().queryKey);
      const copy = driveErrorCopy(driveError, {
        plannedRootPath: status?.plannedRootPath,
        origin: status?.origin,
        previousEmail: status?.connection?.accountEmail ?? null,
      });
      toast.error(copy.title, { description: copy.description });
      setError(driveError);
      focus.connect();
    }
  }, [drive, driveError, clearSearch, focus, queryClient]);

  return { error, clearError: () => setError(null) };
}
