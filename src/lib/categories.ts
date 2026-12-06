import { useMemo } from 'react'
import type { Book } from '../db/db'
import { getSettings, updateSettings, useSettings } from './settings'

/**
 * Categories: what a book is about, for the Library's "By category" shelves and
 * the Insights page. Every book has one. Yours, if you picked one (kept in the
 * synced settings, so every device agrees, no database change needed);
 * otherwise a guess: first your library as it was read on 2026-12-06, then a
 * few words in the title, then "Other".
 */

export interface Category {
  name: string
  /** A colour for its marks (charts, chips). */
  hue: string
}

/** The categories your library was sorted into, in the order they're shown. */
export const CATEGORIES: Category[] = [
  { name: 'Business', hue: '#d08a3c' },
  { name: 'Branding & marketing', hue: '#c75a7a' },
  { name: 'Self-growth', hue: '#4f9a6b' },
  { name: 'Spirit & mind', hue: '#7d6bd1' },
  { name: 'Philosophy', hue: '#3f8fb5' },
  { name: 'Money & thinking', hue: '#b5a33f' },
]
export const OTHER = 'Other'
const OTHER_HUE = '#8a8a8a'

/** Lower case, letters and digits only: "Man's Search for Meaning" → "mans search for meaning". */
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

// Your library, read and sorted (title → category). A key matches a title that starts with it.
const KNOWN: [string, string][] = [
  // Business
  ['ready fire aim', 'Business'],
  ['the personal mba', 'Business'],
  ['100m dollar leads', 'Business'],
  ['100m dollar money models', 'Business'],
  ['100m dollar offers', 'Business'],
  ['7 powers', 'Business'],
  ['built to sell', 'Business'],
  ['the e myth', 'Business'],
  ['the art of war', 'Business'],
  ['sell it like serhant', 'Business'],
  // Branding & marketing
  ['designing brand identity', 'Branding & marketing'],
  ['the brand gap', 'Branding & marketing'],
  ['positioning', 'Branding & marketing'],
  ['hitmakers', 'Branding & marketing'],
  ['designing luxury brands', 'Branding & marketing'],
  ['influence', 'Branding & marketing'],
  ['the psychology of persuasion', 'Branding & marketing'],
  // Self-growth
  ['inner excellence', 'Self-growth'],
  ['think and grow rich', 'Self-growth'],
  ['designing your life', 'Self-growth'],
  ['the power of positive thinking', 'Self-growth'],
  ['mastry', 'Self-growth'],
  ['mastery', 'Self-growth'],
  ['atomic habits', 'Self-growth'],
  ['deep work', 'Self-growth'],
  ['ego is the enemy', 'Self-growth'],
  ['extreme ownership', 'Self-growth'],
  ['four thousand weeks', 'Self-growth'],
  ['mindset', 'Self-growth'],
  ['the happiness trap', 'Self-growth'],
  ['the high five habit', 'Self-growth'],
  ['the war of art', 'Self-growth'],
  ['the art of undivided attention', 'Self-growth'],
  // Spirit & mind
  ['the untethered soul', 'Spirit & mind'],
  ['becoming supernatural', 'Spirit & mind'],
  ['the surrender experiment', 'Spirit & mind'],
  ['power vs force', 'Spirit & mind'],
  ['the mind illuminated', 'Spirit & mind'],
  ['the power of now', 'Spirit & mind'],
  // Philosophy
  ['the courage to be disliked', 'Philosophy'],
  ['mans search for meaning', 'Philosophy'],
  ['meditations', 'Philosophy'],
  ['stillness is the key', 'Philosophy'],
  ['the law of the sublime', 'Philosophy'],
  ['the almanack of naval ravikant', 'Philosophy'],
  ['in the name of identity', 'Philosophy'],
  // Money & thinking
  ['the psychology of money', 'Money & thinking'],
  ['how coumtries go broke', 'Money & thinking'],
  ['how countries go broke', 'Money & thinking'],
  ['how the economic machine', 'Money & thinking'],
  ['thinking in bets', 'Money & thinking'],
  ['thinking fast and slow', 'Money & thinking'],
  ['algorithms to live by', 'Money & thinking'],
  ['poor charlies almanack', 'Money & thinking'],
]

// For books added later: a few telling words.
const WORDS: [RegExp, string][] = [
  [/\b(brand|branding|marketing|advertis|persua|copywrit|positioning|storytelling)/, 'Branding & marketing'],
  [/\b(money|invest|econom|wealth|finance|decision|thinking|bets|probab|statistic)/, 'Money & thinking'],
  [/\b(meditat|soul|spirit|conscious|awaken|zen|buddh|mindful|presence|enlighten)/, 'Spirit & mind'],
  [/\b(stoic|philosoph|meaning|ethics|virtue|plato|aristotle|nietzsche|seneca)/, 'Philosophy'],
  [/\b(business|startup|company|sell|sales|offer|leads|strategy|entrepreneur|ceo|management|marketing)/, 'Business'],
  [/\b(habit|mindset|focus|productiv|discipline|confidence|happiness|success|life|grit|motivat)/, 'Self-growth'],
]

/** A guess from the title (and author), with no choice of yours. */
export function guessCategory(book: Pick<Book, 'title' | 'author'>): string {
  const t = norm(book.title)
  for (const [k, c] of KNOWN) if (t === k || t.startsWith(`${k} `)) return c
  const words = `${t} ${norm(book.author ?? '')}`
  for (const [re, c] of WORDS) if (re.test(words)) return c
  return OTHER
}

/** A book's category: the one you picked, or the guess. */
export function categoryOf(book: Pick<Book, 'id' | 'title' | 'author'>, picked: Record<string, string>): string {
  return picked[book.id] || guessCategory(book)
}

export function hueOf(name: string, all: Category[] = CATEGORIES): string {
  const c = all.find((x) => x.name === name)
  if (c) return c.hue
  if (name === OTHER) return OTHER_HUE
  // A category of your own: a steady colour from its name.
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return `hsl(${h % 360} 45% 55%)`
}

/** Put a book in a category (or back to the guess with null). */
export function setBookCategory(bookId: string, name: string | null) {
  const next = { ...getSettings().bookCategories }
  if (name == null || !name.trim()) delete next[bookId]
  else next[bookId] = name.trim()
  updateSettings({ bookCategories: next })
}

/** Every book's category, and the list of categories in use (yours first in the usual order, then your own, then Other). */
export function useCategories(books: Pick<Book, 'id' | 'title' | 'author'>[] | undefined) {
  const picked = useSettings().bookCategories
  return useMemo(() => {
    const of = new Map<string, string>()
    for (const b of books ?? []) of.set(b.id, categoryOf(b, picked))
    const used = new Set(of.values())
    const own = [...used].filter((n) => n !== OTHER && !CATEGORIES.some((c) => c.name === n)).sort()
    const list: Category[] = [
      ...CATEGORIES.filter((c) => used.has(c.name)),
      ...own.map((name) => ({ name, hue: hueOf(name) })),
      ...(used.has(OTHER) ? [{ name: OTHER, hue: OTHER_HUE }] : []),
    ]
    // Everything you could pick, even ones with no books yet.
    const choices = [...CATEGORIES.map((c) => c.name), ...own]
    return { of, list, choices, picked }
  }, [books, picked])
}
