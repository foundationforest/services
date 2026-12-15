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
// Layout 3, reviews, reports and connections:
//
//   feedback      each current review, report and connection of those folders: what it is about,
//                 whether it counts, and if not why (feedback.ts)
//   links         each folder and profile id it has counted with: what a handshake's giver needs,
//                 kept while the folder counts with it, then till linkYears have passed since and
//                 no review or report hangs on it
//   reported      how many reports count about each profile id
//   rejudge       each review, report or connection to judge again: what it waited on changed
//   judged_with   the shapes commit they are judged with, and while a move is judged, how far
//   seen_check    each first-seen row a count may have left with no folder showing it
//
// Layout 5, listings in short transactions:
//
//   relist        each listing to work out again: its folder changed what it counts as, or went
//
// Only entries come from the hosts; seen and links come from the counts. Folders, proofs, listings
// and feedback are worked out from them, the lists and the shapes, and hosts, touched, touched_at,
// counted_with, shaped_with, relist, rejudge and judged_with say how far it got. A page's entries, its
// cursor and the folders it touched are written in one transaction, and a folder's results, what it
// drops, its seen rows, its links and the end of its touched marks in another; its listings and its
// feedback follow in short ones, each with the end of its own mark (`touched_at`, `relist`,
// `rejudge`), so a stop anywhere loses nothing and counts nothing twice.
//
// Layouts: the file's `user_version` is how many of LAYOUTS it has had run. A later step adds its
// tables as one more step at the end, and never changes one already there; on open, the steps a
// file has not had run, run in one transaction, so a file moves up and keeps what it holds, first
// seen included. A file from a newer index, one it did not make, or one with tables and no layout,
// is refused and left as it is.
//
// A copy of the file taken with its journal at one moment, as a snapshot of the volume takes them,
// opens: a rollback journal (`journal_mode = DELETE`) with `synchronous = FULL`; the file copied alone
// while it writes may not. What it drops is overwritten in the file (`secure_delete`), and the words
// index drops a listing's rows at once (FTS5's own `secure-delete`); the three-character pieces
// themselves, with no row left, go when SQLite next merges that part of the index.

import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'

/** Marks the file as this index's, "Fidx". */
export const APPLICATION_ID = 0x46696478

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

/**
 * Layout 3: reviews, reports and connections. A `feedback` row is one current entry at `review/`,
 * `report/` or `connection/`; its rowid is the order its rows were last written, which a move of the
 * shapes walks down. Each partial index is one question asked by one lookup: a writer's newest about
 * a profile id (`feedback_ranked`), what was said about a profile id, by a profile id, or of a listing,
 * one row a writer (`newest = 1`), the connection back, what waits on a folder, and what hangs on a
 * link or names its folder. A file from layout 2 gets every first-seen row to check once, so one a
 * count of that step left with no folder showing it goes too.
 */
const THIRD = `
  CREATE TABLE feedback (
    folder TEXT NOT NULL,
    path TEXT NOT NULL,
    kind TEXT NOT NULL,
    entry TEXT NOT NULL,
    time INTEGER NOT NULL,
    writer TEXT,
    subject TEXT,
    about TEXT,
    named TEXT,
    listing TEXT,
    giver TEXT,
    signed INTEGER,
    waits TEXT,
    ranked INTEGER NOT NULL,
    newest INTEGER NOT NULL,
    counts INTEGER NOT NULL,
    why TEXT,
    says TEXT,
    UNIQUE (folder, path)
  );
  CREATE INDEX feedback_ranked ON feedback (kind, writer, about, time, entry) WHERE ranked = 1;
  CREATE INDEX feedback_about ON feedback (kind, about, time, entry) WHERE newest = 1;
  CREATE INDEX feedback_by ON feedback (kind, writer, time, entry) WHERE newest = 1;
  CREATE INDEX feedback_listing ON feedback (listing, time, entry) WHERE newest = 1 AND listing IS NOT NULL;
  CREATE INDEX feedback_back ON feedback (writer, about) WHERE kind = 'connection' AND newest = 1 AND counts = 1;
  CREATE INDEX feedback_waits ON feedback (waits) WHERE waits IS NOT NULL;
  CREATE INDEX feedback_giver ON feedback (giver, about) WHERE giver IS NOT NULL;
  CREATE INDEX feedback_named ON feedback (named) WHERE named IS NOT NULL;
  CREATE TABLE links (
    n INTEGER PRIMARY KEY AUTOINCREMENT,
    folder TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    label TEXT NOT NULL,
    ended INTEGER,
    due INTEGER,
    UNIQUE (folder, profile_id)
  );
  CREATE INDEX links_due ON links (due) WHERE due IS NOT NULL;
  CREATE TABLE reported (profile_id TEXT PRIMARY KEY, reports INTEGER NOT NULL) WITHOUT ROWID;
  CREATE TABLE rejudge (folder TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (folder, path)) WITHOUT ROWID;
  CREATE TABLE judged_with (shapes TEXT NOT NULL, at INTEGER);
  CREATE TABLE seen_check (key TEXT NOT NULL, profile_id TEXT NOT NULL, PRIMARY KEY (key, profile_id)) WITHOUT ROWID;
  INSERT INTO seen_check (key, profile_id) SELECT key, profile_id FROM seen;
`

