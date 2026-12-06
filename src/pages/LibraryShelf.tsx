import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowRight, ChevronDown, ChevronsRight, Flame, NotebookPen, Plus, Undo2, X as XIcon } from 'lucide-react'
import { db, type Book, type BookStatus, type Session, type WebRead } from '../db/db'
import { bookProgress, reorderQueue } from '../db/books'
import { readCount, unreadAhead } from '../lib/pages'
import { continueFrom } from '../lib/openBook'
import { BookCover } from '../components/BookCover'
import { hash, paperFor } from '../lib/covers'
import { Button } from '../components/ui/Button'
import { Sheet } from '../components/ui/Sheet'
import { Menu } from '../components/ui/Menu'
import { OTHER, guessCategory, hueOf, setBookCategory, useCategories } from '../lib/categories'
import { dailyGoal, useSettings } from '../lib/settings'
import { webSessions, webToday } from '../lib/web'
import { addDays, bookStats, dailyTotals, dayKey, daysTaken, finishGuess, startOfDay, streaks, summarize, todaySeconds } from '../lib/stats'
import { formatDuration, formatDurationLong, pluralize, relativeTime } from '../lib/format'
import { useIsMobile } from '../lib/hooks'

/**
 * The Library's top (the book you're reading, today against your goal) and its
 * shelf: every book as a spine — thicker for more pages, in its cover's colour —
 * on shelves that fill the width. Click a spine and it comes out: its details
 * open in a drawer under that shelf.
 */

const shortDate = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

/** A row of ticks, lit up to `value` (0–1): how far along, as on the Insights page. */
function Ticks({ value, n, height = 14 }: { value: number; n: number; height?: number }) {
  const lit = Math.round(Math.min(1, Math.max(0, value)) * n)
  return (
    <div className="flex gap-[2px]" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={`flex-1 rounded-[1px] ${i < lit ? 'ir-lit bg-ink' : 'bg-hairline'}`} style={{ height, '--i': i } as CSSProperties} />
      ))}
    </div>
  )
}

function Stat({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="min-w-0 pt-3 pr-3 [&+&]:border-l [&+&]:border-hairline [&+&]:pl-3 sm:pr-4 sm:[&+&]:pl-4" title={title}>
      <div className="text-body-sm text-mute">{label}</div>
      <div className="mt-0.5 truncate text-[16px] font-medium text-ink sm:text-[17px]">{value}</div>
    </div>
  )
}

// ── The book you're reading ─────────────────────────────────────────────

export function ContinueCard({ book, sessions }: { book: Book; sessions: Session[] }) {
  const navigate = useNavigate()
  const mobile = useIsMobile()
  const progress = bookProgress(book)
  const left = Math.max(0, book.pageCount - readCount(book))
  const guess = finishGuess(book, sessions)
  const unread = unreadAhead(book)
  const ends = guess.date == null ? null : guess.days === 0 ? 'Today' : shortDate(guess.date)
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className="relative flex gap-5 overflow-hidden rounded-md border border-hairline bg-canvas-elevated p-4 sm:gap-6 sm:p-6"
    >
      {/* the cover's own colour, whispered into the card */}
      <div className="pointer-events-none absolute -left-16 -top-16 size-64 rounded-full opacity-[0.14] blur-3xl dark:opacity-[0.12]" style={{ background: book.tint }} />
      <motion.button
        whileHover={{ rotate: -1.5, y: -3 }}
        whileTap={{ scale: 0.97 }}
        onClick={() => navigate(`/read/${book.id}`)}
        className="relative w-[84px] shrink-0 self-start rounded-[4px] shadow-cover-lift sm:w-[118px]"
        aria-label={`Resume ${book.title}`}
      >
        <BookCover book={book} />
      </motion.button>
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div className="truncate text-mono-eyebrow text-mute">
          Continue reading{book.lastOpenedAt ? ` · last read ${relativeTime(book.lastOpenedAt)}` : ''}
        </div>
        <h2 className="mt-2 line-clamp-2 text-[22px] font-semibold leading-tight tracking-[-0.6px] text-ink sm:text-[28px] sm:tracking-[-0.8px]">{book.title}</h2>
        {book.author && <p className="mt-0.5 truncate text-body-md text-body">{book.author}</p>}
        <div className="mt-4 grid grid-cols-3 border-t border-hairline">
          <Stat label="Progress" value={`${Math.round(progress * 100)}%`} />
          <Stat label="Left" value={pluralize(left, 'page')} />
          <Stat label="Ends" value={ends ?? '—'} title={ends ? undefined : 'Read a little more to see a date'} />
        </div>
        <div className="mt-4">
          <Ticks value={progress} n={mobile ? 32 : 60} height={mobile ? 10 : 14} />
        </div>
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
          <Button onClick={() => navigate(`/read/${book.id}`)} size="md">
            Continue · p. {book.currentPage + 1} <ArrowRight className="size-4" />
          </Button>
          {unread != null && unread !== book.currentPage && (
            <Button variant="outline" size="md" onClick={() => continueFrom(navigate, book.id, unread)} title="The first page you haven’t read yet">
              <ChevronsRight className="size-4" /> From p. {unread + 1}
            </Button>
          )}
          <Button variant="ghost" onClick={() => navigate(`/book/${book.id}`)} className="hidden sm:inline-flex">
            <NotebookPen className="size-4" /> Notes & highlights
          </Button>
        </div>
      </div>
    </motion.div>
  )
}

