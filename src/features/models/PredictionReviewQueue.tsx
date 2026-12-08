import "./PredictionReviewQueue.css";
import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, CheckCircle2, ChevronDown, Eye, Layers3, RefreshCw, X } from "lucide-react";
import {
  getAnnotation, getProject, getProjectPredictionCandidates, saveAnnotation,
  saveProjectClasses, updatePredictionCandidateReview,
} from "../../storage/database";
import type {
  AnnotationClass, AnnotationInstance, AnnotationRecord, ImportedImage,
  RasterMaskAnnotation, StoredAnnotationRecord,
} from "../datasets/types";
import { vectorizeBinaryMask } from "../annotation/vectorOperations";
import type { VectorAnnotation } from "../annotation/vectorGeometry";
import type { PredictionCandidate } from "./modelTypes";
import { maskToSvgPath } from "./maskToSvgPath";

type Filter = "pending" | "accepted" | "rejected" | "all";
type Props = {
  datasetId: string;
  projectId: string;
  images: ImportedImage[];
  onOpenImage: (image: ImportedImage, projectId: string, datasetId: string) => void;
};

const DEFAULT_CLASS: AnnotationClass = { id: "foreground", value: 1, name: "Foreground", color: "#ff7048" };

function getLegacyMask(record?: StoredAnnotationRecord): ArrayBuffer | undefined {
  if (!record?.mask) return undefined;
  return record.mask instanceof Blob ? undefined : record.mask;
}

function getLegacyMaskBlob(record?: StoredAnnotationRecord): Blob | undefined {
  if (!record?.mask || !(record.mask instanceof Blob)) return undefined;
  return record.mask;
}

