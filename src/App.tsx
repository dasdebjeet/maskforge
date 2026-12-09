import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, ArrowRight, ArrowUpRight, Bell, Check, ChevronDown, CircleHelp,
  Command, Database, FileImage, FolderKanban, Grid2X2, ImagePlus, Layers3,
  Plus, Search, Settings2, Sparkles, Upload, X,
} from "lucide-react";
import { getDatasets, getImages, getProjects, getProjectDatasetLinks, getStorageEstimate, saveAnnotations, saveDataset, saveProject, saveProjectClasses, updateDatasetImageSplit } from "./storage/database";
import { importImageFiles } from "./features/datasets/imageIngestion";
import type { AnnotationRecord, DatasetRecord, ImportedImage, ProjectDatasetLink, ProjectRecord, RejectedFile } from "./features/datasets/types";
import { importDatasetArchive } from "./features/annotation/datasetArchiveFormats";
import { AnnotationCanvas } from "./features/annotation/AnnotationCanvas";
import { ProjectManagement } from "./features/projects/ProjectManagement";
import { ProjectImageLibrary } from "./features/projects/ProjectImageLibrary";
import { DatasetWorkspace } from "./features/datasets/DatasetWorkspace";
import { GuidedProjectWizard } from "./features/projects/GuidedProjectWizard";
import { Sam2Lab } from "./features/models/Sam2Lab";
import { StandaloneAnnotate } from "./features/annotation/StandaloneAnnotate";
import { DatasetAIStudio } from "./features/models/DatasetAIStudio";
import { DatasetImportDialog } from "./features/annotation/DatasetImportDialog";

const QUICK_PROJECT_ID = "maskforge-quick-annotations";
const QUICK_DATASET_ID = "maskforge-quick-images";
const GLOBAL_LIBRARY_PROJECT_ID = "maskforge-global-library";
const GLOBAL_LIBRARY_DATASET_ID = "maskforge-library-inbox";

const ANNOTATION_IMAGE_PARAM = "image";
const ANNOTATION_PROJECT_PARAM = "project";
const ANNOTATION_DATASET_PARAM = "dataset";

const ANNOTATION_ROUTE_STORAGE_KEY = "maskforge.annotation-route.v1";

function readAnnotationRoute() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = {
    imageId: params.get(ANNOTATION_IMAGE_PARAM) ?? "",
    projectId: params.get(ANNOTATION_PROJECT_PARAM) ?? "",
    datasetId: params.get(ANNOTATION_DATASET_PARAM) ?? "",
  };
  if (fromUrl.imageId) return fromUrl;

  // Keep a same-tab recovery copy as a fallback for static hosts or browser
  // refreshes that restore the app shell without preserving the query string.
  try {
    const stored = window.sessionStorage.getItem(ANNOTATION_ROUTE_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<typeof fromUrl> & { pathname?: string };
      if (typeof parsed.imageId === "string" && parsed.imageId
        && parsed.pathname === window.location.pathname) {
        return {
          imageId: parsed.imageId,
          projectId: typeof parsed.projectId === "string" ? parsed.projectId : "",
          datasetId: typeof parsed.datasetId === "string" ? parsed.datasetId : "",
        };
      }
    }
  } catch {
    // The URL remains the primary route source when session storage is unavailable.
  }
  return fromUrl;
}

function writeAnnotationRoute(image: ImportedImage | null, context?: { projectId?: string; datasetId?: string }, replace = false) {
  const url = new URL(window.location.href);
  if (image) {
    url.searchParams.set(ANNOTATION_IMAGE_PARAM, image.id);
    if (context?.projectId) url.searchParams.set(ANNOTATION_PROJECT_PARAM, context.projectId);
    if (context?.datasetId) url.searchParams.set(ANNOTATION_DATASET_PARAM, context.datasetId);
    try {
      window.sessionStorage.setItem(ANNOTATION_ROUTE_STORAGE_KEY, JSON.stringify({
        imageId: image.id,
        projectId: context?.projectId ?? "",
        datasetId: context?.datasetId ?? "",
        pathname: window.location.pathname,
      }));
    } catch {
      // URL-based restoration still works when session storage is unavailable.
    }
  } else {
    url.searchParams.delete(ANNOTATION_IMAGE_PARAM);
    url.searchParams.delete(ANNOTATION_PROJECT_PARAM);
    url.searchParams.delete(ANNOTATION_DATASET_PARAM);
    try {
      window.sessionStorage.removeItem(ANNOTATION_ROUTE_STORAGE_KEY);
    } catch {
      // Route cleanup must not prevent leaving the annotation canvas.
    }
  }
  const nextUrl = url.pathname + url.search + url.hash;
  if (replace) window.history.replaceState({ maskforgeAnnotation: Boolean(image) }, "", nextUrl);
  else window.history.pushState({ maskforgeAnnotation: Boolean(image) }, "", nextUrl);
}

