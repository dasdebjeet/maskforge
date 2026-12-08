import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileArchive, LoaderCircle, ShieldCheck } from "lucide-react";
import { CustomDropdown } from "../../components/CustomDropdown";
import { getDatasetProjectAnnotationSources, getOriginalImage } from "../../storage/database";
import type { AnnotationClass, AnnotationInstance, DatasetRecord, DatasetSplit, ImportedImage, ProjectRecord } from "./types";
import type { VectorAnnotation } from "../annotation/vectorGeometry";
import { getVectorBounds, validateVectorAnnotation } from "../annotation/vectorGeometry";
import { rasterizeVectorAnnotations } from "../annotation/vectorOperations";
import { createSemanticSegmentationDatasetArchive, createSplitAwareDatasetArchive, downloadArchive, type SemanticSplitDatasetImage, type SplitDatasetImage } from "../annotation/datasetArchiveFormats";

type Props = { dataset: DatasetRecord; images: ImportedImage[]; projects: ProjectRecord[]; onNotice: (message: string) => void };
type ExportFormat = "yolo" | "coco" | "semantic-png";
type Finding = { imageName?: string; message: string };
type Prepared =
  | { images: SplitDatasetImage[]; format: "yolo-detection" | "yolo-segmentation" | "coco"; taskType: "object-detection" | "instance-segmentation"; warnings: Finding[] }
  | { semanticImages: SemanticSplitDatasetImage[]; classes: AnnotationClass[]; format: "semantic-png"; taskType: "semantic-segmentation"; warnings: Finding[] };

const areaGeometry = (annotation: VectorAnnotation) => ["rectangle", "circle", "ellipse", "polygon"].includes(annotation.geometry.type);
const inBounds = (annotation: VectorAnnotation, image: ImportedImage) => {
  const bounds = getVectorBounds(annotation.geometry), epsilon = 0.5;
  return bounds.x >= -epsilon && bounds.y >= -epsilon
    && bounds.x + bounds.width <= image.width + epsilon
    && bounds.y + bounds.height <= image.height + epsilon;
};
const hasBinary = (value: unknown) => value instanceof Blob ? value.size > 0
  : value instanceof ArrayBuffer ? value.byteLength > 0 : false;


