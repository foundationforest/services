// The index's opinions: the lists in lists/ and the one file in config/, read once at start. Each is
// a file anyone can read; README.md, How we run it, says what each holds today. A file that does not
// read stops the start, naming the file and what is wrong. lists/apps.json alone may be missing: then
// the pages link to no app, as a copy with lists of its own, such as the end-to-end test's, gives
// none.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { normalizeOrigin, publicKeyFromAddress } from '@foundationforest/folders'

import type { Numbers } from './rank.ts'

/** One verifier key this index counts. */
export type ListedKey = {
  /** The key's address. */
  key: string
  /** The verifier name its verifications must carry. */
  verifier: string
  /** What the pages call its check, such as "face check". */
  label: string
  /** From 0 to 1: how sure this index is that a profile it checked is one real person. */
  confidence: number
  /** For a key that leaked: proofs first seen after this time (ms) do not count. */
  until?: number
}

/**
 * An app a page links to, to message a profile: `message` is its link, `{address}` the profile's
 * address; `about` its link to message the profile about one listing, `{listing}` the listing's full
 * address, `<profile>/listing/<id>`, the shape a review's `listing` has.
 */
export type ListedApp = { name: string; message: string; about: string }

export type Lists = {
  hosts: string[]
  keys: ListedKey[]
  /** The apps a profile's page and a listing's page link to, to message the profile (lists/apps.json); none without the file. */
  apps: ListedApp[]
  /** The numbers trust and ratings are worked out by (config/scoring.json), each explained in README.md, How trust works. */
  scoring: Numbers
}

const isObject = (v: unknown): v is { [key: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function read(root: string, file: string): { [key: string]: unknown } {
  const path = join(root, file)
  let value: unknown
  try {
    value = JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    throw new Error(`${file}: ${(err as Error).message}`)
  }
  if (!isObject(value) || typeof value.about !== 'string') throw new Error(`${file}: an object with an about`)
  return value
}

function fail(file: string, what: string): never {
  throw new Error(`${file}: ${what}`)
}

/** Every list and config file under `root` (lists/ and config/ beside each other), checked. */
export function loadLists(root: string): Lists {
  const hostsFile = read(root, 'lists/hosts.json')
  if (!Array.isArray(hostsFile.hosts)) fail('lists/hosts.json', 'hosts is a list of origins')
  const hosts = hostsFile.hosts.map((h) => (typeof h === 'string' && normalizeOrigin(h) === h ? h : fail('lists/hosts.json', `${JSON.stringify(h)} is not an origin`)))

  const verifiersFile = read(root, 'lists/verifiers.json')
  if (!Array.isArray(verifiersFile.keys)) fail('lists/verifiers.json', 'keys is a list')
  const keys = verifiersFile.keys.map((k): ListedKey => {
    const where = `key ${JSON.stringify(isObject(k) ? k.key : k)}`
    if (!isObject(k) || !publicKeyFromAddress(k.key)) fail('lists/verifiers.json', `${where}: key is an address`)
    if (typeof k.verifier !== 'string' || !k.verifier) fail('lists/verifiers.json', `${where}: verifier is a name`)
    if (typeof k.label !== 'string' || !k.label) fail('lists/verifiers.json', `${where}: label is text`)
    if (!isNumber(k.confidence) || k.confidence < 0 || k.confidence > 1) fail('lists/verifiers.json', `${where}: confidence is a number from 0 to 1`)
    const until = k.until === undefined ? undefined : Date.parse(k.until as string)
    if (k.until !== undefined && (typeof k.until !== 'string' || !Number.isFinite(until))) fail('lists/verifiers.json', `${where}: until is a time, such as 2026-11-01T00:00:00Z`)
    return { key: k.key as string, verifier: k.verifier, label: k.label, confidence: k.confidence, ...(until !== undefined && { until }) }
  })
  if (new Set(keys.map((k) => k.key)).size !== keys.length) fail('lists/verifiers.json', 'a key is listed twice')

  const apps = existsSync(join(root, 'lists/apps.json')) ? appsOf(read(root, 'lists/apps.json')) : []

  const scoringFile = read(root, 'config/scoring.json')
  const scoring = scoringOf(scoringFile)

  return {
    hosts,
    keys,
    apps,
    scoring,
  }
}

/** config/scoring.json's numbers, each checked. */
function scoringOf(file: { [key: string]: unknown }): Numbers {
  const at = (name: keyof Numbers, ok: (v: number) => boolean, what: string): number => {
    const v = file[name]
    if (!isNumber(v) || !ok(v)) fail('config/scoring.json', `${name} is ${what}`)
    return v
  }
  const days = (v: number) => Number.isSafeInteger(v) && v >= 1
  return {
    reportWeight: at('reportWeight', (v) => v > 0, 'above 0'),
    reportsProofDays: at('reportsProofDays', days, 'a whole number of days from 1'),
    trustProofDays: at('trustProofDays', days, 'a whole number of days from 1'),
    roundTo: at('roundTo', (v) => Number.isSafeInteger(v) && v >= 1 && 100 % v === 0, 'a whole number from 1 that 100 divides'),
    newUntil: at('newUntil', (v) => v >= 0, '0 or above'),
    reportUnit: at('reportUnit', (v) => Number.isSafeInteger(v) && v >= 1, 'a whole number from 1'),
    marketWeight: at('marketWeight', (v) => v > 0, 'above 0'),
    tolerance: at('tolerance', (v) => v > 0, 'above 0'),
    maxRounds: at('maxRounds', (v) => Number.isSafeInteger(v) && v >= 1, 'a whole number from 1'),
  }
}

/** Whether a link is http or https, holds each of `marks`, and reads as a URL once they are filled. */
const linkWith = (link: unknown, marks: string[]): link is string =>
  typeof link === 'string' && /^https?:\/\//.test(link) && marks.every((m) => link.includes(m)) && URL.canParse(marks.reduce((l, m) => l.replaceAll(m, 'x'), link))

/** lists/apps.json's apps: each a name, an http or https `message` link with `{address}` in it, and an `about` link with `{address}` and `{listing}`. */
function appsOf(file: { [key: string]: unknown }): ListedApp[] {
  if (!Array.isArray(file.apps)) fail('lists/apps.json', 'apps is a list')
  return file.apps.map((a): ListedApp => {
    if (!isObject(a) || typeof a.name !== 'string' || !a.name) fail('lists/apps.json', `${JSON.stringify(a)}: each is { name, message, about }`)
    if (!linkWith(a.message, ['{address}'])) {
      fail('lists/apps.json', `app ${JSON.stringify(a.name)}: message is an http or https link with {address} in it, such as https://app.forest.foundation/message?to={address}`)
    }
    if (!linkWith(a.about, ['{address}', '{listing}'])) {
      fail('lists/apps.json', `app ${JSON.stringify(a.name)}: about is an http or https link with {address} and {listing} in it, such as https://app.forest.foundation/message?to={address}&listing={listing}`)
    }
    return { name: a.name, message: a.message, about: a.about }
  })
}
