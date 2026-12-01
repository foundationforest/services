// What decides which profiles count here. A profile counts when its profile entry has a label this
// index counts, and carries a verification that:
//
//   1. is a verification's shape (the standard's `verificationCheck`, for this profile's address);
//   2. names a key lists/verifiers.json lists;
//   3. carries the verifier name that list gives the key;
//   4. is for the profile's own label;
//   5. checks (the proofs package's `checkVerification`);
//   6. was first seen by this index no later than the key's `until`, when the list gives one.
//
// Two kinds of label count, as the profile entry states it (label.ts): a market profile's,
// `<market>/<role>`, a market in the directory and one of that market's roles; and People's,
// `people`, the markets' one label outside any market.
//
// A counted profile's badge is 1 - prod(1 - c) over the confidences of the keys its verifications
// count for, each key once (rank.ts): the chance that at least one of its checks holds. When this
// index first saw each is kept by the profile's key and the verifier's key, one row for each pair.

import { createHash } from 'node:crypto'

import { hex, proofsOf, verificationCheck } from '@foundationforest/folders'
import { type Markets, PEOPLE } from '@foundationforest/markets'
import { checkVerification } from '@foundationforest/proofs'

import type { ListedKey } from './lists.ts'
import { badgeOf } from './rank.ts'
import type { Store } from './store.ts'

/** One check a counted profile passed: the verifier's name, its key, and what the pages call its check. */
export type Check = { verifier: string; key: string; label: string }

/** A verification on a profile entry, and what this index made of it. */
export type VerificationResult = { circuit: 'verification'; verifier: string | null; key: string | null; label: string | null; result: string }

/** Which kind of profile a profile entry makes, by its label, when it is one this index counts. */
export type Kind = 'market' | 'people'

export type Filtered = {
  counted: boolean
  /** Its kind, by its profile entry's label, whether it counts or not; null for a label this index does not count. */
  kind: Kind | null
  /** From 0 to 1, from the keys its verifications count for. */
  badge: number
  checks: Check[]
  /** By the proof's place in the profile entry's `proofs`. */
  verifications: Map<number, VerificationResult>
}

/** A profile as the profiles table holds it: its label, and a market profile's market and role, the label's halves. */
export type Profile = { address: string; body: { [key: string]: unknown }; market: string | null; role: string | null; label: string | null }

/** A profile's label and kind, when it has one this index counts; else why not. */
export function labelOf(profile: Pick<Profile, 'market' | 'role' | 'label'>, markets: Markets): { label: string; kind: Kind } | { why: string } {
  const { market, role, label } = profile
  if (label === null) return { why: 'its profile entry states no label' }
  if (label === PEOPLE) return { label, kind: 'people' }
  if (market === null) return { why: `this profile's label, ${label}, is not ${PEOPLE}, the one label outside a market this index counts` }
  const m = markets.market(market)
  if (m && m.roles.some((r) => r.role === role)) return { label, kind: 'market' }
  return { why: `this profile's market and role, ${label}, are not a market and one of its roles in the directory` }
}

export const COUNTS = 'counts'

/** A check's answer, kept by a hash of everything it took, so a proof is checked once. */
export async function checkedOnce(store: Store, what: unknown[], check: () => Promise<boolean>): Promise<boolean> {
  const hash = createHash('sha256').update(JSON.stringify(what)).digest('hex')
  const held = store.db.prepare('select ok from checked where hash = ?').get(hash) as { ok: number } | undefined
  if (held) return held.ok === 1
  const ok = await check()
  store.db.prepare('insert or replace into checked (hash, ok) values (?, ?)').run(hash, ok ? 1 : 0)
  return ok
}

/** When this index first saw a checked verification of this key on this profile: now, the first time. */
function firstSeen(store: Store, profile: string, key: string, now: number): number {
  store.db.prepare('insert or ignore into seen (profile, key, first) values (?, ?, ?)').run(profile, key, now)
  return (store.db.prepare('select first from seen where profile = ? and key = ?').get(profile, key) as { first: number }).first
}

export async function filter(store: Store, profile: Profile, keys: ListedKey[], markets: Markets, now: number): Promise<Filtered> {
  const labelled = labelOf(profile, markets)
  const out: Filtered = { counted: false, kind: 'kind' in labelled ? labelled.kind : null, badge: 0, checks: [], verifications: new Map() }
  const confidences = new Map<string, number>()
  const label = 'label' in labelled ? labelled.label : null

  for (const [i, proof] of proofsOf(profile.body as never).entries()) {
    if (proof.circuit !== 'verification') continue
    const v = verificationCheck(proof, profile.address)
    const said = (result: string): VerificationResult => ({
      circuit: 'verification',
      verifier: typeof proof.verifierName === 'string' ? proof.verifierName : null,
      key: typeof proof.verifier === 'string' ? proof.verifier : null,
      label: typeof proof.label === 'string' ? proof.label : null,
      result,
    })
    const listed = v && keys.find((k) => k.key === v.verifier)
    let result: string
    if (!v) result = "it is not a verification's shape"
    else if ('why' in labelled) result = labelled.why
    else if (!listed) result = 'its key is not one this index lists'
    else if (v.verifierName !== listed.verifier) result = `its verifier name is not ${listed.verifier}, the name this index lists for its key`
    else if (v.label !== label) result = `its label is not ${label}, this profile's own`
    else if (!(await checkedOnce(store, ['verification', v.verifier, v.verifierName, v.label, v.profile, hex.encode(v.proof)], () => checkVerification(v)))) {
      result = 'it does not check'
    } else {
      const first = firstSeen(store, profile.address, v.verifier, now)
      if (listed.until !== undefined && first > listed.until) {
        result = `this index first saw it after ${new Date(listed.until).toISOString()}, when its key stopped counting here`
      } else {
        result = COUNTS
        out.counted = true
        confidences.set(listed.key, listed.confidence)
        if (!out.checks.some((c) => c.key === listed.key)) out.checks.push({ verifier: listed.verifier, key: listed.key, label: listed.label })
      }
    }
    out.verifications.set(i, said(result))
  }
  out.badge = badgeOf([...confidences.values()])
  return out
}
