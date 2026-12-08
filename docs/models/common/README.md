<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# Common model architecture and training handoff

This is the shared contract for every model family in MaskForge. Model-specific inference details belong in each model's own guide; cross-model lifecycle, storage, provenance and future training integration belong here.

## Why a common model layer exists

The same model may be used in several stages of the product:

- interactive single-image AI Assist;
- future dataset-level batch prediction and human review;
- future training, fine-tuning and evaluation;
- model comparison, benchmarking and model registry.

These stages must not each invent their own model identity, asset layout or metadata. A stable model record should connect the browser inference artifact to its source architecture, training checkpoint, dataset lineage and evaluation results.

## Current code boundaries

| Area | Current location | Responsibility |
|---|---|---|
| Model manifest | `public/models/manifest.json` | Version, release, asset paths, delivery strategy and recorded license |
| Shared asset loader | `src/features/models/modelAssetManager.ts` | Fetch assets, verify metadata where available, persist browser cache |
| ONNX Runtime loader | `src/features/models/loadOnnxRuntimeModule.ts` | Load local ONNX Runtime Web files |
| SAM 2.1 adapter / worker | `sam21Adapter.ts`, `sam21.worker.ts` | Interactive point/box prompting and mask refinement |
| SAM 3 adapter / worker | `sam3Adapter.ts`, `sam3.worker.ts` | Text-prompt workflow and candidate masks |
| YOLO worker | `yolo.worker.ts` | ONNX session, preprocessing, detection/segmentation decoding |
| Model types and registry | `modelTypes.ts`, `modelRegistry.ts` | Shared task, prompt, prediction and candidate contracts |
| Catalog | `modelCatalog.ts` | Candidate model evaluation and license evidence |

Workers isolate inference and heavy model sessions from the UI thread. The UI should communicate through typed adapters rather than importing model internals into components.

## Shared runtime asset layout

The browser-serving assets live under:

```text
public/
  models/
    manifest.json
    onnxruntime/
      ...ONNX Runtime Web JavaScript and WASM files...
    sam2.1-tiny/
      ...SAM 2.1 ONNX files and WASM encoder chunks...
    sam3/
      ...SAM 3 ONNX files, tokenizer and chunk manifest...
    yolo11n-seg/
      yolo11n-seg.onnx
    yolo26n-seg/
      yolo26n-seg.onnx
    yoloe-26n-seg/
      yoloe-26n-seg.onnx
      yoloe-26n-seg-profile.json
```

The exact asset filenames are defined by the manifest and the model's setup/release workflow. Do not hardcode release URLs or filenames in multiple unrelated places. Do not commit large model weights to ordinary source history unless the repository's asset policy explicitly changes.

## Separation: inference assets versus training artifacts

`public/models/` is a browser delivery directory, not a training workspace.

| Artifact | Recommended ownership | Notes |
|---|---|---|
| Browser ONNX checkpoint | `public/models/{model-id}/` or configured release source | Optimized for inference; versioned and downloadable |
| Original training checkpoint | External artifact store / training workspace | Preserve upstream/source format and provenance |
| Training configuration | Training run record | Include hyperparameters, optimizer, schedule and seed |
| Dataset version and split manifest | Dataset/export pipeline | Immutable reference to exact train/validation/test membership |
| Training logs and metrics | Experiment artifact store | Never store only in transient browser state |
| Fine-tuned checkpoint | Versioned model artifact registry | Link to base model and training run |
| Exported ONNX model | Release asset + manifest entry | Record export toolchain, opset, precision and validation |
| Evaluation report | Experiment record | Include per-class metrics and representative failure cases |

Do not place raw training datasets, optimizer state, checkpoints or large intermediate files in `public/models/`. The browser app should download only artifacts required for inference.

## Shared model lifecycle

```mermaid
flowchart TD
  A[Select model architecture] --> B[Review code, weights, data and runtime licenses]
  B --> C[Choose source checkpoint and record provenance]
  C --> D[Train or fine-tune in a dedicated training environment]
  D --> E[Evaluate on fixed validation and test splits]
  E --> F{Meets quality and deployment gates?}
  F -- No --> G[Inspect errors and revise data/configuration]
  G --> D
  F -- Yes --> H[Export optimized ONNX artifact]
  H --> I[Validate browser operators, precision and mask quality]
  I --> J[Publish versioned release assets]
  J --> K[Update public/models/manifest.json]
  K --> L[Load through shared asset manager and model adapter]
  L --> M[Use in AI Assist or future batch review]
```

## Minimum metadata for every model/version

Every registered model artifact should have:

- stable model ID, display name, architecture family and upstream repository;
- exact upstream commit, checkpoint identifier and checkpoint digest;
- code, weights, training-data and runtime license evidence recorded separately;
- input dimensions, color order, normalization and preprocessing version;
- output tensor names/shapes, decoding contract and post-processing version;
- prompt types and capability flags, where applicable;
- ONNX opset, exporter version, precision (FP32/FP16/INT8) and quantization details;
- browser execution providers tested, fallback behavior and known operator constraints;
- source dataset/version, train/validation/test split references and training configuration for fine-tuned models;
- benchmark hardware, cold-start time, inference latency, peak memory and quality metrics;
- release tag, asset filenames, byte sizes, SHA-256 digests and compatibility notes.

## Training integration principles

1. **Keep training out of the annotation UI thread.** Training should run in a dedicated Python/GPU environment or external compute service; browser inference remains a deployment target.
2. **Preserve model lineage.** A fine-tuned model must identify its base architecture/checkpoint, dataset snapshot, labels, configuration and code revision.
3. **Prevent leakage.** Do not train on validation/test samples. Do not use test results to tune thresholds or select pseudo-labels.
4. **Keep human labels authoritative.** Model-generated masks and pseudo-labels remain separate candidates until reviewed under an explicit policy.
5. **Version preprocessing and post-processing.** Training/inference parity is required; document resize, padding, normalization, thresholding and mask reconstruction.
6. **Validate exported artifacts.** A checkpoint that trains successfully is not automatically a valid browser model. Test ONNX graph compatibility and output fidelity on representative images.
7. **Record licenses at artifact level.** Fine-tuning does not erase upstream code, checkpoint or dataset obligations.

## Current versus future

- **Implemented:** browser-side model asset loading, versioned persistent cache, worker-based ONNX inference and model-specific prompt/decoder paths.
- **Planned:** dataset-level prediction/review, training run orchestration, fine-tuning, experiment tracking and model registry.
- **Not implied:** the existence of a shared folder does not mean training execution is already implemented in MaskForge.
