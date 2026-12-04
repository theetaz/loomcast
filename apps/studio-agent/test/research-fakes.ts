import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { JobFailure } from "../src/handlers";
import { createHandlers, type OptionalHandler } from "../src/jobs/index";
import { installResearchRun } from "../src/jobs/research-run";
import { installToolRun } from "../src/jobs/tool-run";
import { silentLogger } from "../src/logger";
import { tempAgentPaths, testConfig } from "./helpers";
import { contentItem, contentVersion, FakePlatform, fakeStore, tempDir } from "./production-fakes";

// A fake `cm` for `research.run` (a shell script that prints Content Machine's golden fixtures and
// records its arguments), its workspace, and the handler around a fake platform. Nothing here runs
// the real `cm` or reaches a platform.

export const TASK = "5c4d3e2f-1a0b-4c9d-8e7f-6a5b4c3d2e1f";
export const BASE_ENV = { PATH: "/usr/bin:/bin", HOME: "/tmp", LANG: "en_US.UTF-8" };
export const FIXTURES = join(import.meta.dirname, "fixtures");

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

export function write(path: string, content: string | Buffer): void {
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

export async function failureOf(promise: Promise<unknown>): Promise<JobFailure> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof JobFailure) return error;
    throw error;
  }
  throw new Error("The job did not fail");
}

/** The extracted post of the golden `extract.v1.json`, as a library item folder. */
export const EXTRACT_ITEM = "library/tiktok/blendmaker/7301234567890";
export const EXTRACT_URL = "https://www.tiktok.com/@blendmaker/video/7301234567890";

/** A WebP header of `width × height` (VP8X), padded to `bytes`. */
export function webp(width: number, height: number, bytes = 64, fill = 1): Buffer {
  const header = Buffer.alloc(Math.max(30, bytes), fill);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(header.length - 8, 4);
  header.write("WEBP", 8, "ascii");
  header.write("VP8X", 12, "ascii");
  header.writeUInt32LE(10, 16);
  header.writeUInt32LE(0, 20);
  header.writeUIntLE(width - 1, 24, 3);
  header.writeUIntLE(height - 1, 27, 3);
  return header;
}

/**
 * The item cm left after `cm extract --cleanup=none`: media, decoded tracks and the analysis
 * next to `meta.json` and `intel/`, and the printed wrapper pointing at its files.
 */
export function extractItem(s: ResearchSetup, options: { fill?: number } = {}): string {
  const item = join(s.cmRoot, EXTRACT_ITEM);
  write(join(item, "meta.json"), JSON.stringify({ platform: "tiktok", id: "7301234567890" }));
  write(join(item, "video.mp4"), Buffer.alloc(256, 3));
  write(join(item, "audio.wav"), Buffer.alloc(128, 4));
  write(join(item, "frames", "t0001.00.jpg"), Buffer.alloc(32, 5));
  write(join(item, "analysis", "breakdown.json"), "{}");
  write(join(item, "intel", "intel.json"), readFileSync(join(FIXTURES, "intel.v1.json")));
  write(join(item, "intel", "cover.webp"), webp(320, 570, 6_200, options.fill ?? 1));
  write(join(item, "intel", "keyframes.webp"), webp(1920, 1140, 193_800, options.fill ?? 2));
  const wrapper = JSON.parse(readFileSync(join(FIXTURES, "extract.v1.json"), "utf8")) as Record<
    string,
    unknown
  >;
  wrapper.item = { ...(wrapper.item as object), path: item };
  wrapper.files = {
    intel: join(item, "intel", "intel.json"),
    signature: join(item, "intel", "signature.json"),
    cover: join(item, "intel", "cover.webp"),
    sprite: join(item, "intel", "keyframes.webp"),
  };
  write(join(s.base, "result-extract.json"), JSON.stringify(wrapper));
  return item;
}
