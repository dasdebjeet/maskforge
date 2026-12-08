import "./BatchInferencePanel.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, CircleStop, Cpu, Play, RefreshCw } from "lucide-react";
import { getProjectPredictionCandidates } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import {
  runYoloBatchInference,
  type BatchInferenceProgress,
  type BatchInferenceResult,
  type BatchYoloModelId,
} from "./batchInference";

type Props = { datasetId: string; projectId: string; images: ImportedImage[] };

const MODEL_OPTIONS: Array<{ id: BatchYoloModelId; label: string }> = [
  { id: "yolo26n-seg", label: "YOLO26n-seg" },
  { id: "yolo11n-seg", label: "YOLO11n-seg" },
  { id: "yoloe-26n-seg", label: "YOLOE-26n-seg" },
];

const INITIAL_PROGRESS: BatchInferenceProgress = {
  phase: "loading", completed: 0, total: 0, savedCandidates: 0,
  detections: 0, failedImages: 0, message: "Ready to prepare a batch run.",
};

export function BatchInferencePanel({ datasetId, projectId, images }: Props) {
  const trainingImages = useMemo(
    () => images.filter(image => image.splitByDataset?.[datasetId] === "train"),
    [images, datasetId],
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [modelId, setModelId] = useState<BatchYoloModelId>("yolo26n-seg");
  const [threshold, setThreshold] = useState(0.35);
  const [classPrompts, setClassPrompts] = useState("");
  const [licenseAcknowledged, setLicenseAcknowledged] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BatchInferenceProgress>(INITIAL_PROGRESS);
  const [result, setResult] = useState<BatchInferenceResult | null>(null);
  const [error, setError] = useState("");
  const [savedBatchCandidates, setSavedBatchCandidates] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSelectedIds(trainingImages.map(image => image.id));
    setResult(null);
    setError("");
  }, [datasetId, projectId, trainingImages]);

  async function refreshCandidateCount() {
    const candidates = await getProjectPredictionCandidates(projectId, images.map(image => image.id));
    setSavedBatchCandidates(candidates.filter(candidate => typeof candidate.prediction.metadata?.batchRunId === "string" && candidate.prediction.metadata?.datasetId === datasetId).length);
  }

  useEffect(() => {
    let active = true;
    void getProjectPredictionCandidates(projectId, images.map(image => image.id))
      .then(candidates => {
        if (active) setSavedBatchCandidates(candidates.filter(candidate => typeof candidate.prediction.metadata?.batchRunId === "string" && candidate.prediction.metadata?.datasetId === datasetId).length);
      })
      .catch(() => { if (active) setSavedBatchCandidates(0); });
    return () => { active = false; };
  }, [projectId, datasetId, images]);

  const selectedImages = useMemo(
    () => trainingImages.filter(image => selectedIds.includes(image.id)),
    [trainingImages, selectedIds],
  );
  const allSelected = trainingImages.length > 0 && selectedImages.length === trainingImages.length;
  const percent = progress.total ? Math.round(progress.completed / progress.total * 100) : 0;

  function toggleImage(imageId: string) {
    setSelectedIds(current => current.includes(imageId)
      ? current.filter(id => id !== imageId)
      : [...current, imageId]);
  }

  async function startBatch() {
    if (running || !selectedImages.length || !licenseAcknowledged) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError("");
    setResult(null);
    setProgress({
      phase: "loading", completed: 0, total: selectedImages.length,
      savedCandidates: 0, detections: 0, failedImages: 0,
      message: "Preparing the model and batch queue.",
    });
    try {
      const nextResult = await runYoloBatchInference({
        modelId, datasetId, projectId, images: selectedImages,
        confidenceThreshold: threshold, classPrompts, signal: controller.signal,
        onProgress: setProgress,
      });
      setResult(nextResult);
      await refreshCandidateCount();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Batch inference could not be completed.");
    } finally {
      abortRef.current = null;
      setRunning(false);
    }
  }

  return (
    <section className="ai-studio-batch panel" aria-labelledby="ai-studio-batch-title">
      <div className="ai-studio-section-heading">
        <div><span className="section-kicker">04 / BATCH INFERENCE</span><h2 id="ai-studio-batch-title">Run model predictions</h2></div>
        <span className="ai-studio-batch-model-icon"><Cpu size={18} /></span>
      </div>
      <p className="ai-studio-muted">Run local browser inference on selected training images. Every detected instance is saved as a separate pending prediction candidate; existing annotations are never changed.</p>

      <div className="ai-studio-batch-controls">
        <label className="ai-studio-field"><span>SEGMENTATION MODEL</span>
          <select value={modelId} onChange={event => setModelId(event.target.value as BatchYoloModelId)} disabled={running}>
            {MODEL_OPTIONS.map(option => <option key={option.id} value={option.id}>{option.label} · AGPL-3.0</option>)}
          </select>
        </label>
        <label className="ai-studio-field"><span>CONFIDENCE THRESHOLD <b>{Math.round(threshold * 100)}%</b></span>
          <input type="range" min="0.1" max="0.9" step="0.05" value={threshold} onChange={event => setThreshold(Number(event.target.value))} disabled={running} />
        </label>
      </div>

      {modelId === "yoloe-26n-seg" && (
        <label className="ai-studio-field ai-studio-prompt-field"><span>OPTIONAL SUPPORTED CLASSES</span>
          <input value={classPrompts} onChange={event => setClassPrompts(event.target.value)} placeholder="person, bus, orange" disabled={running} />
          <small>Comma-separated names from the model's bundled class profile. Leave blank to use all supported classes.</small>
        </label>
      )}

      <div className="ai-studio-batch-queue-head">
        <div><strong>Training image queue</strong><small>{selectedImages.length} of {trainingImages.length} selected</small></div>
        <button type="button" className="ai-studio-text-action" onClick={() => setSelectedIds(allSelected ? [] : trainingImages.map(image => image.id))} disabled={running || !trainingImages.length}>{allSelected ? "Clear selection" : "Select all"}</button>
      </div>
      {trainingImages.length ? (
        <div className="ai-studio-batch-image-list">
          {trainingImages.map(image => (
            <label className="ai-studio-batch-image" key={image.id}>
              <input type="checkbox" checked={selectedIds.includes(image.id)} onChange={() => toggleImage(image.id)} disabled={running} />
              <img src={image.thumbnailUrl} alt="" />
              <span className="ai-studio-batch-image-name">{image.name}<small>{image.width} × {image.height}</small></span>
            </label>
          ))}
        </div>
      ) : (
        <div className="ai-studio-batch-empty">No images are assigned to this dataset's training split. Assign training images in Dataset Management first.</div>
      )}

      <div className="ai-studio-license-note">
        <label><input type="checkbox" checked={licenseAcknowledged} onChange={event => setLicenseAcknowledged(event.target.checked)} disabled={running} />
          <span>I understand this optional Ultralytics integration uses AGPL-3.0-licensed software and model weights, and I will review and comply with its terms for my distribution/use case.</span>
        </label>
      </div>

      <div className="ai-studio-batch-actions">
        <button type="button" className="ai-studio-primary" onClick={() => void startBatch()} disabled={running || !selectedImages.length || !licenseAcknowledged}>
          <Play size={14} /> Run batch inference <span>· {selectedImages.length} images</span>
        </button>
        {running && <button type="button" className="ai-studio-cancel" onClick={() => abortRef.current?.abort()}><CircleStop size={14} /> Cancel run</button>}
        <span className="ai-studio-batch-saved"><CheckCircle2 size={13} /> {savedBatchCandidates} saved batch candidates</span>
      </div>

      {(running || result) && (
        <div className="ai-studio-batch-progress" role="status" aria-live="polite">
          <div className="ai-studio-batch-progress-top"><strong>{progress.phase === "complete" ? "Batch complete" : progress.phase === "cancelled" ? "Run cancelled" : "Batch inference running"}</strong><span>{progress.completed}/{progress.total} images · {percent}%</span></div>
          <div className="ai-studio-progress-track"><span style={{ width: percent + "%" }} /></div>
          <p>{progress.message}</p>
          <div className="ai-studio-batch-result-stats">
            <span><b>{progress.savedCandidates}</b> candidates saved</span>
            <span><b>{progress.detections}</b> detections</span>
            <span><b>{progress.failedImages}</b> image errors</span>
          </div>
          {result && <div className="ai-studio-batch-result-note">
            {result.cancelled
              ? `The run was cancelled. ${result.savedCandidates} completed prediction candidates remain saved locally.`
              : result.savedCandidates > 0
                ? `${result.savedCandidates} prediction candidates were saved locally and are waiting for human review.`
                : "No prediction candidates were saved. Check the per-image diagnostics to see whether confidence filtering, box validation, or mask decoding removed the outputs:"}
            {result.savedCandidates === 0 && result.diagnostics.length > 0 && <ul>{result.diagnostics.map(item => <li key={item.imageId}>
              <strong>{item.imageName}</strong>: {item.outputContract}; {item.rawRows} raw outputs; {item.aboveThreshold} above threshold; {item.validBoxes} valid boxes; {item.emptyMasks} empty masks; max confidence {item.maxScore === null ? "unavailable" : `${(item.maxScore * 100).toFixed(1)}%`}.
            </li>)}</ul>}
            {result.failedImages.length > 0 && <ul>{result.failedImages.slice(0, 4).map(item => <li key={item.imageId}>{item.imageName}: {item.message}</li>)}</ul>}
          </div>}
        </div>
      )}
      {error && <div className="ai-studio-batch-error" role="alert"><AlertCircle size={15} />{error}</div>}
      {!running && !result && savedBatchCandidates > 0 && <div className="ai-studio-batch-history"><RefreshCw size={13} /> Existing batch predictions are stored locally and remain available for the review workflow.</div>}
    </section>
  );
}
