// What this index keeps, in one SQLite file (node:sqlite), DATA_DIR/index/index.sqlite: a folder of
// its own inside DATA_DIR, so files another program left in DATA_DIR stay as they are. The README's
// What it keeps lists each table and column (test/readme.test.ts holds the two together).
//
//   hosts         each host it reads: how far (`cursor`), the paths that cursor was read for, when a
//                 pass last reached the end of its feed, and why the last one stopped short
//   entries       each entry a host served at a kept path (paths.ts), as served, with when it was
//                 first read from that host: one a path for each host and folder, the newest
//   seen          when it first read each verification proof that held under a key it lists, by
//                 its key and the SHA-256 of its 256 bytes, never by folder: what it remembers that
//                 no host can serve, for good
//   folders       what it worked out for each folder it holds an entry of
//   proofs        each current verification proof of those folders, with its check
//   touched       each folder a read changed, until it is worked out again
//   counted_with  the verifier list the folders were last worked out with
//
// Only entries come from the hosts, and seen from when it read them; folders and proofs are worked
// out from them and the lists, and hosts, touched and counted_with say how far it got. A page's
// entries, its cursor and the folders it touched are written in one transaction, and a folder's
// results, with its seen rows and the end of its touched mark, in another, so a stop anywhere loses
// nothing and counts nothing twice.
//
// A copy of the volume taken at any moment opens: a rollback journal (`journal_mode = DELETE`) with
// `synchronous = FULL`. What it drops is overwritten in the file (`secure_delete`).

import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

/** Marks the file as this index's, "Fidx": a file in any other layout is refused. */
const APPLICATION_ID = 0x46696478
const LAYOUT = 1

const TABLES = `
  CREATE TABLE hosts (host TEXT PRIMARY KEY, cursor INTEGER NOT NULL, paths TEXT NOT NULL, read INTEGER, failed TEXT) WITHOUT ROWID;
  CREATE TABLE entries (
    host TEXT NOT NULL,
    id TEXT NOT NULL,
    folder TEXT NOT NULL,
    path TEXT NOT NULL,
    time INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    read INTEGER NOT NULL,
    PRIMARY KEY (host, id)
  ) WITHOUT ROWID;
  CREATE INDEX entries_at ON entries (folder, path);
  CREATE INDEX entries_by_host ON entries (host, folder, path);
  CREATE TABLE seen (n INTEGER PRIMARY KEY, key TEXT NOT NULL, proof TEXT NOT NULL, first INTEGER NOT NULL, UNIQUE (key, proof));
  CREATE TABLE folders (
    folder TEXT PRIMARY KEY,
    counts INTEGER NOT NULL,
    why TEXT,
    profile_id TEXT,
    profile TEXT,
    time INTEGER,
    label TEXT,
    hosts TEXT NOT NULL,
    ignored TEXT NOT NULL,
    due INTEGER
  ) WITHOUT ROWID;
  CREATE INDEX folders_due ON folders (due) WHERE due IS NOT NULL;
  CREATE TABLE proofs (
    folder TEXT NOT NULL,
    path TEXT NOT NULL,
    entry TEXT NOT NULL,
    time INTEGER NOT NULL,
    label TEXT,
    checked TEXT,
    name TEXT,
    profile_id TEXT,
    seen INTEGER,
    why TEXT,
    PRIMARY KEY (folder, path)
  ) WITHOUT ROWID;
  CREATE INDEX proofs_by_profile_id ON proofs (profile_id) WHERE profile_id IS NOT NULL;
  CREATE TABLE touched (folder TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE counted_with (verifiers TEXT NOT NULL);
`

export type Row = Record<string, SQLInputValue>

export class Store {
  readonly db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    const pragma = (name: string) => (this.db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[name]!
    const tables = (this.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n
    if (tables === 0) {
      this.db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${LAYOUT};`)
      this.db.exec(`BEGIN; ${TABLES} COMMIT;`)
    } else if (pragma('application_id') !== APPLICATION_ID || pragma('user_version') !== LAYOUT) {
      this.db.close()
      throw new Error(`${file} is not this index's file at layout ${LAYOUT}; it is left as it is: move it away to start empty`)
    }
    this.db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;')
  }

  /** `fn` in one transaction: all of it or none. */
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined
  }

  all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[]
  }

  run(sql: string, ...params: SQLInputValue[]): void {
    this.db.prepare(sql).run(...params)
  }

  close(): void {
    if (this.db.isOpen) this.db.close()
  }
}
