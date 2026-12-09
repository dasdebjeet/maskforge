import { useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, Check, Clock3, Eye, FileImage, Filter, Flag, Info, Search, Trash2, Upload, X } from "lucide-react";
import { deleteImageData, getAnnotation, getImageWorkflow, getOriginalImage, updateImageWorkflow } from "../../storage/database";
import type { DatasetRecord, ImportedImage, ProjectDatasetLink, StoredAnnotationRecord } from "../datasets/types";
import { CustomDropdown } from "../../components/CustomDropdown";

type Status = "unannotated" | "in-progress" | "annotated" | "needs-review";
type SortKey = "recent" | "oldest" | "name-asc" | "name-desc" | "largest" | "smallest" | "most-annotations";
type Props = { projectId: string; images: ImportedImage[]; datasets: DatasetRecord[]; links: ProjectDatasetLink[]; isImporting: boolean; onImportImages: () => void; onImportYoloDataset: () => void; onOpenImage: (image: ImportedImage) => void; onRefresh: () => Promise<void>; onNotice: (message: string) => void; };
const statusLabels: Record<Status, string> = { unannotated: "Unannotated", "in-progress": "In progress", annotated: "Annotated", "needs-review": "Needs review" };
function hasAnnotation(annotation?: StoredAnnotationRecord) {
  return Boolean(annotation && ((annotation.vectorObjects?.length ?? 0) > 0 || (annotation.polygons?.length ?? 0) > 0 || annotation.mask || annotation.instanceMask));
}

function bytes(value: number) { return value < 1024 * 1024 ? Math.round(value / 1024) + " KB" : (value / (1024 * 1024)).toFixed(1) + " MB"; }

