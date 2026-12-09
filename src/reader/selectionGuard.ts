/**
 * Keeps a text selection from running away while it's dragged — the same
 * guard pdf.js's own viewer uses (TextLayerBuilder), here for touch as well as
 * the mouse. A PDF's text is loose pieces with gaps between the lines; without
 * this, a finger sliding over a gap stretches the selection to the end of the
 * page, and the page scrolls after it.
 *
 * While a text layer holds the selection it's marked `selecting`, which
 * spreads its endOfContent over the whole layer (see textlayer.css), so a gap
 * lands on that instead of on the page below. On older Chromium the
 * endOfContent is also moved right after the edge being dragged.
 *
 * While a drag that started on text is under way, every page's layer is
 * marked, not only the ones already selected: a sentence running onto the next
 * page is dragged over that page's margin first, and the margin has to land in
 * the next page's text, not on the page picture or the gap (which would end
 * the selection at the start of that page and drop its part).
 */

const layers = new Map<HTMLElement, HTMLElement>()
let listening: AbortController | null = null
/** A drag that started on a page's text is under way. */
let dragging = false

function startDrag() {
  dragging = true
  layers.forEach((_, l) => l.classList.add('selecting'))
  document.documentElement.classList.add('irb-dragsel')
}

/** Watch this text layer (with its endOfContent); returns the undo. */
export function guardSelection(layer: HTMLElement, end: HTMLElement) {
  layers.set(layer, end)
  const ac = new AbortController()
  // The mouse only: touch and pen select with the reader's own selection (ownSelection.ts).
  layer.addEventListener('pointerdown', (e) => e.isPrimary && e.pointerType === 'mouse' && e.button === 0 && startDrag(), { signal: ac.signal })
  if (dragging) layer.classList.add('selecting')
  listen()
  return () => {
    ac.abort()
    layers.delete(layer)
    if (!layers.size) {
      listening?.abort()
      listening = null
    }
  }
}

/**
 * A drag with the mouse that is off the text (a margin, the gap between two
 * lines or two pages): the browser would end the selection on the page itself,
 * at the start of that page, or drop it. Put its end on the nearest text
 * instead: past a line's end, the end of that line; below a page's text, the
 * end of the page; above it, the start.
 */
function stickToText(x: number, y: number) {
  const sel = document.getSelection()
  if (!sel || !sel.anchorNode || !layers.size) return
  const hit = document.elementFromPoint(x, y)
  if (hit?.closest('.textLayer') && hit.tagName === 'SPAN') return
  // The page under the pointer, or the nearest one.
  let layer: HTMLElement | null = null
  let best = Infinity
  for (const l of layers.keys()) {
    const r = l.getBoundingClientRect()
    if (!r.height) continue
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0
    if (d < best) (best = d), (layer = l)
  }
  if (!layer) return
  const spans = [...layer.querySelectorAll<HTMLElement>('span')].filter((s) => s.firstChild?.nodeType === Node.TEXT_NODE && s.textContent)
  if (!spans.length) return
  const boxes = spans.map((s) => s.getBoundingClientRect())
  let at: [Node, number] | null = null
  if (y < Math.min(...boxes.map((b) => b.top))) at = [spans[0].firstChild!, 0]
  else if (y > Math.max(...boxes.map((b) => b.bottom))) {
    const t = spans[spans.length - 1].firstChild!
    at = [t, t.textContent!.length]
  } else {
    // The line nearest the pointer's height, then the piece of it nearest across.
    let k = 0
    let score = Infinity
    boxes.forEach((b, i) => {
      const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0
      const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0
      const s = dy * 1000 + dx
      if (s < score) (score = s), (k = i)
    })
    const b = boxes[k]
    const t = spans[k].firstChild!
    if (x <= b.left) at = [t, 0]
    else if (x >= b.right) at = [t, t.textContent!.length]
    else {
      const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
      const p = doc.caretPositionFromPoint?.(x, b.top + b.height / 2)
      const r = p ? null : document.caretRangeFromPoint?.(x, b.top + b.height / 2)
      const node = p?.offsetNode ?? r?.startContainer
      const off = p?.offset ?? r?.startOffset ?? 0
      at = node === t ? [t, off] : [t, x - b.left < b.right - x ? 0 : t.textContent!.length]
    }
  }
  if (at && (sel.focusNode !== at[0] || sel.focusOffset !== at[1])) {
    try {
      sel.extend(at[0], at[1])
    } catch { /* a node that went away mid-drag */ }
  }
}

