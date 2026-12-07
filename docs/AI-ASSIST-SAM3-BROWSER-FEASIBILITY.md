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

The export code is MIT-licensed, while the model weights are governed by Meta's SAM License. The versioned MaskForge release `sam3-onnx-v0.7.0` archives the three FP16 ONNX graphs and CLIP tokenizer, with `SAM_LICENSE.txt` and provenance metadata. However, GitHub Release download URLs do not provide the CORS headers required by browser `fetch()` from GitHub Pages. The browser worker therefore fetches the ONNX model graphs from the upstream Hugging Face model repository and the tokenizer from a same-origin copy at `public/models/sam3/bpe_simple_vocab_16e6.txt.gz`. The exact tokenizer bytes are pinned to the OSAM source commit and retained in the MaskForge `sam3-onnx-v0.7.0` release as the archival source. The release remains the versioned asset archive, while GitHub Pages serves the small tokenizer copy with same-origin access.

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


## Still-image text-prompt prototype (in progress)

A second isolated page, `public/sam3-text-prototype.html`, now implements the proposed browser pipeline:
- user selects a local image and enters a text concept;
- FP16 fused image encoder, FP16 language encoder, and FP16 decoder are fetched on demand from the versioned Hugging Face model repository; the tokenizer is fetched from the same-origin MaskForge deployment;
- CLIP BPE vocabulary is fetched from the same-origin MaskForge deployment and decoded in-browser;
- image preprocessing resizes to 1008×1008 RGB CHW;
- language tokens are encoded to the 32-token CLIP context;
- image features and language features are passed into the text decoder;
- returned mask candidates and boxes are drawn over the original image.

This is an experimental first implementation, not a validated production integration. Canvas bilinear resizing is an approximation of the upstream PIL antialiased bilinear preprocessing. Output mapping, browser ORT graph compatibility, mask thresholding, confidence interpretation, tokenizer parity, and pixel-level parity still require comparison with upstream reference outputs. Model sessions are retained in memory after initialization; a failed load may require reloading the page to release GPU allocations.

The three text-pipeline graphs are much larger than the memory-encoder smoke-test graph. The user must explicitly start model initialization. The page does not silently download multi-gigabyte weights on page load. The production worker and isolated text-prompt prototype use the upstream CORS-enabled Hugging Face endpoint for ONNX graph downloads and the same-origin MaskForge deployment for the tokenizer. The GitHub Release remains the versioned archival source for all model assets. The small memory-encoder smoke-test page remains an upstream-hosted diagnostic probe. The upstream Meta SAM License still applies to model use and is included with the release assets.

Preview: `/dev/sam3-text-prototype.html`.
