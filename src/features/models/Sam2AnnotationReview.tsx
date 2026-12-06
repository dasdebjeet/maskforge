import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { CircleMinus, CirclePlus, Scan, X, RotateCcw, Save, CircleHelp } from "lucide-react";
import { getOriginalImage, getPredictionCandidates, savePredictionCandidate, updatePredictionCandidateReview } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { ModelPrompt, PredictionCandidate } from "./modelTypes";
import { sam21InteractiveProvider, type Sam21WorkerReply } from "./sam21Adapter";
import { YoloAnnotationReview } from "./YoloAnnotationReview";
import { Sam3AnnotationReview } from "./Sam3AnnotationReview";
import { getInteractiveModelProvider, listInteractiveModelProviders, registerInteractiveModelProvider } from "./modelRegistry";

type CanvasRect = { x: number; y: number; scale: number };
type Props = { image: ImportedImage; projectId: string; onAccept: (candidate: PredictionCandidate) => Promise<string>; classColor?: string; embedded?: boolean; open?: boolean; onClose?: () => void; onPreparationStateChange?: (loading: boolean) => void; canvasRect?: CanvasRect; viewport?: { width: number; height: number }; promptEnabled?: boolean };
type PromptPoint = { x: number; y: number; label: 0 | 1 };
type PromptBox = { x1: number; y1: number; x2: number; y2: number };
type Phase = "idle" | "loading" | "encoding" | "ready" | "decoding" | "error";

registerInteractiveModelProvider(sam21InteractiveProvider);
const registeredInteractiveModels = listInteractiveModelProviders();
const DEFAULT_INTERACTIVE_MODEL_ID = sam21InteractiveProvider.descriptor.id;
const button: React.CSSProperties = { border: "1px solid #3b414a", borderRadius: 5, padding: "8px 10px", background: "#252a31", color: "#d5d1c9", fontSize: 11, cursor: "pointer" };
const panel: React.CSSProperties = { background: "#1b1f25", border: "1px solid #343941", borderRadius: 7, padding: 14, color: "#e9e5dc" };

