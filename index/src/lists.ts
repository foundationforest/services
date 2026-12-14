// This index's lists, its opinions, read from lists/ when it starts: the hosts it reads, the
// verifier keys it counts, and what it removed. A list that is not exactly as below stops the start,
// and says why, so a list replaced by hand (the keys change at launch) is either right or not used.
//
//   hosts.json      { "hosts": [<origin>, …] }: each once, an https origin as a profile entry names
//                   a host
//   verifiers.json  { "keys": [{ "key", "name", "confidence", "until"? }, …] }: each key once, a
//                   verifier key as the standard writes one (a point of its curve, so a typo stops
//                   the start); the verifier's name its proofs must carry; this index's confidence,
//                   a whole number from 0 to 100; and, for a key that leaked, `until`, ms since
//                   1970: a proof first seen after it does not count

import { readFileSync } from 'node:fs'
import { idBytesOf, normalizeOrigin } from '@foundationforest/hosts'
// The standard's own check of a verifier key, which its package does not export yet: reached in its
// dist/, as the tests reach the circuit.
import { pointOf } from '../node_modules/@foundationforest/verifiers/dist/key.js'

export type Verifier = { key: string; name: string; confidence: number; until?: number }
/** A line of removed.json: the day and why, and what it names, if anything. */
export type Removal = { date: string; reason: string; folder?: string; entry?: string }
/** The lists: `removed` none when not given. */
export type Lists = { hosts: string[]; verifiers: Verifier[]; removed?: Removal[] }

const isObject = (v: unknown): v is { [key: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v)
/** An object with exactly these fields, those after `?` optional. */
function fieldsOf(v: unknown, what: string, needed: string[], optional: string[] = []): { [key: string]: unknown } {
  if (!isObject(v)) throw new Error(`${what} is an object`)
  for (const k of Object.keys(v)) if (!needed.includes(k) && !optional.includes(k)) throw new Error(`${what} has a field it does not take: ${k}`)
  for (const k of needed) if (!(k in v)) throw new Error(`${what} needs ${k}`)
  return v
}

export function checkHosts(value: unknown): string[] {
  const { hosts } = fieldsOf(value, 'hosts.json', ['hosts'])
  if (!Array.isArray(hosts) || !hosts.length) throw new Error('hosts.json lists at least one host')
  for (const h of hosts) if (typeof h !== 'string' || !h.startsWith('https://') || normalizeOrigin(h) !== h) throw new Error(`hosts.json: ${JSON.stringify(h)} is not an https origin, https://host`)
  if (new Set(hosts).size !== hosts.length) throw new Error('hosts.json lists a host twice')
  return hosts as string[]
}

export function checkVerifiers(value: unknown): Verifier[] {
  const { keys } = fieldsOf(value, 'verifiers.json', ['keys'])
  if (!Array.isArray(keys)) throw new Error('verifiers.json lists its keys')
  const out = keys.map((k, i) => {
    const { key, name, confidence, until } = fieldsOf(k, `verifiers.json's key ${i + 1}`, ['key', 'name', 'confidence'], ['until'])
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) throw new Error(`verifiers.json: ${JSON.stringify(key)} is not a verifier key, 64 lowercase hex`)
    try {
      pointOf(key)
    } catch {
      throw new Error(`verifiers.json: ${key} is not a verifier key: no point of the curve`)
    }
    if (typeof name !== 'string' || !name) throw new Error(`verifiers.json: the name of ${key} is text`)
    if (!Number.isInteger(confidence) || (confidence as number) < 0 || (confidence as number) > 100) throw new Error(`verifiers.json: the confidence of ${key} is a whole number from 0 to 100`)
    if (until !== undefined && (!Number.isSafeInteger(until) || (until as number) < 0)) throw new Error(`verifiers.json: the until of ${key} is ms since 1970`)
    return { key, name, confidence: confidence as number, ...(until !== undefined && { until: until as number }) }
  })
  if (new Set(out.map((k) => k.key)).size !== out.length) throw new Error('verifiers.json lists a key twice')
  return out
}

export function checkRemoved(value: unknown): Removal[] {
  const { removed } = fieldsOf(value, 'removed.json', ['removed'])
  if (!Array.isArray(removed)) throw new Error('removed.json lists its removals')
  const named = new Set<string>()
  return removed.map((r, i) => {
    const what = `removed.json's line ${i + 1}`
    const { date, reason, folder, entry } = fieldsOf(r, what, ['date', 'reason'], ['folder', 'entry'])
    if (typeof date !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error(`${what}: its date is a day, YYYY-MM-DD`)
    if (typeof reason !== 'string' || !reason.trim()) throw new Error(`${what}: its reason is text`)
    if (folder !== undefined && (typeof folder !== 'string' || !idBytesOf(folder))) throw new Error(`${what}: ${JSON.stringify(folder)} is not a folder id`)
    if (entry !== undefined && (typeof entry !== 'string' || !/^[0-9a-f]{64}$/.test(entry))) throw new Error(`${what}: ${JSON.stringify(entry)} is not an entry id, 64 lowercase hex`)
    if (entry !== undefined && folder === undefined) throw new Error(`${what}: an entry needs its folder`)
    if (folder !== undefined) {
      const at = `${folder} ${entry ?? ''}`
      if (named.has(at)) throw new Error(`removed.json names ${entry === undefined ? `the folder ${folder}` : `the entry ${entry}`} twice`)
      named.add(at)
    }
    return { date, reason, ...(folder !== undefined && { folder }), ...(entry !== undefined && { entry }) }
  })
}

/** Every list from a directory: `lists/` beside src/ unless told otherwise. */
export function readLists(dir: URL = new URL('../lists/', import.meta.url)): Required<Lists> {
  const read = (file: string) => JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as unknown
  return { hosts: checkHosts(read('hosts.json')), verifiers: checkVerifiers(read('verifiers.json')), removed: checkRemoved(read('removed.json')) }
}

/** What removed.json names, to look up: each folder named alone, and each folder's entries named. */
export type Removed = { folders: Set<string>; entries: Map<string, Set<string>> }

export function removedOf(lines: Removal[]): Removed {
  const out: Removed = { folders: new Set(), entries: new Map() }
  for (const r of lines) {
    if (r.folder === undefined) continue
    if (r.entry === undefined) out.folders.add(r.folder)
    else {
      const ids = out.entries.get(r.folder) ?? new Set<string>()
      ids.add(r.entry)
      out.entries.set(r.folder, ids)
    }
  }
  return out
}
