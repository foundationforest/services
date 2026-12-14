// What the host keeps, in one SQLite file (node:sqlite), DATA_DIR/host.sqlite:
//
//   entries    every entry that counts, one a path in each folder, as it came on the wire, numbered
//              in the order taken (`seq`, the cursor: AUTOINCREMENT, so a number is never used twice),
//              with the paths its path is under (`under1` to `under3`), each indexed by folder and number
//   items      every item, numbered in its conversation 1, 2, 3, with the host's time, as it came
//   names      each file a current entry of a folder it holds, or an item, names: its hash, type and
//              size, and which one names it
//   files      the bytes held, by hash, with the type they came in with; the bytes are on the disk
//              or in the bucket (files.ts)
//   pending    bytes being written, so a stop halfway deletes them at the next start
//   doomed     bytes no entry or item names any more, until they are deleted from the disk or bucket
//   knocks     each knock held for a folder, its place in the folder's list (`seq`, moved by a flag),
//              when it came, when its flag last rose
//   closed     each knock id removed for a folder: no knock or flag with it is taken again. An id of
//              a knock it held stays for good; of ids it never held, the latest `maxClosed`
//              (choices.ts) a folder, by the order they were removed in (`seq`)
//   counters   the knocks' own sequence, and the closed ids'
//
// and its money (money.ts), with no time in any of it, and each table keyed by what it lists
// (WITHOUT ROWID), so no row number counts them in as they arrive:
//
//   folder_balances        each folder's balance, by folder id, in millionths of a credit, and the
//                          largest profile entry it has paid for here
//   conversation_balances  each conversation's balance, by address
//   spent                  each piece spent, by its id
//   buys                   each buy paid for, by its reference, so a buy is paid once
//   used                   each gift's reference and each payment redeemed, so each is redeemed
//                          once: nothing beside it, so nothing ties a gift to the folder it credited
//   bill                   how many credits each sponsor's tickets gave
//
// and its push subscriptions (pushes.ts), with no time either:
//
//   pushes                 each folder's push subscriptions, one a key that registered one: the
//                          push service's endpoint alone
//
// and what whoever runs it removed by hand (scripts/remove.ts, README.md, Removals), kept for good:
//
//   removed                each entry removed, by its id; each file, by its hash; each conversation
//                          deleted, by its address: none is taken again
//   stopped                each folder stopped writing here: it can still leave, and take down
//
// These two are made at any open that lacks them, beside layout 5, so a file of that layout opens
// as it is: nothing else in it changes.
//
// It keeps only what counts. Taking an entry drops, in the same transaction, what the standard says
// no longer counts (hosts/README.md, The profile entry, Taking an entry in, and Which entry counts):
// the entry it replaces; on a profile entry that no longer names this host, or a delete at
// `profile`, every other entry of the folder and its knocks, so the folder keeps that profile entry
// alone and it names no file; on a profile entry, every entry dated before its `start`, by a key it
// no longer lists with `write`, or by an ended key dated after its end. The standard's viewFolder says the same, but checks every
// signature again each time it sees an entry it did not make itself, about 7 ms each; every entry
// here was checked as it came in, so these few statements apply its rules to what is held instead
// (test/keep.test.ts holds them to the standard's own test host). A file no held entry or item names
// leaves `files` in the same transaction, and its bytes are deleted after it (host.ts, the sweep).
//
// A copy of the volume taken at any moment opens: the rollback journal (`journal_mode = DELETE`)
// with `synchronous = FULL`, so a copy taken mid-write holds the journal that rolls it back. What is
// dropped is gone from the file, not just hidden: `secure_delete` overwrites it, and the journal,
// which holds old pages only while a write runs, is deleted after each one. Bytes are written to
// the disk or bucket before `files` names them, and `files` forgets them before they are deleted.

import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import type { Item, Knock } from '@foundationforest/conversations'
import { type Entry, PROFILE_PATH, keysOf, readEntry, startOf } from '@foundationforest/hosts'

/** Marks the file as this host's: a file in any other layout, today's host's among them, is refused. */
const APPLICATION_ID = 0x466f7265
const VERSION = 5

