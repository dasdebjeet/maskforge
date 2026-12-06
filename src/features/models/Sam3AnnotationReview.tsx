import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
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
};
type Phase = "idle" | "loading" | "encoding" | "ready" | "decoding" | "error";

const modelName = "SAM 3";
const modelVersion = "sam3-onnx-models-v0.7.0";

export function Sam3AnnotationReview({ image, projectId, onAccept, classColor, open, embedded = true, canvasRect, viewport }: Props) {
  const adapterRef = useRef<Sam3Adapter | null>(null);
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
  const [busy, setBusy] = useState(false);
  const lastLoggedProgress = useRef(0);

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
        else if (reply.type === "ready") { logAiAssist(modelName, "runtime-ready", { backend: reply.backend ?? "webgpu", cached: Boolean(reply.cached) }); setBackend(reply.backend ?? "webgpu"); setPhase("ready"); setProgress(100); setError(""); setStatus(reply.cached ? "SAM 3 sessions reused. Preparing this image…" : "SAM 3 initialized. Preparing this image…"); }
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
  }, [image.id]);

  useEffect(() => {
    if (!open || !imageUrl || !adapterRef.current || phase !== "idle") return;
    lastLoggedProgress.current = 0; logAiAssist(modelName, "initialize-start", { imageId: image.id }); setPhase("loading"); setProgress(0); setError(""); setStatus("Loading SAM 3 models…");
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
      <svg className="ai-shared-canvas ai-vector-overlay" viewBox={`0 0 ${viewport?.width ?? 0} ${viewport?.height ?? 0}`} aria-label="SAM 3 vector candidate outlines" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 3, overflow: "visible" }}>
        <g transform={`translate(${canvasRect?.x ?? 0} ${canvasRect?.y ?? 0}) scale(${canvasRect?.scale ?? 1})`}>
          {candidates.map((_, index) => hoveredCandidate === index ? <g key={index}>
            <path d={candidatePaths[index] ?? ""} fill={classColor} fillOpacity={0.12} stroke={classColor} strokeWidth={3} vectorEffect="non-scaling-stroke" />
          </g> : null)}
        </g>
      </svg>, canvasHost)}
    <div className="ai-toolkit">
      <div className="ai-model-status">
        <div className="ai-section-heading"><span className="ai-toolkit-kicker">MODEL STATUS</span><span className={"ai-section-meta ai-phase-" + phase}>{phase.toUpperCase()}{backend ? " · " + backend.toUpperCase() : ""}</span></div>
        <div className="ai-toolkit-runtime" role="status"><span>{status}</span><span className="ai-toolkit-runtime-meta">Inference {inferenceMs === null ? "—" : inferenceMs.toFixed(0) + " ms"} · {size.width ? size.width + " × " + size.height : "image pending"}</span></div>
        {(phase === "loading" || phase === "encoding") && <div className="ai-toolkit-progress" role="progressbar" aria-label="Loading SAM 3"><span style={{ width: (phase === "loading" ? progress : 65) + "%" }} /></div>}
      </div>
      <AiAssistDiagnostics />
      <div className="ai-toolkit-section ai-prompt-section">
        <div className="ai-section-heading"><label className="ai-toolkit-kicker" htmlFor="ai-text-prompt">TEXT PROMPT</label><span className="ai-section-meta">OPEN-VOCABULARY</span></div>
        <div className="ai-prompt-row"><input id="ai-text-prompt" value={prompt} maxLength={120} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter") void segment(); }} placeholder="e.g. person, dog, red car" /><button className="primary" onClick={() => void segment()} disabled={phase !== "ready" || !prompt.trim()}>Segment</button></div>
        <p className="ai-prompt-guidance">Describe the object or concept to find. SAM 3 can return multiple instance candidates from one prompt.</p>
        <div className="ai-toolkit-actions"><button className="primary" onClick={() => { setCandidates([]); setHoveredCandidate(null); setError(""); setStatus("Prompt results cleared."); }} disabled={!candidates.length}>Clear results</button></div>
      </div>
      <section className="ai-review-panel" aria-label="Confidence and detection review">
        <div className="ai-review-heading"><span>CONFIDENCE &amp; DETECTIONS</span><strong>{candidates.length}</strong></div>
        <div className="ai-review-summary"><span>Average confidence</span><strong>{candidates.length ? (candidates.reduce((sum, item) => sum + item.score, 0) / candidates.length * 100).toFixed(1) + "%" : "—"}</strong></div>
        {candidates.length ? <div className="ai-review-list">
          {candidates.map((candidate, index) => <article className="ai-review-candidate" key={index}>
            <div className="ai-review-candidate-info"><strong>Detection {index + 1}</strong><span>{(candidate.score * 100).toFixed(1)}% confidence</span></div>
            <div className="ai-review-actions">
              <button type="button" className="ai-review-accept" aria-label="Accept detection" title="Accept detection" onMouseEnter={() => setHoveredCandidate(index)} onMouseLeave={() => setHoveredCandidate(null)} onFocus={() => setHoveredCandidate(index)} onBlur={() => setHoveredCandidate(null)} onClick={() => void reviewCandidate(candidate, index, "accepted")} disabled={busy}><Check size={15}/></button>
              <button type="button" className="ai-review-reject" aria-label="Reject detection" title="Reject detection" onMouseEnter={() => setHoveredCandidate(index)} onMouseLeave={() => setHoveredCandidate(null)} onFocus={() => setHoveredCandidate(index)} onBlur={() => setHoveredCandidate(null)} onClick={() => reviewCandidate(candidate, index, "rejected")} disabled={busy}><X size={15}/></button>
            </div>
          </article>)}
        </div> : <p className="ai-review-empty">{inferenceMs !== null ? "No detections returned for this prompt. Try another description." : "No detections yet. Enter a text prompt to find instances."}</p>}
      </section>
      {phase === "ready" && !candidates.length && inferenceMs !== null && <p className="ai-toolkit-hint">No detections returned for this prompt. Try another description.</p>}
      {error && <div role="alert" className="ai-model-error"><span>{error}</span><button type="button" onClick={() => { setError(""); setBackend(null); setEncoded(false); setProgress(0); setPhase("idle"); setStatus("Retrying SAM 3 initialization…"); }}>Retry setup</button></div>}
      <p className="ai-toolkit-hint">Hover or focus an Accept/Reject control to temporarily preview only that detection’s vector outline. Confidence is a detection score, not a guarantee of mask-boundary quality. SAM 3 runs locally in your browser using WebGPU.</p>
    </div>
  </>;
}
