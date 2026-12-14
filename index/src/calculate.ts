// In a worker. Read one completed count, closing the read connection before any write.
// The single writer asks for the answers a batch at a time. In particular, neither a round,
// the sort, listBytes (synchronous), nor a copy of a million answers runs on the HTTP thread.
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { parentPort } from 'node:worker_threads'
import { readEntry } from '@foundationforest/hosts'
import { type Kind, type Line, indexKey, listBytes } from '@foundationforest/indexes'
import { PEOPLE } from '@foundationforest/shapes'
import { DAY } from './index-proofs.ts'
import type { Verifier } from './lists.ts'
import { PROOFS } from './paths.ts'
import {
  type Connection, type CountedKey, type Person, type Report, type Review, TRUST, confidenceOf, confidenceShown,
  inUnits, ratingShown, ratingsOf, settle, sharesOf, shown,
} from './trust.ts'

export type Job = {
  file: string; secret: Uint8Array; time: number; days: number; renew: number; labels: string[]
  verifiers: Verifier[]; maxRounds: number
}
export type Signed = { kind: Kind; time: number; days: number; lines: number; digest: string; bytes: Uint8Array }
export type Finish = { settled: boolean; rounds: number; due: number | null; signed: Signed[] }
type Value = string | number | null
export type Batch = { table: 'numbers' | 'ratings' | 'top'; values: Value[][] }
type Proof = { entry: string; expires: number; total?: number; numbers?: [number, number, number] }
type Profile = { id: string; label: string; keys: CountedKey[]; proof?: Proof; outdated?: boolean }

function inputs(db: DatabaseSync, job: Job) {
  const profiles = new Map<string, Profile>()
  const verifiers = new Map(job.verifiers.map((v) => [PROOFS + v.key, v]))
  for (const p of db.prepare(`SELECT f.profile_id, f.label, p.path FROM folders f JOIN proofs p ON f.folder = p.folder
    WHERE f.counts = 1 AND p.why IS NULL ORDER BY f.profile_id`).iterate()) {
    const id = String(p.profile_id)
    if (!profiles.has(id)) profiles.set(id, { id, label: String(p.label), keys: [] })
    profiles.get(id)!.keys.push(verifiers.get(String(p.path))!)
  }

  // Every path has at most one current entry. Across folders use the newest signing,
  // then the greater entry id. An expired proof can never supply even a last voice.
  let due = Infinity
  for (const p of db.prepare('SELECT * FROM index_proofs WHERE why IS NULL ORDER BY signing DESC, entry DESC').iterate()) {
    if (Number(p.signing) > job.time) {
      due = Math.min(due, Number(p.signing))
      continue
    }
    const profile = profiles.get(String(p.profile_id))
    if (!profile || profile.proof) continue
    // Only a checked proof still held can make a profile Outdated. A fresh one wins.
    if (Number(p.expires) < job.time) {
      profile.outdated = true
      continue
    }
    due = Math.min(due, Number(p.expires) + 1)
    profile.proof = { entry: String(p.entry), expires: Number(p.expires), ...JSON.parse(String(p.answer)) }
  }
  const pairs: Connection[] = []
  for (const r of db.prepare(`SELECT a.writer, a.about FROM feedback a JOIN feedback b ON b.writer = a.about AND b.about = a.writer
    WHERE a.kind = 'connection' AND a.newest = 1 AND a.counts = 1 AND a.writer < a.about
    AND b.kind = 'connection' AND b.newest = 1 AND b.counts = 1`).iterate()) pairs.push([String(r.writer), String(r.about)])

  const reports: Report[] = []
  const reviews = new Map<string, Review[]>()
  const held = db.prepare('SELECT bytes FROM entries WHERE folder = ? AND path = ? AND id = ? LIMIT 1')
  for (const r of db.prepare("SELECT * FROM feedback WHERE newest = 1 AND counts = 1 AND kind IN ('report','review')").iterate()) {
    const item = { id: String(r.entry), writer: String(r.writer), subject: String(r.about) }
    // The link keeps a report on a profile id even after its last counted folder goes.
    if (r.kind === 'report') reports.push(item)
    else {
      const market = profiles.get(item.writer)!.label.split('/')[0]!
      const body = readEntry(held.get(r.folder, r.path, r.entry)!.bytes as Uint8Array).fields.body!
      if (!reviews.has(market)) reviews.set(market, [])
      reviews.get(market)!.push({ ...item, score: Number(body.score) })
    }
  }
  const listings = db.prepare('SELECT l.market, l.n, f.profile_id FROM listings l JOIN folders f ON l.folder = f.folder WHERE l.n IS NOT NULL').all()
  const previous = db.prepare('SELECT kind, digest, time FROM signed_lists').all()
  return { profiles, due: Number.isFinite(due) ? due : null, pairs, reports, reviews, listings, previous }
}

