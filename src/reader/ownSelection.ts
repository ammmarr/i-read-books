/**
 * Selecting text on a touch screen, done by the reader itself instead of the
 * browser (PDF pages).
 *
 * The browser's own touch selection on a PDF text layer is loose pieces of
 * text with gaps between lines: dragging a handle onto the next line often
 * lands in a gap, and the selection jumps to the end of the page. Here every
 * end is put on the nearest letter, always: on a line, in the gap between two
 * lines (the nearer line), past a line's end (that line's end), above or below
 * a page's text (its start or its end).
 *
 * - Hold a word: it's selected. Keep the finger down and drag to carry on.
 * - Drag either handle to move that end.
 * - Near the top or bottom of the screen, the page scrolls along.
 * - Tap anywhere to let go of it (the reader does that).
 *
 * The selection is a DOM Range this module owns (not the window's), drawn in
 * an overlay; everything that works on "the selection" (highlights, copy,
 * look up, share) asks `getRange()`, which gives this one first, else the
 * browser's (a mouse still selects the usual way).
 */

// ── The selection, as everyone else sees it ─────────────────────────────

let own: Range | null = null
let dragging = false

/** The selection: ours if there is one, else the browser's (if it isn't empty). */
export function getRange(): Range | null {
  if (own && !own.collapsed) return own
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null
  return sel.getRangeAt(0)
}

export const hasSelection = () => !!getRange()
/** A finger is moving an end right now (the toolbar waits). */
export const isDragging = () => dragging

/** Replace the selection (ours if ours is in use, else the browser's). */
export function replaceRange(r: Range) {
  if (own) return setOwn(r)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(r)
}

export function clearSelection() {
  window.getSelection()?.removeAllRanges()
  if (own) setOwn(null)
}

/** Fired on document whenever our selection changes. */
export const OWN_SELECTION_EVENT = 'irb-own-selection'

function setOwn(r: Range | null) {
  own = r && !r.collapsed ? r : null
  // Drawn now, not on the next frame: it keeps up with the finger.
  cancelAnimationFrame(paintRaf)
  paintNow()
  document.dispatchEvent(new CustomEvent(OWN_SELECTION_EVENT, { detail: { dragging } }))
}

// ── Finding the letter under a finger ───────────────────────────────────

interface Pos {
  node: Text
  offset: number
}

const spansOf = (layer: Element) =>
  [...layer.querySelectorAll<HTMLElement>('span')].filter((s) => s.firstChild?.nodeType === Node.TEXT_NODE && s.textContent && !s.closest('.endOfContent'))

/** Where in this span's text `x` falls (between letters), by halving. */
function offsetIn(t: Text, x: number) {
  const r = document.createRange()
  let lo = 0
  let hi = t.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    r.setStart(t, mid)
    r.setEnd(t, mid + 1)
    const b = r.getBoundingClientRect()
    if (x < b.left + b.width / 2) hi = mid
    else lo = mid + 1
  }
  return lo
}

/**
 * The nearest place between two letters to a point: on the page under it (or
 * the nearest page), on the nearest line, at the nearest letter.
 */
function posAt(root: HTMLElement, x: number, y: number): Pos | null {
  let layer: Element | null = null
  let best = Infinity
  for (const l of root.querySelectorAll('.textLayer')) {
    const r = l.getBoundingClientRect()
    if (!r.height) continue
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0
    if (d < best) (best = d), (layer = l)
  }
  if (!layer) return null
  const spans = spansOf(layer)
  if (!spans.length) return null
  const boxes = spans.map((s) => s.getBoundingClientRect())
  const first = spans[0].firstChild as Text
  const last = spans[spans.length - 1].firstChild as Text
  if (y < Math.min(...boxes.map((b) => b.top))) return { node: first, offset: 0 }
  if (y > Math.max(...boxes.map((b) => b.bottom))) return { node: last, offset: last.length }
  // The line nearest the point's height, then the piece of it nearest across.
  let k = 0
  let score = Infinity
  boxes.forEach((b, i) => {
    const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0
    const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0
    const s = dy * 1000 + dx
    if (s < score) (score = s), (k = i)
  })
  const b = boxes[k]
  const t = spans[k].firstChild as Text
  if (x <= b.left) return { node: t, offset: 0 }
  if (x >= b.right) return { node: t, offset: t.length }
  return { node: t, offset: offsetIn(t, x) }
}