export function ProjectImageLibrary({ projectId, images, datasets, links, isImporting, onImportImages, onImportYoloDataset, onOpenImage, onRefresh, onNotice }: Props) {
  const [annotations, setAnnotations] = useState<Record<string, StoredAnnotationRecord | undefined>>({});
  const [workflowStatuses, setWorkflowStatuses] = useState<Record<string, Status | undefined>>({});
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | Status>("all");
  const [datasetId, setDatasetId] = useState("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [detailsImageId, setDetailsImageId] = useState<string | null>(null);
  const projectImages = images;
  const projectDatasetIds = useMemo(() => new Set(links.filter(link => link.projectId === projectId).map(link => link.datasetId)), [links, projectId]);
  const belongsToProject = (image: ImportedImage) => (image.datasetIds ?? [image.datasetId]).some(id => projectDatasetIds.has(id));

  useEffect(() => {
    let cancelled = false;
    Promise.all(projectImages.map(async image => [
      image.id,
      await getAnnotation(image.id, projectId),
      await getImageWorkflow(image.id, projectId),
    ] as const))
      .then(entries => {
        if (!cancelled) {
          setAnnotations(Object.fromEntries(entries.map(([id, annotation]) => [id, annotation])));
          setWorkflowStatuses(Object.fromEntries(entries.map(([id, _annotation, workflow]) => [id, workflow])));
        }
      })
      .catch(error => onNotice(error instanceof Error ? error.message : "Could not load image annotation status."));
    return () => { cancelled = true; };
  }, [projectImages, projectId, onNotice]);

  const getStatus = (image: ImportedImage): Status => {
    const explicit = workflowStatuses[image.id];
    if (explicit) return explicit;
    return hasAnnotation(annotations[image.id]) ? "in-progress" : "unannotated";
  };
  const counts = useMemo(() => {
    const result: Record<"all" | Status, number> = { all: projectImages.length, unannotated: 0, "in-progress": 0, annotated: 0, "needs-review": 0 };
    projectImages.forEach(image => { result[getStatus(image)] += 1; });
    return result;
  // getStatus depends on the latest annotation snapshot.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectImages, annotations, workflowStatuses]);
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    const rows = projectImages.filter(image => (status === "all" || getStatus(image) === status)
      && (datasetId === "all" || (image.datasetIds ?? [image.datasetId]).includes(datasetId))
      && (!term || image.name.toLowerCase().includes(term)));
    const annotationCount = (id: string) => annotations[id]?.vectorObjects?.length ?? annotations[id]?.polygons?.length ?? 0;
    rows.sort((a,b) => {
      switch (sort) {
        case "oldest": return a.createdAt - b.createdAt;
        case "name-asc": return a.name.localeCompare(b.name);
        case "name-desc": return b.name.localeCompare(a.name);
        case "largest": return b.size - a.size;
        case "smallest": return a.size - b.size;
        case "most-annotations": return annotationCount(b.id) - annotationCount(a.id);
        default: return b.createdAt - a.createdAt;
      }
    });
    return rows;
  }, [projectImages, query, status, datasetId, sort, annotations, workflowStatuses]);

  const visibleIds = visible.map(image => image.id);
  const visibleSelectedCount = visibleIds.filter(id => selected.includes(id)).length;
  const allVisibleSelected = visibleIds.length > 0 && visibleSelectedCount === visibleIds.length;
  function toggleSelected(id: string) { setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]); }
  function toggleVisibleSelection() {
    setSelected(current => allVisibleSelected ? current.filter(id => !visibleIds.includes(id)) : [...new Set([...current, ...visibleIds])]);
  }
  function setSelectionStatus(next: Status) {
    if (!selected.length || busy) return;
    setBusy(true);
    Promise.all(selected.map(id => updateImageWorkflow(id, next, projectId)))
      .then(async () => { await onRefresh(); setSelected([]); onNotice("Updated workflow status for the selected images."); })
      .catch(error => onNotice(error instanceof Error ? error.message : "Could not update image status."))
      .finally(() => setBusy(false));
  }
  async function removeSelected() {
    if (!selected.length || busy) return;
    setBusy(true);
    try { await deleteImageData(selected); setSelected([]); setConfirmDelete(false); await onRefresh(); onNotice("Selected images and their annotation data were deleted."); }
    catch (error) { onNotice(error instanceof Error ? error.message : "Could not delete selected images."); }
    finally { setBusy(false); }
  }
  async function downloadOriginal(image: ImportedImage) {
    try {
      const blob = await getOriginalImage(image.id);
      if (!blob) throw new Error("The original image file is missing.");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = image.name; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { onNotice(error instanceof Error ? error.message : "Could not download the original image."); }
  }
  async function changeStatus(image: ImportedImage, next: Status) {
    try { await updateImageWorkflow(image.id, next, projectId); await onRefresh(); onNotice("Image marked as " + statusLabels[next].toLowerCase() + "."); }
    catch (error) { onNotice(error instanceof Error ? error.message : "Could not update image status."); }
  }

  return <section className="project-image-library">
    <div className="date-line"><span className="date-rule" /> GLOBAL ASSET REPOSITORY <span className="date-dot">•</span> IMAGE LIBRARY</div>
    <div className="pil-heading"><div><h1>Image <em>library.</em></h1><p className="welcome-copy">Review, organise and track original image assets across the workspace.</p></div><div className="pil-heading-actions"><span className="pil-total">{projectImages.length} IMAGES</span><button className="create-button" onClick={onImportYoloDataset} disabled={isImporting}><FileImage size={14}/> {isImporting ? "Importing…" : "Import YOLO dataset"}</button><button className="create-button" onClick={onImportImages} disabled={isImporting}><Upload size={14}/> {isImporting ? "Importing…" : "Import images"}</button></div></div>
    <div className="pil-status-tabs" role="group" aria-label="Filter images by annotation status">
      {(["all","unannotated","in-progress","annotated","needs-review"] as const).map(key => <button key={key} className={status===key?"active":""} onClick={()=>setStatus(key)}>{key==="all"?"All":statusLabels[key]} <span>{counts[key]}</span></button>)}
    </div>
    <div className="pil-toolbar">
      <label className="search-field"><Search size={15}/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search filenames..." aria-label="Search images"/></label>
      <CustomDropdown className="pil-filter-dropdown" icon={<Filter size={13}/>} value={datasetId} onChange={setDatasetId} ariaLabel="Filter by dataset" options={[{value:"all",label:"All datasets"},...datasets.map(item=>({value:item.id,label:item.name}))]}/>
      <CustomDropdown className="pil-sort-dropdown" value={sort} onChange={value=>setSort(value as SortKey)} ariaLabel="Sort images" options={[{value:"recent",label:"Recently added"},{value:"oldest",label:"Oldest first"},{value:"name-asc",label:"Filename A–Z"},{value:"name-desc",label:"Filename Z–A"},{value:"largest",label:"Largest files"},{value:"smallest",label:"Smallest files"},{value:"most-annotations",label:"Most annotations"}]}/>
    </div>
    <div className={`pil-bulk-reveal${selected.length ? " is-visible" : ""}`} aria-hidden={selected.length === 0} inert={selected.length === 0}><div className="pil-bulk" role="region" aria-label="Bulk image actions" aria-live="polite"><span>{selected.length} selected</span><button onClick={()=>setSelectionStatus("annotated")} disabled={busy}><Check size={13}/> Mark complete</button><button onClick={()=>setSelectionStatus("needs-review")} disabled={busy}><Flag size={13}/> Needs review</button><button onClick={()=>setSelectionStatus("in-progress")} disabled={busy}><Clock3 size={13}/> In progress</button><button className="danger" onClick={()=>setConfirmDelete(true)} disabled={busy}><Trash2 size={13}/> Delete</button><button className="pil-clear" onClick={()=>setSelected([])}>Clear</button></div></div>
    {visible.length > 0 && <div className="pil-selection-row"><span>{visibleSelectedCount} of {visible.length} visible selected</span><button type="button" onClick={toggleVisibleSelection}>{allVisibleSelected ? "Clear visible selection" : "Select all visible"}</button></div>}
    {visible.length ? <div className="pil-grid">{visible.map(image => {
      const imageStatus = getStatus(image), annotationCount = annotations[image.id]?.vectorObjects?.length ?? annotations[image.id]?.polygons?.length ?? 0;
      return <article className={"pil-card"+(selected.includes(image.id)?" selected":"")} key={image.id}>
        <div className="pil-thumb"><img src={image.thumbnailUrl} alt=""/><label className="pil-check" title={"Select "+image.name}><input type="checkbox" checked={selected.includes(image.id)} onChange={()=>toggleSelected(image.id)} aria-label={"Select "+image.name}/><span className="pil-checkbox-visual" aria-hidden="true"><Check size={13}/></span></label><button className="pil-open" onClick={()=>onOpenImage(image)} disabled={!belongsToProject(image)} aria-label={belongsToProject(image) ? "Open "+image.name+" in annotation studio" : "Add this image to a dataset linked to the active project before annotating"}><Eye size={15}/></button></div>
        <div className="pil-card-body"><div className="pil-file-name" title={image.name}>{image.name}</div><div className="pil-meta">{image.width} × {image.height} · {bytes(image.size)} · {annotationCount} objects</div>
          <div className={"pil-status "+imageStatus.replace("-","-")}>{statusLabels[imageStatus]}</div>
          <div className="pil-card-actions"><button onClick={()=>setDetailsImageId(image.id)} title="Image details" aria-label={"Details for "+image.name}><Info size={13}/></button><button onClick={()=>void downloadOriginal(image)} title="Download original" aria-label={"Download "+image.name}><ArrowDownToLine size={13}/></button><CustomDropdown className="pil-status-dropdown" value={imageStatus} onChange={value=>void changeStatus(image,value as Status)} ariaLabel={"Set annotation status for "+image.name} options={[{value:"unannotated",label:"Unannotated"},{value:"in-progress",label:"In progress"},{value:"annotated",label:"Annotated"},{value:"needs-review",label:"Needs review"}]}/></div>
        </div>
      </article>;
    })}</div> : <div className="pil-empty"><FileImage size={28}/><h2>{projectImages.length?"No images match these filters.":"No images in the global library yet."}</h2><p>{projectImages.length?"Try changing the search or status filters.":"Import images or add existing assets to datasets from this global library."}</p></div>}
    {detailsImageId && (() => {
      const image = projectImages.find(item => item.id === detailsImageId);
      if (!image) return null;
      const annotation = annotations[image.id];
      const objects = annotation?.vectorObjects ?? annotation?.polygons ?? [];
      const classCounts = new Map<number, number>();
      objects.forEach(object => classCounts.set(object.classValue, (classCounts.get(object.classValue) ?? 0) + 1));
      const datasetName = (image.datasetIds ?? [image.datasetId]).map(id => datasets.find(item => item.id === id)?.name).filter(Boolean).join(", ") || "Not assigned to a dataset";
      const format = image.mimeType.split("/").pop()?.toUpperCase() ?? "Unknown";
      return <div className="pm-dialog-backdrop pil-details-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setDetailsImageId(null);}}>
        <section className="pm-dialog pil-details-dialog" role="dialog" aria-modal="true" aria-labelledby="pil-details-title">
          <div className="pm-dialog-top"><span className="section-kicker">IMAGE DETAILS</span><button className="icon-button small" onClick={()=>setDetailsImageId(null)} aria-label="Close image details"><X size={15}/></button></div>
          <div className="pil-details-preview"><img src={image.thumbnailUrl} alt=""/></div>
          <h2 id="pil-details-title" title={image.name}>{image.name}</h2>
          <p className="pil-details-subtitle">{datasetName} · {statusLabels[getStatus(image)]}</p>
          <div className="pil-details-grid">
            <div><span>Dimensions</span><strong>{image.width} × {image.height}px</strong></div>
            <div><span>File size</span><strong>{bytes(image.size)}</strong></div>
            <div><span>Format</span><strong>{format}</strong></div>
            <div><span>Annotations</span><strong>{objects.length} objects</strong></div>
            <div><span>Imported</span><strong>{new Date(image.createdAt).toLocaleString()}</strong></div>
            <div><span>Last annotated</span><strong>{annotation?.updatedAt ? new Date(annotation.updatedAt).toLocaleString() : "Not annotated yet"}</strong></div>
          </div>
          <div className="pil-details-classes"><span className="section-kicker">ANNOTATION CLASSES</span>
            {classCounts.size ? <ul>{Array.from(classCounts.entries()).map(([classValue,count]) => {
              const className = annotation?.classes.find(item=>item.value===classValue)?.name ?? `Class ${classValue}`;
              return <li key={classValue}><span>{className}</span><strong>{count}</strong></li>;
            })}</ul> : <p>No annotation objects have been saved for this image.</p>}
          </div>
          <div className="pm-dialog-actions"><button className="cancel-button" onClick={()=>setDetailsImageId(null)}>Close</button><button className="create-button" onClick={()=>{setDetailsImageId(null);onOpenImage(image);}}>Open in Annotation Studio</button></div>
        </section>
      </div>;
    })()}
    {confirmDelete && <div className="pm-dialog-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)setConfirmDelete(false);}}><section className="pm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="pil-delete-title"><div className="pm-dialog-top"><span className="section-kicker">DELETE IMAGES</span><button className="icon-button small" onClick={()=>setConfirmDelete(false)} aria-label="Close delete confirmation"><X size={15}/></button></div><h2 id="pil-delete-title">Delete {selected.length} selected image{selected.length===1?"":"s"}?</h2><p>The original files, thumbnails, and every project-specific annotation for these images will be permanently deleted. They will also be removed from all datasets and projects. This cannot be undone.</p><div className="pm-dialog-actions"><button className="cancel-button" onClick={()=>setConfirmDelete(false)} disabled={busy}>Cancel</button><button className="pm-dialog-danger-button" onClick={()=>void removeSelected()} disabled={busy}>{busy?"Deleting…":"Delete images"}</button></div></section></div>}
  </section>;
}
