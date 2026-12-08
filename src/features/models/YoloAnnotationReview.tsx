/// <reference types="vite/client" />
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Play } from "lucide-react";
import { getOriginalImage } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { PredictionCandidate } from "./modelTypes";
import { maskToSvgPath } from "./maskToSvgPath";
import { logAiAssist } from "./aiAssistLogger";
import { AiAssistDiagnostics } from "./AiAssistDiagnostics";
import { appConfig, getModelManifest } from "../../config/appConfig";
import { loadModelAssetBuffer } from "./modelAssetManager";

type WorkerCandidate = {
  query: number;
  classIndex: number;
  score: number;
  box: { x: number; y: number; width: number; height: number };
  mask: Uint8Array;
  qualityWarnings?: string[];
};
type PreparationProgress = { active: boolean; progress: number | null };

type WorkerReply = {
  id: number;
  type: "ready" | "fallback" | "predictions" | "error" | "disposed";
  backend?: "webgpu" | "wasm";
  inputWidth?: number;
  inputHeight?: number;
  candidates?: WorkerCandidate[];
  message?: string;
};
const YOLO_COCO_CLASS_NAMES = [
  "Person", "Bicycle", "Car", "Motorcycle", "Airplane", "Bus", "Train", "Truck", "Boat", "Traffic light",
  "Fire hydrant", "Stop sign", "Parking meter", "Bench", "Bird", "Cat", "Dog", "Horse", "Sheep", "Cow",
  "Elephant", "Bear", "Zebra", "Giraffe", "Backpack", "Umbrella", "Handbag", "Tie", "Suitcase", "Frisbee",
  "Skis", "Snowboard", "Sports ball", "Kite", "Baseball bat", "Baseball glove", "Skateboard", "Surfboard",
  "Tennis racket", "Bottle", "Wine glass", "Cup", "Fork", "Knife", "Spoon", "Bowl", "Banana", "Apple",
  "Sandwich", "Orange", "Broccoli", "Carrot", "Hot dog", "Pizza", "Donut", "Cake", "Chair", "Couch",
  "Potted plant", "Bed", "Dining table", "Toilet", "TV", "Laptop", "Mouse", "Remote", "Keyboard",
  "Cell phone", "Microwave", "Oven", "Toaster", "Sink", "Refrigerator", "Book", "Clock", "Vase",
  "Scissors", "Teddy bear", "Hair drier", "Toothbrush",
] as const;

function getYoloClassName(classIndex: number): string {
  return YOLO_COCO_CLASS_NAMES[classIndex] ?? `Unknown class ${classIndex}`;
}

function getCandidateQualityWarnings(candidate: PredictionCandidate): string[] {
  const value = candidate.prediction.metadata?.qualityWarnings;
  return typeof value === "string" ? value.split("|").filter(Boolean) : [];
}

function getCandidateClassName(candidate: PredictionCandidate): string {
  const storedName = candidate.prediction.className;
  if (storedName && !/^Class \\d+$/.test(storedName)) return storedName;
  const classIndex = Number(candidate.prediction.classId);
  return Number.isInteger(classIndex) && classIndex >= 0
    ? getYoloClassName(classIndex)
    : storedName || "Unknown class";
}

