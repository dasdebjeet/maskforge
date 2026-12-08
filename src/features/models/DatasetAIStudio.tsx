import { useEffect, useMemo, useState } from "react";
import "./DatasetAIStudio.css";
import { getProjectImageWorkflows } from "../../storage/database";
import { BatchInferencePanel } from "./BatchInferencePanel";
import { PredictionReviewQueue } from "./PredictionReviewQueue";
import { DatasetSplitEvaluation } from "./DatasetSplitEvaluation";
import {
  ArrowRight, BrainCircuit, CheckCircle2, CircleAlert, Database,
  Image as ImageIcon, Layers3, LockKeyhole, Sparkles,
} from "lucide-react";
import type {
  DatasetRecord, ImportedImage, ProjectDatasetLink, ProjectRecord, ImageWorkflowStatus,
} from "../datasets/types";

type Props = {
  datasets: DatasetRecord[];
  projects: ProjectRecord[];
  images: ImportedImage[];
  links: ProjectDatasetLink[];
  onOpenDatasets: () => void;
  onOpenImage: (image: ImportedImage, projectId: string, datasetId: string) => void;
};

export function DatasetAIStudio({
  datasets, projects, images, links, onOpenDatasets, onOpenImage,
}: Props) {
  const [datasetId, setDatasetId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [projectWorkflow, setProjectWorkflow] = useState<Record<string, ImageWorkflowStatus>>({});

  const activeDataset = datasets.find(dataset => dataset.id === datasetId) ?? datasets[0];
  const datasetLinks = links.filter(link => link.datasetId === activeDataset?.id);
  const linkedProjects = projects.filter(project => datasetLinks.some(link => link.projectId === project.id)
    || (activeDataset?.projectIds ?? (activeDataset?.projectId ? [activeDataset.projectId] : [])).includes(project.id));
  const activeProject = linkedProjects.find(project => project.id === projectId) ?? linkedProjects[0];

  const datasetImages = useMemo(() => images.filter(image =>
    (image.datasetIds ?? [image.datasetId]).includes(activeDataset?.id ?? ""),
  ), [images, activeDataset?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!activeProject) { setProjectWorkflow({}); return; }
    setProjectWorkflow({});
    void getProjectImageWorkflows(activeProject.id)
      .then(statuses => { if (!cancelled) setProjectWorkflow(statuses); })
      .catch(() => { if (!cancelled) setProjectWorkflow({}); });
    return () => { cancelled = true; };
  }, [datasetImages, activeProject?.id]);

  const stats = useMemo(() => {
    const result = {
      train: 0, validation: 0, test: 0, unassigned: 0,
      annotated: 0, inProgress: 0, needsReview: 0, unannotated: 0,
      annotatedTrain: 0, unlabelledTrain: 0,
    };
    datasetImages.forEach(image => {
      const split = image.splitByDataset?.[activeDataset?.id ?? ""] ?? "unassigned";
      if (split in result) result[split as "train" | "validation" | "test" | "unassigned"] += 1;
      const status = projectWorkflow[image.id] ?? image.workflowStatus ?? "unannotated";
      if (status === "annotated") result.annotated += 1;
      else if (status === "in-progress") result.inProgress += 1;
      else if (status === "needs-review") result.needsReview += 1;
      else result.unannotated += 1;
      if (split === "train" && status === "annotated") result.annotatedTrain += 1;
      if (split === "train" && status === "unannotated") result.unlabelledTrain += 1;
    });
    return result;
  }, [datasetImages, activeDataset?.id, projectWorkflow]);

  const readiness = stats.train > 0 && stats.annotatedTrain > 0;
  const reviewImages = datasetImages.filter(image => (projectWorkflow[image.id] ?? image.workflowStatus) === "needs-review");
  const previewImages = (reviewImages.length ? reviewImages : datasetImages).slice(0, 4);

  return (
    <section className="ai-studio-page">
      <div className="ai-studio-heading">
        <div>
          <div className="date-line"><span className="date-rule" /> MODEL-ASSISTED WORKSPACE <span className="date-dot">•</span> 03</div>
          <h1>From labels to<br /><em>intelligence.</em></h1>
          <p className="welcome-copy">Run model-assisted workflows against a curated dataset, keep predictions separate from trusted annotations, and review every suggestion before it becomes training data.</p>
        </div>
        <div className="ai-studio-mark"><Sparkles size={25} strokeWidth={1.4} /><span>HUMAN<br />IN THE LOOP</span></div>
      </div>

      <div className="ai-studio-callout">
        <div className="ai-studio-callout-icon"><LockKeyhole size={17} /></div>
        <div><strong>Human approval stays in control</strong><p>Predictions remain separate until reviewed. Accepted masks preserve existing annotations and retain model provenance; rejected candidates remain in the review history.</p></div>
      </div>

      <section className="ai-studio-source panel">
        <div className="ai-studio-section-heading">
          <div><span className="section-kicker">01 / SOURCE DATA</span><h2>Choose a dataset</h2></div>
          <button className="ai-studio-text-action" onClick={onOpenDatasets}>Manage datasets <ArrowRight size={14} /></button>
        </div>
        {datasets.length ? (
          <div className="ai-studio-select-grid">
            <label className="ai-studio-field"><span>DATASET</span><select value={activeDataset?.id ?? ""} onChange={event => { setDatasetId(event.target.value); setProjectId(""); }}>
              {datasets.map(dataset => <option key={dataset.id} value={dataset.id}>{dataset.name}</option>)}
            </select></label>
            <label className="ai-studio-field"><span>PROJECT CONTEXT</span><select value={activeProject?.id ?? ""} onChange={event => setProjectId(event.target.value)} disabled={!linkedProjects.length}>
              {linkedProjects.length ? linkedProjects.map(project => <option key={project.id} value={project.id}>{project.name}</option>) : <option value="">No linked project</option>}
            </select></label>
          </div>
        ) : (
          <div className="ai-studio-empty"><Database size={22} /><strong>No datasets available</strong><p>Create a project and add images to a dataset before opening AI Studio.</p><button className="ai-studio-primary" onClick={onOpenDatasets}>Open dataset manager <ArrowRight size={14} /></button></div>
        )}
      </section>

      {activeDataset && (
        <>
          <section className="ai-studio-metrics">
            <article className="ai-studio-metric"><span>DATASET IMAGES</span><strong>{datasetImages.length}</strong><small>Images in this collection</small></article>
            <article className="ai-studio-metric"><span>TRAINING SPLIT</span><strong>{stats.train}</strong><small>{stats.annotatedTrain} marked annotated</small></article>
            <article className="ai-studio-metric"><span>UNLABELLED TRAIN</span><strong>{stats.unlabelledTrain}</strong><small>Available for future pseudo-labelling</small></article>
            <article className="ai-studio-metric"><span>NEEDS REVIEW</span><strong>{stats.needsReview}</strong><small>Existing image workflow status</small></article>
          </section>

          {activeProject && activeDataset && <BatchInferencePanel datasetId={activeDataset.id} projectId={activeProject.id} images={datasetImages} />}
          {activeProject && activeDataset && <PredictionReviewQueue datasetId={activeDataset.id} projectId={activeProject.id} images={datasetImages} onOpenImage={onOpenImage} />}
          {activeProject && activeDataset && <DatasetSplitEvaluation datasetId={activeDataset.id} projectId={activeProject.id} images={datasetImages} onOpenImage={onOpenImage} />}

          <div className="ai-studio-workflow-grid">
            <section className="ai-studio-pool panel">
              <div className="ai-studio-section-heading"><div><span className="section-kicker">02 / SPLIT ISOLATION</span><h2>Dataset pools</h2></div><Layers3 size={18} /></div>
              <p className="ai-studio-muted">AI workflows must respect the dataset's existing split assignments. Validation and test images are excluded from any future training or pseudo-label pool.</p>
              <div className="ai-studio-split-list">
                <div><span>Training</span><strong>{stats.train}</strong><small>{stats.annotatedTrain} annotated · {stats.unlabelledTrain} unlabelled</small></div>
                <div><span>Validation</span><strong>{stats.validation}</strong><small>Evaluation and model selection only</small></div>
                <div><span>Test</span><strong>{stats.test}</strong><small>Held out for final evaluation</small></div>
                <div><span>Unassigned</span><strong>{stats.unassigned}</strong><small>Must be assigned before a reproducible run</small></div>
              </div>
              <div className={readiness ? "ai-studio-readiness ready" : "ai-studio-readiness"}>
                {readiness ? <CheckCircle2 size={16} /> : <CircleAlert size={16} />}
                <span>{readiness ? "A labelled training subset is available." : "Assign a training split and mark at least one image as annotated to prepare a supervised baseline."}</span>
              </div>
            </section>

            <section className="ai-studio-review panel">
              <div className="ai-studio-section-heading"><div><span className="section-kicker">03 / IMAGE QUEUE</span><h2>Dataset overview</h2></div><ImageIcon size={18} /></div>
              <div className="ai-studio-status-row">
                <span><i className="status-annotated" /> Annotated <b>{stats.annotated}</b></span>
                <span><i className="status-progress" /> In progress <b>{stats.inProgress}</b></span>
                <span><i className="status-review" /> Needs review <b>{stats.needsReview}</b></span>
                <span><i className="status-unlabelled" /> Unannotated <b>{stats.unannotated}</b></span>
              </div>
              {previewImages.length ? <div className="ai-studio-image-grid">{previewImages.map(image => (
                <button className="ai-studio-image" key={image.id} onClick={() => activeProject && activeDataset && onOpenImage(image, activeProject.id, activeDataset.id)} disabled={!activeProject} title={activeProject ? `Open ${image.name} in Annotation Studio` : "Link this dataset to a project first"}>
                  <img src={image.thumbnailUrl} alt="" /><span>{image.name}</span>
                </button>
              ))}</div> : <div className="ai-studio-no-images">Images added to this dataset will appear here.</div>}
              <button className="ai-studio-text-action" onClick={onOpenDatasets}>Open dataset details <ArrowRight size={14} /></button>
            </section>
          </div>

          <section className="ai-studio-next panel">
            <div className="ai-studio-next-icon"><BrainCircuit size={21} /></div>
            <div className="ai-studio-next-copy"><span className="section-kicker">NEXT IMPLEMENTATION STEP</span><h2>Training handoff &amp; reproducibility</h2><p>Batch inference and human review are operational. Accepted masks are preserved as source-image-sized raster annotations and vector contours, with model provenance. Next, validate those records end to end and package them into split-aware, reproducible training snapshots without mixing validation or test data into training.</p></div>
            <span className="ai-studio-stage">IN PROGRESS</span>
          </section>
        </>
      )}
    </section>
  );
}