function reset(end: HTMLElement, layer: HTMLElement) {
  layer.append(end)
  end.style.width = ''
  end.style.height = ''
  end.style.userSelect = ''
  layer.classList.remove('selecting')
}

function listen() {
  if (listening) return
  listening = new AbortController()
  const { signal } = listening
  let down = false
  const done = () => {
    down = false
    dragging = false
    document.documentElement.classList.remove('irb-dragsel')
    layers.forEach(reset)
  }
  document.addEventListener('pointerdown', () => (down = true), { signal })
  // After the browser has moved the selection for this move, fix its end.
  const mouse = (e: PointerEvent) => dragging && e.isPrimary && e.pointerType !== 'touch'
  document.addEventListener('pointermove', (e) => mouse(e) && setTimeout(() => stickToText(e.clientX, e.clientY)), { signal })
  document.addEventListener(
    'pointerup',
    (e) => {
      if (mouse(e)) stickToText(e.clientX, e.clientY)
      done()
    },
    { signal },
  )
  document.addEventListener('pointercancel', done, { signal })
  window.addEventListener('blur', done, { signal })
  document.addEventListener('keyup', () => !down && layers.forEach(reset), { signal })

  let modern: boolean | undefined
  let prev: Range | null = null
  document.addEventListener(
    'selectionchange',
    () => {
      const sel = document.getSelection()
      if (!sel || sel.rangeCount === 0) {
        layers.forEach(reset)
        return
      }
      const active = new Set<HTMLElement>()
      for (let i = 0; i < sel.rangeCount; i++) {
        const range = sel.getRangeAt(i)
        for (const layer of layers.keys()) if (!active.has(layer) && range.intersectsNode(layer)) active.add(layer)
      }
      for (const [layer, end] of layers) {
        if (active.has(layer) || dragging) layer.classList.add('selecting')
        else reset(end, layer)
      }

      // Firefox and Chromium 148+ keep the selection steady on their own.
      if (modern === undefined) {
        const first = layers.keys().next().value
        modern = !!first && getComputedStyle(first).getPropertyValue('-moz-user-select') === 'none'
        if (!modern) {
          const nav = navigator as Navigator & { userAgentData?: { brands: { brand: string; version: string }[] } }
          const v = nav.userAgentData ? nav.userAgentData.brands.find((b) => b.brand === 'Chromium')?.version : /\bChrome\/(\d+)\b/.exec(navigator.userAgent)?.[1]
          modern = !!v && parseInt(v, 10) >= 148
        }
      }
      if (modern) return

      // Older Chromium: put endOfContent right after the edge being dragged,
      // so a gap can only select up to there.
      const range = sel.getRangeAt(0)
      const startMoving = !!prev && (range.compareBoundaryPoints(Range.END_TO_END, prev) === 0 || range.compareBoundaryPoints(Range.START_TO_END, prev) === 0)
      let anchor: Node | null = startMoving ? range.startContainer : range.endContainer
      if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode
      if (!startMoving && range.endOffset === 0 && anchor) {
        do {
          while (anchor && !anchor.previousSibling) anchor = anchor.parentNode
          anchor = anchor?.previousSibling ?? null
        } while (anchor && !anchor.childNodes.length)
      }
      const el = anchor as HTMLElement | null
      const layer = el?.parentElement?.closest<HTMLElement>('.textLayer')
      const end = layer ? layers.get(layer) : undefined
      if (el && layer && end) {
        end.style.width = layer.style.width
        end.style.height = layer.style.height
        end.style.userSelect = 'text'
        el.parentElement!.insertBefore(end, startMoving ? el : el.nextSibling)
      }
      prev = range.cloneRange()
    },
    { signal },
  )
}