function formatDate(timestamp: number) {
  return new Date(timestamp).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function ReviewCandidateCard({
  candidate, image, busy, className, onAccept, onReject, onOpenImage,
}: {
  candidate: PredictionCandidate;
  image: ImportedImage;
  busy: boolean;
  className: string;
  onAccept: () => void;
  onReject: () => void;
  onOpenImage: () => void;
}) {
  const mask = candidate.prediction.mask;
  const path = useMemo(() => mask ? maskToSvgPath(mask.data, mask.width, mask.height) : "", [mask]);
  const warnings = typeof candidate.prediction.metadata?.qualityWarnings === "string"
    ? String(candidate.prediction.metadata.qualityWarnings).split("|").filter(Boolean)
    : [];
  const score = candidate.prediction.score;
  return (
    <article className="ai-review-card">
      <div className="ai-review-preview">
        <img src={image.thumbnailUrl} alt={image.name} />
        {path && mask && <svg viewBox={`0 0 ${mask.width} ${mask.height}`} preserveAspectRatio="xMidYMid meet" aria-label="Predicted segmentation mask"><path d={path} fill="#ff7048" fillOpacity=".3" stroke="#ff987b" strokeWidth={Math.max(1, mask.width / 700)} /></svg>}
        <span className="ai-review-score">{score === undefined ? "NO SCORE" : `${Math.round(score * 100)}% CONFIDENCE`}</span>
      </div>
      <div className="ai-review-card-body">
        <div className="ai-review-card-title"><strong>{candidate.prediction.className ?? "Segmentation candidate"}</strong><span>{image.name}</span></div>
        <div className="ai-review-card-meta">
          <span>{candidate.modelName}</span>
          <span>{candidate.modelVersion}</span>
          <span>{mask ? `${mask.width} × ${mask.height}` : "No raster mask"}</span>
          <span>{formatDate(candidate.createdAt)}</span>
        </div>
        {warnings.length > 0 && <div className="ai-review-warnings">{warnings.map(warning => <span key={warning}><AlertCircle size={11} />{warning}</span>)}</div>}
        <div className="ai-review-card-actions">
          {candidate.status === "pending" ? <>
            <button type="button" className="ai-review-accept" onClick={onAccept} disabled={busy || !mask}><Check size={13} /> Accept mask</button>
            <button type="button" className="ai-review-reject" onClick={onReject} disabled={busy}><X size={13} /> Reject</button>
          </> : <span className={`ai-review-status is-${candidate.status}`}>{candidate.status.toUpperCase()}</span>}
          <button type="button" className="ai-review-open" onClick={onOpenImage}><Eye size={13} /> Open to correct</button>
        </div>
        {className && candidate.status === "pending" && <span className="ai-review-class-note">Will be added to class: {className}</span>}
      </div>
    </article>
  );
}

export function PredictionReviewQueue({ datasetId, projectId, images, onOpenImage }: Props) {
  const [candidates, setCandidates] = useState<PredictionCandidate[]>([]);
  const [classes, setClasses] = useState<AnnotationClass[]>([DEFAULT_CLASS]);
  const [selectedClassId, setSelectedClassId] = useState(DEFAULT_CLASS.id);
  const [filter, setFilter] = useState<Filter>("pending");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [visibleCount, setVisibleCount] = useState(24);

  const imageById = useMemo(() => new Map(images.map(image => [image.id, image])), [images]);
  const classToApply = classes.find(item => item.id === selectedClassId) ?? classes[0] ?? DEFAULT_CLASS;

  async function reload() {
    setLoading(true);
    setError("");
    try {
      const [stored, project] = await Promise.all([
        getProjectPredictionCandidates(projectId, images.map(image => image.id)),
        getProject(projectId),
      ]);
      setCandidates(stored.filter(candidate => candidate.prediction.metadata?.datasetId === datasetId
        && (candidate.prediction.metadata?.split ?? "train") === "train"));
      const nextClasses = project?.classes?.length ? project.classes : [DEFAULT_CLASS];
      setClasses(nextClasses);
      setSelectedClassId(current => nextClasses.some(item => item.id === current) ? current : nextClasses[0].id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load prediction candidates.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setFilter("pending");
    setVisibleCount(24);
    void reload();
  }, [datasetId, projectId, images]);

  const counts = useMemo(() => ({
    pending: candidates.filter(item => item.status === "pending").length,
    accepted: candidates.filter(item => item.status === "accepted").length,
    rejected: candidates.filter(item => item.status === "rejected").length,
  }), [candidates]);

  const filtered = useMemo(
    () => candidates.filter(candidate => filter === "all" || candidate.status === filter)
      .filter(candidate => imageById.has(candidate.imageId)),
    [candidates, filter, imageById],
  );
  const visible = filtered.slice(0, visibleCount);

  async function accept(candidate: PredictionCandidate) {
    const image = imageById.get(candidate.imageId);
    const mask = candidate.prediction.mask;
    if (!image || !mask || mask.width !== image.width || mask.height !== image.height
      || mask.data.length !== image.width * image.height) {
      setError("This prediction mask does not match its source image dimensions.");
      return;
    }
    setBusyId(candidate.id);
    setError("");
    try {
      const [project, existing] = await Promise.all([
        getProject(projectId),
        getAnnotation(candidate.imageId, projectId),
      ]);
      if (!project) throw new Error("The linked project could not be found.");
      if (existing && (existing.width !== image.width || existing.height !== image.height)) {
        throw new Error("The saved annotation dimensions do not match the source image. Open the image in Annotation Studio to resolve the mismatch first.");
      }
      const previousMasks = existing?.rasterMasks ?? [];
      const duplicate = previousMasks.find(item => item.provenance.predictionId === candidate.id);
      if (duplicate) {
        await updatePredictionCandidateReview(candidate.id, projectId, "accepted", [duplicate.id]);
        await reload();
        return;
      }

      const nextClasses = project.classes?.length ? project.classes
        : existing?.classes?.length ? existing.classes : [DEFAULT_CLASS];
      const activeClass = nextClasses.find(item => item.id === selectedClassId) ?? nextClasses[0];
      const previousInstances = existing?.instances ?? [];
      const instanceValue = previousInstances.reduce((max, item) => Math.max(max, item.value), 0) + 1;
      const instanceId = crypto.randomUUID();
      const annotationId = crypto.randomUUID();
      const now = Date.now();
      const rasterAnnotation: RasterMaskAnnotation = {
        id: annotationId,
        classId: activeClass.id,
        classValue: activeClass.value,
        instanceId,
        mask: { width: mask.width, height: mask.height, data: mask.data },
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
      const instance: AnnotationInstance = {
        id: instanceId,
        value: instanceValue,
        classValue: activeClass.value,
        name: `${activeClass.name} ${instanceValue}`,
      };
      const contours = vectorizeBinaryMask(mask.data, mask.width, mask.height);
      if (!contours.length) throw new Error("The prediction contains no usable mask contour.");
      const vectors: VectorAnnotation[] = contours.map(points => ({
        id: crypto.randomUUID(),
        classId: activeClass.id,
        classValue: activeClass.value,
        instanceId,
        geometry: { type: "polygon", points },
        createdAt: now,
        updatedAt: now,
      }));
      const legacyBlob = getLegacyMaskBlob(existing);
      const existingMask = getLegacyMask(existing);
      const record: AnnotationRecord = {
        id: projectId + ":" + candidate.imageId,
        projectId,
        imageId: candidate.imageId,
        width: image.width,
        height: image.height,
        classes: nextClasses,
        instances: [...previousInstances, instance],
        ...(existingMask ? { mask: existingMask } : {}),
        ...(legacyBlob ? { mask: await legacyBlob.arrayBuffer() } : {}),
        ...(existing?.instanceMask ? { instanceMask: existing.instanceMask } : {}),
        ...(existing?.polygons ? { polygons: existing.polygons } : {}),
        vectorObjects: [...(existing?.vectorObjects ?? []), ...vectors],
        rasterMasks: [...previousMasks, rasterAnnotation],
        updatedAt: now,
      };
      if (!project.classes?.length) await saveProjectClasses(projectId, nextClasses);
      await saveAnnotation(record);
      await updatePredictionCandidateReview(candidate.id, projectId, "accepted", [annotationId]);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not accept this prediction.");
    } finally {
      setBusyId(null);
    }
  }

  async function reject(candidate: PredictionCandidate) {
    setBusyId(candidate.id);
    setError("");
    try {
      await updatePredictionCandidateReview(candidate.id, projectId, "rejected");
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reject this prediction.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="ai-review-queue panel" aria-labelledby="ai-review-queue-title">
      <div className="ai-studio-section-heading">
        <div><span className="section-kicker">05 / HUMAN REVIEW</span><h2 id="ai-review-queue-title">Prediction review queue</h2></div>
        <span className="ai-review-queue-count"><Layers3 size={14} /> {candidates.length} candidates</span>
      </div>
      <p className="ai-studio-muted">Inspect every model suggestion before it becomes trusted annotation data. Accept preserves the raster mask and vector contours with model provenance; reject keeps the decision in the review history.</p>

      <div className="ai-review-toolbar">
        <div className="ai-review-filters" role="group" aria-label="Filter prediction candidates">
          {(["pending", "accepted", "rejected", "all"] as Filter[]).map(value => (
            <button type="button" key={value} className={filter === value ? "is-active" : ""} onClick={() => { setFilter(value); setVisibleCount(24); }}>
              {value === "all" ? "All" : value[0].toUpperCase() + value.slice(1)}
              <b>{value === "all" ? candidates.length : counts[value]}</b>
            </button>
          ))}
        </div>
        <label className="ai-review-class-select"><span>ACCEPT INTO CLASS</span><select value={classToApply.id} onChange={event => setSelectedClassId(event.target.value)}>
          {classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select><ChevronDown size={12} /></label>
        <button type="button" className="ai-studio-text-action" onClick={() => void reload()} disabled={loading || Boolean(busyId)}><RefreshCw size={13} /> Refresh</button>
      </div>

      {error && <div className="ai-review-error" role="alert"><AlertCircle size={14} />{error}</div>}
      {loading ? <div className="ai-review-empty">Loading saved prediction candidates…</div>
        : visible.length ? <>
          <div className="ai-review-grid">
            {visible.map(candidate => {
              const image = imageById.get(candidate.imageId);
              if (!image) return null;
              return <ReviewCandidateCard
                key={candidate.id}
                candidate={candidate}
                image={image}
                busy={Boolean(busyId)}
                className={classToApply.name}
                onAccept={() => void accept(candidate)}
                onReject={() => void reject(candidate)}
                onOpenImage={() => onOpenImage(image, projectId, datasetId)}
              />;
            })}
          </div>
          {filtered.length > visibleCount && <button type="button" className="ai-review-more" onClick={() => setVisibleCount(value => value + 24)}>Show older predictions <ChevronDown size={14} /></button>}
        </> : <div className="ai-review-empty"><CheckCircle2 size={20} /><strong>{filter === "pending" ? "No predictions waiting for review" : "No candidates in this view"}</strong><span>Run batch inference or change the review filter to see more candidates.</span></div>}
    </section>
  );
}
