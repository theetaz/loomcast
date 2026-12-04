import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ProfileListingSchema, type ResearchRunPayload } from "@loomcast/contracts";
import { describe, expect, it } from "vitest";
import { JobFailure } from "../src/handlers";
import { createHandlers, type OptionalHandler } from "../src/jobs/index";
import { installResearchRun } from "../src/jobs/research-run";
import { installToolRun } from "../src/jobs/tool-run";
import { silentLogger } from "../src/logger";
import { ids, tempAgentPaths, testConfig } from "./helpers";
import {
  contentItem,
  contentVersion,
  FakePlatform,
  fakeStore,
  jobContext,
  tempDir,
} from "./production-fakes";

// The whole `research.run` job against a fake `cm` (a shell script that prints Content Machine's
// golden fixtures and records its arguments) and a fake platform. Nothing here runs the real `cm`
// or reaches a platform.

const TASK = "5c4d3e2f-1a0b-4c9d-8e7f-6a5b4c3d2e1f";
const BASE_ENV = { PATH: "/usr/bin:/bin", HOME: "/tmp", LANG: "en_US.UTF-8" };
const FIXTURES = join(import.meta.dirname, "fixtures");

const FAKE_CM = `#!/bin/sh
case "$1" in
  --version) echo "cm version 0.20.0" ;;
  doctor)
    printf '[{"name":"workspace","ok":true,"detail":"%s"}]\\n' "$CM_ROOT" ;;
  tools)
    cat "$CM_ROOT/../catalog.json" ;;
  *)
    for a in "$@"; do printf '%s\\n' "$a"; done > "$CM_ROOT/../argv-$1.txt"
    echo '{"phase":"list","done":1,"total":2,"message":"listing"}' >&2
    echo 'fetch: page 1' >&2
    cat "$CM_ROOT/../result-$1.json"
    if [ -f "$CM_ROOT/../exit-$1" ]; then exit "$(cat "$CM_ROOT/../exit-$1")"; fi ;;
esac
`;

function write(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export interface ResearchSetup {
  readonly base: string;
  readonly cmRoot: string;
  readonly cmPath: string;
}

/** A fake `cm` that lists the research commands, and its empty workspace. */
export function researchSetup(): ResearchSetup {
  const base = realpathSync(tempDir("loomcast-research-run-"));
  const cmRoot = join(base, "content-machine");
  const cmPath = join(base, "bin", "cm");
  write(cmPath, FAKE_CM);
  chmodSync(cmPath, 0o755);
  mkdirSync(join(cmRoot, "library"), { recursive: true });
  write(
    join(base, "catalog.json"),
    JSON.stringify({
      tools: [
        { id: "cm.extract", status: "done" },
        { id: "cm.signature", status: "done" },
        { id: "cm.library.prune", status: "done" },
      ],
    }),
  );
  write(join(base, "result-research.json"), readFileSync(join(FIXTURES, "listing.v1.json")));
  return { base, cmRoot, cmPath };
}

/** The registered `research.run` handler around a fake platform and object store. */
export async function researchHandlerFor(s: ResearchSetup, fake: FakePlatform) {
  const { fetch, requests } = fakeStore(fake);
  const entries: OptionalHandler[] = [
    {
      type: "tool.run",
      install: (registry, deps) =>
        installToolRun(registry, deps, { connect: async () => fake, env: BASE_ENV }),
    },
    {
      type: "research.run",
      install: (registry, deps) =>
        installResearchRun(registry, deps, {
          connect: async () => fake,
          env: BASE_ENV,
          fetch,
          sleep: async () => {},
        }),
    },
  ];
  const registry = await createHandlers(
    {
      config: testConfig({ cmPath: s.cmPath, cmRoot: s.cmRoot }),
      paths: tempAgentPaths(),
      log: silentLogger,
    },
    entries,
  );
  const handler = registry.get("research.run");
  if (handler === undefined) throw new Error("research.run was not registered");
  return { handler, registry, requests };
}

export function argvOf(s: ResearchSetup, command: string): string[] {
  return readFileSync(join(s.base, `argv-${command}.txt`), "utf8")
    .split("\n")
    .filter(Boolean);
}

export function researchPlatform(): FakePlatform {
  return new FakePlatform({ item: contentItem(), version: contentVersion() } as never);
}

function listPayload(overrides: Partial<ResearchRunPayload> = {}): ResearchRunPayload {
  return {
    workspaceId: ids.workspace,
    taskId: TASK,
    tool: "cm.research.page",
    args: { scan: 50, since: "90d" },
    target: { kind: "profile", platform: "tiktok", handle: "blendmaker" },
    ...overrides,
  };
}

async function failureOf(promise: Promise<unknown>): Promise<JobFailure> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof JobFailure) return error;
    throw error;
  }
  throw new Error("The job did not fail");
}

