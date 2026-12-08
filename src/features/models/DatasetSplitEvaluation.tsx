import "./DatasetSplitEvaluation.css";
import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Eye, FlaskConical, Play, RefreshCw } from "lucide-react";
import { getAnnotation, getProjectPredictionCandidates } from "../../storage/database";
import type { ImportedImage, StoredAnnotationRecord } from "../datasets/types";
import type { VectorAnnotation } from "../annotation/vectorGeometry";
import { traceVectorGeometry } from "../annotation/vectorGeometry";
import { runYoloBatchInference, type BatchInferenceProgress, type BatchYoloModelId } from "./batchInference";

type Split = "validation" | "test";
type Props = {
  datasetId: string;
  projectId: string;
  images: ImportedImage[];
  onOpenImage: (image: ImportedImage, projectId: string, datasetId: string) => void;
};
type ImageMetric = { imageId: string; name: string; iou: number; dice: number; intersection: number; union: number; pixels: number };
type EvaluationSummary = { runId: string; split: Split; modelName: string; metrics: ImageMetric[]; withoutGroundTruth: string[]; failed: number };

const MODELS: Array<{ id: BatchYoloModelId; label: string }> = [
  { id: "yolo26n-seg", label: "YOLO26n-seg" },
  { id: "yolo11n-seg", label: "YOLO11n-seg" },
  { id: "yoloe-26n-seg", label: "YOLOE-26n-seg" },
];

function buildGroundTruth(record: StoredAnnotationRecord | undefined, width: number, height: number): Uint8Array | null {
  if (!record || (record.width !== width || record.height !== height)) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  let hasLabels = false;
  const vectors = (record.vectorObjects ?? []) as VectorAnnotation[];
  for (const vector of vectors) {
    if (!vector?.geometry) continue;
    context.save();
    context.fillStyle = "#fff";
    context.strokeStyle = "#fff";
    context.lineWidth = vector.geometry.type === "line" ? vector.geometry.strokeWidth : 1;
    traceVectorGeometry(context, vector.geometry);
    if (vector.geometry.type === "line") context.stroke();
    else context.fill();
    context.restore();
    hasLabels = true;
  }
  for (const polygon of record.polygons ?? []) {
    if (!polygon.points || polygon.points.length < 3) continue;
    context.beginPath();
    polygon.points.forEach((point, index) => index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y));
    context.closePath();
    context.fillStyle = "#fff";
    context.fill();
    hasLabels = true;
  }
  for (const raster of record.rasterMasks ?? []) {
    if (raster.mask.width !== width || raster.mask.height !== height || raster.mask.data.length !== width * height) continue;
    const pixels = context.createImageData(width, height);
    for (let i = 0; i < raster.mask.data.length; i += 1) {
      if (raster.mask.data[i]) {
        pixels.data[i * 4] = 255;
        pixels.data[i * 4 + 1] = 255;
        pixels.data[i * 4 + 2] = 255;
        pixels.data[i * 4 + 3] = 255;
      }
    }
    context.putImageData(pixels, 0, 0);
    hasLabels = true;
  }
  if (!hasLabels) return null;
  const rgba = context.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i += 1) mask[i] = rgba[i * 4 + 3] > 0 ? 1 : 0;
  return mask;
}

function calculateMetrics(groundTruth: Uint8Array, predicted: Uint8Array) {
  let intersection = 0;
  let union = 0;
  let predictedPixels = 0;
  let truthPixels = 0;
  for (let i = 0; i < groundTruth.length; i += 1) {
    const truth = groundTruth[i] > 0;
    const prediction = predicted[i] > 0;
    if (truth && prediction) intersection += 1;
    if (truth || prediction) union += 1;
    if (truth) truthPixels += 1;
    if (prediction) predictedPixels += 1;
  }
  const denominator = truthPixels + predictedPixels;
  return {
    iou: union ? intersection / union : 1,
    dice: denominator ? (2 * intersection) / denominator : 1,
    intersection,
    union,
  };
}

