const TOKENIZER_HEADER_PREFIX = "#version: 0.2";
const TOKENIZER_SOURCE_PREFIX = "bpe_simple_vocab_16e6.txt#version: 0.2";

/**
 * Return the BPE merge section from the pinned upstream CLIP vocabulary.
 * Like the upstream OSAM tokenizer, the first line is metadata and is
 * discarded. The pinned file prefixes that line with a quote before the
 * filename, so normalize that wrapper before validating the version marker.
 */
export function stripTokenizerHeader(text: string): string | null {
  const normalized = text.replace(/^\uFEFF/, "");
  const lineEnd = normalized.indexOf("\n");
  if (lineEnd < 0) return null;

  const header = normalized.slice(0, lineEnd).replace(/^["']/, "").replace(/\r$/, "");
  if (header !== TOKENIZER_SOURCE_PREFIX && header !== TOKENIZER_HEADER_PREFIX) return null;
  return normalized.slice(lineEnd + 1);
}
