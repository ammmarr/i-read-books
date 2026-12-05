/**
 * The marker stroke a new highlight is drawn with: each line is swept left to
 * right, one after another, a long line taking longer than a short one, as if
 * a pen went along the text. A highlight that runs over two pages carries on
 * from the first page's last line.
 */

/** How long one line takes, from its width (a share of the page). */
export const lineMs = (w: number) => Math.round(150 + 330 * Math.min(1, Math.max(0, w)))
const GAP = 30

/** Lines in reading order: top to bottom, then left to right. */
export function lineOrder(rects: number[][]) {
  return rects
    .map((_, i) => i)
    .sort((a, b) => {
      const ra = rects[a], rb = rects[b]
      return Math.abs(ra[1] - rb[1]) > Math.min(ra[3], rb[3]) / 2 ? ra[1] - rb[1] : ra[0] - rb[0]
    })
}

/** When each new highlight starts (ms), and when the whole stroke ends. */
export function strokePlan(made: { id: string; page: number; rects: number[][] }[]) {
  const starts = new Map<string, number>()
  let t = 0
  for (const h of [...made].sort((a, b) => a.page - b.page)) {
    starts.set(h.id, t)
    for (const i of lineOrder(h.rects)) t += lineMs(h.rects[i][2]) + GAP
  }
  return { starts, total: t }
}

/** Each line's delay and duration within one highlight that starts at `start`. */
export function lineTimes(rects: number[][], start: number) {
  const out: { delay: number; dur: number }[] = []
  let t = start
  for (const i of lineOrder(rects)) {
    const dur = lineMs(rects[i][2])
    out[i] = { delay: t, dur }
    t += dur + GAP
  }
  return out
}
