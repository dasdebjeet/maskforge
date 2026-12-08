import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CircleMinus, CirclePlus, Scan, X, RotateCcw, CircleHelp } from "lucide-react";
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
type PromptHistoryHandlers = { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };
type Props = { image: ImportedImage; projectId: string; onAccept: (candidate: PredictionCandidate, replaceMaskId?: string) => Promise<string>; replaceMaskId?: string | null; classColor?: string; embedded?: boolean; open?: boolean; onClose?: () => void; onPreparationStateChange?: (loading: boolean) => void; onPromptHistoryHandlers?: (handlers: PromptHistoryHandlers | null) => void; onPromptPointAdded?: () => void; canvasRect?: CanvasRect; viewport?: { width: number; height: number }; promptEnabled?: boolean };
type PromptPoint = { x: number; y: number; label: 0 | 1 };
type PromptSnapshot = { points: PromptPoint[]; box: PromptBox | null };
type PromptBox = { x1: number; y1: number; x2: number; y2: number };
type BoxDragHandle = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";
type BoxDrag = { handle: BoxDragHandle; start: { x: number; y: number }; initialBox: PromptBox };
type Phase = "idle" | "loading" | "encoding" | "ready" | "decoding" | "error";

registerInteractiveModelProvider(sam21InteractiveProvider);
const registeredInteractiveModels = listInteractiveModelProviders();
const DEFAULT_INTERACTIVE_MODEL_ID = sam21InteractiveProvider.descriptor.id;
const button: React.CSSProperties = { border: "1px solid #3b414a", borderRadius: 5, padding: "8px 10px", background: "#252a31", color: "#d5d1c9", fontSize: 11, cursor: "pointer" };
const panel: React.CSSProperties = { background: "#1b1f25", border: "1px solid #343941", borderRadius: 7, padding: 14, color: "#e9e5dc" };