async function prepareSemanticSegmentationExport(
  dataset: DatasetRecord,
  images: ImportedImage[],
  project: ProjectRecord,
): Promise<{ prepared?: Prepared; blockers: Finding[] }> {
  const blockers: Finding[] = [];
  const unassigned = images.filter(image => (image.splitByDataset?.[dataset.id] ?? "unassigned") === "unassigned");
  blockers.push(...unassigned.map(image => ({ imageName: image.name, message: "Assign this image to Train, Validation or Test." })));
  if (!images.some(image => (image.splitByDataset?.[dataset.id] ?? "unassigned") === "train")) blockers.push({ message: "At least one image must be assigned to Train." });
  const sources = await getDatasetProjectAnnotationSources(images.map(image => image.id), [project.id]);
  const source = sources[0];
  if (!source) return { blockers: [...blockers, { message: "Could not load this project's annotation records." }] };
  const classes = source.classes;
  if (!classes.length) blockers.push({ message: "Add at least one project class before exporting." });
  if (classes.some(cls => !Number.isInteger(cls.value) || cls.value < 1 || cls.value > 255)
    || new Set(classes.map(cls => cls.id)).size !== classes.length
    || new Set(classes.map(cls => cls.value)).size !== classes.length) {
    blockers.push({ message: "Class IDs and pixel values must be unique; pixel values must be integers from 1 to 255 (0 is background)." });
  }
  const classById = new Map(classes.map(cls => [cls.id, cls]));
  const classByValue = new Map(classes.map(cls => [cls.value, cls]));
  const records = new Map(source.annotations.map(record => [record.imageId, record]));
  const warnings: Finding[] = [];
  const semanticImages: SemanticSplitDatasetImage[] = [];
  const fileNames = new Set<string>();
  const maskStems = new Set<string>();

  for (const image of images) {
    const split = image.splitByDataset?.[dataset.id] ?? "unassigned";
    if (split === "unassigned") continue;
    const fileName = image.name.split("/").pop() ?? image.name;
    const fileKey = fileName.toLowerCase();
    const dot = fileName.lastIndexOf(".");
    const maskStem = (dot > 0 ? fileName.slice(0, dot) : fileName).toLowerCase();
    if (fileNames.has(fileKey)) blockers.push({ imageName: image.name, message: "Duplicate image filename." });
    if (maskStems.has(maskStem)) blockers.push({ imageName: image.name, message: "Duplicate filename stem would overwrite a mask PNG." });
    fileNames.add(fileKey); maskStems.add(maskStem);
    const original = await getOriginalImage(image.id);
    if (!original) { blockers.push({ imageName: image.name, message: "Original image is missing." }); continue; }
    if (original.size !== image.size) blockers.push({ imageName: image.name, message: "Original file size differs from stored metadata." });
    try {
      const bitmap = await createImageBitmap(original);
      const matches = bitmap.width === image.width && bitmap.height === image.height;
      bitmap.close();
      if (!matches) blockers.push({ imageName: image.name, message: "Original image dimensions differ from stored metadata." });
    } catch { blockers.push({ imageName: image.name, message: "Original image cannot be decoded." }); }
    const record = records.get(image.id);
    if (record && (record.width !== image.width || record.height !== image.height)) blockers.push({ imageName: image.name, message: "Annotation dimensions differ from source image." });
    const raw = record?.vectorObjects;
    if (raw != null && !Array.isArray(raw)) { blockers.push({ imageName: image.name, message: "Stored vector annotations are malformed." }); continue; }
    let vectors: VectorAnnotation[] = Array.isArray(raw) ? raw as VectorAnnotation[] : [];
    if (!vectors.length && record?.polygons?.length) vectors = record.polygons.map(polygon => {
      const cls = classByValue.get(polygon.classValue);
      return { id: polygon.id, classId: cls?.id ?? "", classValue: polygon.classValue, instanceId: polygon.instanceId,
        geometry: { type: "polygon" as const, points: polygon.points }, createdAt: record.updatedAt, updatedAt: record.updatedAt };
    });
    let mask: Uint8Array;
    if (vectors.length) {
      let valid = true;
      vectors.forEach((annotation, index) => {
        let geometryValid = false;
        try { geometryValid = validateVectorAnnotation(annotation); } catch { geometryValid = false; }
        if (!geometryValid) { valid = false; blockers.push({ imageName: image.name, message: "Annotation " + (index + 1) + " has invalid geometry." }); return; }
        const cls = classById.get(annotation.classId);
        if (!cls || cls.value !== annotation.classValue) { valid = false; blockers.push({ imageName: image.name, message: "Annotation " + (index + 1) + " references an unknown class." }); }
        if (!areaGeometry(annotation)) { valid = false; blockers.push({ imageName: image.name, message: "Point and line annotations cannot form semantic regions." }); }
        if (!inBounds(annotation, image)) { valid = false; blockers.push({ imageName: image.name, message: "Annotation " + (index + 1) + " extends beyond image bounds." }); }
      });
      if (!valid) continue;
      mask = rasterizeVectorAnnotations(vectors, image.width, image.height).semanticMask;
    } else if (record?.mask instanceof ArrayBuffer) {
      mask = new Uint8Array(record.mask.slice(0));
      if (mask.length !== image.width * image.height) { blockers.push({ imageName: image.name, message: "Raster mask dimensions do not match source image." }); continue; }
      const unknown = mask.find(value => value !== 0 && !classByValue.has(value));
      if (unknown !== undefined) { blockers.push({ imageName: image.name, message: "Raster mask contains unknown class ID " + unknown + "." }); continue; }
    } else if (record?.mask instanceof Blob) {
      try {
        const bitmap = await createImageBitmap(record.mask);
        if (bitmap.width !== image.width || bitmap.height !== image.height) {
          bitmap.close();
          throw new Error("Legacy raster-mask dimensions do not match the source image.");
        }
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) { bitmap.close(); throw new Error("Could not read the legacy raster mask."); }
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const pixels = context.getImageData(0, 0, image.width, image.height).data;
        const palette = classes.map(cls => ({
          value: cls.value,
          rgb: cls.color.replace("#", "").match(/../g)?.map(channel => parseInt(channel, 16)) ?? [],
        }));
        mask = new Uint8Array(image.width * image.height);
        let unknownPixels = 0;
        for (let index = 0; index < mask.length; index += 1) {
          const offset = index * 4;
          if (pixels[offset + 3] <= 96) continue;
          let nearest: typeof palette[number] | undefined;
          let distance = Infinity;
          for (const candidate of palette) {
            if (candidate.rgb.length !== 3) continue;
            const candidateDistance = (pixels[offset] - candidate.rgb[0]) ** 2
              + (pixels[offset + 1] - candidate.rgb[1]) ** 2
              + (pixels[offset + 2] - candidate.rgb[2]) ** 2;
            if (candidateDistance < distance) { nearest = candidate; distance = candidateDistance; }
          }
          if (!nearest || distance > 90 * 90 * 3) { unknownPixels += 1; continue; }
          mask[index] = nearest.value;
        }
        if (unknownPixels) throw new Error(unknownPixels + " opaque pixels could not be matched confidently to the project class palette.");
      } catch (cause) {
        blockers.push({ imageName: image.name, message: cause instanceof Error ? cause.message : "Could not convert the legacy raster mask." });
        continue;
      }
    } else {
      mask = new Uint8Array(image.width * image.height);
      warnings.push({ imageName: image.name, message: "No semantic labels found; exported as a background-only image." });
    }
    // Accepted AI masks retain their exact binary pixels. Overlay them after vector
    // rasterization so semantic exports do not silently replace the lossless mask
    // with a contour approximation.
    for (const raster of record?.rasterMasks ?? []) {
      const cls = classById.get(raster.classId);
      if (!cls || cls.value !== raster.classValue) {
        blockers.push({ imageName: image.name, message: "An accepted raster mask references an unknown class." });
        continue;
      }
      if (!raster.mask || raster.mask.width !== image.width || raster.mask.height !== image.height
        || !(raster.mask.data instanceof Uint8Array) || raster.mask.data.length !== image.width * image.height) {
        blockers.push({ imageName: image.name, message: "An accepted raster mask does not match the source image dimensions." });
        continue;
      }
      for (let pixel = 0; pixel < raster.mask.data.length; pixel += 1) {
        if (raster.mask.data[pixel] !== 0) mask[pixel] = raster.classValue;
      }
    }
    semanticImages.push({ id: image.id, name: image.name, width: image.width, height: image.height, mimeType: image.mimeType,
      original, split: split as Exclude<DatasetSplit, "unassigned">, semanticMask: mask,
      bundle: { annotations: vectors, classes, instances: (record?.instances ?? []) as AnnotationInstance[] } });
  }
  if (blockers.length) return { blockers };
  return { blockers: [], prepared: { semanticImages, classes, format: "semantic-png", taskType: "semantic-segmentation", warnings } };
}

