import type { Asset, AssetMimeType } from "@loomcast/contracts";
import {
  checkReferenceFile,
  referenceMediaMime,
  sha256OfFile,
  type UploadStage,
  uploadAsset,
  uploadFilename,
  type XhrFactory,
} from "@/features/kb/media-upload";
import { ApiError } from "@/lib/api";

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