// Layout 4. A calculation writes the other generation a batch at a time. Only worked_out
// chooses what readers see. Old and interrupted generations can be dropped in any order.
// Rejudge on the move from 3 too: a report needs a market label the reports proof walks.
const FOURTH = `
  CREATE INDEX folders_by_id ON folders (profile_id) WHERE profile_id IS NOT NULL;
  CREATE INDEX listed_in ON listings (folder, listed, id);
  ALTER TABLE folders ADD COLUMN listed INTEGER NOT NULL DEFAULT 0;
  UPDATE folders SET listed = (SELECT count(*) FROM listings WHERE folder = folders.folder AND listed = 1);
  CREATE INDEX counted_by_folder ON proofs (profile_id, folder) WHERE why IS NULL;
  CREATE INDEX counted_words ON feedback (kind, entry) WHERE counts = 1 AND newest = 1;
  CREATE TABLE totals (folders INTEGER, counted INTEGER, ids INTEGER);
  INSERT INTO totals SELECT count(*), coalesce(sum(counts), 0), count(DISTINCT profile_id) FROM folders;
  CREATE TABLE index_proofs (
    folder TEXT NOT NULL, path TEXT NOT NULL, entry TEXT NOT NULL, time INTEGER NOT NULL,
    label TEXT, profile_id TEXT, answer TEXT, why TEXT, signing INTEGER, expires INTEGER,
    PRIMARY KEY (folder, path)
  ) WITHOUT ROWID;
  CREATE INDEX to_check ON index_proofs (folder, path) WHERE why = 'pending';
  CREATE TABLE numbers (
    generation INTEGER, profile_id TEXT, chosen TEXT, expires INTEGER, confidence INTEGER, trust INTEGER, voice INTEGER,
    tag TEXT, people INTEGER, connections REAL, reports REAL, judgment INTEGER,
    PRIMARY KEY (generation, profile_id)
  ) WITHOUT ROWID;
  CREATE TABLE ratings (
    generation INTEGER, profile_id TEXT, value REAL, count INTEGER, score REAL,
    PRIMARY KEY (generation, profile_id)
  ) WITHOUT ROWID;
  CREATE TABLE top (
    generation INTEGER, market TEXT, score REAL, n INTEGER,
    PRIMARY KEY (generation, market, score, n)
  ) WITHOUT ROWID;
  CREATE UNIQUE INDEX top_place ON top (generation, n);
  CREATE TABLE signed_lists (
    kind TEXT PRIMARY KEY, time INTEGER, days INTEGER, lines INTEGER, digest TEXT, bytes BLOB
  ) WITHOUT ROWID;
  CREATE TABLE worked_out (
    generation INTEGER, key TEXT, dirty INTEGER, time INTEGER, due INTEGER, rounds INTEGER, settled INTEGER
  );
  INSERT INTO worked_out VALUES (0, NULL, 1, NULL, NULL, NULL, NULL);
  DELETE FROM judged_with;
`

// Layout 5. A folder that changes what it counts as, or goes, no longer has its listings worked out
// in its count's transaction: each is queued here in one write and worked out after (listings.ts).
// A count asks for a folder's first entry dated ahead of the clock: by this index it reads one row, not the folder.
const FIFTH = `
  CREATE TABLE relist (folder TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (folder, id)) WITHOUT ROWID;
  CREATE INDEX entries_ahead ON entries (folder, time);
`

/** Every layout, in order; a later step adds one at the end. */
export const LAYOUTS = [FIRST, SECOND, THIRD, FOURTH, FIFTH]

export type Row = Record<string, SQLInputValue>

export class Store {
  readonly db: DatabaseSync
  private readonly statements = new Map<string, StatementSync>()

  now: () => number = Date.now
  generation(): number {
    return Number(this.get('SELECT generation FROM worked_out')!.generation)
  }

  readonly file: string

  constructor(file: string) {
    this.file = file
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