type Props = {
  image: ImportedImage;
  projectId: string;
  onAccept: (candidate: PredictionCandidate) => Promise<string>;
  open: boolean;
  embedded?: boolean;
  modelId?: "yolo26n-seg" | "yolo11n-seg" | "yoloe-26n-seg";
  canvasRect?: { x: number; y: number; scale: number };
  viewport?: { width: number; height: number };
  onPreparationProgressChange?: (state: PreparationProgress) => void;
};
export function YoloAnnotationReview({ image, projectId, onAccept, open, modelId = "yolo26n-seg", canvasRect, viewport, onPreparationProgressChange }: Props) {
  const isYolo11 = modelId === "yolo11n-seg";
  const isYoloE = modelId === "yoloe-26n-seg";
  const candidateModelId = isYoloE ? "yoloe-26n-seg-local" : isYolo11 ? "yolo11n-seg-local" : "yolo-seg-local";
  const modelLabel = isYoloE ? "YOLOE-26n-seg" : isYolo11 ? "YOLO11n-seg" : "YOLO26n-seg";
  const workerRef = useRef<Worker | null>(null);
  const loadGenerationRef = useRef(0);
  const requestId = useRef(0);
  const pending = useRef(new Map<number, { resolve: (reply: WorkerReply) => void; reject: (error: Error) => void; timer: number }>());
  const [modelReady, setModelReady] = useState(false);
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [loadingMs, setLoadingMs] = useState<number | null>(null);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [modelInputSize, setModelInputSize] = useState<{ width: number; height: number } | null>(null);
  const loadStartedAt = useRef<number | null>(null);
  const [threshold, setThreshold] = useState(appConfig.yolo.confidenceThreshold);
  const [status, setStatus] = useState(`Preparing the hosted ${modelLabel} model…`);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [candidates, setCandidates] = useState<PredictionCandidate[]>([]);
  const [canvasHost, setCanvasHost] = useState<HTMLElement | null>(null);
  const [hoveredCandidateId, setHoveredCandidateId] = useState<string | null>(null);
  const hoveredCandidate = candidates.find(candidate => candidate.id === hoveredCandidateId) ?? null;
  const hoveredCandidatePath = useMemo(() => hoveredCandidate?.prediction.mask ? maskToSvgPath(hoveredCandidate.prediction.mask.data, hoveredCandidate.prediction.mask.width, hoveredCandidate.prediction.mask.height) : "", [hoveredCandidate]);
  const [modelClassNames, setModelClassNames] = useState<string[]>([]);
  const [promptInput, setPromptInput] = useState("");
  const [classSearch, setClassSearch] = useState("");
  const promptTerms = promptInput.split(",").map(value => value.trim()).filter(Boolean);
  const filteredClassNames = modelClassNames
    .map((name, index) => ({ name, index }))
    .filter(item => item.name.toLocaleLowerCase().includes(classSearch.trim().toLocaleLowerCase()));
  const togglePromptClass = (className: string) => {
    const existing = promptTerms.find(term => term.toLocaleLowerCase() === className.toLocaleLowerCase());
    const nextTerms = existing
      ? promptTerms.filter(term => term.toLocaleLowerCase() !== className.toLocaleLowerCase())
      : [...promptTerms, className];
    setPromptInput(nextTerms.join(", "));
  };
  const matchedPrompts = promptTerms.map(term => ({ term, index: modelClassNames.findIndex(name => name.trim().toLocaleLowerCase() === term.toLocaleLowerCase()) }));
  const matchedClassIndices = Array.from(new Set(matchedPrompts.filter(item => item.index >= 0).map(item => item.index)));
  const unsupportedPrompts = matchedPrompts.filter(item => item.index < 0).map(item => item.term);
  const modelVersionRef = useRef("v1");

  useEffect(() => { if (open) void loadModel(); }, [open, modelId]);
  useEffect(() => { setCanvasHost(open ? document.querySelector<HTMLElement>(".studio-viewport") : null); }, [open]);

  const send = useCallback((type: string, payload: Record<string, unknown>, transfer: Transferable[] = []) => {
    const worker = workerRef.current;
    if (!worker) throw new Error("YOLO worker is not initialized.");
    const id = ++requestId.current;
    return new Promise<WorkerReply>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pending.current.delete(id);
        reject(new Error("YOLO worker timed out. Try a smaller checkpoint or image."));
      }, 180000);
      pending.current.set(id, { resolve, reject, timer });
      worker.postMessage({ id, type, ...payload }, transfer);
    });
  }, []);

  useEffect(() => () => {
    loadGenerationRef.current += 1;
    workerRef.current?.terminate();
    workerRef.current = null;
    pending.current.forEach(item => { window.clearTimeout(item.timer); item.reject(new Error("YOLO worker was closed.")); });
    pending.current.clear();
  }, []);

  const releaseModel = useCallback(async () => {
    loadGenerationRef.current += 1;
    const worker = workerRef.current;
    if (worker) {
      try { await send("dispose", {}); } catch { /* Worker termination remains the final fallback. */ }
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    }
    pending.current.forEach(item => { window.clearTimeout(item.timer); item.reject(new Error("AI model memory was released.")); });
    pending.current.clear();
    setModelReady(false);
    setRunning(false);
    setBackend(null);
    setModelInputSize(null);
    setCandidates([]);
    setModelClassNames([]);
    setError("");
    setStatus("Model unloaded. Load it again when needed.");
    onPreparationProgressChange?.({ active: false, progress: null });
  }, [send, onPreparationProgressChange]);

  useEffect(() => {
    const handleRelease = (event: Event) => {
      const detail = (event as CustomEvent<{ tasks: Promise<void>[] }>).detail;
      detail?.tasks.push(releaseModel());
    };
    window.addEventListener("maskforge:release-ai-models", handleRelease);
    return () => window.removeEventListener("maskforge:release-ai-models", handleRelease);
  }, [releaseModel]);

  function ensureWorker() {
    if (workerRef.current) return;
    const worker = new Worker(new URL("./yolo.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (reply.type === "fallback") { logAiAssist(modelLabel, "runtime-fallback", { message: reply.message }, "warn"); setStatus(reply.message ?? "Switching runtime…"); return; }
      const item = pending.current.get(reply.id);
      if (!item) return;
      pending.current.delete(reply.id);
      window.clearTimeout(item.timer);
      if (reply.type === "error") { logAiAssist(modelLabel, "worker-error", { message: reply.message }, "error"); item.reject(new Error(reply.message || "YOLO worker failed.")); }
      else item.resolve(reply);
    };
    worker.onerror = event => {
      const reason = new Error(event.message || "YOLO worker failed.");
      logAiAssist(modelLabel, "worker-crashed", { message: reason.message, filename: event.filename, line: event.lineno, column: event.colno }, "error");
      setError(reason.message);
      setRunning(false);
      setModelReady(false);
      onPreparationProgressChange?.({ active: false, progress: null });
      pending.current.forEach(item => { window.clearTimeout(item.timer); item.reject(reason); });
      pending.current.clear();
    };
    workerRef.current = worker;
  }

  async function loadModel() {
    if (modelReady || running) return;
    const loadGeneration = loadGenerationRef.current;
    loadStartedAt.current = performance.now();
    setLoadingMs(null); setInferenceMs(null); setModelInputSize(null);
    logAiAssist(modelLabel, "initialize-start", { modelId, imageId: image.id });
    setError("");
    setModelReady(false);
    onPreparationProgressChange?.({ active: true, progress: null });
    setStatus(`Downloading hosted ${modelLabel} ONNX weights…`);
    try {
      const manifest = await getModelManifest();
      if (loadGeneration !== loadGenerationRef.current) return;
      const model = manifest.models[modelId];
      const asset = model?.assets.default;
      if (model) modelVersionRef.current = model.version;
      let classNames: string[] = [];
      if (isYoloE) {
        const profileAsset = model?.assets.profile;
        if (!profileAsset) throw new Error("The YOLOE model manifest is missing its static prompt profile.");
        const profileBuffer = await loadModelAssetBuffer(modelId, profileAsset, {
          onDiagnostic: (event, details) => logAiAssist(modelLabel, event, details),
        });
        const profile = JSON.parse(new TextDecoder().decode(profileBuffer)) as { model?: string; prompts?: string[]; promptMode?: string };
        if (profile.model !== "yoloe-26n-seg" || profile.promptMode !== "text-embeddings-baked-at-export" || !Array.isArray(profile.prompts) || profile.prompts.length < 1 || profile.prompts.length > 80 || profile.prompts.some(value => typeof value !== "string" || !value.trim())) {
          throw new Error("The hosted YOLOE prompt profile is invalid or incompatible.");
        }
        classNames = profile.prompts;
        setModelClassNames(classNames);
      }
      if (!model || !asset || model.source !== "github-release" || model.runtime !== "onnx") {
        throw new Error(`The ${modelLabel} entry is missing or invalid in the model manifest.`);
      }
      const buffer = await loadModelAssetBuffer(modelId, asset, {
        onProgress: progress => onPreparationProgressChange?.({ active: true, progress }),
        onDiagnostic: (event, details) => logAiAssist(modelLabel, event, details),
      });
      if (loadGeneration !== loadGenerationRef.current) return;
      if (!buffer.byteLength) throw new Error("The hosted YOLO model file is empty.");
      onPreparationProgressChange?.({ active: true, progress: 100 });
      ensureWorker();
      const reply = await send("init", { model: buffer, classNames }, [buffer]);
      if (loadGeneration !== loadGenerationRef.current) return;
      if (reply.type !== "ready") throw new Error(reply.message || "The hosted model did not initialize.");
      if (loadStartedAt.current !== null) { setLoadingMs(performance.now() - loadStartedAt.current); loadStartedAt.current = null; }
      setModelInputSize({ width: reply.inputWidth ?? 640, height: reply.inputHeight ?? 640 });
      setBackend(reply.backend ?? null);
      logAiAssist(modelLabel, "runtime-ready", { backend: reply.backend ?? "unknown", inputWidth: reply.inputWidth, inputHeight: reply.inputHeight, modelVersion: modelVersionRef.current });
      setModelReady(true);
      onPreparationProgressChange?.({ active: false, progress: 100 });
      setStatus(`Hosted ${modelLabel} ready · ${reply.inputWidth} × ${reply.inputHeight} · ${(reply.backend ?? "unknown").toUpperCase()}`);
    } catch (reason) {
      if (loadGeneration !== loadGenerationRef.current) return;
      if (loadStartedAt.current !== null) { setLoadingMs(performance.now() - loadStartedAt.current); loadStartedAt.current = null; }
      logAiAssist(modelLabel, "initialize-failed", { error: reason }, "error");
      setError(reason instanceof Error ? reason.message : "Could not load the hosted YOLO model.");
      onPreparationProgressChange?.({ active: false, progress: null });
      setStatus("Hosted model unavailable. Check the Pages model asset deployment.");
    }
  }

  async function runInference() {
    if (!modelReady || running) return;
    if (isYoloE && promptInput.trim() && matchedClassIndices.length === 0) {
      setError("None of the entered prompts match this YOLOE profile. Try a supported class name such as person, bus, banana, or orange.");
      setStatus("No supported prompt selected.");
      return;
    }
    logAiAssist(modelLabel, "inference-start", { threshold, promptClasses: matchedClassIndices, width: image.width, height: image.height }, "debug");
    setRunning(true); setInferenceMs(null); setError(""); setStatus("Running instance segmentation locally…");
    try {
      const blob = await getOriginalImage(image.id);
      if (!blob) throw new Error("The original image is unavailable in local storage.");
      const bitmap = await createImageBitmap(blob);
      const inferenceStartedAt = performance.now();
      const reply = await send("predict", { bitmap, threshold, classIndices: isYoloE && promptInput.trim() ? matchedClassIndices : undefined }, [bitmap]);
      if (reply.type !== "predictions" || !reply.candidates) throw new Error(reply.message || "YOLO returned no usable predictions.");
      const runtime = backend === "webgpu" ? "browser-webgpu" : "browser-wasm";
      const proposals: PredictionCandidate[] = reply.candidates.map(result => ({
        id: crypto.randomUUID(), projectId, imageId: image.id,
        modelId: candidateModelId, modelName: `Ultralytics ${modelLabel} (local ONNX)`,
        modelVersion: `${modelVersionRef.current}-nms-free`, runtime,
        prediction: {
          id: crypto.randomUUID(), task: "instance-segmentation",
          mask: { width: image.width, height: image.height, data: result.mask },
          box: result.box, classId: String(result.classIndex),
          className: isYoloE ? (modelClassNames[result.classIndex] ?? `Prompt ${result.classIndex}`) : getYoloClassName(result.classIndex),
          score: result.score,
          metadata: { query: result.query, backend: backend ?? "unknown", inference: "onnx-runtime-web", outputContract: isYoloE ? "yoloe-raw" : isYolo11 ? "yolo11-raw" : "yolo26-nms-free", qualityWarnings: (result.qualityWarnings ?? []).join("|") },
        },
        status: "pending", createdAt: Date.now(),
      }));
      const elapsedInferenceMs = Number((performance.now() - inferenceStartedAt).toFixed(1));
      setInferenceMs(elapsedInferenceMs);
      logAiAssist(modelLabel, "inference-complete", { detectionCount: proposals.length, inferenceMs: elapsedInferenceMs, backend, threshold, detections: proposals.map(candidate => ({ className: candidate.prediction.className, score: candidate.prediction.score, box: candidate.prediction.box })) });
      setCandidates(proposals);
      const promptStatus = isYoloE && promptInput.trim() ? ` Prompt filter: ${matchedPrompts.filter(item => item.index >= 0).map(item => item.term).join(", ")}.` : "";
      setStatus(proposals.length ? `Found ${proposals.length} detection(s). Accept or reject each mask.${promptStatus}` : `No objects met the confidence threshold or selected prompts.${promptStatus} Lower the threshold or try another supported class.`);
    } catch (reason) {
      logAiAssist(modelLabel, "inference-failed", { error: reason instanceof Error ? reason.message : String(reason) }, "error");
      setError(reason instanceof Error ? reason.message : "YOLO inference failed.");
      setStatus("Inference did not complete.");
    } finally { setRunning(false); }
  }

  async function review(candidate: PredictionCandidate, decision: "accepted" | "rejected") {
    setBusy(true); setError("");
    try {
      if (decision === "accepted") { await onAccept(candidate); logAiAssist(modelLabel, "detection-accepted", { className: candidate.prediction.className, score: candidate.prediction.score, candidateId: candidate.id }); }
      else logAiAssist(modelLabel, "detection-rejected", { className: candidate.prediction.className, score: candidate.prediction.score, candidateId: candidate.id });
      setCandidates(current => current.filter(item => item.id !== candidate.id));
      setStatus(decision === "accepted" ? "Mask accepted and added to annotations." : "Detection rejected.");
    } catch (reason) {
      logAiAssist(modelLabel, "detection-review-failed", { candidateId: candidate.id, error: reason instanceof Error ? reason.message : String(reason) }, "error");
      setError(reason instanceof Error ? reason.message : "Could not accept the prediction.");
    } finally { setBusy(false); }
  }

  if (!open) return null;
  const modelCandidates = candidates.filter(item => item.modelId === candidateModelId);
  return <>
    {canvasHost && viewport && canvasRect && createPortal(
      <svg className="sam2-shared-canvas sam3-vector-overlay" viewBox={"0 0 " + viewport.width + " " + viewport.height} aria-label="YOLO vector candidate hover preview" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 3, overflow: "visible" }}>
        <g transform={"translate(" + canvasRect.x + " " + canvasRect.y + ") scale(" + canvasRect.scale + ")"}>
          {hoveredCandidate && <path d={hoveredCandidatePath} fill="#ff7048" fillOpacity={0.08} stroke="#ff7048" strokeWidth={3} vectorEffect="non-scaling-stroke" />}
        </g>
      </svg>, canvasHost)}
    <section className={`sam2-toolkit-section sam2-yolo-section ${isYoloE ? "is-yoloe" : ""}`} aria-label="YOLO segmentation controls">

    <div className="ai-model-status">
      <div className="sam2-section-heading">
        <span className="sam2-toolkit-kicker">MODEL STATUS</span>
        <span className={`ai-model-status-indicator ${error ? "ai-model-phase-error" : modelReady ? "ai-model-phase-ready" : running ? "ai-model-phase-decoding" : "ai-model-phase-idle"}`} aria-hidden="true" />
        <span className={`sam2-section-meta ${error ? "ai-model-phase-error" : modelReady ? "ai-model-phase-ready" : running ? "ai-model-phase-decoding" : "ai-model-phase-idle"}`}>{error ? "ERROR" : running ? "RUNNING" : modelReady ? "READY" : "IDLE"}{backend ? ` · ${backend.toUpperCase()}` : ""}</span>
      </div>
      <div className={`ai-model-status-card ${error ? "ai-model-phase-error" : running ? "ai-model-phase-decoding" : modelReady ? "ai-model-phase-ready" : "ai-model-phase-idle"}`} role="status">
        <div className="ai-model-status-content">
          <table className="ai-model-status-table"><tbody>
            <tr><td colSpan={3} className="ai-model-status-table-message">{status}</td></tr>
            <tr><td><small>LOADING</small><strong>{loadingMs === null ? "—" : loadingMs < 1000 ? `${Math.round(loadingMs)} ms` : `${(loadingMs / 1000).toFixed(1)} s`}</strong></td><td><small>IMAGE INPUT</small><strong>{modelInputSize ? `${modelInputSize.width} × ${modelInputSize.height}` : "—"}</strong></td><td><small>INFERENCE</small><strong>{inferenceMs === null ? "—" : `${inferenceMs.toFixed(0)} ms`}</strong></td></tr>
          </tbody></table>
          {error && <button type="button" onClick={() => void loadModel()}>Retry model setup</button>}
        </div>
      </div>
      {error && <div className="ai-model-status-error" role="alert"><AlertCircle size={14}/><span>{error}</span></div>}
      <AiAssistDiagnostics />
    </div>

    {isYoloE && <div className="sam2-yolo-prompt-controls">
      <div className="sam2-yolo-prompt-title-row">
        <label htmlFor="sam2-yolo-prompt">TEXT PROMPTS</label>
        <span>{modelClassNames.length} SUPPORTED CLASSES</span>
      </div>
      <input
        id="sam2-yolo-prompt"
        className="sam2-yolo-prompt-input"
        type="text"
        value={promptInput}
        onChange={event => setPromptInput(event.target.value)}
        placeholder="Choose classes below or type: orange, banana"
        aria-describedby="sam2-yolo-prompt-help"
        disabled={running}
      />
      <p id="sam2-yolo-prompt-help">Choose from the model's built-in classes below. You can also type comma-separated names. Arbitrary text descriptions are not supported by this profile.</p>
      <details className="sam2-yolo-class-browser">
        <summary className="sam2-yolo-class-browser-head">
          <label>BROWSE MODEL CLASSES</label>
          <span>{matchedClassIndices.length} selected</span>
          <i className="sam2-yolo-class-disclosure" aria-hidden="true" />
        </summary>
        <div className="sam2-yolo-class-browser-content">
        <input
          id="sam2-yolo-class-search"
          className="sam2-yolo-class-search"
          type="search"
          value={classSearch}
          onChange={event => setClassSearch(event.target.value)}
          placeholder="Search the 80 classes…"
          disabled={running}
        />
        <div className="sam2-yolo-class-list" role="group" aria-label="YOLOE supported classes">
          {filteredClassNames.map(item => {
            const selected = promptTerms.some(term => term.toLocaleLowerCase() === item.name.toLocaleLowerCase());
            return <button
              type="button"
              key={item.index}
              className={`sam2-yolo-class-option ${selected ? "is-selected" : ""}`}
              aria-pressed={selected}
              disabled={running}
              onClick={() => togglePromptClass(item.name)}
            ><span>{item.name}</span><span className="sam2-yolo-class-check">{selected ? "✓" : "+"}</span></button>;
          })}
          {filteredClassNames.length === 0 && <span className="sam2-yolo-class-empty">No matching class names.</span>}
        </div>
        <div className="sam2-yolo-class-browser-foot">
          <span>Click a class to add or remove it from the prompt.</span>
          <button type="button" onClick={() => setPromptInput("")} disabled={running || !promptInput.trim()}>Clear selection</button>
        </div>
        </div>
      </details>
      {promptTerms.length > 0 && <div className="sam2-yolo-prompt-results" aria-live="polite">
        {matchedPrompts.filter(item => item.index >= 0).length > 0 && <span className="is-supported">Supported: {matchedPrompts.filter(item => item.index >= 0).map(item => modelClassNames[item.index]).join(", ")}</span>}
        {unsupportedPrompts.length > 0 && <span className="is-unsupported">Not supported: {unsupportedPrompts.join(", ")}</span>}
      </div>}
    </div>}



    <div className="sam2-yolo-controls">
      <div className="sam2-yolo-control-heading">
        <label htmlFor="sam2-yolo-threshold">CONFIDENCE THRESHOLD</label>
        <output htmlFor="sam2-yolo-threshold">{threshold.toFixed(2)}</output>
      </div>
      <input id="sam2-yolo-threshold" className="sam2-yolo-range" type="range" min="0.05" max="0.95" step="0.05" value={threshold} onChange={event => setThreshold(Number(event.target.value))}/>
      <div className="sam2-yolo-range-labels"><span>More proposals</span><span>Higher confidence</span></div>
      <button type="button" className="sam2-yolo-run" disabled={!modelReady || running} onClick={() => void runInference()}>
        <Play size={14}/><span>{running ? "Running segmentation…" : "Run segmentation"}</span>
      </button>
    </div>



    <div className="sam2-yolo-review">
      <div className="sam2-yolo-review-heading">
        <div><span className="sam2-toolkit-kicker">DETECTIONS</span><small>Accept or reject each generated mask</small></div>
        <span className="sam2-yolo-count">{modelCandidates.length}</span>
      </div>
      {modelCandidates.length ? <div className="sam3-candidate-list">
        {modelCandidates.map((candidate, index) =>
          <article className="sam3-candidate" key={candidate.id} onMouseEnter={() => setHoveredCandidateId(candidate.id)} onMouseLeave={() => setHoveredCandidateId(null)}>
            <div className="sam3-candidate-select"><span>{getCandidateClassName(candidate)} · Detection {index + 1}</span><strong>{Math.round((candidate.prediction.score ?? 0) * 100)}% confidence</strong></div>

            {getCandidateQualityWarnings(candidate).length > 0 && <div className="sam2-yolo-quality-warning" role="note">
              <AlertCircle size={13}/>
              <div><strong>Check this mask before accepting</strong><ul>{getCandidateQualityWarnings(candidate).map(warning => <li key={warning}>{warning}</li>)}</ul></div>
            </div>}
            {candidate.status === "pending" ? <div className="sam3-candidate-actions">
              <button type="button" className="sam3-candidate-accept" disabled={busy} onClick={() => void review(candidate, "accepted")}>Accept mask</button>
              <button type="button" className="sam3-candidate-reject" disabled={busy} onClick={() => void review(candidate, "rejected")}>Reject</button>
            </div> : <span className={"sam2-suggestion-status " + candidate.status}>{candidate.status}</span>}
          </article>
        )}
      </div> : <div className="sam2-yolo-empty"><span className="sam2-yolo-empty-mark">—</span><span>No detections yet. Run segmentation to find objects.</span></div>}
    </div>

    <p className="sam2-yolo-license">{modelLabel} · AGPL-3.0. {isYoloE ? `Static text-prompt profile: ${modelClassNames.length} baked classes; change the vocabulary by exporting a new profile.` : isYolo11 ? "Raw YOLO11 segmentation output with browser-side NMS." : "YOLO26 NMS-free segmentation output."}</p>
    </section>
  </>;
}
