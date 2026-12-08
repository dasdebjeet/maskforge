// CI validation touch: keep snapshot-export changes covered by push checks.
import type { DatasetRecord, ImportedImage, ProjectRecord, DatasetSplit } from "./types";
import { getDatasetProjectAnnotationSources, getOriginalImage } from "../../storage/database";

export type SnapshotImage = {
  id: string; name: string; mimeType: string; size: number; width: number; height: number;
  split: DatasetSplit; sha256: string; original: { encoding: "base64"; data: string };
};
export type DatasetSnapshotManifest = {
  format: "maskforge-dataset-snapshot"; version: 1; snapshotId: string; createdAt: string;
  dataset: { id: string; name: string; description: string; createdAt: number; updatedAt?: number };
  splitCounts: Record<DatasetSplit, number>;
  projects: Array<{ id: string; name: string; taskType?: ProjectRecord["taskType"]; classes: NonNullable<ProjectRecord["classes"]> }>;
  images: SnapshotImage[];
  annotations: Array<{ projectId: string; imageId: string; record: unknown }>;
  validation: { totalImages: number; unassignedImages: number; missingOriginals: string[]; annotationCoverage: Array<{ projectId: string; annotatedImages: number }> };
};

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}
async function blobToBase64(blob: Blob): Promise<string> {
  return toBase64(new Uint8Array(await blob.arrayBuffer()));
}
async function encodeValue(value: unknown): Promise<unknown> {
  if (value instanceof Blob) return { __maskforgeBinary: "base64", mimeType: value.type, data: await blobToBase64(value) };
  if (value instanceof ArrayBuffer) return { __maskforgeBinary: "base64", mimeType: "application/octet-stream", data: toBase64(new Uint8Array(value)) };
  if (ArrayBuffer.isView(value)) return { __maskforgeBinary: "base64", mimeType: "application/octet-stream", data: toBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
  if (Array.isArray(value)) return Promise.all(value.map(encodeValue));
  if (value && typeof value === "object") {
    const entries = await Promise.all(Object.entries(value).map(async ([key, child]) => [key, await encodeValue(child)] as const));
    return Object.fromEntries(entries);
  }
  return value;
}
async function sha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function buildDatasetSnapshot(
  dataset: DatasetRecord,
  images: ImportedImage[],
  projects: ProjectRecord[],
  onProgress: (checked: number, total: number) => void,
): Promise<{ manifest: DatasetSnapshotManifest; blob: Blob; fileName: string }> {
  if (!images.length) throw new Error("Add images to this dataset before exporting.");
  const unassignedCount = images.filter(image => (image.splitByDataset?.[dataset.id] ?? "unassigned") === "unassigned").length;
  if (unassignedCount > 0) throw new Error("Assign all " + unassignedCount + " unassigned image(s) to a dataset split before exporting.");
  const linkedProjects = projects;
  const projectIds = linkedProjects.map(project => project.id);
  const sources = await getDatasetProjectAnnotationSources(images.map(image => image.id), projectIds);
  const annotations: DatasetSnapshotManifest["annotations"] = [];
  const annotationCoverage: DatasetSnapshotManifest["validation"]["annotationCoverage"] = [];
  for (const source of sources) {
    let annotatedImages = 0;
    for (const annotation of source.annotations) {
      const record = await encodeValue(annotation);
      annotations.push({ projectId: source.projectId, imageId: annotation.imageId, record });
      const hasLabels = !!(annotation.vectorObjects?.length || annotation.polygons?.length || annotation.rasterMasks?.length
        || (annotation.mask instanceof Blob ? annotation.mask.size : annotation.mask?.byteLength)
        || (annotation.instanceMask instanceof Blob ? annotation.instanceMask.size : annotation.instanceMask?.byteLength));
      if (hasLabels) annotatedImages += 1;
    }
    annotationCoverage.push({ projectId: source.projectId, annotatedImages });
  }

  const splitCounts: Record<DatasetSplit, number> = { unassigned: 0, train: 0, validation: 0, test: 0 };
  const missingOriginals: string[] = [];
  const snapshotImages: SnapshotImage[] = [];
  for (let index = 0; index < images.length; index++) {
    const image = images[index];
    const split = image.splitByDataset?.[dataset.id] ?? "unassigned";
    splitCounts[split] += 1;
    const original = await getOriginalImage(image.id);
    if (!original) { missingOriginals.push(image.name); onProgress(index + 1, images.length); continue; }
    snapshotImages.push({
      id: image.id, name: image.name, mimeType: image.mimeType, size: original.size,
      width: image.width, height: image.height, split,
      sha256: await sha256(original),
      original: { encoding: "base64", data: await blobToBase64(original) },
    });
    onProgress(index + 1, images.length);
  }
  if (missingOriginals.length) {
    throw new Error("Export stopped: " + missingOriginals.length + " original image file(s) are missing. Run Dataset Integrity before retrying.");
  }
  const manifest: DatasetSnapshotManifest = {
    format: "maskforge-dataset-snapshot", version: 1, snapshotId: crypto.randomUUID(), createdAt: new Date().toISOString(),
    dataset: { id: dataset.id, name: dataset.name, description: dataset.description ?? "", createdAt: dataset.createdAt, updatedAt: dataset.updatedAt },
    splitCounts,
    projects: linkedProjects.map(project => ({ id: project.id, name: project.name, taskType: project.taskType, classes: project.classes ?? [] })),
    images: snapshotImages,
    annotations,
    validation: {
      totalImages: images.length, unassignedImages: splitCounts.unassigned, missingOriginals,
      annotationCoverage,
    },
  };
  const blob = new Blob([JSON.stringify(manifest)], { type: "application/vnd.maskforge.dataset-snapshot+json" });
  const safeName = dataset.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "dataset";
  return { manifest, blob, fileName: safeName + "-snapshot-" + new Date().toISOString().slice(0, 10) + ".maskforge-dataset.json" };
}
