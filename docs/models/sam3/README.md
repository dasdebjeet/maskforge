<p align="center">
  <img src="../../../public/favicon.svg" alt="maskforge logo" width="64" height="64" />
</p>
<h1 align="center">maskforge</h1>
<p align="center"><strong>From Pixels to Intelligence.</strong></p>

---

# SAM 3

## Role

SAM 3 is the concept-driven promptable segmentation option in the current browser integration. Its MaskForge workflow accepts a text description of the target concept and returns segmentation candidates for review.

## Why it is included

- Adds text-concept prompting rather than requiring the annotator to place a point or box first.
- Complements SAM 2.1's spatial prompt workflow.
- Tests a newer promptable segmentation architecture and an ONNX browser-export path.

## How to use it in `/annotate`

1. Open an image and launch AI Assist.
2. Select **SAM 3** and wait for its image and language components to initialize.
3. Enter a concise description of the object or concept you want to segment.
4. Run the prompt and inspect the candidate masks.
5. Compare candidate boundaries and select the best match.
6. Refine or reject candidates that include unwanted regions; accept only reviewed results.

Use visually discriminative descriptions. If several objects share the same appearance, a broad phrase may return ambiguous candidates.

## Runtime and assets

- Adapter: `src/features/models/sam3Adapter.ts`
- Worker: `src/features/models/sam3.worker.ts`
- Tokenizer normalization: `src/features/models/sam3Tokenizer.ts`
- Manifest ID: `sam3`
- Assets: image encoder, language encoder, decoder and compressed CLIP BPE vocabulary.
- Delivery: chunked files from the MaskForge `sam3-assets` branch, described by its release-specific chunk manifest.
- Runtime: ONNX Runtime Web using the current WebGPU-oriented integration.

The tokenizer parser accepts the supported upstream metadata-header form and validates merge data. Keep the tokenizer file and its matching model release together.

## Best suited for

Prompting by object concept when a spatial point/box is inconvenient. SAM 3 complements rather than replaces SAM 2.1: choose based on the prompt style and the quality of results on the image domain.

## Limitations and evaluation

- SAM 3 has a larger multi-component asset footprint and can have a longer cold start.
- The current integration is WebGPU-oriented; do not assume a WASM fallback equivalent to SAM 2.1.
- Text prompts can be ambiguous. Check for over-segmentation, under-segmentation and multiple matching instances.
- A successful model initialization does not guarantee a correct mask.

## License and provenance

The manifest records **Meta's SAM License** for the SAM 3 model assets and **MIT** for the ONNX exporter. These are separate components and should not be conflated. Review the exact upstream model license and checkpoint terms before redistribution or commercial deployment. See [Meta SAM 3](https://github.com/facebookresearch/sam3), [SAM License](https://github.com/facebookresearch/sam3/blob/main/LICENSE), and [the ONNX exporter](https://github.com/wkentaro/sam3-onnx).

## Related

- [Common model architecture and training handoff](../common/README.md)
- [Model comparison](../README.md)
