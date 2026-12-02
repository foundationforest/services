// The index's one file: `index.sqlite` in DATA_DIR, through Node's own SQLite (`node:sqlite`), with
// FTS5 for the text of listings. A fresh schema, made when the file is new; no migrations. Everything
// in it comes back from the hosts but five tables, which a rebuild keeps:
//
//   seen          when this index first saw a verification of each verifier key on each profile, for
//                 a key's `until`: no host can give that back, since a proof carries no date and an
//                 entry's time is its writer's word
//   signed        every signing of its two lists, the reports list and the trust list: the root,
//                 the time, the signature and, for the reports list, the labels it stood for. The
//                 proofs people show are made against them
//   listed        each list's newest signing's leaves: what it serves, and what a pass compares
//                 with, so a list is signed again only when it changed
//   voices        each market profile's last voice it showed, from 0 to 100, and the time of the
//                 trust list's signing its trust proof copied it from: what weighs the reviews and
//                 reports it wrote, after its proof ages out (pass.ts)
//   fresh         each version of a review or report, by its entry's id, that this index read while
//                 its writer showed a fresh trust proof, and when: only such a version counts
//
// The last two are what this index remembers, served whole at /v1/remembered, so anyone can copy
// them. No host can give them back: a proof ages out, and an entry's time is its writer's word.
//
// The file's shape is its SHAPE, kept in SQLite's user_version. A file of another shape, one an
// older copy of this code wrote, is rebuilt when it opens: every table but those five is dropped and
// made again with this code's schema, and the next pass reads the hosts again. `rebuild` (main.ts)
// does the same at any time. A change to this file's tables changes SHAPE.

import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

export const FILE = 'index.sqlite'

/** The shape of the tables below. The files written before it had none, so SQLite's 0. */
export const SHAPE = 4

/** Tables a rebuild keeps. */
const KEPT = ['seen', 'signed', 'listed', 'voices', 'fresh']
const KEPT_SCHEMA = `
create table if not exists seen (
  profile text not null,
  key text not null,
  first integer not null,
  primary key (profile, key)
);
create table if not exists signed (
  list text not null,
  root text not null,
  time integer not null,
  signature text not null,
  labels text,
  leaves integer not null,
  primary key (list, time)
);
create table if not exists listed (list text not null, n integer not null, profile text not null, numbers text not null, primary key (list, n));
create table if not exists voices (profile text primary key, voice integer not null, time integer not null);
create table if not exists fresh (entry text primary key, address text not null, time integer not null);
`

