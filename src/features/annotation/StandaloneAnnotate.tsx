import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight, Check, ChevronDown, CloudUpload, FileImage, ImagePlus, LoaderCircle,
  Search, Trash2, Upload, X, LayoutGrid, List,
} from "lucide-react";
import { AnnotationCanvas } from "../annotation/AnnotationCanvas";
import { validateVectorAnnotation } from "./vectorGeometry";
import {
  deleteImageData, getAnnotation, getDatasets, getImageWorkflow, getImages, getProjects,
  saveAnnotations, saveDataset, saveProject, saveProjectClasses, updateDatasetImageSplit, updateImageWorkflow,
} from "../../storage/database";
import { importImageFiles, MAX_IMAGE_SIZE_BYTES } from "../datasets/imageIngestion";
import { importDatasetArchive } from "../annotation/datasetArchiveFormats";
import type { AnnotationRecord, DatasetRecord, ImportedImage, RejectedFile, StoredAnnotationRecord } from "../datasets/types";
import { MemoryManager } from "./MemoryManager";
import { ModelSetupModal } from "./ModelSetupModal";
import { DatasetImportDialog } from "./DatasetImportDialog";

const QUICK_PROJECT_ID = "maskforge-quick-annotations";
const QUICK_DATASET_ID = "maskforge-quick-images";
const ROUTE_STORAGE_KEY = "maskforge.annotation-route.v1";
type ImageStatus = "unannotated" | "in-progress" | "annotated" | "needs-review";
type SortMode = "recent" | "oldest" | "name" | "largest";
type LibraryView = "grid" | "list";
type StatusTrackingMode = "automatic" | "manual";
const STATUS_MODE_KEY = "maskforge.annotate-status-mode.v1";

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isAutomaticallyAnnotated(record?: StoredAnnotationRecord) {
  const vectors = record?.vectorObjects ?? [];
  return vectors.length >= 1 && vectors.every(validateVectorAnnotation);
}

function hasSavedAnnotations(record?: StoredAnnotationRecord) {
  return Boolean(record && (
    (record.vectorObjects?.length ?? 0) > 0
    || (record.polygons?.length ?? 0) > 0
    || (record.rasterMasks?.length ?? 0) > 0
    || record.mask
    || record.instanceMask
  ));
}

function readImageRoute() {
  const params = new URLSearchParams(window.location.search);
  const imageId = params.get("image") ?? "";
  if (imageId) return imageId;
  try {
    const stored = window.sessionStorage.getItem(ROUTE_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as { imageId?: string; pathname?: string };
      if (parsed.imageId && parsed.pathname === window.location.pathname) return parsed.imageId;
    }
  } catch {
    // The URL remains the primary source when session storage is unavailable.
  }
  return "";
}

function writeImageRoute(image: ImportedImage | null, replace = false) {
  const url = new URL(window.location.href);
  if (image) {
    url.searchParams.set("image", image.id);
    url.searchParams.set("project", QUICK_PROJECT_ID);
    url.searchParams.set("dataset", QUICK_DATASET_ID);
    try {
      window.sessionStorage.setItem(ROUTE_STORAGE_KEY, JSON.stringify({
        imageId: image.id, projectId: QUICK_PROJECT_ID, datasetId: QUICK_DATASET_ID,
        pathname: window.location.pathname,
      }));
    } catch {
      // URL-based restoration remains available.
    }
  } else {
    url.searchParams.delete("image");
    url.searchParams.delete("project");
    url.searchParams.delete("dataset");
    try { window.sessionStorage.removeItem(ROUTE_STORAGE_KEY); } catch { /* Ignore storage restrictions. */ }
  }
  const nextUrl = url.pathname + url.search + url.hash;
  if (replace) window.history.replaceState({ maskforgeAnnotation: Boolean(image) }, "", nextUrl);
  else window.history.pushState({ maskforgeAnnotation: Boolean(image) }, "", nextUrl);
}

