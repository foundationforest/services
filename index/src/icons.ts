// The icons the pages draw: Phosphor's, as the app draws them, from @phosphor-icons/core (MIT), the
// release the shapes' format/icons.json names. Each is read once from the package's assets/<weight>/
// files (loadIcons, at start) and drawn inline, so a page loads no icon from anywhere. A market's icon
// is the one its shape names; a name the package lacks is drawn as `tag`.

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

export type Weight = 'regular' | 'fill' | 'bold'

/** The icons every page may draw, by weight, besides the markets' own. */
const FIXED: Array<[string, Weight]> = [
  ['magnifying-glass', 'bold'], ['arrow-right', 'bold'], ['arrow-left', 'bold'], ['caret-down', 'bold'], ['x', 'bold'],
  ['map-pin', 'fill'], ['star', 'fill'], ['envelope-simple', 'regular'], ['squares-four', 'fill'],
  ['cat', 'regular'], ['dog', 'regular'], ['bird', 'regular'], ['fish', 'regular'], ['butterfly', 'regular'], ['rabbit', 'regular'], ['horse', 'regular'],
]
/** The icon a market's name falls back to. */
export const FALLBACK = 'tag'

const require = createRequire(import.meta.url)
/** What is inside each icon's <svg>, by `<weight> <name>`: Phosphor draws each on a 256 square. */
const drawn = new Map<string, string>()

/** An icon's inside, as the package draws it, or null where it has no such icon. */
function readIcon(name: string, weight: Weight): string | null {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return null
  try {
    const svg = readFileSync(require.resolve(`@phosphor-icons/core/assets/${weight}/${name}${weight === 'regular' ? '' : `-${weight}`}.svg`), 'utf8')
    return /^<svg [^>]*viewBox="0 0 256 256"[^>]*>(.*)<\/svg>\s*$/s.exec(svg)?.[1] ?? null
  } catch {
    return null
  }
}

/** Reads the fixed icons and each market's, in the weights the pages draw a market in; once. */
export function loadIcons(markets: Array<string | undefined>): void {
  for (const [name, weight] of FIXED) if (!drawn.has(`${weight} ${name}`)) drawn.set(`${weight} ${name}`, readIcon(name, weight) ?? '')
  for (const name of [FALLBACK, ...markets]) {
    if (name === undefined) continue
    for (const weight of ['fill', 'regular'] as const) {
      if (drawn.has(`${weight} ${name}`)) continue
      const inside = readIcon(name, weight)
      if (inside !== null) drawn.set(`${weight} ${name}`, inside)
    }
  }
}

/**
 * An icon as inline SVG markup, `size` pixels square, hidden from screen readers: a market's name
 * that was not read is drawn as FALLBACK. The markup is the package's own, never a stranger's.
 */
export function icon(name: string | undefined, weight: Weight, size: number, cls?: string): string {
  const inside = drawn.get(`${weight} ${name}`) ?? drawn.get(`${weight} ${FALLBACK}`)
  if (inside === undefined) throw new Error(`the icon ${name} (${weight}) was not loaded: loadIcons first`)
  return `<svg${cls ? ` class="${cls}"` : ''} width="${size}" height="${size}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">${inside}</svg>`
}

/** The seven animals the app draws a person as, in its order. */
export const ANIMALS = ['cat', 'dog', 'bird', 'fish', 'butterfly', 'rabbit', 'horse'] as const

/** The app's rule for a person's animal: FNV-1a over the id's characters, so one id is always one animal. It says nothing about them. */
export function animalOf(id: string): (typeof ANIMALS)[number] {
  let h = 2166136261
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return ANIMALS[h % ANIMALS.length]!
}
