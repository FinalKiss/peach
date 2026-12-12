/** Half-open intervals [start, end) in epoch milliseconds. */
export interface Interval {
  start: number;
  end: number;
}

export function normalize(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

export function subtract(from: Interval[], remove: Interval[]): Interval[] {
  const cuts = normalize(remove);
  const out: Interval[] = [];
  for (const base of normalize(from)) {
    let pieces: Interval[] = [base];
    for (const c of cuts) {
      if (c.end <= base.start || c.start >= base.end) continue;
      const next: Interval[] = [];
      for (const p of pieces) {
        if (c.end <= p.start || c.start >= p.end) next.push(p);
        else {
          if (c.start > p.start) next.push({ start: p.start, end: c.start });
          if (c.end < p.end) next.push({ start: c.end, end: p.end });
        }
      }
      pieces = next;
    }
    out.push(...pieces);
  }
  return out;
}

export function intersect(a: Interval[], b: Interval[]): Interval[] {
  const x = normalize(a);
  const y = normalize(b);
  const out: Interval[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    const start = Math.max(x[i]!.start, y[j]!.start);
    const end = Math.min(x[i]!.end, y[j]!.end);
    if (end > start) out.push({ start, end });
    if (x[i]!.end < y[j]!.end) i++;
    else j++;
  }
  return out;
}

export function contains(intervals: Interval[], start: number, end: number): boolean {
  return intervals.some((i) => i.start <= start && end <= i.end);
}

export function overlapsAny(intervals: Interval[], start: number, end: number): boolean {
  return intervals.some((i) => i.start < end && start < i.end);
}
