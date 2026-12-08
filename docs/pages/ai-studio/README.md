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

The current page is a preparation and visibility foundation. It does not yet run batch inference, create prediction candidates, or train models.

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

## Data safeguards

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
