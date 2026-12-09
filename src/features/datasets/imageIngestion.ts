import type { ImportResult, ImageRecord, RejectedFile } from "./types";
import { saveImages } from "../../storage/database";
export const MAX_IMAGE_SIZE_BYTES = 25 * 1024 * 1024;
export const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/bmp", "image/avif"]);
const THUMBNAIL_MAX_EDGE = 320;

async function createThumbnail(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const width = bitmap.width, height = bitmap.height;
  const scale = Math.min(1, THUMBNAIL_MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) { bitmap.close(); throw new Error("Could not create an image thumbnail."); }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Thumbnail encoding failed.")), "image/webp", 0.82);
  });
  return { blob, width, height };
}

export async function importImageFiles(
  projectId: string,
  datasetId: string,
  files: File[],
  onProgress?: (completed: number, total: number, saved: number) => void,
): Promise<ImportResult> {
  const imported: ImageRecord[] = [];
  const rejected: RejectedFile[] = [];
  const batch: ImageRecord[] = [];
  let saved = 0;
  const batchSize = 40;
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    if (!ACCEPTED_IMAGE_TYPES.has(file.type)) { rejected.push({ name: file.name, reason: "Unsupported image format." }); continue; }
    if (!file.size) { rejected.push({ name: file.name, reason: "The file is empty." }); continue; }
    if (file.size > MAX_IMAGE_SIZE_BYTES) { rejected.push({ name: file.name, reason: "Exceeds the 25 MB per-image limit." }); continue; }
    try {
      const preview = await createThumbnail(file);
      const image: ImageRecord = {
        id: crypto.randomUUID(), projectId, datasetId, name: file.name, mimeType: file.type,
        size: file.size, width: preview.width, height: preview.height, createdAt: Date.now(),
        original: file, thumbnail: preview.blob,
      };
      imported.push(image);
      batch.push(image);
    } catch {
      rejected.push({ name: file.name, reason: "The browser could not decode this image." });
    }
    if (batch.length >= batchSize || index === files.length - 1) {
      await saveImages(batch.splice(0, batch.length));
      saved = imported.length;
    }
    onProgress?.(index + 1, files.length, saved);
  }
  if (batch.length) {
    await saveImages(batch);
    saved = imported.length;
  }
  onProgress?.(files.length, files.length, saved);
  return { imported, rejected };
}
