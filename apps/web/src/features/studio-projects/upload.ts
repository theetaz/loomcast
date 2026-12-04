import {
  ASSET_KIND_MAX_BYTES,
  ASSET_KIND_MIME_TYPES,
  type Asset,
  type AssetMimeType,
  isAssetMimeTypeFor,
  STUDIO_LIMITS,
  type StudioArtifact,
} from "@loomcast/contracts";
import {
  checkReferenceFile,
  putFile,
  referenceMediaMime,
  sha256OfFile,
  type UploadStage,
  uploadAsset,
  uploadFilename,
  type XhrFactory,
} from "@/features/kb/media-upload";
import { ApiError, api, isApiError } from "@/lib/api";

export { REFERENCE_MEDIA_ACCEPT as SOURCE_FILE_ACCEPT } from "@/features/kb/media-upload";

/** One step of an upload and how far it is (0 to 1). */
export interface StudioUploadProgress {
  stage: Extract<UploadStage, "checksum" | "upload" | "verify">;
  share: number;
}

const STAGE_LABELS: Record<StudioUploadProgress["stage"], string> = {
  checksum: "Reading",
  upload: "Uploading",
  verify: "Checking",
};

/** "Uploading 42%", for an upload's progress line. */
export function uploadProgressText(progress: StudioUploadProgress): string {
  const percent = Math.round(progress.share * 100);
  return progress.stage === "verify"
    ? STAGE_LABELS.verify
    : `${STAGE_LABELS[progress.stage]} ${percent}%`;
}

/** Why `file` can't be a project's source, or null when it can: a video or audio file. */
export function checkSourceFile(file: Pick<File, "name" | "type" | "size">): string | null {
  return checkReferenceFile(file);
}

/**
 * Uploads a source file the way references are uploaded: hashed in slices, stored as the
 * workspace's `reference_media` asset (`assets.createUpload`, the PUT, `assets.finalize`). The
 * caller then adds it as a source with `{assetId, title}`.
 */
export async function uploadSourceFile(
  file: File,
  workspaceId: string,
  options: {
    onProgress?: (progress: StudioUploadProgress) => void;
    signal?: AbortSignal;
    createXhr?: XhrFactory;
  } = {},
): Promise<Asset> {
  const { onProgress, signal, createXhr } = options;
  const problem = checkSourceFile(file);
  if (problem) throw new ApiError(400, "validation_failed", problem);
  const mime = referenceMediaMime(file) as AssetMimeType;
  onProgress?.({ stage: "checksum", share: 0 });
  const sha256 = await sha256OfFile(file, {
    signal,
    onProgress: (share) => onProgress?.({ stage: "checksum", share }),
  });
  onProgress?.({ stage: "upload", share: 0 });
  return uploadAsset(
    file,
    {
      workspaceId,
      kind: "reference_media",
      filename: uploadFilename(file.name),
      mime,
      bytes: file.size,
      sha256,
    },
    { signal, createXhr, onProgress: (stage, share) => onProgress?.({ stage, share }) },
  );
}

const STUDIO_MIME_BY_EXTENSION: Record<string, AssetMimeType> = {
  txt: "text/plain",
  md: "text/plain",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/x-m4a",
};

/** What the project's file picker offers: the types a `studio` asset can hold. */
export const PROJECT_FILE_ACCEPT = [
  ...ASSET_KIND_MIME_TYPES.studio,
  ...Object.keys(STUDIO_MIME_BY_EXTENSION).map((extension) => `.${extension}`),
].join(",");

/** The MIME type to store `file` as in a project, or null when a project can't hold it. */
export function projectFileMime(file: Pick<File, "name" | "type">): AssetMimeType | null {
  if (file.type && isAssetMimeTypeFor("studio", file.type)) return file.type as AssetMimeType;
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  return file.type === "" || file.type === "application/octet-stream" || extension === "md"
    ? (STUDIO_MIME_BY_EXTENSION[extension] ?? null)
    : null;
}

/** Why `file` can't be added to a project, or null when it can. */
export function checkProjectFile(file: Pick<File, "name" | "type" | "size">): string | null {
  if (!projectFileMime(file)) {
    return "Choose a text file, a JPEG, PNG or WebP image, an MP4 or MOV video, or an MP3, WAV or M4A audio file.";
  }
  if (file.size === 0) return "That file is empty.";
  if (file.size > ASSET_KIND_MAX_BYTES.studio)
    return "That file is over 500 MB, the most a project takes.";
  return null;
}

/**
 * Adds a file to a project as an uploaded artifact, in two steps: `studio.artifacts.createUpload`
 * answers the artifact and where to PUT the bytes (nothing when the workspace already has the
 * same file), then `studio.artifacts.finalize` checks them. A `409 upload_missing` PUTs once more.
 */
export async function uploadProjectFile(
  file: File,
  projectId: string,
  options: {
    onProgress?: (progress: StudioUploadProgress) => void;
    signal?: AbortSignal;
    createXhr?: XhrFactory;
  } = {},
): Promise<StudioArtifact> {
  const { onProgress, signal, createXhr } = options;
  const problem = checkProjectFile(file);
  if (problem) throw new ApiError(400, "validation_failed", problem);
  const mime = projectFileMime(file) as AssetMimeType;
  onProgress?.({ stage: "checksum", share: 0 });
  const sha256 = await sha256OfFile(file, {
    signal,
    onProgress: (share) => onProgress?.({ stage: "checksum", share }),
  });
  onProgress?.({ stage: "upload", share: 0 });
  const created = await api.request("studio.artifacts.createUpload", {
    params: { id: projectId },
    body: {
      title: file.name.slice(0, STUDIO_LIMITS.artifactTitle),
      filename: uploadFilename(file.name),
      mime,
      bytes: file.size,
      sha256,
    },
    signal,
  });
  if (!created.upload) return created.artifact;
  const upload = created.upload;
  const put = () =>
    putFile(upload, file, {
      signal,
      createXhr,
      onProgress: (share) => onProgress?.({ stage: "upload", share }),
    });
  const finalize = () =>
    api.request("studio.artifacts.finalize", { params: { id: created.artifact.id }, signal });
  await put();
  onProgress?.({ stage: "verify", share: 0 });
  try {
    return await finalize();
  } catch (error) {
    if (!(isApiError(error, 409) && error.code === "upload_missing")) throw error;
    await put();
    onProgress?.({ stage: "verify", share: 0 });
    return finalize();
  }
}