const WORD = /[\p{L}\p{N}'’\-]/u

/** The word at a place (or the letter, on a space or a sign). */
function wordAt(p: Pos): [Pos, Pos] {
  const s = p.node.data
  let a = Math.min(p.offset, s.length - 1)
  if (a < 0) return [p, p]
  if (!WORD.test(s[a]) && a > 0 && WORD.test(s[a - 1])) a--
  if (!WORD.test(s[a])) return [{ node: p.node, offset: a }, { node: p.node, offset: a + 1 }]
  let b = a
  while (a > 0 && WORD.test(s[a - 1])) a--
  while (b < s.length && WORD.test(s[b])) b++
  // Hyphens and quotes at the edges aren't the word.
  while (b > a && /['’\-]/.test(s[b - 1])) b--
  while (a < b && /['’\-]/.test(s[a])) a++
  return [{ node: p.node, offset: a }, { node: p.node, offset: b }]
}

const before = (a: Pos, b: Pos) => {
  if (a.node === b.node) return a.offset < b.offset
  return !!(a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING)
}

function rangeOf(a: Pos, b: Pos) {
  const r = document.createRange()
  const [s, e] = before(b, a) ? [b, a] : [a, b]
  r.setStart(s.node, s.offset)
  r.setEnd(e.node, e.offset)
  return r
}

// ── Drawing it ──────────────────────────────────────────────────────────

let overlay: HTMLDivElement | null = null
let marks: HTMLDivElement | null = null
let handles: [HTMLDivElement, HTMLDivElement] | null = null
let paintRaf = 0
let clipTo: HTMLElement | null = null

/** The caret's box at one end: the letter after the start, the letter before the end. */
function caretBox(r: Range, end: boolean): DOMRect | null {
  const c = document.createRange()
  const node = end ? r.endContainer : r.startContainer
  const off = end ? r.endOffset : r.startOffset
  if (node.nodeType === Node.TEXT_NODE) {
    const len = (node as Text).length
    if (end && off > 0) c.setStart(node, off - 1), c.setEnd(node, off)
    else if (!end && off < len) c.setStart(node, off), c.setEnd(node, off + 1)
    else c.setStart(node, off), c.setEnd(node, off)
  } else c.selectNodeContents(node)
  const rs = [...c.getClientRects()].filter((x) => x.height > 0)
  return rs.length ? rs[end ? rs.length - 1 : 0] : null
}

function paint() {
  cancelAnimationFrame(paintRaf)
  paintRaf = requestAnimationFrame(paintNow)
}

function paintNow() {
  if (!overlay || !marks || !handles) return
  if (!own) {
    overlay.style.display = 'none'
    return
  }
  overlay.style.display = ''
  const clip = clipTo?.getBoundingClientRect()
  const rects = [...own.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0 && r.height < 200)
  marks.replaceChildren(
    ...rects.map((r) => {
      const d = document.createElement('div')
      d.style.cssText = `position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;background:rgba(0,112,243,.26);border-radius:2px`
      return d
    }),
  )
  const place = (h: HTMLDivElement, box: DOMRect | null, end: boolean) => {
    const hidden = !box || (clip && (box.bottom < clip.top || box.top > clip.bottom))
    h.style.display = hidden ? 'none' : ''
    if (!box || hidden) return
    const x = end ? box.right : box.left
    h.style.transform = `translate(${x}px, ${box.top}px)`
    ;(h.firstChild as HTMLElement).style.height = `${box.height}px`
  }
  place(handles[0], caretBox(own, false), false)
  place(handles[1], caretBox(own, true), true)
}

function makeOverlay() {
  overlay = document.createElement('div')
  overlay.className = 'irb-own-selection'
  overlay.style.cssText = 'position:fixed;inset:0;z-index:35;pointer-events:none;display:none'
  marks = document.createElement('div')
  marks.style.cssText = 'position:absolute;inset:0'
  const handle = (end: boolean) => {
    const h = document.createElement('div')
    h.setAttribute('role', 'presentation')
    h.dataset.end = end ? '1' : '0'
    h.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none'
    // The caret: a thin bar the line's height, with a knob below to hold.
    const bar = document.createElement('div')
    bar.style.cssText = `position:absolute;left:-1px;top:0;width:2px;background:#0070f3;border-radius:1px`
    const knob = document.createElement('div')
    knob.style.cssText = `position:absolute;left:-22px;top:100%;margin-top:-6px;width:44px;height:44px;pointer-events:auto;touch-action:none;cursor:grab;display:grid;place-items:center`
    const dot = document.createElement('div')
    dot.style.cssText = 'width:16px;height:16px;border-radius:50%;background:#0070f3;box-shadow:0 1px 3px rgba(0,0,0,.35);border:2px solid #fff'
    knob.append(dot)
    bar.append(knob)
    h.append(bar)
    return h
  }
  handles = [handle(false), handle(true)]
  overlay.append(marks, ...handles)
  document.body.append(overlay)
}

// ── Gestures ────────────────────────────────────────────────────────────

const HOLD_MS = 380
const SLOP = 9
const EDGE = 64

/**
 * Lets touch and pen select on the pages inside `root`; the browser's own
 * selection stays for the mouse. Returns the undo.
 */
export function attachOwnSelection(root: HTMLElement, scroller: HTMLElement) {
  if (!overlay) makeOverlay()
  clipTo = scroller
  const ac = new AbortController()
  const { signal } = ac

  // While a finger or pen is on the page, the browser doesn't select or show its menu.
  const touchy = (on: boolean) => root.classList.toggle('irb-touch-select', on)

  let hold: ReturnType<typeof setTimeout> | undefined
  let start: { x: number; y: number } | null = null
  /** Holding a word and dragging on: the word stays in, the far end follows. */
  let base: [Pos, Pos] | null = null
  /** Dragging a handle: the end that stays put. */
  let fixed: Pos | null = null
  /** Where the finger is relative to the end it's moving (so it doesn't cover it). */
  let lift = 0
  let at: { x: number; y: number } | null = null
  let scrollRaf = 0

  const follow = (x: number, y: number) => {
    at = { x, y }
    const p = posAt(root, x, y - lift)
    if (!p) return
    if (base) {
      const [ws, we] = base
      // Back past the word: from there to the word's end. On it: the word. On past it: from its start.
      setOwn(before(p, ws) ? rangeOf(p, we) : before(p, we) ? rangeOf(ws, we) : rangeOf(ws, p))
    } else if (fixed) setOwn(rangeOf(fixed, p))
  }

  // Near the top or bottom of the screen, scroll and keep following.
  const edgeScroll = () => {
    cancelAnimationFrame(scrollRaf)
    if (!dragging || !at) return
    const r = scroller.getBoundingClientRect()
    const v = at.y < r.top + EDGE ? -(r.top + EDGE - at.y) : at.y > r.bottom - EDGE ? at.y - (r.bottom - EDGE) : 0
    if (v) {
      scroller.scrollTop += Math.sign(v) * Math.min(22, 2 + Math.abs(v) / 3)
      follow(at.x, at.y)
    }
    scrollRaf = requestAnimationFrame(edgeScroll)
  }

  const begin = () => {
    dragging = true
    scrollRaf = requestAnimationFrame(edgeScroll)
  }
  const end = () => {
    clearTimeout(hold)
    cancelAnimationFrame(scrollRaf)
    const was = dragging
    dragging = false
    base = null
    fixed = null
    start = null
    at = null
    lift = 0
    if (was) setOwn(own) // tells the reader the drag is over
  }

  // ── Hold a word (touch: touch events; pen: pointer events) ──
  const down = (x: number, y: number, target: EventTarget | null) => {
    end()
    if (!(target instanceof Element) || !target.closest('[data-page]') || target.closest('.pdf-link')) return
    touchy(true)
    start = { x, y }
    hold = setTimeout(() => {
      if (!start) return
      const p = posAt(root, start.x, start.y)
      if (!p) return
      // Not on text (a picture, a margin far from any line): nothing to hold.
      const box = (p.node.parentElement as HTMLElement).getBoundingClientRect()
      if (start.y < box.top - 24 || start.y > box.bottom + 24) return
      window.getSelection()?.removeAllRanges()
      base = wordAt(p)
      begin()
      setOwn(rangeOf(base[0], base[1]))
      navigator.vibrate?.(10)
    }, HOLD_MS)
  }
  const move = (x: number, y: number, e: Event) => {
    if (dragging) {
      if (e.cancelable) e.preventDefault()
      follow(x, y)
    } else if (start && Math.hypot(x - start.x, y - start.y) > SLOP) {
      // A scroll or a swipe, not a hold.
      clearTimeout(hold)
      start = null
    }
  }

  root.addEventListener('touchstart', (e) => e.touches.length === 1 ? down(e.touches[0].clientX, e.touches[0].clientY, e.target) : end(), { passive: true, signal })
  root.addEventListener('touchmove', (e) => e.touches.length === 1 && move(e.touches[0].clientX, e.touches[0].clientY, e), { passive: false, signal })
  root.addEventListener('touchend', end, { signal })
  root.addEventListener('touchcancel', end, { signal })
  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return touchy(false)
    if (e.pointerType === 'pen') down(e.clientX, e.clientY, e.target)
  }, { signal })
  root.addEventListener('pointermove', (e) => e.pointerType === 'pen' && move(e.clientX, e.clientY, e), { signal })
  root.addEventListener('pointerup', (e) => e.pointerType === 'pen' && end(), { signal })
  // No system menu or native selection from a long press.
  root.addEventListener('contextmenu', (e) => root.classList.contains('irb-touch-select') && e.preventDefault(), { signal })

  // ── The handles ──
  for (const h of handles!) {
    const knob = (h.firstChild as HTMLElement).firstChild as HTMLElement
    knob.addEventListener('pointerdown', (e) => {
      if (!own) return
      e.preventDefault()
      e.stopPropagation()
      try {
        knob.setPointerCapture(e.pointerId)
      } catch { /* a pointer that's already gone */ }
      const isEnd = h.dataset.end === '1'
      fixed = isEnd ? { node: own.startContainer as Text, offset: own.startOffset } : { node: own.endContainer as Text, offset: own.endOffset }
      const box = caretBox(own, isEnd)
      lift = box ? e.clientY - (box.top + box.height / 2) : 0
      begin()
    }, { signal })
    knob.addEventListener('pointermove', (e) => {
      if (!dragging || !fixed) return
      e.preventDefault()
      follow(e.clientX, e.clientY)
    }, { signal })
    const up = () => fixed && end()
    knob.addEventListener('pointerup', up, { signal })
    knob.addEventListener('pointercancel', up, { signal })
  }

  // Keep the drawing on the text as the page scrolls or the screen changes.
  scroller.addEventListener('scroll', () => own && paint(), { passive: true, signal })
  window.addEventListener('resize', () => own && paint(), { signal })

  return () => {
    end()
    ac.abort()
    if (own) setOwn(null)
    touchy(false)
    clipTo = null
  }
}