function isStandaloneAnnotateRoute() {
  const pathname = window.location.pathname.split("/").filter(Boolean).join("/");
  return pathname.split("/").pop() === "annotate";
}

const navItems = [
  { label: "Overview", icon: Grid2X2 },
  { label: "Projects", icon: FolderKanban },
  { label: "Datasets", icon: Database },
  { label: "Images", icon: FileImage },
  { label: "AI Studio", icon: Sparkles },
  { label: "Experiments", icon: Activity },
];

function BrandMark() {
  return <div className="brand-lockup"><div className="brand-mark" aria-hidden="true"><span /><span /><span /><span /></div><span className="brand-name">mask<span>forge</span></span></div>;
}
function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function DashboardApp() {
  const [activeNav, setActiveNav] = useState("Overview");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [guidedProjectId, setGuidedProjectId] = useState(() => window.localStorage.getItem("maskforge.guidedProjectId") ?? "");
  const [guidedStep, setGuidedStepState] = useState(() => Math.min(5, Math.max(1, Number(window.localStorage.getItem("maskforge.guidedStep") ?? "1") || 1)));
  const [guidedOpen, setGuidedOpen] = useState(false);
  const [resumeGuidedAfterAnnotation, setResumeGuidedAfterAnnotation] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [images, setImages] = useState<ImportedImage[]>([]);
  const [projectDatasetLinks, setProjectDatasetLinks] = useState<ProjectDatasetLink[]>([]);
  const [activeImage, setActiveImage] = useState<ImportedImage | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState(() => readAnnotationRoute().projectId);
  const [rejectedFiles, setRejectedFiles] = useState<RejectedFile[]>([]);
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
  const [storageUsage, setStorageUsage] = useState(0);
  const [storageQuota, setStorageQuota] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const libraryFileRef = useRef<HTMLInputElement>(null);
  const datasetArchiveRef = useRef<HTMLInputElement>(null);
  function startGuidedSetup(projectId: string, step = 1) {
    setSelectedProjectId(projectId);
    setGuidedProjectId(projectId);
    setGuidedStepState(step);
    window.localStorage.setItem("maskforge.guidedProjectId", projectId);
    window.localStorage.setItem("maskforge.guidedStep", String(step));
    setGuidedOpen(true);
  }
  function updateGuidedStep(step: number) {
    const nextStep = Math.min(5, Math.max(1, step));
    setGuidedStepState(nextStep);
    window.localStorage.setItem("maskforge.guidedStep", String(nextStep));
  }

  async function refreshWorkspace() {
    const [nextProjects, nextDatasets, nextImages, nextLinks, estimate] = await Promise.all([
      getProjects(), getDatasets(), getImages(), getProjectDatasetLinks(), getStorageEstimate(),
    ]);
    const workspaceProjects = nextProjects.filter((project) => project.id !== QUICK_PROJECT_ID);
    const workspaceDatasets = nextDatasets.filter((dataset) => dataset.id !== QUICK_DATASET_ID);
    const workspaceImages = nextImages.filter((image) => (image.datasetIds ?? [image.datasetId]).some(id => id !== QUICK_DATASET_ID));
    setProjects(workspaceProjects.sort((a, b) => b.updatedAt - a.updatedAt));
    setDatasets(workspaceDatasets.sort((a, b) => b.createdAt - a.createdAt));
    setProjectDatasetLinks(nextLinks);
    setImages(workspaceImages.map((image) => ({
      id: image.id, projectId: image.projectId, datasetId: image.datasetId,
      projectIds: image.projectIds, datasetIds: image.datasetIds, splitByDataset: image.splitByDataset,
      name: image.name, mimeType: image.mimeType, size: image.size,
      width: image.width, height: image.height, createdAt: image.createdAt,
      workflowStatus: image.workflowStatus, workflowUpdatedAt: image.workflowUpdatedAt,
      thumbnailUrl: URL.createObjectURL(image.thumbnail),
    })));
    setStorageUsage(estimate?.usage ?? 0);
    setStorageQuota(estimate?.quota ?? 0);
    if (!selectedProjectId && workspaceProjects[0]) setSelectedProjectId(workspaceProjects[0].id);
  }

  useEffect(() => {
    void refreshWorkspace().catch((error: unknown) => setNotice(error instanceof Error ? error.message : "Could not load local workspace data."));
    // Initial database hydration only; mutations call refreshWorkspace explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const syncRoute = () => {
      const route = readAnnotationRoute();
      if (route.projectId) setSelectedProjectId(route.projectId);
      if (!route.imageId) {
        setActiveImage(null);
        return;
      }
      const image = images.find(item => item.id === route.imageId);
      if (!image) return;
      const projectId = route.projectId || selectedProjectId || image.projectId;
      const linkedDatasetIds = projectDatasetLinks.filter(link => link.projectId === projectId).map(link => link.datasetId);
      const datasetId = route.datasetId || (image.datasetIds ?? [image.datasetId]).find(id => linkedDatasetIds.includes(id)) || image.datasetId;
      setActiveImage({ ...image, projectId, datasetId });
    };
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, [images, projectDatasetLinks, selectedProjectId]);
  useEffect(() => {
    const route = readAnnotationRoute();
    if (!route.imageId || !images.length) return;
    const image = images.find(item => item.id === route.imageId);
    if (!image) return;
    const projectId = route.projectId || selectedProjectId || image.projectId;
    const linkedDatasetIds = projectDatasetLinks.filter(link => link.projectId === projectId).map(link => link.datasetId);
    const datasetId = route.datasetId || (image.datasetIds ?? [image.datasetId]).find(id => linkedDatasetIds.includes(id)) || image.datasetId;
    if (projectId) setSelectedProjectId(projectId);
    setActiveImage({ ...image, projectId, datasetId });
  }, [images, projectDatasetLinks, selectedProjectId]);
  useEffect(() => () => images.forEach((image) => URL.revokeObjectURL(image.thumbnailUrl)), [images]);
  // Lock the document behind every accessible modal, including nested dialogs.
  useEffect(() => {
    const body = document.body;
    let locked = false;
    let scrollY = 0;
    let previousStyles: { position: string; top: string; left: string; right: string; width: string; overflow: string } | null = null;

    const syncScrollLock = () => {
      const modalOpen = Boolean(document.querySelector('[aria-modal="true"], dialog[open]'));
      if (modalOpen && !locked) {
        locked = true;
        scrollY = window.scrollY;
        previousStyles = {
          position: body.style.position,
          top: body.style.top,
          left: body.style.left,
          right: body.style.right,
          width: body.style.width,
          overflow: body.style.overflow,
        };
        document.documentElement.classList.add("modal-open");
        body.classList.add("modal-open");
        body.style.position = "fixed";
        body.style.top = `-${scrollY}px`;
        body.style.left = "0";
        body.style.right = "0";
        body.style.width = "100%";
        body.style.overflow = "hidden";
      } else if (!modalOpen && locked) {
        locked = false;
        document.documentElement.classList.remove("modal-open");
        body.classList.remove("modal-open");
        if (previousStyles) {
          body.style.position = previousStyles.position;
          body.style.top = previousStyles.top;
          body.style.left = previousStyles.left;
          body.style.right = previousStyles.right;
          body.style.width = previousStyles.width;
          body.style.overflow = previousStyles.overflow;
        }
        previousStyles = null;
        window.scrollTo(0, scrollY);
      }
    };

    const observer = new MutationObserver(syncScrollLock);
    observer.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-modal", "open"] });
    syncScrollLock();
    return () => {
      observer.disconnect();
      if (locked) {
        document.documentElement.classList.remove("modal-open");
        body.classList.remove("modal-open");
        if (previousStyles) Object.assign(body.style, previousStyles);
        window.scrollTo(0, scrollY);
      }
    };
  }, []);

  const filteredProjects = useMemo(() => projects.filter((project) => project.name.toLowerCase().includes(query.toLowerCase())), [projects, query]);
  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const selectedDatasetIds = projectDatasetLinks.filter(link => link.projectId === selectedProjectId).map(link => link.datasetId);
  const selectedImages = images.filter(image => (image.datasetIds ?? [image.datasetId]).some(id => selectedDatasetIds.includes(id)))
    .map(image => ({ ...image, projectId: selectedProjectId, datasetId: (image.datasetIds ?? [image.datasetId]).find(id => selectedDatasetIds.includes(id)) ?? image.datasetId }));

  async function createProject() {
    const name = projectName.trim();
    if (!name) return;
    const now = Date.now();
    const project: ProjectRecord = { id: crypto.randomUUID(), name, description: "Segmentation workspace", createdAt: now, updatedAt: now };
    try {
      await saveProject(project);
      setProjectName("");
      setShowCreate(false);
      setSelectedProjectId(project.id);
      await refreshWorkspace();
      startGuidedSetup(project.id, 1);
      setNotice(`Workspace “${name}” saved on this device. Continue with the guided setup.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not create the project.");
    }
  }

  async function handleLibraryFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    setIsImporting(true);
    setRejectedFiles([]);
    try {
      const result = await importImageFiles(GLOBAL_LIBRARY_PROJECT_ID, GLOBAL_LIBRARY_DATASET_ID, Array.from(fileList));
      setRejectedFiles(result.rejected);
      await refreshWorkspace();
      setNotice(result.imported.length
        ? "Imported " + result.imported.length + " original image asset" + (result.imported.length === 1 ? "" : "s") + " into the global Image Library. Add them to any dataset when ready."
        : "No images were imported. Review the rejected files below.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Image import failed.");
    } finally {
      setIsImporting(false);
      if (libraryFileRef.current) libraryFileRef.current.value = "";
    }
  }

  async function handleYoloDatasetArchive(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file || isImporting) return;
    const project = selectedProject;
    if (!project) { setNotice("Create or select a project before importing a YOLO dataset."); return; }
    const dataset = datasets.find(item => (item.projectIds ?? (item.projectId ? [item.projectId] : [])).includes(project.id));
    if (!dataset) { setNotice("This project has no dataset yet. Create a dataset before importing a YOLO archive."); return; }
    setIsImporting(true);
    setDatasetImportDialog({ mode: "loading", title: "Reading your dataset", description: "Unpacking the ZIP and preparing YOLO segmentation annotations…", detail: file.name, progress: null });
    setNotice("");
    setRejectedFiles([]);
    try {
      const entries = await importDatasetArchive(file, "yolo-segmentation", (completed, total) => setDatasetImportDialog({ mode: "loading", title: "Reading your dataset", description: "Inspecting image dimensions in small batches…", detail: completed.toLocaleString()+" of "+total.toLocaleString()+" images checked", progress: total ? Math.round(completed / total * 100) : null }));
      if (!entries.length || entries.some(entry => !(entry.original instanceof Blob))) throw new Error("This ZIP must contain images/, labels/, and data.yaml for a complete YOLO segmentation import.");
      const names = entries.map(entry => entry.imageName.toLowerCase());
      if (new Set(names).size !== names.length) throw new Error("The archive contains duplicate image filenames.");
      const existing = new Set(images.filter(image => (image.datasetIds ?? [image.datasetId]).includes(dataset.id)).map(image => image.name.split("/").pop()?.toLowerCase() ?? image.name.toLowerCase()));
      if (names.some(name => existing.has(name))) throw new Error("Some filenames already exist in this dataset. Remove duplicates or import into an empty dataset.");
      const polygonCount = entries.reduce((sum, entry) => sum + entry.bundle.annotations.length, 0);
      const classCount = new Set(entries.flatMap(entry => entry.bundle.classes.map(cls => cls.id))).size;
      setDatasetImportDialog(null);
      const accepted = await requestDatasetImportConfirmation({ title: "Import YOLO segmentation dataset?", description: "MaskForge found "+entries.length.toLocaleString()+" images. Their segmentation polygons, classes, and train/validation/test assignments will be added to “"+dataset.name+"”.", detail: entries.length.toLocaleString()+" images · "+polygonCount.toLocaleString()+" polygons · "+classCount+" classes" });
      if (!accepted) return;
      setDatasetImportDialog({ mode: "loading", title: "Importing your dataset", description: "Preparing images and saving them to your library…", detail: "0 of "+entries.length.toLocaleString()+" images processed", progress: 0 });
      const files = entries.map(entry => new File([entry.original!], entry.imageName, { type: entry.original!.type || "image/jpeg" }));
      const result = await importImageFiles(project.id, dataset.id, files, (completed, total, saved) => {
        setDatasetImportDialog({ mode: "loading", title: "Importing your dataset", description: "Preparing and saving source images…", detail: completed.toLocaleString()+" of "+total.toLocaleString()+" processed · "+saved.toLocaleString()+" saved", progress: total ? Math.round(completed / total * 100) : null });
      });
      if (result.rejected.length || result.imported.length !== entries.length) throw new Error("Some archive images could not be added: " + result.rejected.slice(0, 4).map(item => item.name + " — " + item.reason).join("; "));
      const importedByName = new Map(result.imported.map(item => [item.name.toLowerCase(), item]));
      const classMap = new Map(entries.flatMap(entry => entry.bundle.classes).map(cls => [cls.id, cls]));
      const sharedClasses = [...classMap.values()].sort((a, b) => a.value - b.value);
      const records = entries.map(entry => {
        const target = importedByName.get(entry.imageName.toLowerCase());
        if (!target) throw new Error("Could not match imported image " + entry.imageName + " to its annotations.");
        return { id: target.id, projectId: project.id, imageId: target.id, width: target.width, height: target.height, classes: sharedClasses, instances: entry.bundle.instances, vectorObjects: entry.bundle.annotations, updatedAt: Date.now() } satisfies AnnotationRecord;
      });
      for (let offset = 0; offset < records.length; offset += 100) {
        await saveAnnotations(records.slice(offset, offset + 100), project.id);
        setDatasetImportDialog({ mode: "loading", title: "Saving annotations", description: "Writing segmentation polygons and class metadata…", detail: Math.min(offset + 100, records.length).toLocaleString()+" of "+records.length.toLocaleString()+" annotation records saved", progress: Math.round(Math.min(offset + 100, records.length) / records.length * 100) });
      }
      await saveProjectClasses(project.id, sharedClasses);
      const splitEntries = entries.filter(entry => entry.split);
      for (let offset = 0; offset < splitEntries.length; offset += 50) await Promise.all(splitEntries.slice(offset, offset + 50).map(entry => {
        const target = importedByName.get(entry.imageName.toLowerCase());
        return target ? updateDatasetImageSplit(dataset.id, target.id, entry.split!) : Promise.resolve();
      }));
      await saveDataset({ ...dataset, imageCount: dataset.imageCount + result.imported.length, updatedAt: Date.now() });
      await refreshWorkspace();
      setNotice("Imported " + result.imported.length + " images, " + polygonCount + " polygons, and " + sharedClasses.length + " classes into “" + dataset.name + "”. Train/validation/test splits were preserved.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "YOLO segmentation dataset import failed.");
    } finally {
      setIsImporting(false);
      setDatasetImportDialog(null);
      if (datasetArchiveRef.current) datasetArchiveRef.current.value = "";
    }
  }

  async function handleFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    setIsImporting(true);
    setRejectedFiles([]);
    try {
      let project = selectedProject;
      if (!project) {
        const now = Date.now();
        project = { id: crypto.randomUUID(), name: "My first project", description: "Segmentation workspace", createdAt: now, updatedAt: now };
        await saveProject(project);
        setSelectedProjectId(project.id);
      }
      let dataset = datasets.find((item) => (item.projectIds ?? (item.projectId ? [item.projectId] : [])).includes(project!.id));
      if (!dataset) {
        dataset = { id: crypto.randomUUID(), projectIds: [project.id], name: "Source images", imageCount: 0, createdAt: Date.now() };
        await saveDataset(dataset);
      }
      const result = await importImageFiles(project.id, dataset.id, Array.from(fileList));
      await saveDataset({ ...dataset, imageCount: dataset.imageCount + result.imported.length });
      setRejectedFiles(result.rejected);
      await refreshWorkspace();
      setActiveNav("Datasets");
      setNotice(result.imported.length
        ? `Imported ${result.imported.length} image${result.imported.length === 1 ? "" : "s"} into “${dataset.name}”.`
        : "No images were imported. Review the rejected files below.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Image import failed.");
    } finally {
      setIsImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-top">
          <BrandMark />
          <div className="workspace-switcher"><div className="workspace-avatar">D</div><div className="workspace-copy"><strong>Debjeet's studio</strong><span>Personal workspace</span></div><ChevronDown size={15} /></div>
        </div>
        <div className="nav-section"><p className="eyebrow nav-label">WORKSPACE</p><nav aria-label="Main navigation">
          {navItems.map(({ label, icon: Icon }) => <button key={label} className={`nav-link ${activeNav === label ? "active" : ""}`} onClick={() => setActiveNav(label)}><Icon size={17} strokeWidth={1.8} /><span>{label}</span>{label === "Projects" && <span className="nav-count">{projects.length}</span>}</button>)}
        </nav></div>
        <div className="sidebar-bottom">
          <div className="storage-card"><div className="storage-heading"><span>BROWSER STORAGE</span><span>{storageQuota ? formatBytes(storageUsage) : "Unavailable"}</span></div><div className="storage-track"><span style={{ width: storageQuota ? `${Math.min(100, (storageUsage / storageQuota) * 100)}%` : "0%" }} /></div><p>Origin-wide estimate; may include other site data.</p></div>
          <button className="nav-link"><Settings2 size={17} /><span>Settings</span></button><button className="nav-link"><CircleHelp size={17} /><span>Help & feedback</span></button>
          <div className="profile-row"><div className="profile-avatar">DD</div><div className="workspace-copy"><strong>Debjeet Das</strong><span>Local workspace</span></div><button className="icon-button small" aria-label="Profile options"><ChevronDown size={15} /></button></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>{activeNav}</strong></div><div className="topbar-actions"><div className="system-status"><span className="status-dot" /> Browser storage ready</div><button className="icon-button" aria-label="Search" onClick={() => document.getElementById("project-search")?.focus()}><Search size={17} /></button><button className="icon-button notification-button" aria-label="Notifications"><Bell size={17} /></button><div className="topbar-divider" /><button className="help-shortcut"><Command size={13} /> <span>K</span></button></div></header>
        <div className="content-wrap">
          {activeImage ? (
            <AnnotationCanvas image={activeImage} images={selectedImages} onNavigate={(image) => { writeAnnotationRoute(image, { projectId: selectedProjectId, datasetId: image.datasetId }, true); setActiveImage(image); }} onClose={() => { writeAnnotationRoute(null, undefined, true); setActiveImage(null); if (resumeGuidedAfterAnnotation) { setResumeGuidedAfterAnnotation(false); setGuidedOpen(true); } }} />
          ) : activeNav === "Projects" ? (
            <ProjectManagement
              projects={projects}
              datasets={datasets}
              images={images}
              onRefresh={refreshWorkspace}
              onOpenDatasets={(projectId) => { setSelectedProjectId(projectId); setActiveNav("Datasets"); }}
              onOpenImages={(projectId) => { setSelectedProjectId(projectId); setActiveNav("Images"); }}
              onNotice={setNotice}
              onStartGuidedSetup={(projectId) => startGuidedSetup(projectId, projectId === guidedProjectId ? guidedStep : 1)}
            />
          ) : activeNav === "Images" ? (
            <ProjectImageLibrary
              projectId={selectedProjectId}
              images={images}
              datasets={datasets}
              links={projectDatasetLinks}
              isImporting={isImporting}
              onImportImages={() => libraryFileRef.current?.click()}
              onImportYoloDataset={() => datasetArchiveRef.current?.click()}
              onOpenImage={(image) => {
                const datasetId = (image.datasetIds ?? [image.datasetId]).find(id => selectedDatasetIds.includes(id));
                if (!datasetId || !selectedProjectId) return;
                const nextImage = { ...image, projectId: selectedProjectId, datasetId };
                writeAnnotationRoute(nextImage, { projectId: selectedProjectId, datasetId });
                setActiveImage(nextImage);
              }}
              onRefresh={refreshWorkspace}
              onNotice={setNotice}
            />
          ) : activeNav === "Datasets" ? (
            <DatasetWorkspace
              datasets={datasets}
              projects={projects}
              images={images}
              links={projectDatasetLinks}
              onRefresh={refreshWorkspace}
              onOpenImage={(image, projectId) => { const nextImage = { ...image, projectId }; setSelectedProjectId(projectId); writeAnnotationRoute(nextImage, { projectId, datasetId: nextImage.datasetId }); setActiveImage(nextImage); }}
              onNotice={setNotice}
            />
          ) : activeNav === "AI Studio" ? (
            <DatasetAIStudio
              datasets={datasets}
              projects={projects}
              images={images}
              links={projectDatasetLinks}
              onOpenDatasets={() => setActiveNav("Datasets")}
              onOpenImage={(image, projectId, datasetId) => {
                const nextImage = { ...image, projectId, datasetId };
                setSelectedProjectId(projectId);
                writeAnnotationRoute(nextImage, { projectId, datasetId });
                setActiveImage(nextImage);
              }}
            />
          ) : activeNav === "Experiments" ? (
            <section className="placeholder-page"><div className="date-line"><span className="date-rule" /> EXPERIMENT WORKBENCH</div><h1>Learning starts<br /><em>with good labels.</em></h1><p className="welcome-copy">Semi-supervised experiments will build on the datasets you import here. Model suggestions will remain separate from human-approved annotations.</p><div className="placeholder-note"><Layers3 size={20} /> Coming after the annotation canvas.</div></section>
          ) : (
            <>
              <section className="welcome-row"><div><div className="date-line"><span className="date-rule" /> THE ANNOTATION FOUNDRY <span className="date-dot">•</span> WORKSPACE 01</div><h1>Make every<br /><em>pixel count.</em></h1><p className="welcome-copy">Your visual data, shaped with intention. Create a project, then bring your images into focus.</p></div><div className="welcome-stamp"><div className="stamp-ring"><Layers3 size={25} strokeWidth={1.3} /></div><span>HUMAN IN THE LOOP</span><strong>01 <i>/</i> 04</strong></div></section>
              <section className="quick-actions"><button className="quick-card primary-quick" onClick={() => setShowCreate(true)}><span className="quick-icon"><Plus size={19} /></span><span className="quick-text"><strong>New project</strong><small>Start a segmentation workspace</small></span><ArrowUpRight size={17} className="quick-arrow" /></button><button className="quick-card" onClick={() => fileRef.current?.click()}><span className="quick-icon upload-icon"><Upload size={18} /></span><span className="quick-text"><strong>Import images</strong><small>Bring your source images in</small></span><ArrowUpRight size={17} className="quick-arrow" /></button><button className="quick-card" onClick={() => setActiveNav("AI Studio")}><span className="quick-icon experiment-icon"><Sparkles size={18} /></span><span className="quick-text"><strong>Open AI Studio</strong><small>Human + model collaboration</small></span><ArrowUpRight size={17} className="quick-arrow" /></button></section>
              <section className="metrics-grid"><div className="metric-card"><div className="metric-top"><span>PROJECTS</span><FolderKanban size={16} /></div><div className="metric-value">{projects.length.toString().padStart(2, "0")}</div><div className="metric-foot">Saved in this browser</div></div><div className="metric-card"><div className="metric-top"><span>IMAGES IN LIBRARY</span><FileImage size={16} /></div><div className="metric-value">{images.length.toString().padStart(2, "0")}</div><div className="metric-foot">Original files stored locally</div></div><div className="metric-card"><div className="metric-top"><span>DATASETS</span><Database size={16} /></div><div className="metric-value">{datasets.length.toString().padStart(2, "0")}</div><div className="metric-foot">Across all projects</div></div><div className="metric-card"><div className="metric-top"><span>ANNOTATIONS</span><Layers3 size={16} /></div><div className="metric-value">—</div><div className="metric-foot">Canvas milestone upcoming</div></div></section>
              <section className="projects-section"><div className="section-heading"><div><div className="section-kicker">YOUR WORKBENCH <span>—</span> 01</div><h2>Recent projects <span className="heading-count">{projects.length.toString().padStart(2, "0")}</span></h2></div><div className="project-controls"><label className="search-field"><Search size={15} /><input id="project-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a project..." /></label><button className="text-button" onClick={() => setActiveNav("Projects")}>View all <ArrowRight size={15} /></button></div></div><div className="project-grid">
                {filteredProjects.map((project, index) => {
                  const projectDatasetIds = new Set(projectDatasetLinks.filter((link) => link.projectId === project.id).map((link) => link.datasetId));
                  const count = images.filter((image) => (image.datasetIds ?? [image.datasetId]).some((datasetId) => projectDatasetIds.has(datasetId))).length;
                  return <article className="project-card" key={project.id}><div className={`project-art art-${index % 2 ? "blue" : "orange"}`}><div className="art-grid" /><span className="art-index">0{index + 1} / PROJECT</span><div className="art-geometry"><span /><span /><span /></div><span className="art-initials">{project.name.slice(0, 2).toUpperCase()}</span><button className="project-open" aria-label={`Open ${project.name}`} onClick={() => { setSelectedProjectId(project.id); setActiveNav("Datasets"); }}><ArrowUpRight size={17} /></button></div><div className="project-info"><div className="project-title-row"><h3>{project.name}</h3><span className="project-menu">•••</span></div><p>{project.description}</p><div className="project-meta"><span><FileImage size={13} /> {count} images</span><span>Updated {new Date(project.updatedAt).toLocaleDateString()}</span></div></div></article>;
                })}
                {filteredProjects.length === 0 && <div className="empty-search">{projects.length ? `No projects match “${query}”. Try another search.` : "Your workbench is clear. Create your first project to begin."}</div>}
              </div></section>
              <section className="bottom-grid"><div className="activity-panel"><div className="panel-heading"><div><div className="section-kicker">LOCAL-FIRST WORKFLOW</div><h2>Your data stays yours</h2></div><Database size={17} /></div><div className="activity-list"><div className="activity-item"><div className="activity-icon orange"><FileImage size={15} /></div><div><strong>Original image files</strong><p>Stored as blobs in IndexedDB</p></div></div><div className="activity-item"><div className="activity-icon blue"><ImagePlus size={15} /></div><div><strong>Generated thumbnails</strong><p>WebP previews for fast browsing</p></div></div><div className="activity-item"><div className="activity-icon stone"><Check size={15} /></div><div><strong>Persistent workspace</strong><p>Projects and datasets survive browser refreshes</p></div></div></div></div><div className="next-panel"><div className="next-top"><span className="section-kicker">UP NEXT</span><span className="next-number">03</span></div><div className="next-graphic"><div className="crosshair crosshair-a" /><div className="crosshair crosshair-b" /><div className="scan-line" /><div className="scan-square" /></div><h3>Every mask<br />starts somewhere.</h3><p>Next, we'll build the canvas tools for semantic and instance segmentation.</p><button className="next-link" onClick={() => setActiveNav("Datasets")}>Open dataset manager <ArrowRight size={15} /></button></div></section>
            </>
          )}
          {rejectedFiles.length > 0 && <div className="rejected-panel"><strong>{rejectedFiles.length} file{rejectedFiles.length === 1 ? "" : "s"} skipped</strong>{rejectedFiles.map(file => <div key={file.name}><span>{file.name}</span><small>{file.reason}</small></div>)}</div>}
          {notice && <div className="notice" role="status"><Check size={15} />{notice}<button onClick={() => setNotice("")} aria-label="Dismiss"><X size={14} /></button></div>}
          <input ref={fileRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif" multiple onChange={(event) => void handleFiles(event.target.files)} />
          <input ref={libraryFileRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif" multiple onChange={(event) => void handleLibraryFiles(event.target.files)} />
          <input ref={datasetArchiveRef} className="visually-hidden" type="file" accept=".zip,application/zip" onChange={(event) => void handleYoloDatasetArchive(event.target.files)} />
          {datasetImportDialog && <DatasetImportDialog mode={datasetImportDialog.mode} title={datasetImportDialog.title} description={datasetImportDialog.description} detail={datasetImportDialog.detail} progress={datasetImportDialog.progress} onConfirm={() => resolveDatasetImportConfirmation(true)} onCancel={() => resolveDatasetImportConfirmation(false)} />}
          <footer className="footer"><span>maskforge <i>©</i> 2026</span><span>BUILT FOR PIXEL-PERFECT WORK <span className="footer-star">✳</span></span><span>LOCAL-FIRST BY DESIGN</span></footer>
        </div>
      </main>
      {guidedOpen && projects.find(project => project.id === guidedProjectId) && <GuidedProjectWizard
        project={projects.find(project => project.id === guidedProjectId)!}
        images={images}
        datasets={datasets}
        links={projectDatasetLinks}
        step={guidedStep}
        onStepChange={updateGuidedStep}
        onClose={() => setGuidedOpen(false)}
        onRefresh={refreshWorkspace}
        onNavigate={(page) => { setSelectedProjectId(guidedProjectId); setActiveNav(page); }}
        onOpenImage={(image) => { setResumeGuidedAfterAnnotation(true); setGuidedOpen(false); writeAnnotationRoute(image, { projectId: image.projectId, datasetId: image.datasetId }); setActiveImage(image); }}
        onNotice={setNotice}
      />}
      {showCreate && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowCreate(false); }}><div className="create-modal" role="dialog" aria-modal="true" aria-labelledby="create-title"><div className="modal-top"><span className="section-kicker">NEW WORKSPACE / 01</span><button className="icon-button" onClick={() => setShowCreate(false)} aria-label="Close"><X size={17} /></button></div><div className="modal-symbol"><Plus size={22} /></div><h2 id="create-title">Start with a<br /><em>blank canvas.</em></h2><p>Give this project a name. You can configure classes and annotation settings next.</p><label className="field-label" htmlFor="project-name">PROJECT NAME</label><input id="project-name" autoFocus value={projectName} onChange={(event) => setProjectName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void createProject(); }} placeholder="e.g. Aerial imagery v1" /><div className="modal-actions"><button className="cancel-button" onClick={() => setShowCreate(false)}>Cancel</button><button className="create-button" onClick={() => void createProject()} disabled={!projectName.trim()}>Create project <ArrowRight size={15} /></button></div></div></div>}
    </div>
  );
}


function App() {
  const pathname = window.location.pathname.split("/").filter(Boolean).join("/");
  if (pathname.split("/").pop() === "sam2-lab") return <Sam2Lab />;
  return isStandaloneAnnotateRoute() ? <StandaloneAnnotate /> : <DashboardApp />;
}

export default App;
