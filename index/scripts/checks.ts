// What the real data must answer before the build keeps its file (places.ts): each check asks the
// file what the index will ask, with the index's own code, and says what went wrong. One check a
// country, spread across the world, so no country weighs more than another.

import { captionOf, type Counts, type Place, type Places, type Point } from '../src/places.ts'
import type { Check } from './places.ts'

const KM_PER_DEGREE = (Math.PI / 180) * 6371.0088
function km(a: Point, b: Point): number {
  const dLat = b.lat - a.lat
  const dLon = (b.lon - a.lon) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180)
  return Math.hypot(dLat, dLon) * KM_PER_DEGREE
}
const show = (p: Place | undefined) => (p ? `${p.name} (${p.context})` : 'nothing')
const point = (lat: number, lon: number): Point => ({ lat, lon })

/** The first place found for `q` is `want`, else what was. */
function first(name: string, q: string, want: (p: Place) => boolean): Check {
  return {
    name,
    run: (places) => {
      const p = places.find(q)[0]
      return p && want(p) ? null : `first was ${show(p)}`
    },
  }
}

function counted(name: string, key: keyof Counts, from: number, to: number): Check {
  return {
    name,
    run: (places) => {
      const n = places.about().counts[key]
      return n >= from && n <= to ? null : `${n}, not ${from} to ${to}`
    },
  }
}

export const CHECKS: Check[] = [
  // A city before the smaller places that share its name.
  ...(
    [
      ['monterrey', 'Monterrey', 'MX', 'Nuevo León, Mexico'],
      ['lagos', 'Lagos', 'NG', 'Nigeria'],
      ['sydney', 'Sydney', 'AU', 'New South Wales, Australia'],
    ] as const
  ).map(([q, name, country, context]) => first(`"${q}" is ${name}, ${context}`, q, (p) => p.name === name && p.country === country && p.context === context)),
  // A name typed without its accents finds it, shown as GeoNames spells it.
  first('"sao paulo" is São Paulo, Brazil', 'sao paulo', (p) => p.name === 'São Paulo' && p.country === 'BR' && km(p, point(-23.5475, -46.6361)) < 1),
  // Another name, in its own language or script, finds the place and is the name shown.
  ...(
    [
      ['münchen', 'München', 'Munich', 48.1374, 11.5755],
      ['roma', 'Roma', 'Rome', 41.8919, 12.5113],
      ['wien', 'Wien', 'Vienna', 48.2085, 16.3721],
      ['lisboa', 'Lisboa', 'Lisbon', 38.7251, -9.1498],
      ['αθηνα', 'Αθήνα', 'Athens', 37.9838, 23.7278],
      ['nueva york', 'Nueva York', 'New York City', 40.7143, -74.006],
      ['москва', 'Москва', 'Moscow', 55.752, 37.6178],
      ['東京', '東京', 'Tokyo', 35.6895, 139.6917],
      ['กรุงเทพมหานคร', 'กรุงเทพมหานคร', 'Bangkok', 13.754, 100.5014],
      ['bombay', 'Bombay', 'Mumbai', 19.0728, 72.8826],
      ['ঢাকা', 'ঢাকা', 'Dhaka', 23.7104, 90.4074],
      ['لاہور', 'لاہور', 'Lahore', 31.558, 74.3507],
      ['القاهرة', 'القاهرة', 'Cairo', 30.0626, 31.2497],
      ['አዲስ አበባ', 'አዲስ አበባ', 'Addis Ababa', 9.025, 38.7469],
    ] as const
  ).map(([q, shown, city, lat, lon]) => first(`"${q}" is ${city}, shown as ${shown}`, q, (p) => p.name === shown && km(p, point(lat, lon)) < 1)),
  // A city section stands alone with its city; another name, past a state that bears the city's
  // own name, with its country.
  ...(
    [
      ['chamberi', 'Chamberí, Madrid'],
      ['miraflores', 'Miraflores, Lima'],
      ['praha', 'Praha, Czechia'],
    ] as const
  ).map(([q, caption]) => first(`"${q}" stands alone as ${caption}`, q, (p) => p.caption === caption)),
  // A circle at a city's centre is named by the city.
  ...(
    [
      [-34.6, -58.38, 10, 'Buenos Aires, Buenos Aires F.D.'],
      [-1.29, 36.82, 10, 'Nairobi, Nairobi County'],
      [6.93, 79.85, 5, 'Colombo, Western Province'],
    ] as const
  ).map(([lat, lon, radiusKm, caption]): Check => ({
    name: `a circle of ${radiusKm} km at ${lat}, ${lon} is named ${caption}`,
    run: (places: Places) => {
      const named = captionOf(places.nearest(point(lat, lon)), radiusKm)
      return named === caption ? null : `it was named ${named}`
    },
  })),
  counted('the world holds about 237,000 towns and city sections', 'towns', 225_000, 250_000),
  counted('in about 246 countries', 'countries', 240, 250),
  counted('with about 970,000 other names', 'names', 920_000, 1_025_000),
]
