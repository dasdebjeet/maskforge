import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CircleMinus, CirclePlus, Scan, X, RotateCcw, CircleHelp, Check, Ban } from "lucide-react";
import { getOriginalImage } from "../../storage/database";
import type { ImportedImage } from "../datasets/types";
import type { ModelPrompt, PredictionCandidate } from "./modelTypes";
import { maskToSvgPath } from "./maskToSvgPath";
import { sam21InteractiveProvider, type Sam21WorkerReply } from "./sam21Adapter";
import { YoloAnnotationReview } from "./YoloAnnotationReview";
import { Sam3AnnotationReview } from "./Sam3AnnotationReview";
import { getInteractiveModelProvider, listInteractiveModelProviders, registerInteractiveModelProvider } from "./modelRegistry";
import { CustomDropdown } from "../../components/CustomDropdown";
import { logAiAssist } from "./aiAssistLogger";
import { AiAssistDiagnostics } from "./AiAssistDiagnostics";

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
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const modelInitRequested = useRef(false);
  const lastLoggedProgress = useRef(0);
  useEffect(() => { onPreparationStateChange?.(phase === "loading" || phase === "encoding"); }, [phase, onPreparationStateChange]);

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
          if (reply.type === "progress") { const nextProgress = reply.totalBytes ? Math.round((reply.bytes ?? 0) / reply.totalBytes * 100) : 0; if (nextProgress >= lastLoggedProgress.current + 25 || nextProgress === 100) { lastLoggedProgress.current = nextProgress; logAiAssist(activeModel.name, "model-load-progress", { progressPercent: nextProgress, message: reply.message }, "debug"); } setProgress(nextProgress); setStatus(reply.message ?? "Loading model…"); }
          else if (reply.type === "ready") { logAiAssist(activeModel.name, "runtime-ready", { backend: reply.backend ?? "unknown" }); setBackend(reply.backend ?? null); setPhase("ready"); setProgress(100); setError(""); setStatus("Model initialized on " + (reply.backend ?? "unknown").toUpperCase() + ". Preparing image embedding…"); }
          else if (reply.type === "encoded") { logAiAssist(activeModel.name, "image-encoded", { encodingMs: reply.encoderMs ?? null }); setEncodingMs(reply.encoderMs ?? null); setEncoded(true); setPhase("ready"); setError(""); setStatus("Image encoded successfully. " + activeModel.name + " is ready for prompts."); }
          else if (reply.type === "mask") { logAiAssist(activeModel.name, "mask-generated", { inferenceMs: reply.inferenceMs ?? null, score: reply.score ?? null }); setMask(reply.mask ?? null); setInferenceMs(reply.inferenceMs ?? null); setScore(reply.score ?? null); setPhase("ready"); setError(""); setStatus("Mask generated successfully. Review it on the canvas, then accept or reject the mask."); }
          else if (reply.type === "error") { const isPromptError = reply.stage === "decode"; logAiAssist(activeModel.name, "worker-error", { stage: reply.stage ?? "unknown", message: reply.message }, "error"); setError(reply.message ?? activeModel.name + " inference failed."); setPhase(isPromptError ? "ready" : "error"); setStatus(isPromptError ? "Prompt inference failed. Adjust the prompt and try again." : "Model setup failed. Retry initialization."); }
        },
        onError: message => { logAiAssist(activeModel.name, "worker-crashed", { message }, "error"); setError(message || "The model worker stopped unexpectedly."); setPhase("error"); setStatus("The model worker stopped. Retry model initialization."); setEncoded(false); },
      });
      adapterRef.current = adapter;
      setPhase("idle"); setEncoded(false); setError(""); setStatus("Image ready. AI Assist will prepare " + activeModel.name + " when opened.");
    }).catch(reason => { logAiAssist(activeModel.name, "image-load-failed", { imageId: image.id, error: reason }, "error"); setError(reason instanceof Error ? reason.message : "Could not load the original image."); });
    return () => { cancelled = true; adapter?.dispose(); adapterRef.current = null; modelInitRequested.current = false; if (url) URL.revokeObjectURL(url); setImageUrl(""); setPhase("idle"); setEncoded(false); setMask(null); };
  }, [image.id, selectedModelId, isBatchModelSelected, isSam3Selected]);

  useEffect(() => {
    if (isBatchModelSelected || isSam3Selected || !open || !imageUrl || !adapterRef.current || modelInitRequested.current || phase !== "idle") return;
    modelInitRequested.current = true; lastLoggedProgress.current = 0; logAiAssist(activeModel.name, "initialize-start", { imageId: image.id }); setError(""); setPhase("loading"); setProgress(0); setStatus("Loading " + activeModel.name + " in the background…"); adapterRef.current?.initialize();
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
      const path = new Path2D(maskToSvgPath(mask, size.width, size.height));
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = classColor;
      ctx.strokeStyle = classColor;
      ctx.lineWidth = Math.max(2, 2 / canvasRect.scale);
      ctx.fill(path);
      ctx.globalAlpha = 1;
      ctx.stroke(path);
    }
    ctx.lineWidth = Math.max(2, 2 / canvasRect.scale); ctx.strokeStyle = classColor;
    if (box) ctx.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
    points.forEach(p => { ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(5, 5 / canvasRect.scale), 0, Math.PI * 2); ctx.fillStyle = classColor; ctx.fill(); ctx.strokeStyle = p.label ? "#17191d" : "#ffffff"; ctx.stroke(); });
  }, [mask, points, box, size, embedded, open, canvasRect, viewport, classColor]);

  function loadModel() { lastLoggedProgress.current = 0; logAiAssist(activeModel.name, "initialize-retry", { imageId: image.id }); modelInitRequested.current = true; setError(""); setEncoded(false); setMask(null); setScore(null); setEncodingMs(null); setInferenceMs(null); setPhase("loading"); setProgress(0); setStatus("Retrying " + activeModel.name + " initialization…"); adapterRef.current?.initialize(); }
  async function encode() {
    const image = imageRef.current; if (!image || !image.complete || !image.naturalWidth) return;
    logAiAssist(activeModel.name, "image-encoding-start", { width: size.width, height: size.height }, "debug"); setPhase("encoding"); setEncodingMs(null); setInferenceMs(null); setScore(null); setStatus("Computing image embedding…");
    try { const bitmap = await createImageBitmap(image); adapterRef.current?.encode(bitmap); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not encode the image."); setPhase("error"); }
  }
  function decode(nextPoints: PromptPoint[], nextBox: PromptBox | null) { logAiAssist(activeModel.name, "prompt-inference-start", { pointCount: nextPoints.length, positivePoints: nextPoints.filter(point => point.label === 1).length, negativePoints: nextPoints.filter(point => point.label === 0).length, hasBox: Boolean(nextBox) }, "debug"); setPoints(nextPoints); setBox(nextBox); setMask(null); setInferenceMs(null); setScore(null); setError(""); setPhase("decoding"); setStatus("Running " + activeModel.name + " prompt decoder…"); adapterRef.current?.decode(nextPoints, nextBox, size.width, size.height); }
  function coordinates(event: PointerEvent<HTMLCanvasElement>) { const bounds = event.currentTarget.getBoundingClientRect(); if (embedded && canvasRect) return { x: Math.max(0, Math.min(size.width, (event.clientX - bounds.left - canvasRect.x) / canvasRect.scale)), y: Math.max(0, Math.min(size.height, (event.clientY - bounds.top - canvasRect.y) / canvasRect.scale)) }; return { x: Math.max(0, Math.min(size.width, (event.clientX - bounds.left) * size.width / bounds.width)), y: Math.max(0, Math.min(size.height, (event.clientY - bounds.top) * size.height / bounds.height)) }; }
  function pointerDown(event: PointerEvent<HTMLCanvasElement>) { if (phase !== "ready" || !encoded || !size.width) return; if (mode === "box" && promptCapabilities.boundingBox) { dragStart.current = coordinates(event); event.currentTarget.setPointerCapture(event.pointerId); } }
  function pointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (phase !== "ready" || !encoded || !size.width) return; const p = coordinates(event);
    if (mode === "box" && promptCapabilities.boundingBox && dragStart.current) { const s = dragStart.current; dragStart.current = null; const b = { x1: Math.min(s.x, p.x), y1: Math.min(s.y, p.y), x2: Math.max(s.x, p.x), y2: Math.max(s.y, p.y) }; if (b.x2 - b.x1 > 4 && b.y2 - b.y1 > 4) decode(points, b); return; }
    if (mode !== "box" && ((mode === "positive" && promptCapabilities.positivePoint) || (mode === "negative" && promptCapabilities.negativePoint))) decode([...points, { ...p, label: mode === "negative" || event.button === 2 ? 0 : 1 }], box);
  }
  function clearPrompts() { logAiAssist(activeModel.name, "prompts-cleared", { pointCount: points.length, hasBox: Boolean(box) }, "debug"); setPoints([]); setBox(null); setMask(null); setScore(null); setStatus("Prompts cleared."); }
  async function reviewCurrentMask(decision: "accepted" | "rejected") {
    if (!mask || mask.length !== size.width * size.height) return;
    if (decision === "rejected") { logAiAssist(activeModel.name, "mask-rejected", { score }); setMask(null); setScore(null); setStatus("Mask rejected."); return; }
    setBusy(true); setError("");
    try {
      const prompts: ModelPrompt[] = [...points.map(p => ({ type: "point" as const, x: p.x, y: p.y, label: p.label ? "foreground" as const : "background" as const })), ...(box ? [{ type: "box" as const, x: box.x1, y: box.y1, width: box.x2 - box.x1, height: box.y2 - box.y1 }] : [])];
      const candidate: PredictionCandidate = { id: crypto.randomUUID(), projectId, imageId: image.id, modelId: activeModel.id, modelName: activeModel.name, modelVersion: activeModel.version, runtime: backend === "webgpu" ? "browser-webgpu" : "browser-wasm", prediction: { id: crypto.randomUUID(), task: "promptable-segmentation", mask: { width: size.width, height: size.height, data: mask.slice() }, score: score ?? undefined, metadata: { backend: backend ?? "unknown", inference: "onnx-runtime-web" } }, prompts, status: "pending", createdAt: Date.now() };
      await onAccept(candidate);
      logAiAssist(activeModel.name, "mask-accepted", { score, inferenceMs, backend });
      setMask(null); setScore(null); setStatus("Mask accepted and added to annotations.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not accept the mask."); }
    finally { setBusy(false); }
  }

  return <>
    {embedded && open && imageUrl && <img ref={imageRef} src={imageUrl} alt="" onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} style={{ display: "none" }} />}
    {embedded && open && !isSam3Selected && <canvas ref={canvasRef} onPointerDown={pointerDown} onPointerUp={pointerUp} onPointerCancel={pointerUp} onContextMenu={e => e.preventDefault()} className="ai-shared-canvas" style={{ pointerEvents: phase === "ready" && encoded && promptEnabled ? "auto" : "none" }} aria-label={`${activeModel.name} prompt layer`} />}
    {!embedded && <div className="ai-review-entry"><button className="studio-tool-button" onClick={() => setOpen(v => !v)} aria-expanded={open}>✦ {open ? "Close AI assist" : "AI assist · SAM 2.1"}</button></div>}
    {open && <section ref={panelRef} role={embedded ? "region" : "dialog"} aria-label={`${isYolo11Selected ? "YOLO11 Seg" : isYoloSelected ? "YOLO26 Seg" : activeModel.name} assisted annotation`} className={embedded ? "ai-floating-toolkit" : undefined} style={{ ...panel, margin: embedded ? 0 : "10px 0", display: "grid", gap: 12, minWidth: 0, overflowY: "auto", ...(embedded ? { transform: `translate(${panelOffset.x}px, ${panelOffset.y}px)` } : {}) }}>
      <div className={embedded ? "ai-toolkit-fixed" : undefined}><header className={embedded ? "ai-toolkit-header" : undefined} onPointerDown={embedded ? event => { if ((event.target as HTMLElement).closest("button")) return; event.currentTarget.setPointerCapture(event.pointerId); panelDragStart.current = { x: event.clientX, y: event.clientY, originX: panelOffset.x, originY: panelOffset.y }; } : undefined} onPointerMove={embedded ? event => { const start = panelDragStart.current; if (!start) return; const panelElement = panelRef.current; if (!panelElement) return; const parent = panelElement.parentElement; if (!parent) return; const maxX = Math.max(0, parent.clientWidth - panelElement.offsetLeft - panelElement.offsetWidth); const maxY = Math.max(0, parent.clientHeight - panelElement.offsetTop - panelElement.offsetHeight); setPanelOffset({ x: Math.min(maxX, Math.max(-panelElement.offsetLeft, start.originX + event.clientX - start.x)), y: Math.min(maxY, Math.max(-panelElement.offsetTop, start.originY + event.clientY - start.y)) }); } : undefined} onPointerUp={embedded ? () => { panelDragStart.current = null; } : undefined} onPointerCancel={embedded ? () => { panelDragStart.current = null; } : undefined} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div className="ai-toolkit-brand"><div><strong>AI ASSIST</strong><small>Single-image segmentation · Local inference</small></div></div>
        <div className="ai-toolkit-head-actions">
          {embedded && <button className="ai-toolkit-help" type="button" onClick={() => setHelpOpen(true)} aria-label="How to use AI Assist" title="How to use AI Assist"><CircleHelp size={16} /></button>}
          <button className="ai-toolkit-close" onClick={() => setOpen(false)} aria-label="Close AI Assist"><X size={16} /></button>
        </div>
              {embedded && <div className="ai-model-selector" aria-label="AI Assist model selection">
          <span className="ai-model-selector-label">MODEL</span>
          <CustomDropdown className="ai-model-dropdown" ariaLabel="Segmentation model" value={selectedModelId}
            options={[
              ...registeredInteractiveModels.map(model => ({ value: model.descriptor.id, label: model.descriptor.name + " · Point / Box Prompt · Instance Segmentation" })),
              { value: "sam3", label: "SAM 3 · Text Prompt · Instance Segmentation" },
              { value: "yolo-seg", label: "YOLO26n-seg · Object Prompt · Instance Segmentation" },
              { value: "yoloe-26n-seg", label: "YOLOE-26n-seg · Text Prompt · Instance Segmentation" },
              { value: "yolo11n-seg", label: "YOLO11n-seg · Object Prompt · Instance Segmentation" },
            ]}
            onChange={value => {
              const nextProvider = getInteractiveModelProvider(value);
              const capabilities = nextProvider?.descriptor.capabilities;
              logAiAssist(nextProvider?.descriptor.name ?? value, "model-selected", { previousModelId: selectedModelId, modelId: value });
              setSelectedModelId(value);
              setMode(capabilities?.positivePoint ? "positive" : capabilities?.negativePoint ? "negative" : "box");
              setPoints([]); setBox(null); setMask(null); setScore(null); setEncoded(false); setPhase("idle"); modelInitRequested.current = false;
            }}
          />
        </div>}
      </header>
      {embedded && helpOpen && <div className="ai-help-overlay" role="dialog" aria-modal="true" aria-labelledby="ai-help-title">
        <div className="ai-help-panel">
          <div className="ai-help-heading">
            <div><span className="ai-toolkit-kicker">QUICK GUIDE</span><h2 id="ai-help-title">Using AI Assist</h2></div>
            <button type="button" className="ai-toolkit-close" onClick={() => setHelpOpen(false)} aria-label="Close guide"><X size={16} /></button>
          </div>
          <p className="ai-help-intro">Choose a model, prepare the image, generate masks, accept or reject them, then refine accepted annotations.</p>
          <p className="ai-help-step"><span>Step 01</span><strong>Prepare the image</strong> Open AI Assist and wait until Model Status shows READY. The selected model prepares the image or loads its inference runtime automatically.</p>

          <p className="ai-help-step"><span>Step 02</span><strong>Generate a mask</strong>{isSam3Selected ? "Enter a text description such as person, dog, or car, then run segmentation and inspect the returned instance candidates." : isBatchModelSelected ? "Choose supported object classes, adjust the confidence threshold, and run segmentation to generate instance proposals." : "Use positive points, negative points, or a bounding box to guide the model toward the object you want to segment."}</p>

          <p className="ai-help-step"><span>Step 03</span><strong>Accept or reject</strong> Review the mask preview, then accept it directly into the annotation workflow or reject it. There is no separate save step.</p>

          <div className="ai-help-step">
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

          <div className="ai-help-note">Tip: start with one clear positive point, add a negative point only where the mask spills into the background, and use a bounding box when the object is difficult to isolate.</div>
          <button type="button" className="ai-help-done" onClick={() => setHelpOpen(false)}>Got it</button>
        </div>
      </div>}
      {!embedded && <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
        <button style={button} onClick={loadModel} disabled={phase === "loading" || phase === "encoding"}>Load model</button>
        <button style={button} onClick={() => void encode()} disabled={phase !== "ready" || !imageUrl || !!mask}>Encode image</button>
        <button style={button} onClick={clearPrompts} disabled={phase === "decoding" || (!points.length && !box && !mask)}>Clear prompts</button>
        <button style={{ ...button, borderColor: "#8d5b4a" }} onClick={() => void reviewCurrentMask("accepted")} disabled={!mask || busy}>Accept mask</button><button style={button} onClick={() => void reviewCurrentMask("rejected")} disabled={!mask || busy}>Reject</button>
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
      
      </div>
      {embedded && <div className="ai-toolkit-scroll">
        {isSam3Selected ? <Sam3AnnotationReview key="sam3" image={image} projectId={projectId} onAccept={onAccept} classColor={classColor} open={open} embedded canvasRect={canvasRect} viewport={viewport} /> : isYoloSelected ? <YoloAnnotationReview key="yolo26n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded canvasRect={canvasRect} viewport={viewport} /> : isYolo11Selected ? <YoloAnnotationReview key="yolo11n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded modelId="yolo11n-seg" canvasRect={canvasRect} viewport={viewport} /> : isYoloESelected ? <YoloAnnotationReview key="yoloe-26n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded modelId="yoloe-26n-seg" canvasRect={canvasRect} viewport={viewport} /> : <>
        <div className="ai-model-status">
          <div className="ai-section-heading">
            <span className="ai-toolkit-kicker">MODEL STATUS</span>
            <span className={`ai-section-meta ai-phase-${phase}`}>{phase === "loading" ? "LOADING" : phase === "encoding" ? "PREPARING" : phase === "decoding" ? "RUNNING" : phase === "error" ? "ERROR" : phase === "ready" ? "READY" : "IDLE"}{backend ? ` · ${backend.toUpperCase()}` : ""}</span>
          </div>
          <div className="ai-toolkit-runtime" role="status">
            <span>{status}</span>
            <span className="ai-toolkit-runtime-meta">Encoding {encodingMs === null ? "—" : `${encodingMs.toFixed(0)} ms`} · Inference {inferenceMs === null ? "—" : `${inferenceMs.toFixed(0)} ms`} · Score {score === null ? "—" : score.toFixed(3)}</span>
            {phase === "error" && <button type="button" onClick={loadModel}>Retry model setup</button>}
          </div>
          {(phase === "loading" || phase === "encoding") && <div className="ai-toolkit-progress" role="progressbar" aria-label={phase === "loading" ? "Loading AI model" : "Preparing image"}><span style={{ width: phase === "loading" ? progress + "%" : "65%" }} /></div>}
        </div>
        <AiAssistDiagnostics />
        <div className="ai-toolkit-section ai-prompt-section">
          <div className="ai-section-heading">
            <span className="ai-toolkit-kicker">PROMPT</span>
            <span className="ai-section-meta">{points.length} point{points.length === 1 ? "" : "s"}{box ? " · box set" : ""}</span>
          </div>
          <div className="ai-prompt-modes">
            {availablePromptModes.map(item => <button key={item} className={`ai-prompt-control ${item === "box" ? "ai-prompt-control-box " : ""}${mode === item ? "active" : ""}`} onClick={() => setMode(item)} disabled={phase === "decoding"}>
              {item === "positive" ? <CirclePlus size={14} /> : item === "negative" ? <CircleMinus size={14} /> : <Scan size={14} />}
              {item === "negative" ? <strong>Negative Point</strong> : <span>{item === "positive" ? "Positive Point" : "Bounding Box"}</span>}
            </button>)}
          </div>
          <button className="ai-prompt-control ai-clear-prompts" onClick={clearPrompts} disabled={!points.length && !box && !mask}>
            <RotateCcw size={14} /><span>Clear Prompts</span>
          </button>
          <div className="ai-prompt-guidance" role="status">
            {mode === "positive" ? "Click on the object you want to segment. Add positive points to include areas in the mask." : mode === "negative" ? "Click on an unwanted area to exclude it from the mask." : "Draw a rectangle around the object you want to segment."}
          </div>
        </div>
        <section className="ai-review-panel" aria-label="Confidence and detection review">
          <div className="ai-review-heading"><span>CONFIDENCE &amp; DETECTIONS</span><strong>{mask ? "1" : "0"}</strong></div>
          <div className="ai-review-summary"><span>Mask confidence</span><strong>{score === null ? "—" : (score * 100).toFixed(1) + "%"}</strong></div>
          {mask ? <article className="ai-review-candidate">
            <div className="ai-review-candidate-info"><strong>Prompted mask</strong><span>{inferenceMs === null ? "Ready for review" : inferenceMs.toFixed(0) + " ms inference"}</span></div>
            <div className="ai-review-actions">
              <button type="button" className="ai-review-accept" aria-label="Accept mask" title="Accept mask" onClick={() => void reviewCurrentMask("accepted")} disabled={busy}><Check size={15}/></button>
              <button type="button" className="ai-review-reject" aria-label="Reject mask" title="Reject mask" onClick={() => void reviewCurrentMask("rejected")} disabled={busy}><X size={15}/></button>
            </div>
          </article> : <p className="ai-review-empty">No mask to review yet. Add a prompt on the image to generate one.</p>}
        </section>
        {error && <div role="alert" className="ai-model-error">{error}</div>}
        <div className="ai-toolkit-hint">{promptCapabilities.positivePoint || promptCapabilities.negativePoint ? "Click to add a supported point prompt. " : ""}{promptCapabilities.boundingBox ? "Switch to Bounding Box and drag to define an object region. " : ""}The generated mask appears on the image as soon as each prompt finishes. Add positive or negative points, or draw a box, to refine it before accepting or rejecting.</div>
      </>}
      </div>}
    </section>}
  </>;
}
