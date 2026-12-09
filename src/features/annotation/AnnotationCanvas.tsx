import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, EyeOff, Hand, Minus, Plus, Redo2, RotateCcw, Save, Trash2, Check, Pencil, Undo2, Pentagon, MousePointer2, Spline, Square, Circle, CircleDashed, Brush, Eraser, Download, FileUp, FileDown, ScanEye, Sparkles, Maximize2, Minimize2, X, LoaderCircle } from "lucide-react";
import { importImageFiles } from "../datasets/imageIngestion";
import { deleteProjectClassData, mergeProjectClassData, getAnnotation, getImagesForProject, getOriginalImage, getProject, saveAnnotation, saveAnnotations, saveProjectClasses, updateDatasetImageSplit } from "../../storage/database";
import { findTopmostVectorAt, moveVectorVertex, rasterizeVectorAnnotations, vectorizeBinaryMask } from "./vectorOperations";
import { getVectorBounds, translateVectorAnnotation, validateVectorAnnotation, type VectorAnnotation, type VectorGeometry, type VectorPoint } from "./vectorGeometry";
import type { AnnotationClass, AnnotationInstance, AnnotationRecord, ImportedImage, RasterMaskAnnotation, StoredAnnotationRecord } from "../datasets/types";
import type { PredictionCandidate } from "../models/modelTypes";
import { exportAnnotationsCsv, exportAnnotationsJson, exportAnnotationsYolo, exportAnnotationsYoloSegmentation, exportAnnotationsCoco, exportAnnotationsPascalVoc, exportAnnotationsLabelMe, exportAnnotationsCvat, exportAnnotationsSupervisely } from "./annotationFormats";
import { createDatasetArchive, downloadArchive, hashBlob, importDatasetArchive, importSingleImageDatasetFormat, type DatasetFormat } from "./datasetArchiveFormats";
import { Sam2AnnotationReview } from "../models/Sam2AnnotationReview";
import { ensureUniqueClassColors, getUniqueClassColor } from "./classColors";
import { DatasetImportDialog } from "./DatasetImportDialog";

type Tool = "select" | "pan" | "polyline" | "polygon" | "rectangle" | "circle" | "ellipse" | "point";
type Drag = { pointerId: number; kind: "pan" | "move" | "vertex" | "resize" | "marquee" | "raster-move" | "raster-brush"; start: VectorPoint; last: VectorPoint; annotationId?: string; vertexIndex?: number; handle?: string; original?: VectorAnnotation; originals?: VectorAnnotation[]; originalRaster?: RasterMaskAnnotation; originalVectors?: VectorAnnotation[]; moved?: boolean };
type Draft = { tool: "polyline" | "polygon"; points: VectorPoint[] } | { tool: "rectangle" | "circle" | "ellipse"; start: VectorPoint; end: VectorPoint } | null;
type Props = { image: ImportedImage; images: ImportedImage[]; onNavigate: (image: ImportedImage) => void; onClose: () => void; onImagesImported?: () => Promise<void>; backLabel?: string };
const DEFAULT_CLASS: AnnotationClass = { id: "foreground", value: 1, name: "Foreground", color: "#ff7048" };
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

type VectorClipboardPayload = { annotations: VectorAnnotation[]; sourceWidth: number; sourceHeight: number; classNames: Record<string, string> };
const VECTOR_CLIPBOARD_KEY = "maskforge.vector-clipboard.v1";
let vectorClipboardCache: VectorClipboardPayload | null = null;

function readVectorClipboard(): VectorClipboardPayload | null {
  if (vectorClipboardCache) return structuredClone(vectorClipboardCache);
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(VECTOR_CLIPBOARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VectorClipboardPayload;
    if (!parsed || !Array.isArray(parsed.annotations) || !parsed.annotations.length || !parsed.annotations.every(validateVectorAnnotation)
      || !Number.isFinite(parsed.sourceWidth) || parsed.sourceWidth <= 0
      || !Number.isFinite(parsed.sourceHeight) || parsed.sourceHeight <= 0
      || !parsed.classNames || typeof parsed.classNames !== "object") return null;
    vectorClipboardCache = parsed;
    return structuredClone(parsed);
  } catch {
    return null;
  }
}

function writeVectorClipboard(payload: VectorClipboardPayload) {
  vectorClipboardCache = structuredClone(payload);
  try {
    window.sessionStorage.setItem(VECTOR_CLIPBOARD_KEY, JSON.stringify(payload));
  } catch {
    // The in-memory clipboard still works when session storage is unavailable.
  }
}

function fitClipboardVectorToImage(annotation: VectorAnnotation, sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number): VectorAnnotation {
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const offsetX = (targetWidth - sourceWidth * scale) / 2;
  const offsetY = (targetHeight - sourceHeight * scale) / 2;
  const point = (value: VectorPoint): VectorPoint => ({ x: value.x * scale + offsetX, y: value.y * scale + offsetY });
  const geometry = annotation.geometry;
  let nextGeometry: VectorGeometry;
  switch (geometry.type) {
    case "point":
    case "circle":
      nextGeometry = { ...geometry, center: point(geometry.center), radius: geometry.radius * scale };
      break;
    case "ellipse":
      nextGeometry = { ...geometry, center: point(geometry.center), radiusX: geometry.radiusX * scale, radiusY: geometry.radiusY * scale };
      break;
    case "rectangle": {
      const topLeft = point({ x: geometry.x, y: geometry.y });
      nextGeometry = { ...geometry, x: topLeft.x, y: topLeft.y, width: geometry.width * scale, height: geometry.height * scale };
      break;
    }
    case "line":
      nextGeometry = { ...geometry, points: geometry.points.map(point), strokeWidth: geometry.strokeWidth * scale };
      break;
    case "polygon":
      nextGeometry = { ...geometry, points: geometry.points.map(point) };
      break;
  }
  return { ...annotation, geometry: nextGeometry };
}


function geometryHandles(geometry: VectorGeometry): { key: string; point: VectorPoint }[] {
  if (geometry.type === "rectangle") {
    const x0=geometry.x, y0=geometry.y, x1=geometry.x+geometry.width, y1=geometry.y+geometry.height;
    return [{key:"nw",point:{x:x0,y:y0}},{key:"ne",point:{x:x1,y:y0}},{key:"se",point:{x:x1,y:y1}},{key:"sw",point:{x:x0,y:y1}}];
  }
  if (geometry.type === "circle") return [
    {key:"n",point:{x:geometry.center.x,y:geometry.center.y-geometry.radius}},
    {key:"e",point:{x:geometry.center.x+geometry.radius,y:geometry.center.y}},
    {key:"s",point:{x:geometry.center.x,y:geometry.center.y+geometry.radius}},
    {key:"w",point:{x:geometry.center.x-geometry.radius,y:geometry.center.y}},
  ];
  if (geometry.type === "ellipse") return [
    {key:"n",point:{x:geometry.center.x,y:geometry.center.y-geometry.radiusY}},
    {key:"e",point:{x:geometry.center.x+geometry.radiusX,y:geometry.center.y}},
    {key:"s",point:{x:geometry.center.x,y:geometry.center.y+geometry.radiusY}},
    {key:"w",point:{x:geometry.center.x-geometry.radiusX,y:geometry.center.y}},
  ];
  return [];
}
function resizeVectorObject(annotation: VectorAnnotation, handle: string, point: VectorPoint): VectorAnnotation {
  const geometry=annotation.geometry;
  let next: VectorGeometry=geometry;
  if(geometry.type==="rectangle"){
    const anchors:Record<string,VectorPoint>={nw:{x:geometry.x+geometry.width,y:geometry.y+geometry.height},ne:{x:geometry.x,y:geometry.y+geometry.height},se:{x:geometry.x,y:geometry.y},sw:{x:geometry.x+geometry.width,y:geometry.y}};
    const anchor=anchors[handle];
    if(anchor) next={type:"rectangle",x:Math.min(anchor.x,point.x),y:Math.min(anchor.y,point.y),width:Math.max(0.5,Math.abs(point.x-anchor.x)),height:Math.max(0.5,Math.abs(point.y-anchor.y))};
  } else if(geometry.type==="circle") {
    next={...geometry,radius:Math.max(0.5,Math.hypot(point.x-geometry.center.x,point.y-geometry.center.y))};
  } else if(geometry.type==="ellipse") {
    next={...geometry,radiusX:Math.max(0.5,handle==="e"||handle==="w"?Math.abs(point.x-geometry.center.x):geometry.radiusX),radiusY:Math.max(0.5,handle==="n"||handle==="s"?Math.abs(point.y-geometry.center.y):geometry.radiusY)};
  }
  return {...annotation,geometry:next,updatedAt:Date.now()};
}
function svgPath(points: VectorPoint[], close = false) {
  return points.map((p, i) => `${i ? "L" : "M"} ${p.x} ${p.y}`).join(" ") + (close ? " Z" : "");
}
function shadeColor(hex: string, factor = 0.55) {
  const value = hex.replace("#", "");
  const channels = value.match(/.{2}/g)?.map(channel => Math.round(parseInt(channel, 16) * factor)) ?? [16, 20, 25];
  return "#" + channels.map(channel => channel.toString(16).padStart(2, "0")).join("");
}

