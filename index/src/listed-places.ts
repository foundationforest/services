// The place picker's suggestions: the names of the places listed listings are in, a list for each
// market and one for every market, so that typing a place suggests only places a search finds
// something in. A search page holds its list as a <datalist>, so a browser suggests as a person types,
// with no script (pages.ts); GET /v1/places/listed gives the same list.
//
// Each place of a listed listing is named once, when the listing is first seen listed, by the name a
// person would type: of the 8 towns nearest it (places.ts), and of what each one's caption says it
// stands within (a section's city, a town's state or country), the biggest name that `where` finds a
// town of that very name for, whose place meets the listing's. So a place in a section is named by
// its city, "Amsterdam", not "Burgwallen-Oost", and none by a state, whose name finds a town of
// another name. Else it is named by its caption, where that finds such a place; else not at all. So
// each name, searched for, finds the listing it came from, and a name two towns share, "Monterrey",
// is given alone for the one it finds and with its state, "Monterrey, Chiapas", for the other.
//
// What is named is kept in memory, by entry id, and brought up to date after each count (index.ts),
// only when the file changed since, in turns of TURN_MS with requests answered between: a listing no
// longer listed goes, a new one is named. A list is its `most` names with the most listings, then in
// alphabetical order, as a person reads a list of places.

import { setImmediate as nextTurn } from 'node:timers/promises'
import type { Named } from '@foundationforest/shapes'
import { TURN_MS } from './feedback.ts'
import { heldFields, type Pinned } from './listings.ts'
import { type Circle, type Places, captionOf, fold } from './places.ts'
import type { Row, Store } from './store.ts'

/** `where` as search checks it: a place. */
const WHERE: Named = { name: 'where', type: 'place' }
/** The key of the list of every market. */
const EVERY = ''
const byName = new Intl.Collator('en').compare

export type ListedPlaces = ReturnType<typeof listedPlaces>

/** `most`: the names a list gives at most (choices.ts's `placeNames`). `turnMs`: TURN_MS unless a test gives its own. */
export function listedPlaces(c: { store: Store; pinned: Pinned; places: Places; most: number; turnMs?: number }) {
  /** Each listed listing named, by its entry's id: its market and the names that find it. */
  const named = new Map<string, { market: string; names: string[] }>()
  /** How many listings each name finds, by market, and in every market. */
  const counts = new Map<string, Map<string, number>>()
  /** Each list, once made, till a count changes it. */
  const lists = new Map<string, string[]>()
  /** What `where` finds for a town's name, only a town of that name, and for a caption: else null. */
  const towns = new Map<string, Circle | null>()
  const captions = new Map<string, Circle | null>()
  /** The file's changes when the names were last brought up to date (SQLite's total_changes). */
  let seen: number | null = null

  const add = (market: string, names: string[], by: 1 | -1) => {
    for (const key of [market, EVERY]) {
      let n = counts.get(key)
      if (!n) counts.set(key, (n = new Map()))
      for (const name of names) {
        const left = (n.get(name) ?? 0) + by
        if (left > 0) n.set(name, left)
        else n.delete(name)
      }
      lists.delete(key)
    }
  }

  /** The town `where` finds for a town's name, when it finds it by that very name, else null. */
  const townNamed = (name: string): Circle | null => {
    if (!towns.has(name)) {
      const first = c.places.find(name)[0]
      towns.set(name, first && fold(first.name) === fold(name) ? first : null)
    }
    return towns.get(name)!
  }
  /** The place `where` finds for a caption, or null. */
  const captioned = (caption: string): Circle | null => {
    if (!captions.has(caption)) captions.set(caption, c.places.where(caption))
    return captions.get(caption)!
  }

  /** The name that finds this place of a listing, or null. */
  const nameOf = (answer: unknown): string | null => {
    if (typeof answer !== 'object' || answer === null) return null
    const { lat, lon, radiusKm } = answer as { [key: string]: unknown }
    if (typeof lat !== 'string' || typeof lon !== 'string' || typeof radiusKm !== 'number') return null
    const meets = (at: Circle | null) => at !== null && c.pinned.shapes.match(WHERE, answer, { lat: String(at.lat), lon: String(at.lon), radiusKm: at.radiusKm })
    const near = c.places.nearest({ lat: Number(lat), lon: Number(lon) })
    // Each town's name, nearest first, and after it what its caption names it within: a section's city.
    const names = new Set(near.flatMap((t) => [t.name, ...(t.caption.startsWith(`${t.name}, `) ? [t.caption.slice(t.name.length + 2)] : [])]))
    let best: { name: string; km: number } | null = null
    for (const name of names) {
      const at = townNamed(name)
      if (at && (best === null || at.radiusKm > best.km) && meets(at)) best = { name, km: at.radiusKm }
    }
    if (best) return best.name
    const caption = captionOf(near, radiusKm)
    return caption !== null && meets(captioned(caption)) ? caption : null
  }

  /** The names that find a listed listing, each once. */
  const namesOf = (r: Row): string[] => {
    const body = heldFields(c.store, String(r.folder), String(r.id), String(r.entry))?.body
    if (!body) return []
    const names = new Set<string>()
    for (const f of c.pinned.fields(`${r.market}/${r.role}`) ?? []) {
      if (f.type !== 'place' || !Object.hasOwn(body, f.name)) continue
      const v = body[f.name]
      for (const a of Array.isArray(v) ? v : [v]) {
        const name = nameOf(a)
        if (name !== null) names.add(name)
      }
    }
    return [...names]
  }

  return {
    /** Brought up to date with the listings listed, if the file changed since: those gone go, the new are named. */
    async update(stop?: AbortSignal): Promise<void> {
      const changes = Number(c.store.get('SELECT total_changes() AS n')!.n)
      if (changes === seen) return
      // One queued to work out again is not listed till it is (listings.ts's waits).
      const rows = c.store.all('SELECT entry, folder, id, market, role FROM listings l WHERE listed = 1 AND NOT EXISTS (SELECT 1 FROM relist r WHERE r.folder = l.folder AND r.id = l.id)')
      const listed = new Set(rows.map((r) => String(r.entry)))
      for (const [entry, was] of named) {
        if (listed.has(entry)) continue
        named.delete(entry)
        add(was.market, was.names, -1)
      }
      const ms = c.turnMs ?? TURN_MS
      let start = performance.now()
      for (const r of rows) {
        const entry = String(r.entry)
        if (named.has(entry)) continue
        if (performance.now() - start > ms) {
          await nextTurn()
          if (stop?.aborted) return
          start = performance.now()
        }
        const names = namesOf(r)
        named.set(entry, { market: String(r.market), names })
        add(String(r.market), names, 1)
      }
      seen = changes
    },

    /** A market's list, or every market's: its `most` names with the most listings, in alphabetical order. */
    names(market: string | null): string[] {
      const key = market ?? EVERY
      let list = lists.get(key)
      if (!list) {
        const n = [...(counts.get(key) ?? [])].sort(([a, x], [b, y]) => y - x || byName(a, b))
        lists.set(key, (list = n.slice(0, c.most).map(([name]) => name).sort(byName)))
      }
      return list
    },
  }
}
