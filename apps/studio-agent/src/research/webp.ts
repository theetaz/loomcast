import { open } from "node:fs/promises";

// The pixel size of a WebP file, read from its header (RIFF, then a VP8, VP8L or VP8X chunk), for
// `research.put_frames`. Only the first 30 bytes are read; nothing is decoded.

export interface ImageSize {
  readonly width: number;
  readonly height: number;
}

/** The size in a WebP header, or null when the bytes are not a WebP image. */
export function webpSize(header: Buffer): ImageSize | null {
  if (
    header.length < 30 ||
    header.toString("ascii", 0, 4) !== "RIFF" ||
    header.toString("ascii", 8, 12) !== "WEBP"
  ) {
    return null;
  }
  const chunk = header.toString("ascii", 12, 16);
  switch (chunk) {
    case "VP8 ": {
      // Lossy: a keyframe start code, then 14-bit width and height.
      if (header[23] !== 0x9d || header[24] !== 0x01 || header[25] !== 0x2a) return null;
      return {
        width: header.readUInt16LE(26) & 0x3fff,
        height: header.readUInt16LE(28) & 0x3fff,
      };
    }
    case "VP8L": {
      // Lossless: a signature byte, then 14-bit width - 1 and height - 1 packed in 4 bytes.
      if (header[20] !== 0x2f) return null;
      const bits = header.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    case "VP8X": {
      // Extended: 24-bit canvas width - 1 and height - 1.
      return {
        width: header.readUIntLE(24, 3) + 1,
        height: header.readUIntLE(27, 3) + 1,
      };
    }
    default:
      return null;
  }
}

/** The size of the WebP file at `path`, or null when it is not one. */
export async function webpFileSize(path: string): Promise<ImageSize | null> {
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(30);
    const { bytesRead } = await file.read(header, 0, 30, 0);
    return webpSize(header.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
}
