import { routes } from "@loomcast/contracts";
import { HttpResponse, http } from "msw";
import type { MockDb } from "./db";

const path = (name: keyof typeof routes) => `*${routes[name].path}`;

const unauthorized = () =>
  HttpResponse.json(
    { error: { code: "unauthorized", message: "Sign in to continue." } },
    { status: 401 },
  );

/** Production progress as reported, newest first; read-only like the API. */
export function createProgressHandlers(db: MockDb) {
  return [
    http.get(path("progress.get"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const found = (db.progress ?? []).find((item) => item.itemId === params.id);
      if (!found) {
        return HttpResponse.json(
          { error: { code: "not_found", message: "No progress was reported for that item." } },
          { status: 404 },
        );
      }
      return HttpResponse.json(found);
    }),
    http.get(path("progress.list"), ({ params }) => {
      if (!db.signedIn) return unauthorized();
      const items = (db.progress ?? [])
        .filter((item) => item.workspaceId === params.workspaceId)
        .sort((a, b) => b.reportedAt.localeCompare(a.reportedAt));
      return HttpResponse.json({ items });
    }),
  ];
}
