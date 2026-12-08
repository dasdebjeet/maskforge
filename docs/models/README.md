<p align="center">
  <img src="../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# AI model guide

This directory documents the five model integrations currently shipped with MaskForge AI Assist, the shared runtime and asset conventions, and the future path for reusing these models in training and evaluation workflows.

## At a glance

| Model | Primary role | Prompt / control style | Best fit | Runtime path | License recorded in asset manifest |
|---|---|---|---|---|---|
| [SAM 2.1 Tiny](./sam2.1-tiny/README.md) | Promptable segmentation | Positive point, negative point, bounding box; iterative mask refinement | Precise interactive segmentation of a selected object | ONNX Runtime Web; WebGPU with WASM fallback | Apache-2.0 |
| [SAM 3](./sam3/README.md) | Concept-driven promptable segmentation | Text concept prompt and candidate masks | Finding objects by describing what to segment | ONNX Runtime Web; WebGPU-oriented | Meta SAM License; ONNX exporter MIT |
| [YOLO11n-seg](./yolo11n-seg/README.md) | Class-aware instance segmentation | Automatic class predictions; confidence threshold | Compact general-purpose instance segmentation baseline | ONNX Runtime Web; WebGPU/WASM path | AGPL-3.0 |
| [YOLO26n-seg](./yolo26n-seg/README.md) | Class-aware instance segmentation | Automatic class predictions; confidence threshold | Newer compact YOLO segmentation path | ONNX Runtime Web; WebGPU/WASM path | AGPL-3.0 |
| [YOLOE-26n-seg](./yoloe-26n-seg/README.md) | Promptable-vocabulary instance segmentation | Configured text/class profile | Class-conditioned segmentation beyond a fixed label list | ONNX Runtime Web; WebGPU/WASM path | AGPL-3.0 |

> Runtime support describes the current MaskForge integration path, not a guarantee that every browser/device supports every execution provider. SAM 3 currently uses a WebGPU-oriented path.

## Why these five models?

The set is intentionally complementary rather than five interchangeable choices:

1. **SAM 2.1 Tiny** provides a direct, iterative human-guided workflow. Points and boxes let an annotator specify the object precisely and refine the mask.
2. **SAM 3** adds concept-level text prompting. It tests a different interaction pattern: describe the target instead of manually placing every prompt.
3. **YOLO11n-seg** supplies a compact, established class-aware instance-segmentation baseline.
4. **YOLO26n-seg** gives the project a newer YOLO-family segmentation path and lets us compare output contracts and runtime behavior across model generations.
5. **YOLOE-26n-seg** adds a promptable/configured vocabulary path, bridging automatic instance segmentation and open-vocabulary workflows.

Together they cover interactive prompting, text-concept prompting, fixed-class automatic segmentation and promptable class vocabulary. The lightweight `n` / Tiny variants are a practical starting point for browser inference; they are not claimed to be the most accurate checkpoints for every task.

## Choosing a model

- Choose **SAM 2.1 Tiny** when you can point to the object or draw a box and want iterative mask refinement.
- Choose **SAM 3** when describing the target concept in text is the natural way to specify it.
- Choose **YOLO11n-seg** when you want a compact fixed-class detector/segmenter and a useful baseline.
- Choose **YOLO26n-seg** when evaluating the newer YOLO26 segmentation export in the same browser workflow.
- Choose **YOLOE-26n-seg** when the target class vocabulary is configured through the YOLOE profile rather than relying only on a conventional fixed-class checkpoint.

No model is universally best. Compare quality on representative images from your own domain, not just initialization speed or a single successful example.

## Licensing and distribution note

The license column reflects the current `public/models/manifest.json` entries. It is not legal advice and does not replace a release-specific review of code, exact checkpoint, training data, exporter and runtime. In particular, the YOLO integrations are AGPL-3.0; commercial use is not categorically prohibited by AGPL, but its conditions and distribution/network obligations need review. SAM 3's upstream SAM License is distinct from the MIT license of the ONNX exporter.

## Shared model architecture

All model-specific guides use the common conventions in [common model architecture](./common/README.md):

- stable model IDs and versions;
- manifest-driven asset delivery;
- worker-isolated inference;
- explicit preprocessing and output contracts;
- prompt/prediction metadata and reproducibility;
- separate runtime assets and future training artifacts.

## Model guides

- [SAM 2.1 Tiny](./sam2.1-tiny/README.md)
- [SAM 3](./sam3/README.md)
- [YOLO11n-seg](./yolo11n-seg/README.md)
- [YOLO26n-seg](./yolo26n-seg/README.md)
- [YOLOE-26n-seg](./yoloe-26n-seg/README.md)