const statusLabel: Record<ImageStatus, string> = {
  unannotated: "Not annotated",
  "in-progress": "In progress",
  annotated: "Annotated",
  "needs-review": "Needs review",
};

export function StandaloneAnnotate() {
  const [images, setImages] = useState<ImportedImage[]>([]);
  const [activeImage, setActiveImage] = useState<ImportedImage | null>(null);
  const [dataset, setDataset] = useState<DatasetRecord | null>(null);
  const [statuses, setStatuses] = useState<Record<string, ImageStatus>>({});
  const [trackingMode, setTrackingMode] = useState<StatusTrackingMode>(() => {
    try { return window.localStorage.getItem(STATUS_MODE_KEY) === "manual" ? "manual" : "automatic"; }
    catch { return "automatic"; }
  });
  const [updatingStatus, setUpdatingStatus] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortMode>("recent");
  const [sortOpen, setSortOpen] = useState(false);
  const [viewMode, setViewMode] = useState<LibraryView>("grid");
  const [selected, setSelected] = useState<string[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [datasetImportDialog, setDatasetImportDialog] = useState<{ mode: "loading" | "confirm"; title: string; description: string; detail?: string; progress?: number | null } | null>(null);
  const datasetImportConfirmResolver = useRef<((accepted: boolean) => void) | null>(null);
  function requestDatasetImportConfirmation(details: { title: string; description: string; detail: string }) {
    return new Promise<boolean>(resolve => { datasetImportConfirmResolver.current = resolve; setDatasetImportDialog({ mode: "confirm", ...details }); });
  }
  function resolveDatasetImportConfirmation(accepted: boolean) {
    setDatasetImportDialog(current => current ? { ...current, mode: "loading", title: "Importing your dataset", description: "Saving images, annotations, classes, and dataset splits…", detail: "Please keep this tab open." } : null);
    datasetImportConfirmResolver.current?.(accepted);
    datasetImportConfirmResolver.current = null;
    if (!accepted) setDatasetImportDialog(null);
  }
  const [isDragging, setIsDragging] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState("");
  const [rejectedFiles, setRejectedFiles] = useState<RejectedFile[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const datasetArchiveRef = useRef<HTMLInputElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);

  const refreshImages = useCallback(async () => {
    const storedImages = await getImages();
    const nextImages = storedImages.filter(item => item.projectId === QUICK_PROJECT_ID).map(item => ({
      id: item.id, projectId: item.projectId, datasetId: item.datasetId,
      projectIds: item.projectIds, datasetIds: item.datasetIds, splitByDataset: item.splitByDataset,
      name: item.name, mimeType: item.mimeType, size: item.size, width: item.width,
      height: item.height, createdAt: item.createdAt, workflowStatus: item.workflowStatus,
      workflowUpdatedAt: item.workflowUpdatedAt, thumbnailUrl: URL.createObjectURL(item.thumbnail),
    }));
    setImages(nextImages);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [projects, datasets] = await Promise.all([getProjects(), getDatasets()]);
        let project = projects.find(item => item.id === QUICK_PROJECT_ID);
        if (!project) {
          const now = Date.now();
          project = { id: QUICK_PROJECT_ID, name: "Quick annotations", description: "Private image workspace for standalone annotation", createdAt: now, updatedAt: now };
          await saveProject(project);
        }
        let quickDataset = datasets.find(item => item.id === QUICK_DATASET_ID);
        if (!quickDataset) {
          quickDataset = { id: QUICK_DATASET_ID, projectId: QUICK_PROJECT_ID, name: "Quick images", imageCount: 0, createdAt: Date.now() };
          await saveDataset(quickDataset);
        }
        if (cancelled) return;
        setDataset(quickDataset);
        await refreshImages();
        if (!cancelled) setIsReady(true);
      } catch (error) {
        if (!cancelled) {
          setNotice(error instanceof Error ? error.message : "Could not prepare the local image library.");
          setIsReady(true);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [refreshImages]);

  useEffect(() => () => images.forEach(image => URL.revokeObjectURL(image.thumbnailUrl)), [images]);

  useEffect(() => {
    if (!sortOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (event.target instanceof Node && !sortMenuRef.current?.contains(event.target)) setSortOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSortOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [sortOpen]);

  const refreshStatuses = useCallback(async () => {
    if (!images.length) { setStatuses({}); return; }
    const entries = await Promise.all(images.map(async image => {
      const annotation = await getAnnotation(image.id, QUICK_PROJECT_ID);
      if (trackingMode === "automatic") {
        const status: ImageStatus = isAutomaticallyAnnotated(annotation)
          ? "annotated"
          : hasSavedAnnotations(annotation) ? "in-progress" : "unannotated";
        return [image.id, status] as const;
      }
      const [workflow] = await Promise.all([getImageWorkflow(image.id, QUICK_PROJECT_ID)]);
      const explicit = workflow ?? image.workflowStatus;
      return [image.id, explicit ?? (hasSavedAnnotations(annotation) ? "in-progress" : "unannotated")] as const;
    }));
    setStatuses(Object.fromEntries(entries));
  }, [images, trackingMode]);

  useEffect(() => {
    let cancelled = false;
    void refreshStatuses().catch(error => {
      if (!cancelled) setNotice(error instanceof Error ? error.message : "Could not load annotation status.");
    });
    return () => { cancelled = true; };
  }, [refreshStatuses]);

  useEffect(() => {
    try { window.localStorage.setItem(STATUS_MODE_KEY, trackingMode); } catch { /* Keep this session's preference. */ }
  }, [trackingMode]);

  async function changeImageStatus(imageId: string, status: ImageStatus) {
    if (trackingMode !== "manual" || updatingStatus) return;
    setUpdatingStatus(imageId);
    try {
      await updateImageWorkflow(imageId, status, QUICK_PROJECT_ID);
      setStatuses(current => ({ ...current, [imageId]: status }));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update image status.");
    } finally {
      setUpdatingStatus(null);
    }
  }

  useEffect(() => {
    const syncRoute = () => {
      const imageId = new URLSearchParams(window.location.search).get("image") ?? "";
      if (!imageId) { setActiveImage(null); return; }
      const image = images.find(item => item.id === imageId);
      if (image) setActiveImage(image);
    };
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, [images]);

  useEffect(() => {
    const imageId = readImageRoute();
    if (!imageId) return;
    const image = images.find(item => item.id === imageId);
    if (image) setActiveImage(image);
  }, [images]);

  const visibleImages = useMemo(() => {
    const term = query.trim().toLowerCase();
    const result = images.filter(image => !term || image.name.toLowerCase().includes(term));
    result.sort((a, b) => {
      if (sort === "oldest") return a.createdAt - b.createdAt;
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "largest") return b.size - a.size;
      return b.createdAt - a.createdAt;
    });
    return result;
  }, [images, query, sort]);

  const totalImageBytes = useMemo(() => images.reduce((total, image) => total + image.width * image.height * 4, 0), [images]);
  const selectedVisible = visibleImages.filter(image => selected.includes(image.id)).length;
  const allVisibleSelected = visibleImages.length > 0 && selectedVisible === visibleImages.length;
  const statusCounts = useMemo(() => images.reduce((counts, image) => {
    const status = statuses[image.id] ?? "unannotated";
    counts[status] += 1;
    return counts;
  }, { unannotated: 0, "in-progress": 0, annotated: 0, "needs-review": 0 } as Record<ImageStatus, number>), [images, statuses]);

  async function handleFiles(fileList: FileList | File[] | null) {
    const files = fileList ? Array.from(fileList) : [];
    if (!files.length || !dataset || isImporting) return;
    setIsImporting(true);
    setNotice("");
    setRejectedFiles([]);
    try {
      const result = await importImageFiles(QUICK_PROJECT_ID, QUICK_DATASET_ID, files, (completed, total, saved) => {
        setNotice("Preparing image " + completed.toLocaleString() + " of " + total.toLocaleString() + " · " + saved.toLocaleString() + " saved");
      });
      if (result.imported.length) {
        const nextDataset = { ...dataset, imageCount: dataset.imageCount + result.imported.length };
        await saveDataset(nextDataset);
        setDataset(nextDataset);
        await refreshImages();
        setNotice(`Added ${result.imported.length} image${result.imported.length === 1 ? "" : "s"} to your library.`);
      } else {
        setNotice("No images were added. Check the file format and size.");
      }
      setRejectedFiles(result.rejected);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Image import failed.");
    } finally {
      setIsImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleYoloDatasetArchive(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file || !dataset || isImporting) return;
    setIsImporting(true);
    setDatasetImportDialog({ mode: "loading", title: "Reading your dataset", description: "Unpacking the ZIP and preparing YOLO segmentation annotations…", detail: file.name, progress: null });
    setNotice("");
    setRejectedFiles([]);
    try {
      const entries = await importDatasetArchive(file, "yolo-segmentation", (completed, total) => setDatasetImportDialog({ mode: "loading", title: "Reading your dataset", description: "Inspecting image dimensions in small batches…", detail: completed.toLocaleString()+" of "+total.toLocaleString()+" images checked", progress: total ? Math.round(completed / total * 100) : null }));
      if (!entries.length || entries.some(entry => !(entry.original instanceof Blob))) throw new Error("This ZIP must contain images/, labels/, and data.yaml for a complete YOLO segmentation import.");
      const names = entries.map(entry => entry.imageName.toLowerCase());
      if (new Set(names).size !== names.length) throw new Error("The archive contains duplicate image filenames.");
      const existing = new Set(images.map(item => item.name.split("/").pop()?.toLowerCase() ?? item.name.toLowerCase()));
      if (names.some(name => existing.has(name))) throw new Error("Some filenames already exist in your library. Use a fresh image library or remove the duplicates before importing.");
      const polygonCount = entries.reduce((sum, entry) => sum + entry.bundle.annotations.length, 0);
      const classCount = new Set(entries.flatMap(entry => entry.bundle.classes.map(cls => cls.id))).size;
      setDatasetImportDialog(null);
      const accepted = await requestDatasetImportConfirmation({ title: "Import YOLO segmentation dataset?", description: "MaskForge found "+entries.length.toLocaleString()+" images. Their segmentation polygons, classes, and train/validation/test assignments will be added to your image library.", detail: entries.length.toLocaleString()+" images · "+polygonCount.toLocaleString()+" polygons · "+classCount+" classes" });
      if (!accepted) return;
      setDatasetImportDialog({ mode: "loading", title: "Importing your dataset", description: "Preparing images and saving them to your library…", detail: "0 of "+entries.length.toLocaleString()+" images processed", progress: 0 });
      const files = entries.map(entry => new File([entry.original!], entry.imageName, { type: entry.original!.type || "image/jpeg" }));
      const result = await importImageFiles(QUICK_PROJECT_ID, QUICK_DATASET_ID, files, (completed, total, saved) => {
        setDatasetImportDialog({ mode: "loading", title: "Importing your dataset", description: "Preparing and saving source images…", detail: completed.toLocaleString()+" of "+total.toLocaleString()+" processed · "+saved.toLocaleString()+" saved", progress: total ? Math.round(completed / total * 100) : null });
      });
      if (result.rejected.length || result.imported.length !== entries.length) throw new Error("Some archive images could not be added: " + result.rejected.slice(0, 4).map(item => item.name + " — " + item.reason).join("; "));
      const importedByName = new Map(result.imported.map(item => [item.name.toLowerCase(), item]));
      const classMap = new Map(entries.flatMap(entry => entry.bundle.classes).map(cls => [cls.id, cls]));
      const sharedClasses = [...classMap.values()].sort((a, b) => a.value - b.value);
      const records = entries.map(entry => {
        const target = importedByName.get(entry.imageName.toLowerCase());
        if (!target) throw new Error("Could not match imported image " + entry.imageName + " to its annotations.");
        return { id: target.id, projectId: QUICK_PROJECT_ID, imageId: target.id, width: target.width, height: target.height, classes: sharedClasses, instances: entry.bundle.instances, vectorObjects: entry.bundle.annotations, updatedAt: Date.now() } satisfies AnnotationRecord;
      });
      for (let offset = 0; offset < records.length; offset += 100) {
        await saveAnnotations(records.slice(offset, offset + 100), QUICK_PROJECT_ID);
        setDatasetImportDialog({ mode: "loading", title: "Saving annotations", description: "Writing segmentation polygons and class metadata…", detail: Math.min(offset + 100, records.length).toLocaleString()+" of "+records.length.toLocaleString()+" annotation records saved", progress: Math.round(Math.min(offset + 100, records.length) / records.length * 100) });
      }
      await saveProjectClasses(QUICK_PROJECT_ID, sharedClasses);
      const splitEntries = entries.filter(entry => entry.split);
      for (let offset = 0; offset < splitEntries.length; offset += 50) await Promise.all(splitEntries.slice(offset, offset + 50).map(entry => {
        const target = importedByName.get(entry.imageName.toLowerCase());
        return target ? updateDatasetImageSplit(QUICK_DATASET_ID, target.id, entry.split!) : Promise.resolve();
      }));
      const nextDataset = { ...dataset, imageCount: dataset.imageCount + result.imported.length, updatedAt: Date.now() };
      await saveDataset(nextDataset);
      setDataset(nextDataset);
      await refreshImages();
      setNotice("Imported " + result.imported.length + " images, " + polygonCount + " polygons, and " + sharedClasses.length + " classes. Train/validation/test splits were preserved.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "YOLO segmentation dataset import failed.");
    } finally {
      setIsImporting(false);
      setDatasetImportDialog(null);
      if (datasetArchiveRef.current) datasetArchiveRef.current.value = "";
    }
  }

  async function removeSelected() {
    if (!selected.length || isDeleting) return;
    setIsDeleting(true);
    try {
      const count = selected.length;
      await deleteImageData(selected);
      setImages(current => current.filter(image => !selected.includes(image.id)));
      setSelected([]);
      setConfirmDelete(false);
      setNotice(`Deleted ${count} image${count === 1 ? "" : "s"} and their associated annotation data.`);
      const nextDatasets = await getDatasets();
      setDataset(nextDatasets.find(item => item.id === QUICK_DATASET_ID) ?? dataset);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not delete the selected images.");
    } finally {
      setIsDeleting(false);
    }
  }

  function openImage(image: ImportedImage) {
    writeImageRoute(image);
    setActiveImage(image);
  }

  function closeEditor() {
    writeImageRoute(null, true);
    setActiveImage(null);
    void refreshStatuses().catch(error => setNotice(error instanceof Error ? error.message : "Could not refresh image statuses."));
  }

  if (activeImage) {
    return <>
    <ModelSetupModal />
    <main className="standalone-annotate-editor">
      <AnnotationCanvas
        image={activeImage}
        images={images}
        onImagesImported={async () => { await refreshImages(); const stored = await getImages(); const count = stored.filter(item => (item.datasetIds ?? [item.datasetId]).includes(QUICK_DATASET_ID)).length; if (dataset) { const next = { ...dataset, imageCount: count, updatedAt: Date.now() }; await saveDataset(next); setDataset(next); } }}
        onNavigate={image => { writeImageRoute(image, true); setActiveImage(image); }}
        onClose={closeEditor}
        backLabel="Back to images"
      />
    </main>
    <MemoryManager imageBytes={totalImageBytes} imageCount={images.length} />
    </>;
  }

  return <main
    className={`standalone-annotate-page standalone-library-page${isDragging ? " is-dragging" : ""}`}
    onDragEnter={event => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); dragDepth.current += 1; setIsDragging(true); } }}
    onDragOver={event => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }}
    onDragLeave={event => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setIsDragging(false); } }}
    onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); dragDepth.current = 0; setIsDragging(false); void handleFiles(event.dataTransfer.files); } }}
  >
    <ModelSetupModal />
    <div className="standalone-annotate-shell standalone-library-shell">
      <header className="standalone-annotate-header">
        <a className="standalone-brand-link" href={window.location.pathname.replace(/annotate\/?$/, "") || "/"} aria-label="maskforge home">
          <div className="brand-lockup"><div className="brand-mark" aria-hidden="true"><span/><span/><span/><span/></div><span className="brand-name">mask<span>forge</span></span></div>
        </a>
        <div className="standalone-library-header-actions"><span className="standalone-local-note">YOUR IMAGES STAY IN THIS BROWSER</span><button className="create-button" type="button" onClick={() => datasetArchiveRef.current?.click()} disabled={!isReady || isImporting}><FileImage size={14}/>{isImporting ? "Importing…" : "Import YOLO dataset"}</button><button className="create-button" type="button" onClick={() => fileRef.current?.click()} disabled={!isReady || isImporting}><Upload size={14}/>{isImporting ? "Adding…" : "Add images"}</button></div>
      </header>

      <section className="standalone-library-hero">
        <div className="brand-lockup standalone-library-hero-brand" aria-label="maskforge">
          <div className="brand-mark" aria-hidden="true"><span/><span/><span/><span/></div>
          <span className="brand-name">mask<span>forge</span></span>
        </div>
        <span className="section-kicker">IMAGE ANNOTATION · NO SETUP REQUIRED</span>
        <h1>Annotate images.<br /><em>Keep it simple.</em></h1>
        <p>Upload an image, draw your annotations, and export them in the format you need. No project setup required.</p>
      </section>

      <section className={`standalone-dropzone${isDragging ? " is-active" : ""}`} aria-label="Upload images">
        <div className="standalone-dropzone-icon"><CloudUpload size={22}/></div>
        <div><strong>{isImporting ? "Adding images to your library…" : "Drag and drop images here"}</strong><span>or <button type="button" onClick={() => fileRef.current?.click()} disabled={!isReady || isImporting}>browse files</button></span></div>
        <small>JPG · PNG · WebP · GIF · BMP · AVIF · Up to {formatBytes(MAX_IMAGE_SIZE_BYTES)} per image</small>
        {isImporting && <LoaderCircle className="standalone-upload-spinner" size={18}/>}
      </section>

      {notice && <div className="standalone-library-notice" role="status"><Check size={14}/><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss notice"><X size={14}/></button></div>}
      {rejectedFiles.length > 0 && <div className="standalone-rejected"><strong>{rejectedFiles.length} file{rejectedFiles.length === 1 ? "" : "s"} skipped</strong>{rejectedFiles.map(file => <span key={file.name}>{file.name} — {file.reason}</span>)}</div>}

      <section className="standalone-library-content">
        <div className="standalone-library-toolbar">
          <div className="standalone-library-title"><div><span className="section-kicker">THIS BROWSER</span><h2>Your images <span className="heading-count">{images.length}</span></h2></div></div>
          <div className="standalone-library-controls">
            <label className="standalone-library-search"><Search size={15}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search filenames…" aria-label="Search images"/></label>
            <div className={`standalone-library-sort${sortOpen ? " is-open" : ""}`} ref={sortMenuRef}>
              <span className="standalone-library-sort-label">Sort</span>
              <button className="standalone-library-sort-trigger" type="button" aria-label="Sort images" aria-haspopup="listbox" aria-expanded={sortOpen} onClick={() => setSortOpen(open => !open)}>
                <span>{({ recent: "Recently added", oldest: "Oldest first", name: "Name A–Z", largest: "Largest files" })[sort]}</span><ChevronDown size={13}/>
              </button>
              {sortOpen && <div className="standalone-library-sort-menu" role="listbox" aria-label="Sort images">
                {([{ value: "recent", label: "Recently added" }, { value: "oldest", label: "Oldest first" }, { value: "name", label: "Name A–Z" }, { value: "largest", label: "Largest files" }] as const).map(option => (
                  <button key={option.value} type="button" role="option" aria-selected={sort === option.value} className={`standalone-library-sort-option${sort === option.value ? " is-selected" : ""}`} onClick={() => { setSort(option.value); setSortOpen(false); }}>
                    <span>{option.label}</span>{sort === option.value && <Check size={13}/>}
                  </button>
                ))}
              </div>}
            </div>

            <div className="standalone-library-view-toggle" role="group" aria-label="Image layout">
              <button type="button" className={viewMode === "grid" ? "is-active" : ""} aria-label="Grid view" aria-pressed={viewMode === "grid"} onClick={() => setViewMode("grid")}><LayoutGrid size={15}/></button>
              <button type="button" className={viewMode === "list" ? "is-active" : ""} aria-label="List view" aria-pressed={viewMode === "list"} onClick={() => setViewMode("list")}><List size={15}/></button>
            </div>
          </div>
        </div>

        <div className="standalone-status-controls"><div><strong>Status tracking</strong><span>{trackingMode === "automatic" ? "Based on saved annotation data" : "Set each image status yourself"}</span></div><div className="standalone-status-mode" role="group" aria-label="Status tracking mode"><button type="button" className={trackingMode === "automatic" ? "is-active" : ""} aria-pressed={trackingMode === "automatic"} onClick={() => setTrackingMode("automatic")}> <Check size={12}/> Automatic</button><button type="button" className={trackingMode === "manual" ? "is-active" : ""} aria-pressed={trackingMode === "manual"} onClick={() => setTrackingMode("manual")}>Manual</button></div></div>
        <div className="standalone-library-stats" aria-label="Image library statistics">
          <div className="standalone-library-stat"><span>Total images</span><strong>{images.length}</strong></div>
          <div className="standalone-library-stat status-annotated"><span>Annotated</span><strong>{statusCounts.annotated}</strong></div>
          <div className="standalone-library-stat status-in-progress"><span>In progress</span><strong>{statusCounts["in-progress"]}</strong></div>
          <div className="standalone-library-stat status-needs-review"><span>Needs review</span><strong>{statusCounts["needs-review"]}</strong></div>
          <div className="standalone-library-stat status-unannotated"><span>Not annotated</span><strong>{statusCounts.unannotated}</strong></div>
        </div>

        {selected.length > 0 && <div className="standalone-selection-bar"><span><strong>{selected.length}</strong> selected</span><button type="button" onClick={() => setSelected([])}>Clear selection</button><button type="button" className="standalone-delete-action" onClick={() => setConfirmDelete(true)}><Trash2 size={13}/>Delete selected</button></div>}

        {!isReady ? <div className="standalone-library-empty"><LoaderCircle size={24}/><strong>Loading your image library…</strong></div>
          : visibleImages.length ? <>
            <div className="standalone-selection-row"><span>{visibleImages.length} image{visibleImages.length === 1 ? "" : "s"}{query ? " found" : ""}</span><button type="button" onClick={() => setSelected(current => allVisibleSelected ? current.filter(id => !visibleImages.some(image => image.id === id)) : [...new Set([...current, ...visibleImages.map(image => image.id)])])}>{allVisibleSelected ? "Clear visible selection" : "Select all"}</button></div>
            <div className={`standalone-library-grid${viewMode === "list" ? " is-list-view" : ""}`}>{visibleImages.map(image => {
              const imageStatus = statuses[image.id] ?? "unannotated";
              return <article className={`standalone-library-card${selected.includes(image.id) ? " is-selected" : ""}`} key={image.id}>
                <div className="standalone-library-thumb">
                  <button className="standalone-library-open" type="button" onClick={() => openImage(image)} aria-label={`Open ${image.name} for annotation`}><img src={image.thumbnailUrl} alt=""/><span className="standalone-open-overlay"><ArrowUpRight size={17}/> Open in canvas</span></button>
                  <label className="standalone-image-select" title={`Select ${image.name}`}><input type="checkbox" checked={selected.includes(image.id)} onChange={() => setSelected(current => current.includes(image.id) ? current.filter(id => id !== image.id) : [...current, image.id])} aria-label={`Select ${image.name}`}/><span><Check size={12}/></span></label>
                  <button className="standalone-image-delete" type="button" onClick={() => { setSelected([image.id]); setConfirmDelete(true); }} aria-label={`Delete ${image.name}`} title="Delete image"><Trash2 size={14}/></button>
                </div>
                <div className="standalone-library-card-info"><strong title={image.name}>{image.name}</strong><span>{image.width} × {image.height} · {formatBytes(image.size)}</span><div className="standalone-library-card-footer">{trackingMode === "manual" ? <label className="standalone-status-select-label"><span className={`standalone-image-status status-${imageStatus}`}><i/>{statusLabel[imageStatus]}</span><select aria-label={`Set status for ${image.name}`} value={imageStatus} disabled={updatingStatus === image.id} onChange={event => void changeImageStatus(image.id, event.target.value as ImageStatus)}>{(["unannotated", "in-progress", "annotated", "needs-review"] as ImageStatus[]).map(status => <option key={status} value={status}>{statusLabel[status]}</option>)}</select></label> : <span className={`standalone-image-status status-${imageStatus}`}><i/>{statusLabel[imageStatus]}</span>}<span>{new Date(image.createdAt).toLocaleDateString()}</span></div></div>
              </article>;
            })}</div>
          </> : <div className="standalone-library-empty"><FileImage size={27}/><strong>{images.length ? "No images match your search" : "Your image library is empty"}</strong><span>{images.length ? "Try another filename." : "Drop images anywhere on this page, or browse your device to add the first ones."}</span>{!images.length && <button className="create-button" onClick={() => fileRef.current?.click()} disabled={!isReady}><ImagePlus size={14}/>Choose images</button>}</div>}
      </section>

      <footer className="standalone-annotate-footer"><span>MASKFORGE · STANDALONE IMAGE ANNOTATION</span><span>LOCAL-FIRST BY DESIGN</span></footer>
      <input ref={fileRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif" multiple onChange={event => void handleFiles(event.target.files)}/>
      <input ref={datasetArchiveRef} className="visually-hidden" type="file" accept=".zip,application/zip" onChange={event => void handleYoloDatasetArchive(event.target.files)}/>
    </div>

    {datasetImportDialog && <DatasetImportDialog mode={datasetImportDialog.mode} title={datasetImportDialog.title} description={datasetImportDialog.description} detail={datasetImportDialog.detail} progress={datasetImportDialog.progress} onConfirm={() => resolveDatasetImportConfirmation(true)} onCancel={() => resolveDatasetImportConfirmation(false)} />}
    {isDragging && <div className="standalone-drag-overlay" aria-hidden="true"><div><CloudUpload size={34}/><strong>Drop images to add them</strong><span>They’ll appear in your image library</span></div></div>}

    <MemoryManager imageBytes={totalImageBytes} imageCount={images.length} />
    {confirmDelete && <div className="standalone-delete-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !isDeleting) setConfirmDelete(false); }}><section className="standalone-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="standalone-delete-title"><div className="standalone-delete-dialog-top"><span className="section-kicker">DELETE IMAGES</span><button type="button" className="icon-button small" onClick={() => setConfirmDelete(false)} disabled={isDeleting} aria-label="Close"><X size={15}/></button></div><div className="standalone-delete-icon"><Trash2 size={19}/></div><h2 id="standalone-delete-title">Delete {selected.length} image{selected.length === 1 ? "" : "s"}?</h2><p>This permanently removes the original files, thumbnails and all annotations associated with {selected.length === 1 ? "this image" : "these images"}. This cannot be undone.</p><div className="standalone-delete-dialog-actions"><button type="button" className="cancel-button" onClick={() => setConfirmDelete(false)} disabled={isDeleting}>Cancel</button><button type="button" className="standalone-delete-confirm" onClick={() => void removeSelected()} disabled={isDeleting}>{isDeleting ? "Deleting…" : "Delete permanently"}</button></div></section></div>}
  </main>;
}