export function Sam2AnnotationReview({ image, projectId, onAccept, replaceMaskId = null, classColor = "#ff7048", embedded = false, open: openProp, onClose, onPreparationStateChange, onPromptHistoryHandlers, onPromptPointAdded, canvasRect, viewport, promptEnabled = true }: Props) {
  const [selectedModelId, setSelectedModelId] = useState(DEFAULT_INTERACTIVE_MODEL_ID);
  const activeProvider = getInteractiveModelProvider(selectedModelId) ?? sam21InteractiveProvider;
  const activeModel = activeProvider.descriptor;
  const isYoloSelected = selectedModelId === "yolo-seg";
  const isYolo11Selected = selectedModelId === "yolo11n-seg";
  const isYoloESelected = selectedModelId === "yoloe-26n-seg";
  const isSam3Selected = selectedModelId === "sam3";
  const isBatchModelSelected = isYoloSelected || isYolo11Selected || isYoloESelected;
  const selectedModelLabel = isSam3Selected ? "SAM 3" : isYoloSelected ? "YOLO26n-seg" : isYolo11Selected ? "YOLO11n-seg" : isYoloESelected ? "YOLOE-26n-seg" : activeModel.name;
  const helpGuide = isSam3Selected
    ? {
        mode: "TEXT-PROMPT INSTANCE SEGMENTATION",
        summary: "Find objects by describing them in natural language. One prompt can return several instance masks.",
        steps: [
          ["01", "Prepare SAM 3", "Wait for Model Status to show READY. The model initializes and prepares the current image automatically."],
          ["02", "Describe what to find", "Enter a concise object or concept, such as “person”, “dog” or “red car”, then select Segment. Try a more specific phrase if the results are too broad."],
          ["03", "Inspect each detection", "Hover or focus an Accept / Reject control to preview that candidate’s outline on the canvas. Check its confidence and mask boundary before deciding."],
          ["04", "Review and refine", "Accept useful masks individually or reject unwanted candidates. Accepted masks are added to the annotation workflow, where you can refine them with the canvas tools."]
        ],
        tip: "A prompt can return multiple objects. Review each candidate separately; confidence is a detection score, not a guarantee of boundary quality."
      }
    : isYoloESelected
      ? {
          mode: "CLASS-CONDITIONED TEXT PROMPTS",
          summary: "YOLOE uses a fixed built-in vocabulary. Select supported classes or enter their names to request instance masks.",
          steps: [
            ["01", "Prepare the model", "Wait for Model Status to show READY before running segmentation on the current image."],
            ["02", "Choose supported classes", "Type comma-separated class names or open Browse Model Classes and select from the built-in vocabulary. Arbitrary descriptions are not supported by this profile; check the supported / not supported feedback."],
            ["03", "Set the confidence threshold", "Move the threshold lower to keep more proposals, or higher to keep only stronger predictions. Select Run Segmentation to generate masks."],
            ["04", "Review and refine", "Inspect each detection and its quality advisory, if shown. Accept useful masks or reject unwanted ones, then refine accepted annotations with the canvas tools."]
          ],
          tip: "Use the model’s built-in class names. If a term is marked Not supported, choose a matching supported class instead."
        }
      : isYoloSelected || isYolo11Selected
        ? {
            mode: "OBJECT-CLASS INSTANCE SEGMENTATION",
            summary: "Run the model on the current image to find supported object classes and generate an instance mask for each detection.",
            steps: [
              ["01", "Prepare the model", "Wait for Model Status to show READY. The selected YOLO checkpoint is initialized locally in your browser."],
              ["02", "Set the confidence threshold", "Move the threshold lower to keep more proposals, or higher to reduce weaker detections. The threshold affects which predictions are returned."],
              ["03", "Run segmentation", "Select Run Segmentation and wait for the detections to appear. Inspect the class, confidence and mask preview for each result."],
              ["04", "Review and refine", "Accept useful masks or reject unwanted detections. If a quality advisory appears, inspect the mask carefully before accepting. Refine accepted annotations with the canvas tools."]
            ],
            tip: "A lower threshold can reveal missed objects but may also add false positives. Raise it when results are too noisy."
          }
        : {
            mode: "INTERACTIVE POINT & BOX PROMPTS",
            summary: "Guide the model directly on the image. Each prompt updates the mask preview so you can refine the result before accepting it.",
            steps: [
              ["01", "Prepare the image", "Wait for Model Status to show READY. AI Assist loads the model and computes an image embedding before prompts can be used."],
              ["02", "Guide the target", "Choose Positive Point and click the object to include it. Add Negative Points on unwanted regions, or choose Bounding Box and drag around the target."],
              ["03", "Inspect the live mask", "Review the mask overlay after each prompt. Add or adjust prompts to include missed regions and exclude background spill."],
              ["04", "Accept and refine", "Select Accept Mask to add the result to annotations, or Reject to discard it. Use the canvas tools to refine the accepted mask."]
            ],
            tip: "Start with one clear positive point. Add a negative point only where the mask spills into the background; use a bounding box when the object is difficult to isolate."
          };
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
  const dragPoint = useRef<{ index: number; initialPoints: PromptPoint[] } | null>(null);
  const dragBox = useRef<BoxDrag | null>(null);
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
  const handlePanelDragStart = (event: PointerEvent<HTMLButtonElement>) => {
    if (!embedded || !panelRef.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    panelDragStart.current = { x: event.clientX, y: event.clientY, originX: panelOffset.x, originY: panelOffset.y };
  };
  const handlePanelDragMove = (event: PointerEvent<HTMLButtonElement>) => {
    const start = panelDragStart.current;
    const panelElement = panelRef.current;
    const parent = panelElement?.parentElement;
    if (!start || !panelElement || !parent) return;
    const parentRect = parent.getBoundingClientRect();
    const panelWidth = panelElement.offsetWidth;
    const panelHeight = panelElement.offsetHeight;
    const baseLeft = panelElement.offsetLeft;
    const baseTop = panelElement.offsetTop;
    const minX = 8 - baseLeft;
    const maxX = parent.clientWidth - panelWidth - 8 - baseLeft;
    const minY = 8 - baseTop;
    const maxY = parent.clientHeight - panelHeight - 8 - baseTop;
    let nextX = Math.min(maxX, Math.max(minX, start.originX + event.clientX - start.x));
    let nextY = Math.min(maxY, Math.max(minY, start.originY + event.clientY - start.y));
    const obstacles = Array.from(parent.querySelectorAll<HTMLElement>(".studio-tool-dock, .studio-zoom-controls")).map(element => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left - parentRect.left, top: rect.top - parentRect.top, right: rect.right - parentRect.left, bottom: rect.bottom - parentRect.top };
    });
    const overlaps = (left: number, top: number, obstacle: typeof obstacles[number]) =>
      left < obstacle.right && left + panelWidth > obstacle.left && top < obstacle.bottom && top + panelHeight > obstacle.top;
    for (const obstacle of obstacles) {
      const left = baseLeft + nextX;
      const top = baseTop + nextY;
      if (!overlaps(left, top, obstacle)) continue;
      const alternatives = [
        { left: obstacle.right + 10, top },
        { left: obstacle.left - panelWidth - 10, top },
        { left, top: obstacle.bottom + 10 },
        { left, top: obstacle.top - panelHeight - 10 },
      ].filter(point => point.left >= 8 && point.top >= 8 &&
        point.left + panelWidth <= parent.clientWidth - 8 &&
        point.top + panelHeight <= parent.clientHeight - 8 &&
        !obstacles.some(item => overlaps(point.left, point.top, item)));
      if (alternatives.length) {
        alternatives.sort((a, b) =>
          (a.left - left) ** 2 + (a.top - top) ** 2 - ((b.left - left) ** 2 + (b.top - top) ** 2)
        );
        nextX = alternatives[0].left - baseLeft;
        nextY = alternatives[0].top - baseTop;
      }
    }
    setPanelOffset({ x: nextX, y: nextY });
  };
  const handlePanelDragEnd = () => { panelDragStart.current = null; };


  const [imageUrl, setImageUrl] = useState("");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [phase, setPhase] = useState<Phase>("idle");
  const [encoded, setEncoded] = useState(false);
  const [backend, setBackend] = useState<"webgpu" | "wasm" | null>(null);
  const [progress, setProgress] = useState(0);
  const [childPreparation, setChildPreparation] = useState<{ active: boolean; progress: number | null }>({ active: false, progress: null });
  // The shared header bar tracks model weight/runtime initialization only.
  // Image encoding and segmentation inference are reflected in Model Status,
  // not in the model-download loader.
  const sharedPreparation = isSam3Selected || isBatchModelSelected
    ? childPreparation
    : { active: phase === "loading", progress: phase === "loading" ? progress : null };
  const [status, setStatus] = useState("Open AI Assist to load " + activeModel.name + ".");
  const [error, setError] = useState("");
  const [points, setPoints] = useState<PromptPoint[]>([]);
  const promptUndoRef = useRef<PromptSnapshot[]>([]);
  const promptRedoRef = useRef<PromptSnapshot[]>([]);
  const [box, setBox] = useState<PromptBox | null>(null);
  const [mode, setMode] = useState<"positive" | "negative" | "box">("positive");
  const [mask, setMask] = useState<Uint8Array | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [maskCandidates, setMaskCandidates] = useState<Array<{ mask: Uint8Array; score: number; candidateIndex: number; nonZeroPixels: number }>>([]);
  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [loadingMs, setLoadingMs] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const modelInitRequested = useRef(false);
  const [runtimeGeneration, setRuntimeGeneration] = useState(0);
  const lastLoggedProgress = useRef(0);
  const loadStartedAt = useRef<number | null>(null);
  // The parent preparation signal is reserved for model initialization, never image encoding or inference.
  useEffect(() => { onPreparationStateChange?.(phase === "loading"); }, [phase, onPreparationStateChange]);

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
          if (reply.type === "diagnostic") { const event = reply.event ?? "asset-diagnostic"; const level = ["asset-cache-hit", "asset-part-cache-hit", "asset-download-start", "asset-part-downloaded", "asset-ready", "session-ready", "asset-cache-write-skipped", "asset-cache-unavailable"].includes(event) ? "info" : "debug"; logAiAssist(activeModel.name, event, reply.details ?? {}, level); }
           else if (reply.type === "progress") { const nextProgress = reply.totalBytes ? Math.round((reply.bytes ?? 0) / reply.totalBytes * 100) : 0; if (nextProgress >= lastLoggedProgress.current + 25 || nextProgress === 100) { lastLoggedProgress.current = nextProgress; logAiAssist(activeModel.name, "model-load-progress", { progressPercent: nextProgress, message: reply.message }, "debug"); } setProgress(nextProgress); setStatus(reply.message ?? "Loading model…"); }
          else if (reply.type === "ready") { if (loadStartedAt.current !== null) { setLoadingMs(performance.now() - loadStartedAt.current); loadStartedAt.current = null; } logAiAssist(activeModel.name, "runtime-ready", { backend: reply.backend ?? "unknown" }); setBackend(reply.backend ?? null); setPhase("ready"); setProgress(100); setError(""); setStatus("Model initialized on " + (reply.backend ?? "unknown").toUpperCase() + ". Preparing image embedding…"); }
          else if (reply.type === "encoded") { logAiAssist(activeModel.name, "image-encoded", { encodingMs: reply.encoderMs ?? null }); setEncoded(true); setPhase("ready"); setError(""); setStatus("Image encoded successfully. " + activeModel.name + " is ready for prompts."); }
          else if (reply.type === "mask") { const nextCandidates = reply.masks?.length ? reply.masks : reply.mask ? [{ mask: reply.mask, score: reply.score ?? 0, candidateIndex: reply.candidateIndex ?? 0, nonZeroPixels: reply.nonZeroPixels ?? 0 }] : []; const selected = nextCandidates.find(candidate => candidate.candidateIndex === (reply.candidateIndex ?? 0)) ?? nextCandidates[0]; logAiAssist(activeModel.name, "mask-generated", { inferenceMs: reply.inferenceMs ?? null, score: selected?.score ?? null, candidateCount: nextCandidates.length, usedMaskInput: reply.usedMaskInput ?? false }); setMaskCandidates(nextCandidates); setSelectedCandidateIndex(selected?.candidateIndex ?? 0); setMask(selected?.mask ?? null); setInferenceMs(reply.inferenceMs ?? null); setScore(selected?.score ?? null); setPhase("ready"); setError(""); setStatus(nextCandidates.length > 1 ? `${nextCandidates.length} mask candidates generated. Compare them and select the best result.` : "Mask generated successfully. Review it on the canvas, then accept or reject the mask."); }
          else if (reply.type === "error") { const isPromptError = reply.stage === "decode"; if (isPromptError) adapterRef.current?.resetMaskInput(); logAiAssist(activeModel.name, "worker-error", { stage: reply.stage ?? "unknown", message: reply.message }, "error"); setError(reply.message ?? activeModel.name + " inference failed."); setPhase(isPromptError ? "ready" : "error"); setStatus(isPromptError ? "Prompt inference failed. Adjust the prompt and try again." : "Model setup failed. Retry initialization."); }
        },
        onError: message => { logAiAssist(activeModel.name, "worker-crashed", { message }, "error"); setError(message || "The model worker stopped unexpectedly."); setPhase("error"); setStatus("The model worker stopped. Retry model initialization."); setEncoded(false); },
      });
      adapterRef.current = adapter;
      setPhase("idle"); setEncoded(false); setError(""); setStatus("Image ready. AI Assist will prepare " + activeModel.name + " when opened.");
    }).catch(reason => { logAiAssist(activeModel.name, "image-load-failed", { imageId: image.id, error: reason }, "error"); setError(reason instanceof Error ? reason.message : "Could not load the original image."); });
    return () => { cancelled = true; adapter?.dispose(); adapterRef.current = null; modelInitRequested.current = false; if (url) URL.revokeObjectURL(url); setImageUrl(""); setPhase("idle"); setEncoded(false); setMask(null); setMaskCandidates([]); setSelectedCandidateIndex(0); };
  }, [image.id, selectedModelId, isBatchModelSelected, isSam3Selected, runtimeGeneration]);

  useEffect(() => {
    const handleRelease = (event: Event) => {
      const detail = (event as CustomEvent<{ tasks: Promise<void>[] }>).detail;
      const adapter = adapterRef.current;
      if (!adapter) return;
      adapterRef.current = null;
      modelInitRequested.current = false;
      const release = adapter.dispose();
      detail?.tasks.push(release);
      setPhase("idle");
      setEncoded(false);
      setMask(null);
      setMaskCandidates([]);
      setSelectedCandidateIndex(0);
      setScore(null);
      setInferenceMs(null);
      setBackend(null);
      setProgress(0);
      setStatus("AI model released. Load it again when needed.");
      setRuntimeGeneration(value => value + 1);
    };
    window.addEventListener("maskforge:release-ai-models", handleRelease);
    return () => window.removeEventListener("maskforge:release-ai-models", handleRelease);
  }, []);

  useEffect(() => {
    if (isBatchModelSelected || isSam3Selected || !open || !imageUrl || !adapterRef.current || modelInitRequested.current || phase !== "idle") return;
    modelInitRequested.current = true; lastLoggedProgress.current = 0; loadStartedAt.current = performance.now(); setLoadingMs(null); logAiAssist(activeModel.name, "initialize-start", { imageId: image.id }); setError(""); setPhase("loading"); setProgress(0); setStatus("Loading " + activeModel.name + " in the background…"); adapterRef.current?.initialize();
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
    if (box) {
      ctx.strokeRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
      const handles = [
        [box.x1, box.y1], [(box.x1 + box.x2) / 2, box.y1], [box.x2, box.y1],
        [box.x1, (box.y1 + box.y2) / 2], [box.x2, (box.y1 + box.y2) / 2],
        [box.x1, box.y2], [(box.x1 + box.x2) / 2, box.y2], [box.x2, box.y2],
      ];
      handles.forEach(([x, y]) => { ctx.beginPath(); ctx.rect(x - 4 / canvasRect.scale, y - 4 / canvasRect.scale, 8 / canvasRect.scale, 8 / canvasRect.scale); ctx.fillStyle = "#f4f1eb"; ctx.fill(); ctx.strokeStyle = classColor; ctx.lineWidth = 1.5 / canvasRect.scale; ctx.stroke(); });
    }
    points.forEach(p => { ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(5, 5 / canvasRect.scale), 0, Math.PI * 2); ctx.fillStyle = classColor; ctx.fill(); ctx.strokeStyle = p.label ? "#17191d" : "#ffffff"; ctx.stroke(); });
  }, [mask, points, box, size, embedded, open, canvasRect, viewport, classColor]);

  function loadModel() { adapterRef.current?.resetMaskInput(); lastLoggedProgress.current = 0; loadStartedAt.current = performance.now(); setLoadingMs(null); logAiAssist(activeModel.name, "initialize-retry", { imageId: image.id }); modelInitRequested.current = true; setError(""); setEncoded(false); setMask(null); setMaskCandidates([]); setSelectedCandidateIndex(0); setScore(null); setInferenceMs(null); setPhase("loading"); setProgress(0); setStatus("Retrying " + activeModel.name + " initialization…"); adapterRef.current?.initialize(); }
  async function encode() {
    const image = imageRef.current; if (!image || !image.complete || !image.naturalWidth) return;
    logAiAssist(activeModel.name, "image-encoding-start", { width: size.width, height: size.height }, "debug"); setPhase("encoding"); setInferenceMs(null); setScore(null); setStatus("Computing image embedding…");
    try { const bitmap = await createImageBitmap(image); adapterRef.current?.encode(bitmap); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not encode the image."); setPhase("error"); }
  }
  function decode(nextPoints: PromptPoint[], nextBox: PromptBox | null, usePreviousMask = true) {
    const refining = usePreviousMask && Boolean(mask);
    logAiAssist(activeModel.name, "prompt-inference-start", { pointCount: nextPoints.length, positivePoints: nextPoints.filter(point => point.label === 1).length, negativePoints: nextPoints.filter(point => point.label === 0).length, hasBox: Boolean(nextBox), usePreviousMask: refining }, "debug");
    setPoints(nextPoints); setBox(nextBox); setMask(null); setMaskCandidates([]); setSelectedCandidateIndex(0); setInferenceMs(null); setScore(null); setError(""); setPhase("decoding");
    setStatus(refining ? "Refining the previous mask with your new prompt…" : "Running " + activeModel.name + " prompt decoder…");
    adapterRef.current?.decode(nextPoints, nextBox, size.width, size.height);
  }
  function coordinates(event: PointerEvent<HTMLCanvasElement>) { const bounds = event.currentTarget.getBoundingClientRect(); if (embedded && canvasRect) return { x: Math.max(0, Math.min(size.width, (event.clientX - bounds.left - canvasRect.x) / canvasRect.scale)), y: Math.max(0, Math.min(size.height, (event.clientY - bounds.top - canvasRect.y) / canvasRect.scale)) }; return { x: Math.max(0, Math.min(size.width, (event.clientX - bounds.left) * size.width / bounds.width)), y: Math.max(0, Math.min(size.height, (event.clientY - bounds.top) * size.height / bounds.height)) }; }
  function getDraggedBox(initial: PromptBox, start: { x: number; y: number }, position: { x: number; y: number }, handle: BoxDragHandle): PromptBox {
    const dx = position.x - start.x; const dy = position.y - start.y;
    if (handle === "move") { const width = initial.x2 - initial.x1; const height = initial.y2 - initial.y1; const x1 = Math.max(0, Math.min(size.width - width, initial.x1 + dx)); const y1 = Math.max(0, Math.min(size.height - height, initial.y1 + dy)); return { x1, y1, x2: x1 + width, y2: y1 + height }; }
    const next = { ...initial };
    if (handle.includes("w")) next.x1 = Math.max(0, Math.min(initial.x2 - 4, initial.x1 + dx));
    if (handle.includes("e")) next.x2 = Math.min(size.width, Math.max(initial.x1 + 4, initial.x2 + dx));
    if (handle.includes("n")) next.y1 = Math.max(0, Math.min(initial.y2 - 4, initial.y1 + dy));
    if (handle.includes("s")) next.y2 = Math.min(size.height, Math.max(initial.y1 + 4, initial.y2 + dy));
    return next;
  }
  function pointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (phase !== "ready" || !encoded || !size.width) return;
    const position = coordinates(event);
    if (mode === "box" && promptCapabilities.boundingBox && box) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const hitRadius = embedded && canvasRect ? 14 / canvasRect.scale : 14 * size.width / Math.max(1, bounds.width);
      const midX = (box.x1 + box.x2) / 2; const midY = (box.y1 + box.y2) / 2;
      const handles: Array<{ handle: BoxDragHandle; x: number; y: number }> = [
        { handle: "nw", x: box.x1, y: box.y1 }, { handle: "n", x: midX, y: box.y1 }, { handle: "ne", x: box.x2, y: box.y1 },
        { handle: "w", x: box.x1, y: midY }, { handle: "e", x: box.x2, y: midY },
        { handle: "sw", x: box.x1, y: box.y2 }, { handle: "s", x: midX, y: box.y2 }, { handle: "se", x: box.x2, y: box.y2 },
      ];
      const nearest = handles.map(item => ({ ...item, distance: Math.hypot(item.x - position.x, item.y - position.y) })).filter(item => item.distance <= hitRadius).sort((a, b) => a.distance - b.distance)[0];
      const inside = position.x >= box.x1 && position.x <= box.x2 && position.y >= box.y1 && position.y <= box.y2;
      if (nearest || inside) { dragBox.current = { handle: nearest?.handle ?? "move", start: position, initialBox: { ...box } }; event.currentTarget.setPointerCapture(event.pointerId); return; }
    }
    if (mode === "box" && promptCapabilities.boundingBox) {
      dragStart.current = position;
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if (mode !== "box") {
      const position = coordinates(event);
      const bounds = event.currentTarget.getBoundingClientRect();
      const hitRadius = embedded && canvasRect ? 14 / canvasRect.scale : 14 * size.width / Math.max(1, bounds.width);
      let nearestIndex = -1;
      let nearestDistance = hitRadius;
      points.forEach((point, index) => {
        const distance = Math.hypot(point.x - position.x, point.y - position.y);
        if (distance <= nearestDistance) { nearestDistance = distance; nearestIndex = index; }
      });
      if (nearestIndex >= 0) {
        dragPoint.current = { index: nearestIndex, initialPoints: points.map(point => ({ ...point })) };
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    }
  }
  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const activeBoxDrag = dragBox.current;
    if (activeBoxDrag && phase === "ready") { setBox(getDraggedBox(activeBoxDrag.initialBox, activeBoxDrag.start, coordinates(event), activeBoxDrag.handle)); return; }
    const activeDrag = dragPoint.current;
    if (!activeDrag || phase !== "ready") return;
    const position = coordinates(event);
    setPoints(current => current.map((point, index) => index === activeDrag.index ? { ...point, ...position } : point));
  }
  function pointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (dragBox.current) {
      const activeDrag = dragBox.current; dragBox.current = null;
      const nextBox = getDraggedBox(activeDrag.initialBox, activeDrag.start, coordinates(event), activeDrag.handle);
      const changed = Math.abs(nextBox.x1 - activeDrag.initialBox.x1) > 0.5 || Math.abs(nextBox.y1 - activeDrag.initialBox.y1) > 0.5 || Math.abs(nextBox.x2 - activeDrag.initialBox.x2) > 0.5 || Math.abs(nextBox.y2 - activeDrag.initialBox.y2) > 0.5;
      if (changed) { promptUndoRef.current.push({ points: points.map(point => ({ ...point })), box: { ...activeDrag.initialBox } }); promptRedoRef.current = []; publishPromptHistory(); decode(points, nextBox); }
      else setBox(activeDrag.initialBox);
      return;
    }
    if (dragPoint.current) {
      const activeDrag = dragPoint.current;
      dragPoint.current = null;
      const position = coordinates(event);
      const nextPoints = activeDrag.initialPoints.map((point, index) => index === activeDrag.index ? { ...point, ...position } : point);
      const original = activeDrag.initialPoints[activeDrag.index];
      if (original && (Math.abs(original.x - position.x) > 0.5 || Math.abs(original.y - position.y) > 0.5)) {
        promptUndoRef.current.push({ points: activeDrag.initialPoints, box: box ? { ...box } : null });
        promptRedoRef.current = [];
        publishPromptHistory();
        decode(nextPoints, box);
      } else {
        setPoints(activeDrag.initialPoints);
      }
      return;
    }
    if (phase !== "ready" || !encoded || !size.width) return;
    const p = coordinates(event);
    if (mode === "box" && promptCapabilities.boundingBox && dragStart.current) {
      const s = dragStart.current; dragStart.current = null;
      const b = { x1: Math.min(s.x, p.x), y1: Math.min(s.y, p.y), x2: Math.max(s.x, p.x), y2: Math.max(s.y, p.y) };
      if (b.x2 - b.x1 > 4 && b.y2 - b.y1 > 4) { recordPromptChange(); decode(points, b); }
      return;
    }
    if (mode !== "box" && ((mode === "positive" && promptCapabilities.positivePoint) || (mode === "negative" && promptCapabilities.negativePoint))) {
      addPoint({ ...p, label: mode === "negative" || event.button === 2 ? 0 : 1 });
    }
  }
  function publishPromptHistory() {
    onPromptHistoryHandlers?.({ canUndo: promptUndoRef.current.length > 0, canRedo: promptRedoRef.current.length > 0, undo: undoPrompt, redo: redoPrompt });
  }
  function recordPromptChange() {
    promptUndoRef.current.push({ points: points.map(item => ({ ...item })), box: box ? { ...box } : null });
    promptRedoRef.current = [];
    publishPromptHistory();
  }
  function addPoint(point: PromptPoint) {
    recordPromptChange();
    onPromptPointAdded?.();
    decode([...points, point], box);
  }
  function removePoint(index: number) {
    if (!points[index]) return;
    const nextPoints = points.filter((_, pointIndex) => pointIndex !== index);
    recordPromptChange();
    adapterRef.current?.resetMaskInput();
    if (!nextPoints.length && !box) {
      setPoints([]); setMask(null); setMaskCandidates([]); setScore(null); setStatus("Prompt removed. Add a new prompt to generate a mask.");
      return;
    }
    decode(nextPoints, box, false);
  }
  function removeBox() {
    if (!box) return;
    recordPromptChange();
    adapterRef.current?.resetMaskInput();
    if (!points.length) {
      setBox(null); setMask(null); setMaskCandidates([]); setScore(null); setStatus("Prompt removed. Add a new prompt to generate a mask.");
      return;
    }
    decode(points, null, false);
  }
  function restorePromptSnapshot(snapshot: PromptSnapshot) {
    adapterRef.current?.resetMaskInput();
    if (!snapshot.points.length && !snapshot.box) {
      setPoints([]); setBox(null); setMask(null); setMaskCandidates([]); setSelectedCandidateIndex(0); setScore(null);
      setStatus("Prompt history restored. Add a prompt to generate a mask.");
      setPhase("ready");
      return;
    }
    decode(snapshot.points, snapshot.box, false);
  }
  function undoPrompt() {
    const previous = promptUndoRef.current.pop();
    if (!previous) return;
    promptRedoRef.current.push({ points: points.map(item => ({ ...item })), box: box ? { ...box } : null });
    restorePromptSnapshot(previous);
    publishPromptHistory();
  }
  function redoPrompt() {
    const next = promptRedoRef.current.pop();
    if (!next) return;
    promptUndoRef.current.push({ points: points.map(item => ({ ...item })), box: box ? { ...box } : null });
    restorePromptSnapshot(next);
    publishPromptHistory();
  }
  useEffect(() => { publishPromptHistory(); }, [points, onPromptHistoryHandlers]);
  useEffect(() => {
    promptUndoRef.current = [];
    promptRedoRef.current = [];
    publishPromptHistory();
  }, [selectedModelId, image.id]);
  function clearPrompts() { adapterRef.current?.resetMaskInput(); logAiAssist(activeModel.name, "prompts-cleared", { pointCount: points.length, hasBox: Boolean(box) }, "debug"); promptUndoRef.current = []; promptRedoRef.current = []; setPoints([]); setBox(null); setMask(null); setMaskCandidates([]); setSelectedCandidateIndex(0); setScore(null); setStatus("Prompts cleared."); publishPromptHistory(); }
  async function reviewCurrentMask(decision: "accepted" | "rejected", replaceSelected = false) {
    if (!mask || mask.length !== size.width * size.height) return;
    if (decision === "rejected") { adapterRef.current?.resetMaskInput(); logAiAssist(activeModel.name, "mask-rejected", { score, candidateCount: maskCandidates.length, selectedCandidateIndex }); setMask(null); setMaskCandidates([]); setScore(null); setStatus("Mask rejected."); return; }
    setBusy(true); setError("");
    try {
      const prompts: ModelPrompt[] = [...points.map(p => ({ type: "point" as const, x: p.x, y: p.y, label: p.label ? "foreground" as const : "background" as const })), ...(box ? [{ type: "box" as const, x: box.x1, y: box.y1, width: box.x2 - box.x1, height: box.y2 - box.y1 }] : [])];
      const candidate: PredictionCandidate = { id: crypto.randomUUID(), projectId, imageId: image.id, modelId: activeModel.id, modelName: activeModel.name, modelVersion: activeModel.version, runtime: backend === "webgpu" ? "browser-webgpu" : "browser-wasm", prediction: { id: crypto.randomUUID(), task: "promptable-segmentation", mask: { width: size.width, height: size.height, data: mask.slice() }, score: score ?? undefined, metadata: { backend: backend ?? "unknown", inference: "onnx-runtime-web" } }, prompts, status: "pending", createdAt: Date.now() };
      await onAccept(candidate, replaceSelected ? replaceMaskId ?? undefined : undefined);
      adapterRef.current?.resetMaskInput();
      logAiAssist(activeModel.name, replaceSelected ? "mask-replaced" : "mask-accepted", { score, inferenceMs, backend, replacedMaskId: replaceSelected ? replaceMaskId : null });
      setMask(null); setMaskCandidates([]); setScore(null); setStatus(replaceSelected ? "Selected mask replaced successfully." : "Mask accepted and added to annotations.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not accept the mask."); }
    finally { setBusy(false); }
  }

  return <>
    {embedded && open && imageUrl && <img ref={imageRef} src={imageUrl} alt="" onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} style={{ display: "none" }} />}
    {embedded && open && !isSam3Selected && <canvas ref={canvasRef} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onContextMenu={e => e.preventDefault()} className="sam2-shared-canvas" style={{ pointerEvents: phase === "ready" && encoded && promptEnabled ? "auto" : "none" }} aria-label={`${activeModel.name} prompt layer`} />}
    {!embedded && <div className="sam2-review-entry"><button className="studio-tool-button" onClick={() => setOpen(v => !v)} aria-expanded={open}>✦ {open ? "Close AI assist" : "AI assist · SAM 2.1"}</button></div>}
    {open && <section ref={panelRef} role={embedded ? "region" : "dialog"} aria-label={`${isYolo11Selected ? "YOLO11 Seg" : isYoloSelected ? "YOLO26 Seg" : activeModel.name} assisted annotation`} className={embedded ? "ai-floating-toolkit" : undefined} style={{ ...panel, margin: embedded ? 0 : "10px 0", display: "grid", gap: 12, minWidth: 0, overflowY: "auto", ...(embedded ? { transform: `translate(${panelOffset.x}px, ${panelOffset.y}px)` } : {}) }}>
      <div className={embedded ? "ai-toolkit-fixed" : undefined}><header className={embedded ? "ai-toolkit-header" : undefined} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}><button className="ai-toolkit-drag-handle" type="button" aria-label="Drag AI Assist toolkit" title="Drag AI Assist toolkit" onPointerDown={embedded ? handlePanelDragStart : undefined} onPointerMove={embedded ? handlePanelDragMove : undefined} onPointerUp={embedded ? handlePanelDragEnd : undefined} onPointerCancel={embedded ? handlePanelDragEnd : undefined}><svg className="ai-toolkit-drag-icon" viewBox="0 0 16 10" aria-hidden="true" focusable="false"><circle cx="2.5" cy="2.5" r="1.25" /><circle cx="8" cy="2.5" r="1.25" /><circle cx="13.5" cy="2.5" r="1.25" /><circle cx="2.5" cy="7.5" r="1.25" /><circle cx="8" cy="7.5" r="1.25" /><circle cx="13.5" cy="7.5" r="1.25" /></svg></button>
        <div className="sam2-toolkit-brand"><div><strong>AI ASSIST <span>· {isSam3Selected ? "SAM 3" : isYoloSelected ? "YOLO26 Seg" : isYolo11Selected ? "YOLO11n-seg" : isYoloESelected ? "YOLOE-26n-seg" : activeModel.name}</span></strong><small>Single-image segmentation workspace · Local inference</small></div></div>
        <div className="sam2-toolkit-head-actions">
          {embedded && <button className="sam2-toolkit-help" type="button" onClick={() => setHelpOpen(true)} aria-label="How to use AI Assist" title="How to use AI Assist"><CircleHelp size={16} /></button>}
          <button className="sam2-toolkit-close" onClick={() => setOpen(false)} aria-label="Close AI Assist"><X size={16} /></button>
        </div>
      </header>
      {embedded && helpOpen && <div className="sam2-help-overlay" role="dialog" aria-modal="true" aria-labelledby="sam2-help-title">
        <div className="sam2-help-panel">
          <header className="sam2-help-heading">
            <div className="sam2-help-title-copy">
              <span className="sam2-toolkit-kicker">MODEL-SPECIFIC USER GUIDE</span>
              <h2 id="sam2-help-title">Using {selectedModelLabel}</h2>
              <p>{helpGuide.mode}</p>
            </div>
            <button type="button" className="sam2-toolkit-close" onClick={() => setHelpOpen(false)} aria-label="Close guide"><X size={16} /></button>
          </header>
          <p className="sam2-help-intro">{helpGuide.summary}</p>
          <div className="sam2-help-workflow">
            <div className="sam2-help-workflow-heading"><span>WORKFLOW</span><span>4 STEPS</span></div>
            {helpGuide.steps.map(([number, title, description]) => <section className="sam2-help-step" key={number}>
              <span className="sam2-help-step-number">{number}</span>
              <div><strong>{title}</strong><p>{description}</p></div>
            </section>)}
          </div>
          <aside className="sam2-help-note">
            <span>GOOD TO KNOW</span>
            <p>{helpGuide.tip}</p>
          </aside>
          <footer className="sam2-help-footer">
            <span>AI ASSIST <i>·</i> {selectedModelLabel}</span>
            <button type="button" className="sam2-help-done" onClick={() => setHelpOpen(false)}>Got it</button>
          </footer>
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
          {imageUrl && <><img ref={imageRef} src={imageUrl} alt={image.name} onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} style={{ display: "block", width: "100%", height: "auto" }} /><canvas ref={canvasRef} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onContextMenu={e => e.preventDefault()} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "none", cursor: phase === "ready" ? "crosshair" : "default" }} /></>}
        </div>
        <aside style={{ display: "grid", gap: 7 }}>
          {(["positive", "negative", "box"] as const).map(item => <button key={item} style={{ ...button, borderColor: mode === item ? "#ff7048" : "#3b414a", color: mode === item ? "#ffd1c2" : "#a8adb5" }} onClick={() => setMode(item)}>{item === "positive" ? "+ Foreground" : item === "negative" ? "− Background" : "Box prompt"}</button>)}
          <div role="status" style={{ fontSize: 10, lineHeight: 1.5, color: "#b8bec6" }}>{status}</div>
          {phase === "loading" && <div style={{ height: 4, background: "#343941", borderRadius: 4, overflow: "hidden" }}><div style={{ height: "100%", width: progress + "%", background: "#ff7048" }} /></div>}
          <div style={{ fontSize: 10, color: "#9299a3" }}>Backend: {backend?.toUpperCase() ?? "not loaded"}<br />Mask score: {score === null ? "—" : score.toFixed(3)}<br />Image: {size.width ? size.width + " × " + size.height : "loading"}</div>
        </aside>
      </div>}

      {embedded && sharedPreparation.active && <div className={`ai-toolkit-loading-progress ${sharedPreparation.progress === null ? "is-indeterminate" : ""}`} role="progressbar" aria-label="Loading selected model" aria-valuemin={0} aria-valuemax={100} {...(sharedPreparation.progress === null ? {} : { "aria-valuenow": sharedPreparation.progress })}><span style={{ width: sharedPreparation.progress === null ? "32%" : sharedPreparation.progress + "%" }} /></div>}
      </div>
      {embedded && <div className="ai-toolkit-scroll">
      {embedded && <div className="sam2-model-picker" aria-label="AI Assist model selection">
        <div className="sam2-section-heading">
          <span className="sam2-toolkit-kicker">SEGMENTATION MODEL</span>
          <span className="sam2-section-meta">{registeredInteractiveModels.length + 4} AVAILABLE</span>
        </div>
        <CustomDropdown className="ai-model-dropdown" ariaLabel="Segmentation model" value={selectedModelId}
          options={[
            ...registeredInteractiveModels.map(model => ({ value: model.descriptor.id, label: "SAM 2.1 Tiny · Point/Box · 76 MB WebGPU / 151.5 MB WASM" })),
            { value: "sam3", label: "SAM 3 · Text · 1.81 GB (requires 5–6 GB VRAM)" },
            { value: "yolo-seg", label: "YOLO26n-seg · 11.2 MB" },
            { value: "yoloe-26n-seg", label: "YOLOE-26n-seg · Text · 11.2 MB" },
            { value: "yolo11n-seg", label: "YOLO11n-seg · 12.2 MB" },
          ]}
          onChange={value => {
            const nextProvider = getInteractiveModelProvider(value);
            const capabilities = nextProvider?.descriptor.capabilities;
            logAiAssist(nextProvider?.descriptor.name ?? value, "model-selected", { previousModelId: selectedModelId, modelId: value });
            setSelectedModelId(value);
            setChildPreparation({ active: false, progress: null });
            setMode(capabilities?.positivePoint ? "positive" : capabilities?.negativePoint ? "negative" : "box");
            // Clear model-specific runtime state so the next selection never
            // inherits the previous model's backend, timings, progress or error.
            setPoints([]); setBox(null); setMask(null); setMaskCandidates([]); setSelectedCandidateIndex(0);
            setScore(null); setEncoded(false); setBackend(null); setProgress(0);
            setLoadingMs(null); setInferenceMs(null); setError(""); setBusy(false);
            setStatus("Selected " + (nextProvider?.descriptor.name ?? value) + ". Initialize the model to continue.");
            setPhase("idle"); modelInitRequested.current = false; lastLoggedProgress.current = 0; loadStartedAt.current = null;
          }}
        />
        <p className="sam2-model-availability">{isSam3Selected ? "SAM 3 open-vocabulary text-prompt instance segmentation. Runs in the browser with WebGPU; large model files are cached when browser storage permits, and model sessions are reused while this page remains open." : isYoloESelected ? "YOLOE-26n-seg open-vocabulary instance segmentation using a hosted ONNX checkpoint with a fixed 80-class text prompt profile. Changing the vocabulary requires exporting a new profile. Each instance mask follows the existing vector annotation workflow." : isYolo11Selected ? "YOLO11n-seg instance segmentation using a hosted ONNX checkpoint. Raw model outputs are decoded in the browser and each instance mask follows the existing vector annotation workflow." : isYoloSelected ? "YOLO26 instance segmentation using the hosted ONNX checkpoint. Each instance mask follows the existing vector annotation workflow." : activeModel.description + " Additional models appear here only after their adapters, per-instance masks, and vector acceptance are validated."}</p>
      </div>}
      {embedded && !isSam3Selected && !isBatchModelSelected && (
        <div className="ai-model-status">
          <div className="sam2-section-heading">
            <span className="sam2-toolkit-kicker">MODEL STATUS</span>
            <span className={`ai-model-status-indicator ai-model-phase-${phase}`} aria-hidden="true" />
            <span className={`sam2-section-meta ai-model-phase-${phase}`}>{phase === "loading" ? "LOADING" : phase === "encoding" ? "PREPARING" : phase === "decoding" ? "RUNNING" : phase === "error" ? "ERROR" : phase === "ready" ? "READY" : "IDLE"}{backend ? ` · ${backend.toUpperCase()}` : ""}</span>
          </div>
          <div className={`ai-model-status-card ai-model-phase-${phase}`} role="status">
            <div className="ai-model-status-content">
          <table className="ai-model-status-table"><tbody>
            <tr><td colSpan={3} className="ai-model-status-table-message">{status}</td></tr>
            <tr><td><small>LOADING</small><strong>{loadingMs === null ? "—" : loadingMs < 1000 ? `${Math.round(loadingMs)} ms` : `${(loadingMs / 1000).toFixed(1)} s`}</strong></td><td><small>IMAGE INPUT</small><strong>{size.width ? `${size.width} × ${size.height}` : "—"}</strong></td><td><small>INFERENCE</small><strong>{inferenceMs === null ? "—" : `${inferenceMs.toFixed(0)} ms`}</strong></td></tr>
          </tbody></table>
          {phase === "error" && <button type="button" onClick={loadModel}>Retry model setup</button>}
        </div>
          </div>
          <AiAssistDiagnostics />
        </div>
      )}
        {isSam3Selected ? <Sam3AnnotationReview key="sam3" image={image} projectId={projectId} onAccept={onAccept} classColor={classColor} open={open} embedded canvasRect={canvasRect} viewport={viewport} onPreparationProgressChange={setChildPreparation} /> : isYoloSelected ? <YoloAnnotationReview key="yolo26n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded canvasRect={canvasRect} viewport={viewport} onPreparationProgressChange={setChildPreparation} /> : isYolo11Selected ? <YoloAnnotationReview key="yolo11n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded modelId="yolo11n-seg" canvasRect={canvasRect} viewport={viewport} onPreparationProgressChange={setChildPreparation} /> : isYoloESelected ? <YoloAnnotationReview key="yoloe-26n-seg" image={image} projectId={projectId} onAccept={onAccept} open embedded modelId="yoloe-26n-seg" canvasRect={canvasRect} viewport={viewport} onPreparationProgressChange={setChildPreparation} /> : <>
        {!embedded && <AiAssistDiagnostics />}
        <div className="sam2-toolkit-section sam2-prompt-section">
          <div className="sam2-section-heading sam2-prompt-heading">
            <div className="sam2-prompt-heading-copy">
              <span className="sam2-toolkit-kicker">PROMPT CONTROLS</span>
              <span className="sam2-prompt-subtitle">Guide the model with points or a region</span>
            </div>
            <div className="sam2-prompt-heading-actions">
              <span className="sam2-section-meta">{points.length} point{points.length === 1 ? "" : "s"}{box ? " · box set" : ""}</span>
              <button type="button" className="sam2-prompt-clear" onClick={clearPrompts} disabled={!points.length && !box && !mask}>
                <RotateCcw size={12} /><span>Clear</span>
              </button>
            </div>
          </div>
          <div className="sam2-prompt-modes">
            {availablePromptModes.map(item => <button key={item} className={`sam2-prompt-control ${item === "box" ? "sam2-prompt-control-box " : ""}${mode === item ? "active" : ""}`} onClick={() => setMode(item)} disabled={phase === "decoding"}>
              {item === "positive" ? <CirclePlus size={14} /> : item === "negative" ? <CircleMinus size={14} /> : <Scan size={14} />}
              {item === "negative" ? <strong>Negative Point</strong> : <span>{item === "positive" ? "Positive Point" : "Bounding Box"}</span>}
            </button>)}
          </div>
          <div className={`sam2-prompt-guidance sam2-prompt-guidance-${mode}`} role="status">
            {mode === "positive" ? "Click an object to include it in the mask." : mode === "negative" ? "Click a region to exclude it from the mask." : "Drag a box around the target object."}
          </div>
          {(points.length > 0 || box) && <div className="sam21-prompt-history" aria-label="Current prompts">
            <div className="sam21-prompt-history-heading"><span>ACTIVE PROMPTS</span><span>{points.length + (box ? 1 : 0)} TOTAL</span></div>
            <div className="sam21-prompt-history-list">
              {points.map((point, index) => <div className={`sam21-prompt-chip ${point.label ? "is-positive" : "is-negative"}`} key={`point-${index}`}>
                <span className="sam21-prompt-chip-marker">{point.label ? "+" : "−"}</span>
                <span>{point.label ? "Positive" : "Negative"} point {index + 1}</span>
                <button type="button" onClick={() => removePoint(index)} disabled={phase === "decoding"} aria-label={`Remove ${point.label ? "positive" : "negative"} point ${index + 1}`} title="Remove prompt"><X size={11} /></button>
              </div>)}
              {box && <div className="sam21-prompt-chip is-box">
                <Scan size={12} /><span>Bounding box</span>
                <button type="button" onClick={removeBox} disabled={phase === "decoding"} aria-label="Remove bounding box prompt" title="Remove prompt"><X size={11} /></button>
              </div>}
            </div>
          </div>}
        </div>
        {maskCandidates.length > 1 && <section className="sam21-candidate-comparison" aria-label="SAM 2.1 mask candidates"><div className="sam21-candidate-heading"><strong>MASK CANDIDATES</strong><span>{maskCandidates.length} OPTIONS · SELECT TO PREVIEW</span></div><div className="sam21-candidate-list">{maskCandidates.map(candidate => <button type="button" key={candidate.candidateIndex} className={`sam21-candidate-option ${selectedCandidateIndex === candidate.candidateIndex ? "is-selected" : ""}`} aria-pressed={selectedCandidateIndex === candidate.candidateIndex} onClick={() => { adapterRef.current?.selectCandidate(candidate.candidateIndex); setSelectedCandidateIndex(candidate.candidateIndex); setMask(candidate.mask); setScore(candidate.score); setStatus(`Candidate ${candidate.candidateIndex + 1} selected. Add another prompt to refine from this candidate, or accept it.`); }}><span className="sam21-candidate-option-title">Candidate {candidate.candidateIndex + 1}</span><span className="sam21-candidate-option-score">IoU {candidate.score.toFixed(3)}</span><span className="sam21-candidate-option-area">{candidate.nonZeroPixels.toLocaleString()} px</span></button>)}</div></section>}
        <div className={`sam2-toolkit-actions sam2-direct-review-actions ${replaceMaskId ? "" : "sam2-two-review-actions"}`}>
          <button className="primary" onClick={() => void reviewCurrentMask("accepted")} disabled={!mask || busy}>{busy ? "Accepting…" : "Accept mask"}</button>
          {replaceMaskId && <button className="sam2-replace-mask" onClick={() => void reviewCurrentMask("accepted", true)} disabled={!mask || busy}>{busy ? "Replacing…" : "Replace selected mask"}</button>}
          <button onClick={() => void reviewCurrentMask("rejected")} disabled={!mask || busy}>Reject</button>
        </div>
      {error && <div role="alert" className="ai-model-status-error">{error}</div>}
        <div className="sam2-toolkit-hint">{promptCapabilities.positivePoint || promptCapabilities.negativePoint ? "Click to add a supported point prompt. " : ""}{promptCapabilities.boundingBox ? "Switch to Bounding Box and drag to define an object region. " : ""}The generated mask appears on the image as soon as each prompt finishes. Add positive or negative points, or draw a box, to refine it before accepting or rejecting.</div>
      </>}
      </div>}
    </section>}
  </>;
}
