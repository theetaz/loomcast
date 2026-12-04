import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { IdSchema, type JobType } from "@loomcast/contracts";
import { type JobContext, JobFailure } from "../handlers";
import {
  CONTEXT_INDEX,
  type ContextEntry,
  contextIndex,
  framedArtifactText,
} from "../producer/prompts/stage";
import type { FetchLike, Sleep } from "./context";
import type { PlatformClient } from "./platform";
import { downloadFile } from "./upload";

/** The largest image a skill run downloads into its context folder. */
export const CONTEXT_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

/** `<workspace>/studio/<studioProjectId>/context/<runId>`: one folder per skill run. */
export function contextDirFor(
  workspaceDir: string,
  studioProjectId: string,
  runId: string,
): string {
  return join(
    workspaceDir,
    "studio",
    IdSchema.parse(studioProjectId),
    "context",
    IdSchema.parse(runId),
  );
}

/** A role or title as a file-name part: lowercase letters, digits and dashes. */
function slug(text: string, max: number): string {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
  return cleaned.length === 0 ? "artifact" : cleaned;
}

export interface MaterialiseOptions {
  /** The context folder; it is emptied first, so it holds only the named artifacts. */
  readonly dir: string;
  readonly studioProjectId: string;
  readonly artifactIds: readonly string[];
  readonly fetch?: FetchLike;
  readonly sleep?: Sleep;
}

/**
 * Writes the named artifacts, and only those, into the context folder, with `CONTEXT.md` listing
 * them. Each must belong to the project. Text is written as markdown, third-party text inside an
 * `<untrusted_artifact_text>` frame; images up to 20 MB are downloaded (checked against their
 * SHA-256); other files are listed but not downloaded.
 */
export async function materialiseArtifacts(
  ctx: JobContext<JobType>,
  platform: PlatformClient,
  options: MaterialiseOptions,
): Promise<ContextEntry[]> {
  await rm(options.dir, { recursive: true, force: true });
  await mkdir(options.dir, { recursive: true, mode: 0o700 });
  const entries: ContextEntry[] = [];
  for (const [index, artifactId] of options.artifactIds.entries()) {
    const { artifact, text, untrusted, download } = await platform.getStudioArtifact({
      artifactId,
    });
    if (artifact.id !== artifactId || artifact.studioProjectId !== options.studioProjectId) {
      throw new JobFailure("invalid_payload", `Artifact ${artifactId} is not this project's`);
    }
    const stem = `${String(index + 1).padStart(2, "0")}-${slug(artifact.role, 40)}`;
    const base = { artifactId, role: artifact.role, title: artifact.title, untrusted };
    if (text !== null) {
      const file = `${stem}.md`;
      await writeFile(
        join(options.dir, file),
        framedArtifactText(text, { artifactId, role: artifact.role, untrusted }),
        { encoding: "utf8", mode: 0o600 },
      );
      entries.push({ ...base, file });
      continue;
    }
    const asset = artifact.asset;
    const extension = asset === null ? undefined : IMAGE_EXTENSIONS[asset.mime];
    if (asset === null || download === null || extension === undefined) {
      entries.push({ ...base, file: null, note: "not an image; read it in the app" });
      continue;
    }
    if (asset.bytes > CONTEXT_IMAGE_MAX_BYTES || asset.status !== "ready") {
      entries.push({ ...base, file: null, note: "too large or not ready" });
      continue;
    }
    const file = `${stem}${extension}`;
    await downloadFile({
      url: download.url,
      path: join(options.dir, file),
      sha256: asset.sha256,
      signal: ctx.signal,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    });
    entries.push({ ...base, file });
  }
  await writeFile(join(options.dir, CONTEXT_INDEX), contextIndex(entries), {
    encoding: "utf8",
    mode: 0o600,
  });
  return entries;
}
