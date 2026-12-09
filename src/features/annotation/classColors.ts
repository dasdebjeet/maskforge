import type { AnnotationClass } from "../datasets/types";

function normalizeHex(value: string): string | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  return match ? "#" + match[1].toLowerCase() : null;
}

function hueToHex(hue: number): string {
  const saturation = 0.72, lightness = 0.66;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
  const rgb = hue < 60 ? [chroma, x, 0] : hue < 120 ? [x, chroma, 0]
    : hue < 180 ? [0, chroma, x] : hue < 240 ? [0, x, chroma]
    : hue < 300 ? [x, 0, chroma] : [chroma, 0, x];
  const m = lightness - chroma / 2;
  return "#" + rgb.map(channel => Math.round((channel + m) * 255).toString(16).padStart(2, "0")).join("");
}

function allocateColor(used: Set<string>): string {
  for (let index = 0; index < 3600; index++) {
    const candidate = hueToHex((index * 137.508) % 360);
    if (!used.has(candidate)) return candidate;
  }
  throw new Error("No unused class color is available.");
}

export function nextUniqueClassColor(classes: AnnotationClass[]): string {
  return allocateColor(new Set(classes.map(item => normalizeHex(item.color)).filter((color): color is string => Boolean(color))));
}

/** Preserve valid colors in order and replace missing or duplicate colors. */
export function ensureUniqueClassColors(classes: AnnotationClass[]): AnnotationClass[] {
  const used = new Set<string>();
  return classes.map(item => {
    const normalized = normalizeHex(item.color);
    const color = normalized && !used.has(normalized) ? normalized : allocateColor(used);
    used.add(color);
    return { ...item, color };
  });
}

/** Merge imported classes by ID, retaining existing project definitions and unique colors. */
export function mergeUniqueProjectClasses(existing: AnnotationClass[], incoming: AnnotationClass[]): AnnotationClass[] {
  const merged = new Map(existing.map(item => [item.id, item]));
  incoming.forEach(item => { if (!merged.has(item.id)) merged.set(item.id, item); });
  return ensureUniqueClassColors([...merged.values()]);
}
