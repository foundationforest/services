// Working a folder out again from the entries held for it: the standard's `viewFolder` (which checks
// every signature, and picks the entry that counts at each path), then each current verification
// proof against this index's verifier list, with the standard's `checkVerificationProof`. The answer
// is written in one transaction with the end of the folder's touched mark.
//
// A folder counts when, in this order, each holds; else `why` is the first that does not:
//
//   profile     it has a current profile entry (one the main key signed)
//   deleted     that profile entry is not a delete
//   elsewhere   it names a host this index reads
//   unverified  a verification proof of it counts
//   profiles    every proof that counts gives the same profile id
//
// A proof counts when its key is listed (else `key`), it holds by the standard's check (else
// `version`, for a version the check does not know, or `proof`), it carries the name the list gives
// its key (else `name`), and it was first seen at or before its key's `until`, if any (else `until`).
// A proof's check depends only on its entry and the folder's label, so it is kept by both and made
// once (about 17 ms); what the list says is applied to it each time. Each count of a folder, its
// proofs, its `seen` rows and the end of its touched mark are one transaction.

import { createHash } from 'node:crypto'
import { type Entry, MAX_FUTURE_MS, hostsOf, isDelete, readEntry, viewFolder } from '@foundationforest/hosts'
import { checkVerificationProof } from '@foundationforest/verifiers'
import { base64urlnopad } from '@scure/base'
import type { Verifier } from './lists.ts'
import { PROOFS } from './paths.ts'
import type { Store } from './store.ts'

/** Why a folder does not count, in the order checked. */
export const FOLDER_WHYS = ['profile', 'deleted', 'elsewhere', 'unverified', 'profiles'] as const
/** Why a proof does not count, in the order checked. */
export const PROOF_WHYS = ['key', 'version', 'proof', 'name', 'until'] as const
export type FolderWhy = (typeof FOLDER_WHYS)[number]
export type ProofWhy = (typeof PROOF_WHYS)[number]
/** The check's own answer: it holds, the version is one it does not know, or it does not hold. */
type Checked = 'holds' | 'version' | 'proof'

/** A current proof: its entry, and what the check said, kept by entry and label. */
type Proof = { path: string; key: string; entry: Entry; label: string | null; checked: Checked | null; profileId: string | null }

/** Every folder touched, worked out again; `stop` ends it between two folders. */
export async function countTouched(store: Store, hosts: string[], verifiers: Verifier[], now: number, stop?: AbortSignal): Promise<void> {
  const listed = new Map(verifiers.map((v) => [v.key, v]))
  for (const { folder } of store.all('SELECT folder FROM touched ORDER BY folder')) {
    if (stop?.aborted) return
    await countFolder(store, String(folder), hosts, listed, now)
  }
}

async function countFolder(store: Store, folder: string, hosts: string[], listed: Map<string, Verifier>, now: number): Promise<void> {
  const rows = store.all('SELECT id, path, bytes FROM entries WHERE folder = ?', folder)
  if (!rows.length) {
    store.tx(() => {
      store.run('DELETE FROM folders WHERE folder = ?', folder)
      store.run('DELETE FROM proofs WHERE folder = ?', folder)
      store.run('DELETE FROM touched WHERE folder = ?', folder)
    })
    return
  }
  const entries = rows.map((r) => readEntry(r.bytes as Uint8Array))
  const view = viewFolder(folder, entries, now)
  const profile = view.profile
  const body = profile?.fields.body
  const live = profile !== null && !isDelete(profile)
  const label = typeof body?.label === 'string' ? body.label : null

  const proofs: Proof[] = []
  if (live) {
    for (const [path, e] of view.current) {
      if (!path.startsWith(PROOFS) || isDelete(e)) continue
      proofs.push(await check(store, folder, path, e, label, listed))
    }
  }
  const pathOf = new Map(entries.map((e) => [e.id, e.fields.path]))
  const ignored = [...view.ignored].map(([entry, why]) => ({ entry, path: pathOf.get(entry)!, why }))
  const ahead = entries.filter((e) => view.ignored.get(e.id) === 'future').map((e) => e.fields.time - MAX_FUTURE_MS)
  const due = ahead.length ? Math.min(...ahead) : null

  store.tx(() => {
    const rows = proofs.map((p) => proofRow(store, folder, p, listed))
    const ids = new Set(rows.filter((p) => p.why === null).map((p) => p.profileId))
    const why: FolderWhy | null = !profile ? 'profile' : !live ? 'deleted' : !hostsOf(body).some((h) => hosts.includes(h)) ? 'elsewhere' : !ids.size ? 'unverified' : ids.size > 1 ? 'profiles' : null
    store.run(
      `INSERT INTO folders (folder, counts, why, profile_id, profile, time, label, hosts, ignored, due) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (folder) DO UPDATE SET counts = excluded.counts, why = excluded.why, profile_id = excluded.profile_id, profile = excluded.profile,
         time = excluded.time, label = excluded.label, hosts = excluded.hosts, ignored = excluded.ignored, due = excluded.due`,
      folder,
      why === null ? 1 : 0,
      why,
      why === null ? [...ids][0]! : null,
      profile?.id ?? null,
      profile?.fields.time ?? null,
      label,
      JSON.stringify(hostsOf(body)),
      JSON.stringify(ignored),
      due,
    )
    store.run('DELETE FROM proofs WHERE folder = ?', folder)
    for (const p of rows) {
      store.run('INSERT INTO proofs (folder, path, entry, time, label, checked, name, profile_id, seen, why) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', folder, p.path, p.entry, p.time, p.label, p.checked, p.name, p.profileId, p.seen, p.why)
    }
    store.run('DELETE FROM touched WHERE folder = ?', folder)
  })
}