describe("research.run: list a page", () => {
  it("lists the page with cm and sends the listing in one call", async () => {
    const s = researchSetup();
    const fake = researchPlatform();
    const { handler } = await researchHandlerFor(s, fake);
    const { ctx, events } = jobContext("research.run", listPayload());
    const result = await handler(ctx);

    expect(argvOf(s, "research")).toEqual([
      "research",
      "page",
      "--pipeline",
      "list",
      "--scan=50",
      "--since=90d",
      "--json",
      "--progress",
      "ndjson",
      "--",
      "https://www.tiktok.com/@blendmaker",
    ]);
    const ingests = fake.calls.filter((call) => call.tool === "research.ingest_listing");
    expect(ingests).toHaveLength(1);
    expect(fake.listings[0]?.taskId).toBe(TASK);
    const listing = fake.listings[0]?.listing;
    expect(ProfileListingSchema.safeParse(listing).success).toBe(true);
    expect(listing?.listingVersion).toBe(1);
    expect(listing?.profile).toMatchObject({ platform: "tiktok", handle: "blendmaker" });
    expect(listing?.listed.map((post) => post.kind)).toEqual(["video", "video", "carousel"]);
    // Nothing else reached the platform: no uploads, no other tools.
    expect(fake.calls.map((call) => call.tool)).toEqual(["research.ingest_listing"]);

    expect(result).toEqual({
      summary: "Listed 3 posts of @blendmaker on tiktok.",
      data: {
        posts: 3,
        created: 3,
        updated: 0,
        snapshots: 3,
        queuedExtractions: 1,
        strategy: "native:tiktok-item-list",
        limits: [],
      },
      cmVersion: "0.20.0",
      warnings: [],
    });
    expect(events).toContainEqual({ kind: "status", data: { state: "starting" } });
    expect(events).toContainEqual({
      kind: "status",
      data: { state: "list", progress: 0.5, message: "listing" },
    });
    expect(events).toContainEqual({
      kind: "log",
      data: { level: "debug", message: "fetch: page 1" },
    });
  });

  it("fails with the error kind of cm's envelope, keeping retryAfterS", async () => {
    const s = researchSetup();
    write(
      join(s.base, "result-research.json"),
      JSON.stringify({
        ok: false,
        error: { kind: "rate_limited", message: "TikTok answered 429", retryAfterS: 600 },
      }),
    );
    write(join(s.base, "exit-research"), "1");
    const fake = researchPlatform();
    const { handler } = await researchHandlerFor(s, fake);
    const failure = await failureOf(handler(jobContext("research.run", listPayload()).ctx));
    expect(failure.toJobError()).toEqual({
      code: "rate_limited",
      message: "TikTok answered 429",
      retryable: false,
      retryAfterS: 600,
    });
    expect(fake.listings).toHaveLength(0);
  });

  it("maps each error kind of the envelope onto the job's error", async () => {
    for (const kind of [
      "login_required",
      "private_or_removed",
      "geo_blocked",
      "network",
      "item_busy",
      "unsupported_link",
      "too_long",
      "engine_missing",
    ]) {
      const s = researchSetup();
      write(
        join(s.base, "result-research.json"),
        JSON.stringify({ ok: false, error: { kind, message: `cm: ${kind}` } }),
      );
      write(join(s.base, "exit-research"), "1");
      const { handler } = await researchHandlerFor(s, researchPlatform());
      const failure = await failureOf(handler(jobContext("research.run", listPayload()).ctx));
      expect(failure.code, kind).toBe(kind);
      expect(failure.retryable).toBe(false);
    }
    const s = researchSetup();
    write(
      join(s.base, "result-research.json"),
      JSON.stringify({ ok: false, error: { kind: "something_new", message: "odd" } }),
    );
    write(join(s.base, "exit-research"), "1");
    const { handler } = await researchHandlerFor(s, researchPlatform());
    expect((await failureOf(handler(jobContext("research.run", listPayload()).ctx))).code).toBe(
      "cm_failed",
    );
  });

  it("fails as cm_failed when cm prints something that is not a listing", async () => {
    const s = researchSetup();
    write(join(s.base, "result-research.json"), JSON.stringify({ hello: "world" }));
    const fake = researchPlatform();
    const { handler } = await researchHandlerFor(s, fake);
    const failure = await failureOf(handler(jobContext("research.run", listPayload()).ctx));
    expect(failure.code).toBe("cm_failed");
    expect(fake.listings).toHaveLength(0);
  });

  it("refuses an unsafe handle before cm runs", async () => {
    const s = researchSetup();
    const { handler } = await researchHandlerFor(s, researchPlatform());
    const payload = listPayload({
      target: { kind: "profile", platform: "tiktok", handle: "-deep" },
    });
    const failure = await failureOf(handler(jobContext("research.run", payload).ctx));
    expect(failure.code).toBe("invalid_payload");
    expect(() => argvOf(s, "research")).toThrow();
  });

  it("is not advertised when cm lacks the research commands", async () => {
    const s = researchSetup();
    write(join(s.base, "catalog.json"), JSON.stringify({ tools: [] }));
    await expect(researchHandlerFor(s, researchPlatform())).rejects.toThrow(/not registered/);
  });

  it("fails as upload_failed when the platform refuses the listing", async () => {
    const s = researchSetup();
    const fake = researchPlatform();
    fake.ingestResearchListing = async () => {
      const { PlatformError } = await import("../src/production/platform");
      throw new PlatformError("research.ingest_listing", "conflict", "The task has ended.");
    };
    const { handler } = await researchHandlerFor(s, fake);
    const failure = await failureOf(handler(jobContext("research.run", listPayload()).ctx));
    expect(failure.code).toBe("upload_failed");
    expect(failure.retryable).toBe(false);
  });
});
