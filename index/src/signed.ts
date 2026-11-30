// What this index signs: its two lists, in the standard's shape (proofs/, The lists an index
// publishes), and the proofs people make on them.
//
//   - The reports list: one leaf for each counted market profile with counted reports, its one
//     number what they add up to, in whole numbers of 1/reportUnit of a report. A signing stands for
//     the labels a reports proof on it must walk: every label the markets have ever had, but
//     personal, whose reports this index adds itself (pass.ts).
//   - The trust list: one leaf for each person with numbers, their trust, their voice, each 0 to 100
//     rounded, and New, 1 or 0, in that order.
//   - Each built with the proofs package's `buildList`, its root signed with the index's key over
//     its `signedBytes(root, time)`. Signed again only when the leaves or the labels change, and at
//     the first pass even with no leaf, so the first person can prove. One root can be signed more
//     than once, when the labels change and no leaf does, or when a list comes back to what it was,
//     so a signing is kept by its list and its time, each with its own labels. Each list's signings
//     are kept until they are older than its window, and its newest for good.
//
// A proof counts when it names this index, the signing it names by its root and its time (which
// the index's signature covers) is that list's newest or one made within the list's window, and it
// checks; a reports proof walks exactly the labels its signing stood for, and a trust proof copies
// from the label personal. Each check's answer is kept (filter.ts, checkedOnce). This index knows
// only its own lists.

import { packSignature, pointOf, signBytes } from '@foundationforest/keys'
import { b64u, hex, type Key, reportsCheck, trustCheck } from '@foundationforest/folders'
import { PERSONAL } from '@foundationforest/markets'
import { REPORTS_WIDTH, TRUST_WIDTH, buildList, checkReports, checkTrust, signedBytes, toBytes32 } from '@foundationforest/proofs'

import { checkedOnce, COUNTS } from './filter.ts'
import type { Store } from './store.ts'

export type ListName = 'reports' | 'trust'
export const WIDTH: { [list in ListName]: number } = { reports: REPORTS_WIDTH, trust: TRUST_WIDTH }

/** A leaf as this index serves it: a profile's address and its numbers, whole, below 2^32. */
export type Leaf = { profile: string; numbers: number[] }
/** One signing of a list: its root as 32 bytes in lowercase hex, the form a proof carries it in, the time signed, the signature, and how many leaves. */
export type Signing = { root: string; time: number; signature: string; labels: string[] | null; leaves: number }

export const DAY_MS = 24 * 60 * 60 * 1000

type Stored = { root: string; time: number; signature: string; labels: string | null; leaves: number }
const signingOf = (r: Stored): Signing => ({ root: r.root, time: r.time, signature: r.signature, labels: r.labels === null ? null : (JSON.parse(r.labels) as string[]), leaves: r.leaves })

/** A list's newest signing, or null before the first. */
export function newestSigning(store: Store, list: ListName): Signing | null {
  const found = store.db.prepare('select root, time, signature, labels, leaves from signed where list = ? order by time desc limit 1').get(list) as Stored | undefined
  return found ? signingOf(found) : null
}

/** The newest signing's leaves, in order of address. */
export function listedLeaves(store: Store, list: ListName): Leaf[] {
  return (store.db.prepare('select profile, numbers from listed where list = ? order by n').all(list) as Array<{ profile: string; numbers: string }>).map((l) => ({ profile: l.profile, numbers: JSON.parse(l.numbers) as number[] }))
}

const byAddress = (a: Leaf, b: Leaf) => (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0)

/**
 * The list for these leaves, with these labels (null for the trust list): its newest signing kept
 * when neither changed, else signed anew at `now`, or just after the newest. Signings older than
 * `keepDays` but the newest go.
 */
export function signList(store: Store, key: Key, list: ListName, given: Leaf[], labels: string[] | null, keepDays: number, now: number): Signing {
  const leaves = [...given].sort(byAddress)
  const newest = newestSigning(store, list)
  const same = newest && JSON.stringify(listedLeaves(store, list)) === JSON.stringify(leaves) && JSON.stringify(newest.labels) === JSON.stringify(labels)
  if (same) return newest
  const built = buildList(
    leaves.map((l) => ({ profile: pointOf(l.profile), numbers: l.numbers.map((n) => BigInt(n)) })),
    WIDTH[list],
  )
  const time = Math.max(now, (newest?.time ?? 0) + 1)
  const signing: Signing = {
    root: hex.encode(toBytes32(built.root)),
    time,
    signature: b64u.encode(packSignature(signBytes(key.scalar, signedBytes(built.root, time)))),
    labels,
    leaves: leaves.length,
  }
  store.tx(() => {
    store.db.prepare('insert into signed (list, root, time, signature, labels, leaves) values (?, ?, ?, ?, ?, ?)').run(list, signing.root, signing.time, signing.signature, labels === null ? null : JSON.stringify(labels), signing.leaves)
    store.db.prepare('delete from signed where list = ? and time < ? and time < ?').run(list, now - keepDays * DAY_MS, time)
    store.db.prepare('delete from listed where list = ?').run(list)
    const put = store.db.prepare('insert into listed (list, n, profile, numbers) values (?, ?, ?, ?)')
    leaves.forEach((l, n) => put.run(list, n, l.profile, JSON.stringify(l.numbers)))
  })
  return signing
}

