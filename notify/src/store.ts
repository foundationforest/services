// What this service keeps, in one SQLite file (node:sqlite), DATA_DIR/notify/notify.sqlite: a folder
// of its own inside DATA_DIR, so files another program left there stay as they are. The README's
// What it keeps lists each table and column (test/readme.test.ts holds the two together).
//
//   emails     each email asked for: its zone and language, the hash of the app's secret, when it
//              was confirmed, when its newest confirmation message was sent, and the local day of
//              the last news email
//   addresses  each address: its email, whether it has news, and when the app last said it was
//              seen, for the quiet time after it
//   confirms   how many confirmation messages Resend took or did not answer on one day (UTC), over
//              all emails: one row, till the round after that day
//   asks       when each email was last sent a confirmation message, by a keyed hash of the email
//              alone, for a day, so the day between two messages holds after the email is removed
//   waitlist   each email left on the waitlist for free face checks, and when it was added, till its
//              one email goes
//
// A copy of the file taken at any moment opens: a rollback journal (`journal_mode = DELETE`) with
// `synchronous = FULL`. What it deletes is overwritten in the file (`secure_delete`). The waitlist's
// one email is sent by a command run beside the service (send-waitlist.ts), a second process on the
// same file: each waits up to `BUSY_MS` for the other's transaction to end.

import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'

/** Marks the file as this service's, "Fntf". */
const APPLICATION_ID = 0x466e7466

/** Layout 1. A later step is added at the end of LAYOUTS and never changes one already there. */
const FIRST = `
  CREATE TABLE emails (
    email TEXT PRIMARY KEY,
    zone TEXT NOT NULL,
    lang TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    confirmed INTEGER,
    asked INTEGER NOT NULL,
    sent TEXT
  ) WITHOUT ROWID;
  CREATE TABLE addresses (address TEXT PRIMARY KEY, email TEXT NOT NULL, news INTEGER NOT NULL) WITHOUT ROWID;
  CREATE INDEX addresses_of ON addresses (email);
  CREATE TABLE confirms (day TEXT NOT NULL, count INTEGER NOT NULL);
`

/** Layout 2: the day between two confirmation messages, kept apart from `emails` so removing an email keeps it. */
const SECOND = `
  CREATE TABLE asks (hash TEXT PRIMARY KEY, asked INTEGER NOT NULL) WITHOUT ROWID;
`

/** Layout 3: when the app last said an address was seen, so a ping within the quiet time after it marks no news. */
const THIRD = `
  ALTER TABLE addresses ADD COLUMN seen INTEGER;
`

/** Layout 4: the waitlist for free face checks, each email alone with when it was added. */
const FOURTH = `
  CREATE TABLE waitlist (email TEXT PRIMARY KEY, added INTEGER NOT NULL) WITHOUT ROWID;
`

export const LAYOUTS = [FIRST, SECOND, THIRD, FOURTH]

/** How long one process waits for the other's transaction on the file before it fails. */
const BUSY_MS = 10_000

export type Row = Record<string, SQLInputValue>

export class Store {
  readonly db: DatabaseSync
  private readonly statements = new Map<string, StatementSync>()

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`)
    const pragma = (name: string) => (this.db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[name]!
    const tables = (this.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n
    const layout = tables === 0 ? 0 : pragma('user_version')
    if (tables > 0 && (pragma('application_id') !== APPLICATION_ID || layout < 1 || layout > LAYOUTS.length)) {
      this.db.close()
      throw new Error(`${file} is not this service's file, or a newer one's (this one knows ${LAYOUTS.length} layouts); it is left as it is`)
    }
    this.db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;')
    if (layout < LAYOUTS.length) {
      this.tx(() => {
        if (layout === 0) this.db.exec(`PRAGMA application_id = ${APPLICATION_ID}`)
        for (const step of LAYOUTS.slice(layout)) this.db.exec(step)
        this.db.exec(`PRAGMA user_version = ${LAYOUTS.length}`)
      })
    }
  }

  /** `fn` in one transaction: all of it or none. */
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (err) {
      try {
        if (this.db.isTransaction) this.db.exec('ROLLBACK')
      } catch {}
      throw err
    }
  }

  private prepared(sql: string): StatementSync {
    let statement = this.statements.get(sql)
    if (!statement) this.statements.set(sql, (statement = this.db.prepare(sql)))
    return statement
  }

  get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.prepared(sql).get(...params) as Row | undefined
  }

  all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.prepared(sql).all(...params) as Row[]
  }

  /** How many rows it changed. */
  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.prepared(sql).run(...params).changes)
  }

  /** An email and its addresses, gone. */
  remove(email: string): void {
    this.tx(() => {
      this.run('DELETE FROM addresses WHERE email = ?', email)
      this.run('DELETE FROM emails WHERE email = ?', email)
    })
  }

  close(): void {
    if (this.db.isOpen) this.db.close()
  }
}