export function DatasetSplitEvaluation({ datasetId, projectId, images, onOpenImage }: Props) {
  const [split, setSplit] = useState<Split>("validation");
  const [modelId, setModelId] = useState<BatchYoloModelId>("yolo26n-seg");
  const [threshold, setThreshold] = useState(0.35);
  const [licenseAcknowledged, setLicenseAcknowledged] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BatchInferenceProgress | null>(null);
  const [summary, setSummary] = useState<EvaluationSummary | null>(null);
  const [error, setError] = useState("");

  const splitImages = useMemo(
    () => images.filter(image => image.splitByDataset?.[datasetId] === split),
    [images, datasetId, split],
  );
  useEffect(() => {
    setSelectedIds(splitImages.map(image => image.id));
    setSummary(null);
    setError("");
  }, [splitImages, split, datasetId, projectId]);

  const selectedImages = useMemo(
    () => splitImages.filter(image => selectedIds.includes(image.id)),
    [splitImages, selectedIds],
  );
  const allSelected = splitImages.length > 0 && selectedImages.length === splitImages.length;

  async function evaluate() {
    if (running || !selectedImages.length || !licenseAcknowledged) return;
    setRunning(true);
    setError("");
    setSummary(null);
    const controller = new AbortController();
    try {
      const result = await runYoloBatchInference({
        modelId, datasetId, projectId, images: selectedImages, split,
        confidenceThreshold: threshold, signal: controller.signal, onProgress: setProgress,
      });
      const stored = await getProjectPredictionCandidates(projectId, selectedImages.map(image => image.id));
      const runCandidates = stored.filter(candidate => candidate.prediction.metadata?.batchRunId === result.runId
        && candidate.prediction.metadata?.datasetId === datasetId
        && candidate.prediction.metadata?.split === split);
      const metrics: ImageMetric[] = [];
      const withoutGroundTruth: string[] = [];
      for (const image of selectedImages) {
        const groundTruth = buildGroundTruth(await getAnnotation(image.id, projectId), image.width, image.height);
        if (!groundTruth) { withoutGroundTruth.push(image.name); continue; }
        const predicted = new Uint8Array(image.width * image.height);
        for (const candidate of runCandidates.filter(item => item.imageId === image.id)) {
          const mask = candidate.prediction.mask;
          if (!mask || mask.width !== image.width || mask.height !== image.height || mask.data.length !== predicted.length) continue;
          for (let i = 0; i < predicted.length; i += 1) if (mask.data[i]) predicted[i] = 1;
        }
        const score = calculateMetrics(groundTruth, predicted);
        metrics.push({ imageId: image.id, name: image.name, ...score, pixels: predicted.length });
      }
      setSummary({
        runId: result.runId, split, modelName: MODELS.find(item => item.id === modelId)?.label ?? modelId,
        metrics, withoutGroundTruth, failed: result.failedImages.length,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Evaluation could not be completed.");
    } finally {
      setRunning(false);
    }
  }

  const meanIoU = summary?.metrics.length
    ? summary.metrics.reduce((sum, item) => sum + item.iou, 0) / summary.metrics.length : null;
  const meanDice = summary?.metrics.length
    ? summary.metrics.reduce((sum, item) => sum + item.dice, 0) / summary.metrics.length : null;

  return (
    <section className="ai-split-evaluation panel" aria-labelledby="ai-split-evaluation-title">
      <div className="ai-studio-section-heading">
        <div><span className="section-kicker">06 / HELD-OUT DATA</span><h2 id="ai-split-evaluation-title">Validation &amp; test evaluation</h2></div>
        <FlaskConical size={18} />
      </div>
      <p className="ai-studio-muted">Inspect held-out images and run evaluation-only inference. These predictions are stored separately from the Training review queue and are never accepted as training annotations here.</p>
      <div className="ai-split-tabs" role="tablist" aria-label="Dataset evaluation split">
        {(["validation", "test"] as Split[]).map(value => (
          <button type="button" role="tab" aria-selected={split === value} className={split === value ? "is-active" : ""}
            key={value} onClick={() => setSplit(value)} disabled={running}>
            {value === "validation" ? "Validation" : "Test"}
            <b>{images.filter(image => image.splitByDataset?.[datasetId] === value).length}</b>
          </button>
        ))}
      </div>
      <div className="ai-split-gallery-head">
        <div><strong>{split === "validation" ? "Validation images" : "Test images"}</strong><small>{selectedImages.length} of {splitImages.length} selected</small></div>
        <button type="button" className="ai-studio-text-action" onClick={() => setSelectedIds(allSelected ? [] : splitImages.map(image => image.id))} disabled={running || !splitImages.length}>{allSelected ? "Clear selection" : "Select all"}</button>
      </div>
      {splitImages.length ? <div className="ai-split-gallery">
        {splitImages.map(image => (
          <article className="ai-split-image" key={image.id}>
            <label><input type="checkbox" checked={selectedIds.includes(image.id)} onChange={() => setSelectedIds(current => current.includes(image.id) ? current.filter(id => id !== image.id) : [...current, image.id])} disabled={running} /><span>{image.name}</span></label>
            <button type="button" className="ai-split-image-preview" onClick={() => onOpenImage(image, projectId, datasetId)} disabled={running} title="Open image in Annotation Studio">
              <img src={image.thumbnailUrl} alt="" /><span><Eye size={12} /> Open annotation</span>
            </button>
          </article>
        ))}
      </div> : <div className="ai-split-empty">No images are assigned to the {split} split yet. Assign images in Dataset Management.</div>}
      <div className="ai-split-controls">
        <label className="ai-studio-field"><span>SEGMENTATION MODEL</span><select value={modelId} onChange={event => setModelId(event.target.value as BatchYoloModelId)} disabled={running}>{MODELS.map(model => <option key={model.id} value={model.id}>{model.label} · AGPL-3.0</option>)}</select></label>
        <label className="ai-studio-field"><span>CONFIDENCE THRESHOLD <b>{Math.round(threshold * 100)}%</b></span><input type="range" min="0.1" max="0.9" step="0.05" value={threshold} onChange={event => setThreshold(Number(event.target.value))} disabled={running} /></label>
      </div>
      <label className="ai-split-license"><input type="checkbox" checked={licenseAcknowledged} onChange={event => setLicenseAcknowledged(event.target.checked)} disabled={running} /><span>I understand this optional Ultralytics integration uses AGPL-3.0-licensed software and model weights, and I will review and comply with its terms.</span></label>
      <div className="ai-split-actions">
        <button type="button" className="ai-studio-primary" onClick={() => void evaluate()} disabled={running || !selectedImages.length || !licenseAcknowledged}><Play size={13} /> Evaluate {split} <span>· {selectedImages.length} images</span></button>
        {running && <span className="ai-split-progress">{progress?.message ?? "Preparing evaluation…"}</span>}
      </div>
      {error && <div className="ai-split-error" role="alert"><AlertCircle size={14} />{error}</div>}
      {summary && <div className="ai-split-results">
        <div className="ai-split-results-heading"><div><span className="section-kicker">EVALUATION RESULT</span><strong>{summary.modelName} · {summary.split}</strong></div><span>{summary.metrics.length} scored / {summary.withoutGroundTruth.length + summary.metrics.length} labelled candidates</span></div>
        {summary.metrics.length ? <div className="ai-split-metric-grid">
          <div><span>MEAN IoU</span><strong>{(meanIoU! * 100).toFixed(1)}%</strong></div>
          <div><span>MEAN DICE</span><strong>{(meanDice! * 100).toFixed(1)}%</strong></div>
          <div><span>SCORED IMAGES</span><strong>{summary.metrics.length}</strong></div>
          <div><span>INFERENCE ERRORS</span><strong>{summary.failed}</strong></div>
        </div> : <div className="ai-split-empty"><AlertCircle size={16} /> No images had usable ground-truth masks, so IoU and Dice could not be calculated.</div>}
        {summary.metrics.map(item => <div className="ai-split-score-row" key={item.imageId}><span>{item.name}</span><b>IoU {(item.iou * 100).toFixed(1)}%</b><b>Dice {(item.dice * 100).toFixed(1)}%</b></div>)}
        {summary.withoutGroundTruth.length > 0 && <p className="ai-split-warning"><AlertCircle size={13} /> {summary.withoutGroundTruth.length} image(s) had no usable vector or raster ground-truth annotation and were excluded from metrics.</p>}
        <p className="ai-split-disclaimer"><CheckCircle2 size={13} /> Evaluation predictions are retained in local prediction history with split metadata. They are excluded from the Training review queue.</p>
      </div>}
      <p className="ai-split-caution">Use Validation for model selection. Keep Test untouched until the final evaluation; changing the model or threshold based on Test scores makes it part of the tuning process.</p>
    </section>
  );
}