async function prepareFrameworkExport(
  dataset: DatasetRecord,
  images: ImportedImage[],
  project: ProjectRecord,
  format: ExportFormat,
): Promise<{ prepared?: Prepared; blockers: Finding[] }> {
  const taskType = project.taskType;
  if (taskType === "semantic-segmentation") return prepareSemanticSegmentationExport(dataset, images, project);
  if (taskType !== "object-detection" && taskType !== "instance-segmentation") {
    return { blockers: [{ message: taskType === "classification"
      ? "Classification export is unavailable until image-level class labels are added to maskforge."
      : "Set this project's task type to Object Detection or Instance Segmentation before exporting." }] };
  }
  const unassigned = images.filter(image => (image.splitByDataset?.[dataset.id] ?? "unassigned") === "unassigned");
  const blockers: Finding[] = unassigned.map(image => ({ imageName: image.name, message: "Assign this image to Train, Validation or Test." }));
  if (!images.some(image => (image.splitByDataset?.[dataset.id] ?? "unassigned") === "train")) {
    blockers.push({ message: "At least one image must be assigned to the Train split." });
  }
  const filenameKeys = new Set<string>();
  images.forEach(image => {
    const key = image.name.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? image.name.toLowerCase();
    if (filenameKeys.has(key)) blockers.push({ imageName: image.name, message: "Duplicate filenames are not safe in a portable training archive." });
    filenameKeys.add(key);
  });

  const sources = await getDatasetProjectAnnotationSources(images.map(image => image.id), [project.id]);
  const source = sources[0];
  if (!source) return { blockers: [...blockers, { message: "Could not load this project's annotation records." }] };
  const classById = new Map(source.classes.map(item => [item.id, item]));
  const classByValue = new Map(source.classes.map(item => [item.value, item]));
  if (!source.classes.length) blockers.push({ message: "Add at least one class to the selected project before exporting." });
  if (new Set(source.classes.map(item => item.id)).size !== source.classes.length
    || new Set(source.classes.map(item => item.value)).size !== source.classes.length) {
    blockers.push({ message: "The project's class palette contains duplicate IDs or class values." });
  }
  const annotationsByImage = new Map(source.annotations.map(annotation => [annotation.imageId, annotation]));
  const warnings: Finding[] = [];
  const preparedImages: SplitDatasetImage[] = [];

  for (const image of images) {
    const split = image.splitByDataset?.[dataset.id] ?? "unassigned";
    if (split === "unassigned") continue;
    const original = await getOriginalImage(image.id);
    if (!original) {
      blockers.push({ imageName: image.name, message: "Original image file is missing from local storage." });
      continue;
    }
    if (original.size !== image.size) {
      blockers.push({ imageName: image.name, message: "Original file size does not match the image metadata. Run Dataset Integrity before exporting." });
    }
    try {
      const bitmap = await createImageBitmap(original);
      if (bitmap.width !== image.width || bitmap.height !== image.height) {
        blockers.push({ imageName: image.name, message: "Original image dimensions do not match the stored metadata." });
      }
      bitmap.close();
    } catch {
      blockers.push({ imageName: image.name, message: "The original file exists but cannot be decoded as an image." });
    }
    const record = annotationsByImage.get(image.id);
    const rawVectors = record?.vectorObjects;
    if (rawVectors != null && !Array.isArray(rawVectors)) {
      blockers.push({ imageName: image.name, message: "The stored vector annotation collection is malformed." });
    }
    let vectors: VectorAnnotation[] = Array.isArray(rawVectors) ? rawVectors as VectorAnnotation[] : [];
    if (!vectors.length && record?.polygons?.length) {
      vectors = record.polygons.map(polygon => {
        const cls = classByValue.get(polygon.classValue);
        return {
          id: polygon.id, classId: cls?.id ?? "", classValue: polygon.classValue,
          instanceId: polygon.instanceId,
          geometry: { type: "polygon" as const, points: polygon.points },
          createdAt: record.updatedAt, updatedAt: record.updatedAt,
        };
      });
    }
    if (record && (hasBinary(record.mask) || hasBinary(record.instanceMask))) {
      blockers.push({ imageName: image.name, message: "This image has raster-only mask data. Raster-to-vector conversion is not part of this YOLO/COCO export yet." });
    }
    vectors.forEach((annotation, index) => {
      let valid = false;
      try { valid = validateVectorAnnotation(annotation); } catch { valid = false; }
      if (!valid) {
        blockers.push({ imageName: image.name, message: "Annotation " + (index + 1) + " has invalid geometry or class metadata." });
        return;
      }
      const cls = classById.get(annotation.classId);
      if (!cls || cls.value !== annotation.classValue) {
        blockers.push({ imageName: image.name, message: "Annotation " + (index + 1) + " refers to a class that is not in this project's palette." });
      }
      if (!areaGeometry(annotation)) {
        blockers.push({ imageName: image.name, message: "Annotation " + (index + 1) + " is a point or line. Detection and instance-segmentation exports require area-based shapes." });
      }
      if (!inBounds(annotation, image)) {
        blockers.push({ imageName: image.name, message: "Annotation " + (index + 1) + " extends beyond the image boundary." });
      }
      if (taskType === "instance-segmentation" && !annotation.instanceId) {
        blockers.push({ imageName: image.name, message: "Annotation " + (index + 1) + " has no instance ID. Instance segmentation requires a distinct object identity." });
      }
    });
    if (!vectors.length) warnings.push({ imageName: image.name, message: "No vector objects found; this will be exported as a negative image with an empty label file." });
    const instances = (record?.instances ?? []) as AnnotationInstance[];
    preparedImages.push({
      id: image.id, name: image.name, width: image.width, height: image.height, mimeType: image.mimeType, original,
      split: split as Exclude<DatasetSplit, "unassigned">,
      bundle: { annotations: vectors, classes: source.classes as AnnotationClass[], instances },
    });
  }
  if (blockers.length) return { blockers, prepared: undefined };
  return {
    blockers: [],
    prepared: {
      images: preparedImages,
      format: format === "coco" ? "coco" : taskType === "instance-segmentation" ? "yolo-segmentation" : "yolo-detection",
      taskType,
      warnings,
    },
  };
}

