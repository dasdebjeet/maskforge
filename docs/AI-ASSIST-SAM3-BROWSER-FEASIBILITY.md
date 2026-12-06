# SAM 3 browser prototype

**Decision: proceed only to a browser-runtime smoke test; do not register SAM 3 in production AI Assist yet.**

The candidate export is the community `wkentaro/sam3-onnx` project, pinned to the `sam3-onnx-models-v0.7.0` model release. This is a community ONNX export of Meta SAM 3, not an official Meta browser package.

## Why this route

The upstream ONNX project explicitly documents CPU, CUDA, CoreML, and WebGPU execution. Its model release contains separate image encoder, language encoder, and text decoder graphs, plus point-prompt and video components. The export repository's code is MIT-licensed; the model weights remain under Meta's SAM License.

- Model release: https://huggingface.co/wkentaro/sam3-onnx-models-v0.7.0
- Export implementation: https://github.com/wkentaro/sam3-onnx
- Upstream SAM 3: https://github.com/facebookresearch/sam3
- SAM License: https://github.com/facebookresearch/sam3/blob/main/LICENSE

## Important correction to the earlier feasibility note

The official Meta repository still does not provide a supported ONNX Runtime Web package. The community export documents a WebGPU execution option, but its current runner is a Python project using the `osam[webgpu]` dependency group. That proves a WebGPU path in its Python runtime, not a browser JavaScript / ONNX Runtime Web deployment. The browser route therefore remains unproven and must be validated independently before we call SAM 3 browser-compatible.

The v0.7.0 release lists approximately 1.8 GB for the image encoder, 1.6 GB for the language encoder, and 124 MB for the text decoder. It also provides FP16 variants and fused attention graphs. The upstream project reports WebGPU measurements through its Python runner (for example, 2.4 seconds on an Apple M5); these are not browser, Windows, Chrome, or MaskForge benchmarks.

## Prototype scope

Keep this work isolated from the production model registry, AI Assist modal, SAM 2.1 worker, and YOLOE implementation.

### Phase A — runtime smoke test

1. Build a minimal JavaScript test harness using ONNX Runtime Web and its WebGPU execution provider.
2. Verify that the target browser exposes WebGPU and that ONNX Runtime Web can create a session for each required graph. Do not treat the upstream Python `--device webgpu` result as browser validation.
3. Record graph load time, model download size, peak memory where measurable, and unsupported operator/kernel errors.
4. Confirm that the FP16/fused graph set is usable in Chrome on Windows with an NVIDIA GPU.
5. Provide a clear fallback/error message when WebGPU or required GPU kernels are unavailable; do not silently switch to WASM for the full model.

### Phase B — text-prompt inference

1. Preprocess one image to the model's fixed 1008 × 1008 input.
2. Tokenize a short text prompt using the exact CLIP tokenizer expected by the export.
3. Run the image encoder once and reuse its features for multiple text prompts.
4. Run the language encoder and text decoder.
5. Apply the model's score calculation and thresholding, then unpack and resize the returned masks to original image dimensions.
6. Compare browser outputs against the upstream Python ONNX reference on the same image/prompt pairs.

### Phase C — MaskForge adapter

Only after A and B pass:
- Add a separate SAM 3 worker and adapter.
- Map each returned instance to MaskForge's existing prediction candidate format.
- Preserve original-resolution binary masks and prompt/model metadata.
- Keep the existing review/accept/reject lifecycle.
- Expose text prompting as a distinct capability; do not imply that SAM 3's full visual refinement path is implemented until it is separately tested.

## Candidate model files

The v0.7.0 release describes these components:

| Graph | Purpose | Approximate FP32 size |
|---|---|---:|
| `sam3_image_encoder.onnx` | Image features | 1.8 GB |
| `sam3_language_encoder.onnx` | Text features | 1.6 GB |
| `sam3_decoder.onnx` | Text-conditioned masks | 124 MB |
| `sam3_point_decoder.onnx` | Point prompts | 18 MB |
| `sam3_memory_attention.onnx` | Video tracking | 35 MB |
| `sam3_memory_encoder.onnx` | Video tracking | 5 MB |

The first image-only prototype needs only the image encoder, language encoder, and text decoder. Do not download video tracking graphs or point-prompt graphs for Phase A/B. Prefer the release's FP16 and fused variants for WebGPU, subject to runtime validation.

