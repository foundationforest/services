// The writer stages one calculation beside the published one. A stop, a failed signing
// or a round limit cannot expose half of either. No transaction spans an await.
import { setImmediate as turn } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import { indexKey, type Kind } from '@foundationforest/indexes'
import type { Batch, Finish, Job } from './calculate.ts'
import { DAY } from './index-proofs.ts'
import type { Store } from './store.ts'

const insert = {
  numbers: 'INSERT INTO numbers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ratings: 'INSERT INTO ratings VALUES (?, ?, ?, ?, ?)',
  top: 'INSERT INTO top VALUES (?, ?, ?, ?)',
}

/** A stop can leave work on either side of the published generation. */
async function discard(s: Store, stop: AbortSignal): Promise<void> {
  const active = s.get('SELECT generation FROM worked_out')!.generation
  for (const table of ['numbers', 'ratings', 'top']) {
    const id = table === 'top' ? 'n' : 'profile_id'
    for (const op of ['<', '>']) {
      const sql = `DELETE FROM ${table} WHERE (generation, ${id}) IN
        (SELECT generation, ${id} FROM ${table} WHERE generation ${op} ? LIMIT 500)`
      while (!stop.aborted && s.run(sql, active)) await turn()
    }
  }
}

export class Publication {
  readonly key: string
  readonly lists = new Map<Kind, Uint8Array>()
  private worker?: Worker
  private readonly secret: Uint8Array

  constructor(s: Store, secret: Uint8Array) {
    const key = indexKey(secret)
    this.secret = key.secret
    this.key = key.key
    if (s.get('SELECT key FROM worked_out')!.key !== this.key) {
      s.tx(() => {
        s.run('DELETE FROM signed_lists')
        // Skip the next generation too. A stop may have left part of it in the file.
        s.run('UPDATE worked_out SET generation = generation + 2, key = ?, dirty = 1, valid = NULL, time = NULL, due = NULL, settled = NULL, rounds = NULL', this.key)
        s.run('INSERT OR IGNORE INTO touched SELECT folder FROM index_proofs')
      })
    }
    for (const r of s.all('SELECT kind, bytes FROM signed_lists')) this.lists.set(r.kind as Kind, r.bytes as Uint8Array)
  }

  /** First ms after a proof's last day, a future signing's time, or a renewal. */
  next(s: Store, renew: number): number {
    const state = s.get('SELECT due, settled FROM worked_out')!
    const sign = state.settled === 1 ? s.get('SELECT min(time) AS t FROM signed_lists')!.t : null
    return Math.min(Number(state.due ?? Infinity), sign === null ? Infinity : Number(sign) + renew * DAY)
  }

  async publish(s: Store, job: Omit<Job, 'file' | 'secret'>, stop: AbortSignal, now: () => number): Promise<void> {
    const state = s.get('SELECT * FROM worked_out')!
    if (stop.aborted || (!state.dirty && job.time >= Number(state.time) && job.time < this.next(s, job.renew))) return
    await discard(s, stop)
    if (stop.aborted) return
    const generation = Number(state.generation) + 1
    const result = await this.calculate(s, generation, { ...job, file: s.file, secret: this.secret }, stop)
    if (!result || stop.aborted) return
    const { settled, rounds, due, signed } = result
    // A deadline crossed mid-calculation. The work was for a time that has passed.
    if (due !== null && due <= now()) {
      s.run('UPDATE worked_out SET dirty = 1')
      return
    }
    s.tx(() => {
      if (settled) {
        for (const l of signed) s.run('INSERT OR REPLACE INTO signed_lists VALUES (?, ?, ?, ?, ?, ?)', l.kind, l.time, l.days, l.lines, l.digest, l.bytes)
        s.run('UPDATE worked_out SET generation = ?, valid = ?', generation, due)
      }
      s.run('UPDATE worked_out SET dirty = 0, time = ?, due = ?, settled = ?, rounds = ?', job.time, due, Number(settled), rounds)
    })
    for (const l of signed) this.lists.set(l.kind, l.bytes)
    await discard(s, stop)
  }

  private calculate(s: Store, generation: number, job: Job, stop: AbortSignal): Promise<Finish | null> {
    const worker = this.worker ??= new Worker(new URL('./calculate.ts', import.meta.url))
    return new Promise((resolve, reject) => {
      const end = () => {
        worker.off('message', receive)
        worker.off('error', fail)
        worker.off('exit', exited)
      }
      const fail = (err: Error) => {
        end()
        this.worker = undefined
        void worker.terminate()
        reject(err)
      }
      const exited = () => {
        end()
        this.worker = undefined
        if (stop.aborted) resolve(null)
        else reject(new Error('calculation stopped'))
      }
      const receive = (r: Batch | Finish) => {
        if (stop.aborted) return
        if ('settled' in r) {
          end()
          resolve(r)
          return
        }
        try {
          s.tx(() => {
            for (const values of r.values) s.run(insert[r.table], generation, ...values)
          })
          worker.postMessage(null)
        } catch (err) {
          fail(err as Error)
        }
      }
      worker.on('message', receive).once('error', fail).once('exit', exited)
      worker.postMessage(job)
    })
  }

  async close(): Promise<void> {
    await this.worker?.terminate()
  }
}

/** One indexed lookup, shared by the two listing routes and the profile itself. */
export function by(s: Store, id: string | null, detail = false) {
  const r = id === null ? null : s.get(`SELECT n.*, r.value, r.count, w.valid FROM worked_out w
    JOIN numbers n ON n.generation = w.generation AND n.profile_id = ?
    LEFT JOIN ratings r ON r.generation = n.generation AND r.profile_id = n.profile_id`, id)
  // A late count must never let an expired voice keep weighing on a rating or a connection.
  // Confidence has no such deadline. Neither does a market's own still fresh trust proof.
  const now = s.now()
  const late = r?.valid != null && now >= Number(r.valid)
  const expired = r?.expires != null && now > Number(r.expires)
  const show = r && !expired && (!late || r.people === 0)
  return {
    confidence: r?.confidence ?? null, trust: show ? r.trust : null, voice: show ? r.voice : null,
    tag: expired || r?.tag === 'outdated' ? 'outdated' : show ? r.tag : null,
    rating: !late && r?.count ? { value: r.value, count: r.count } : null,
    ...(detail && r?.people === 1 && { connections: show ? r.connections : null, reports: show ? r.reports : null, judgment: show ? r.judgment : null }),
  }
}