function geometryElement(annotation: VectorAnnotation, color: string, selected: boolean, displayScale = 1) {
  const g = annotation.geometry;
  if (g.type === "point") {
    const radius = 2 / Math.max(displayScale, 0.0001);
    return <g key={annotation.id}>
      {selected && <circle cx={g.center.x} cy={g.center.y} r={4 / Math.max(displayScale, 0.0001)} fill="none" stroke="#fff0a8" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
      <circle cx={g.center.x} cy={g.center.y} r={radius} fill={color} stroke={shadeColor(color)} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </g>;
  }
  const meshId = `maskforge-selection-mesh-${annotation.id}`;
  const common = { stroke: color, strokeWidth: selected ? 2.5 : 2, vectorEffect: "non-scaling-stroke" as const, fill: g.type === "line" ? "none" : selected ? `url(#${meshId})` : color, fillOpacity: g.type === "line" || selected ? 1 : 0.2 };
  let shape;
  switch (g.type) {
    case "circle": shape = <circle cx={g.center.x} cy={g.center.y} r={g.radius} {...common} />; break;
    case "ellipse": shape = <ellipse cx={g.center.x} cy={g.center.y} rx={g.radiusX} ry={g.radiusY} transform={`rotate(${(g.rotation ?? 0) * 180 / Math.PI} ${g.center.x} ${g.center.y})`} {...common} />; break;
    case "rectangle": shape = <rect x={g.x} y={g.y} width={g.width} height={g.height} {...common} />; break;
    case "polygon": shape = <path d={svgPath(g.points, true)} {...common} />; break;
    case "line": shape = <path d={svgPath(g.points)} stroke={color} strokeWidth={g.strokeWidth} strokeLinecap="round" strokeLinejoin="round" fill="none" vectorEffect="non-scaling-stroke" />; break;
  }
  return <g key={annotation.id}>
    {selected && g.type !== "line" && <defs><pattern id={meshId} width="8" height="8" patternUnits="userSpaceOnUse"><path d="M 8 0 L 0 0 0 8" fill="none" stroke={shadeColor(color, 0.72)} strokeWidth="0.7" opacity="0.72" vectorEffect="non-scaling-stroke" /></pattern></defs>}
    {shape}
  </g>;
}

/** Converts old pixel labels to exact, non-overlapping vector rectangles. Adjacent
 * scanline runs are vertically merged; no pixel buffer is kept after migration. */
function vectorizeLegacyLabels(labels: Uint8Array, instances: Uint32Array, width: number, classes: AnnotationClass[], instanceRecords: AnnotationInstance[]): VectorAnnotation[] {
  const classByValue = new Map(classes.map(c => [c.value, c]));
  const instanceByValue = new Map(instanceRecords.map(i => [i.value, i]));
  const active = new Map<string, { x: number; y: number; width: number; height: number; value: number; instance: number }>();
  const output: VectorAnnotation[] = [];
  const flush = (run: { x: number; y: number; width: number; height: number; value: number; instance: number }) => {
    const cls = classByValue.get(run.value) ?? DEFAULT_CLASS;
    const inst = instanceByValue.get(run.instance);
    const now = Date.now();
    output.push({ id: crypto.randomUUID(), classId: cls.id, classValue: run.value, instanceId: inst?.id, geometry: { type: "rectangle", x: run.x, y: run.y, width: run.width, height: run.height }, createdAt: now, updatedAt: now });
  };
  for (let y = 0; y < labels.length / width; y++) {
    const next = new Map<string, { x: number; y: number; width: number; height: number; value: number; instance: number }>();
    let x = 0;
    while (x < width) {
      const index = y * width + x, value = labels[index], instance = instances[index];
      if (!value) { x++; continue; }
      const start = x;
      while (x < width && labels[y * width + x] === value && instances[y * width + x] === instance) x++;
      const runWidth = x - start, key = `${start}:${runWidth}:${value}:${instance}`;
      const previous = active.get(key);
      next.set(key, previous ? { ...previous, height: previous.height + 1 } : { x: start, y, width: runWidth, height: 1, value, instance });
    }
    for (const [key, run] of active) if (!next.has(key)) flush(run);
    active.clear();
    next.forEach((run, key) => active.set(key, run));
  }
  active.forEach(flush);
  return output;
}

export function AnnotationCanvas({ image, images, onNavigate, onClose, onImagesImported, backLabel = "Back to dataset" }: Props) {
  const imageIndex = images.findIndex((item) => item.id === image.id);
  const hasPreviousImage = imageIndex > 0;
  const hasNextImage = imageIndex >= 0 && imageIndex < images.length - 1;
  const studioRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const imageCanvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const bitmapRef = useRef<ImageBitmap | null>(null);
  const annotationsRef = useRef<VectorAnnotation[]>([]);
  const rasterMasksRef = useRef<RasterMaskAnnotation[]>([]);
  const dragRef = useRef<Drag | null>(null);
  const touchPointersRef = useRef(new Map<number, VectorPoint>());
  const pinchRef = useRef<{ distance: number; zoom: number; offset: VectorPoint; midpoint: VectorPoint } | null>(null);
  const draftRef = useRef<Draft>(null);
  const undoRef = useRef<VectorAnnotation[][]>([]);
  const redoRef = useRef<VectorAnnotation[][]>([]);
  const undoInstancesRef = useRef<AnnotationInstance[][]>([]);
  const redoInstancesRef = useRef<AnnotationInstance[][]>([]);
  const undoRasterRef = useRef<RasterMaskAnnotation[][]>([]);
  const redoRasterRef = useRef<RasterMaskAnnotation[][]>([]);
  const undoRasterAnnotationsRef = useRef<VectorAnnotation[][]>([]);
  const redoRasterAnnotationsRef = useRef<VectorAnnotation[][]>([]);
  const undoRasterInstancesRef = useRef<AnnotationInstance[][]>([]);
  const redoRasterInstancesRef = useRef<AnnotationInstance[][]>([]);
  const undoOrderRef = useRef<("vector" | "raster")[]>([]);
  const redoOrderRef = useRef<("vector" | "raster")[]>([]);
  const [selectedRasterMaskId, setSelectedRasterMaskId] = useState<string | null>(null);
  const [rasterEditMode, setRasterEditMode] = useState<"select" | "brush" | "erase">("select");
  const [rasterBrushSize, setRasterBrushSize] = useState(18);
  const [bitmapReady, setBitmapReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [annotations, setAnnotations] = useState<VectorAnnotation[]>([]);
  const [rasterMasks, setRasterMasks] = useState<RasterMaskAnnotation[]>([]);
  const [classes, setClasses] = useState<AnnotationClass[]>([DEFAULT_CLASS]);
  const [instances, setInstances] = useState<AnnotationInstance[]>([]);
  const [activeClassId, setActiveClassId] = useState(DEFAULT_CLASS.id);
  const [className, setClassName] = useState("");
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [editingClassName, setEditingClassName] = useState("");
  const [classPendingDelete, setClassPendingDelete] = useState<AnnotationClass | null>(null);
  const [classDeleteBusy, setClassDeleteBusy] = useState(false);
  const [classPendingMerge, setClassPendingMerge] = useState<{ source: AnnotationClass; target: AnnotationClass } | null>(null);
  const [classMergeBusy, setClassMergeBusy] = useState(false);
  const [tool, setTool] = useState<Tool>("select");
  const [draft, setDraft] = useState<Draft>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [vertexPreview, setVertexPreview] = useState<{ id: string; index: number; point: VectorPoint } | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [offset, setOffset] = useState<VectorPoint>({ x: 0, y: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [showManualAnnotations, setShowManualAnnotations] = useState(true);
  const [showAiAnnotations, setShowAiAnnotations] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("UNSAVED CHANGES");
  const [cursor, setCursor] = useState<VectorPoint | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [previewTab, setPreviewTab] = useState<"visual" | "json" | "csv">("visual");
  const [previewUrl, setPreviewUrl] = useState("");
  const importFileRef = useRef<HTMLInputElement>(null);
  const datasetImportRef = useRef<HTMLInputElement>(null);
  const [datasetImportFormat, setDatasetImportFormat] = useState<DatasetFormat>("maskforge");
  const [singleImportFormat, setSingleImportFormat] = useState<DatasetFormat>("maskforge");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveStatus, setArchiveStatus] = useState("Reading dataset archive…");
  const [archiveProgress, setArchiveProgress] = useState<number | null>(null);
  const [showImportProgress, setShowImportProgress] = useState(false);
  const [datasetImportConfirm, setDatasetImportConfirm] = useState<{ title: string; description: string; detail: string } | null>(null);
  const datasetImportConfirmResolver = useRef<((accepted: boolean) => void) | null>(null);
  function requestDatasetImportConfirmation(details: { title: string; description: string; detail: string }) {
    return new Promise<boolean>(resolve => { datasetImportConfirmResolver.current = resolve; setDatasetImportConfirm(details); });
  }
  function resolveDatasetImportConfirmation(accepted: boolean) {
    setDatasetImportConfirm(null);
    datasetImportConfirmResolver.current?.(accepted);
    datasetImportConfirmResolver.current = null;
  }
  const [showAiAssist, setShowAiAssist] = useState(false);
  const [aiAssistPreparing, setAiAssistPreparing] = useState(false);
  type PromptHistoryHandlers = { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };
  const sam2PromptHistoryRef = useRef<PromptHistoryHandlers | null>(null);
  const [sam2PromptHistory, setSam2PromptHistory] = useState({ canUndo: false, canRedo: false });
  const registerSam2PromptHistory = useCallback((handlers: PromptHistoryHandlers | null) => {
    sam2PromptHistoryRef.current = handlers;
    setSam2PromptHistory({ canUndo: Boolean(handlers?.canUndo), canRedo: Boolean(handlers?.canRedo) });
  }, []);

  // Native non-passive wheel listener is required because zoom intentionally
  // prevents the browser's default scroll/zoom behavior over the annotation canvas.
  useEffect(() => {
    const element = svgRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018));
      setZoom(value => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value * factor)));
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [bitmapReady, image.id]);


  const changeTool = useCallback((next: Tool) => {
    setTool(next);
    setRasterEditMode("select");
    draftRef.current = null;
    setDraft(null);
    if (next !== "select") {
      setSelectedId(null);
      setSelectedIds([]);
      setVertexPreview(null);
      setMarquee(null);
      dragRef.current = null;
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen(value => !value);
  }, []);

  const clearRedoHistory = () => {
    redoRef.current = []; redoInstancesRef.current = [];
    redoRasterRef.current = []; redoRasterAnnotationsRef.current = []; redoRasterInstancesRef.current = [];
    redoOrderRef.current = [];
  };
  useEffect(() => {
    const releaseEditingHistory = () => {
      undoRef.current = []; redoRef.current = [];
      undoInstancesRef.current = []; redoInstancesRef.current = [];
      undoRasterRef.current = []; redoRasterRef.current = [];
      undoRasterAnnotationsRef.current = []; redoRasterAnnotationsRef.current = [];
      undoRasterInstancesRef.current = []; redoRasterInstancesRef.current = [];
      undoOrderRef.current = []; redoOrderRef.current = [];
    };
    window.addEventListener("maskforge:memory-cleanup", releaseEditingHistory);
    return () => window.removeEventListener("maskforge:memory-cleanup", releaseEditingHistory);
  }, []);
  const trimUndoHistory = () => {
    if (undoOrderRef.current.length <= 50) return;
    const oldest = undoOrderRef.current.shift();
    if (oldest === "raster") {
      undoRasterRef.current.shift(); undoRasterAnnotationsRef.current.shift(); undoRasterInstancesRef.current.shift();
    } else {
      undoRef.current.shift(); undoInstancesRef.current.shift();
    }
  };
  const pushVectorHistory = (snapshot = annotationsRef.current, instanceSnapshot = instances) => {
    undoRef.current.push(snapshot.map(item => structuredClone(item)));
    undoInstancesRef.current.push(instanceSnapshot.map(item => structuredClone(item)));
    undoOrderRef.current.push("vector");
    trimUndoHistory();
    clearRedoHistory();
  };
  const updateAnnotations = useCallback((next: VectorAnnotation[], history = true) => {
    if (history) pushVectorHistory();
    annotationsRef.current = next;
    setAnnotations(next);
    
    setSaveMessage("UNSAVED CHANGES");
  }, [instances]);

  useEffect(() => {
    let cancelled = false;
    let source: ImageBitmap | null = null;
    setLoading(true); setError(""); setBitmapReady(false);
    annotationsRef.current = []; setAnnotations([]); rasterMasksRef.current = []; setRasterMasks([]); setClasses([DEFAULT_CLASS]); setInstances([]);
    setSelectedId(null); setSelectedIds([]); setDraft(null); draftRef.current = null; setZoom(1); setOffset({ x: 0, y: 0 });
    undoRef.current = []; redoRef.current = []; undoInstancesRef.current = []; redoInstancesRef.current = []; undoRasterRef.current = []; redoRasterRef.current = []; undoRasterAnnotationsRef.current = []; redoRasterAnnotationsRef.current = []; undoRasterInstancesRef.current = []; redoRasterInstancesRef.current = []; undoOrderRef.current = []; redoOrderRef.current = []; sam2PromptHistoryRef.current = null; setSam2PromptHistory({ canUndo: false, canRedo: false }); setSelectedRasterMaskId(null); setRasterEditMode("select");
    Promise.all([getOriginalImage(image.id), getAnnotation(image.id, image.projectId), getProject(image.projectId), getImagesForProject(image.projectId)]).then(async ([blob, record, projectRecord, projectImages]) => {
      const siblingRecords = await Promise.all(projectImages.map(item => getAnnotation(item.id, image.projectId)));
      if (!blob) throw new Error("The original image could not be found in local storage.");
      source = await createImageBitmap(blob);
      if (cancelled) { source.close(); return; }
      bitmapRef.current = source;
      const legacyClasses = [...siblingRecords, record].flatMap(item => item?.classes ?? []);
      const mergedClasses = new Map<string, AnnotationClass>();
      legacyClasses.forEach(item => { if (!mergedClasses.has(item.id)) mergedClasses.set(item.id, item); });
      const nextClasses = ensureUniqueClassColors(projectRecord?.classes?.length ? projectRecord.classes : [...mergedClasses.values()]);
      if (!nextClasses.length) nextClasses.push(DEFAULT_CLASS);
      const nextInstances = record?.instances ?? [];
      let vectors = record?.vectorObjects ? record.vectorObjects.filter(validateVectorAnnotation) : [];
      if (!vectors.length && record?.polygons?.length) {
        vectors = record.polygons.map((p) => {
          const cls = nextClasses.find(c => c.value === p.classValue) ?? DEFAULT_CLASS;
          const now = Date.now();
          return { id: p.id, classId: cls.id, classValue: p.classValue, instanceId: p.instanceId, geometry: { type: "polygon" as const, points: p.points }, createdAt: now, updatedAt: now };
        });
      }
      if (!vectors.length && record?.mask) {
        let labels: Uint8Array;
        if (record.mask instanceof Blob) {
          const legacyBitmap = await createImageBitmap(record.mask);
          const c = document.createElement("canvas"); c.width = source.width; c.height = source.height;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) throw new Error("Could not migrate the legacy annotation.");
          ctx.drawImage(legacyBitmap, 0, 0); legacyBitmap.close();
          const pixels = ctx.getImageData(0, 0, source.width, source.height).data;
          labels = new Uint8Array(source.width * source.height);
          const colors = nextClasses.map(item => ({ value: item.value, rgb: item.color.replace("#","").match(/../g)?.map(v => parseInt(v,16)) ?? [255,112,72] }));
          for (let i=0;i<labels.length;i++) if (pixels[i*4+3] > 96) {
            let best=colors[0], distance=Infinity;
            for (const candidate of colors) { const d=(pixels[i*4]-candidate.rgb[0])**2+(pixels[i*4+1]-candidate.rgb[1])**2+(pixels[i*4+2]-candidate.rgb[2])**2; if(d<distance){distance=d;best=candidate;} }
            labels[i]=best?.value ?? 1;
          }
        } else labels = new Uint8Array(record.mask.slice(0));
        const legacyInstances = record.instanceMask ? new Uint32Array(record.instanceMask.slice(0)) : new Uint32Array(labels.length);
        vectors = vectorizeLegacyLabels(labels, legacyInstances, source.width, nextClasses, nextInstances);
        setSaveMessage("LEGACY MASK VECTORISED · SAVE TO UPGRADE");
      } else if (record) setSaveMessage(`SAVED ${new Date(record.updatedAt).toLocaleString()}`);
      vectors = vectors.filter(validateVectorAnnotation);
      const nextRasterMasks = (record?.rasterMasks ?? []).filter(item => item.id && item.classId && item.instanceId
        && item.mask?.width === source!.width && item.mask?.height === source!.height
        && item.mask.data instanceof Uint8Array && item.mask.data.length === source!.width * source!.height);
      const migratedVectors = nextRasterMasks
        .filter(mask => !vectors.some(vector => vector.instanceId === mask.instanceId))
        .flatMap(mask => vectorizeBinaryMask(mask.mask.data, mask.mask.width, mask.mask.height).map(points => ({
          id: crypto.randomUUID(), classId: mask.classId, classValue: mask.classValue, instanceId: mask.instanceId,
          geometry: { type: "polygon" as const, points }, createdAt: mask.createdAt, updatedAt: Date.now(),
        })));
      vectors = [...vectors, ...migratedVectors];
      if (migratedVectors.length) setSaveMessage("AI MASKS VECTORISED · SAVE TO UPGRADE");
      if (cancelled) { source.close(); return; }
      setClasses(nextClasses); setInstances(nextInstances); rasterMasksRef.current = nextRasterMasks; setRasterMasks(nextRasterMasks);
      annotationsRef.current = vectors; setAnnotations(vectors); 
      setActiveClassId(nextClasses[0]?.id ?? DEFAULT_CLASS.id);
      setBitmapReady(true); setLoading(false);
    }).catch((reason: unknown) => { if (!cancelled) { setError(reason instanceof Error ? reason.message : "Could not load image."); setLoading(false); } });
    return () => { cancelled = true; source?.close(); bitmapRef.current = null; };
  }, [image.id]);

  useEffect(() => {
    const el = viewportRef.current; if (!el) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setViewport({ width: entry.contentRect.width, height: entry.contentRect.height }); });
    observer.observe(el); return () => observer.disconnect();
  }, []);

  const fitScale = useMemo(() => bitmapReady && bitmapRef.current && viewport.width && viewport.height
    ? Math.min(viewport.width / bitmapRef.current.width, viewport.height / bitmapRef.current.height) : 1,
  [bitmapReady, viewport]);
  const imageRect = useMemo(() => {
    const bitmap = bitmapRef.current; if (!bitmap) return null;
    const scale = fitScale * zoom, width = bitmap.width * scale, height = bitmap.height * scale;
    return { x: (viewport.width-width)/2+offset.x, y: (viewport.height-height)/2+offset.y, width, height, scale };
  }, [fitScale, offset, viewport, zoom]);

  useEffect(() => {
    const canvas = imageCanvasRef.current, bitmap = bitmapRef.current, rect = imageRect;
    if (!canvas || !bitmap || !rect) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(viewport.width*dpr)); canvas.height = Math.max(1, Math.round(viewport.height*dpr));
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,viewport.width,viewport.height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap,rect.x,rect.y,rect.width,rect.height);
    if (showAnnotations) {
      for (const annotation of showAiAnnotations ? rasterMasks : []) {
        const hasVectorGeometry = annotations.some(vector => vector.instanceId === annotation.instanceId);
        if (hasVectorGeometry && !(annotation.id === selectedRasterMaskId && rasterEditMode !== "select")) continue;
        const color = classes.find(item => item.id === annotation.classId)?.color ?? DEFAULT_CLASS.color;
        const rgb = color.replace("#","").match(/../g)?.map(value => parseInt(value,16)) ?? [255,112,72];
        const overlay = document.createElement("canvas");
        overlay.width = annotation.mask.width; overlay.height = annotation.mask.height;
        const overlayContext = overlay.getContext("2d");
        if (!overlayContext) continue;
        const pixels = overlayContext.createImageData(overlay.width,overlay.height);
        for (let index=0; index<annotation.mask.data.length; index++) {
          if (annotation.mask.data[index] === 0) continue;
          const offset = index * 4;
          pixels.data[offset] = rgb[0]; pixels.data[offset+1] = rgb[1]; pixels.data[offset+2] = rgb[2]; pixels.data[offset+3] = annotation.id === selectedRasterMaskId ? 165 : 112;
        }
        overlayContext.putImageData(pixels,0,0);
        ctx.drawImage(overlay,rect.x,rect.y,rect.width,rect.height);
      }
    }
  }, [imageRect, viewport, rasterMasks, classes, showAnnotations, showAiAnnotations, selectedRasterMaskId, annotations, rasterEditMode]);

  const selectedRasterMask = rasterMasks.find(mask => mask.id === selectedRasterMaskId) ?? null;
  const selectedIdSet = new Set([...selectedIds, ...(selectedId ? [selectedId] : [])]);
  // Model-generated masks retain vector contours for export, but their contours are not node-editable.
  const modelGeneratedInstanceIds = new Set(rasterMasks.map(mask => mask.instanceId));
  const selectedAnnotations = annotations.filter(annotation => selectedIdSet.has(annotation.id) && (modelGeneratedInstanceIds.has(annotation.instanceId ?? "") ? showAiAnnotations : showManualAnnotations));
  const activeClass = classes.find(c => c.id === activeClassId) ?? DEFAULT_CLASS;
  const manualInstanceIds = new Set(annotations.filter(annotation => !modelGeneratedInstanceIds.has(annotation.instanceId ?? "")).map(annotation => annotation.instanceId).filter((id): id is string => Boolean(id)));
  const visibleInstances = instances.filter(instance => ((manualInstanceIds.has(instance.id) && showManualAnnotations) || (modelGeneratedInstanceIds.has(instance.id) && showAiAnnotations)) && (annotations.some(annotation => annotation.instanceId === instance.id) || rasterMasks.some(annotation => annotation.instanceId === instance.id)));
  const manualAnnotationCount = annotations.filter(annotation => !modelGeneratedInstanceIds.has(annotation.instanceId ?? "")).length;
  const aiAnnotationCount = rasterMasks.length;
  const imagePoint = (event: ReactPointerEvent<SVGSVGElement>): VectorPoint => {
    const bounds = event.currentTarget.getBoundingClientRect(), rect = imageRect;
    return { x: (event.clientX-bounds.left-(rect?.x ?? 0))/(rect?.scale ?? 1), y: (event.clientY-bounds.top-(rect?.y ?? 0))/(rect?.scale ?? 1) };
  };
  const makeAnnotation = (geometry: VectorGeometry): VectorAnnotation => {
    const now = Date.now(), instanceId = crypto.randomUUID();
    const instance: AnnotationInstance = { id: instanceId, value: instances.reduce((m,i)=>Math.max(m,i.value),0)+1, classValue: activeClass.value, name: `Object ${instances.length+1}` };
    setInstances(current => [...current,instance]);
    return { id: crypto.randomUUID(), classId: activeClass.id, classValue: activeClass.value, instanceId, geometry, createdAt: now, updatedAt: now };
  };
  const finishDraft = () => {
    const current = draftRef.current; if (!current) return;
    let geometry: VectorGeometry | null = null;
    if (current.tool === "polygon" && current.points.length >= 3) {
      const points = current.points.filter((point, index, all) => index === 0
        || Math.hypot(point.x - all[index - 1].x, point.y - all[index - 1].y) > 0.5);
      if (points.length > 2 && Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y) <= 0.5) points.pop();
      if (points.length >= 3) geometry = { type: "polygon", points };
    }
    if (current.tool === "polyline" && current.points.length >= 2) geometry = { type:"line", points: current.points, strokeWidth: 3 };
    if (current.tool === "rectangle" || current.tool === "circle" || current.tool === "ellipse") {
      const x=Math.min(current.start.x,current.end.x), y=Math.min(current.start.y,current.end.y), w=Math.abs(current.end.x-current.start.x), h=Math.abs(current.end.y-current.start.y);
      if (w>0.5 && h>0.5) geometry = current.tool==="rectangle" ? {type:"rectangle",x,y,width:w,height:h}
        : current.tool==="circle" ? {type:"circle",center:{x:x+w/2,y:y+h/2},radius:Math.min(w,h)/2}
        : {type:"ellipse",center:{x:x+w/2,y:y+h/2},radiusX:w/2,radiusY:h/2};
    }
    if (geometry) { const annotation=makeAnnotation(geometry); updateAnnotations([...annotationsRef.current,annotation]); }
    draftRef.current=null; setDraft(null);
  };

  function pushRasterHistory(snapshot = rasterMasksRef.current, annotationSnapshot = annotationsRef.current) {
    undoRasterRef.current.push(snapshot.map(item => ({ ...item, mask: { ...item.mask, data: item.mask.data.slice() } })));
    undoRasterAnnotationsRef.current.push(annotationSnapshot.map(item => structuredClone(item)));
    undoRasterInstancesRef.current.push(instances.map(item => structuredClone(item)));
    undoOrderRef.current.push("raster");
    trimUndoHistory();
    clearRedoHistory();
  }
  function paintRasterMask(mask: RasterMaskAnnotation, point: VectorPoint, erase: boolean) {
    const data = mask.mask.data.slice(), radius = rasterBrushSize / 2;
    const minX = Math.max(0, Math.floor(point.x - radius)), maxX = Math.min(mask.mask.width - 1, Math.ceil(point.x + radius));
    const minY = Math.max(0, Math.floor(point.y - radius)), maxY = Math.min(mask.mask.height - 1, Math.ceil(point.y + radius));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) if ((x-point.x)**2+(y-point.y)**2 <= radius**2) data[y*mask.mask.width+x] = erase ? 0 : 1;
    return { ...mask, mask: { ...mask.mask, data }, updatedAt: Date.now() };
  }
  function commitRasterMasks(next: RasterMaskAnnotation[], history = true) {
    if (history) pushRasterHistory();
    rasterMasksRef.current = next; setRasterMasks(next); setSaveMessage("UNSAVED CHANGES");
  }

  function syncVectorGeometryFromRaster(mask: RasterMaskAnnotation) {
    const now = Date.now();
    const contours = vectorizeBinaryMask(mask.mask.data, mask.mask.width, mask.mask.height);
    const objects: VectorAnnotation[] = contours.map(points => ({
      id: crypto.randomUUID(), classId: mask.classId, classValue: mask.classValue,
      instanceId: mask.instanceId, geometry: { type: "polygon", points },
      createdAt: mask.createdAt, updatedAt: now,
    }));
    const next = [...annotationsRef.current.filter(item => item.instanceId !== mask.instanceId), ...objects];
    annotationsRef.current = next; setAnnotations(next);
    return next;
  }

  function handlePointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    const additiveSelection = event.ctrlKey || event.metaKey;
    // macOS can report Ctrl+click as a secondary-button pointer event.
    if ((event.button !== 0 && !(additiveSelection && event.button === 2)) || !bitmapRef.current) return;
    if (additiveSelection) event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    if(event.pointerType==="touch"){
      touchPointersRef.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(touchPointersRef.current.size>=2){
        const points=[...touchPointersRef.current.values()], bounds=event.currentTarget.getBoundingClientRect();
        const midpoint={x:(points[0].x+points[1].x)/2-bounds.left,y:(points[0].y+points[1].y)/2-bounds.top};
        pinchRef.current={distance:Math.max(1,Math.hypot(points[0].x-points[1].x,points[0].y-points[1].y)),zoom,offset,midpoint};
        dragRef.current=null;draftRef.current=null;setDraft(null);setMarquee(null);setVertexPreview(null);
        return;
      }
    }
    const point=imagePoint(event);
    if (rasterEditMode !== "select") {
      setCursor(point);
      const bitmap = bitmapRef.current;
      const insideImage = !!bitmap && point.x >= 0 && point.y >= 0 && point.x < bitmap.width && point.y < bitmap.height;
      if (!insideImage) return;
      const target = rasterMasksRef.current.find(mask => mask.id === selectedRasterMaskId);
      if (!target) { setError("Select a raster mask before refining it."); return; }
      pushRasterHistory();
      const painted = paintRasterMask(target, point, rasterEditMode === "erase");
      rasterMasksRef.current = rasterMasksRef.current.map(mask => mask.id === target.id ? painted : mask);
      setRasterMasks([...rasterMasksRef.current]);
      dragRef.current = { pointerId: event.pointerId, kind: "raster-brush", start: point, last: point, originalRaster: target, moved: true };
      setSaveMessage("MASK REFINEMENT · UNSAVED"); return;
    }
    if (tool==="pan") { dragRef.current={pointerId:event.pointerId,kind:"pan",start:{x:event.clientX,y:event.clientY},last:{x:event.clientX,y:event.clientY}}; return; }
    const bitmap=bitmapRef.current;
    const inside=!!bitmap&&point.x>=0&&point.y>=0&&point.x<bitmap.width&&point.y<bitmap.height;
    if(!inside)return;
    if (tool==="point") { const annotation=makeAnnotation({type:"point",center:point,radius:2}); updateAnnotations([...annotationsRef.current,annotation]); return; }
    if (tool==="polygon" || tool==="polyline") {
      const current=draftRef.current;
      if (tool === "polygon" && current?.tool === "polygon" && current.points.length >= 3
        && Math.hypot(current.points[0].x - point.x, current.points[0].y - point.y) <= 10 / (imageRect?.scale ?? 1)) {
        finishDraft();
        return;
      }
      const next = current && current.tool===tool ? {...current,points:[...current.points,point]} as Draft : {tool,points:[point]} as Draft;
      draftRef.current=next; setDraft(next); return;
    }
    if (tool==="rectangle" || tool==="circle" || tool==="ellipse") { const next={tool,start:point,end:point} as Draft; draftRef.current=next; setDraft(next); return; }
    const tolerance=8/(imageRect?.scale ?? 1);
    // Model-generated contours belong to their raster mask, not to the independently selectable vector stack.
    // Resolve only editable vectors in reverse paint order so a foreground vector wins over a mask underneath.
    const modelMaskInstanceIds = new Set(rasterMasksRef.current.map(mask => mask.instanceId));
    const topmostVectorHit=findTopmostVectorAt(
      annotationsRef.current.filter(annotation => !annotation.instanceId || !modelMaskInstanceIds.has(annotation.instanceId)),
      point,
      tolerance,
    );
    const rasterHit = [...rasterMasksRef.current].reverse().find(mask => mask.mask.data[Math.floor(point.y) * mask.mask.width + Math.floor(point.x)] > 0);
    if (!event.ctrlKey && !event.metaKey) {
      const editableSelection = selectedAnnotations.filter(candidate =>
        topmostVectorHit ? candidate.id === topmostVectorHit.id : !rasterHit,
      );
      for (const candidate of [...editableSelection].reverse()) {
        const handle=geometryHandles(candidate.geometry).find(item=>Math.hypot(item.point.x-point.x,item.point.y-point.y)<=tolerance);
        if(handle){
          setSelectedId(candidate.id);
          dragRef.current={pointerId:event.pointerId,kind:"resize",start:point,last:point,annotationId:candidate.id,handle:handle.key,original:structuredClone(candidate)};
          return;
        }
      }
      for (const candidate of [...editableSelection].reverse()) {
        if(candidate.geometry.type!=="polygon" && candidate.geometry.type!=="line") continue;
        const vertex=candidate.geometry.points.findIndex(p=>Math.hypot(p.x-point.x,p.y-point.y)<=tolerance);
        if(vertex>=0){
          setSelectedId(candidate.id);
          dragRef.current={pointerId:event.pointerId,kind:"vertex",start:point,last:point,annotationId:candidate.id,vertexIndex:vertex,original:structuredClone(candidate)};
          return;
        }
      }
    }
    if (rasterHit && !topmostVectorHit) {
      const rasterVectors = annotationsRef.current.filter(item => item.instanceId === rasterHit.instanceId);
      if (additiveSelection) {
        const alreadySelected = selectedRasterMaskId === rasterHit.id;
        const nextMaskId = alreadySelected ? null : rasterHit.id;
        const nextIds = alreadySelected
          ? selectedIds.filter(id => !rasterVectors.some(item => item.id === id))
          : [...new Set([...selectedIds, ...rasterVectors.map(item => item.id)])];
        setSelectedRasterMaskId(nextMaskId);
        setSelectedIds(nextIds);
        setSelectedId(nextIds[nextIds.length - 1] ?? null);
        return;
      }
      const groupIds = selectedIds.includes(rasterVectors[0]?.id) ? selectedIds : rasterVectors.map(item => item.id);
      const groupVectors = annotationsRef.current.filter(item => groupIds.includes(item.id));
      setSelectedRasterMaskId(rasterHit.id);
      setSelectedIds(groupIds);
      setSelectedId(groupIds[groupIds.length - 1] ?? null);
      dragRef.current = {
        pointerId: event.pointerId, kind: "move", start: point, last: point,
        annotationId: groupVectors[groupVectors.length - 1]?.id ?? rasterVectors[0]?.id,
        original: structuredClone(groupVectors[groupVectors.length - 1] ?? rasterVectors[0]),
        originals: groupVectors.map(item => structuredClone(item)),
        originalRaster: { ...rasterHit, mask: { ...rasterHit.mask, data: rasterHit.mask.data.slice() } },
      };
      return;
    }
    if (!rasterHit && !topmostVectorHit && !event.ctrlKey && !event.metaKey) setSelectedRasterMaskId(null);
    const hit=topmostVectorHit;
    if(event.ctrlKey || event.metaKey){if(hit){const next=selectedIds.includes(hit.id)?selectedIds.filter(id=>id!==hit.id):[...selectedIds,hit.id];setSelectedIds(next);setSelectedId(next[next.length-1]??null);}return;}
    if(hit){
      const group=selectedIds.includes(hit.id)?annotationsRef.current.filter(item=>selectedIds.includes(item.id)):[hit];
      const rasterSelection = selectedRasterMaskId ? rasterMasksRef.current.find(mask=>mask.id===selectedRasterMaskId) : undefined;
      if(!selectedIds.includes(hit.id)){setSelectedId(hit.id);setSelectedIds([hit.id]);setSelectedRasterMaskId(null);}
      dragRef.current={
        pointerId:event.pointerId,kind:"move",start:point,last:point,annotationId:hit.id,
        original:structuredClone(hit),originals:group.map(item=>structuredClone(item)),
        originalRaster:rasterSelection?{...rasterSelection,mask:{...rasterSelection.mask,data:rasterSelection.mask.data.slice()}}:undefined,
      };
      return;
    }
    setSelectedId(null);setSelectedIds([]);setMarquee({x:point.x,y:point.y,width:0,height:0});
    dragRef.current={pointerId:event.pointerId,kind:"marquee",start:point,last:point};
  }

  function handlePointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    if (!bitmapRef.current) return;
    if(event.pointerType==="touch"&&touchPointersRef.current.has(event.pointerId)){
      touchPointersRef.current.set(event.pointerId,{x:event.clientX,y:event.clientY});
      const pointers=[...touchPointersRef.current.values()];
      if(pinchRef.current&&pointers.length>=2){
        const bounds=event.currentTarget.getBoundingClientRect(), pinch=pinchRef.current;
        const midpoint={x:(pointers[0].x+pointers[1].x)/2-bounds.left,y:(pointers[0].y+pointers[1].y)/2-bounds.top};
        const distance=Math.max(1,Math.hypot(pointers[0].x-pointers[1].x,pointers[0].y-pointers[1].y));
        const nextZoom=Math.min(MAX_ZOOM,Math.max(MIN_ZOOM,pinch.zoom*distance/pinch.distance)),ratio=nextZoom/pinch.zoom;
        setOffset({x:midpoint.x-viewport.width/2-(pinch.midpoint.x-viewport.width/2-pinch.offset.x)*ratio,y:midpoint.y-viewport.height/2-(pinch.midpoint.y-viewport.height/2-pinch.offset.y)*ratio});
        setZoom(nextZoom);return;
      }
    }
    const rawPoint=imagePoint(event);
    const point={x:Math.max(0,Math.min(bitmapRef.current.width,rawPoint.x)),y:Math.max(0,Math.min(bitmapRef.current.height,rawPoint.y))};
    // Keep the brush preview in canvas coordinates, even when the pointer is outside the image.
    setCursor(rasterEditMode !== "select" ? rawPoint : point);
    const drag=dragRef.current;
    if(drag?.pointerId===event.pointerId){
      if(drag.kind==="pan"){const deltaX=event.clientX-drag.last.x,deltaY=event.clientY-drag.last.y;drag.last={x:event.clientX,y:event.clientY};setOffset(v=>({x:v.x+deltaX,y:v.y+deltaY}));return;}
      if(drag.kind==="raster-move" && drag.originalRaster){
        const original=drag.originalRaster;
        let minX=original.mask.width,minY=original.mask.height,maxX=-1,maxY=-1;
        for(let y=0;y<original.mask.height;y++)for(let x=0;x<original.mask.width;x++)if(original.mask.data[y*original.mask.width+x]){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
        if(maxX<0)return;
        const requestedX=Math.round(point.x-drag.start.x),requestedY=Math.round(point.y-drag.start.y);
        const dx=Math.max(-minX,Math.min(original.mask.width-1-maxX,requestedX));
        const dy=Math.max(-minY,Math.min(original.mask.height-1-maxY,requestedY));
        const data=new Uint8Array(original.mask.data.length);
        for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++)if(original.mask.data[y*original.mask.width+x])data[(y+dy)*original.mask.width+x+dx]=1;
        const moved={...original,mask:{...original.mask,data},updatedAt:Date.now()};
        rasterMasksRef.current=rasterMasksRef.current.map(mask=>mask.id===original.id?moved:mask);setRasterMasks([...rasterMasksRef.current]);
        const delta={x:dx,y:dy};
        const originalVectors=drag.originalVectors??[];
        if(originalVectors.length){
          const translated=new Map(originalVectors.map(item=>[item.id,translateVectorAnnotation(item,delta)]));
          const nextVectors=annotationsRef.current.map(item=>translated.get(item.id)??item);
          annotationsRef.current=nextVectors;setAnnotations(nextVectors);
        }
        drag.moved=dx!==0||dy!==0;return;
      }
      if(drag.kind==="raster-brush" && drag.originalRaster){
        const current=rasterMasksRef.current.find(mask=>mask.id===drag.originalRaster!.id);if(!current)return;
        const insideImage=rawPoint.x>=0&&rawPoint.y>=0&&rawPoint.x<bitmapRef.current.width&&rawPoint.y<bitmapRef.current.height;
        if(!insideImage){drag.last=rawPoint;return;}
        const dx=rawPoint.x-drag.last.x,dy=rawPoint.y-drag.last.y,steps=Math.max(1,Math.ceil(Math.hypot(dx,dy)/Math.max(1,rasterBrushSize/4)));let next=current;
        for(let step=1;step<=steps;step++)next=paintRasterMask(next,{x:drag.last.x+dx*step/steps,y:drag.last.y+dy*step/steps},rasterEditMode==="erase");
        rasterMasksRef.current=rasterMasksRef.current.map(mask=>mask.id===next.id?next:mask);setRasterMasks([...rasterMasksRef.current]);drag.last=rawPoint;return;
      }
      if(drag.kind==="resize" && drag.original && drag.annotationId && drag.handle){const next=resizeVectorObject(drag.original,drag.handle,point);annotationsRef.current=annotationsRef.current.map(a=>a.id===drag.annotationId?next:a);setAnnotations([...annotationsRef.current]);drag.moved=true;return;}
      if(drag.kind==="move" && drag.original && drag.annotationId){
        let delta={x:point.x-drag.start.x,y:point.y-drag.start.y};
        if(drag.originalRaster){
          const original=drag.originalRaster;
          let minX=original.mask.width,minY=original.mask.height,maxX=-1,maxY=-1;
          for(let y=0;y<original.mask.height;y++)for(let x=0;x<original.mask.width;x++)if(original.mask.data[y*original.mask.width+x]){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
          if(maxX>=0){
            const dx=Math.max(-minX,Math.min(original.mask.width-1-maxX,Math.round(delta.x)));
            const dy=Math.max(-minY,Math.min(original.mask.height-1-maxY,Math.round(delta.y)));
            delta={x:dx,y:dy};
            const data=new Uint8Array(original.mask.data.length);
            for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++)if(original.mask.data[y*original.mask.width+x])data[(y+dy)*original.mask.width+x+dx]=1;
            const moved={...original,mask:{...original.mask,data},updatedAt:Date.now()};
            rasterMasksRef.current=rasterMasksRef.current.map(mask=>mask.id===original.id?moved:mask);
            setRasterMasks([...rasterMasksRef.current]);
          }
        }
        const originals=drag.originals??[drag.original];
        const byId=new Map(originals.map(original=>[original.id,translateVectorAnnotation(original,delta)]));
        annotationsRef.current=annotationsRef.current.map(a=>byId.get(a.id)??a);
        setAnnotations([...annotationsRef.current]);
        drag.moved=delta.x!==0||delta.y!==0;return;
      }
      if(drag.kind==="vertex" && drag.original && drag.annotationId && drag.vertexIndex!==undefined){const next=moveVectorVertex(drag.original,drag.vertexIndex,point);annotationsRef.current=annotationsRef.current.map(a=>a.id===drag.annotationId?next:a);setAnnotations([...annotationsRef.current]);setVertexPreview({id:drag.annotationId,index:drag.vertexIndex,point});drag.moved=true;return;}
      if(drag.kind==="marquee"){setMarquee({x:Math.min(drag.start.x,point.x),y:Math.min(drag.start.y,point.y),width:Math.abs(point.x-drag.start.x),height:Math.abs(point.y-drag.start.y)});return;}
    }
    const current=draftRef.current;
    if(current && "start" in current){const next={...current,end:point};draftRef.current=next;setDraft(next);}
    else if(current && "points" in current){setDraft(current);}
  }

  function handlePointerUp(event: ReactPointerEvent<SVGSVGElement>) {
    if(event.pointerType==="touch")touchPointersRef.current.delete(event.pointerId);
    if(pinchRef.current){
      if(touchPointersRef.current.size<2)pinchRef.current=null;
      if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }
    const drag=dragRef.current;
    if(drag?.pointerId===event.pointerId){
      if(drag.kind==="raster-brush" && drag.originalRaster){
        const updated=rasterMasksRef.current.find(mask=>mask.id===drag.originalRaster!.id);
        if(updated)syncVectorGeometryFromRaster(updated);
      }
      if(drag.kind==="raster-move" && drag.moved && drag.originalRaster){
        const originalVectors = new Map((drag.originalVectors ?? []).map(item => [item.id, item]));
        const previousVectors = annotationsRef.current.map(item => originalVectors.get(item.id) ?? item);
        pushRasterHistory(
          rasterMasksRef.current.map(mask => mask.id === drag.originalRaster!.id ? drag.originalRaster! : mask),
          previousVectors,
        );
        setSaveMessage("UNSAVED CHANGES");
      }
      if(drag.kind==="move" && drag.moved && drag.originalRaster){
        const originals=new Map((drag.originals??[]).map(item=>[item.id,item]));
        const previousVectors=annotationsRef.current.map(item=>originals.get(item.id)??item);
        pushRasterHistory(
          rasterMasksRef.current.map(mask=>mask.id===drag.originalRaster!.id?drag.originalRaster!:mask),
          previousVectors,
        );
        setSaveMessage("UNSAVED CHANGES");
      } else if(drag.kind==="move" || drag.kind==="vertex" || drag.kind==="resize"){
        if(drag.moved){const originals=new Map((drag.originals??(drag.original?[drag.original]:[])).map(item=>[item.id,item]));pushVectorHistory(annotationsRef.current.map(a=>originals.has(a.id)?originals.get(a.id)!:a));setSaveMessage("UNSAVED CHANGES");}
        setVertexPreview(null);
      }
      if(drag.kind==="marquee" && marquee){
        const found=annotationsRef.current.filter(a=>{const b=getVectorBounds(a.geometry);return b.x+b.width>=marquee.x&&b.x<=marquee.x+marquee.width&&b.y+b.height>=marquee.y&&b.y<=marquee.y+marquee.height;});
        const ids=found.map(item=>item.id);setSelectedIds(ids);setSelectedId(ids[ids.length-1]??null);setMarquee(null);
      }
      dragRef.current=null;
    }
    if(draftRef.current && "start" in draftRef.current) finishDraft();
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function undo(){if(sam2PromptHistoryRef.current?.canUndo){sam2PromptHistoryRef.current.undo();return;}const kind=undoOrderRef.current.pop();if(!kind)return;if(kind==="raster"){const previous=undoRasterRef.current.pop();if(!previous)return;const previousAnnotations=undoRasterAnnotationsRef.current.pop()??annotationsRef.current;const previousInstances=undoRasterInstancesRef.current.pop()??instances;redoRasterRef.current.push(rasterMasksRef.current.map(item=>({...item,mask:{...item.mask,data:item.mask.data.slice()}})));redoRasterAnnotationsRef.current.push(annotationsRef.current.map(item=>structuredClone(item)));redoRasterInstancesRef.current.push(instances.map(item=>structuredClone(item)));redoOrderRef.current.push("raster");rasterMasksRef.current=previous;setRasterMasks(previous);annotationsRef.current=previousAnnotations;setAnnotations(previousAnnotations);setInstances(previousInstances);}else{const previous=undoRef.current.pop();if(!previous)return;const previousInstances=undoInstancesRef.current.pop()??instances;redoRef.current.push(annotationsRef.current.map(item=>structuredClone(item)));redoInstancesRef.current.push(instances.map(item=>structuredClone(item)));redoOrderRef.current.push("vector");annotationsRef.current=previous;setAnnotations(previous);setInstances(previousInstances);}setSelectedRasterMaskId(null);setSelectedId(null);setSelectedIds([]);setSaveMessage("UNSAVED CHANGES");}
  function redo(){if(sam2PromptHistoryRef.current?.canRedo){sam2PromptHistoryRef.current.redo();return;}const kind=redoOrderRef.current.pop();if(!kind)return;if(kind==="raster"){const next=redoRasterRef.current.pop();if(!next)return;const nextAnnotations=redoRasterAnnotationsRef.current.pop()??annotationsRef.current;const nextInstances=redoRasterInstancesRef.current.pop()??instances;undoRasterRef.current.push(rasterMasksRef.current.map(item=>({...item,mask:{...item.mask,data:item.mask.data.slice()}})));undoRasterAnnotationsRef.current.push(annotationsRef.current.map(item=>structuredClone(item)));undoRasterInstancesRef.current.push(instances.map(item=>structuredClone(item)));undoOrderRef.current.push("raster");rasterMasksRef.current=next;setRasterMasks(next);annotationsRef.current=nextAnnotations;setAnnotations(nextAnnotations);setInstances(nextInstances);}else{const next=redoRef.current.pop();if(!next)return;const nextInstances=redoInstancesRef.current.pop()??instances;undoRef.current.push(annotationsRef.current.map(item=>structuredClone(item)));undoInstancesRef.current.push(instances.map(item=>structuredClone(item)));undoOrderRef.current.push("vector");annotationsRef.current=next;setAnnotations(next);setInstances(nextInstances);}setSelectedRasterMaskId(null);setSelectedId(null);setSelectedIds([]);setSaveMessage("UNSAVED CHANGES");}
  function copySelected(){const bitmap=bitmapRef.current;const selected=annotationsRef.current.filter(item=>selectedIds.includes(item.id));if(!selected.length||!bitmap)return;const classNames=Object.fromEntries(selected.map(item=>[item.classId,classes.find(cls=>cls.id===item.classId)?.name??"Foreground"]));writeVectorClipboard({annotations:selected.map(item=>structuredClone(item)),sourceWidth:bitmap.width,sourceHeight:bitmap.height,classNames});setSaveMessage(selected.length+" VECTOR"+(selected.length===1?"":"S")+" COPIED · AVAILABLE ACROSS IMAGES");}
  function pasteCopied(){const payload=readVectorClipboard(),bitmap=bitmapRef.current;if(!payload||!bitmapReady||!bitmap||saving)return;let nextValue=instances.reduce((max,item)=>Math.max(max,item.value),0)+1;const newInstances:AnnotationInstance[]=[];const now=Date.now();const copies=payload.annotations.map(annotation=>{const className=payload.classNames[annotation.classId]??"Foreground";const cls=classes.find(item=>item.id===annotation.classId)??classes.find(item=>item.name.toLocaleLowerCase()===className.toLocaleLowerCase())??activeClass;const instanceId=crypto.randomUUID();const scaled=fitClipboardVectorToImage(annotation,payload.sourceWidth,payload.sourceHeight,bitmap.width,bitmap.height);const copy:VectorAnnotation={...structuredClone(scaled),id:crypto.randomUUID(),classId:cls.id,classValue:cls.value,instanceId,createdAt:now,updatedAt:now};const value=nextValue++;newInstances.push({id:instanceId,value,classValue:cls.value,name:"Object "+value});return copy;});const bounds=copies.map(item=>getVectorBounds(item.geometry));const minX=Math.min(...bounds.map(item=>item.x)),minY=Math.min(...bounds.map(item=>item.y)),maxX=Math.max(...bounds.map(item=>item.x+item.width)),maxY=Math.max(...bounds.map(item=>item.y+item.height));const deltaX=Math.max(0,Math.min(Math.max(0,bitmap.width-(maxX-minX)),minX+12))-minX;const deltaY=Math.max(0,Math.min(Math.max(0,bitmap.height-(maxY-minY)),minY+12))-minY;const pasted=copies.map(item=>translateVectorAnnotation(item,{x:deltaX,y:deltaY}));setInstances(current=>[...current,...newInstances]);updateAnnotations([...annotationsRef.current,...pasted]);setSelectedIds(pasted.map(item=>item.id));setSelectedId(pasted[pasted.length-1]?.id??null);setSaveMessage(pasted.length+" VECTOR"+(pasted.length===1?"":"S")+" PASTED · UNSAVED");}
  function deleteSelected(){
    if(!selectedIds.length&&!selectedRasterMaskId)return;
    const selectedVectorIds = new Set(selectedIds);
    const selectedInstanceIds = new Set(
      annotationsRef.current
        .filter(annotation => selectedVectorIds.has(annotation.id) && annotation.instanceId)
        .map(annotation => annotation.instanceId as string),
    );
    const masksToDelete = rasterMasksRef.current.filter(mask =>
      mask.id === selectedRasterMaskId || selectedInstanceIds.has(mask.instanceId),
    );

    if(masksToDelete.length){
      // AI-generated vectors are contours linked to a source raster mask.
      // Remove both layers in one history entry so undo restores the full mask.
      pushRasterHistory();
      const maskIds = new Set(masksToDelete.map(mask => mask.id));
      const maskInstanceIds = new Set(masksToDelete.map(mask => mask.instanceId));
      const nextAnnotations = annotationsRef.current.filter(item =>
        !selectedVectorIds.has(item.id) && !maskInstanceIds.has(item.instanceId ?? ""),
      );
      const nextMasks = rasterMasksRef.current.filter(mask => !maskIds.has(mask.id));
      annotationsRef.current = nextAnnotations;
      setAnnotations(nextAnnotations);
      rasterMasksRef.current = nextMasks;
      setRasterMasks(nextMasks);
      setSelectedRasterMaskId(null);
      setSelectedIds([]);
      setSelectedId(null);
      setSaveMessage("UNSAVED CHANGES");
      return;
    }

    if(!selectedIds.length)return;
    updateAnnotations(annotationsRef.current.filter(annotation => !selectedVectorIds.has(annotation.id)));
    setSelectedId(null);
    setSelectedIds([]);
  }
  function clearAll(){if(!annotationsRef.current.length&&!rasterMasksRef.current.length)return;pushRasterHistory();updateAnnotations([],false);commitRasterMasks([],false);setSelectedRasterMaskId(null);setSelectedId(null);setSelectedIds([]);setSaveMessage("UNSAVED CHANGES");}
  function addClass(){const name=className.trim();if(!name||classes.length>=255||classes.some(c=>c.name.toLowerCase()===name.toLowerCase()))return;const cls={id:crypto.randomUUID(),value:Math.max(...classes.map(c=>c.value),0)+1,name,color:getUniqueClassColor(classes)};setClasses(v=>[...v,cls]);setActiveClassId(cls.id);setClassName("");setSaveMessage("UNSAVED CHANGES");}
  function updateClassColor(classId:string,color:string){if(classes.some(item=>item.id!==classId&&item.color.toLowerCase()===color.toLowerCase())){setError("Each class must have a unique color. Choose a color not used by another class.");return;}setClasses(current=>current.map(item=>item.id===classId?{...item,color}:item));setError("");setSaveMessage("UNSAVED CHANGES");}
  function startClassEdit(item:AnnotationClass){setEditingClassId(item.id);setEditingClassName(item.name);}
  function cancelClassEdit(){setEditingClassId(null);setEditingClassName("");}
  function commitClassEdit(){
    const name=editingClassName.trim();if(!editingClassId||!name)return;
    const duplicate=classes.find(item=>item.id!==editingClassId&&item.name.trim().toLocaleLowerCase()===name.toLocaleLowerCase());
    if(duplicate){
      const source=classes.find(item=>item.id===editingClassId);
      if(source){setClassPendingMerge({source,target:duplicate});setError("");}
      return;
    }
    setClasses(current=>current.map(item=>item.id===editingClassId?{...item,name}:item));cancelClassEdit();setError("");setSaveMessage("UNSAVED CHANGES");
  }
  async function confirmMergeClass(){
    const pending=classPendingMerge;if(!pending||classMergeBusy)return;
    setClassMergeBusy(true);setError("");
    try{
      const {source,target}=pending;
      const nextClasses=classes.filter(item=>item.id!==source.id);
      const projectImages=await getImagesForProject(image.projectId);
      const records:StoredAnnotationRecord[]=[];
      const remapVector=(annotation:VectorAnnotation):VectorAnnotation=>annotation.classId===source.id||annotation.classValue===source.value
        ?{...annotation,classId:target.id,classValue:target.value,updatedAt:Date.now()}:annotation;
      const nextAnnotations=annotationsRef.current.map(remapVector);
      const remapRaster=(item:RasterMaskAnnotation):RasterMaskAnnotation=>item.classId===source.id||item.classValue===source.value?{...item,classId:target.id,classValue:target.value,updatedAt:Date.now()}:item;
      const nextRasterMasks=rasterMasksRef.current.map(remapRaster);
      const nextInstances=instances.map(instance=>instance.classValue===source.value?{...instance,classValue:target.value}:instance);
      for(const projectImage of projectImages){
        const stored=await getAnnotation(projectImage.id, image.projectId);
        if(projectImage.id===image.id){
          records.push({id:image.id,imageId:image.id,width:bitmapRef.current?.width??image.width,height:bitmapRef.current?.height??image.height,classes:nextClasses,instances:nextInstances,vectorObjects:nextAnnotations,rasterMasks:nextRasterMasks,updatedAt:Date.now()});
          continue;
        }
        if(!stored)continue;
        const record:StoredAnnotationRecord={...stored,classes:nextClasses,updatedAt:Date.now()};
        if(record.vectorObjects)record.vectorObjects=record.vectorObjects.map(remapVector);
        if(record.rasterMasks)record.rasterMasks=record.rasterMasks.map(remapRaster);
        if(record.polygons)record.polygons=record.polygons.map(polygon=>polygon.classValue===source.value?{...polygon,classValue:target.value}:polygon);
        if(record.instances)record.instances=record.instances.map(instance=>instance.classValue===source.value?{...instance,classValue:target.value}:instance);
        if(record.mask instanceof ArrayBuffer){
          const mask=new Uint8Array(record.mask.slice(0));
          for(let index=0;index<mask.length;index++)if(mask[index]===source.value)mask[index]=target.value;
          record.mask=mask.buffer;
        }else if(record.mask instanceof Blob){
          const legacyBitmap=await createImageBitmap(record.mask);
          const canvas=document.createElement("canvas");canvas.width=legacyBitmap.width;canvas.height=legacyBitmap.height;
          const context=canvas.getContext("2d",{willReadFrequently:true});
          if(!context){legacyBitmap.close();throw new Error("Could not update a legacy annotation mask during class merge.");}
          context.drawImage(legacyBitmap,0,0);legacyBitmap.close();
          const pixels=context.getImageData(0,0,canvas.width,canvas.height);
          const palette=classes.map(item=>({id:item.id,color:item.color.replace("#","").match(/../g)?.map(value=>parseInt(value,16))??[255,112,72]}));
          const targetRgb=target.color.replace("#","").match(/../g)?.map(value=>parseInt(value,16))??[255,112,72];
          for(let index=0;index<pixels.data.length;index+=4){
            if(pixels.data[index+3]===0)continue;
            let nearest=palette[0],distance=Infinity;
            for(const candidate of palette){const delta=(pixels.data[index]-candidate.color[0])**2+(pixels.data[index+1]-candidate.color[1])**2+(pixels.data[index+2]-candidate.color[2])**2;if(delta<distance){distance=delta;nearest=candidate;}}
            if(nearest?.id===source.id){pixels.data[index]=targetRgb[0];pixels.data[index+1]=targetRgb[1];pixels.data[index+2]=targetRgb[2];}
          }
          context.putImageData(pixels,0,0);
          record.mask=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("Could not save the merged legacy annotation mask.")),"image/png"));
        }
        records.push(record);
      }
      if(!records.some(record=>record.id===image.id))records.push({id:image.id,imageId:image.id,width:image.width,height:image.height,classes:nextClasses,instances:nextInstances,vectorObjects:nextAnnotations,rasterMasks:nextRasterMasks,updatedAt:Date.now()});
      await mergeProjectClassData(image.projectId,nextClasses,records);
      annotationsRef.current=nextAnnotations;setAnnotations(nextAnnotations);rasterMasksRef.current=nextRasterMasks;setRasterMasks(nextRasterMasks);setInstances(nextInstances);setClasses(nextClasses);
      if(activeClassId===source.id)setActiveClassId(target.id);
      if(selectedId&&!nextAnnotations.some(item=>item.id===selectedId))setSelectedId(null);
      setEditingClassId(null);setEditingClassName("");setClassPendingMerge(null);
      setSaveMessage("CLASSES MERGED · PROJECT SAVED");
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not merge the classes across this project.");}
    finally{setClassMergeBusy(false);}
  }
  function deleteClass(classId:string){if(classes.length<=1){setError("A project must have at least one class.");return;}const removed=classes.find(item=>item.id===classId);if(removed)setClassPendingDelete(removed);}
  async function confirmDeleteClass(){const removed=classPendingDelete;if(!removed||classDeleteBusy)return;setClassDeleteBusy(true);setError("");try{
    const nextClasses=classes.filter(item=>item.id!==removed.id);
    const projectImages=await getImagesForProject(image.projectId);
    const records:StoredAnnotationRecord[]=[];
    const currentAnnotations=annotationsRef.current.filter(item=>item.classId!==removed.id&&item.classValue!==removed.value);
    const currentRasterMasks=rasterMasksRef.current.filter(item=>item.classId!==removed.id&&item.classValue!==removed.value);
    const currentInstances=instances.filter(item=>item.classValue!==removed.value);
    for(const projectImage of projectImages){
      const stored=await getAnnotation(projectImage.id, image.projectId);
      if(projectImage.id===image.id){
        records.push({id:image.id,imageId:image.id,width:bitmapRef.current?.width??image.width,height:bitmapRef.current?.height??image.height,classes:nextClasses,instances:currentInstances,vectorObjects:currentAnnotations,rasterMasks:currentRasterMasks,updatedAt:Date.now()});
        continue;
      }
      if(!stored)continue;
      const record:StoredAnnotationRecord={...stored,classes:nextClasses,updatedAt:Date.now()};
      if(record.vectorObjects)record.vectorObjects=record.vectorObjects.filter(item=>item.classId!==removed.id&&item.classValue!==removed.value);
      if(record.rasterMasks)record.rasterMasks=record.rasterMasks.filter(item=>item.classId!==removed.id&&item.classValue!==removed.value);
      if(record.polygons)record.polygons=record.polygons.filter(item=>item.classValue!==removed.value);
      if(record.instances)record.instances=record.instances.filter(item=>item.classValue!==removed.value);
      if(record.mask instanceof Blob){
        const legacyBitmap=await createImageBitmap(record.mask);
        const canvas=document.createElement("canvas");canvas.width=legacyBitmap.width;canvas.height=legacyBitmap.height;
        const context=canvas.getContext("2d",{willReadFrequently:true});if(!context){legacyBitmap.close();throw new Error("Could not update a legacy annotation mask.");}
        context.drawImage(legacyBitmap,0,0);legacyBitmap.close();
        const pixels=context.getImageData(0,0,canvas.width,canvas.height);const palette=classes.map(item=>({id:item.id,color:item.color.replace("#","").match(/../g)?.map(value=>parseInt(value,16))??[255,112,72]}));const removedPixels=new Uint8Array(canvas.width*canvas.height);
        for(let index=0;index<pixels.data.length;index+=4){if(pixels.data[index+3]===0)continue;let nearest=palette[0],distance=Infinity;for(const candidate of palette){const delta=(pixels.data[index]-candidate.color[0])**2+(pixels.data[index+1]-candidate.color[1])**2+(pixels.data[index+2]-candidate.color[2])**2;if(delta<distance){distance=delta;nearest=candidate;}}if(nearest?.id===removed.id){pixels.data[index+3]=0;removedPixels[index/4]=1;}}
        if(record.instanceMask){const instanceMask=new Uint32Array(record.instanceMask.slice(0));for(let index=0;index<removedPixels.length&&index<instanceMask.length;index++)if(removedPixels[index])instanceMask[index]=0;record.instanceMask=instanceMask.buffer;}
        context.putImageData(pixels,0,0);record.mask=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("Could not update a legacy annotation mask.")),"image/png"));
      }else if(record.mask instanceof ArrayBuffer){
        const mask=new Uint8Array(record.mask.slice(0));const instanceMask=record.instanceMask?new Uint32Array(record.instanceMask.slice(0)):null;
        for(let index=0;index<mask.length;index++)if(mask[index]===removed.value){mask[index]=0;if(instanceMask)instanceMask[index]=0;}
        record.mask=mask.buffer;if(instanceMask)record.instanceMask=instanceMask.buffer;
      }
      records.push(record);
    }
    if(!records.some(record=>record.id===image.id))records.push({id:image.id,imageId:image.id,width:image.width,height:image.height,classes:nextClasses,instances:currentInstances,vectorObjects:currentAnnotations,rasterMasks:currentRasterMasks,updatedAt:Date.now()});
    await deleteProjectClassData(image.projectId,nextClasses,records);
    annotationsRef.current=currentAnnotations;setAnnotations(currentAnnotations);rasterMasksRef.current=currentRasterMasks;setRasterMasks(currentRasterMasks);setInstances(currentInstances);setClasses(nextClasses);
    if(selectedId&&!currentAnnotations.some(item=>item.id===selectedId))setSelectedId(null);
    if(activeClassId===removed.id)setActiveClassId(nextClasses[0].id);if(editingClassId===removed.id)cancelClassEdit();
    setSaveMessage("CLASS DELETED · PROJECT SAVED");setClassPendingDelete(null);
  }catch(reason){setError(reason instanceof Error?reason.message:"Could not delete the class and its annotations.");}finally{setClassDeleteBusy(false);}}
  async function acceptPrediction(candidate: PredictionCandidate, replaceMaskId?: string): Promise<string> {
    const bitmap = bitmapRef.current;
    const predictionMask = candidate.prediction.mask;
    if (!bitmap || !predictionMask || predictionMask.width !== bitmap.width || predictionMask.height !== bitmap.height
      || predictionMask.data.length !== bitmap.width * bitmap.height) {
      throw new Error("The prediction mask does not match the source image dimensions.");
    }
    const existing = rasterMasksRef.current.find(item => item.provenance.predictionId === candidate.id);
    if (existing) {
      const existingVectors = annotationsRef.current.filter(item => item.instanceId === existing.instanceId);
      setSelectedRasterMaskId(existing.id);
      setSelectedIds(existingVectors.map(item => item.id));
      setSelectedId(existingVectors[existingVectors.length - 1]?.id ?? null);
      return existing.id;
    }

    const now = Date.now();
    const previousRasterMasks = rasterMasksRef.current;
    const previousVectors = annotationsRef.current;

    if (replaceMaskId) {
      const target = previousRasterMasks.find(item => item.id === replaceMaskId);
      if (!target) throw new Error("The selected AI mask is no longer available. Select it again before replacing.");
      const replacementMask: RasterMaskAnnotation = {
        ...target,
        // Reuse the immutable prediction buffer for the immediate canvas update; IndexedDB
        // performs its own structured clone when the completed record is saved.
        mask: { width: predictionMask.width, height: predictionMask.height, data: predictionMask.data },
        provenance: {
          predictionId: candidate.id, modelId: candidate.modelId, modelName: candidate.modelName,
          modelVersion: candidate.modelVersion, runtime: candidate.runtime,
          score: candidate.prediction.score, predictedAt: candidate.createdAt,
        },
        updatedAt: now,
      };
      const retainedVectors = previousVectors.filter(item => item.instanceId !== target.instanceId);
      const nextRasterMasks = previousRasterMasks.map(item => item.id === target.id ? replacementMask : item);

      // Put the raster preview on the canvas before doing contour extraction or disk I/O.
      rasterMasksRef.current = nextRasterMasks;
      setRasterMasks(nextRasterMasks);
      annotationsRef.current = retainedVectors;
      setAnnotations(retainedVectors);
      setSelectedRasterMaskId(target.id);
      setSelectedIds([]);
      setSelectedId(null);
      setSaveMessage("AI MASK ACCEPTED · FINALIZING");

      await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
      pushRasterHistory(previousRasterMasks, previousVectors);

      const contours = vectorizeBinaryMask(replacementMask.mask.data, bitmap.width, bitmap.height);
      if (!contours.length) throw new Error("The replacement prediction did not contain a usable mask contour.");
      const replacementVectors: VectorAnnotation[] = contours.map(points => ({
        id: crypto.randomUUID(), classId: target.classId, classValue: target.classValue,
        instanceId: target.instanceId, geometry: { type: "polygon", points },
        createdAt: target.createdAt, updatedAt: now,
      }));
      const nextVectors = [...retainedVectors, ...replacementVectors];
      const record: AnnotationRecord = {
        id: image.projectId + ":" + image.id, projectId: image.projectId, imageId: image.id,
        width: bitmap.width, height: bitmap.height, classes, instances,
        vectorObjects: nextVectors, rasterMasks: nextRasterMasks, updatedAt: now,
      };
      await saveAnnotation(record);
      annotationsRef.current = nextVectors;
      setAnnotations(nextVectors);
      setSelectedIds(replacementVectors.map(item => item.id));
      setSelectedId(replacementVectors[replacementVectors.length - 1]?.id ?? null);
      setSaveMessage("AI MASK REPLACED · SAVED");
      return target.id;
    }

    const instanceId = crypto.randomUUID();
    const instance: AnnotationInstance = {
      id: instanceId,
      value: instances.reduce((max,item) => Math.max(max,item.value),0) + 1,
      classValue: activeClass.value,
      name: "Object " + (instances.length + 1),
    };
    const annotationId = crypto.randomUUID();
    const rasterAnnotation: RasterMaskAnnotation = {
      id: annotationId,
      classId: activeClass.id,
      classValue: activeClass.value,
      instanceId,
      // Avoid copying a full-resolution mask before the browser has had a chance to paint it.
      mask: { width: predictionMask.width, height: predictionMask.height, data: predictionMask.data },
      provenance: {
        predictionId: candidate.id,
        modelId: candidate.modelId,
        modelName: candidate.modelName,
        modelVersion: candidate.modelVersion,
        runtime: candidate.runtime,
        score: candidate.prediction.score,
        predictedAt: candidate.createdAt,
      },
      createdAt: now,
      updatedAt: now,
    };
    const nextRasterMasks = [...previousRasterMasks, rasterAnnotation];
    const nextInstances = [...instances, instance];

    // The accepted raster is visible immediately; expensive contour extraction happens
    // only after the browser has painted the new mask onto the image.
    rasterMasksRef.current = nextRasterMasks;
    setRasterMasks(nextRasterMasks);
    setInstances(nextInstances);
    setSelectedRasterMaskId(annotationId);
    setSelectedIds([]);
    setSelectedId(null);
    setSaveMessage("AI MASK ACCEPTED · FINALIZING");

    await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
    pushRasterHistory(previousRasterMasks, previousVectors);

    const vectorizedObjects: VectorAnnotation[] = vectorizeBinaryMask(rasterAnnotation.mask.data, bitmap.width, bitmap.height)
      .map(points => ({
        id: crypto.randomUUID(), classId: activeClass.id, classValue: activeClass.value,
        instanceId, geometry: { type: "polygon", points }, createdAt: now, updatedAt: now,
      }));
    if (!vectorizedObjects.length) throw new Error("The model mask did not contain a usable vector contour.");
    const nextVectors = [...previousVectors, ...vectorizedObjects];
    const record: AnnotationRecord = {
      id: image.projectId + ":" + image.id, projectId: image.projectId, imageId: image.id,
      width: bitmap.width, height: bitmap.height, classes, instances: nextInstances,
      vectorObjects: nextVectors, rasterMasks: nextRasterMasks, updatedAt: now,
    };
    await saveAnnotation(record);
    await saveProjectClasses(image.projectId, classes);
    annotationsRef.current = nextVectors;
    setAnnotations(nextVectors);
    setSelectedIds(vectorizedObjects.map(item => item.id));
    setSelectedId(vectorizedObjects[vectorizedObjects.length - 1]?.id ?? null);
    setSaveMessage("VECTOR MASK ACCEPTED · SAVED");
    return annotationId;
  }
  async function save(): Promise<boolean>{if(!bitmapRef.current||saving)return false;setSaving(true);try{const record:AnnotationRecord={id:image.projectId+":"+image.id,projectId:image.projectId,imageId:image.id,width:bitmapRef.current.width,height:bitmapRef.current.height,classes,instances:instances.filter(item=>annotationsRef.current.some(annotation=>annotation.instanceId===item.id)||rasterMasksRef.current.some(annotation=>annotation.instanceId===item.id)),vectorObjects:annotationsRef.current,rasterMasks:rasterMasksRef.current,updatedAt:Date.now()};await saveAnnotation(record);await saveProjectClasses(image.projectId,classes);setSaveMessage(`SAVED ${new Date(record.updatedAt).toLocaleTimeString()}`);return true;}catch(e){setError(e instanceof Error?e.message:"Could not save annotations.");setSaveMessage("SAVE FAILED");return false;}finally{setSaving(false);}}
   async function navigateTo(nextImage: ImportedImage){if(nextImage.id===image.id)return;if(await save())onNavigate(nextImage);}
  function exportVectors(){const bitmap=bitmapRef.current;if(bitmap)exportAnnotationsJson({annotations:annotationsRef.current,classes,instances},{id:image.id,name:image.name,width:bitmap.width,height:bitmap.height});}
  function exportCsv(){exportAnnotationsCsv({annotations:annotationsRef.current,classes,instances},image.name);}
  function exportYolo(){const bitmap=bitmapRef.current;if(bitmap)exportAnnotationsYolo({annotations:annotationsRef.current,classes,instances},{name:image.name,width:bitmap.width,height:bitmap.height});}
  function exportCoco(){const bitmap=bitmapRef.current;if(bitmap)exportAnnotationsCoco({annotations:annotationsRef.current,classes,instances},{id:image.id,name:image.name,width:bitmap.width,height:bitmap.height});}
  function exportYoloSegmentation(){const bitmap=bitmapRef.current;if(bitmap)exportAnnotationsYoloSegmentation({annotations:annotationsRef.current,classes,instances},{name:image.name,width:bitmap.width,height:bitmap.height});}
  function exportPascalVoc(){const bitmap=bitmapRef.current;if(bitmap)exportAnnotationsPascalVoc({annotations:annotationsRef.current,classes,instances},{name:image.name,width:bitmap.width,height:bitmap.height});}
  function exportLabelMe(){const bitmap=bitmapRef.current;if(bitmap)exportAnnotationsLabelMe({annotations:annotationsRef.current,classes,instances},{name:image.name,width:bitmap.width,height:bitmap.height});}
  function exportCvat(){const bitmap=bitmapRef.current;if(bitmap)exportAnnotationsCvat({annotations:annotationsRef.current,classes,instances},{name:image.name,width:bitmap.width,height:bitmap.height});}
  function exportSupervisely(){const bitmap=bitmapRef.current;if(bitmap)exportAnnotationsSupervisely({annotations:annotationsRef.current,classes,instances},{name:image.name,width:bitmap.width,height:bitmap.height});}
  async function handleAnnotationImport(event:ChangeEvent<HTMLInputElement>){const files=Array.from(event.target.files??[]);if(!files.length)return;try{const bitmap=bitmapRef.current;if(!bitmap)throw new Error("The source image is not ready.");const original=await getOriginalImage(image.id);if(!original)throw new Error("The original image could not be found.");const bundle=await importSingleImageDatasetFormat(files,singleImportFormat,{annotations:annotationsRef.current,classes,instances},{name:image.name,width:bitmap.width,height:bitmap.height,original});const classMap=new Map(classes.map(item=>[item.id,item]));bundle.classes.forEach(item=>{if(!classMap.has(item.id))classMap.set(item.id,item);});const sharedClasses=[...classMap.values()];setClasses(sharedClasses);setInstances(bundle.instances);setActiveClassId(bundle.classes[0]?.id??sharedClasses[0]?.id??DEFAULT_CLASS.id);updateAnnotations(bundle.annotations);setSelectedId(null);setSaveMessage("IMPORTED · UNSAVED");setError("");}catch(error){setError(error instanceof Error?error.message:"Could not import annotations.");}finally{event.target.value="";}}
  async function exportDataset(format:DatasetFormat){
    if(archiveBusy)return;setArchiveBusy(true);setError("");
    try{
      if(!(await save()))throw new Error("Save the current image annotations before exporting the dataset.");
      const loaded=await Promise.all(images.map(async item=>{
        const [record,original]=await Promise.all([getAnnotation(item.id, image.projectId),getOriginalImage(item.id)]);
        if(!original)throw new Error("Original image is missing from local storage: "+item.name);
        return {item,record,original};
      }));
      const legacyImage=loaded.find(({record})=>record&&!record.vectorObjects&&(record.mask||record.instanceMask||record.polygons?.length));
      if(legacyImage)throw new Error("Legacy raster annotations need to be opened and saved as vectors before dataset export: "+legacyImage.item.name);
      const classMap=new Map<string,AnnotationClass>();loaded.forEach(({record})=>record?.classes.forEach(c=>classMap.set(c.id,c)));classes.forEach(c=>classMap.set(c.id,c));
      const allClasses=[...classMap.values()];
      const dataset=loaded.map(({item,record,original})=>({
        id:item.id,name:item.name,width:item.width,height:item.height,mimeType:item.mimeType,original,
        bundle:{annotations:item.id===image.id?annotationsRef.current:(record?.vectorObjects??[]),classes:allClasses,instances:item.id===image.id?instances:(record?.instances??[])}
      }));
      const archive=await createDatasetArchive(format,dataset,"maskforge-dataset");
      downloadArchive(archive,format==="maskforge"?"maskforge-native-dataset.zip":"maskforge-"+format+"-dataset.zip");
      setSaveMessage("DATASET EXPORTED · "+format.toUpperCase());
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not export dataset archive.");}
    finally{setArchiveBusy(false);}
  }
  async function handleDatasetImport(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0];if(!file)return;setArchiveBusy(true);setShowImportProgress(true);setArchiveStatus("Reading and unpacking dataset archive…");setArchiveProgress(null);setError("");
    try{
      const imported=await importDatasetArchive(file,datasetImportFormat,(completed,total)=>{setArchiveStatus("Inspecting image "+completed.toLocaleString()+" of "+total.toLocaleString()+" in small batches…");setArchiveProgress(total?Math.round(completed/total*100):null);});
      setArchiveStatus("Checking images, labels, and class metadata…");
      const byName=new Map(images.map(item=>[item.name.split("/").pop()?.toLowerCase()??item.name.toLowerCase(),item]));
      if(byName.size!==images.length)throw new Error("The selected dataset contains duplicate image filenames; resolve duplicates before importing.");
      const importedNames=imported.map(entry=>entry.imageName.toLowerCase());if(new Set(importedNames).size!==importedNames.length)throw new Error("The archive contains duplicate image filenames and cannot be imported safely.");
      const matches=imported.flatMap(entry=>{const key=entry.imageName.split("/").pop()?.toLowerCase()??entry.imageName.toLowerCase();const target=byName.get(key);return target?[{entry,target}]:[];});
      const unmatched=imported.filter(entry=>!byName.has(entry.imageName.split("/").pop()?.toLowerCase()??entry.imageName.toLowerCase()));
      const canCreate=datasetImportFormat==="yolo-segmentation"&&unmatched.length>0&&unmatched.every(entry=>entry.original instanceof Blob);
      if(unmatched.length&&!canCreate)throw new Error("Some archive images are not in the current library, and this archive does not contain importable image files for them.");
      const dimensionMismatch=matches.find(({entry,target})=>entry.width>0&&entry.height>0&&(entry.width!==target.width||entry.height!==target.height));
      if(dimensionMismatch)throw new Error("Image dimensions do not match for "+dimensionMismatch.target.name+". No annotations were changed.");
      setArchiveStatus("Verifying image contents…");
      const hashMismatch=await Promise.all(matches.map(async ({entry,target})=>{if(!entry.sourceHash)return false;const original=await getOriginalImage(target.id);if(!original)throw new Error("Original image is missing from local storage: "+target.name);return (await hashBlob(original))!==entry.sourceHash;}));
      const mismatchIndex=hashMismatch.findIndex(Boolean);if(mismatchIndex>=0)throw new Error("The image content does not match the archive for "+matches[mismatchIndex].target.name+". No annotations were changed.");
      const total=matches.length+unmatched.length;
      const description=matches.length?"This archive contains "+total+" images. "+unmatched.length+" are new, and annotations for "+matches.length+" matching images will be replaced.":"This archive contains "+unmatched.length+" images and their YOLO segmentation annotations.";
      setArchiveBusy(false);setShowImportProgress(false);
      const accepted=await requestDatasetImportConfirmation({title:"Import dataset?",description,detail:total.toLocaleString()+" images · "+imported.reduce((sum,entry)=>sum+entry.bundle.annotations.length,0).toLocaleString()+" polygons · "+new Set(imported.flatMap(entry=>entry.bundle.classes.map(cls=>cls.id))).size+" classes"});
      if(!accepted)return;
      setArchiveBusy(true);setShowImportProgress(true);setArchiveStatus("Preparing images for the library…");setArchiveProgress(0);
      let created:Awaited<ReturnType<typeof importImageFiles>>["imported"]=[];
      if(unmatched.length){
        const files=unmatched.map(entry=>new File([entry.original!],entry.imageName,{type:entry.original!.type||"image/jpeg"}));
        const result=await importImageFiles(image.projectId,image.datasetId,files,(completed,total,saved)=>{setArchiveStatus("Saving image "+completed.toLocaleString()+" of "+total.toLocaleString()+" · "+saved.toLocaleString()+" saved");setArchiveProgress(total?Math.round(completed/total*100):null);});
        if(result.rejected.length)throw new Error("Could not import "+result.rejected.length+" archive image(s): "+result.rejected.slice(0,3).map(item=>item.name+" — "+item.reason).join("; "));
        created=result.imported;
      }
      const createdByName=new Map(created.map(item=>[item.name.split("/").pop()?.toLowerCase()??item.name.toLowerCase(),item]));
      const allMatches=[...matches,...unmatched.flatMap(entry=>{const target=createdByName.get(entry.imageName.toLowerCase());return target?[{entry,target}]:[];})];
      if(allMatches.length!==imported.length)throw new Error("Not all archive images could be matched after import. Imported image files were retained; annotations were not applied.");
      const classMap=new Map(classes.map(item=>[item.id,item]));allMatches.forEach(({entry})=>entry.bundle.classes.forEach(item=>{if(!classMap.has(item.id))classMap.set(item.id,item);}));
      const sharedClasses=ensureUniqueClassColors([...classMap.values()]);
      const records=allMatches.map(({entry,target})=>({id:target.id,imageId:target.id,projectId:image.projectId,width:target.width,height:target.height,classes:sharedClasses,instances:entry.bundle.instances,vectorObjects:entry.bundle.annotations,updatedAt:Date.now()} satisfies AnnotationRecord));
      setArchiveStatus("Saving annotations and class metadata…");setArchiveProgress(null);
      for(let offset=0;offset<records.length;offset+=100){await saveAnnotations(records.slice(offset,offset+100),image.projectId);setArchiveStatus("Saving annotations "+Math.min(offset+100,records.length).toLocaleString()+" of "+records.length.toLocaleString()+"…");}
      await saveProjectClasses(image.projectId,sharedClasses);
      setArchiveStatus("Applying train / validation / test splits…");
      for(let offset=0;offset<allMatches.length;offset+=50){await Promise.all(allMatches.slice(offset,offset+50).filter(({entry})=>entry.split).map(({entry,target})=>updateDatasetImageSplit(image.datasetId,target.id,entry.split!)));}
      await onImagesImported?.();
      const currentMatch=allMatches.find(({target})=>target.id===image.id);
      if(currentMatch){setClasses(sharedClasses);setInstances(currentMatch.entry.bundle.instances);setActiveClassId(currentMatch.entry.bundle.classes[0]?.id??sharedClasses[0]?.id??DEFAULT_CLASS.id);updateAnnotations(currentMatch.entry.bundle.annotations);setSelectedId(null);}
      setSaveMessage("IMPORTED "+allMatches.length+" IMAGE ANNOTATIONS · SAVED");
      setError("");
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not import dataset archive.");}
    finally{setArchiveBusy(false);setShowImportProgress(false);setArchiveProgress(null);setDatasetImportConfirm(null);event.target.value="";}
  }
  useEffect(()=>{if(!showPreview)return;let active=true;let url="";getOriginalImage(image.id).then(blob=>{if(blob&&active){url=URL.createObjectURL(blob);setPreviewUrl(url);}}).catch(()=>setPreviewUrl(""));return()=>{active=false;if(url)URL.revokeObjectURL(url);setPreviewUrl("");};},[showPreview,image.id]);
  function exportMasks(){
    const bitmap=bitmapRef.current;if(!bitmap)return;
    const {semanticMask,instanceMask,instanceValues}=rasterizeVectorAnnotations(annotationsRef.current,bitmap.width,bitmap.height);
    const download=(data:Uint8Array|Uint32Array,name:string,channels:1|4)=>{const c=document.createElement("canvas");c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext("2d");if(!ctx)return;const pixels=ctx.createImageData(c.width,c.height);for(let i=0;i<data.length;i++){const value=data[i];if(channels===1){pixels.data[i*4]=value;pixels.data[i*4+1]=value;pixels.data[i*4+2]=value;pixels.data[i*4+3]=value?255:0;}else{pixels.data[i*4]=value&255;pixels.data[i*4+1]=(value>>>8)&255;pixels.data[i*4+2]=(value>>>16)&255;pixels.data[i*4+3]=value?255:0;}}ctx.putImageData(pixels,0,0);c.toBlob(blob=>{if(!blob)return;const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);},"image/png");};
    download(semanticMask,`${image.name.replace(/\.[^.]+$/,"")}-semantic.png`,1);download(instanceMask,`${image.name.replace(/\.[^.]+$/,"")}-instances.png`,4);
    const mapping = {
      classes: classes.map(({ id, value, name, color }) => ({ id, value, name, color })),
      instances: [...instanceValues.entries()].map(([id, value]) => ({ value, id, name: instances.find(instance => instance.id === id)?.name ?? "Object" })),
      instanceEncoding: "24-bit little-endian RGB; 0 is background",
    };
    const mappingBlob = new Blob([JSON.stringify(mapping, null, 2)], { type: "application/json" });
    const mappingUrl = URL.createObjectURL(mappingBlob);
    const mappingLink = document.createElement("a");
    mappingLink.href = mappingUrl;
    mappingLink.download = `${image.name.replace(/\.[^.]+$/, "")}-mapping.json`;
    mappingLink.click();
    URL.revokeObjectURL(mappingUrl);
  }

  useEffect(()=>{function keydown(event:KeyboardEvent){const target=event.target;if(target instanceof HTMLElement&&(target.isContentEditable||target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement||target instanceof HTMLSelectElement))return;const key=event.key.toLowerCase(),mod=event.ctrlKey||event.metaKey;const increaseBrush=key==="+"||key==="="||event.code==="NumpadAdd";const decreaseBrush=key==="-"||event.code==="NumpadSubtract";if(mod&&(increaseBrush||decreaseBrush)){event.preventDefault();if(rasterEditMode==="brush"||rasterEditMode==="erase"){setRasterBrushSize(size=>Math.min(100,Math.max(1,size+(increaseBrush?2:-2))));}return;}if(mod&&key==="c"){if(selectedIds.length){event.preventDefault();copySelected();}return;}if(mod&&key==="v"){if(readVectorClipboard()){event.preventDefault();pasteCopied();}return;}if(mod&&(key==="arrowleft"||key==="arrowright")){event.preventDefault();const targetIndex=imageIndex+(key==="arrowleft"?-1:1);if(bitmapReady&&!saving&&targetIndex>=0&&targetIndex<images.length)void navigateTo(images[targetIndex]);return;}if(mod&&key==="z"){event.preventDefault();event.shiftKey?redo():undo();return;}if(mod&&key==="y"){event.preventDefault();redo();return;}if(mod&&key==="s"){event.preventDefault();void save();return;}if(mod||event.altKey)return;if(key==="f"){event.preventDefault();void toggleFullscreen();return;}if((key==="delete"||key==="backspace")&&(selectedIds.length||selectedRasterMaskId)){event.preventDefault();deleteSelected();return;}if(key==="escape"){draftRef.current=null;setDraft(null);setMarquee(null);setSelectedId(null);setSelectedIds([]);return;}if(key==="enter"&&(tool==="polygon"||tool==="polyline")){event.preventDefault();finishDraft();return;}const next:Tool|null=key==="s"?"select":key==="v"?"pan":key==="l"?"polyline":key==="p"?"polygon":key==="r"?"rectangle":key==="c"?"circle":key==="o"?"ellipse":key==="."?"point":null;if(next){changeTool(next);}else if(key==="m")setShowAnnotations(v=>!v);else if(key==="+"||key==="=")setZoom(v=>Math.min(MAX_ZOOM,v*1.2));else if(key==="-")setZoom(v=>Math.max(MIN_ZOOM,v/1.2));else if(key==="0"){setZoom(1);setOffset({x:0,y:0});}else if(key==="?"){event.preventDefault();setShowShortcuts(true);}}
    window.addEventListener("keydown",keydown);return()=>window.removeEventListener("keydown",keydown);
  },[selectedId,selectedIds,selectedRasterMaskId,rasterEditMode,rasterBrushSize,tool,annotations,classes,instances,activeClass,marquee,saving,draft,bitmapReady,toggleFullscreen,images,imageIndex,navigateTo,changeTool]);

  const draftGeometry = useMemo<VectorGeometry|null>(()=>{if(!draft)return null;if("points" in draft)return draft.tool==="polygon"?{type:"polygon",points:draft.points}:{type:"line",points:draft.points,strokeWidth:3};const x=Math.min(draft.start.x,draft.end.x),y=Math.min(draft.start.y,draft.end.y),w=Math.abs(draft.end.x-draft.start.x),h=Math.abs(draft.end.y-draft.start.y);return draft.tool==="rectangle"?{type:"rectangle",x,y,width:w,height:h}:draft.tool==="circle"?{type:"circle",center:{x:x+w/2,y:y+h/2},radius:Math.min(w,h)/2}:{type:"ellipse",center:{x:x+w/2,y:y+h/2},radiusX:w/2,radiusY:h/2};},[draft]);
  const rect=imageRect;

  return <section ref={studioRef} className={isFullscreen ? "annotation-studio is-fullscreen" : "annotation-studio"}>
    <header className="studio-header"><div className="studio-header-navigation"><button className="studio-back" onClick={onClose}><ArrowLeft size={16}/> {backLabel}</button><div className="studio-image-navigation" role="group" aria-label="Image navigation"><button className="studio-image-nav-button" onClick={() => hasPreviousImage && void navigateTo(images[imageIndex - 1])} disabled={!hasPreviousImage||!bitmapReady||saving} aria-label="Previous image" title="Previous image"><ChevronLeft size={16}/><span>Prev</span></button><button className="studio-image-nav-button" onClick={() => hasNextImage && void navigateTo(images[imageIndex + 1])} disabled={!hasNextImage||!bitmapReady||saving} aria-label="Next image" title="Next image"><span>Next</span><ChevronRight size={16}/></button></div><span className="studio-image-position" aria-live="polite" aria-label={`Image ${imageIndex + 1} of ${images.length}`}>{String(imageIndex + 1).padStart(2, "0")} <span aria-hidden="true">/</span> {String(images.length).padStart(2, "0")}</span></div><div className="studio-file"><strong title={image.name}>{image.name}</strong><span>{image.width} × {image.height} px</span></div><div className="studio-header-actions"><button className={(showAiAssist?"studio-ai-assist-trigger active":"studio-ai-assist-trigger")+(aiAssistPreparing?" is-loading":"")} onClick={()=>setShowAiAssist(value=>!value)} aria-pressed={showAiAssist} aria-busy={aiAssistPreparing} disabled={aiAssistPreparing}>{aiAssistPreparing?<LoaderCircle size={14} className="studio-ai-assist-spinner"/>:<Sparkles size={14}/>} {aiAssistPreparing?"Preparing AI…":"AI Assist"}</button><button className="studio-save" onClick={()=>void save()} disabled={!bitmapReady||saving}><Save size={14}/>{saving?"Saving…":"Save vectors"}</button></div></header>
    <div className="studio-toolbar studio-commandbar"><div className="studio-command-group"><button className="studio-tool-button" onClick={undo} disabled={!undoOrderRef.current.length&&!sam2PromptHistory.canUndo}><Undo2 size={14}/> Undo</button><button className="studio-tool-button" onClick={redo} disabled={!redoOrderRef.current.length&&!sam2PromptHistory.canRedo}><Redo2 size={14}/> Redo</button><span className="studio-command-divider"/><button className="studio-tool-button studio-vector-visibility" onClick={()=>setShowAnnotations(v=>!v)} disabled={!annotations.length} aria-pressed={!showAnnotations}>{showAnnotations?<Eye size={14}/>:<EyeOff size={14}/>} {showAnnotations?"Hide vectors":"Show vectors"}</button><button className="studio-tool-button" onClick={deleteSelected} disabled={!selectedIds.length&&!selectedRasterMaskId}><Trash2 size={14}/> Delete selected</button><button className="studio-tool-button studio-clear-mask" onClick={clearAll} disabled={!annotations.length&&!rasterMasks.length}><Trash2 size={14}/> Clear all</button><details className="studio-format-menu" onToggle={event=>{if(event.currentTarget.open){const opened=event.currentTarget;studioRef.current?.querySelectorAll<HTMLDetailsElement>(".studio-format-menu").forEach(menu=>{if(menu!==opened)menu.open=false;});}}}><summary><FileDown size={14}/> Export annotations</summary><div className="studio-format-options"><button onClick={exportCsv} disabled={!annotations.length}>Export Annotations (as CSV)</button><button onClick={exportVectors} disabled={!annotations.length}>Export Annotations (as JSON)</button><button onClick={exportYolo} disabled={!annotations.length}>Export Annotations (YOLO format)</button><button onClick={exportCoco} disabled={!annotations.length}>Export Annotations (COCO format)</button><button onClick={exportYoloSegmentation} disabled={!annotations.length}>Export Annotations (YOLO segmentation)</button><button onClick={exportPascalVoc} disabled={!annotations.length}>Export Annotations (Pascal VOC XML)</button><button onClick={exportLabelMe} disabled={!annotations.length}>Export Annotations (LabelMe JSON)</button><button onClick={exportCvat} disabled={!annotations.length}>Export Annotations (CVAT XML)</button><button onClick={exportSupervisely} disabled={!annotations.length}>Export Annotations (Supervisely JSON)</button></div></details><details className="studio-format-menu" onToggle={event=>{if(event.currentTarget.open){const opened=event.currentTarget;studioRef.current?.querySelectorAll<HTMLDetailsElement>(".studio-format-menu").forEach(menu=>{if(menu!==opened)menu.open=false;});}}}><summary><FileDown size={14}/> Export dataset (.zip)</summary><div className="studio-format-options"><button onClick={()=>void exportDataset("maskforge")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>maskforge native dataset</button><button onClick={()=>void exportDataset("csv")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>CSV dataset</button><button onClick={()=>void exportDataset("yolo-detection")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>YOLO detection dataset</button><button onClick={()=>void exportDataset("yolo-segmentation")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>YOLO segmentation dataset</button><button onClick={()=>void exportDataset("coco")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>COCO instances dataset</button><button onClick={()=>void exportDataset("pascal-voc")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>Pascal VOC dataset</button><button onClick={()=>void exportDataset("labelme")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>LabelMe dataset</button><button onClick={()=>void exportDataset("cvat")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>CVAT for images dataset</button><button onClick={()=>void exportDataset("supervisely")} disabled={archiveBusy||saving||!bitmapReady||!images.length}>Supervisely project</button></div></details><details className="studio-format-menu" onToggle={event=>{if(event.currentTarget.open){const opened=event.currentTarget;studioRef.current?.querySelectorAll<HTMLDetailsElement>(".studio-format-menu").forEach(menu=>{if(menu!==opened)menu.open=false;});}}}><summary><FileUp size={14}/> Import annotations</summary><div className="studio-format-options"><button onClick={()=>{setSingleImportFormat("csv");importFileRef.current?.click();}}>Import Annotations (as CSV)</button><button onClick={()=>{setSingleImportFormat("maskforge");importFileRef.current?.click();}}>Import Annotations (as JSON)</button><button onClick={()=>{setSingleImportFormat("yolo-detection");importFileRef.current?.click();}}>Import Annotations (YOLO format)</button><button onClick={()=>{setSingleImportFormat("coco");importFileRef.current?.click();}}>Import Annotations (COCO format)</button><button onClick={()=>{setSingleImportFormat("yolo-segmentation");importFileRef.current?.click();}}>Import Annotations (YOLO segmentation)</button><button onClick={()=>{setSingleImportFormat("pascal-voc");importFileRef.current?.click();}}>Import Annotations (Pascal VOC XML)</button><button onClick={()=>{setSingleImportFormat("labelme");importFileRef.current?.click();}}>Import Annotations (LabelMe JSON)</button><button onClick={()=>{setSingleImportFormat("cvat");importFileRef.current?.click();}}>Import Annotations (CVAT XML)</button><button onClick={()=>{setSingleImportFormat("supervisely");importFileRef.current?.click();}}>Import Annotations (Supervisely JSON)</button></div></details><details className="studio-format-menu" onToggle={event=>{if(event.currentTarget.open){const opened=event.currentTarget;studioRef.current?.querySelectorAll<HTMLDetailsElement>(".studio-format-menu").forEach(menu=>{if(menu!==opened)menu.open=false;});}}}><summary><FileUp size={14}/> Import dataset (.zip)</summary><div className="studio-format-options"><button onClick={()=>{setDatasetImportFormat("maskforge");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>maskforge native dataset</button><button onClick={()=>{setDatasetImportFormat("csv");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>CSV dataset</button><button onClick={()=>{setDatasetImportFormat("yolo-detection");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>YOLO detection dataset</button><button onClick={()=>{setDatasetImportFormat("yolo-segmentation");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>YOLO segmentation dataset</button><button onClick={()=>{setDatasetImportFormat("coco");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>COCO instances dataset</button><button onClick={()=>{setDatasetImportFormat("pascal-voc");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>Pascal VOC dataset</button><button onClick={()=>{setDatasetImportFormat("labelme");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>LabelMe dataset</button><button onClick={()=>{setDatasetImportFormat("cvat");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>CVAT for images dataset</button><button onClick={()=>{setDatasetImportFormat("supervisely");datasetImportRef.current?.click();}} disabled={archiveBusy||!bitmapReady}>Supervisely project</button></div></details><button className="studio-tool-button" onClick={()=>{studioRef.current?.querySelectorAll<HTMLDetailsElement>(".studio-format-menu").forEach(menu=>{menu.open=false;});setShowPreview(true);}} disabled={!bitmapReady}><ScanEye size={14}/> Preview Annotations</button><input ref={importFileRef} className="studio-hidden-input" type="file" accept={singleImportFormat==="csv"?".csv,text/csv":singleImportFormat==="yolo-detection"||singleImportFormat==="yolo-segmentation"?".txt,text/plain":singleImportFormat==="pascal-voc"||singleImportFormat==="cvat"?".xml,application/xml,text/xml":".json,application/json"} multiple={singleImportFormat==="yolo-detection"||singleImportFormat==="yolo-segmentation"} onChange={handleAnnotationImport}/><input ref={datasetImportRef} className="studio-hidden-input" type="file" accept=".zip,application/zip" onChange={handleDatasetImport}/><button className="studio-tool-button" onClick={exportMasks} disabled={!annotations.length}><Download size={14}/> Export masks</button></div><span className="studio-mask-format">{archiveBusy?"PROCESSING DATASET · ":""}VECTOR OBJECTS · {annotations.length} · HISTORY {undoOrderRef.current.length}/{redoOrderRef.current.length}</span></div>
    <div className="studio-editor-body"><div className="studio-viewport" ref={viewportRef}>
      <nav className="studio-tool-dock" aria-label="Annotation tools">
        {([["select",MousePointer2,"Select (S)"],["pan",Hand,"Pan (V)"],["polyline",Spline,"Polyline (L)"],["polygon",Pentagon,"Polygon (P)"],["rectangle",Square,"Rectangle (R)"],["circle",Circle,"Circle (C)"],["ellipse",CircleDashed,"Ellipse (O)"],["point",Circle,"Point (.)"]] as const).map(([id,Icon,label])=><button key={id} className={tool===id&&rasterEditMode==="select"?"studio-dock-button active":"studio-dock-button"} onClick={()=>changeTool(id)} aria-label={label} title={label} aria-pressed={tool===id&&rasterEditMode==="select"}><Icon size={id==="point"?5:16} strokeWidth={id==="point"?2.5:2}/></button>)}
        <span className="studio-dock-divider" aria-hidden="true"/>
        <button className={rasterEditMode==="brush"?"studio-dock-button active":"studio-dock-button"} onClick={()=>{changeTool("select");setRasterEditMode("brush");}} disabled={!selectedRasterMask} aria-label="Brush raster mask" title={selectedRasterMask?"Brush raster mask":"Select a raster mask first"} aria-pressed={rasterEditMode==="brush"}><Brush size={15}/></button>
        <button className={rasterEditMode==="erase"?"studio-dock-button active":"studio-dock-button"} onClick={()=>{changeTool("select");setRasterEditMode("erase");}} disabled={!selectedRasterMask} aria-label="Erase raster mask" title={selectedRasterMask?"Erase raster mask":"Select a raster mask first"} aria-pressed={rasterEditMode==="erase"}><Eraser size={15}/></button>
      </nav>
      {(rasterEditMode==="brush"||rasterEditMode==="erase")&&selectedRasterMask&&<>
        <div className="studio-raster-size-popup" role="group" aria-label="Brush size control"><input aria-label="Raster brush size" type="range" min="1" max="100" value={rasterBrushSize} onChange={event=>setRasterBrushSize(Number(event.target.value))}/><output>{rasterBrushSize}px</output></div>
      </>}
      <div className="studio-zoom-controls"><button className="studio-fullscreen-button" aria-label={isFullscreen?"Exit fullscreen":"Enter fullscreen"} title={isFullscreen?"Exit fullscreen (F / Esc)":"Fullscreen (F)"} onClick={()=>void toggleFullscreen()}>{isFullscreen?<Minimize2 size={14}/>:<Maximize2 size={14}/>}</button><button aria-label="Zoom out" onClick={()=>setZoom(v=>Math.max(MIN_ZOOM,v/1.2))}><Minus size={14}/></button><span>{Math.round(zoom*100)}%</span><button aria-label="Zoom in" onClick={()=>setZoom(v=>Math.min(MAX_ZOOM,v*1.2))}><Plus size={14}/></button><button aria-label="Reset view" onClick={()=>{setZoom(1);setOffset({x:0,y:0});}}><RotateCcw size={13}/></button></div>
      {selectedRasterMask&&<div className="studio-raster-selection-label">SELECTED AI MASK · {selectedRasterMask.provenance.modelName}</div>}
      {loading&&<div className="studio-state">Loading original image and vector annotations…</div>}{error&&<div className="studio-state studio-error">{error}</div>}
      <canvas ref={imageCanvasRef} className={bitmapReady?"studio-canvas":"studio-canvas is-hidden"} aria-label={`Original image ${image.name}`}/>
      {rect&&bitmapRef.current&&<svg ref={svgRef} className={`studio-vector-layer tool-${tool}`} aria-label="Vector annotation interaction layer" viewBox={`0 0 ${viewport.width} ${viewport.height}`} style={{inset:0,width:"100%",height:"100%"}} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onContextMenu={event=>{if(event.ctrlKey||event.metaKey)event.preventDefault();}} onPointerLeave={()=>setCursor(null)}>
        <g transform={`translate(${rect.x} ${rect.y}) scale(${rect.scale})`}>
        {showAnnotations&&annotations.filter(annotation => modelGeneratedInstanceIds.has(annotation.instanceId ?? "") ? showAiAnnotations : showManualAnnotations).filter(annotation=>!(rasterEditMode!=="select"&&selectedRasterMask?.instanceId===annotation.instanceId)).map(annotation=>geometryElement(annotation,classes.find(c=>c.id===annotation.classId)?.color??DEFAULT_CLASS.color,selectedIdSet.has(annotation.id),rect.scale))}
        {rasterEditMode!=="select"&&selectedRasterMask&&cursor&&<circle className="studio-raster-brush-cursor" cx={cursor.x} cy={cursor.y} r={rasterBrushSize/2} strokeWidth={1/rect.scale} vectorEffect="non-scaling-stroke"/>}

        {showAnnotations&&selectedAnnotations.map(annotation=>annotation.geometry.type==="polygon"||annotation.geometry.type==="line"?annotation.geometry.points.map((p,index)=>{
          const color=classes.find(item=>item.id===annotation.classId)?.color??DEFAULT_CLASS.color;
          const point=vertexPreview?.id===annotation.id&&vertexPreview.index===index?vertexPreview.point:p;
          return <circle key={annotation.id+"-vertex-"+index} cx={point.x} cy={point.y} r={3.5/rect.scale} fill="#fff0a8" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />;
        }):null)}
        {showAnnotations&&selectedAnnotations.flatMap(annotation=>{
          const color=classes.find(item=>item.id===annotation.classId)?.color??DEFAULT_CLASS.color;
          return geometryHandles(annotation.geometry).map(handle=><circle key={annotation.id+"-handle-"+handle.key} cx={handle.point.x} cy={handle.point.y} r={4/rect.scale} fill="#fff0a8" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />);
        })}
        {draftGeometry&&geometryElement({id:"draft",classId:activeClass.id,classValue:activeClass.value,geometry:draftGeometry,createdAt:0,updatedAt:0},activeClass.color,false)}
        {marquee&&<rect x={marquee.x} y={marquee.y} width={marquee.width} height={marquee.height} fill="#ff9a78" fillOpacity={0.08} stroke="#ff9a78" strokeDasharray="7 4" vectorEffect="non-scaling-stroke"/>}
        </g>
      </svg>}
      <div className="studio-crosshair" aria-hidden="true"><span/><span/></div>
      <Sam2AnnotationReview image={image} projectId={image.projectId} onAccept={acceptPrediction} replaceMaskId={selectedRasterMaskId} classColor={activeClass.color} embedded onPromptHistoryHandlers={registerSam2PromptHistory} onPromptPointAdded={clearRedoHistory} open={showAiAssist} onPreparationStateChange={setAiAssistPreparing} canvasRect={rect??undefined} viewport={viewport} promptEnabled={tool==="select"&&rasterEditMode==="select"} onClose={()=>setShowAiAssist(false)}/>
    </div><aside className="class-panel"><div className="class-panel-heading"><div><span className="section-kicker">CLASSES</span></div><span>{classes.length.toString().padStart(2,"0")}/255</span></div><div className="studio-annotation-sources" role="group" aria-label="Annotation source visibility"><div className="studio-annotation-sources-heading"><span className="section-kicker">ANNOTATION SOURCES</span><span>SHOW / HIDE</span></div><button type="button" className={showManualAnnotations ? "studio-source-toggle is-visible is-manual" : "studio-source-toggle"} aria-pressed={showManualAnnotations} onClick={() => { setShowManualAnnotations(value => !value); setSelectedId(null); setSelectedIds([]); }}><span className="studio-source-indicator is-manual" /><span><strong>Manual annotations</strong><small>{manualAnnotationCount} vector objects · drawn by you</small></span><b>{showManualAnnotations ? "VISIBLE" : "HIDDEN"}</b></button><button type="button" className={showAiAnnotations ? "studio-source-toggle is-visible is-ai" : "studio-source-toggle"} aria-pressed={showAiAnnotations} onClick={() => { setShowAiAnnotations(value => !value); if (showAiAnnotations) { setSelectedRasterMaskId(null); setRasterEditMode("select"); } setSelectedId(null); setSelectedIds([]); }}><span className="studio-source-indicator is-ai" /><span><strong>AI model annotations</strong><small>{aiAnnotationCount} masks · accepted model output</small></span><b>{showAiAnnotations ? "VISIBLE" : "HIDDEN"}</b></button></div><div className="class-list">{classes.map(item=><div className="class-item-row" key={item.id}>{editingClassId===item.id?<form className="class-name-edit" onSubmit={event=>{event.preventDefault();commitClassEdit();}}><input autoFocus value={editingClassName} maxLength={32} aria-label="Edit class name" onChange={event=>setEditingClassName(event.target.value)}/><button type="submit" title="Save class name" aria-label="Save class name" disabled={!editingClassName.trim()}><Check size={13}/></button><button type="button" title="Cancel editing" aria-label="Cancel editing" onClick={cancelClassEdit}><X size={13}/></button></form>:<><label className="class-color-picker" title={"Change "+item.name+" color"}><span className="class-swatch" style={{backgroundColor:item.color}}/><input type="color" value={item.color} aria-label={"Change "+item.name+" color"} onChange={event=>updateClassColor(item.id,event.target.value)}/></label><button className={activeClassId===item.id?"class-item active":"class-item"} onClick={()=>setActiveClassId(item.id)}><span>{item.name}</span>{activeClassId===item.id&&<span className="class-selected">Active</span>}</button></>}{editingClassId!==item.id&&<><button type="button" className="class-action-button" title={"Edit "+item.name} aria-label={"Edit "+item.name} onClick={()=>startClassEdit(item)}><Pencil size={12}/></button><button type="button" className="class-action-button danger" title={"Delete "+item.name} aria-label={"Delete "+item.name} disabled={classes.length<=1} onClick={()=>deleteClass(item.id)}><Trash2 size={12}/></button></>}</div>)}</div>{instances.length>0&&<div className="instance-list"><div className="instance-list-heading"><span className="section-kicker">OBJECT INSTANCES</span></div><div className="instance-list-items">{visibleInstances.map(instance=><button key={instance.id} className={selectedRasterMask?.instanceId===instance.id||annotations.some(annotation=>annotation.instanceId===instance.id&&selectedIdSet.has(annotation.id))?"class-item active":"class-item"} onClick={()=>{const mask=rasterMasks.find(item=>item.instanceId===instance.id);const matching=annotations.filter(a=>a.instanceId===instance.id);const ids=matching.map(a=>a.id);setTool("select");setRasterEditMode("select");setSelectedRasterMaskId(mask?.id??null);setSelectedIds(ids);setSelectedId(ids[ids.length-1]??null);setVertexPreview(null);setMarquee(null);dragRef.current=null;}}><span className="class-swatch" style={{backgroundColor:classes.find(c=>c.value===instance.classValue)?.color??DEFAULT_CLASS.color}}/><span className="studio-instance-name">{instance.name}<small>{rasterMasks.find(mask=>mask.instanceId===instance.id)?.provenance.modelName ?? "Manual annotation"}</small></span><span className={modelGeneratedInstanceIds.has(instance.id) ? "class-selected studio-instance-ai" : "class-selected studio-instance-manual"}>{modelGeneratedInstanceIds.has(instance.id) ? "AI" : "MANUAL"}</span></button>)}</div></div>}<form className="class-add-form" onSubmit={event=>{event.preventDefault();addClass();}}><input value={className} onChange={event=>setClassName(event.target.value)} placeholder="New class name" aria-label="New class name" maxLength={32}/><button type="submit" disabled={!className.trim()||classes.length>=255}>Add</button></form><p className="class-panel-hint">All annotations are native vector objects. Select and drag an object to move it; select a polygon or polyline and drag a node to reshape it. Press Enter or use ✓ to finish open paths. Raster masks are generated only when you explicitly export.</p><div className="class-panel-footer"><span>ANNOTATION MODEL</span><strong>VECTOR · {annotations.length} OBJECTS</strong></div></aside></div>
    {showPreview&&bitmapRef.current&&<div className="studio-preview-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setShowPreview(false);}}><section className="studio-preview-modal studio-data-preview" role="dialog" aria-modal="true" aria-label="Annotation preview"><header><div><span className="section-kicker">ANNOTATION PREVIEW</span><h2>{image.name}</h2><p>{annotations.length} vector objects · {bitmapRef.current.width} × {bitmapRef.current.height}px · {classes.length} classes</p></div><button className="studio-preview-close" onClick={()=>setShowPreview(false)} aria-label="Close preview"><X size={16}/></button></header><nav className="studio-preview-tabs" aria-label="Preview format"><button className={previewTab==="visual"?"active":""} onClick={()=>setPreviewTab("visual")}>Visual overlay</button><button className={previewTab==="json"?"active":""} onClick={()=>setPreviewTab("json")}>maskforge JSON</button><button className={previewTab==="csv"?"active":""} onClick={()=>setPreviewTab("csv")}>CSV table</button></nav>{previewTab==="visual"&&<div className="studio-preview-stage"><svg width={bitmapRef.current.width} height={bitmapRef.current.height} viewBox={"0 0 "+bitmapRef.current.width+" "+bitmapRef.current.height} role="img" aria-label="Original image with vector annotations"><image href={previewUrl} x="0" y="0" width={bitmapRef.current.width} height={bitmapRef.current.height} preserveAspectRatio="none"/>{annotations.map(annotation=>geometryElement(annotation,classes.find(item=>item.id===annotation.classId)?.color??DEFAULT_CLASS.color,false))}</svg></div>}{previewTab==="json"&&<div className="studio-preview-code"><div className="studio-preview-data-heading"><span>maskforge-vector-annotations · v1</span><span>{annotations.length} records</span></div><pre>{JSON.stringify({format:"maskforge-vector-annotations",version:1,image:{id:image.id,name:image.name,width:bitmapRef.current.width,height:bitmapRef.current.height},annotations,classes,instances},null,2)}</pre></div>}{previewTab==="csv"&&<div className="studio-preview-table-wrap"><table className="studio-preview-table"><thead><tr><th>ID</th><th>Class</th><th>Value</th><th>Instance</th><th>Geometry</th></tr></thead><tbody>{annotations.map(annotation=><tr key={annotation.id}><td className="studio-preview-id" title={annotation.id}>{annotation.id.slice(0,8)}</td><td><span className="studio-preview-class"><i style={{background:classes.find(item=>item.id===annotation.classId)?.color??DEFAULT_CLASS.color}}/>{classes.find(item=>item.id===annotation.classId)?.name??"Unknown"}</span></td><td>{annotation.classValue}</td><td>{instances.find(item=>item.id===annotation.instanceId)?.name??"—"}</td><td><code>{JSON.stringify(annotation.geometry)}</code></td></tr>)}</tbody></table>{annotations.length===0&&<div className="studio-preview-empty">No annotations to preview yet.</div>}</div>}<footer><span>{previewTab==="visual"?"ORIGINAL IMAGE · READ ONLY":previewTab==="json"?"NATIVE VECTOR DATA · SOURCE COORDINATES":"CSV-STYLE ROWS · ONE VECTOR OBJECT PER ROW"}</span><span>{annotations.length} ANNOTATIONS</span></footer></section></div>}
    {classPendingMerge&&<div className="class-delete-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget&&!classMergeBusy){setClassPendingMerge(null);cancelClassEdit();}}}><section className="class-delete-modal" role="alertdialog" aria-modal="true" aria-labelledby="class-merge-title" aria-describedby="class-merge-description"><div className="class-delete-icon"><Check size={18}/></div><span className="section-kicker">MERGE DUPLICATE CLASS</span><h2 id="class-merge-title">Merge “{classPendingMerge.source.name}” into “{classPendingMerge.target.name}”?</h2><p id="class-merge-description">A class named “{classPendingMerge.target.name}” already exists. If you continue, every annotation, object instance, and supported legacy mask label assigned to “{classPendingMerge.source.name}” will be reassigned to “{classPendingMerge.target.name}” across all images in this project. The existing “{classPendingMerge.target.name}” class identity and color will be kept. This cannot be undone.</p><div className="class-delete-actions"><button type="button" onClick={()=>{setClassPendingMerge(null);cancelClassEdit();}} disabled={classMergeBusy}>No, cancel</button><button type="button" className="class-delete-confirm" onClick={()=>void confirmMergeClass()} disabled={classMergeBusy}>{classMergeBusy?"Merging…":"Yes, merge classes"}</button></div></section></div>}
    {classPendingDelete&&<div className="class-delete-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget&&!classDeleteBusy)setClassPendingDelete(null);}}><section className="class-delete-modal" role="alertdialog" aria-modal="true" aria-labelledby="class-delete-title" aria-describedby="class-delete-description"><div className="class-delete-icon"><Trash2 size={18}/></div><span className="section-kicker">DELETE CLASS</span><h2 id="class-delete-title">Delete “{classPendingDelete.name}”?</h2><p id="class-delete-description">All annotations and object instances assigned to this class will be permanently deleted from every image in this project. Nothing will be reassigned to another class. This action cannot be undone.</p><div className="class-delete-actions"><button type="button" onClick={()=>setClassPendingDelete(null)} disabled={classDeleteBusy}>Cancel</button><button type="button" className="class-delete-confirm" onClick={()=>void confirmDeleteClass()} disabled={classDeleteBusy}>{classDeleteBusy?"Deleting…":"Delete class"}</button></div></section></div>}
    {showImportProgress&&<DatasetImportDialog mode="loading" title="Preparing your dataset" description={archiveStatus} detail={archiveProgress===null?"Unpacking and validating the archive before saving.":archiveProgress+"% of images processed"} progress={archiveProgress}/>}
    {datasetImportConfirm&&<DatasetImportDialog mode="confirm" title={datasetImportConfirm.title} description={datasetImportConfirm.description} detail={datasetImportConfirm.detail} onConfirm={()=>resolveDatasetImportConfirmation(true)} onCancel={()=>resolveDatasetImportConfirmation(false)}/>}
    <footer className="studio-statusbar"><span>SOURCE IMAGE · READ ONLY</span><span>{cursor? `X ${Math.floor(cursor.x)} · Y ${Math.floor(cursor.y)}`:"X — · Y —"}</span><span>{saveMessage}</span></footer><div className="studio-next-step"><div className="studio-primary-shortcuts"><span><kbd>V</kbd> PAN</span><span><kbd>S</kbd> SELECT/MOVE</span><span><kbd>L</kbd> POLYLINE</span><span><kbd>P</kbd> POLYGON</span><span><kbd>R</kbd> RECTANGLE</span><span><kbd>C</kbd> CIRCLE</span><span><kbd>O</kbd> ELLIPSE</span><span><kbd>.</kbd> POINT</span><span><kbd>Ctrl/⌘ +/-</kbd> BRUSH SIZE</span><span><kbd>Ctrl/⌘ ←</kbd> PREV</span><span><kbd>Ctrl/⌘ →</kbd> NEXT</span></div><button className="studio-shortcuts-trigger" onClick={()=>setShowShortcuts(true)} aria-label="Open keyboard shortcuts" title="All keyboard shortcuts (?)"><span>SHORTCUTS</span> <kbd>?</kbd></button></div>{showShortcuts&&<div className="studio-shortcuts-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setShowShortcuts(false);}}><section className="studio-shortcuts-modal" role="dialog" aria-modal="true" aria-labelledby="studio-shortcuts-title"><header><div><span className="section-kicker">QUICK REFERENCE</span><h2 id="studio-shortcuts-title">Keyboard shortcuts</h2><p>Work faster with the annotation studio</p></div><button className="studio-shortcuts-close" onClick={()=>setShowShortcuts(false)} aria-label="Close shortcuts"><X size={16}/></button></header><div className="studio-shortcuts-content"><div className="studio-shortcuts-group"><h3>TOOLS</h3><div className="studio-shortcuts-grid"><span><kbd>V</kbd> Pan canvas</span><span><kbd>S</kbd> Select / move object</span><span><kbd>L</kbd> Polyline</span><span><kbd>P</kbd> Polygon</span><span><kbd>R</kbd> Rectangle</span><span><kbd>C</kbd> Circle</span><span><kbd>O</kbd> Ellipse</span><span><kbd>.</kbd> Point</span></div></div><div className="studio-shortcuts-group"><h3>EDIT</h3><div className="studio-shortcuts-grid"><span><kbd>Ctrl + click</kbd> Add / remove vector from selection</span><span><kbd>Ctrl/⌘ C</kbd> Copy selected vectors</span><span><kbd>Ctrl/⌘ V</kbd> Paste copied vector group</span><span><kbd>Enter</kbd> Finish polyline / polygon</span><span><kbd>Esc</kbd> Cancel current draft</span><span><kbd>Delete</kbd> Remove selected object</span><span><kbd>Ctrl/⌘ Z</kbd> Undo</span><span><kbd>Ctrl/⌘ Shift Z</kbd> Redo</span><span><kbd>Ctrl/⌘ Y</kbd> Redo</span><span><kbd>Ctrl/⌘ S</kbd> Save annotations</span></div></div><div className="studio-shortcuts-group"><h3>RASTER EDIT</h3><div className="studio-shortcuts-grid"><span><kbd>Ctrl/⌘ +</kbd> Increase brush / eraser size</span><span><kbd>Ctrl/⌘ −</kbd> Decrease brush / eraser size</span></div></div><div className="studio-shortcuts-group"><h3>NAVIGATION</h3><div className="studio-shortcuts-grid"><span><kbd>Ctrl/⌘ ←</kbd> Previous image</span><span><kbd>Ctrl/⌘ →</kbd> Next image</span></div></div><div className="studio-shortcuts-group"><h3>VIEW</h3><div className="studio-shortcuts-grid"><span><kbd>F</kbd> Toggle fullscreen</span><span><kbd>M</kbd> Show / hide vectors</span><span><kbd>+</kbd> Zoom in</span><span><kbd>−</kbd> Zoom out</span><span><kbd>0</kbd> Reset view</span></div></div></div><footer><span>Press <kbd>?</kbd> anytime to open this guide</span><button onClick={()=>setShowShortcuts(false)}>Got it</button></footer></section></div>}
  </section>;
}
