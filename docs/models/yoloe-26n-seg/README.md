<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# YOLOE-26n-seg

## Role

YOLOE-26n-seg is the promptable-vocabulary YOLOE instance-segmentation integration. It extends the automatic YOLO-style workflow with a configured text/class profile used by the current export.

## Why it is included

- Adds a more flexible class-vocabulary workflow than a conventional fixed-class YOLO checkpoint.
- Complements SAM text prompting with a YOLO-family instance-detection and mask-decoding pipeline.
- Allows MaskForge to investigate open-vocabulary-style segmentation while retaining a compact model profile.

## How to use it in `/annotate`

1. Open an image and launch AI Assist.
2. Select **YOLOE-26n-seg**.
3. Ensure the model's configured prompt/profile vocabulary is available.
4. Run inference for the target class or configured set of classes.
5. Inspect class identity, confidence, box and mask for every proposal.
6. Accept only predictions that satisfy the project's class definitions; correct or discard the rest.

The profile is part of the model artifact contract. A checkpoint without its matching profile may initialize incorrectly or produce unusable class-conditioned predictions.

## Runtime and assets

- Worker: `src/features/models/yolo.worker.ts`
- Manifest ID: `yoloe-26n-seg`
- Assets: `yoloe-26n-seg.onnx` and `yoloe-26n-seg-profile.json`
- Runtime: ONNX Runtime Web; WebGPU is attempted first and WASM fallback is used where supported.
- Output contract: YOLOE raw detection rows and mask prototypes, decoded using the configured class names/profile.

## Best suited for

Class-conditioned instance segmentation when the target vocabulary is not adequately represented by a fixed-class baseline. Confirm that the intended label is represented in the shipped profile and validate its behavior on the target domain.

## Limitations and evaluation

- The current integration uses a configured profile; do not assume arbitrary free-form text can be entered unless the UI/profile explicitly supports it.
- The vocabulary/profile and checkpoint must be versioned together.
- Promptable vocabulary does not eliminate false positives or domain shift. Review every mask.

## License and provenance

The current asset manifest records **AGPL-3.0**. Review the exact Ultralytics code, checkpoint, profile provenance, training data and any commercial licensing requirements before redistribution or deployment. See [Ultralytics licensing](https://www.ultralytics.com/license) and [Ultralytics repository](https://github.com/ultralytics/ultralytics).

## Related

- [Common model architecture and training handoff](../common/README.md)
- [Model comparison](../README.md)
