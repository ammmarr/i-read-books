/**
 * Pinch to zoom, the ordinary way: the view gets bigger like a picture does (the
 * text keeps its size and its lines; nothing is laid out again).
 *
 * - Two fingers: zoom in or out around them, and move the view as they move.
 * - Zoomed in, one finger slides the view sideways (up and down scrolls the book as usual).
 * - Pinched back to (about) the normal size, it settles at exactly that.
 *
 * `target` is drawn bigger with a CSS transform; its parent clips it. Book pages
 * in frames (EPUB) pass their documents to `listen` too, so a pinch on the text works.
 */

const MAX = 5

export interface ViewZoom {
  /** Listen to the fingers on this document or element as well. */
  listen(t: Document | HTMLElement): () => void
  /** How much bigger than normal (1: normal). */
  scale(): number
  reset(): void
  detach(): void
}

export function attachViewZoom(target: HTMLElement, onChange?: (z: number) => void): ViewZoom {
  let z = 1
  let tx = 0
  let ty = 0
  const parent = target.parentElement
  if (parent) parent.style.overflow = 'hidden'
  target.style.transformOrigin = '0 0'

  const clampPan = () => {
    const w = target.offsetWidth
    const h = target.offsetHeight
    tx = Math.min(0, Math.max(w - w * z, tx))
    ty = Math.min(0, Math.max(h - h * z, ty))
  }
  const apply = (smooth = false) => {
    target.style.transition = smooth ? 'transform 220ms cubic-bezier(.2,.8,.2,1)' : ''
    target.style.transform = z === 1 ? '' : `translate(${tx}px, ${ty}px) scale(${z})`
    target.style.willChange = z === 1 ? '' : 'transform'
    onChange?.(z)
  }

  /** A touch's place on the screen (a touch in a book page's frame is in the frame's own, unzoomed, units). */
  const screenOf = (doc: Document, t: { clientX: number; clientY: number }): [number, number] => {
    const frame = doc.defaultView?.frameElement as HTMLElement | null | undefined
    if (!frame) return [t.clientX, t.clientY]
    const r = frame.getBoundingClientRect()
    const s = frame.offsetWidth ? r.width / frame.offsetWidth : 1
    return [r.left + t.clientX * s, r.top + t.clientY * s]
  }
  /** How many screen pixels one of this document's pixels is (a book page's frame is drawn zoomed). */
  const unitOf = (doc: Document) => {
    const frame = doc.defaultView?.frameElement as HTMLElement | null | undefined
    return frame?.offsetWidth ? frame.getBoundingClientRect().width / frame.offsetWidth : 1
  }

  /** Zoom by `factor` around a point on the screen (the pointer): that spot stays under it. */
  const zoomAt = (factor: number, x: number, y: number) => {
    const pr = parent?.getBoundingClientRect()
    const mx = x - (pr?.left ?? 0)
    const my = y - (pr?.top ?? 0)
    const cx = (mx - tx) / z
    const cy = (my - ty) / z
    z = Math.max(1, Math.min(MAX, z * factor))
    if (z < 1.02) z = 1
    tx = z === 1 ? 0 : mx - cx * z
    ty = z === 1 ? 0 : my - cy * z
    clampPan()
    apply()
  }

  let pinch: { d0: number; z0: number; cx: number; cy: number } | null = null
  let slide: { x: number } | null = null

  const listen = (t: Document | HTMLElement) => {
    // (A book page's document is from its frame's window: `instanceof Document` would say no.)
    const doc = t.nodeType === Node.DOCUMENT_NODE ? (t as Document) : (t.ownerDocument as Document)
    const pts = (e: TouchEvent) => [screenOf(doc, e.touches[0]), screenOf(doc, e.touches[1])]
    const ac = new AbortController()
    const { signal } = ac

    const start = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const [a, b] = pts(e)
        const pr = parent?.getBoundingClientRect()
        const mx = (a[0] + b[0]) / 2 - (pr?.left ?? 0)
        const my = (a[1] + b[1]) / 2 - (pr?.top ?? 0)
        // The spot under the fingers, in the unzoomed view: it stays under them.
        pinch = { d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z0: z, cx: (mx - tx) / z, cy: (my - ty) / z }
        slide = null
      } else if (e.touches.length === 1 && z > 1) slide = { x: screenOf(doc, e.touches[0])[0] }
    }
    const move = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        if (e.cancelable) e.preventDefault()
        const [a, b] = pts(e)
        const pr = parent?.getBoundingClientRect()
        const mx = (a[0] + b[0]) / 2 - (pr?.left ?? 0)
        const my = (a[1] + b[1]) / 2 - (pr?.top ?? 0)
        // A little below normal while the fingers are down, so it gives; it settles back on lifting.
        z = Math.max(0.85, Math.min(MAX, (pinch.z0 * Math.hypot(a[0] - b[0], a[1] - b[1])) / pinch.d0))
        tx = mx - pinch.cx * z
        ty = my - pinch.cy * z
        if (z >= 1) clampPan()
        apply()
      } else if (slide && e.touches.length === 1 && z > 1) {
        // Selecting text: the finger is moving the selection, not the view.
        const sel = doc.getSelection()
        if (sel && !sel.isCollapsed) return
        const x = screenOf(doc, e.touches[0])[0]
        tx += x - slide.x
        slide.x = x
        clampPan()
        apply()
      }
    }
    const end = (e: TouchEvent) => {
      if (pinch && e.touches.length < 2) {
        pinch = null
        if (z < 1.04) {
          z = 1
          tx = ty = 0
        } else clampPan()
        apply(true)
      }
      if (e.touches.length === 1 && z > 1) slide = { x: screenOf(doc, e.touches[0])[0] }
      else if (!e.touches.length) slide = null
    }
    // A laptop: a trackpad pinch arrives as Ctrl + wheel (so does Ctrl + a mouse wheel). Zoomed in,
    // swiping sideways (or Shift + wheel) moves the view sideways; up and down scrolls the book.
    const wheel = (e: WheelEvent) => {
      const u = unitOf(doc)
      const line = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const [x, y] = screenOf(doc, e)
        zoomAt(Math.exp((-e.deltaY * line) / 120), x, y)
        return
      }
      if (z === 1) return
      const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * line * u
      if (!dx) return
      e.preventDefault()
      tx -= dx
      clampPan()
      apply()
    }
    // Safari on a Mac sends its own pinch events instead.
    let g0 = 1
    const gStart = (e: Event) => {
      e.preventDefault()
      g0 = 1
    }
    const gChange = (e: Event) => {
      e.preventDefault()
      const ge = e as Event & { scale: number; clientX: number; clientY: number }
      const [x, y] = screenOf(doc, ge)
      zoomAt(ge.scale / g0, x, y)
      g0 = ge.scale
    }
    t.addEventListener('wheel', wheel as EventListener, { passive: false, signal })
    t.addEventListener('gesturestart', gStart, { signal })
    t.addEventListener('gesturechange', gChange, { signal })
    t.addEventListener('touchstart', start as EventListener, { passive: true, signal })
    t.addEventListener('touchmove', move as EventListener, { passive: false, signal })
    t.addEventListener('touchend', end as EventListener, { passive: true, signal })
    t.addEventListener('touchcancel', end as EventListener, { passive: true, signal })
    return () => ac.abort()
  }

  const own = listen(target)
  const onResize = () => {
    if (z === 1) return
    clampPan()
    apply()
  }
  window.addEventListener('resize', onResize)

  return {
    listen,
    scale: () => z,
    reset() {
      z = 1
      tx = ty = 0
      apply(true)
    },
    detach() {
      own()
      window.removeEventListener('resize', onResize)
      target.style.transform = target.style.transition = target.style.willChange = target.style.transformOrigin = ''
    },
  }
}
