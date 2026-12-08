<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# SAM 2.1 Tiny

## Role

SAM 2.1 Tiny is the interactive, promptable segmentation option. It is intended for an annotator who can indicate the target object with foreground/background points or a bounding box, then refine the resulting mask.

## Why it is included

- Gives the annotator direct control over *which* object should be segmented.
- Supports iterative correction through positive and negative point prompts and box prompts.
- The Tiny checkpoint is a more practical browser starting point than a larger SAM family variant.
- Provides a promptable baseline distinct from automatic class-aware YOLO inference.

## How to use it in `/annotate`

1. Open an image and launch AI Assist.
2. Select **SAM 2.1 Tiny**.
3. Wait for the image encoder to finish.
4. Add a positive point inside the target object.
5. Add negative points on nearby background or unwanted regions.
6. Optionally draw a bounding box around the target.
7. Inspect the returned mask and refine the prompts. Use mask refinement when continuing from a previous mask.
8. Accept the candidate only after checking its boundary, holes and disconnected components.

## Runtime and assets

- Adapter: `src/features/models/sam21Adapter.ts`
- Worker: `src/features/models/sam21.worker.ts`
- Manifest ID: `sam2.1-tiny`
- WebGPU assets: FP16 vision encoder and prompt encoder/mask decoder.
- WASM path: FP32 encoder split into manifest-defined chunks plus the decoder.
- Current browser runtime: ONNX Runtime Web, with WebGPU and WASM backend attempts.

## Best suited for

Interactive segmentation where the user can provide spatial hints and wants to correct the mask incrementally. It is not a text-only open-vocabulary model and should not be treated as a fully automatic dataset annotator.

## Limitations and evaluation

- Mask quality depends on prompt placement, image resolution, object scale, occlusion and visual similarity to nearby regions.
- Tiny is selected for a browser-friendly starting point, not because it wins every accuracy benchmark.
- Browser/device memory and backend availability affect initialization and latency.
- Evaluate on your own image domain before relying on it for production labels.

## License and provenance

The current asset manifest records **Apache-2.0** for the packaged SAM 2.1 Tiny integration. The upstream SAM 2 project and checkpoint documentation should be consulted for the exact artifact revision. Training-data terms are separate; the SA-V dataset terms are not the same thing as the software license. See [SAM 2 upstream](https://github.com/facebookresearch/sam2) and [SA-V dataset terms](https://ai.meta.com/datasets/segment-anything-video-downloads/).

## Related

- [Common model architecture and training handoff](../common/README.md)
- [Model comparison](../README.md)
