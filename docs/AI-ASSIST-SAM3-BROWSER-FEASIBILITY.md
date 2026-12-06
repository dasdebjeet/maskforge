# SAM 3 browser prototype

**Current phase: isolated browser WebGPU graph execution smoke test. Production AI Assist integration remains disabled.**

The candidate export is the community `wkentaro/sam3-onnx` project, pinned to the `sam3-onnx-models-v0.7.0` model release. This is a community ONNX export of Meta SAM 3, not an official Meta browser package.

## Current browser test

The diagnostic page now:
- checks `navigator.gpu` and reports adapter/device limits;
- imports pinned ONNX Runtime Web 1.23.2;
- downloads `sam3_memory_encoder.onnx` directly from the upstream Hugging Face v0.7.0 release (about 5.6 MB), so users do not need to upload or select a local file;
- creates a WebGPU inference session;
- reads graph input metadata, creates zero-filled tensors matching the reported types/shapes, and executes one synthetic inference;
- reports output dimensions and finite-value counts;
- keeps model bytes and tensors in browser memory; no file upload occurs.

The memory encoder is a video-tracking component, not part of the still-image text-prompt path. This small graph is used only as the first execution test. A successful zero-input run proves graph execution, not meaningful predictions, text segmentation, or output parity.

If the Hugging Face fetch fails, the likely causes are network availability or browser CORS policy. The page reports the failure and does not silently fall back to a local upload.

## Why this route

- Model release: https://huggingface.co/wkentaro/sam3-onnx-models-v0.7.0
- Export implementation: https://github.com/wkentaro/sam3-onnx
- Upstream SAM 3: https://github.com/facebookresearch/sam3
- SAM License: https://github.com/facebookresearch/sam3/blob/main/LICENSE

The ONNX export repository documents CPU, CUDA, CoreML, and WebGPU execution. Its documented WebGPU runner is Python-based; this browser JavaScript / ONNX Runtime Web route is being validated independently.

## Model and licensing policy

The export code is MIT-licensed, while the model weights are under Meta's SAM License. MaskForge must not copy these weights into its GitHub releases or redistribute them unless the exact license obligations and access conditions have been reviewed and cleared. The diagnostic page downloads the pinned graph from the upstream host at runtime; it does not mirror or bundle the weights.

## Remaining validation gates

1. Confirm automatic Hugging Face download works in Chrome on Windows.
2. Confirm the memory encoder executes on WebGPU with synthetic inputs.
3. Inspect failures and memory use; synthetic execution is not semantic validation.
4. Move to the still-image text path: image encoder, language encoder, decoder, tokenizer, preprocessing, and mask postprocessing.
5. Compare browser outputs against upstream reference outputs on the same image/prompt pairs.
6. Only after those gates pass, build a separate SAM 3 adapter. Do not alter SAM 2.1 or YOLOE meanwhile.

## Graph sizes and scope

The v0.7.0 model card lists approximately 1.8 GB for the image encoder, 1.6 GB for the language encoder, 124 MB for the text decoder, and 5 MB for the memory encoder. The image/text graphs are the required still-image prompt pipeline; the memory encoder is only a compact runtime execution probe.

## Sources

- Model card and graph inventory: https://huggingface.co/wkentaro/sam3-onnx-models-v0.7.0
- Export implementation: https://github.com/wkentaro/sam3-onnx
- ONNX Runtime Web: https://onnxruntime.ai/docs/get-started/with-javascript/web.html
- SAM License: https://github.com/facebookresearch/sam3/blob/main/LICENSE