// ── Today ───────────────────────────────────────────────────────────────

const GAUGE_TICKS = 44

/** Today against your daily goal as a ring of ticks: books bright, the web grey, the rest unlit. */
export function TodayGauge({ sessions, reads }: { sessions: Session[]; reads: WebRead[] }) {
  const goalMin = dailyGoal(useSettings())
  const goal = goalMin * 60
  const books = todaySeconds(sessions)
  const total = books + webToday(reads)
  const met = goal > 0 && total >= goal
  const litAll = goal ? Math.round(Math.min(1, total / goal) * GAUGE_TICKS) : 0
  const litBooks = goal ? Math.min(litAll, Math.round(Math.min(1, books / goal) * GAUGE_TICKS)) : 0
  const mins = Math.floor(total / 60)
  return (
    <div className="relative size-[176px] shrink-0" role="img" aria-label={`Today: ${mins} of ${goalMin} minutes`}>
      {Array.from({ length: GAUGE_TICKS }, (_, i) => (
        <i
          key={i}
          className={`absolute left-1/2 top-1/2 rounded-[2px] ${i < litBooks ? 'ir-lit bg-ink' : i < litAll ? 'ir-lit bg-mute' : 'bg-hairline'}`}
          style={{ width: 4, height: 18, marginLeft: -2, transformOrigin: '50% 0', transform: `rotate(${-135 + (270 * i) / (GAUGE_TICKS - 1)}deg) translateY(-82px)`, '--i': i } as CSSProperties}
        />
      ))}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-body-sm text-mute">Today</span>
        <span className="text-[22px] font-medium tracking-[-0.5px] text-ink">
          {mins}
          <span className="text-[13px] font-normal text-mute"> / {goalMin} min</span>
        </span>
        <span className={`text-body-sm ${met ? 'text-success' : 'text-faint'}`}>{met ? 'Goal reached' : total > 0 ? `${Math.max(1, Math.ceil((goal - total) / 60))} min to go` : 'Not started yet'}</span>
      </div>
    </div>
  )
}

