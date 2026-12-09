import type { AnnotationClass } from "../datasets/types";

const GOLDEN_ANGLE = 137.508;

function hueToHex(hue: number): string {
  const saturation = 0.72;
  const lightness = 0.66;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
  const rgb = hue < 60 ? [chroma, x, 0]
    : hue < 120 ? [x, chroma, 0]
    : hue < 180 ? [0, chroma, x]
    : hue < 240 ? [0, x, chroma]
    : hue < 300 ? [x, 0, chroma]
    : [chroma, 0, x];
  const offset = lightness - chroma / 2;
  return "#" + rgb.map(value => Math.round((value + offset) * 255).toString(16).padStart(2, "0")).join("");
}

function nextPaletteColor(usedColors: Set<string>): string {
  for (let index = 0; index < 720; index++) {
    const candidate = hueToHex((index * GOLDEN_ANGLE) % 360);
    if (!usedColors.has(candidate)) return candidate;
  }
  throw new Error("No unique class color is available.");
}

export function getUniqueClassColor(classes: AnnotationClass[]): string {
  const usedColors = new Set(classes.map(item => item.color.trim().toLowerCase()));
  return nextPaletteColor(usedColors);
}

/** Preserve existing unique colors and deterministically replace missing or duplicate colors. */
export function ensureUniqueClassColors(classes: AnnotationClass[]): AnnotationClass[] {
  const firstColorOwner = new Map<string, number>();
  classes.forEach((item, index) => {
    const color = typeof item.color === "string" ? item.color.trim().toLowerCase() : "";
    if (/^#[0-9a-f]{6}$/.test(color) && !firstColorOwner.has(color)) firstColorOwner.set(color, index);
  });

  // Reserve all first-occurrence colors before generating replacements so no valid
  // color later in the list is accidentally displaced by an earlier duplicate.
  const usedColors = new Set(firstColorOwner.keys());
  return classes.map((item, index) => {
    const normalized = typeof item.color === "string" ? item.color.trim().toLowerCase() : "";
    const color = firstColorOwner.get(normalized) === index
      ? normalized
      : nextPaletteColor(usedColors);
    usedColors.add(color);
    return color === item.color ? item : { ...item, color };
  });
}