A separate community INT8 export exists, but its documented validation targets ONNX Runtime CPU and Vulkan. It is not the first choice for a WebGPU browser prototype until its operators and accuracy are independently checked in Chrome.

## License and distribution gate

- Export implementation code: MIT, according to the upstream export repository.
- Model weights: Meta SAM License, not MIT or Apache-2.0.
- Checkpoint access: the official `facebook/sam3` checkpoint is gated and requires accepting Meta's access conditions.
- Training-data provenance and the complete dependency/runtime license inventory remain separate review items.

Do not bundle or redistribute model weights in MaskForge releases until the exact SAM License obligations, model access conditions, and export provenance have been reviewed. For the prototype, download weights separately and require the user to obtain them under Meta's terms.

## Acceptance criteria

The prototype is not considered successful merely because a WebGPU session initializes.

- [ ] Chrome on Windows reports WebGPU available.
- [ ] All three text-path graphs load with the selected WebGPU provider.
- [ ] A text prompt such as `person` produces masks, boxes, and scores.
- [ ] Multiple instances of the same concept are returned where present.
- [ ] Masks are resized to the source image dimensions without coordinate drift.
- [ ] Repeated prompts reuse the image features instead of re-encoding the image.
- [ ] Output quality is compared against upstream ONNX/PyTorch reference outputs.
- [ ] Load time, inference time, memory pressure, and failure modes are recorded.
- [ ] Existing SAM 2.1 and YOLOE workflows remain unchanged.

## Browser diagnostic page

An isolated, dependency-free diagnostic page is available at `/sam3-prototype.html` (under the configured GitHub Pages base path).

It:
- checks `navigator.gpu`, requests an adapter/device, and reports selected GPU limits;
- imports a pinned ONNX Runtime Web package from jsDelivr;
- optionally lets the user select a locally downloaded ONNX graph and attempts session creation with the WebGPU execution provider;
- logs graph input/output names and session initialization time;
- does not upload selected files, bundle model weights, or modify AI Assist.

This is deliberately a runtime/session smoke test only. It does not execute SAM 3 inference, verify SAM 3 graph compatibility, or validate preprocessing/tokenization/postprocessing. The external CDN import requires network access. The page is experimental and must not be treated as a production model feature.

## Browser diagnostic page

An isolated, dependency-free diagnostic page is available at `/sam3-prototype.html` (under the configured GitHub Pages base path).

It:
- checks `navigator.gpu`, requests an adapter/device, and reports selected GPU limits;
- imports a pinned ONNX Runtime Web package from jsDelivr;
- optionally lets the user select a locally downloaded ONNX graph and attempts session creation with the WebGPU execution provider;
- logs graph input/output names and session initialization time;
- does not upload selected files, bundle model weights, or modify AI Assist.

This is deliberately a runtime/session smoke test only. It does not execute SAM 3 inference, verify SAM 3 graph compatibility, or validate preprocessing/tokenization/postprocessing. The external CDN import requires network access. The page is experimental and must not be treated as a production model feature.

## Current status

| Area | Status |
|---|---|
| SAM 3 concept/text segmentation | Candidate |
| Community ONNX export | Available |
| Documented WebGPU execution path | Available in upstream Python runner; browser JS path unverified |
| Diagnostic page implementation | Added at `/sam3-prototype.html`; browser test pending |\n| Diagnostic page implementation | Added at `/sam3-prototype.html`; browser test pending |\n| Windows Chrome + NVIDIA validation | Pending |
| Browser text tokenizer/preprocessing | Pending |
| Mask postprocessing/parity | Pending |
| MaskForge adapter/provider | Not implemented |
| Production AI Assist availability | Disabled |
| Model weight redistribution approval | Pending |

## Sources

- Community ONNX model card and documented execution backends: https://huggingface.co/wkentaro/sam3-onnx-models-v0.7.0
- Community ONNX export implementation and Python WebGPU runner: https://github.com/wkentaro/sam3-onnx
- Official SAM 3 repository: https://github.com/facebookresearch/sam3
- Official SAM License: https://github.com/facebookresearch/sam3/blob/main/LICENSE
- ONNX Runtime Web execution providers (the runtime required for a browser integration): https://onnxruntime.ai/docs/get-started/with-javascript/web.html