const SCHEMA = `
create table if not exists hosts (url text primary key, cursor integer not null);
-- Every entry a listed host served whose text and signature check, once each.
create table if not exists entries (id text primary key, profile text not null, path text not null, time integer not null, text text not null);
create index if not exists entries_profile on entries (profile);
create index if not exists entries_time on entries (time);
-- Each profile with a current profile entry, and what this index found of it on the last pass: its
-- label, and a market profile's market and role, the label's halves (read.ts).
create table if not exists profiles (
  address text primary key,
  body text not null,
  market text,
  role text,
  label text,
  time integer not null,
  counted integer not null default 0,
  checks text not null default '[]',
  proofs text not null default '[]'
);
-- Every listing this index has read; a deleted one keeps its last body.
create table if not exists listings (
  address text primary key,
  profile text not null,
  body text not null,
  time integer not null,
  deleted integer not null default 0,
  listed integer not null default 0,
  why text
);
create index if not exists listings_profile on listings (profile);
create virtual table if not exists listings_text using fts5 (address unindexed, text);
-- Every live review, and what this index made of it on the last pass; id is its entry's.
create table if not exists reviews (
  address text primary key,
  id text not null,
  reviewer text not null,
  subject text,
  body text not null,
  time integer not null,
  counted integer not null default 0,
  why text,
  weight real not null default 0
);
create index if not exists reviews_subject on reviews (subject);
create index if not exists reviews_reviewer on reviews (reviewer);
-- Every live connection, vouch and report, and what this index made of each on the last pass: a
-- connection's weight is its writer's voice, a report's its writer's share, a vouch's 0.
create table if not exists connections (address text primary key, id text not null, writer text not null, subject text, body text not null, time integer not null, counted integer not null default 0, why text, weight real not null default 0);
create index if not exists connections_subject on connections (subject);
create index if not exists connections_writer on connections (writer);
create table if not exists vouches (address text primary key, id text not null, writer text not null, subject text, body text not null, time integer not null, counted integer not null default 0, why text, weight real not null default 0);
create index if not exists vouches_subject on vouches (subject);
create index if not exists vouches_writer on vouches (writer);
create table if not exists reports (address text primary key, id text not null, writer text not null, subject text, body text not null, time integer not null, counted integer not null default 0, why text, weight real not null default 0);
create index if not exists reports_subject on reports (subject);
create index if not exists reports_writer on reports (writer);
-- A proof check's answer, by a hash of everything the check took.
create table if not exists checked (hash text primary key, ok integer not null);
-- Each person's numbers, unrounded, on the last pass: each counted People profile with a counted
-- reports proof.
create table if not exists people (
  profile text primary key,
  trust real not null,
  judgment real not null,
  voice real not null,
  connections real not null,
  reports real not null,
  kept real not null,
  new integer not null
);
-- What each counted profile shows, as signed, and what search sorts it by. trust is null when it is
-- Outdated.
create table if not exists shown (
  profile text primary key,
  badge integer not null,
  value real,
  count integer not null default 0,
  trust integer,
  new integer not null default 0,
  voice integer not null default 0,
  judgment integer,
  connections real,
  reports real,
  sort real,
  content text not null,
  statement text not null,
  signature text not null
);
`

export type Store = {
  db: DatabaseSync
  /** Whether the file had another shape when it opened, and was rebuilt. */
  rebuilt: boolean
  /** Runs `fn` in one transaction. */
  tx<T>(fn: () => T): T
  /** Drops every table but the five kept, and makes them again, empty. */
  drop(): void
  close(): void
}

/** Every table in the file but the kept ones and SQLite's own, dropped: a full-text table first, which takes its own tables with it. */
function dropAllBut(db: DatabaseSync, keep: string[]): void {
  const tables = () => db.prepare("select name, sql from sqlite_master where type = 'table' and name not like 'sqlite_%'").all() as Array<{ name: string; sql: string | null }>
  for (const t of tables()) if (!keep.includes(t.name) && /^create virtual/i.test(t.sql ?? '')) db.exec(`drop table if exists "${t.name.replaceAll('"', '""')}"`)
  for (const t of tables()) if (!keep.includes(t.name)) db.exec(`drop table if exists "${t.name.replaceAll('"', '""')}"`)
}

export function openStore(dir: string): Store {
  const db = new DatabaseSync(join(dir, FILE))
  db.exec('pragma journal_mode = wal; pragma foreign_keys = on;')
  const tx = <T>(fn: () => T): T => {
    db.exec('begin')
    try {
      const out = fn()
      db.exec('commit')
      return out
    } catch (err) {
      db.exec('rollback')
      throw err
    }
  }
  const shape = (db.prepare('pragma user_version').get() as { user_version: number }).user_version
  const any = db.prepare("select count(*) as n from sqlite_master where type = 'table'").get() as { n: number }
  const rebuilt = shape !== SHAPE && any.n > 0
  if (rebuilt) tx(() => dropAllBut(db, KEPT))
  db.exec(KEPT_SCHEMA + SCHEMA)
  db.exec(`pragma user_version = ${SHAPE}`)
  return {
    db,
    rebuilt,
    tx,
    drop() {
      tx(() => dropAllBut(db, KEPT))
      db.exec(SCHEMA)
    },
    close: () => db.close(),
  }
}

/** A JSON column, parsed. */
export const parse = <T>(text: unknown): T => JSON.parse(text as string) as T
