import { getVectorBounds, validateVectorAnnotation, type VectorAnnotation, type VectorGeometry } from "../annotation/vectorGeometry";
import type { DatasetSplit, ImportedImage, ProjectTaskType } from "./types";
import type { DatasetProjectAnnotationSource } from "../../storage/database";

export type DatasetReadinessProjectResult = {
  projectId: string;
  taskType?: ProjectTaskType;
  totalImages: number;
  labelledImages: number;
  missingLabels: number;
  invalidGeometries: number;
  outOfBoundsGeometries: number;
  invalidClassReferences: number;
  validVectorObjects: number;
  validRasterMasks: number;
  invalidRasterMasks: number;
  taskSpecificIssues: number;
  taskRuleMessage?: string;
};

export type DatasetReadinessReport = {
  totalImages: number;
  unassignedImages: number;
  projects: DatasetReadinessProjectResult[];
  checkedAt: number;
};

const hasRasterData = (value: unknown): boolean =>
  typeof Blob !== "undefined" && value instanceof Blob ? value.size > 0
    : value instanceof ArrayBuffer ? value.byteLength > 0 : false;

const validPolygon = (points: unknown): points is { x: number; y: number }[] =>
  Array.isArray(points) && points.length >= 3 && points.every(point =>
    point && Number.isFinite(point.x) && Number.isFinite(point.y),
  );

function withinImageBounds(bounds: { x: number; y: number; width: number; height: number }, image: ImportedImage): boolean {
  const epsilon = 0.5;
  return bounds.x >= -epsilon && bounds.y >= -epsilon
    && bounds.x + bounds.width <= image.width + epsilon
    && bounds.y + bounds.height <= image.height + epsilon;
}

function hasAreaGeometry(geometry: VectorGeometry): boolean {
  return geometry.type === "rectangle" || geometry.type === "circle"
    || geometry.type === "ellipse" || geometry.type === "polygon";
}

