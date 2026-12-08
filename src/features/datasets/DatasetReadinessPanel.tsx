import { useState } from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck, LoaderCircle, ShieldCheck } from "lucide-react";
import { getDatasetProjectAnnotationSources } from "../../storage/database";
import type { ImportedImage, ProjectRecord } from "./types";
import { buildDatasetReadinessReport, type DatasetReadinessReport } from "./datasetReadiness";

type Props = { datasetId: string; images: ImportedImage[]; projects: ProjectRecord[] };

const taskLabels: Record<string, string> = {
  "object-detection": "Object detection",
  "instance-segmentation": "Instance segmentation",
  "semantic-segmentation": "Semantic segmentation",
  classification: "Classification",
};

export function DatasetReadinessPanel({ datasetId, images, projects }: Props) {
  const [report, setReport] = useState<DatasetReadinessReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");

  async function runValidation() {
    if (!images.length || !projects.length || running) return;
    setRunning(true);
    setError("");
    setReport(null);
    try {
      const sources = await getDatasetProjectAnnotationSources(images.map(image => image.id), projects.map(project => project.id));
      setReport(buildDatasetReadinessReport(images, datasetId, sources));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not validate dataset annotations.");
    } finally {
      setRunning(false);
    }
  }

  const blockers = report ? report.unassignedImages + report.projects.reduce((total, item) =>
    total + item.missingLabels + item.invalidGeometries + item.invalidRasterMasks + item.outOfBoundsGeometries
      + item.invalidClassReferences + item.taskSpecificIssues, 0,
  ) : 0;
  const ready = !!report && report.totalImages > 0 && report.projects.length > 0 && blockers === 0;

  return (
    <section className="dataset-readiness-panel" aria-labelledby="dataset-readiness-title">
      <div className="dataset-readiness-heading">
        <div>
          <span className="section-kicker"><ClipboardCheck size={12}/> PRE-EXPORT VALIDATION</span>
          <h2 id="dataset-readiness-title">Annotation readiness</h2>
          <p>Validate labels against each linked project's CV task, geometry bounds, class references and split assignment. File integrity is checked separately.</p>
        </div>
        <button type="button" className="create-button dataset-readiness-run" onClick={() => void runValidation()} disabled={!images.length || !projects.length || running}>
          {running ? <LoaderCircle size={14} className="dataset-readiness-spinner"/> : <ShieldCheck size={14}/>}
          {running ? "Validating…" : report ? "Validate again" : "Validate dataset"}
        </button>
      </div>

      {!projects.length && <div className="dataset-readiness-idle">Link at least one project to validate annotation coverage and class references.</div>}
      {!!projects.length && !images.length && <div className="dataset-readiness-idle">Add images to this collection before running readiness validation.</div>}
      {error && <div className="dataset-readiness-error" role="alert">{error}</div>}

      {report && (
        <div className="dataset-readiness-results">
          <div className={"dataset-readiness-state " + (ready ? "ready" : "blocked")}>
            {ready ? <CheckCircle2 size={17}/> : <AlertTriangle size={17}/>}
            <div><strong>{ready ? "Checks passed" : "Not ready yet"}</strong><span>{ready ? "No annotation, task-rule or split blockers were found." : "Resolve the findings below before treating this collection as ready."}</span></div>
            <small>{report.totalImages.toLocaleString()} images checked</small>
          </div>
          <div className="dataset-readiness-metrics">
            <div><strong>{report.unassignedImages}</strong><span>Unassigned splits</span></div>
            {report.projects.map(item => {
              const project = projects.find(candidate => candidate.id === item.projectId);
              return <div key={item.projectId}><strong>{item.missingLabels}</strong><span>{project?.name ?? "Project"} · missing labels</span></div>;
            })}
            <div><strong>{report.projects.reduce((sum, item) => sum + item.invalidGeometries, 0)}</strong><span>Invalid geometries</span></div>
            <div><strong>{report.projects.reduce((sum, item) => sum + item.validRasterMasks, 0)}</strong><span>Accepted AI raster masks</span></div>
            <div><strong>{report.projects.reduce((sum, item) => sum + item.invalidRasterMasks, 0)}</strong><span>Invalid raster masks</span></div>
            <div><strong>{report.projects.reduce((sum, item) => sum + item.outOfBoundsGeometries, 0)}</strong><span>Out-of-bounds objects</span></div>
            <div><strong>{report.projects.reduce((sum, item) => sum + item.invalidClassReferences, 0)}</strong><span>Invalid class references</span></div>
            <div><strong>{report.projects.reduce((sum, item) => sum + item.taskSpecificIssues, 0)}</strong><span>Task-rule issues</span></div>
          </div>
          <div className="dataset-readiness-projects">
            {report.projects.map(item => {
              const project = projects.find(candidate => candidate.id === item.projectId);
              const complete = item.missingLabels === 0 && item.invalidGeometries === 0 && item.invalidRasterMasks === 0
                && item.outOfBoundsGeometries === 0 && item.invalidClassReferences === 0 && item.taskSpecificIssues === 0;
              return <article className="dataset-readiness-project" key={item.projectId}>
                <div>
                  <strong>{project?.name ?? "Linked project"}</strong>
                  <span>{taskLabels[item.taskType ?? ""] ?? "CV task not specified"} · {item.labelledImages} / {item.totalImages} images labelled · {item.validVectorObjects} valid vector objects</span>
                  {item.taskRuleMessage && <small className="dataset-readiness-rule">{item.taskRuleMessage}</small>}
                </div>
                <div className="dataset-readiness-project-findings">
                  <span>{item.missingLabels} missing labels</span>
                  <span>{item.invalidGeometries} invalid geometries</span>
                  <span>{item.validRasterMasks} valid AI raster masks</span>
                  <span>{item.invalidRasterMasks} invalid raster masks</span>
                  <span>{item.outOfBoundsGeometries} out of bounds</span>
                  <span>{item.invalidClassReferences} invalid class references</span>
                  <span>{item.taskSpecificIssues} task-rule issues</span>
                  <small className={complete ? "clean" : "needs-work"}>{complete ? "Task checks passed" : "Action required"}</small>
                </div>
              </article>;
            })}
          </div>
          <p className="dataset-readiness-footnote">Accepted AI suggestions are validated as lossless source-image-sized raster masks with class references, instance IDs and model provenance; their vector contours are checked independently. Object detection and segmentation exports use the corresponding area geometry or mask representation. Classification is currently blocked because image-level class labels are not yet represented in the stored annotation schema. Exact duplicate split leakage is reported by Dataset Integrity.</p>
        </div>
      )}
    </section>
  );
}