const LAYOUT = `
  CREATE TABLE entries (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    folder TEXT NOT NULL,
    path TEXT NOT NULL,
    under1 TEXT,
    under2 TEXT,
    under3 TEXT,
    time INTEGER NOT NULL,
    key TEXT,
    bytes BLOB NOT NULL,
    UNIQUE (folder, path)
  );
  CREATE INDEX entries_by_folder ON entries (folder, seq);
  -- What each path is under, by level, so a folder read finds each path asked and the paths under it
  -- in the order taken, without reading the rest of the folder.
  CREATE INDEX entries_under1 ON entries (folder, under1, seq) WHERE under1 IS NOT NULL;
  CREATE INDEX entries_under2 ON entries (folder, under2, seq) WHERE under2 IS NOT NULL;
  CREATE INDEX entries_under3 ON entries (folder, under3, seq) WHERE under3 IS NOT NULL;
  CREATE INDEX entries_by_key ON entries (folder, key, time);
  CREATE TABLE items (
    id INTEGER PRIMARY KEY,
    address TEXT NOT NULL,
    number INTEGER NOT NULL,
    time INTEGER NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    bytes BLOB NOT NULL,
    UNIQUE (address, number)
  );
  CREATE TABLE names (
    sha256 TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    entry INTEGER REFERENCES entries (seq) ON DELETE CASCADE,
    item INTEGER REFERENCES items (id)
  );
  CREATE INDEX names_by_sha256 ON names (sha256);
  CREATE INDEX names_by_entry ON names (entry);
  -- The hashes whose names went in this transaction: each is checked, then cleared, before it ends.
  CREATE TABLE unnamed (sha256 TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TRIGGER names_gone AFTER DELETE ON names BEGIN INSERT OR IGNORE INTO unnamed VALUES (OLD.sha256); END;
  CREATE TABLE files (sha256 TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL) WITHOUT ROWID;
  CREATE TABLE pending (sha256 TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE doomed (sha256 TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE knocks (
    folder TEXT NOT NULL,
    knock TEXT NOT NULL,
    time INTEGER NOT NULL,
    taken INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    flag INTEGER,
    bytes BLOB NOT NULL,
    PRIMARY KEY (folder, knock)
  ) WITHOUT ROWID;
  CREATE INDEX knocks_by_seq ON knocks (folder, seq);
  -- seq: NULL for the id of a knock it held, kept for good; else the order it was removed in.
  CREATE TABLE closed (folder TEXT NOT NULL, knock TEXT NOT NULL, seq INTEGER, PRIMARY KEY (folder, knock)) WITHOUT ROWID;
  CREATE INDEX closed_by_seq ON closed (folder, seq);
  CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL) WITHOUT ROWID;
  INSERT INTO counters VALUES ('knocks', 0), ('closed', 0);
  CREATE TABLE folder_balances (folder TEXT PRIMARY KEY, millionths INTEGER NOT NULL, profile INTEGER NOT NULL) WITHOUT ROWID;
  CREATE TABLE conversation_balances (address TEXT PRIMARY KEY, millionths INTEGER NOT NULL) WITHOUT ROWID;
  CREATE TABLE spent (id TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE buys (reference TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE used (reference TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE bill (sponsor TEXT PRIMARY KEY, credits INTEGER NOT NULL) WITHOUT ROWID;
  CREATE TABLE pushes (folder TEXT NOT NULL, key TEXT NOT NULL, endpoint TEXT NOT NULL, PRIMARY KEY (folder, key)) WITHOUT ROWID;
  CREATE INDEX pushes_by_endpoint ON pushes (endpoint);
  PRAGMA application_id = ${APPLICATION_ID};
  PRAGMA user_version = ${VERSION};
`

/** What whoever runs the host removed by hand: made at any open that lacks it, beside layout 5. */
const REMOVALS = `
  CREATE TABLE IF NOT EXISTS removed (kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (kind, value)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS stopped (folder TEXT PRIMARY KEY) WITHOUT ROWID;
`

/** What can be removed by hand: an entry, by its id; a file, by its hash; a conversation, by its address. */
export type Removed = 'entry' | 'file' | 'conversation'

/** How large a page may grow: at most `count` entries, items or knocks and `bytes` bytes, though always one while there is one. */
export type PageLimits = { count: number; bytes: number }
/** A page of entries: each as it came, and the cursor, the last number on it, or the one asked with. */
export type EntryPage = { entries: Uint8Array[]; cursor: number }
export type HeldItem = { number: number; time: number; bytes: Uint8Array }
export type HeldKnock = { knock: string; time: number; taken: number; seq: number; flag: number | null; bytes: Uint8Array }
/** The profile entry a folder holds here, read back, and its size on the wire. */
export type HeldProfile = { entry: Entry; size: number }

/** A profile entry as read, with what says it is still the one held: its number and id. */
type KeptProfile = { seq: number; id: string; held: HeldProfile }


/** What a query gives back, by column. */
type Got = Record<string, SQLInputValue>

export class Store {
  readonly db: DatabaseSync
  private readonly statements = new Map<string, StatementSync>()
  private readonly profilesKept: number
  private depth = 0
  /** Profile entries read, by folder, least lately read first (`profile`). */
  readonly #profiles = new Map<string, KeptProfile>()
  #profilesBytes = 0