/** The signing a proof names, by its root and time, when this index made it and it still counts at `now`: the list's newest, or one within `days`. */
function countingSigning(store: Store, list: ListName, root: string, time: number, days: number, now: number): { signing: Signing | null; why?: string } {
  const found = store.db.prepare('select root, time, signature, labels, leaves from signed where list = ? and root = ? and time = ?').get(list, root, time) as Stored | undefined
  const old = `its root is neither this index's newest ${list} list nor one it signed in the last ${days} days`
  // A signing past its window but the newest is no longer kept, so one not found that names such a time is old.
  if (!found) return { signing: null, why: time < now - days * DAY_MS ? old : `its root and time are not a signing of this index's ${list} list` }
  if (found.time !== newestSigning(store, list)!.time && found.time < now - days * DAY_MS) return { signing: null, why: old }
  return { signing: signingOf(found) }
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x))

/** A reports proof on a profile entry, and what this index made of it. */
export type ReportsResult = { circuit: 'reports'; index: string | null; time: number | null; total: number | null; result: string }

/** What a reports proof on the personal profile `profile` says, against this index's reports list. */
export async function reportsProof(store: Store, profile: string, proof: { [key: string]: unknown }, self: string, days: number, now: number): Promise<ReportsResult> {
  const r = reportsCheck(proof, profile)
  const said = (result: string): ReportsResult => ({
    circuit: 'reports',
    index: typeof proof.index === 'string' ? proof.index : null,
    time: Number.isSafeInteger(proof.time) ? (proof.time as number) : null,
    total: Number.isSafeInteger(proof.total) ? (proof.total as number) : null,
    result,
  })
  if (!r) return said("it is not a reports proof's shape")
  if (r.index !== self) return said('it names another index: this index counts only proofs on its own lists')
  const { signing, why } = countingSigning(store, 'reports', hex.encode(toBytes32(r.root)), r.time as number, days, now)
  if (!signing) return said(why!)
  const walked = r.slices.flatMap((s) => s.labels)
  if (!sameSet(walked, signing.labels!)) return said('it walks other labels than the ones its root stood for: every label the markets have had, but personal, each once')
  const what = ['reports', r.index, r.root.toString(), r.time, hex.encode(r.signature), r.total.toString(), r.profile, signing.labels, r.slices.map((s) => [s.labels, s.total.toString(), hex.encode(s.proof)])]
  const ok = await checkedOnce(store, what, () => checkReports({ slices: r.slices, total: r.total, root: r.root, profile: r.profile, index: r.index, time: r.time, signature: r.signature, labels: signing.labels! }))
  return said(ok ? COUNTS : 'it does not check')
}

/** A trust proof on a profile entry, and what this index made of it: `numbers` the trust, voice and New it copied. */
export type TrustResult = { circuit: 'trust'; index: string | null; time: number | null; label: string | null; numbers: number[] | null; result: string }

/** What a trust proof on the market profile `profile` says, against this index's trust list. */
export async function trustProof(store: Store, profile: string, proof: { [key: string]: unknown }, self: string, days: number, now: number): Promise<TrustResult> {
  const t = trustCheck(proof, profile)
  const said = (result: string): TrustResult => ({
    circuit: 'trust',
    index: typeof proof.index === 'string' ? proof.index : null,
    time: Number.isSafeInteger(proof.time) ? (proof.time as number) : null,
    label: typeof proof.label === 'string' ? proof.label : null,
    numbers: Array.isArray(proof.numbers) && proof.numbers.every((n) => Number.isSafeInteger(n)) ? (proof.numbers as number[]) : null,
    result,
  })
  if (!t) return said("it is not a trust proof's shape")
  if (t.index !== self) return said('it names another index: this index counts only proofs on its own lists')
  if (t.label !== PERSONAL) return said(`it copies from the label ${t.label}: this index counts only a trust proof copied from personal`)
  const { signing, why } = countingSigning(store, 'trust', hex.encode(toBytes32(t.root)), t.time as number, days, now)
  if (!signing) return said(why!)
  const what = ['trust', t.index, t.root.toString(), t.time, hex.encode(t.signature), t.label, t.numbers.map(String), t.profile, hex.encode(t.proof)]
  const ok = await checkedOnce(store, what, () => checkTrust({ proof: t.proof, label: t.label, numbers: t.numbers, root: t.root, profile: t.profile, index: t.index, time: t.time, signature: t.signature }))
  return said(ok ? COUNTS : 'it does not check')
}
