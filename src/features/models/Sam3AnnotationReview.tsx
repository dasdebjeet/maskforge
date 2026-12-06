import { useCallback, useEffect, useRef, useState } from "react";
import { getOriginalImage, getPredictionCandidates, savePredictionCandidate, updatePredictionCandidateReview } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { ModelPrompt, PredictionCandidate } from "./modelTypes";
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
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [phase, setPhase] = useState<Phase>("idle");
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [encoded, setEncoded] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("Open AI Assist to initialize SAM 3.");
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState("person");
  const [candidates, setCandidates] = useState<Sam3Candidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<number | null>(null);
  const [saved, setSaved] = useState<PredictionCandidate[]>([]);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const refresh = useCallback(async () => {
    try { setSaved(await getPredictionCandidates(image.id, projectId)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load saved suggestions."); }
  }, [image.id, projectId]);
  useEffect(() => { void refresh(); }, [refresh]);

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
        if (reply.type === "progress") { setProgress(reply.progress ?? 0); setStatus(reply.message ?? "Loading SAM 3…"); }
        else if (reply.type === "log") setStatus(reply.message ?? "Preparing SAM 3…");
        else if (reply.type === "ready") { setBackend(reply.backend ?? "webgpu"); setPhase("ready"); setProgress(100); setError(""); setStatus(reply.cached ? "SAM 3 sessions reused. Preparing this image…" : "SAM 3 initialized. Preparing this image…"); }
        else if (reply.type === "encoded") { setEncoded(true); setPhase("ready"); setError(""); setStatus("Image prepared. Enter a text prompt to find objects."); }
        else if (reply.type === "candidates") { setCandidates(reply.candidates ?? []); setSelectedCandidate(reply.candidates?.length ? 0 : null); setInferenceMs(reply.inferenceMs ?? null); setPhase("ready"); setError(""); setStatus((reply.candidates?.length ?? 0) + " candidate masks returned for “" + (reply.prompt ?? prompt) + "”."); }
        else if (reply.type === "error") { setPhase("error"); setError(reply.message ?? "SAM 3 inference failed."); setStatus("SAM 3 could not complete this step."); }
      });
      adapterRef.current = adapter;
      setPhase("idle"); setError(""); setStatus("Image ready. SAM 3 will initialize when AI Assist is opened.");
    }).catch(reason => setError(reason instanceof Error ? reason.message : "Could not load the original image."));
    return () => {
      cancelled = true;
      adapterRef.current?.dispose();
      adapterRef.current = null;
      if (url) URL.revokeObjectURL(url);
      setImageUrl(""); setPhase("idle"); setEncoded(false); setCandidates([]); setSelectedCandidate(null);
    };
  }, [image.id]);

  useEffect(() => {
    if (!open || !imageUrl || !adapterRef.current || phase !== "idle") return;
    setPhase("loading"); setProgress(0); setError(""); setStatus("Loading SAM 3 models…");
    adapterRef.current.initialize();
  }, [open, imageUrl, phase]);

  useEffect(() => {
    if (phase !== "ready" || encoded || backend === null || !imageUrl || !size.width || !imageRef.current) return;
    let cancelled = false;
    void createImageBitmap(imageRef.current).then(bitmap => {
      if (cancelled) { bitmap.close(); return; }
      setPhase("encoding"); setStatus("Computing image features…");
      adapterRef.current?.encode(bitmap);
    }).catch(reason => { setPhase("error"); setError(reason instanceof Error ? reason.message : "Could not prepare image."); });
    return () => { cancelled = true; };
  }, [phase, encoded, backend, imageUrl, size.width]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !embedded || !open || !viewport?.width || !viewport.height || !canvasRect || !size.width || !size.height) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(viewport.width * dpr));
    canvas.height = Math.max(1, Math.round(viewport.height * dpr));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.width, viewport.height);
    ctx.setTransform(dpr * canvasRect.scale, 0, 0, dpr * canvasRect.scale, dpr * canvasRect.x, dpr * canvasRect.y);
    const candidate = selectedCandidate === null ? null : candidates[selectedCandidate];
    if (!candidate) return;
    const rgba = new Uint8ClampedArray(candidate.mask.length * 4);
    const rgb = classColor.match(/[0-9a-f]{2}/gi)?.slice(0, 3).map(value => parseInt(value, 16)) ?? [255, 112, 72];
    for (let i = 0; i < candidate.mask.length; i++) if (candidate.mask[i]) {
      rgba[i * 4] = rgb[0]; rgba[i * 4 + 1] = rgb[1]; rgba[i * 4 + 2] = rgb[2]; rgba[i * 4 + 3] = 115;
    }
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = size.width; maskCanvas.height = size.height;
    const maskContext = maskCanvas.getContext("2d");
    if (maskContext) { maskContext.putImageData(new ImageData(rgba, size.width, size.height), 0, 0); ctx.drawImage(maskCanvas, 0, 0); }
    if (candidate.box) { ctx.strokeStyle = classColor; ctx.lineWidth = Math.max(2, 2 / canvasRect.scale); ctx.strokeRect(candidate.box.x, candidate.box.y, candidate.box.width, candidate.box.height); }
  }, [candidates, selectedCandidate, classColor, size, embedded, open, canvasRect, viewport]);

  async function segment() {
    const clean = prompt.trim();
    if (!clean || phase !== "ready" || !size.width) return;
    setPhase("decoding"); setCandidates([]); setSelectedCandidate(null); setInferenceMs(null); setError("");
    setStatus("Searching for “" + clean + "”…");
    adapterRef.current?.segment(clean, size.width, size.height);
  }
  async function saveCandidate(candidate: Sam3Candidate, index: number) {
    setBusy(true); setError("");
    try {
      const prompts: ModelPrompt[] = [{ type: "text", text: prompt.trim() }];
      const record: PredictionCandidate = {
        id: crypto.randomUUID(), projectId, imageId: image.id, modelId: "sam3-text-onnx",
        modelName, modelVersion, runtime: "browser-webgpu",
        prediction: {
          id: crypto.randomUUID(), task: "instance-segmentation",
          mask: { width: size.width, height: size.height, data: candidate.mask.slice() },
          box: candidate.box ?? undefined, score: candidate.score,
          metadata: { backend: backend ?? "webgpu", inference: "onnx-runtime-web-1.31.1", prompt: prompt.trim(), candidateIndex: index },
        },
        prompts, status: "pending", createdAt: Date.now(),
      };
      await savePredictionCandidate(record);
      await refresh();
      setStatus("Candidate " + (index + 1) + " saved for review.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save the SAM 3 suggestion."); }
    finally { setBusy(false); }
  }
  async function review(candidate: PredictionCandidate, decision: "accepted" | "rejected") {
    setBusy(true); setError("");
    try {
      const annotationIds = decision === "accepted" ? [await onAccept(candidate)] : [];
      await updatePredictionCandidateReview(candidate.id, projectId, decision, annotationIds);
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the review decision."); }
    finally { setBusy(false); }
  }

  return <>
    {embedded && open && imageUrl && <img ref={imageRef} src={imageUrl} alt="" onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={{ display: "none" }} />}
    {embedded && open && <canvas ref={canvasRef} className="sam2-shared-canvas" style={{ pointerEvents: "none" }} aria-label="SAM 3 mask preview" />}
    <div className="sam3-toolkit">
      <div className="sam2-model-status">
        <div className="sam2-section-heading"><span className="sam2-toolkit-kicker">MODEL STATUS</span><div className="sam3-status-actions"><span className={"sam2-section-meta sam2-phase-" + phase}>{phase.toUpperCase()}{backend ? " · " + backend.toUpperCase() : ""}</span><button type="button" className="sam2-toolkit-help" onClick={() => setHelpOpen(true)} aria-label="How to use SAM 3">?</button></div></div>
        <div className="sam2-toolkit-runtime" role="status"><span>{status}</span><span className="sam2-toolkit-runtime-meta">Inference {inferenceMs === null ? "—" : inferenceMs.toFixed(0) + " ms"} · {size.width ? size.width + " × " + size.height : "image pending"}</span></div>
        {(phase === "loading" || phase === "encoding") && <div className="sam2-toolkit-progress" role="progressbar" aria-label="Loading SAM 3"><span style={{ width: (phase === "loading" ? progress : 65) + "%" }} /></div>}
      </div>
      <div className="sam2-toolkit-section sam2-prompt-section">
        <div className="sam2-section-heading"><label className="sam2-toolkit-kicker" htmlFor="sam3-text-prompt">TEXT PROMPT</label><span className="sam2-section-meta">OPEN-VOCABULARY</span></div>
        <div className="sam3-prompt-row"><input id="sam3-text-prompt" value={prompt} maxLength={120} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter") void segment(); }} placeholder="e.g. person, dog, red car" /><button className="primary" onClick={() => void segment()} disabled={phase !== "ready" || !prompt.trim()}>Segment</button></div>
        <p className="sam2-prompt-guidance">Describe the object or concept to find. SAM 3 can return multiple instance candidates from one prompt.</p>
        <div className="sam2-toolkit-actions"><button className="primary" onClick={() => { setCandidates([]); setSelectedCandidate(null); setError(""); setStatus("Prompt results cleared."); }} disabled={!candidates.length}>Clear results</button></div>
      </div>
      {candidates.length > 0 && <div className="sam3-candidate-list">
        <div className="sam2-section-heading"><strong>MASK CANDIDATES</strong><span className="sam2-section-meta">{candidates.length} found</span></div>
        {candidates.map((candidate, index) => <div className={"sam3-candidate " + (selectedCandidate === index ? "active" : "")} key={index}>
          <button type="button" className="sam3-candidate-select" onClick={() => setSelectedCandidate(index)}><span>Candidate {index + 1}</span><strong>{(candidate.score * 100).toFixed(1)}% score</strong></button>
          <button type="button" className="sam3-candidate-save" onClick={() => void saveCandidate(candidate, index)} disabled={busy}>Save suggestion</button>
        </div>)}
      </div>}
      <div className="sam2-suggestions-section">
        <div className="sam2-section-heading"><strong>SAVED SUGGESTIONS</strong><span className="sam2-section-meta">{saved.filter(item => item.modelId === "sam3-text-onnx").length} saved</span></div>
        <div className="sam2-suggestions-list">{saved.filter(item => item.modelId === "sam3-text-onnx").length === 0 ? <span style={{ fontSize: 10, color: "#858c96" }}>No SAM 3 suggestions saved for this image.</span> : saved.filter(item => item.modelId === "sam3-text-onnx").map(candidate => <div key={candidate.id} className="sam2-suggestion-row">
          <div className="sam2-suggestion-info"><strong>{candidate.modelName}</strong><div>{String(candidate.prediction.metadata?.prompt ?? "Text prompt")} · {candidate.prediction.score === undefined ? "score unavailable" : (candidate.prediction.score * 100).toFixed(1) + "%"} · {candidate.status}</div></div>
          {candidate.status === "pending" ? <div style={{ display: "flex", gap: 5 }}><button type="button" style={{ border: "1px solid #3b414a", borderRadius: 5, padding: "7px 9px", background: "#252a31", color: "#d5d1c9", fontSize: 10 }} disabled={busy} onClick={() => void review(candidate, "accepted")}>Accept</button><button type="button" style={{ border: "1px solid #3b414a", borderRadius: 5, padding: "7px 9px", background: "#252a31", color: "#d5d1c9", fontSize: 10 }} disabled={busy} onClick={() => void review(candidate, "rejected")}>Reject</button></div> : <span className={"sam2-suggestion-status " + candidate.status}>{candidate.status}</span>}
        </div>)}</div>
      </div>}
      {error && <div role="alert" className="sam2-model-error"><span>{error}</span><button type="button" onClick={() => { setError(""); setBackend(null); setEncoded(false); setProgress(0); setPhase("idle"); setStatus("Retrying SAM 3 initialization…"); }}>Retry setup</button></div>}
      <p className="sam2-toolkit-hint">SAM 3 runs locally in your browser using WebGPU. Model files are cached where browser storage permits, and initialized sessions remain in a shared worker while this page stays open. Meta’s SAM License applies to the model; review its terms before redistribution.</p>
    </div>
    {embedded && helpOpen && <div className="sam2-help-overlay" role="dialog" aria-modal="true"><div className="sam2-help-panel"><div className="sam2-help-heading"><div><span className="sam2-toolkit-kicker">QUICK GUIDE</span><h2>Using SAM 3</h2></div><button type="button" className="sam2-toolkit-close" onClick={() => setHelpOpen(false)}>×</button></div><p>Enter a text description, run segmentation, inspect each candidate on the canvas, save useful masks, then accept them from Saved Suggestions. Accepted masks enter the normal raster-editing and vectorization workflow.</p><button type="button" className="sam2-help-done" onClick={() => setHelpOpen(false)}>Got it</button></div></div>}
  </>;
}