/** Today against your daily goal (the gauge), your streak, and this week. */
export function TodayCard({ sessions, reads }: { sessions: Session[]; reads: WebRead[] }) {
  const goal = dailyGoal(useSettings()) * 60
  const daily = dailyTotals([...sessions, ...webSessions(reads)])
  const s = streaks(daily)
  const today = startOfDay(Date.now())
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(today, i - 6)
    return { d, secs: daily.get(dayKey(d))?.seconds ?? 0, today: i === 6 }
  })
  const top = Math.max(goal, ...week.map((w) => w.secs), 1)
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}>
      <Link to="/stats" className="flex h-full flex-col items-center rounded-md border border-hairline bg-canvas-elevated px-5 pb-4 pt-3 transition-colors hover:border-faint/40">
        <TodayGauge sessions={sessions} reads={reads} />
        <p className="-mt-1 flex items-center gap-1.5 text-body-sm text-ink">
          <Flame className={`size-3.5 ${s.readToday ? 'text-warning' : 'text-faint'}`} />
          {s.current > 0 ? `${s.current}-day streak` : 'Start a streak today'}
          {s.longest > s.current && <span className="text-mute"> · best {s.longest}</span>}
        </p>
        <div className="mt-3 w-full">
          <div className="flex h-11 items-end gap-[3px]" aria-hidden="true">
            {week.map((w) => (
              <i
                key={w.d}
                className={`flex-1 rounded-t-[2px] ${w.today ? 'bg-ink' : goal && w.secs >= goal ? 'bg-mute' : 'bg-hairline'}`}
                style={{ height: `${Math.max(6, (w.secs / top) * 100)}%` }}
              />
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[10.5px] text-faint">
            {week.map((w) => (
              <span key={w.d} className="flex-1 text-center">{new Date(w.d).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
            ))}
          </div>
        </div>
      </Link>
    </motion.div>
  )
}

// ── The shelf ───────────────────────────────────────────────────────────

export type Arrange = 'shelf' | 'colour' | 'category'
export type ShelfFilter = 'all' | BookStatus

function rgbOf(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/**
 * A spine's colour: its cover's, unless the cover is near-white (most PDFs) —
 * then the cloth colour its typeset cover gets, so spine and cover match.
 */
function spineColour(b: Book) {
  let rgb = rgbOf(b.tint ?? '')
  if (rgb) {
    const mx = Math.max(...rgb), mn = Math.min(...rgb), l = (mx + mn) / 2
    if (l > 0.82 && mx - mn < 0.1) rgb = null
  }
  const bg = rgb ? b.tint! : paperFor(b.title).bg
  const [r, g, bl] = rgbOf(bg)!
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * bl
  const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl), d = mx - mn
  // Hue for arranging by colour; greys and creams after the colours, dark to light.
  let hue = 400 + ((mx + mn) / 2) * 100
  if (d >= 0.06) {
    const h = mx === r ? ((g - bl) / d) % 6 : mx === g ? (bl - r) / d + 2 : (r - g) / d + 4
    hue = (h * 60 + 360) % 360
  }
  return { bg, ink: lum > 0.55 ? '#1d1d1d' : '#ececec', hue }
}

interface Spine {
  book: Book
  w: number
  h: number
  bg: string
  ink: string
  hue: number
}
type Slot = { kind: 'book'; spine: Spine } | { kind: 'gap' }
interface Row {
  label?: string
  /** A category's colour, beside its label. */
  hue?: string
  note?: string
  slots: Slot[]
}

const SLOT_GAP = 3
const GROUP_GAP = 18

function spineOf(b: Book): Spine {
  const c = spineColour(b)
  return { book: b, w: Math.round(Math.min(58, Math.max(20, 22 + b.pageCount / 22))), h: 150 + (hash(b.id + 'h') % 49), ...c }
}

/** Fill shelves left to right; a group starts its own shelf with its label. */
function fill(groups: { label: string; note: string; hue?: string; slots: Slot[] }[], width: number): Row[] {
  const rows: Row[] = []
  const room = Math.max(120, width - 24)
  for (const g of groups) {
    let row: Row = { label: g.label, note: g.note, hue: g.hue, slots: [] }
    let used = 0
    for (const s of g.slots) {
      const w = s.kind === 'gap' ? GROUP_GAP : s.spine.w + SLOT_GAP
      if (used + w > room && row.slots.length) {
        rows.push(row)
        row = { slots: [] }
        used = 0
        if (s.kind === 'gap') continue
      }
      row.slots.push(s)
      used += w
    }
    if (row.slots.length) rows.push(row)
  }
  return rows
}

export function Shelf({ books, sessions, filter, query, arrange, selected, onSelect }: {
  books: Book[]
  sessions: Session[]
  filter: ShelfFilter
  query: string
  arrange: Arrange
  selected: string | null
  onSelect: (id: string | null) => void
}) {
  const mobile = useIsMobile()
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [sheet, setSheet] = useState(false)
  const cats = useCategories(books)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const spines = useMemo(() => books.map(spineOf), [books])
  const rows = useMemo(() => {
    if (!width) return []
    const by = (s: BookStatus) => spines.filter((x) => x.book.status === s)
    if (arrange === 'colour') {
      return fill([{ label: 'By colour', note: 'every book, by its spine', slots: [...spines].sort((a, b) => a.hue - b.hue).map((spine) => ({ kind: 'book' as const, spine })) }], width)
    }
    const slots = (xs: Spine[]): Slot[] => xs.map((spine) => ({ kind: 'book', spine }))
    if (arrange === 'category') {
      // One shelf per category: what you're reading first, then up next, then finished.
      const rank: Record<BookStatus, number> = { reading: 0, queued: 1, finished: 2, none: 3 }
      return fill(
        cats.list.map((c) => {
          const xs = spines
            .filter((x) => cats.of.get(x.book.id) === c.name)
            .sort((a, b) => rank[a.book.status] - rank[b.book.status] || (b.book.lastOpenedAt ?? 0) - (a.book.lastOpenedAt ?? 0) || a.book.queueOrder - b.book.queueOrder)
          const done = xs.filter((x) => x.book.status === 'finished').length
          return { label: c.name, hue: c.hue, note: [pluralize(xs.length, 'book'), done && `${done} finished`].filter(Boolean).join(' · '), slots: slots(xs) }
        }),
        width,
      )
    }
    const reading = by('reading').sort((a, b) => (b.book.lastOpenedAt ?? 0) - (a.book.lastOpenedAt ?? 0))
    const queued = by('queued').sort((a, b) => a.book.queueOrder - b.book.queueOrder)
    const finished = by('finished').sort((a, b) => (b.book.finishedAt ?? 0) - (a.book.finishedAt ?? 0))
    const rest = by('none').sort((a, b) => b.book.addedAt - a.book.addedAt)
    const year = new Date().getFullYear()
    const thisYear = finished.filter((x) => x.book.finishedAt && new Date(x.book.finishedAt).getFullYear() === year).length
    const groups = []
    if (reading.length || queued.length) {
      groups.push({
        label: reading.length && queued.length ? 'Reading, then up next' : reading.length ? 'Reading' : 'Up next',
        note: [reading.length && `${reading.length} reading`, queued.length && `${queued.length} up next, in order`].filter(Boolean).join(' · '),
        slots: [...slots(reading), ...(reading.length && queued.length ? [{ kind: 'gap' } as Slot] : []), ...slots(queued)],
      })
    }
    if (finished.length) groups.push({ label: 'Finished', note: `${pluralize(finished.length, 'book')}${thisYear ? ` · ${thisYear} this year` : ''}`, slots: slots(finished) })
    if (rest.length) groups.push({ label: 'Also on your shelf', note: pluralize(rest.length, 'book'), slots: slots(rest) })
    return fill(groups, width)
  }, [spines, arrange, width, cats])

  const q = query.trim().toLowerCase()
  const dim = (b: Book) => (filter !== 'all' && b.status !== filter) || (!!q && !b.title.toLowerCase().includes(q) && !b.author.toLowerCase().includes(q))
  const queuePlace = (b: Book) => books.filter((x) => x.status === 'queued').sort((x, y) => x.queueOrder - y.queueOrder).findIndex((x) => x.id === b.id) + 1
  const pick = (id: string) => {
    // Click the book that's out again and it goes back.
    if (id === selected && !mobile) return onSelect(null)
    onSelect(id)
    if (mobile) setSheet(true)
  }
  const current = books.find((b) => b.id === selected) ?? null
  const none = q && books.every(dim)
  // The drawer opens under the shelf the book came from.
  const openRow = current ? rows.findIndex((r) => r.slots.some((s) => s.kind === 'book' && s.spine.book.id === current.id)) : -1

  useEffect(() => {
    if (!current || mobile) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onSelect(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [current, mobile, onSelect])

  return (
    <div ref={ref} className="mt-2 min-w-0">
      {rows.map((row, ri) => (
        <div key={ri}>
          {row.label ? (
            <div className="mx-0.5 mb-2 mt-5 flex items-baseline justify-between gap-3 text-body-sm">
              <span className="inline-flex items-center gap-2 text-ink">
                {row.hue && <span className="size-2 rounded-full" style={{ background: row.hue }} />}
                {row.label}
              </span>
              <span className="truncate text-faint">{row.note}</span>
            </div>
          ) : (
            <div className="h-6" />
          )}
          {/* room above the tallest spine for it to lift out without touching the label */}
          <div className="flex min-h-[226px] items-end gap-[3px] rounded-b-[3px] border-b-[7px] border-hairline px-3 shadow-[0_12px_20px_-14px_rgba(0,0,0,0.55)]">
            {row.slots.map((slot, si) =>
              slot.kind === 'gap' ? (
                <div key={`g${si}`} className="shrink-0" style={{ width: GROUP_GAP }} />
              ) : (
                <SpineButton
                  key={slot.spine.book.id}
                  order={si}
                  spine={slot.spine}
                  selected={slot.spine.book.id === selected}
                  dim={dim(slot.spine.book)}
                  queue={arrange === 'shelf' && slot.spine.book.status === 'queued' ? queuePlace(slot.spine.book) : 0}
                  onPick={pick}
                />
              ),
            )}
          </div>
          {!mobile && (
            <AnimatePresence initial={false}>
              {ri === openRow && current && (
                <motion.div
                  key="drawer"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 36 }}
                  className="overflow-hidden"
                >
                  <BookDrawer key={current.id} book={current} books={books} sessions={sessions} cats={cats} onClose={() => onSelect(null)} />
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>
      ))}
      <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-body-sm text-mute">
        {none ? <span className="text-ink">No books match “{query.trim()}”.</span> : <span>Click a book to take it out.</span>}
        <span>Thicker means more pages.</span>
      </p>
      {current && mobile && (
        <Sheet open={sheet} onClose={() => setSheet(false)}>
          <SpineDetail book={current} books={books} sessions={sessions} cats={cats} />
        </Sheet>
      )}
    </div>
  )
}

function SpineButton({ spine, selected, dim, queue, onPick, order = 0 }: { spine: Spine; selected: boolean; dim: boolean; queue: number; onPick: (id: string) => void; order?: number }) {
  const b = spine.book
  const progress = bookProgress(b)
  const style: CSSProperties = {
    width: spine.w,
    height: spine.h,
    background: spine.bg,
    color: spine.ink,
    opacity: dim ? 0.18 : 1,
    boxShadow: `${selected ? '0 0 0 1.5px var(--color-ink), ' : ''}inset -2px 0 0 rgba(0,0,0,.28), inset 2px 0 0 rgba(255,255,255,.07)`,
    // On your list without a PDF yet: a dashed edge.
    ...(b.pageCount === 0 ? { outline: '1px dashed currentColor', outlineOffset: -4 } : {}),
    ['--i' as string]: order,
  }
  return (
    <button
      type="button"
      onClick={() => onPick(b.id)}
      aria-label={`${b.title}${b.author ? `, ${b.author}` : ''}${b.status === 'reading' ? `, ${Math.round(progress * 100)}% read` : b.status === 'queued' ? `, up next ${queue || ''}` : b.status === 'finished' ? ', finished' : ''}`}
      aria-pressed={selected}
      aria-expanded={selected}
      title={`${b.title}${b.author ? ` — ${b.author}` : ''}`}
      className={`ir-spine relative shrink-0 rounded-t-[2px] rounded-b-[1px] outline-none transition-[transform,opacity,box-shadow] duration-200 ease-[cubic-bezier(.2,0,0,1)] focus-visible:-translate-y-2 ${selected ? '-translate-y-4' : 'hover:-translate-y-2'}`}
      style={style}
    >
      <span className="absolute inset-x-0 top-2 h-[2px] bg-current opacity-20" />
      <span className="absolute inset-x-0 bottom-5 h-[2px] bg-current opacity-20" />
      <span className="absolute left-1/2 top-4 max-h-[calc(100%-46px)] -translate-x-1/2 overflow-hidden whitespace-nowrap text-[10.5px] font-semibold [writing-mode:vertical-rl]">{b.title}</span>
      {b.status === 'reading' && progress > 0 && (
        <span className="absolute inset-x-[3px] bottom-[7px] h-[3px] overflow-hidden rounded-[2px] bg-black/30">
          <i className="block h-full bg-current" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      )}
      {queue > 0 && <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 font-mono text-[9.5px] font-semibold leading-none opacity-80">{queue}</span>}
    </button>
  )
}

type Cats = ReturnType<typeof useCategories>

/** What the book you took out shows: where you are, the next step, its category. */
function useBookFacts(book: Book, books: Book[], sessions: Session[]) {
  const navigate = useNavigate()
  const highlights = useLiveQuery(() => db.highlights.where('bookId').equals(book.id).count(), [book.id]) ?? 0
  const progress = bookProgress(book)
  const queued = books.filter((x) => x.status === 'queued').sort((x, y) => x.queueOrder - y.queueOrder)
  const place = queued.findIndex((x) => x.id === book.id) + 1
  const overall = summarize(sessions, 0, Infinity).pagesPerHour
  const stats = bookStats(book, sessions, overall)
  const guess = finishGuess(book, sessions)
  const spent = sessions.filter((s) => s.bookId === book.id).reduce((a, s) => a + s.seconds, 0)
  const noFile = book.pageCount === 0
  const started = book.status !== 'finished' && progress > 0
  const status = noFile ? 'No PDF yet' : book.status === 'reading' ? 'Reading' : book.status === 'queued' ? `Up next · ${place}` : book.status === 'finished' ? 'Finished' : started ? 'Started' : 'On your shelf'

  const facts: [string, string][] = []
  if (noFile) facts.push(['On your list since', new Date(book.addedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })])
  else if (book.status === 'finished') {
    if (book.finishedAt) facts.push(['Finished', new Date(book.finishedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })])
    const took = daysTaken(book, sessions)
    if (took) facts.push(['Took', pluralize(took, 'day')])
    facts.push(['Pages', String(book.pageCount)])
    if (spent) facts.push(['Time spent', formatDuration(spent, { short: true })])
    facts.push(['Highlights', String(highlights)])
  } else if (book.status === 'queued' && !started) {
    facts.push(['Place in the queue', String(place)], ['Pages', String(book.pageCount)])
    if (stats.remainingSeconds) facts.push(['About', `${formatDurationLong(stats.remainingSeconds)} at your pace`])
  } else {
    facts.push(['Pages', `${readCount(book)} of ${book.pageCount}`])
    if (guess.secondsPerDay >= 60) facts.push(['Pace', `${Math.round(guess.secondsPerDay / 60)} min a day`])
    facts.push(['Ends', guess.date == null ? '—' : guess.days === 0 ? 'Today' : shortDate(guess.date)])
    if (spent) facts.push(['Time spent', formatDuration(spent, { short: true })])
    facts.push(['Highlights', String(highlights)])
  }

  const open = () => navigate(noFile ? `/book/${book.id}` : `/read/${book.id}`)
  const cta = noFile ? 'Add the PDF' : book.status === 'finished' ? 'Open again' : started ? `Continue · p. ${book.currentPage + 1}` : 'Start reading'
  const second =
    book.status === 'queued' && place > 1
      ? { label: 'Move to the front', icon: null, run: () => void reorderQueue([book.id, ...queued.filter((x) => x.id !== book.id).map((x) => x.id)]) }
      : !noFile
        ? { label: highlights ? `Notes & highlights · ${highlights}` : 'Details', icon: <NotebookPen className="size-4" />, run: () => navigate(`/book/${book.id}`) }
        : null
  return { status, facts, progress, started, open, cta, second }
}

/** Which category a book is in, and a way to move it. */
function CategoryPicker({ book, cats }: { book: Book; cats: Cats }) {
  const current = cats.of.get(book.id) ?? OTHER
  const guessed = guessCategory(book)
  const mine = !!cats.picked[book.id]
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  if (naming) {
    const done = () => {
      if (name.trim()) setBookCategory(book.id, name)
      setNaming(false)
      setName('')
    }
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault()
          done()
        }}
        className="flex items-center gap-1.5"
      >
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setNaming(false))}
          onBlur={done}
          maxLength={40}
          placeholder="New category"
          aria-label="New category name"
          className="h-8 w-44 rounded-full border border-hairline bg-transparent px-3 text-body-sm text-ink outline-none placeholder:text-faint focus:border-ink"
        />
      </form>
    )
  }
  return (
    <Menu
      label="Category"
      align="start"
      items={[
        ...cats.choices.map((c) => ({
          label: (
            <span className="inline-flex items-center gap-2">
              <span className="size-2 rounded-full" style={{ background: hueOf(c) }} />
              {c}
            </span>
          ),
          checked: c === current,
          onSelect: () => setBookCategory(book.id, c === guessed ? null : c),
        })),
        { separator: true, label: '' },
        { label: 'New category…', icon: <Plus className="size-4" />, onSelect: () => setNaming(true) },
        ...(mine && current !== guessed ? [{ label: `Back to the guess: ${guessed}`, icon: <Undo2 className="size-4" />, onSelect: () => setBookCategory(book.id, null) }] : []),
      ]}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          title="Change the category"
          className="inline-flex h-8 max-w-full items-center gap-2 rounded-full border border-hairline px-3 text-body-sm text-body transition-colors hover:bg-hairline-soft hover:text-ink"
        >
          <span className="size-2 shrink-0 rounded-full" style={{ background: hueOf(current) }} />
          <span className="truncate">{current}</span>
          <ChevronDown className="size-3.5 shrink-0 text-mute" />
        </button>
      )}
    />
  )
}

