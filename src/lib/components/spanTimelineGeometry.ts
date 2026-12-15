/** Keep same-day marks visible without changing the dates they represent. */
export function visibleSegment(left: number, right: number, railWidth: number) {
  const width = Math.max(railWidth, 1);
  if (right - left < 3) {
    const center = (left + right) / 2;
    left = Math.max(0, Math.min(width - 3, center - 1.5));
    right = left + 3;
  }
  return { left: (left / width) * 100, width: ((right - left) / width) * 100, leftPx: left, widthPx: right - left };
}

/** Separate coincident slider grips; keep slider values on actual dates. */
export function distinctHandlePositions(start: number, end: number, railWidth: number) {
  const minGap = 14;
  if (end - start >= minGap || railWidth < minGap) return { start, end };
  const separatedEnd = Math.min(railWidth, Math.max(minGap, (start + end + minGap) / 2));
  return { start: separatedEnd - minGap, end: separatedEnd };
}

/** Marks closer than `minGap` pixels, chained along the rail, drawn and
    labelled as one: otherwise the one on top hides the other from both the
    eye and the finger. Each cluster carries its marks in rail order and the
    pixels its first and last stand at. */
export function clusterMarks<T>(marks: readonly T[], xOf: (mark: T) => number, minGap: number) {
  const out: { items: T[]; from: number; to: number }[] = [];
  for (const mark of [...marks].sort((a, b) => xOf(a) - xOf(b))) {
    const x = xOf(mark);
    const last = out.at(-1);
    if (last && x - last.to < minGap) {
      last.items.push(mark);
      last.to = x;
    } else out.push({ items: [mark], from: x, to: x });
  }
  return out;
}