/** Validate labels, task-specific geometry and split assignment without mutating source data. */
export function buildDatasetReadinessReport(
  images: ImportedImage[],
  datasetId: string,
  sources: DatasetProjectAnnotationSource[],
): DatasetReadinessReport {
  const unassignedImages = images.filter(image =>
    (image.splitByDataset?.[datasetId] ?? "unassigned") === "unassigned",
  ).length;

  const projects = sources.map(source => {
    const classById = new Map(source.classes.map(item => [item.id, item]));
    const classByValue = new Map(source.classes.map(item => [item.value, item]));
    const byImage = new Map(source.annotations.map(annotation => [annotation.imageId, annotation]));
    let labelledImages = 0;
    let invalidGeometries = 0;
    let outOfBoundsGeometries = 0;
    let invalidClassReferences = 0;
    let validVectorObjects = 0;
    let validRasterMasks = 0;
    let invalidRasterMasks = 0;
    let taskSpecificIssues = 0;

    images.forEach(image => {
      const annotation = byImage.get(image.id);
      if (!annotation) {
        if (source.taskType === "classification") taskSpecificIssues += 1;
        return;
      }
      let hasValidLabel = false;
      let hasAreaLabel = false;
      let hasRasterLabel = false;
      let hasInstanceLabel = false;

      const rawVectors: unknown = annotation.vectorObjects;
      const vectors = Array.isArray(rawVectors) ? rawVectors : [];
      if (rawVectors != null && !Array.isArray(rawVectors)) invalidGeometries += 1;
      vectors.forEach(item => {
        if (!item || typeof item !== "object") {
          invalidGeometries += 1;
          invalidClassReferences += 1;
          return;
        }
        const candidate = item as VectorAnnotation;
        const classRecord = classById.get(candidate.classId);
        if (!classRecord || classRecord.value !== candidate.classValue || classByValue.get(candidate.classValue)?.id !== candidate.classId) {
          invalidClassReferences += 1;
        }
        let valid = false;
        try { valid = validateVectorAnnotation(candidate); } catch { valid = false; }
        if (!valid) {
          invalidGeometries += 1;
          return;
        }
        validVectorObjects += 1;
        hasValidLabel = true;
        if (!withinImageBounds(getVectorBounds(candidate.geometry), image)) outOfBoundsGeometries += 1;
        if (hasAreaGeometry(candidate.geometry)) {
          hasAreaLabel = true;
          if (candidate.instanceId) hasInstanceLabel = true;
        }
      });

      const rawPolygons: unknown = annotation.polygons;
      const polygons = Array.isArray(rawPolygons) ? rawPolygons : [];
      if (rawPolygons != null && !Array.isArray(rawPolygons)) invalidGeometries += 1;
      polygons.forEach(item => {
        if (!item || typeof item !== "object") {
          invalidGeometries += 1;
          invalidClassReferences += 1;
          return;
        }
        if (!classByValue.has(item.classValue)) invalidClassReferences += 1;
        if (!validPolygon(item.points)) {
          invalidGeometries += 1;
          return;
        }
        hasValidLabel = true;
        hasAreaLabel = true;
        if (item.instanceId) hasInstanceLabel = true;
        const polygonPoints = item.points as { x: number; y: number }[];
        const xs = polygonPoints.map(point => point.x);
        const ys = polygonPoints.map(point => point.y);
        const bounds = {
          x: Math.min(...xs), y: Math.min(...ys),
          width: Math.max(...xs) - Math.min(...xs),
          height: Math.max(...ys) - Math.min(...ys),
        };
        if (!withinImageBounds(bounds, image)) outOfBoundsGeometries += 1;
      });

      const hasSemanticRaster = hasRasterData(annotation.mask);
      const hasInstanceRaster = hasRasterData(annotation.instanceMask);
      const rawRasterMasks: unknown = annotation.rasterMasks;
      if (rawRasterMasks != null && !Array.isArray(rawRasterMasks)) invalidRasterMasks += 1;
      const rasterMasks = Array.isArray(rawRasterMasks) ? rawRasterMasks : [];
      rasterMasks.forEach(item => {
        if (!item || typeof item !== "object") { invalidRasterMasks += 1; return; }
        const raster = item as NonNullable<typeof annotation.rasterMasks>[number];
        const classRecord = classById.get(raster.classId);
        if (!classRecord || classRecord.value !== raster.classValue) invalidClassReferences += 1;
        const validMask = !!raster.id && !!raster.instanceId
          && !!raster.mask && raster.mask.width === image.width && raster.mask.height === image.height
          && raster.mask.data instanceof Uint8Array && raster.mask.data.length === image.width * image.height
          && raster.mask.data.some(value => value !== 0)
          && !!raster.provenance?.predictionId && !!raster.provenance?.modelId
          && !!raster.provenance?.modelName && !!raster.provenance?.modelVersion;
        if (!validMask) { invalidRasterMasks += 1; return; }
        validRasterMasks += 1;
        hasRasterLabel = true;
        hasValidLabel = true;
        hasAreaLabel = true;
        hasInstanceLabel = true;
      });
      hasRasterLabel = hasRasterLabel || hasSemanticRaster || hasInstanceRaster;
      if (hasRasterLabel) hasValidLabel = true;
      if (hasValidLabel) labelledImages += 1;

      // Rules are deliberately conservative: unsupported representations are
      // reported rather than silently treated as valid training labels.
      switch (source.taskType) {
        case "classification":
          // The current annotation schema has no image-level class-label field.
          taskSpecificIssues += 1;
          break;
        case "object-detection":
          if (hasValidLabel && !hasAreaLabel) taskSpecificIssues += 1;
          if (!hasValidLabel) { /* Missing-label count already reports this image. */ }
          break;
        case "semantic-segmentation":
          if (hasValidLabel && !hasAreaLabel && !hasSemanticRaster) taskSpecificIssues += 1;
          break;
        case "instance-segmentation":
          if (hasValidLabel && !hasInstanceRaster && !hasInstanceLabel) taskSpecificIssues += 1;
          break;
        default:
          break;
      }
    });

    const taskRuleMessage = source.taskType === "classification"
      ? "Image-level classification labels are not supported by the current annotation record format."
      : source.taskType === "object-detection"
        ? "Detection labels must contain area-based objects; point and line-only annotations are not valid detections."
        : source.taskType === "semantic-segmentation"
          ? "Segmentation labels need area geometry or a semantic raster mask."
          : source.taskType === "instance-segmentation"
            ? "Instance segmentation needs instance IDs on area objects or a non-empty instance mask."
            : undefined;

    return {
      projectId: source.projectId,
      taskType: source.taskType,
      totalImages: images.length,
      labelledImages,
      missingLabels: Math.max(0, images.length - labelledImages),
      invalidGeometries,
      outOfBoundsGeometries,
      invalidClassReferences,
      validVectorObjects,
      validRasterMasks,
      invalidRasterMasks,
      taskSpecificIssues,
      taskRuleMessage,
    };
  });

  return { totalImages: images.length, unassignedImages, projects, checkedAt: Date.now() };
}

export function getSplitForImage(image: ImportedImage, datasetId: string): DatasetSplit {
  return image.splitByDataset?.[datasetId] ?? "unassigned";
}
