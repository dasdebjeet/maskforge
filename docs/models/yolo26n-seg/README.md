<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# YOLO26n-seg

## Role

YOLO26n-seg is the compact YOLO26-family instance-segmentation integration. It is included as the newer YOLO-family path alongside YOLO11n-seg.

## Why it is included

- Enables comparison between two YOLO generations under the same MaskForge browser workflow.
- Uses a compact `n` variant intended to reduce the deployment footprint.
- Exercises a different segmentation output contract: the current worker recognizes the YOLO26 NMS-free output layout.

## How to use it in `/annotate`

1. Open an image and launch AI Assist.
2. Select **YOLO26n-seg**.
3. Initialize and run inference.
4. Review the predicted classes, boxes and instance masks.
5. Adjust the confidence threshold where available.
6. Accept, correct or discard each useful proposal according to the annotation task.

## Runtime and assets

- Worker: `src/features/models/yolo.worker.ts`
- Manifest ID: `yolo26n-seg`
- Asset: `yolo26n-seg.onnx`
- Runtime: ONNX Runtime Web; WebGPU is attempted first and WASM is used as a fallback when supported.
- Output contract: YOLO26 NMS-free detection rows plus mask prototypes.

## Best suited for

A compact automatic instance-segmentation path and a comparison point for the YOLO11 adapter. The newer family name alone does not prove better accuracy or speed on every browser and dataset.

## Limitations and evaluation

- The checkpoint's class vocabulary bounds the objects it can identify.
- Validate the exported model and post-processing on representative images; output tensor compatibility is model-version-specific.
- Benchmark cold-start time, per-image latency, peak memory and mask quality on the same device and dataset before choosing between YOLO11 and YOLO26.

## License and provenance

The current asset manifest records **AGPL-3.0**. Review the exact Ultralytics release/checkpoint and any commercial licensing requirements before redistribution or deployment. See [Ultralytics licensing](https://www.ultralytics.com/license) and [Ultralytics repository](https://github.com/ultralytics/ultralytics).

## Related

- [Common model architecture and training handoff](../common/README.md)
- [Model comparison](../README.md)