export function Sam2AnnotationReview({ image, projectId, onAccept, classColor = "#ff7048", embedded = false, open: openProp, onClose, onPreparationStateChange, canvasRect, viewport, promptEnabled = true }: Props) {
  const [selectedModelId, setSelectedModelId] = useState(DEFAULT_INTERACTIVE_MODEL_ID);
  const activeProvider = getInteractiveModelProvider(selectedModelId) ?? sam21InteractiveProvider;
  const activeModel = activeProvider.descriptor;
  const isYoloSelected = selectedModelId === "yolo-seg";
  const isYolo11Selected = selectedModelId === "yolo11n-seg";
  const isYoloESelected = selectedModelId === "yoloe-26n-seg";
  const isSam3Selected = selectedModelId === "sam3";
  const isBatchModelSelected = isYoloSelected || isYolo11Selected || isYoloESelected;
  const promptCapabilities = activeModel.capabilities;
  const availablePromptModes = ([
    ...(promptCapabilities.positivePoint ? ["positive" as const] : []),
    ...(promptCapabilities.negativePoint ? ["negative" as const] : []),
    ...(promptCapabilities.boundingBox ? ["box" as const] : []),
  ]);
  const adapterRef = useRef<ReturnType<typeof sam21InteractiveProvider.createAdapter> | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const panelDragStart = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [panelOffset, setPanelOffset] = useState({ x: 0, y: 0 });
  const [internalOpen, setInternalOpen] = useState(false);
  const open = embedded ? Boolean(openProp) : internalOpen;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (embedded && open && !wasOpen.current) setPanelOffset({ x: 0, y: 0 });
    wasOpen.current = open;
  }, [embedded, open]);
  const setOpen = (next: boolean | ((value: boolean) => boolean)) => { const value = typeof next === "function" ? next(open) : next; setInternalOpen(value); if (!value) onClose?.(); };
  const [imageUrl, setImageUrl] = useState("");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [phase, setPhase] = useState<Phase>("idle");
  const [encoded, setEncoded] = useState(false);
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("Open AI Assist to load " + activeModel.name + ".");
  const [error, setError] = useState("");
  const [points, setPoints] = useState<PromptPoint[]>([]);
  const [box, setBox] = useState<PromptBox | null>(null);
  const [mode, setMode] = useState<"positive" | "negative" | "box">("positive");
  const [mask, setMask] = useState<Uint8Array | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [encodingMs, setEncodingMs] = useState<number | null>(null);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [candidates, setCandidates] = useState<PredictionCandidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const modelInitRequested = useRef(false);
  useEffect(() => { onPreparationStateChange?.(phase === "loading" || phase === "encoding"); }, [phase, onPreparationStateChange]);

  const refresh = useCallback(async () => {
    try { setCandidates(await getPredictionCandidates(image.id, projectId)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load saved suggestions."); }
  }, [image.id, projectId]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (isBatchModelSelected || isSam3Selected) { setImageUrl(""); setPhase("idle"); setEncoded(false); setMask(null); return; }
    let cancelled = false;
    let url = "";
    let adapter: ReturnType<typeof sam21InteractiveProvider.createAdapter> | undefined;
    void getOriginalImage(image.id).then(async blob => {
      if (!blob) throw new Error("The original image is unavailable in local storage.");
      if (cancelled) return;
      url = URL.createObjectURL(blob); setImageUrl(url);
      adapter = activeProvider.createAdapter({
        onMessage: (reply: Sam21WorkerReply) => {
          if (reply.type === "progress") { setProgress(reply.totalBytes ? Math.round((reply.bytes ?? 0) / reply.totalBytes * 100) : 0); setStatus(reply.message ?? "Loading model…"); }
          else if (reply.type === "ready") { setBackend(reply.backend ?? null); setPhase("ready"); setProgress(100); setError(""); setStatus("Model initialized on " + (reply.backend ?? "unknown").toUpperCase() + ". Preparing image embedding…"); }
          else if (reply.type === "encoded") { setEncodingMs(reply.encoderMs ?? null); setEncoded(true); setPhase("ready"); setError(""); setStatus("Image encoded successfully. " + activeModel.name + " is ready for prompts."); }
          else if (reply.type === "mask") { setMask(reply.mask ?? null); setInferenceMs(reply.inferenceMs ?? null); setScore(reply.score ?? null); setPhase("ready"); setError(""); setStatus("Mask generated successfully. Review it on the canvas, then save the suggestion."); }
          else if (reply.type === "error") { const isPromptError = reply.stage === "decode"; setError(reply.message ?? activeModel.name + " inference failed."); setPhase(isPromptError ? "ready" : "error"); setStatus(isPromptError ? "Prompt inference failed. Adjust the prompt and try again." : "Model setup failed. Retry initialization."); }
        },
        onError: message => { setError(message || "The model worker stopped unexpectedly."); setPhase("error"); setStatus("The model worker stopped. Retry model initialization."); setEncoded(false); },
      });
      adapterRef.current = adapter;
      setPhase("idle"); setEncoded(false); setError(""); setStatus("Image ready. AI Assist will prepare " + activeModel.name + " when opened.");
    }).catch(reason => setError(reason instanceof Error ? reason.message : "Could not load the original image."));
    return () => { cancelled = true; adapter?.dispose(); adapterRef.current = null; modelInitRequested.current = false; if (url) URL.revokeObjectURL(url); setImageUrl(""); setPhase("idle"); setEncoded(false); setMask(null); };
  }, [image.id, selectedModelId, isBatchModelSelected, isSam3Selected]);

  useEffect(() => {
    if (isBatchModelSelected || isSam3Selected || !open || !imageUrl || !adapterRef.current || modelInitRequested.current || phase !== "idle") return;
    modelInitRequested.current = true; setError(""); setPhase("loading"); setProgress(0); setStatus("Loading " + activeModel.name + " in the background…"); adapterRef.current?.initialize();
  }, [open, imageUrl, phase, activeModel.name, isBatchModelSelected, isSam3Selected]);

  useEffect(() => {
    if (phase !== "ready" || encoded || !imageUrl || !size.width) return;
    void encode();
  }, [phase, encoded, imageUrl, size.width]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !embedded || !open || !viewport?.width || !viewport.height || !canvasRect || !size.width || !size.height) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(viewport.width * dpr)); canvas.height = Math.max(1, Math.round(viewport.height * dpr));
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, viewport.width, viewport.height);
    ctx.setTransform(dpr * canvasRect.scale, 0, 0, dpr * canvasRect.scale, dpr * canvasRect.x, dpr * canvasRect.y);
    if (mask && mask.length === size.width * size.height) {
      const rgba = new Uint8ClampedArray(mask.length * 4);
      const color = classColor.match(/[\da-f]{2}/gi)?.slice(0, 3).map(value => parseInt(value, 16)) ?? [255, 112, 72];
      for (let i = 0; i < mask.length; i++)if (mask[i]) { rgba[i * 4] = color[0]; rgba[i * 4 + 1] = color[1]; rgba[i * 4 + 2] = color[2]; rgba[i * 4 + 3] = 115; }
      const maskCanvas = document.createElement("canvas"); maskCanvas.width = size.width; maskCanvas.height = size.height;
      const maskContext = maskCanvas.getContext("2d"); if (maskContext) { maskContext.putImageData(new ImageData(rgba, size.width, size.height), 0, 0); ctx.drawImage(maskCanvas, 0, 0); }
    }
    ctx.lineWidth = Math.max(2, 2 / canvasRect.scale); ctx.strokeStyle = classColor;
    if (box) ctx.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
    points.forEach(p => { ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(5, 5 / canvasRect.scale), 0, Math.PI * 2); ctx.fillStyle = classColor; ctx.fill(); ctx.strokeStyle = p.label ? "#17191d" : "#ffffff"; ctx.stroke(); });
  }, [mask, points, box, size, embedded, open, canvasRect, viewport]);

  function loadModel() { modelInitRequested.current = true; setError(""); setEncoded(false); setMask(null); setScore(null); setEncodingMs(null); setInferenceMs(null); setPhase("loading"); setProgress(0); setStatus("Retrying " + activeModel.name + " initialization…"); adapterRef.current?.initialize(); }
  async function encode() {
    const image = imageRef.current; if (!image || !image.complete || !image.naturalWidth) return;
    setPhase("encoding"); setEncodingMs(null); setInferenceMs(null); setScore(null); setStatus("Computing image embedding…");
    try { const bitmap = await createImageBitmap(image); adapterRef.current?.encode(bitmap); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not encode the image."); setPhase("error"); }
  }
  function decode(nextPoints: PromptPoint[], nextBox: PromptBox | null) { setPoints(nextPoints); setBox(nextBox); setMask(null); setInferenceMs(null); setScore(null); setError(""); setPhase("decoding"); setStatus("Running " + activeModel.name + " prompt decoder…"); adapterRef.current?.decode(nextPoints, nextBox, size.width, size.height); }
  function coordinates(event: PointerEvent<HTMLCanvasElement>) { const bounds = event.currentTarget.getBoundingClientRect(); if (embedded && canvasRect) return { x: Math.max(0, Math.min(size.width, (event.clientX - bounds.left - canvasRect.x) / canvasRect.scale)), y: Math.max(0, Math.min(size.height, (event.clientY - bounds.top - canvasRect.y) / canvasRect.scale)) }; return { x: Math.max(0, Math.min(size.width, (event.clientX - bounds.left) * size.width / bounds.width)), y: Math.max(0, Math.min(size.height, (event.clientY - bounds.top) * size.height / bounds.height)) }; }
  function pointerDown(event: PointerEvent<HTMLCanvasElement>) { if (phase !== "ready" || !encoded || !size.width) return; if (mode === "box" && promptCapabilities.boundingBox) { dragStart.current = coordinates(event); event.currentTarget.setPointerCapture(event.pointerId); } }
  function pointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (phase !== "ready" || !encoded || !size.width) return; const p = coordinates(event);
    if (mode === "box" && promptCapabilities.boundingBox && dragStart.current) { const s = dragStart.current; dragStart.current = null; const b = { x1: Math.min(s.x, p.x), y1: Math.min(s.y, p.y), x2: Math.max(s.x, p.x), y2: Math.max(s.y, p.y) }; if (b.x2 - b.x1 > 4 && b.y2 - b.y1 > 4) decode(points, b); return; }
    if (mode !== "box" && ((mode === "positive" && promptCapabilities.positivePoint) || (mode === "negative" && promptCapabilities.negativePoint))) decode([...points, { ...p, label: mode === "negative" || event.button === 2 ? 0 : 1 }], box);
  }
  function clearPrompts() { setPoints([]); setBox(null); setMask(null); setScore(null); setStatus("Prompts cleared."); }
  async function saveCandidate() {
    if (!mask || mask.length !== size.width * size.height) return;
    setBusy(true); setError("");
    try {
      const prompts: ModelPrompt[] = [...points.map(p => ({ type: "point" as const, x: p.x, y: p.y, label: p.label ? "foreground" as const : "background" as const })), ...(box ? [{ type: "box" as const, x: box.x1, y: box.y1, width: box.x2 - box.x1, height: box.y2 - box.y1 }] : [])];
      const candidate: PredictionCandidate = { id: crypto.randomUUID(), projectId, imageId: image.id, modelId: activeModel.id, modelName: activeModel.name, modelVersion: activeModel.version, runtime: backend === "webgpu" ? "browser-webgpu" : "browser-wasm", prediction: { id: crypto.randomUUID(), task: "promptable-segmentation", mask: { width: size.width, height: size.height, data: mask.slice() }, score: score ?? undefined, metadata: { backend: backend ?? "unknown", inference: "onnx-runtime-web" } }, prompts, status: "pending", createdAt: Date.now() };
      await savePredictionCandidate(candidate); await refresh(); setStatus("Saved as a pending review candidate.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save the prediction."); }
    finally { setBusy(false); }
  }
  async function review(candidate: PredictionCandidate, status: "accepted" | "rejected") {
    setBusy(true); setError("");
    try {
      const annotationIds = status === "accepted" ? [await onAccept(candidate)] : [];
      await updatePredictionCandidateReview(candidate.id, projectId, status, annotationIds);
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the review decision."); }
    finally { setBusy(false); }
  }

  return <>
    {embedded && open && imageUrl && <img ref={imageRef} src={imageUrl} alt="" onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} style={{ display: "none" }} />}
    {embedded && open && !isSam3Selected && <canvas ref={canvasRef} onPointerDown={pointerDown} onPointerUp={pointerUp} onPointerCancel={pointerUp} onContextMenu={e => e.preventDefault()} className="sam2-shared-canvas" style={{ pointerEvents: phase === "ready" && encoded && promptEnabled ? "auto" : "none" }} aria-label={`${activeModel.name} prompt layer`} />}
    {!embedded && <div className="sam2-review-entry"><button className="studio-tool-button" onClick={() => setOpen(v => !v)} aria-expanded={open}>✦ {open ? "Close AI assist" : "AI assist · SAM 2.1"}</button></div>}
    {open && <section ref={panelRef} role={embedded ? "region" : "dialog"} aria-label={`${isYolo11Selected ? "YOLO11 Seg" : isYoloSelected ? "YOLO26 Seg" : activeModel.name} assisted annotation`} className={embedded ? "sam2-floating-toolkit" : undefined} style={{ ...panel, margin: embedded ? 0 : "10px 0", display: "grid", gap: 12, minWidth: 0, overflowY: embedded && !isSam3Selected ? "hidden" : "auto", ...(embedded ? { transform: `translate(${panelOffset.x}px, ${panelOffset.y}px)` } : {}) }}>
      <header className={embedded ? "sam2-toolkit-header" : undefined} onPointerDown={embedded ? event => { if ((event.target as HTMLElement).closest("button")) return; event.currentTarget.setPointerCapture(event.pointerId); panelDragStart.current = { x: event.clientX, y: event.clientY, originX: panelOffset.x, originY: panelOffset.y }; } : undefined} onPointerMove={embedded ? event => { const start = panelDragStart.current; if (!start) return; const panelElement = panelRef.current; if (!panelElement) return; const parent = panelElement.parentElement; if (!parent) return; const maxX = Math.max(0, parent.clientWidth - panelElement.offsetLeft - panelElement.offsetWidth); const maxY = Math.max(0, parent.clientHeight - panelElement.offsetTop - panelElement.offsetHeight); setPanelOffset({ x: Math.min(maxX, Math.max(-panelElement.offsetLeft, start.originX + event.clientX - start.x)), y: Math.min(maxY, Math.max(-panelElement.offsetTop, start.originY + event.clientY - start.y)) }); } : undefined} onPointerUp={embedded ? () => { panelDragStart.current = null; } : undefined} onPointerCancel={embedded ? () => { panelDragStart.current = null; } : undefined} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div className="sam2-toolkit-brand"><div><strong>AI ASSIST <span>· {isSam3Selected ? "SAM 3" : isYoloSelected ? "YOLO26 Seg" : activeModel.name}</span></strong><small>Single-image segmentation workspace</small></div></div>
        <div className="sam2-toolkit-head-actions">
          {embedded && !isSam3Selected && <button className="sam2-toolkit-help" type="button" onClick={() => setHelpOpen(true)} aria-label="How to use AI Assist" title="How to use AI Assist"><CircleHelp size={16} /></button>}
          <button className="sam2-toolkit-close" onClick={() => setOpen(false)} aria-label="Close AI Assist"><X size={16} /></button>
        </div>
      </header>
      {embedded && helpOpen && <div className="sam2-help-overlay" role="dialog" aria-modal="true" aria-labelledby="sam2-help-title">
        <div className="sam2-help-panel">
          <div className="sam2-help-heading">
            <div><span className="sam2-toolkit-kicker">QUICK GUIDE</span><h2 id="sam2-help-title">Using AI Assist</h2></div>
            <button type="button" className="sam2-toolkit-close" onClick={() => setHelpOpen(false)} aria-label="Close guide"><X size={16} /></button>
          </div>
          <p className="sam2-help-intro">Guide SAM 2.1 with prompts, then refine the accepted mask with the canvas tools.</p>
          <p className="sam2-help-step"><span>Step 01</span><strong>Prepare the image</strong> Open AI Assist and wait until Model Status shows READY. The image is encoded automatically before prompts can be used.</p>

          <div className="sam2-help-step"><span>Step 02</span>
            <strong>Guide the model with prompts</strong>
            <ul>
                <li><b>Positive Point:</b> choose it, then click inside the object to include that region. Add points on separate parts if needed.</li>
                <li><b>Negative Point:</b> choose it, then click on background or unwanted areas to exclude them.</li>
                <li><b>Bounding Box:</b> choose it, then click and drag a rectangle around the object.</li>
              </ul>
              Combine positive and negative points to clarify the object boundary. Use Clear Prompts to start over.
          </div>

          <p className="sam2-help-step"><span>Step 03</span><strong>Save and accept a suggestion</strong> When the mask preview looks right, select Save Suggestion. In Saved Suggestions, choose Accept to add it to the image as smoothed vector polygons. Reject discards a suggestion from review.</p>

          <div className="sam2-help-step">
            <span>Step 04</span>
            <strong>Refine it with the outside toolbar</strong>
            <ul>
                <li><b>Select:</b> choose the accepted mask on the canvas before editing it.</li>
                <li><b>Brush:</b> paint onto the selected mask to add or restore mask area.</li>
                <li><b>Eraser:</b> remove mask area where the model included unwanted pixels.</li>
                <li><b>Brush Size:</b> adjust the slider in the canvas toolbar. Use a smaller size for edges and details, and a larger size for broad corrections.</li>
            </ul>
            Switch back to Select when you are finished refining the mask.            
          </div>

          <div className="sam2-help-note">Tip: start with one clear positive point, add a negative point only where the mask spills into the background, and use a bounding box when the object is difficult to isolate.</div>
          <button type="button" className="sam2-help-done" onClick={() => setHelpOpen(false)}>Got it</button>
        </div>
      </div>}
      {!embedded && <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
        <button style={button} onClick={loadModel} disabled={phase === "loading" || phase === "encoding"}>Load model</button>
        <button style={button} onClick={() => void encode()} disabled={phase !== "ready" || !imageUrl || !!mask}>Encode image</button>
        <button style={button} onClick={clearPrompts} disabled={phase === "decoding" || (!points.length && !box && !mask)}>Clear prompts</button>
        <button style={{ ...button, borderColor: "#8d5b4a" }} onClick={() => void saveCandidate()} disabled={!mask || busy}>Save suggestion</button>
      </div>}
      {!embedded && <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 190px", gap: 12, alignItems: "start" }}>
        <div style={{ position: "relative", background: "#111419", borderRadius: 5, overflow: "hidden", lineHeight: 0, minHeight: 120 }}>
          {imageUrl && <><img ref={imageRef} src={imageUrl} alt={image.name} onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} style={{ display: "block", width: "100%", height: "auto" }} /><canvas ref={canvasRef} onPointerDown={pointerDown} onPointerUp={pointerUp} onContextMenu={e => e.preventDefault()} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", cursor: phase === "ready" ? "crosshair" : "default" }} /></>}
        </div>
        <aside style={{ display: "grid", gap: 7 }}>
          {(["positive", "negative", "box"] as const).map(item => <button key={item} style={{ ...button, borderColor: mode === item ? "#ff7048" : "#3b414a", color: mode === item ? "#ffd1c2" : "#a8adb5" }} onClick={() => setMode(item)}>{item === "positive" ? "+ Foreground" : item === "negative" ? "− Background" : "Box prompt"}</button>)}
          <div role="status" style={{ fontSize: 10, lineHeight: 1.5, color: "#b8bec6" }}>{status}</div>
          {phase === "loading" && <div style={{ height: 4, background: "#343941", borderRadius: 4, overflow: "hidden" }}><div style={{ height: "100%", width: progress + "%", background: "#ff7048" }} /></div>}
          <div style={{ fontSize: 10, color: "#9299a3" }}>Backend: {backend?.toUpperCase() ?? "not loaded"}<br />Mask score: {score === null ? "—" : score.toFixed(3)}<br />Image: {size.width ? size.width + " × " + size.height : "loading"}</div>
        </aside>
      </div>}
      {embedded && <>
        <div className="sam2-model-picker" aria-label="AI Assist model selection">
          <div className="sam2-section-heading">
            <label className="sam2-toolkit-kicker" htmlFor="sam2-model-select">SEGMENTATION MODEL</label>
            <span className="sam2-section-meta">{registeredInteractiveModels.length + 4} AVAILABLE</span>
          </div>
          <select id="sam2-model-select" className="sam2-model-select" value={selectedModelId} onChange={event => { const nextProvider = getInteractiveModelProvider(event.target.value); const capabilities = nextProvider?.descriptor.capabilities; setSelectedModelId(event.target.value); setMode(capabilities?.positivePoint ? "positive" : capabilities?.negativePoint ? "negative" : "box"); setPoints([]); setBox(null); setMask(null); setScore(null); setEncoded(false); setPhase("idle"); modelInitRequested.current = false; }} aria-describedby="sam2-model-availability">
            {registeredInteractiveModels.map(model => <option key={model.descriptor.id} value={model.descriptor.id}>{model.descriptor.name} · Active</option>)}
            <option value="sam3">SAM 3 · Text prompt · Experimental</option>
            <option value="yolo-seg">YOLO26 Seg · AGPL-3.0 · Experimental</option>
            <option value="yoloe-26n-seg">YOLOE-26n-seg · AGPL-3.0 · Static text profile</option>
            <option value="yolo11n-seg">YOLO11n-seg · AGPL-3.0 · Experimental</option>
          </select>
          <p id="sam2-model-availability" className="sam2-model-availability">{isSam3Selected ? "SAM 3 open-vocabulary text-prompt instance segmentation. Runs in the browser with WebGPU; large model files are cached when browser storage permits, and model sessions are reused while this page remains open." : isYoloESelected ? "YOLOE-26n-seg open-vocabulary instance segmentation using a hosted ONNX checkpoint with a fixed 80-class text prompt profile. Changing the vocabulary requires exporting a new profile. Each instance mask follows the existing vector annotation workflow." : isYolo11Selected ? "YOLO11n-seg instance segmentation using a hosted ONNX checkpoint. Raw model outputs are decoded in the browser and each instance mask follows the existing vector annotation workflow." : isYoloSelected ? "YOLO26 instance segmentation using the hosted ONNX checkpoint. Each instance mask follows the existing vector annotation workflow." : activeModel.description + " Additional models appear here only after their adapters, per-instance masks, and vector acceptance are validated."}</p>
        </div>
        {isSam3Selected ? <Sam3AnnotationReview key="sam3" image={image} projectId={projectId} onAccept={onAccept} classColor={classColor} open={open} embedded canvasRect={canvasRect} viewport={viewport} /> : isYoloSelected ? <YoloAnnotationReview key="yolo26n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded /> : isYolo11Selected ? <YoloAnnotationReview key="yolo11n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded modelId="yolo11n-seg" /> : isYoloESelected ? <YoloAnnotationReview key="yoloe-26n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded modelId="yoloe-26n-seg" /> : <>
        <div className="sam2-model-status">
          <div className="sam2-section-heading">
            <span className="sam2-toolkit-kicker">MODEL STATUS</span>
            <span className={`sam2-section-meta sam2-phase-${phase}`}>{phase === "loading" ? "LOADING" : phase === "encoding" ? "PREPARING" : phase === "decoding" ? "RUNNING" : phase === "error" ? "ERROR" : phase === "ready" ? "READY" : "IDLE"}{backend ? ` · ${backend.toUpperCase()}` : ""}</span>
          </div>
          <div className="sam2-toolkit-runtime" role="status">
            <span>{status}</span>
            <span className="sam2-toolkit-runtime-meta">Encoding {encodingMs === null ? "—" : `${encodingMs.toFixed(0)} ms`} · Inference {inferenceMs === null ? "—" : `${inferenceMs.toFixed(0)} ms`} · Score {score === null ? "—" : score.toFixed(3)}</span>
            {phase === "error" && <button type="button" onClick={loadModel}>Retry model setup</button>}
          </div>
          {(phase === "loading" || phase === "encoding") && <div className="sam2-toolkit-progress" role="progressbar" aria-label={phase === "loading" ? "Loading AI model" : "Preparing image"}><span style={{ width: phase === "loading" ? progress + "%" : "65%" }} /></div>}
        </div>
        <div className="sam2-toolkit-section sam2-prompt-section">
          <div className="sam2-section-heading">
            <span className="sam2-toolkit-kicker">PROMPT</span>
            <span className="sam2-section-meta">{points.length} point{points.length === 1 ? "" : "s"}{box ? " · box set" : ""}</span>
          </div>
          <div className="sam2-prompt-modes">
            {availablePromptModes.map(item => <button key={item} className={`sam2-prompt-control ${item === "box" ? "sam2-prompt-control-box " : ""}${mode === item ? "active" : ""}`} onClick={() => setMode(item)} disabled={phase === "decoding"}>
              {item === "positive" ? <CirclePlus size={14} /> : item === "negative" ? <CircleMinus size={14} /> : <Scan size={14} />}
              {item === "negative" ? <strong>Negative Point</strong> : <span>{item === "positive" ? "Positive Point" : "Bounding Box"}</span>}
            </button>)}
          </div>
          <button className="sam2-prompt-control sam2-clear-prompts" onClick={clearPrompts} disabled={!points.length && !box && !mask}>
            <RotateCcw size={14} /><span>Clear Prompts</span>
          </button>
          <div className="sam2-prompt-guidance" role="status">
            {mode === "positive" ? "Click on the object you want to segment. Add positive points to include areas in the mask." : mode === "negative" ? "Click on an unwanted area to exclude it from the mask." : "Draw a rectangle around the object you want to segment."}
          </div>
        </div>
        <div className="sam2-toolkit-actions">
          <button className="primary" onClick={() => void saveCandidate()} disabled={!mask || busy}><Save size={13} /> {busy ? "Saving…" : "Save suggestion"}</button>
        </div>
        <div className="sam2-toolkit-hint">{promptCapabilities.positivePoint || promptCapabilities.negativePoint ? "Click to add a supported point prompt. " : ""}{promptCapabilities.boundingBox ? "Switch to Bounding Box and drag to define an object region. " : ""}The mask preview tracks canvas zoom and pan.</div>
      </>}
      </>}
      {!isBatchModelSelected && !isSam3Selected && <>
      <div className="sam2-suggestions-section">
        <div className="sam2-section-heading"><strong>SAVED SUGGESTIONS</strong><span className="sam2-section-meta">{candidates.length} saved</span></div>
        <div className="sam2-suggestions-list">{candidates.length === 0 ? <span style={{ fontSize: 10, color: "#858c96" }}>No suggestions saved for this image yet.</span> : candidates.map(candidate => <div key={candidate.id} className="sam2-suggestion-row">
          <div className="sam2-suggestion-info"><strong>{candidate.modelName}</strong><div>{new Date(candidate.createdAt).toLocaleString()} · {candidate.prediction.score === undefined ? "score unavailable" : "score " + candidate.prediction.score.toFixed(3)} · {candidate.status}</div></div>
          {candidate.status === "pending" ? <div style={{ display: "flex", gap: 5 }}><button style={button} disabled={busy} onClick={() => void review(candidate, "accepted")}>Accept</button><button style={button} disabled={busy} onClick={() => void review(candidate, "rejected")}>Reject</button></div> : <span className={"sam2-suggestion-status " + candidate.status}>{candidate.status}</span>}
        </div>)}</div>
      </div>
      <p style={{ fontSize: 10, color: "#818894", lineHeight: 1.5, margin: 0 }}>Accept creates smoothed vector polygons using the currently active class. A raster source is retained as an editing buffer for Brush/Eraser refinement, and vector contours are regenerated after each stroke. SAM 2.1 model files are fetched by the browser from the configured upstream repository.</p>
      {!embedded && error && <div role="alert" style={{ fontSize: 10, color: "#f09b8e", background: "#2b2020", border: "1px solid #69413b", borderRadius: 5, padding: "8px 10px" }}>{error}</div>}
      </>}
    </section>}
  </>;
}
