import { motion } from 'motion/react'
import { Shapes } from 'lucide-react'
import type { Book, Session } from '../db/db'
import type { Category } from '../lib/categories'
import { formatDuration, pluralize } from '../lib/format'
import { Card } from './InsightsParts'

/** The Insights page by category: a row of chips to look at one, and the card of where your time went. */

/** Articles and newsletters, as their own "category" next to the books'. */
export const WEB = '__web'
const WEB_HUE = '#5f8f8a'

export interface CategoryRow {
  key: string
  name: string
  hue: string
  seconds: number
  pages: number
  books: number
  finished: number
  /** The book you spent longest in, in the range. */
  top?: string
}

/** Each category's time, pages and books in [start, end). */
export function categoryRows(
  list: Category[],
  of: Map<string, string>,
  books: Book[],
  bookSessions: Session[],
  webSessions: Session[],
  start: number,
  end: number,
): CategoryRow[] {
  const title = new Map(books.map((b) => [b.id, b.title]))
  const rows = new Map<string, CategoryRow & { per: Map<string, number> }>()
  for (const c of list) rows.set(c.name, { key: c.name, name: c.name, hue: c.hue, seconds: 0, pages: 0, books: 0, finished: 0, per: new Map() })
  for (const b of books) {
    const r = rows.get(of.get(b.id) ?? '')
    if (!r) continue
    r.books++
    if (b.status === 'finished') r.finished++
  }
  for (const s of bookSessions) {
    if (s.start < start || s.start >= end) continue
    const r = rows.get(of.get(s.bookId) ?? '')
    if (!r) continue
    r.seconds += s.seconds
    r.pages += s.pages.length
    r.per.set(s.bookId, (r.per.get(s.bookId) ?? 0) + s.seconds)
  }
  const out: CategoryRow[] = [...rows.values()].map(({ per, ...r }) => {
    const best = [...per.entries()].sort((a, b) => b[1] - a[1])[0]
    return { ...r, top: best ? title.get(best[0]) : undefined }
  })
  const web = webSessions.filter((s) => s.start >= start && s.start < end).reduce((a, s) => a + s.seconds, 0)
  if (web > 0) out.push({ key: WEB, name: 'Articles', hue: WEB_HUE, seconds: web, pages: 0, books: 0, finished: 0 })
  return out.sort((a, b) => b.seconds - a.seconds || b.books - a.books)
}

/** All, or one category: the chips under the page title. */
export function CategoryChips({ rows, value, onChange }: { rows: CategoryRow[]; value: string | null; onChange: (v: string | null) => void }) {
  const chip = (key: string | null, label: string, hue?: string, n?: number) => {
    const on = value === key
    return (
      <button
        key={key ?? 'all'}
        type="button"
        aria-pressed={on}
        onClick={() => onChange(key)}
        className={`relative inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-body-sm transition-colors ${on ? 'border-ink text-ink' : 'border-hairline text-body hover:bg-hairline-soft hover:text-ink'}`}
      >
        {on && <motion.span layoutId="cat-chip" className="absolute inset-0 -z-10 rounded-full bg-hairline-soft" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
        {hue && <span className="size-2 rounded-full" style={{ background: hue }} />}
        {label}
        {n != null && <span className="tabular text-faint">{n}</span>}
      </button>
    )
  }
  return (
    <div role="group" aria-label="Show one category" className="-mx-1 mb-6 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
      {chip(null, 'All')}
      {rows.map((r) => chip(r.key, r.name, r.hue, r.key === WEB ? undefined : r.books))}
    </div>
  )
}

/** Where your time went, by category: a share bar each, the pages and books, and the book you were in most. */
export function CategoriesCard({ rows, value, onPick, rangeLabel }: { rows: CategoryRow[]; value: string | null; onPick: (v: string | null) => void; rangeLabel: string }) {
  const total = rows.reduce((a, r) => a + r.seconds, 0)
  const max = Math.max(1, ...rows.map((r) => r.seconds))
  return (
    <Card className="flex flex-col">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 text-label-sm text-ink">
          <Shapes className="size-4 text-mute" /> By category
        </span>
        {value ? (
          <button type="button" onClick={() => onPick(null)} className="text-body-sm text-mute hover:text-ink">
            Show all
          </button>
        ) : (
          <span className="truncate text-body-sm text-faint">{rangeLabel}</span>
        )}
      </div>
      {/* the whole, in one bar */}
      {total > 0 && (
        <div className="mt-4 flex h-2 gap-[2px] overflow-hidden rounded-full">
          {rows.filter((r) => r.seconds > 0).map((r) => (
            <motion.span
              key={r.key}
              initial={{ flexGrow: 0 }}
              animate={{ flexGrow: r.seconds }}
              transition={{ type: 'spring', stiffness: 120, damping: 22 }}
              className="h-full min-w-[3px]"
              style={{ background: r.hue, opacity: value && value !== r.key ? 0.3 : 1 }}
              title={`${r.name}: ${Math.round((r.seconds / total) * 100)}%`}
            />
          ))}
        </div>
      )}
      <ul className="mt-3 flex-1 space-y-0.5">
        {rows.map((r, i) => {
          const on = value === r.key
          const share = total ? Math.round((r.seconds / total) * 100) : 0
          return (
            <li key={r.key}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onPick(on ? null : r.key)}
                className={`group/c w-full rounded-[8px] px-2 py-2 text-left transition-colors ${on ? 'bg-hairline-soft' : 'hover:bg-hairline-soft/60'} ${value && !on ? 'opacity-55 hover:opacity-100' : ''}`}
              >
                <div className="flex items-baseline gap-2">
                  <span className="size-2 shrink-0 translate-y-[-1px] rounded-full" style={{ background: r.hue }} />
                  <span className="min-w-0 flex-1 truncate text-body-md text-ink">{r.name}</span>
                  <span className="tabular text-body-md text-ink">{r.seconds ? formatDuration(r.seconds, { short: true }) : '—'}</span>
                  <span className="tabular w-9 text-right text-body-sm text-faint">{r.seconds ? `${share}%` : ''}</span>
                </div>
                <div className="ml-4 mt-1.5 h-[3px] overflow-hidden rounded-full bg-hairline-soft">
                  <motion.i
                    className="block h-full rounded-full"
                    style={{ background: r.hue }}
                    initial={{ width: 0 }}
                    animate={{ width: `${(r.seconds / max) * 100}%` }}
                    transition={{ delay: 0.05 + i * 0.04, type: 'spring', stiffness: 140, damping: 22 }}
                  />
                </div>
                <div className="ml-4 mt-1 truncate text-body-sm text-mute">
                  {r.key === WEB
                    ? 'Newsletters and articles on the web'
                    : [
                        pluralize(r.books, 'book'),
                        r.finished ? `${r.finished} finished` : '',
                        r.pages ? `${r.pages.toLocaleString()} pages read` : '',
                        r.top ? `most in ${r.top}` : '',
                      ].filter(Boolean).join(' · ')}
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
