// What this index keeps, in one SQLite file (node:sqlite), DATA_DIR/index/index.sqlite: a folder of
// its own inside DATA_DIR, so files another program left in DATA_DIR stay as they are. The README's
// What it keeps lists each table and column (test/readme.test.ts holds the two together).
//
//   hosts         each host it reads: how far (`cursor`), the paths that cursor was read for, when
//                 a pass last reached the end of its feed and the cursor it ended at, and why the
//                 last one stopped short
//   entries       each entry a host served at a kept path (paths.ts), as served, by host and id, with
//                 the host's cursor after the page that served it
//   seen          for each verifier key and profile id, when a count first found a proof of it that
//                 holds: what it remembers that no host can serve, while some folder shows one
//   folders       what it worked out for each folder it holds an entry of
//   proofs        each current verification proof of those folders, with its check
//   touched       each folder to count again, whole
//   counted_with  the verifier list the folders were last counted with
//
// Layout 2, listings and search:
//
//   touched_at    each path of a folder to count again, alone
//   listings      each current listing of those folders: whether it is listed, and if not why;
//                 when listed, its place in newest-first order (`n`)
//   words         the words of each listed listing, as SQLite's full-text index (FTS5) holds them
//   filters       each filter value a listed listing answers to, with its `n`: what search walks
//   tally         how many listings are listed in each market and side
//   shaped_with   the shapes commit and the grid the listings are worked out with, and while a move
//                 to others is being worked out, how far it has got and the commits it moves from
//
// Only entries come from the hosts; seen comes from the counts. Folders, proofs and listings are
// worked out from them, the lists and the shapes, and hosts, touched, touched_at, counted_with and
// shaped_with say how far it got. A page's entries, its cursor and the folders it touched are
// written in one transaction, and a folder's results, what it drops, its seen rows, its listings and
// the end of its touched marks in another, so a stop anywhere loses nothing and counts nothing
// twice.
//
// Layouts: the file's `user_version` is how many of LAYOUTS it has had run. A later step adds its
// tables as one more step at the end, and never changes one already there; on open, the steps a
// file has not had run, run in one transaction, so a file moves up and keeps what it holds, first
// seen included. A file from a newer index, one it did not make, or one with tables and no layout,
// is refused and left as it is.
//
// A copy of the volume taken at any moment opens: a rollback journal (`journal_mode = DELETE`) with
// `synchronous = FULL`. What it drops is overwritten in the file (`secure_delete`), and the words
// index drops a listing's rows at once (FTS5's own `secure-delete`); the three-character pieces
// themselves, with no row left, go when SQLite next merges that part of the index.

import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'

/** Marks the file as this index's, "Fidx". */
const APPLICATION_ID = 0x46696478

/** Layout 1: what this step keeps. */
const FIRST = `
  CREATE TABLE hosts (host TEXT PRIMARY KEY, cursor INTEGER NOT NULL, paths TEXT NOT NULL, read INTEGER, ended INTEGER, failed TEXT) WITHOUT ROWID;
  CREATE TABLE entries (
    host TEXT NOT NULL,
    id TEXT NOT NULL,
    folder TEXT NOT NULL,
    path TEXT NOT NULL,
    time INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    cursor INTEGER NOT NULL,
    PRIMARY KEY (host, id)
  ) WITHOUT ROWID;
  CREATE INDEX entries_at ON entries (folder, path);
  CREATE INDEX entries_since ON entries (host, cursor);
  CREATE TABLE seen (n INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, profile_id TEXT NOT NULL, first INTEGER NOT NULL, UNIQUE (key, profile_id));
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

/**
 * Layout 2: listings and search. `n` is a listed listing's place in newest-first order, its entry's
 * time times 1,024 plus one of the 1,024 places at that ms (listings.ts), and the words index's
 * rowid, so the words, the filters and the listings walk in one order; a listing not listed has
 * none. Only listed listings have words and filters. The words index keeps no column of text
 * (`content=''`), only what finds it: every three characters, case aside, and accents aside on
 * Latin letters (`trigram remove_diacritics 1`).
 */
const SECOND = `
  CREATE TABLE touched_at (folder TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (folder, path)) WITHOUT ROWID;
  CREATE TABLE listings (
    folder TEXT NOT NULL,
    id TEXT NOT NULL,
    entry TEXT NOT NULL,
    time INTEGER NOT NULL,
    market TEXT,
    role TEXT,
    side TEXT,
    listed INTEGER NOT NULL,
    why TEXT,
    says TEXT,
    n INTEGER UNIQUE,
    UNIQUE (folder, id)
  );
  CREATE VIRTUAL TABLE words USING fts5(text, content = '', contentless_delete = 1, tokenize = 'trigram remove_diacritics 1');
  INSERT INTO words (words, rank) VALUES ('secure-delete', 1);
  CREATE TABLE filters (filter TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (filter, n)) WITHOUT ROWID;
  CREATE INDEX filters_of ON filters (n);
  CREATE TABLE tally (market TEXT NOT NULL, side TEXT NOT NULL, listed INTEGER NOT NULL, PRIMARY KEY (market, side)) WITHOUT ROWID;
  CREATE TABLE shaped_with (shapes TEXT NOT NULL, cells REAL NOT NULL, at INTEGER, before TEXT NOT NULL);
`

/** Every layout, in order; a later step adds one at the end. */
const LAYOUTS = [FIRST, SECOND]

export type Row = Record<string, SQLInputValue>

export class Store {
  readonly db: DatabaseSync
  private readonly statements = new Map<string, StatementSync>()

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    const pragma = (name: string) => (this.db.prepare(`PRAGMA ${name}`).get() as Record<string, number>)[name]!
    const tables = (this.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n
    const layout = tables === 0 ? 0 : pragma('user_version')
    if (tables > 0 && (pragma('application_id') !== APPLICATION_ID || layout < 1 || layout > LAYOUTS.length)) {
      this.db.close()
      throw new Error(`${file} is not this index's file, has tables and no layout, or is a newer index's (this one knows ${LAYOUTS.length} layouts); it is left as it is: move it away to start empty`)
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
      // SQLite may have ended the transaction already; a ROLLBACK that fails never hides why.
      try {
        if (this.db.isTransaction) this.db.exec('ROLLBACK')
      } catch {}
      throw err
    }
  }

  /** A statement, prepared once and kept. */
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

  close(): void {
    if (this.db.isOpen) this.db.close()
  }
}
