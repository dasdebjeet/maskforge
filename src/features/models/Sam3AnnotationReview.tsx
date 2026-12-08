import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getOriginalImage } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { PredictionCandidate } from "./modelTypes";
import { maskToSvgPath } from "./maskToSvgPath";
import { logAiAssist } from "./aiAssistLogger";
import { AiAssistDiagnostics } from "./AiAssistDiagnostics";
import { createSam3Adapter, type Sam3Adapter, type Sam3Candidate, type Sam3WorkerReply } from "./sam3Adapter";

type CanvasRect = { x: number; y: number; scale: number };
type Props = {
  image: ImportedImage;
  projectId: string;
  onAccept: (candidate: PredictionCandidate) => Promise<string>;
  classColor: string;
  open: boolean;
  embedded?: boolean;
  canvasRect?: CanvasRect;
  viewport?: { width: number; height: number };
  onPreparationProgressChange?: (state: { active: boolean; progress: number | null }) => void;
};
type Phase = "idle" | "loading" | "encoding" | "ready" | "decoding" | "error";

const modelName = "SAM 3";
const modelVersion = "sam3-onnx-models-v0.7.0";

export function Sam3AnnotationReview({ image, projectId, onAccept, classColor, open, embedded = true, canvasRect, viewport, onPreparationProgressChange }: Props) {
  const adapterRef = useRef<Sam3Adapter | null>(null);
  const [runtimeGeneration, setRuntimeGeneration] = useState(0);
  const imageRef = useRef<HTMLImageElement>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [canvasHost, setCanvasHost] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [phase, setPhase] = useState<Phase>("idle");
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [encoded, setEncoded] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("Open AI Assist to initialize SAM 3.");
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState("person");
  const [candidates, setCandidates] = useState<Sam3Candidate[]>([]);
  const [hoveredCandidate, setHoveredCandidate] = useState<number | null>(null);
  const candidatePaths = useMemo(() => candidates.map(candidate => maskToSvgPath(candidate.mask, size.width, size.height)), [candidates, size.width, size.height]);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [loadingMs, setLoadingMs] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const lastLoggedProgress = useRef(0);
  const loadStartedAt = useRef<number | null>(null);

  useEffect(() => {
    // Only model initialization/download owns the shared loader.
    // Image encoding and prompt inference must not reactivate it.
    const active = phase === "loading";
    onPreparationProgressChange?.({ active, progress: active ? progress : null });
  }, [phase, progress, onPreparationProgressChange]);

  useEffect(() => {
    if (!embedded || !open) { setCanvasHost(null); return; }
    setCanvasHost(document.querySelector<HTMLElement>(".studio-viewport"));
  }, [embedded, open]);

  useEffect(() => {
    let cancelled = false;
    let url = "";
    setSize({ width: 0, height: 0 });
    setBackend(null);
    setEncoded(false);
    void getOriginalImage(image.id).then(blob => {
      if (!blob) throw new Error("The original image is unavailable in local storage.");
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setImageUrl(url);
      const adapter = createSam3Adapter((reply: Sam3WorkerReply) => {
        if (reply.type === "progress") { const nextProgress = reply.progress ?? 0; if (nextProgress >= lastLoggedProgress.current + 25 || nextProgress === 100) { lastLoggedProgress.current = nextProgress; logAiAssist(modelName, "model-load-progress", { progressPercent: nextProgress, message: reply.message }, "debug"); } setProgress(nextProgress); setStatus(reply.message ?? "Loading SAM 3…"); }
        else if (reply.type === "log") { logAiAssist(modelName, "runtime-diagnostic", { message: reply.message }, "debug"); setStatus(reply.message ?? "Preparing SAM 3…"); }
        else if (reply.type === "ready") { if (loadStartedAt.current !== null) { setLoadingMs(performance.now() - loadStartedAt.current); loadStartedAt.current = null; } logAiAssist(modelName, "runtime-ready", { backend: reply.backend ?? "webgpu", cached: Boolean(reply.cached) }); setBackend(reply.backend ?? "webgpu"); setPhase("ready"); setProgress(100); setError(""); setStatus(reply.cached ? "SAM 3 sessions reused. Preparing this image…" : "SAM 3 initialized. Preparing this image…"); }
        else if (reply.type === "encoded") { logAiAssist(modelName, "image-encoded"); setEncoded(true); setPhase("ready"); setError(""); setStatus("Image prepared. Enter a text prompt to find objects."); }
        else if (reply.type === "candidates") { logAiAssist(modelName, "segmentation-complete", { prompt: reply.prompt ?? prompt, candidateCount: reply.candidates?.length ?? 0, inferenceMs: reply.inferenceMs ?? null, scores: (reply.candidates ?? []).map(candidate => candidate.score) }); setCandidates(reply.candidates ?? []); setHoveredCandidate(null); setInferenceMs(reply.inferenceMs ?? null); setPhase("ready"); setError(""); setStatus((reply.candidates?.length ?? 0) + " candidate masks returned for “" + (reply.prompt ?? prompt) + "”."); }
        else if (reply.type === "error") { logAiAssist(modelName, "worker-error", { message: reply.message }, "error"); setPhase("error"); setError(reply.message ?? "SAM 3 inference failed."); setStatus("SAM 3 could not complete this step."); }
      });
      adapterRef.current = adapter;
      setPhase("idle"); setError(""); setStatus("Image ready. SAM 3 will initialize when AI Assist is opened.");
    }).catch(reason => { logAiAssist(modelName, "image-load-failed", { imageId: image.id, error: reason }, "error"); setError(reason instanceof Error ? reason.message : "Could not load the original image."); });
    return () => {
      cancelled = true;
      adapterRef.current?.dispose();
      adapterRef.current = null;
      if (url) URL.revokeObjectURL(url);
      setImageUrl(""); setPhase("idle"); setEncoded(false); setCandidates([]); setHoveredCandidate(null);
    };
  }, [image.id, runtimeGeneration]);

  useEffect(() => {
    const handleRelease = () => {
      adapterRef.current?.dispose();
      adapterRef.current = null;
      setPhase("idle");
      setBackend(null);
      setEncoded(false);
      setCandidates([]);
      setHoveredCandidate(null);
      setProgress(0);
      setError("");
      setStatus("SAM 3 memory released. Initialize it again when needed.");
      setRuntimeGeneration(value => value + 1);
    };
    window.addEventListener("maskforge:release-ai-models", handleRelease);
    return () => window.removeEventListener("maskforge:release-ai-models", handleRelease);
  }, []);

  useEffect(() => {
    if (!open || !imageUrl || !adapterRef.current || phase !== "idle") return;
    lastLoggedProgress.current = 0; loadStartedAt.current = performance.now(); setLoadingMs(null); logAiAssist(modelName, "initialize-start", { imageId: image.id }); setPhase("loading"); setProgress(0); setError(""); setStatus("Loading SAM 3 models…");
    adapterRef.current.initialize();
  }, [open, imageUrl, phase]);

  useEffect(() => {
    if (phase !== "ready" || encoded || backend === null || !imageUrl || !size.width || !imageRef.current) return;
    let cancelled = false;
    void createImageBitmap(imageRef.current).then(bitmap => {
      if (cancelled) { bitmap.close(); return; }
      logAiAssist(modelName, "image-encoding-start", { width: size.width, height: size.height }, "debug"); setPhase("encoding"); setStatus("Computing image features…");
      adapterRef.current?.encode(bitmap);
    }).catch(reason => { logAiAssist(modelName, "image-encoding-failed", { error: reason instanceof Error ? reason.message : String(reason) }, "error"); setPhase("error"); setError(reason instanceof Error ? reason.message : "Could not prepare image."); });
    return () => { cancelled = true; };
  }, [phase, encoded, backend, imageUrl, size.width]);



  async function segment() {
    const clean = prompt.trim();
    if (!clean || phase !== "ready" || !size.width) return;
    logAiAssist(modelName, "text-segmentation-start", { prompt: clean, width: size.width, height: size.height }, "debug"); setPhase("decoding"); setCandidates([]); setHoveredCandidate(null); setInferenceMs(null); setError("");
    setStatus("Searching for “" + clean + "”…");
    adapterRef.current?.segment(clean, size.width, size.height);
  }
  async function reviewCandidate(candidate: Sam3Candidate, index: number, decision: "accepted" | "rejected") {
    setHoveredCandidate(null);
    if (decision === "rejected") {
      setCandidates(current => current.filter((_, candidateIndex) => candidateIndex !== index));
      logAiAssist(modelName, "detection-rejected", { candidateIndex: index, score: candidate.score }); setStatus("Detection rejected.");
      return;
    }
    setBusy(true); setError("");
    try {
      const record: PredictionCandidate = {
        id: crypto.randomUUID(), projectId, imageId: image.id, modelId: "sam3-text-onnx",
        modelName, modelVersion, runtime: "browser-webgpu",
        prediction: {
          id: crypto.randomUUID(), task: "instance-segmentation",
          mask: { width: size.width, height: size.height, data: candidate.mask.slice() },
          box: candidate.box ?? undefined, score: candidate.score,
          metadata: { backend: backend ?? "webgpu", inference: "onnx-runtime-web-1.31.1", prompt: prompt.trim(), candidateIndex: index },
        },
        prompts: [{ type: "text", text: prompt.trim() }],
        status: "pending", createdAt: Date.now(),
      };
      await onAccept(record);
      logAiAssist(modelName, "detection-accepted", { candidateIndex: index, score: candidate.score, backend });
      setCandidates(current => current.filter((_, candidateIndex) => candidateIndex !== index));
      setStatus("Mask accepted and added to annotations.");
    } catch (reason) { logAiAssist(modelName, "detection-accept-failed", { candidateIndex: index, error: reason instanceof Error ? reason.message : String(reason) }, "error"); setError(reason instanceof Error ? reason.message : "Could not accept the SAM 3 mask."); }
    finally { setBusy(false); }
  }

  return <>
    {embedded && open && imageUrl && <img ref={imageRef} src={imageUrl} alt="" onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={{ display: "none" }} />}
    {embedded && open && canvasHost && createPortal(
      <svg className="sam2-shared-canvas sam3-vector-overlay" viewBox={`0 0 ${viewport?.width ?? 0} ${viewport?.height ?? 0}`} aria-label="SAM 3 vector candidate outlines" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 3, overflow: "visible" }}>
        <g transform={`translate(${canvasRect?.x ?? 0} ${canvasRect?.y ?? 0}) scale(${canvasRect?.scale ?? 1})`}>
          {candidates.map((_, index) => hoveredCandidate === index ? <g key={index}>
            <path d={candidatePaths[index] ?? ""} fill={classColor} fillOpacity={0.12} stroke={classColor} strokeWidth={3} vectorEffect="non-scaling-stroke" />
          </g> : null)}
        </g>
      </svg>, canvasHost)}
    <div className="sam3-toolkit">
      <div className="ai-model-status">
        <div className="sam2-section-heading"><span className="sam2-toolkit-kicker">MODEL STATUS</span><span className={"ai-model-status-indicator ai-model-phase-" + phase} aria-hidden="true" /><span className={"sam2-section-meta ai-model-phase-" + phase}>{phase.toUpperCase()}{backend ? " · " + backend.toUpperCase() : ""}</span></div>
        <div className={`ai-model-status-card ai-model-phase-${phase}`} role="status">
          <div className="ai-model-status-content">
          <table className="ai-model-status-table"><tbody>
            <tr><td colSpan={3} className="ai-model-status-table-message">{status}</td></tr>
            <tr><td><small>LOADING</small><strong>{loadingMs === null ? "—" : loadingMs < 1000 ? `${Math.round(loadingMs)} ms` : `${(loadingMs / 1000).toFixed(1)} s`}</strong></td><td><small>IMAGE INPUT</small><strong>{size.width ? `${size.width} × ${size.height}` : "—"}</strong></td><td><small>INFERENCE</small><strong>{inferenceMs === null ? "—" : `${inferenceMs.toFixed(0)} ms`}</strong></td></tr>
          </tbody></table>
          {phase === "loading" && <div className="ai-model-status-progress" role="progressbar" aria-label="Loading SAM 3" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>}
        </div>
        </div>
        <AiAssistDiagnostics />
      </div>
      <div className="sam2-toolkit-section sam2-prompt-section">
        <div className="sam2-section-heading"><label className="sam2-toolkit-kicker" htmlFor="sam3-text-prompt">TEXT PROMPT</label><span className="sam2-section-meta">OPEN-VOCABULARY</span></div>
        <div className="sam3-prompt-row"><input id="sam3-text-prompt" value={prompt} maxLength={120} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter") void segment(); }} placeholder="e.g. person, dog, red car" /><button className="primary" onClick={() => void segment()} disabled={phase !== "ready" || !prompt.trim()}>Segment</button></div>
        <p className="sam2-prompt-guidance">Describe the object or concept to find. SAM 3 can return multiple instance candidates from one prompt.</p>
        <div className="sam2-toolkit-actions"><button className="primary" onClick={() => { setCandidates([]); setHoveredCandidate(null); setError(""); setStatus("Prompt results cleared."); }} disabled={!candidates.length}>Clear results</button></div>
      </div>
      {candidates.length > 0 && <div className="sam3-candidate-list">
        <div className="sam2-yolo-review-heading"><div><span className="sam2-toolkit-kicker">DETECTIONS</span><small>Accept or reject each generated mask</small></div><span className="sam2-yolo-count">{candidates.length}</span></div>
        {candidates.map((candidate, index) => <article className="sam3-candidate" key={index}>
          <div className="sam3-candidate-select"><span>Detection {index + 1}</span><strong>{(candidate.score * 100).toFixed(1)}% confidence</strong></div>
          <div className="sam3-candidate-actions">
            <button type="button" className="sam3-candidate-accept" onMouseEnter={() => setHoveredCandidate(index)} onMouseLeave={() => setHoveredCandidate(null)} onFocus={() => setHoveredCandidate(index)} onBlur={() => setHoveredCandidate(null)} onClick={() => void reviewCandidate(candidate, index, "accepted")} disabled={busy}>Accept mask</button>
            <button type="button" className="sam3-candidate-reject" onMouseEnter={() => setHoveredCandidate(index)} onMouseLeave={() => setHoveredCandidate(null)} onFocus={() => setHoveredCandidate(index)} onBlur={() => setHoveredCandidate(null)} onClick={() => reviewCandidate(candidate, index, "rejected")} disabled={busy}>Reject</button>
          </div>
        </article>)}
      </div>}
      {phase === "ready" && !candidates.length && inferenceMs !== null && <p className="sam2-toolkit-hint">No detections returned for this prompt. Try another description.</p>}
      {error && <div role="alert" className="ai-model-status-error"><span>{error}</span><button type="button" onClick={() => { setError(""); setBackend(null); setEncoded(false); setProgress(0); setPhase("idle"); setStatus("Retrying SAM 3 initialization…"); }}>Retry setup</button></div>}
      <p className="sam2-toolkit-hint">Hover or focus an Accept/Reject control to temporarily preview only that detection’s vector outline. Confidence is a detection score, not a guarantee of mask-boundary quality. SAM 3 runs locally in your browser using WebGPU.</p>
    </div>
  </>;
}
