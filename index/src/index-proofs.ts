// Keep the current proof with the folder's decision, then do the slow check outside the
// transaction. A pending check survives a stop. The signing in the proof is all the history
// needed, even if the index has since signed another list.
import { setImmediate as turn } from 'node:timers/promises'
import { type Entry, isDelete, readEntry } from '@foundationforest/hosts'
import { checkReportsProof, checkTrustProof } from '@foundationforest/indexes'
import { PEOPLE } from '@foundationforest/shapes'
import type { WriterState } from './feedback.ts'
import { REPORTS, TRUST_PROOFS, proofKind } from './paths.ts'
import type { Store } from './store.ts'
import { TRUST } from './trust.ts'

export const DAY = 86_400_000

/** Called after changing a folder. Look for at most one other folder with each id. */
export function updateTotals(s: Store, had: boolean, has: boolean, before: string | null, after: string | null): void {
  if (had === has && before === after) return
  const gone = before !== null && !s.get('SELECT 1 FROM folders WHERE profile_id = ? LIMIT 1', before)
  const first = after !== null && !s.get('SELECT 1 FROM folders WHERE profile_id = ? LIMIT 1 OFFSET 1', after)
  s.run('UPDATE totals SET folders = folders + ?, counted = counted + ?, ids = ids + ?', Number(has) - Number(had), Number(after !== null) - Number(before !== null), Number(first) - Number(gone))
  if (before !== after) s.run('UPDATE worked_out SET dirty = 1')
}

export function keepIndexProofs(s: Store, key: string, folder: string, paths: string[], current: Map<string, Entry>, state: WriterState, again: boolean): void {
  const { label, profileId } = state
  const touched = new Set(paths.filter(proofKind))
  if (again) {
    // A folder can hold any number of other keys. Only these two paths depend on its identity.
    for (const r of s.all('SELECT path, entry FROM index_proofs WHERE folder = ? AND path IN (?, ?)', folder, REPORTS + key, TRUST_PROOFS + key)) {
      const path = String(r.path)
      if (touched.has(path)) continue
      const held = s.get('SELECT bytes FROM entries WHERE folder = ? AND path = ? AND id = ? LIMIT 1', folder, path, r.entry)
      if (held) current.set(path, readEntry(held.bytes as Uint8Array))
      touched.add(path)
    }
  }
  for (const path of touched) {
    const e = current.get(path)
    const prev = s.get('SELECT entry, label, profile_id, why FROM index_proofs WHERE folder = ? AND path = ?', folder, path)
    const own = path.endsWith('/' + key)
    if (prev && e && e.id === prev.entry && prev.label === label && prev.profile_id === profileId && own === (prev.why !== 'key')) continue
    s.run('DELETE FROM index_proofs WHERE folder = ? AND path = ?', folder, path)
    s.run('UPDATE worked_out SET dirty = 1')
    if (!e || isDelete(e)) continue
    const why = !own ? 'key' : !state.counts ? 'folder' : e.fields.locked !== undefined ? 'locked' :
      (proofKind(path) === 'reports') !== (label === PEOPLE) ? 'label' : 'pending'
    s.run('INSERT INTO index_proofs (folder, path, entry, time, label, profile_id, why) VALUES (?, ?, ?, ?, ?, ?, ?)', folder, path, e.id, e.fields.time, label, profileId, why)
  }
}

/** Never trust a profile id supplied in the body. It comes from this folder's verification. */
export async function checkPending(s: Store, labels: string[], stop: AbortSignal): Promise<void> {
  while (!stop.aborted) {
    const r = s.get("SELECT * FROM index_proofs WHERE why = 'pending' LIMIT 1")
    if (!r) return
    const folder = String(r.folder), path = String(r.path), label = String(r.label)
    const held = s.get('SELECT bytes FROM entries WHERE folder = ? AND path = ? AND id = ? LIMIT 1', folder, path, r.entry)
    if (!held) throw new Error('a pending proof has no entry')
    const input = { folder, path, label, profileId: String(r.profile_id), body: readEntry(held.bytes as Uint8Array).fields.body }
    const reports = proofKind(path) === 'reports'
    const answer = reports ? await checkReportsProof(input) : await checkTrustProof(input)
    const holds = answer && 'time' in answer ? answer : null
    let why: string | null = !answer ? 'proof' : 'unknownVersion' in answer ? 'version' : null
    if (holds && 'numbers' in holds) {
      const [trust, voice, isNew] = holds.numbers
      if (!labels.includes(label)) why = 'label'
      else if (holds.from !== PEOPLE) why = 'from'
      else if ([trust!, voice!].some((n) => n < 0 || n > 100 || n % TRUST.roundTo !== 0) || (isNew !== 0 && isNew !== 1)) why = 'numbers'
    }
    s.run('UPDATE index_proofs SET answer = ?, why = ?, signing = ?, expires = ? WHERE folder = ? AND path = ?',
      JSON.stringify(answer), why, holds?.time ?? null, holds ? holds.time + holds.days * DAY : null, folder, path)
    await turn()
  }
}
