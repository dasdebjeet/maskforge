import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getOriginalImage } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { PredictionCandidate } from "./modelTypes";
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

function maskToSvgPath(mask: Uint8Array, width: number, height: number): string {
  if (mask.length !== width * height) return "";
  const stride = width + 1;
  const edges = new Map<number, number[]>();
  const addEdge = (from: number, to: number) => {
    const outgoing = edges.get(from);
    if (outgoing) outgoing.push(to);
    else edges.set(from, [to]);
  };
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      if (y === 0 || !mask[row - width + x]) addEdge(y * stride + x, y * stride + x + 1);
      if (x === width - 1 || !mask[row + x + 1]) addEdge(y * stride + x + 1, (y + 1) * stride + x + 1);
      if (y === height - 1 || !mask[row + width + x]) addEdge((y + 1) * stride + x + 1, (y + 1) * stride + x);
      if (x === 0 || !mask[row + x - 1]) addEdge((y + 1) * stride + x, y * stride + x);
    }
  }
  const coordinate = (id: number) => ({ x: id % stride, y: Math.floor(id / stride) });
  const commands: string[] = [];
  while (edges.size) {
    const first = edges.entries().next().value as [number, number[]] | undefined;
    if (!first) break;
    const start = first[0];
    let current = start;
    const points: number[] = [start];
    let guard = 0;
    do {
      const outgoing = edges.get(current);
      if (!outgoing?.length) break;
      const next = outgoing.pop()!;
      if (!outgoing.length) edges.delete(current);
      current = next;
      points.push(current);
      guard++;
    } while (current !== start && guard <= mask.length * 4);
    if (current !== start || points.length < 5) continue;
    const corners: number[] = [points[0]];
    for (let i = 1; i < points.length - 1; i++) {
      const a = coordinate(points[i - 1]);
      const b = coordinate(points[i]);
      const d = coordinate(points[i + 1]);
      if ((b.x - a.x) * (d.y - b.y) !== (b.y - a.y) * (d.x - b.x)) corners.push(points[i]);
    }
    const startPoint = coordinate(corners[0]);
    commands.push("M" + startPoint.x + " " + startPoint.y + corners.slice(1).map(id => {
      const point = coordinate(id);
      return "L" + point.x + " " + point.y;
    }).join("") + "Z");
  }
  return commands.join("");
}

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
  const [selectedCandidate, setSelectedCandidate] = useState<number | null>(null);
  const candidatePaths = useMemo(() => candidates.map(candidate => maskToSvgPath(candidate.mask, size.width, size.height)), [candidates, size.width, size.height]);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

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



  async function segment() {
    const clean = prompt.trim();
    if (!clean || phase !== "ready" || !size.width) return;
    setPhase("decoding"); setCandidates([]); setSelectedCandidate(null); setInferenceMs(null); setError("");
    setStatus("Searching for “" + clean + "”…");
    adapterRef.current?.segment(clean, size.width, size.height);
  }
  async function reviewCandidate(candidate: Sam3Candidate, index: number, decision: "accepted" | "rejected") {
    if (decision === "rejected") {
      setCandidates(current => current.filter((_, candidateIndex) => candidateIndex !== index));
      setSelectedCandidate(current => current === index ? null : current !== null && current > index ? current - 1 : current);
      setStatus("Detection rejected.");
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
      setCandidates(current => current.filter((_, candidateIndex) => candidateIndex !== index));
      setSelectedCandidate(null);
      setStatus("Mask accepted and added to annotations.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not accept the SAM 3 mask."); }
    finally { setBusy(false); }
  }

  return <>
    {embedded && open && imageUrl && <img ref={imageRef} src={imageUrl} alt="" onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} style={{ display: "none" }} />}
    {embedded && open && canvasHost && createPortal(
      <svg className="sam2-shared-canvas sam3-vector-overlay" viewBox={`0 0 ${viewport?.width ?? 0} ${viewport?.height ?? 0}`} aria-label="SAM 3 vector candidate outlines" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 3, overflow: "visible" }}>
        <g transform={`translate(${canvasRect?.x ?? 0} ${canvasRect?.y ?? 0}) scale(${canvasRect?.scale ?? 1})`}>
          {candidates.map((candidate, index) => <g key={index} opacity={selectedCandidate === index ? 1 : 0.42}>
            <path d={candidatePaths[index] ?? ""} fill={classColor} fillOpacity={selectedCandidate === index ? 0.08 : 0.025} stroke={classColor} strokeWidth={selectedCandidate === index ? 2.5 : 1.5} vectorEffect="non-scaling-stroke" />
            {candidate.box && <rect x={candidate.box.x} y={candidate.box.y} width={candidate.box.width} height={candidate.box.height} fill="none" stroke={classColor} strokeWidth={1.5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
          </g>)}
        </g>
      </svg>, canvasHost)}
    <div className="sam3-toolkit">
      <div className="sam2-model-status">
        <div className="sam2-section-heading"><span className="sam2-toolkit-kicker">MODEL STATUS</span><span className={"sam2-section-meta sam2-phase-" + phase}>{phase.toUpperCase()}{backend ? " · " + backend.toUpperCase() : ""}</span></div>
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
        <div className="sam2-section-heading"><strong>DETECTIONS</strong><span className="sam2-section-meta">{candidates.length} found</span></div>
        {candidates.map((candidate, index) => <article className={"sam3-candidate " + (selectedCandidate === index ? "active" : "")} key={index}>
          <button type="button" className="sam3-candidate-select" onClick={() => setSelectedCandidate(index)} aria-pressed={selectedCandidate === index}><span>Detection {index + 1}</span><strong>{(candidate.score * 100).toFixed(1)}% confidence</strong></button>
          <div className="sam3-candidate-actions">
            <button type="button" className="sam3-candidate-accept" onClick={() => void reviewCandidate(candidate, index, "accepted")} disabled={busy}>Accept mask</button>
            <button type="button" className="sam3-candidate-reject" onClick={() => reviewCandidate(candidate, index, "rejected")} disabled={busy}>Reject</button>
          </div>
        </article>)}
      </div>}
      {phase === "ready" && !candidates.length && inferenceMs !== null && <p className="sam2-toolkit-hint">No detections returned for this prompt. Try another description.</p>}
      {error && <div role="alert" className="sam2-model-error"><span>{error}</span><button type="button" onClick={() => { setError(""); setBackend(null); setEncoded(false); setProgress(0); setPhase("idle"); setStatus("Retrying SAM 3 initialization…"); }}>Retry setup</button></div>}
      <p className="sam2-toolkit-hint">Candidate boundaries are shown as vector outlines on the image. Select a detection to highlight it, then accept it directly into annotations or reject it. Confidence is a detection score, not a guarantee of mask-boundary quality. SAM 3 runs locally in your browser using WebGPU.</p>
    </div>
  </>;
}