/** A current proof entry, its check kept from before when it is the same entry for the same label. */
async function check(store: Store, folder: string, path: string, e: Entry, label: string | null, listed: Map<string, Verifier>): Promise<Proof> {
  const key = path.slice(PROOFS.length)
  const before = store.get('SELECT entry, label, checked, profile_id FROM proofs WHERE folder = ? AND path = ?', folder, path)
  if (before && before.entry === e.id && before.label === label && before.checked !== null) {
    return { path, key, entry: e, label, checked: before.checked as Checked, profileId: (before.profile_id as string | null) ?? null }
  }
  if (!listed.has(key)) return { path, key, entry: e, label, checked: null, profileId: null }
  const answer = label === null ? null : await checkVerificationProof({ path, body: e.fields.body, folder, label })
  return { path, key, entry: e, label, checked: answer === null ? 'proof' : 'unknownVersion' in answer ? 'version' : 'holds', profileId: answer !== null && 'profileId' in answer ? answer.profileId : null }
}

/**
 * A proof as `proofs` keeps it, with why it does not count. A proof that holds is remembered in
 * `seen`, if it is not already, as first seen when its entry was first read from a host: so a proof
 * no check ever held is never remembered, and one saved again in a new entry keeps its first time.
 */
function proofRow(store: Store, folder: string, p: Proof, listed: Map<string, Verifier>) {
  const e = p.entry
  const verifier = listed.get(p.key)
  const name = typeof e.fields.body?.name === 'string' ? e.fields.body.name : null
  const proof = proofOf(p.path, e)
  if (p.checked === 'holds' && proof) {
    store.run('INSERT OR IGNORE INTO seen (key, proof, first) SELECT ?, ?, min(read) FROM entries WHERE folder = ? AND path = ? AND id = ?', proof.key, proof.hash, folder, p.path, e.id)
  }
  const row = proof && store.get('SELECT first FROM seen WHERE key = ? AND proof = ?', proof.key, proof.hash)
  const seen = row ? Number(row.first) : null
  const why: ProofWhy | null = !verifier ? 'key' : p.checked !== 'holds' ? (p.checked as 'version' | 'proof') : name !== verifier.name ? 'name' : verifier.until !== undefined && (seen === null || seen > verifier.until) ? 'until' : null
  return { path: p.path, entry: e.id, time: e.fields.time, label: p.label, checked: p.checked, name, profileId: p.profileId, seen, why }
}

/**
 * A verification proof's key and the SHA-256 of its 256 bytes, in hex, as `seen` keeps it, for an
 * entry at `proof/verification/<key>` whose body carries a proof in its one spelling; else null.
 */
export function proofOf(path: string, e: Entry): { key: string; hash: string } | null {
  const key = path.startsWith(PROOFS) ? path.slice(PROOFS.length) : ''
  const proof = e.fields.body?.proof
  if (!/^[0-9a-f]{64}$/.test(key) || typeof proof !== 'string' || !/^[A-Za-z0-9_-]{342}$/.test(proof)) return null
  let bytes: Uint8Array
  try {
    bytes = base64urlnopad.decode(proof)
  } catch {
    return null
  }
  if (bytes.length !== 256) return null
  return { key, hash: createHash('sha256').update(bytes).digest('hex') }
}