  /** `profilesKept`: bytes of profile entries, as they came, kept read in memory (choices.ts). */
  constructor(file: string, profilesKept = 0) {
    this.profilesKept = profilesKept
    this.db = new DatabaseSync(file)
    // Per connection: these last only as long as it does.
    // A removal run by hand writes from a second process: each waits for the other's write.
    this.db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    const id = (this.db.prepare('PRAGMA application_id').get() as Got).application_id
    const version = (this.db.prepare('PRAGMA user_version').get() as Got).user_version
    if (id === 0 && version === 0 && !this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table'").get()) this.db.exec(`BEGIN; ${LAYOUT} COMMIT;`)
    else if (id === APPLICATION_ID && typeof version === 'number' && version < VERSION) {
      // An older layout of this host's: nothing here reads it, and nothing turns it into this one.
      // Whoever runs the copy starts it empty by hand (README.md, The database).
      this.db.close()
      throw new Error(`${file} is this host's database in an older layout (version ${version}), which this version does not read: refused and left as it is. To start empty, move it away, or delete it, with the files it names (DATA_DIR/files, or the bucket's) and the piece key (DATA_DIR/credits/key.der), whose spent pieces it lists.`)
    } else if (id !== APPLICATION_ID || version !== VERSION) {
      this.db.close()
      throw new Error(`${file} is not this host's database: another layout, refused and left as it is`)
    }
    this.db.exec(REMOVALS)
  }

  private q(sql: string): StatementSync {
    let statement = this.statements.get(sql)
    if (!statement) this.statements.set(sql, (statement = this.db.prepare(sql)))
    return statement
  }


  /** Run in one transaction, all or nothing; inside another, as part of it. */
  tx<T>(run: () => T): T {
    if (this.depth > 0) return run()
    this.db.exec('BEGIN IMMEDIATE')
    this.depth++
    try {
      const out = run()
      this.db.exec('COMMIT')
      return out
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    } finally {
      this.depth--
    }
  }

  close(): void {
    this.statements.clear()
    this.db.close()
  }

  // ------------------------------------------------------------------------------------------
  // Entries

  hasEntry(id: string): boolean {
    return this.q('SELECT 1 FROM entries WHERE id = ?').get(id) !== undefined
  }

  /** The folder's profile entry here, read back from its bytes: what every other request is checked against. */
  profile(folder: string): HeldProfile | undefined {
    const found = this.q("SELECT seq, id FROM entries WHERE folder = ? AND path = 'profile'").get(folder) as Got | undefined
    if (!found) return undefined
    const seq = found.seq as number
    const id = found.id as string
    // Read once and kept while it is the one held: a knock, or a list or remove request of knocks,
    // asks for it each time, and reading the largest takes about 30 ms. Its number and id both match,
    // so neither a newer one nor a write rolled back is mistaken for it.
    const kept = this.#profiles.get(folder)
    if (kept && kept.seq === seq && kept.id === id) {
      this.#profiles.delete(folder)
      this.#profiles.set(folder, kept)
      return kept.held
    }
    const bytes = (this.q('SELECT bytes FROM entries WHERE seq = ?').get(seq) as Got).bytes as Uint8Array
    const held = { entry: readEntry(bytes), size: bytes.length }
    this.keepProfile(folder, { seq, id, held })
    return held
  }

  /** Keeps a profile entry read, dropping the least lately read past `profilesKept` bytes. */
  private keepProfile(folder: string, read: KeptProfile): void {
    const old = this.#profiles.get(folder)
    if (old) {
      this.#profiles.delete(folder)
      this.#profilesBytes -= old.held.size
    }
    if (read.held.size > this.profilesKept) return
    this.#profiles.set(folder, read)
    this.#profilesBytes += read.held.size
    for (const [f, r] of this.#profiles) {
      if (this.#profilesBytes <= this.profilesKept) break
      this.#profiles.delete(f)
      this.#profilesBytes -= r.held.size
    }
  }

  /** The entry held at a path, as it came. */
  atPath(folder: string, path: string): Uint8Array | undefined {
    return (this.q('SELECT bytes FROM entries WHERE folder = ? AND path = ?').get(folder, path) as Got | undefined)?.bytes as Uint8Array | undefined
  }

  /**
   * Store an entry the host takes, in place of what it replaces, then drop what no longer counts.
   * `held`: whether the host holds the folder once it is taken, false only for a profile entry that
   * does not name this host or is a delete. Then the folder keeps that profile entry and nothing
   * else: its other entries and its knocks go, and it names no file, its own included. Inside the
   * caller's transaction.
   */
  takeEntry(e: Entry, held: boolean): void {
    const { folder, path, time, key } = e.fields
    if (!held) {
      this.q('DELETE FROM entries WHERE folder = ?').run(folder)
      this.q('DELETE FROM knocks WHERE folder = ?').run(folder)
    } else this.q('DELETE FROM entries WHERE folder = ? AND path = ?').run(folder, path)
    const seq = Number(this.q('INSERT INTO entries (id, folder, path, under1, under2, under3, time, key, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(e.id, folder, path, ...under(path), time, key ?? null, e.bytes).lastInsertRowid)
    if (held) for (const f of e.fields.files ?? []) this.q('INSERT INTO names (sha256, type, size, entry) VALUES (?, ?, ?, ?)').run(f.sha256, f.type, f.size, seq)
    if (held && path === PROFILE_PATH) {
      const body = e.fields.body
      // Which entry counts, steps 3 and 7, for what the folder holds: by a key listed with `write`,
      // dated at or before its end if it ended, and not before `start`.
      const writers = keysOf(body).filter((k) => k.rights.includes('write'))
      this.q("DELETE FROM entries WHERE folder = ? AND path != 'profile' AND time < ?").run(folder, startOf(body))
      this.q("DELETE FROM entries WHERE folder = ? AND path != 'profile' AND key NOT IN (SELECT value FROM json_each(?))").run(folder, JSON.stringify(writers.map((k) => k.id)))
      for (const k of writers) if (k.end !== undefined) this.q('DELETE FROM entries WHERE folder = ? AND key = ? AND time > ?').run(folder, k.id, k.end)
    }
    this.settleNames()
  }

  /** Every file whose last name went in this transaction leaves `files`, its bytes for the sweep. */
  private settleNames(): void {
    for (const found of this.q('SELECT sha256 FROM unnamed').all() as Got[]) {
      const sha256 = found.sha256 as string
      if (!this.q('SELECT 1 FROM names WHERE sha256 = ?').get(sha256) && this.q('SELECT 1 FROM files WHERE sha256 = ?').get(sha256)) this.doom(sha256)
    }
    this.q('DELETE FROM unnamed').run()
  }

  /** How many rows of its indexes the last folder read with paths looked at: at most one for each path asked and one for each entry it gives. */
  looked = 0

  /** Entries after a cursor, in the order taken: everyone's, or one folder's, only the paths asked and every path under them. */
  entries(after: number, limits: PageLimits, folder?: string, paths?: string[]): EntryPage {
    const found =
      folder === undefined
        ? this.q('SELECT seq, bytes FROM entries WHERE seq > ? ORDER BY seq LIMIT ?').iterate(after, limits.count)
        : paths === undefined
          ? this.q('SELECT seq, bytes FROM entries WHERE folder = ? AND seq > ? ORDER BY seq LIMIT ?').iterate(folder, after, limits.count)
          : this.underPaths(folder, after, paths, limits.count)
    const page = paged(found as Iterable<Got>, limits)
    return { entries: page.map((r) => r.bytes as Uint8Array), cursor: (page.at(-1)?.seq as number | undefined) ?? after }
  }

  /**
   * A folder's entries at the paths asked or under them, after a cursor, in the order taken, at most
   * `count`. Each path asked is looked up on its own, at itself and in the index of its level, and the
   * lists merged by number, one row at a time, so a read looks at one row for each path asked and one
   * for each entry it gives, however large the folder.
   */
  private *underPaths(folder: string, after: number, paths: string[], count: number): Generator<Got> {
    this.looked = 0
    // The next number of each list, smallest first; `next` gives the one after it, when there can be one.
    const heads: { seq: number; next?: (seq: number) => number | undefined }[] = []
    const add = (seq: number | undefined, next?: (seq: number) => number | undefined) => {
      if (seq === undefined) return
      this.looked++
      let lo = 0
      let hi = heads.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (heads[mid]!.seq < seq) lo = mid + 1
        else hi = mid
      }
      heads.splice(lo, 0, { seq, next })
    }
    const asked = [...new Set(paths)]
    for (const found of this.q('SELECT e.seq AS seq FROM json_each(?) AS p CROSS JOIN entries AS e ON e.folder = ? AND e.path = p.value WHERE e.seq > ?').all(JSON.stringify(asked), folder, after) as Got[]) add(found.seq as number)
    for (const level of [1, 2, 3]) {
      const at = asked.filter((path) => path.split('/').length === level)
      if (at.length === 0) continue
      const after1 = `SELECT seq FROM entries WHERE folder = ? AND under${level} = ? AND seq > ? ORDER BY seq LIMIT 1`
      const firsts = `SELECT p.value AS path, (SELECT seq FROM entries WHERE folder = ? AND under${level} = p.value AND seq > ? ORDER BY seq LIMIT 1) AS seq FROM json_each(?) AS p`
      for (const found of this.q(firsts).all(folder, after, JSON.stringify(at)) as Got[]) {
        const path = found.path as string
        add((found.seq as number | null) ?? undefined, (seq) => (this.q(after1).get(folder, path, seq)?.seq as number | undefined))
      }
    }
    let given = 0
    let last = after
    while (heads.length > 0 && given < count) {
      const { seq, next } = heads.shift()!
      // An entry under two paths asked, as `listing` and `listing/a`, is given once.
      if (seq !== last) {
        given++
        last = seq
        yield { seq, bytes: this.q('SELECT bytes FROM entries WHERE seq = ?').get(seq)!.bytes as Uint8Array }
      }
      if (next) add(next(seq), next)
    }
  }

  // ------------------------------------------------------------------------------------------
  // Items

  /** The number of an item held already, the same bytes, by their SHA-256. */
  itemNumber(hash: string): number | undefined {
    return (this.q('SELECT number FROM items WHERE hash = ?').get(hash) as Got | undefined)?.number as number | undefined
  }

  /** Give an item the next number at its address and the host's time, and keep it. Inside the caller's transaction. */
  addItem(item: Item, hash: string, time: number): number {
    const address = item.fields.address
    const number = ((this.q('SELECT max(number) AS last FROM items WHERE address = ?').get(address) as Got).last as number | null ?? 0) + 1
    const id = this.q('INSERT INTO items (address, number, time, hash, bytes) VALUES (?, ?, ?, ?, ?)').run(address, number, time, hash, item.bytes).lastInsertRowid
    for (const f of item.fields.files ?? []) this.q('INSERT INTO names (sha256, type, size, item) VALUES (?, ?, ?, ?)').run(f.sha256, f.type, f.size, id)
    return number
  }

  /** A conversation's items after a number, in order. */
  items(address: string, after: number, limits: PageLimits): { items: HeldItem[]; cursor: number } {
    const page = paged(this.q('SELECT number, time, bytes FROM items WHERE address = ? AND number > ? ORDER BY number LIMIT ?').iterate(address, after, limits.count) as Iterable<Got>, limits)
    return { items: page.map((r) => ({ number: r.number as number, time: r.time as number, bytes: r.bytes as Uint8Array })), cursor: (page.at(-1)?.number as number | undefined) ?? after }
  }

  // ------------------------------------------------------------------------------------------
  // Knocks and flags

  isClosed(folder: string, knock: string): boolean {
    return this.q('SELECT 1 FROM closed WHERE folder = ? AND knock = ?').get(folder, knock) !== undefined
  }

  hasKnock(folder: string, knock: string): boolean {
    return this.q('SELECT 1 FROM knocks WHERE folder = ? AND knock = ?').get(folder, knock) !== undefined
  }

  private nextKnockSeq(): number {
    return (this.q("UPDATE counters SET value = value + 1 WHERE name = 'knocks' RETURNING value").get() as Got).value as number
  }

  /** Keep a knock at the end of its folder's list. Inside the caller's transaction. */
  addKnock(k: Knock, time: number): void {
    const seq = this.nextKnockSeq()
    this.q('INSERT INTO knocks (folder, knock, time, taken, seq, flag, bytes) VALUES (?, ?, ?, ?, ?, NULL, ?)').run(k.fields.to, k.fields.knock, time, seq, seq, k.bytes)
  }

  /** Raise a knock's flag at the host's time, and move it to the end of its folder's list. */
  raise(folder: string, knock: string, time: number): void {
    this.q('UPDATE knocks SET flag = ?, seq = ? WHERE folder = ? AND knock = ?').run(time, this.nextKnockSeq(), folder, knock)
  }

  /** A folder's knocks after a cursor, in the list's order. */
  knocks(folder: string, after: number, limits: PageLimits): { knocks: HeldKnock[]; cursor: number } {
    const page = paged(this.q('SELECT knock, time, taken, seq, flag, bytes FROM knocks WHERE folder = ? AND seq > ? ORDER BY seq LIMIT ?').iterate(folder, after, limits.count) as Iterable<Got>, limits)
    return {
      knocks: page.map((r) => ({ knock: r.knock as string, time: r.time as number, taken: r.taken as number, seq: r.seq as number, flag: r.flag as number | null, bytes: r.bytes as Uint8Array })),
      cursor: (page.at(-1)?.seq as number | undefined) ?? after,
    }
  }

  /**
   * Drop a folder's knock, held or not, and close its id here: for good, the id of a knock it held;
   * among the latest `keep` a folder, one it never held, the oldest of those forgotten past them.
   */
  removeKnock(folder: string, knock: string, keep: number): void {
    this.tx(() => {
      if (this.q('DELETE FROM knocks WHERE folder = ? AND knock = ?').run(folder, knock).changes === 1) {
        this.q('INSERT INTO closed (folder, knock, seq) VALUES (?, ?, NULL) ON CONFLICT (folder, knock) DO UPDATE SET seq = NULL').run(folder, knock)
        return
      }
      const seq = (this.q("UPDATE counters SET value = value + 1 WHERE name = 'closed' RETURNING value").get() as Got).value as number
      // Removed again, it counts as removed now; an id closed for good stays so.
      this.q('INSERT INTO closed (folder, knock, seq) VALUES (?, ?, ?) ON CONFLICT (folder, knock) DO UPDATE SET seq = excluded.seq WHERE closed.seq IS NOT NULL').run(folder, knock, seq)
      this.q('DELETE FROM closed WHERE folder = ? AND seq <= (SELECT seq FROM closed WHERE folder = ? AND seq IS NOT NULL ORDER BY seq DESC LIMIT 1 OFFSET ?)').run(folder, folder, keep)
    })
  }

  // ------------------------------------------------------------------------------------------
  // Files

  /** The types and sizes the held entries and items name a hash with. */
  names(sha256: string): Array<{ type: string; size: number }> {
    return (this.q('SELECT DISTINCT type, size FROM names WHERE sha256 = ?').all(sha256) as Got[]).map((r) => ({ type: r.type as string, size: r.size as number }))
  }

  /** The folders whose current entries name these bytes, by hash, type and size, and the conversations whose items do, each newest first: the one that named it last, likely the one uploading it. */
  namedBy(sha256: string, type: string, size: number): { folders: string[]; conversations: string[] } {
    const folders = this.q('SELECT e.folder AS folder FROM names AS n JOIN entries AS e ON n.entry = e.seq WHERE n.sha256 = ? AND n.type = ? AND n.size = ? GROUP BY e.folder ORDER BY max(e.seq) DESC').all(sha256, type, size) as Got[]
    const conversations = this.q('SELECT i.address AS address FROM names AS n JOIN items AS i ON n.item = i.id WHERE n.sha256 = ? AND n.type = ? AND n.size = ? GROUP BY i.address ORDER BY max(i.id) DESC').all(sha256, type, size) as Got[]
    return { folders: folders.map((r) => r.folder as string), conversations: conversations.map((r) => r.address as string) }
  }

  /** The bytes held, by hash: their type and size. */
  file(sha256: string): { type: string; size: number } | undefined {
    const found = this.q('SELECT type, size FROM files WHERE sha256 = ?').get(sha256) as Got | undefined
    return found && { type: found.type as string, size: found.size as number }
  }

  /** Bytes about to be written: if the host stops before it keeps them, its next start deletes them. */
  pend(sha256: string): void {
    this.q('INSERT OR IGNORE INTO pending (sha256) VALUES (?)').run(sha256)
  }

  /** Bytes written, now held, and no longer due to be deleted. Inside the caller's transaction. */
  keep(sha256: string, type: string, size: number): void {
    this.q('DELETE FROM pending WHERE sha256 = ?').run(sha256)
    this.q('DELETE FROM doomed WHERE sha256 = ?').run(sha256)
    this.q('INSERT OR REPLACE INTO files (sha256, type, size) VALUES (?, ?, ?)').run(sha256, type, size)
  }

  /** Bytes no longer held: no longer served, and due to be deleted from the disk or bucket. */
  doom(sha256: string): void {
    this.q('DELETE FROM pending WHERE sha256 = ?').run(sha256)
    this.q('DELETE FROM files WHERE sha256 = ?').run(sha256)
    this.q('INSERT OR IGNORE INTO doomed (sha256) VALUES (?)').run(sha256)
  }

  isDoomed(sha256: string): boolean {
    return this.q('SELECT 1 FROM doomed WHERE sha256 = ?').get(sha256) !== undefined
  }

  /** Some of the bytes due to be deleted. */
  doomed(limit: number): string[] {
    return (this.q('SELECT sha256 FROM doomed LIMIT ?').all(limit) as Got[]).map((r) => r.sha256 as string)
  }

  /** Bytes deleted, or held again: no longer due to be deleted. */
  forget(sha256: string): void {
    this.q('DELETE FROM doomed WHERE sha256 = ?').run(sha256)
  }

  /** At a start, before any upload: bytes that were being written when the host stopped are due to be deleted. */
  recover(): void {
    this.tx(() => {
      this.q('INSERT OR IGNORE INTO doomed (sha256) SELECT sha256 FROM pending WHERE sha256 NOT IN (SELECT sha256 FROM files)').run()
      this.q('DELETE FROM pending').run()
    })
  }

  // ------------------------------------------------------------------------------------------
  // Removals, by whoever runs the host (scripts/remove.ts): each in one transaction, kept for good.

  /** Whether this entry id, file hash or conversation address was removed here: it is not taken again. */
  isRemoved(kind: Removed, value: string): boolean {
    return this.q('SELECT 1 FROM removed WHERE kind = ? AND value = ?').get(kind, value) !== undefined
  }

  /**
   * An entry removed, by its id, and kept from coming back. A profile entry removed takes its folder
   * with it, as a delete at `profile` would: every entry and knock of it. What it named goes with it,
   * its bytes for the sweep. Whether one was held.
   */
  removeEntry(id: string): boolean {
    return this.tx(() => {
      this.q('INSERT OR IGNORE INTO removed (kind, value) VALUES (?, ?)').run('entry', id)
      const found = this.q('SELECT folder, path FROM entries WHERE id = ?').get(id) as Got | undefined
      if (!found) return false
      if (found.path === PROFILE_PATH) {
        this.q('DELETE FROM entries WHERE folder = ?').run(found.folder as string)
        this.q('DELETE FROM knocks WHERE folder = ?').run(found.folder as string)
        this.q('DELETE FROM pushes WHERE folder = ?').run(found.folder as string)
      } else this.q('DELETE FROM entries WHERE id = ?').run(id)
      this.settleNames()
      return true
    })
  }

  /** A file removed, by its hash: no longer served, its bytes for the sweep, and never taken again, whatever names it. Whether it was held. */
  removeFile(sha256: string): boolean {
    return this.tx(() => {
      this.q('INSERT OR IGNORE INTO removed (kind, value) VALUES (?, ?)').run('file', sha256)
      const held = this.file(sha256) !== undefined
      this.q('DELETE FROM names WHERE sha256 = ?').run(sha256)
      this.settleNames()
      return held
    })
  }

  /** A conversation deleted, by its address: its items and what only they named, and no item taken there again. How many items went. */
  deleteConversation(address: string): number {
    return this.tx(() => {
      this.q('INSERT OR IGNORE INTO removed (kind, value) VALUES (?, ?)').run('conversation', address)
      this.q('DELETE FROM names WHERE item IN (SELECT id FROM items WHERE address = ?)').run(address)
      const gone = Number(this.q('DELETE FROM items WHERE address = ?').run(address).changes)
      this.settleNames()
      return gone
    })
  }

  /** Whether a folder was stopped writing here. */
  isStopped(folder: string): boolean {
    return this.q('SELECT 1 FROM stopped WHERE folder = ?').get(folder) !== undefined
  }

  /** A folder stopped writing here, or let write again. */
  stop(folder: string, stopped = true): void {
    if (stopped) this.q('INSERT OR IGNORE INTO stopped (folder) VALUES (?)').run(folder)
    else this.q('DELETE FROM stopped WHERE folder = ?').run(folder)
  }

  // ------------------------------------------------------------------------------------------
  // Money (money.ts)

  /** A balance, in millionths of a credit: 0 for one never paid into. */
  balance(h: Holder): number {
    const [table, column, id] = balanceOf(h)
    return ((this.q(`SELECT millionths FROM ${table} WHERE ${column} = ?`).get(id) as Got | undefined)?.millionths as number | undefined) ?? 0
  }

  /** Add to a balance. Inside the caller's transaction. */
  add(h: Holder, millionths: number): void {
    const [table, column, id] = balanceOf(h)
    const extra = 'folder' in h ? ', profile' : ''
    this.q(`INSERT INTO ${table} (${column}, millionths${extra}) VALUES (?, ?${extra ? ', 0' : ''}) ON CONFLICT (${column}) DO UPDATE SET millionths = millionths + excluded.millionths`).run(id, millionths)
  }

  /** Take from a balance, if it holds that much: false, and nothing taken, if not. A price of 0 is always taken. Inside the caller's transaction. */
  take(h: Holder, millionths: number): boolean {
    if (millionths === 0) return true
    const [table, column, id] = balanceOf(h)
    return this.q(`UPDATE ${table} SET millionths = millionths - ? WHERE ${column} = ? AND millionths >= ?`).run(millionths, id, millionths).changes === 1
  }

  /** The size of the largest profile entry a folder has paid for here: 0 for none. */
  profileMark(folder: string): number {
    return ((this.q('SELECT profile FROM folder_balances WHERE folder = ?').get(folder) as Got | undefined)?.profile as number | undefined) ?? 0
  }

  /** The largest profile entry a folder has paid for here is now `size`. Inside the caller's transaction. */
  markProfile(folder: string, size: number): void {
    this.q('INSERT INTO folder_balances (folder, millionths, profile) VALUES (?, 0, ?) ON CONFLICT (folder) DO UPDATE SET profile = max(profile, excluded.profile)').run(folder, size)
  }

  /** Each of `ids` spent, all or none: false, and none spent, if one was already. Inside the caller's transaction. */
  spend(ids: string[]): boolean {
    if (ids.some((id) => this.q('SELECT 1 FROM spent WHERE id = ?').get(id))) return false
    for (const id of ids) this.q('INSERT INTO spent (id) VALUES (?)').run(id)
    return true
  }

  /** A buy paid for, by its reference: false if it was before. Inside the caller's transaction. */
  paid(reference: string): boolean {
    return this.q('INSERT OR IGNORE INTO buys (reference) VALUES (?)').run(reference).changes === 1
  }

  /** A gift's reference or a payment, redeemed: false if it was before. Inside the caller's transaction. */
  use(reference: string): boolean {
    return this.q('INSERT OR IGNORE INTO used (reference) VALUES (?)').run(reference).changes === 1
  }

  /** Credits a sponsor's ticket gave, on its bill. Inside the caller's transaction. */
  bill(sponsor: string, credits: number): void {
    this.q('INSERT INTO bill (sponsor, credits) VALUES (?, ?) ON CONFLICT (sponsor) DO UPDATE SET credits = credits + excluded.credits').run(sponsor, credits)
  }

  /** How many credits each sponsor's tickets gave. */
  bills(): Record<string, number> {
    return Object.fromEntries((this.q('SELECT sponsor, credits FROM bill').all() as Got[]).map((r) => [r.sponsor as string, r.credits as number]))
  }

  // ------------------------------------------------------------------------------------------
  // Push subscriptions (pushes.ts)

  /** How many push subscriptions a folder holds, and whether this key's is one of them. */
  pushCount(folder: string, key: string): { count: number; held: boolean } {
    const found = this.q('SELECT count(*) AS count, sum(key = ?) AS held FROM pushes WHERE folder = ?').get(key, folder) as Got
    return { count: found.count as number, held: ((found.held as number | null) ?? 0) > 0 }
  }

  /** A key's push subscription for a folder, in place of the one it had. Inside the caller's transaction. */
  setPush(folder: string, key: string, endpoint: string): void {
    this.q('INSERT INTO pushes (folder, key, endpoint) VALUES (?, ?, ?) ON CONFLICT (folder, key) DO UPDATE SET endpoint = excluded.endpoint').run(folder, key, endpoint)
  }

  /** Drop a key's push subscription for a folder. */
  dropPush(folder: string, key: string): void {
    this.q('DELETE FROM pushes WHERE folder = ? AND key = ?').run(folder, key)
  }

  /** Keep only the folder's push subscriptions by these keys. Inside the caller's transaction. */
  keepPushes(folder: string, keys: string[]): void {
    this.q('DELETE FROM pushes WHERE folder = ? AND key NOT IN (SELECT value FROM json_each(?))').run(folder, JSON.stringify(keys))
  }

  /** Where to ping a folder: its push subscriptions' endpoints. */
  pushesOf(folder: string): string[] {
    return (this.q('SELECT DISTINCT endpoint FROM pushes WHERE folder = ?').all(folder) as Got[]).map((r) => r.endpoint as string)
  }

  /** Drop every push subscription at an endpoint its push service says is gone. */
  dropEndpoint(endpoint: string): void {
    this.q('DELETE FROM pushes WHERE endpoint = ?').run(endpoint)
  }
}

/** Whose balance: a folder's, by folder id, or a conversation's, by address. */
export type Holder = { folder: string } | { conversation: string }

const balanceOf = (h: Holder): [table: string, column: string, id: string] => ('folder' in h ? ['folder_balances', 'folder', h.folder] : ['conversation_balances', 'address', h.conversation])

/** The paths a path is under, its first one, two and three segments, each when it has more: null otherwise. */
function under(path: string): (string | null)[] {
  const segments = path.split('/')
  return [1, 2, 3].map((n) => (segments.length > n ? segments.slice(0, n).join('/') : null))
}

/** What a query found, up to a page's limits: at most `count` (the query's LIMIT) and `bytes`, though always the first. */
function paged(found: Iterable<Got>, limits: PageLimits): Got[] {
  const out: Got[] = []
  let bytes = 0
  for (const one of found) {
    const size = (one.bytes as Uint8Array).length
    if (out.length && bytes + size > limits.bytes) break
    out.push(one)
    bytes += size
  }
  return out
}
