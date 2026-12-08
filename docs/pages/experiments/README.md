<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# Experiments page

## Purpose

Experiments is the future reproducible model-training and evaluation workspace. Dataset-level batch inference and human review belong to [Dataset AI Studio](../ai-studio/README.md), not this page. It will connect a specific dataset/split definition to a model, configuration, training or inference run, and measurable outputs.

**Current reality:** the navigation item currently opens a placeholder page. No training, model inference, experiment tracking or model registry workflow is implemented here.

## Intended inputs

- A curated dataset and an immutable dataset version.
- Explicit train, validation and test assignments.
- A compatible model architecture or model artifact.
- Training/inference configuration, random seed and runtime/device metadata.
- Trusted human annotations and, in a future assisted workflow, reviewed pseudo-labels.

## Target workflow

```mermaid
flowchart TD
    A[Select dataset version] --> B[Validate split and label readiness]
    B --> C{Valid experiment input?}
    C -- No --> D[Return to Datasets / Annotation Studio]
    D --> B
    C -- Yes --> E[Choose model and configuration]
    E --> F[Run training or inference through an external compute service]
    F --> G[Store logs, checkpoints and metrics]
    G --> H[Evaluate on isolated validation/test data]
    H --> I[Compare with baseline]
    I --> J{Promote or iterate?}
    J -- Iterate --> K[Review errors and update labelled data]
    K --> L[Create a new dataset version]
    L --> E
    J -- Promote --> M[Register model artifact and provenance]
```

## Responsibilities planned

- Define reproducible experiment inputs and dataset version references.
- Track model architecture, checkpoint/version, configuration, random seed, runtime/device and code revision.
- Trigger or connect to a separate training/evaluation service for GPU-intensive work.
- Record logs, checkpoints, metrics and evaluation reports.
- Compare runs against a fixed validation/test protocol.
- Preserve lineage from a model artifact back to its experiment and dataset version.
- Integrate a future model-suggestion review workflow without overwriting trusted human annotations.

## Outputs planned

- Experiment record and status.
- Training/evaluation logs.
- Model checkpoints and metadata.
- Metrics and comparison reports.
- Model registry entry or export handoff.

## Dependencies

- [Datasets](../datasets/README.md) must provide stable membership, splits and eventually immutable versions.
- [Annotation Studio](../annotation-studio/README.md) provides trusted labels and future reviewed suggestions.
- [Projects](../projects/README.md) provides task type and class context.
- A separate training service is expected for substantial GPU workloads; browser-based training is not the default design.

## Current status

- **Placeholder:** the Experiments nav item displays a coming-soon message.
- **Planned:** model adapters, ONNX Runtime Web evaluation, pseudo-label generation, human review, training/evaluation integration, experiment records and model registry.
- **Not implemented:** training execution, inference runs, checkpoints, metrics, experiment persistence or model promotion.

## Product safeguards

- Never mix test data into training or pseudo-label selection.
- Never promote an unreviewed pseudo-label to ground truth.
- Record dataset version, split and configuration for reproducibility.
- Keep model training separate from the browser annotation editor.
