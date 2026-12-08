# Dataset AI Studio

## Purpose

Dataset AI Studio is the dataset-level workspace for model-assisted inference and human review. It consumes existing project, dataset, image, and split records; it does not replace the Image Library, Dataset Manager, or Annotation Studio.

## Current foundation

- Select an existing dataset and one of its linked project contexts.
- Inspect image workflow status and dataset split counts.
- Distinguish the labelled and unlabelled portions of the training split using the current image workflow status.
- Keep validation and test splits visibly separate from training pools.
- Open an image in Annotation Studio for manual inspection.
- Explain the human-review boundary: model predictions remain separate from trusted annotations.

The workspace now includes a browser-based batch inference flow for the hosted YOLO26n-seg, YOLO11n-seg and YOLOE-26n-seg ONNX profiles. It runs sequentially over selected training-split images, supports cancellation between/within image requests, and saves each detected instance as a pending lossless prediction candidate. It does not train models.

## Planned workflow

```mermaid
flowchart TD
    A[Choose dataset and project] --> B[Inspect dataset splits and workflow status]
    B --> C{Training pool prepared?}
    C -- No --> D[Return to Dataset Manager or Annotation Studio]
    D --> B
    C -- Yes --> E[Select an eligible batch model]
    E --> F[Run cancellable batch inference]
    F --> G[Persist lossless prediction candidates and provenance]
    G --> H[Review confidence and candidate masks]
    H --> I{Human decision}
    I -- Accept --> J[Promote reviewed suggestion]
    I -- Reject --> K[Retain review decision]
    I -- Correct --> L[Open image in Annotation Studio]
    J --> M[Create a new dataset snapshot]
    K --> M
    L --> M
```

## Batch inference scope\n\n- Supported first-pass models: YOLO26n-seg, YOLO11n-seg and YOLOE-26n-seg using the existing ONNX worker and model asset manifest.\n- Ultralytics model and weight terms are AGPL-3.0; the UI requires explicit acknowledgement before running.\n- Only images assigned to the selected dataset's training split can enter this pseudo-labelling batch. Validation, test and unassigned images are not selectable.\n- Model weights load once per run; images are processed sequentially to bound browser memory.\n- Completed image predictions are committed immediately. Cancelling a run preserves candidates already saved.\n- A worker/model failure for one image is recorded and the queue attempts to continue with subsequent images.\n\n## Data safeguards

- Validation and test images must never enter the training or pseudo-label pool.
- Model output must not overwrite human-authored annotations.
- Preserve raster masks losslessly until a reviewer chooses how to use a candidate.
- Record model/version, runtime, confidence, image identity, and inference configuration.
- Confidence is a review-prioritisation signal, not proof of correctness.

## Next implementation stages

1. Batch inference adapter and job lifecycle (progress, cancellation, cleanup).
2. Prediction persistence and provenance.
3. Candidate review queue with accept, reject, and correct actions.
4. Dataset snapshot and training handoff.

## Dependencies

- [Datasets](../datasets/README.md)
- [Annotation Studio](../annotation-studio/README.md)
- [Experiments](../experiments/README.md)
