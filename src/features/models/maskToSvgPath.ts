export function maskToSvgPath(mask: Uint8Array, width: number, height: number): string {
  if (mask.length !== width * height) return "";
  const stride = width + 1;
  const edges = new Map<number, number[]>();
  const addEdge = (from: number, to: number) => {
    const outgoing = edges.get(from);
    if (outgoing) outgoing.push(to);
    else edges.set(from, [to]);
  };
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      if (y === 0 || !mask[row - width + x]) addEdge(y * stride + x, y * stride + x + 1);
      if (x === width - 1 || !mask[row + x + 1]) addEdge(y * stride + x + 1, (y + 1) * stride + x + 1);
      if (y === height - 1 || !mask[row + width + x]) addEdge((y + 1) * stride + x + 1, (y + 1) * stride + x);
      if (x === 0 || !mask[row + x - 1]) addEdge((y + 1) * stride + x, y * stride + x);
    }
  }
  const coordinate = (id: number) => ({ x: id % stride, y: Math.floor(id / stride) });
  const commands: string[] = [];
  while (edges.size) {
    const first = edges.entries().next().value as [number, number[]] | undefined;
    if (!first) break;
    const start = first[0];
    let current = start;
    const points: number[] = [start];
    let guard = 0;
    do {
      const outgoing = edges.get(current);
      if (!outgoing?.length) break;
      const next = outgoing.pop()!;
      if (!outgoing.length) edges.delete(current);
      current = next;
      points.push(current);
      guard++;
    } while (current !== start && guard <= mask.length * 4);
    if (current !== start || points.length < 5) continue;
    const corners: number[] = [points[0]];
    for (let i = 1; i < points.length - 1; i++) {
      const a = coordinate(points[i - 1]);
      const b = coordinate(points[i]);
      const d = coordinate(points[i + 1]);
      if ((b.x - a.x) * (d.y - b.y) !== (b.y - a.y) * (d.x - b.x)) corners.push(points[i]);
    }
    const startPoint = coordinate(corners[0]);
    commands.push("M" + startPoint.x + " " + startPoint.y + corners.slice(1).map(id => {
      const point = coordinate(id);
      return "L" + point.x + " " + point.y;
    }).join("") + "Z");
  }
  return commands.join("");
};