/**
 * The book you took out, opened under its shelf: the cover and where you are on
 * the left, the numbers across the middle, the next step on the right.
 */
function BookDrawer({ book, books, sessions, cats, onClose }: { book: Book; books: Book[]; sessions: Session[]; cats: Cats; onClose: () => void }) {
  const f = useBookFacts(book, books, sessions)
  return (
    <div className="relative mx-1 mt-3 mb-1 rounded-md border border-hairline bg-canvas-elevated p-4 sm:p-5">
      <button type="button" onClick={onClose} aria-label="Put the book back" title="Put it back (Esc)" className="absolute right-2.5 top-2.5 grid size-8 place-items-center rounded-full text-mute hover:bg-hairline-soft hover:text-ink">
        <XIcon className="size-4" />
      </button>
      <div className="grid items-center gap-x-6 gap-y-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_auto]">
        <div className="flex min-w-0 items-center gap-4">
          <motion.div initial={{ y: 10, rotate: -3, opacity: 0 }} animate={{ y: 0, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 22 }} className="w-[62px] shrink-0 rounded-[3px] shadow-cover">
            <BookCover book={book} rounded="rounded-[3px]" />
          </motion.div>
          <div className="min-w-0">
            <div className="text-mono-eyebrow text-mute">{f.status}</div>
            <div className="mt-1 line-clamp-2 text-[17px] font-semibold leading-tight tracking-[-0.3px] text-ink">{book.title}</div>
            {book.author && <div className="mt-0.5 truncate text-body-sm text-mute">{book.author}</div>}
            {f.started && (
              <div className="mt-2.5 max-w-[220px]">
                <Ticks value={f.progress} n={24} height={7} />
              </div>
            )}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
          {f.facts.map(([k, v], i) => (
            <motion.div key={k} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.04 + i * 0.03 }} className="min-w-0">
              <dt className="truncate text-body-sm text-mute">{k}</dt>
              <dd className="tabular mt-0.5 truncate text-body-md text-ink">{v}</dd>
            </motion.div>
          ))}
          <div className="col-span-2 min-w-0">
            <dt className="text-body-sm text-mute">Category</dt>
            <dd className="mt-0.5">
              <CategoryPicker book={book} cats={cats} />
            </dd>
          </div>
        </dl>
        <div className="flex flex-col gap-2 md:w-[210px] md:pr-8">
          <Button className="w-full justify-center" onClick={f.open}>
            {f.cta} <ArrowRight className="size-4" />
          </Button>
          {f.second && (
            <Button variant="outline" className="w-full justify-center" onClick={f.second.run}>
              {f.second.icon} <span className="truncate">{f.second.label}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/** On a phone, the same in a sheet. */
function SpineDetail({ book, books, sessions, cats }: { book: Book; books: Book[]; sessions: Session[]; cats: Cats }) {
  const f = useBookFacts(book, books, sessions)
  return (
    <div>
      <div className="flex items-end gap-3.5">
        <div className="w-[78px] shrink-0 rounded-[3px] shadow-cover">
          <BookCover book={book} rounded="rounded-[3px]" />
        </div>
        <div className="min-w-0">
          <div className="text-mono-eyebrow text-mute">{f.status}</div>
          <div className="mt-1 line-clamp-3 text-[17px] font-semibold leading-tight tracking-[-0.3px] text-ink">{book.title}</div>
          {book.author && <div className="mt-0.5 truncate text-body-sm text-mute">{book.author}</div>}
        </div>
      </div>
      {f.started && (
        <div className="mt-3.5">
          <Ticks value={f.progress} n={30} height={8} />
        </div>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
        {f.facts.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="truncate text-body-sm text-mute">{k}</dt>
            <dd className="tabular mt-0.5 truncate text-body-md text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="text-body-sm text-mute">Category</span>
        <CategoryPicker book={book} cats={cats} />
      </div>
      <Button className="mt-4 w-full justify-center" onClick={f.open}>
        {f.cta} <ArrowRight className="size-4" />
      </Button>
      {f.second && (
        <Button variant="outline" className="mt-2 w-full justify-center" onClick={f.second.run}>
          {f.second.icon} {f.second.label}
        </Button>
      )}
    </div>
  )
}