function safeName(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "dataset";
}

export function DatasetFrameworkExportPanel({ dataset, images, projects, onNotice }: Props) {
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [format, setFormat] = useState<ExportFormat>(projects[0]?.taskType === "semantic-segmentation" ? "semantic-png" : "yolo");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [blockers, setBlockers] = useState<Finding[]>([]);
  const [warnings, setWarnings] = useState<Finding[]>([]);
  const [ready, setReady] = useState(false);
  const selectedProject = projects.find(project => project.id === projectId);
  const supported = selectedProject?.taskType === "object-detection" || selectedProject?.taskType === "instance-segmentation" || selectedProject?.taskType === "semantic-segmentation";
  const formatOptions = useMemo(() => selectedProject?.taskType === "semantic-segmentation"
    ? [{ value: "semantic-png", label: "Semantic PNG masks" }]
    : [
      { value: "yolo", label: selectedProject?.taskType === "instance-segmentation" ? "YOLO Segmentation" : "YOLO Detection" },
      { value: "coco", label: selectedProject?.taskType === "instance-segmentation" ? "COCO Instances" : "COCO Detection" },
    ], [selectedProject?.taskType]);

  useEffect(() => {
    if (!projects.some(project => project.id === projectId)) {
      const firstProject = projects[0];
      setProjectId(firstProject?.id ?? "");
      setFormat(firstProject?.taskType === "semantic-segmentation" ? "semantic-png" : "yolo");
    }
  }, [projects, projectId]);

  async function exportDataset() {
    if (!selectedProject || !supported || busy || !images.length) return;
    setBusy(true); setBlockers([]); setWarnings([]); setReady(false); setProgress("Checking splits, classes, geometry and original files…");
    try {
      const result = await prepareFrameworkExport(dataset, images, selectedProject, format);
      if (!result.prepared) {
        setBlockers(result.blockers);
        setProgress("");
        return;
      }
      setWarnings(result.prepared.warnings);
      setProgress("Building " + (format === "yolo" ? "YOLO" : format === "coco" ? "COCO" : "semantic PNG mask") + " archive…");
      if (result.prepared.format === "semantic-png") {
        const archive = await createSemanticSegmentationDatasetArchive(result.prepared.semanticImages, dataset.name, result.prepared.classes);
        downloadArchive(archive, safeName(dataset.name) + "-semantic-segmentation.zip");
        onNotice("Validated " + result.prepared.semanticImages.length + " images and downloaded the semantic-segmentation mask archive.");
      } else {
        const archive = await createSplitAwareDatasetArchive(result.prepared.format, result.prepared.images, dataset.name, result.prepared.taskType);
        downloadArchive(archive, safeName(dataset.name) + "-" + (format === "yolo" ? "yolo" : "coco") + ".zip");
        onNotice("Validated " + result.prepared.images.length + " images and downloaded the " + (format === "yolo" ? "YOLO" : "COCO") + " dataset archive.");
      }
      setReady(true);
      setProgress("");
    } catch (cause) {
      setBlockers([{ message: cause instanceof Error ? cause.message : "Could not prepare the framework export." }]);
      setProgress("");
    } finally { setBusy(false); }
  }

  return <section className="dataset-framework-export" aria-labelledby="dataset-framework-export-title">
    <div className="dataset-framework-export-heading">
      <div><span className="section-kicker"><FileArchive size={12}/> FRAMEWORK EXPORT</span><h2 id="dataset-framework-export-title">Training dataset exports</h2><p>Export saved Train, Validation and Test splits with annotations from one linked project. Semantic Segmentation produces pixel-label PNG masks.</p></div>
      <button className="dataset-primary-button" type="button" onClick={() => void exportDataset()} disabled={busy || !images.length || !supported}>
        {busy ? <LoaderCircle size={14} className="dataset-export-spinner"/> : <Download size={14}/>} {busy ? "Preparing…" : "Validate & export ZIP"}
      </button>
    </div>
    <div className="dataset-framework-export-controls">
      <label><span>ANNOTATION PROJECT</span><CustomDropdown className="dataset-framework-picker" ariaLabel="Annotation project for export" value={projectId} onChange={value => { setProjectId(value); const nextProject = projects.find(project => project.id === value); setFormat(nextProject?.taskType === "semantic-segmentation" ? "semantic-png" : "yolo"); setReady(false); setBlockers([]); setWarnings([]); }} options={projects.map(project => ({ value: project.id, label: project.name }))} placeholder="Select linked project…" disabled={busy || !projects.length}/></label>
      <label><span>EXPORT FORMAT</span><CustomDropdown className="dataset-framework-picker" ariaLabel="Framework export format" value={format} onChange={value => { setFormat(value as ExportFormat); setReady(false); setBlockers([]); }} options={formatOptions} disabled={busy || !supported}/></label>
    </div>
    {!projects.length && <p className="dataset-framework-export-note">Link a project to export its project-specific annotations.</p>}
    {!!selectedProject && !supported && <p className="dataset-framework-export-warning"><AlertTriangle size={13}/>{selectedProject.taskType === "classification" ? "Classification export is not available yet: image-level class labels are not stored by maskforge." : "Choose an Object Detection, Instance Segmentation or Semantic Segmentation project."}</p>}
    {busy && <p className="dataset-framework-export-progress"><LoaderCircle size={13} className="dataset-export-spinner"/>{progress}</p>}
    {ready && <p className="dataset-framework-export-ready"><CheckCircle2 size={13}/> Export passed validation and was downloaded.</p>}
    {!!blockers.length && <div className="dataset-framework-export-findings" role="alert"><strong><AlertTriangle size={14}/> Export blocked · {blockers.length} issue(s)</strong><ul>{blockers.slice(0, 12).map((item, index) => <li key={index}>{item.imageName ? <b>{item.imageName}: </b> : null}{item.message}</li>)}</ul>{blockers.length > 12 && <small>And {blockers.length - 12} more issue(s).</small>}</div>}
    {!!warnings.length && <div className="dataset-framework-export-warnings"><strong>Review notes · {warnings.length}</strong><ul>{warnings.slice(0, 8).map((item, index) => <li key={index}>{item.imageName ? <b>{item.imageName}: </b> : null}{item.message}</li>)}</ul></div>}
    <p className="dataset-framework-export-footnote"><ShieldCheck size={12}/> Uses saved dataset splits, a single project's class palette and annotations. COCO writes separate annotation files per split; YOLO writes matching images/labels folders and data.yaml. Semantic Segmentation writes true 8-bit grayscale class-ID PNG masks (0 = background); Classification remains unavailable until image-level labels are modeled.</p>
  </section>;
}
