import { routes } from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { MockDb } from "./db";

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

/** Production progress as reported, newest first; read-only like the API. */
export function createProgressHandlers(db: MockDb) {
  return [
    http.get(path("progress.list"), ({ params }) => {
      if (!db.signedIn) {
        return HttpResponse.json(
          { error: { code: "unauthorized", message: "Sign in to continue." } },
          { status: 401 },
        );
      }
      const items = (db.progress ?? [])
        .filter((item) => item.workspaceId === params.workspaceId)
        .sort((a, b) => b.reportedAt.localeCompare(a.reportedAt));
      return HttpResponse.json({ items });
    }),
  ];
}
