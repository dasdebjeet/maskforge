<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# YOLO11n-seg

## Role

YOLO11n-seg is the compact YOLO11 instance-segmentation integration. It detects objects from its trained class vocabulary and predicts an instance mask for each accepted detection.

## Why it is included

- Provides a compact, automatic class-aware segmentation baseline.
- Offers a different operating mode from SAM: the model proposes objects without requiring a point or box for each one.
- Gives MaskForge a YOLO11-family reference for evaluating latency, mask quality and browser export compatibility.

## How to use it in `/annotate`

1. Open an image and launch AI Assist.
2. Select **YOLO11n-seg**.
3. Initialize the model and run segmentation.
4. Adjust the confidence threshold if the UI exposes it for the current workflow.
5. Inspect each predicted class, bounding box and mask.
6. Accept only the instances that match your annotation policy; correct or discard false positives.

Unlike SAM point prompting, standard YOLO11 inference is driven by the checkpoint's trained classes rather than a free-form object description.

## Runtime and assets

- Worker: `src/features/models/yolo.worker.ts`
- Manifest ID: `yolo11n-seg`
- Asset: `yolo11n-seg.onnx`
- Runtime: ONNX Runtime Web. The worker attempts WebGPU and then WASM where available.
- Output contract: YOLO11 raw detection rows plus mask prototypes, decoded into class-aware instance masks.

## Best suited for

Fast, class-aware instance proposals when the target classes are represented in the checkpoint's training vocabulary. It is useful as a baseline for comparing automatic proposals against human-prompted SAM masks.

## Limitations and evaluation

- A fixed-class checkpoint cannot reliably label arbitrary classes outside its training vocabulary.
- Confidence scores are not a substitute for calibrated uncertainty.
- Small objects, crowded scenes, unusual domains and domain shift can reduce quality.
- Compare precision/recall and mask quality on a representative validation set.

## License and provenance

The current asset manifest records **AGPL-3.0** for this integration. Ultralytics also offers a separate commercial licensing path; users distributing or deploying this integration should review the exact license terms and their obligations. See [Ultralytics licensing](https://www.ultralytics.com/license) and [Ultralytics repository](https://github.com/ultralytics/ultralytics).

## Related

- [Common model architecture and training handoff](../common/README.md)
- [Model comparison](../README.md)