function read(job: Job) {
  const db = new DatabaseSync(job.file, { readOnly: true })
  try {
    return inputs(db, job)
  } finally {
    db.close()
  }
}

function* calculate(job: Job): Generator<Batch, Finish> {
  const { profiles, due, pairs, reports, reviews, listings, previous } = read(job)
  const people: Person[] = []
  const markets = new Map<string, string[]>()
  const voices = new Map<string, number>()
  const confidence = new Map<string, number>()
  for (const { id, label, proof, keys } of profiles.values()) {
    const c = confidenceOf(keys)
    confidence.set(id, c)
    if (label === PEOPLE) {
      if (proof) people.push({ id, confidence: c, reports: proof.total! / TRUST.reportUnit })
    } else {
      const market = label.split('/')[0]!
      if (!markets.has(market)) markets.set(market, [])
      markets.get(market)!.push(id)
      if (proof) voices.set(id, proof.numbers![1] / 100)
    }
  }
  const { settled, rounds, numbers } = settle(people, pairs, job.maxRounds)
  const signed: Signed[] = []
  if (!settled) return { settled, rounds, due, signed }

  const trust: Line[] = []
  let values: Value[][] = []
  for (const { id, label, proof, outdated } of profiles.values()) {
    const n = numbers.get(id)
    const three = n ? [shown(n.trust), shown(n.voice), Number(n.isNew)] : proof?.numbers
    if (n) trust.push({ profileId: id, numbers: three! })
    const tag = three ? (three[2] ? 'new' : null) : (outdated ? 'outdated' : null)
    values.push([id, proof?.entry ?? null, proof?.expires ?? null, confidenceShown(confidence.get(id)!), three?.[0] ?? null, three?.[1] ?? null,
      tag, Number(label === PEOPLE), n?.connections ?? null,
      n ? proof!.total! / TRUST.reportUnit : null, n ? shown(n.judgment) : null])
    if (values.length === 500) {
      yield { table: 'numbers', values }
      values = []
    }
  }
  if (values.length) yield { table: 'numbers', values }
  values = []
  const scores = new Map<string, number>()
  for (const [market, ids] of markets) {
    const { ratings } = ratingsOf(ids, reviews.get(market) ?? [], voices)
    for (const [id, r] of ratings) {
      if (r.order !== null) scores.set(id, r.order)
      values.push([id, r.value === null ? null : ratingShown(r.value), r.count, r.order])
      if (values.length === 500) {
        yield { table: 'ratings', values }
        values = []
      }
    }
  }
  if (values.length) yield { table: 'ratings', values }
  values = []
  for (const l of listings) {
    values.push([String(l.market), scores.get(String(l.profile_id)) ?? 0, Number(l.n)])
    if (values.length === 500) {
      yield { table: 'top', values }
      values = []
    }
  }
  if (values.length) yield { table: 'top', values }

  const { time, days } = job
  const key = indexKey(job.secret)
  function sign(kind: Kind, lines: Line[], labels?: string[]) {
    // Both maps are in profile id order. A change below the rounding step changes no line.
    const hash = createHash('sha256').update(JSON.stringify([key.key, kind, days, labels]))
    for (const line of lines) hash.update(JSON.stringify(line))
    const digest = hash.digest('hex')
    const old = previous.find((s) => s.kind === kind)
    if (old && old.digest === digest && time < Number(old.time) + job.renew * DAY) return
    const bytes = listBytes(key, { kind, time, days, lines, labels })
    signed.push({ kind, time, days, lines: lines.length, digest, bytes })
  }
  const { on } = sharesOf(reports, voices)
  sign('reports', Array.from(on, ([profileId, sum]) => ({ profileId, numbers: [inUnits(sum)] })), job.labels)
  sign('trust', trust)
  return { settled, rounds, due, signed }
}

// A reply asks for the next batch, so the message queue cannot fill with the whole result.
let running: Generator<Batch, Finish> | undefined
parentPort!.on('message', (job: Job | null) => {
  if (job) running = calculate(job)
  const { done, value } = running!.next()
  if (done) {
    running = undefined
    parentPort!.postMessage(value, value.signed.map((s) => s.bytes.buffer as ArrayBuffer))
  } else parentPort!.postMessage(value)
})
