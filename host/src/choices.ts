// The host's choices, in one place: how large an entry, an item, a knock and a file it takes, which
// file types, how many a request carries, how large a request and a page are, what a write costs and
// what a piece is worth, how many closed ids of knocks it never held a folder keeps, how many push
// subscriptions a folder holds and how often it is pinged, and how much it does at once before it
// answers busy; and the four hooks, one for each request that may
// cost money (entries, files, items, knocks), each answering take, or refuse with a reason. README.md,
// How we run it, says each number in words.
//
// The sizes are in decimal bytes on purpose: a reader takes an entry, and a page's item or knock with
// the host's own block in front, up to the standard's MAX_ENTRY_READ, 1,048,576 bytes, unless told
// otherwise, so 1,000,000 leaves room and every reader takes all this host serves. A file's
// 50,000,000 is the standard's MAX_FILE_READ.

import type { Item, Knock } from '@foundationforest/conversations'
import type { Entry } from '@foundationforest/hosts'

export const CHOICES = {
  /** The largest entry it takes, on the wire, all three blocks. */
  maxEntry: 1_000_000,
  /** The largest item, both blocks. */
  maxItem: 1_000_000,
  /** The largest knock, both blocks. */
  maxKnock: 16_000,
  /** The largest file. */
  maxFile: 50_000_000,
  /** The file types it takes: a locked file's is always application/octet-stream. */
  types: ['image/png', 'image/jpeg', 'video/mp4', 'application/octet-stream'] as readonly string[],
  /** Entries, items or knocks one request carries. */
  maxBatch: 100,
  /** The largest request of entries, items or knocks: room for a full batch of small ones, or four of the largest. */
  maxRequest: 4 * 1024 * 1024,
  /** The largest request of flags: a hundred flags are about 11 KB. */
  maxFlags: 64 * 1024,
  /** The largest read of a folder or a conversation, and the largest list or remove request (about 230 bytes). */
  maxAsk: 16 * 1024,
  /** How many entries, items or knocks a page holds at most. */
  pageCount: 1_000,
  /** How many bytes a page holds at most, though always one entry, item or knock while there is one. */
  pageBytes: 4 * 1024 * 1024,
  /** Seconds a link to a file in the bucket works: long enough to follow it at once, never to keep it. */
  linkSeconds: 300,
  /** What 1,000 bytes of an entry or an item cost, in millionths of a credit: 0.0036 credits. */
  dataPerKB: 3_600,
  /** What 1,000 bytes of a file cost, in millionths of a credit: 0.00037 credits. */
  filePerKB: 370,
  /** What a piece is worth, in millionths of a credit: 0.05 credits, a twentieth. */
  piece: 50_000,
  /**
   * Bytes a profile entry that leaves, naming this host no longer, may add free above the largest its
   * folder has paid for here: a full list of hosts, the standard's eight, each at most 270 bytes in
   * the entry's text (`https://`, a DNS name's 253 characters, `:65535`, its quotes and a comma).
   * Up to the one held and these, leaving is never refused, whatever its size, and never put to the
   * hook (host.ts).
   */
  leavingRoom: 2_160,
  /** The most pieces one buy may ask for: 5 credits, and a hundred blind signatures, about 45 ms. */
  maxBuy: 100,
  /** The most pieces one spend carries. */
  maxSpend: 100,
  /**
   * Knocks one request carries on a host that charges: each is paid with a piece in the request's
   * forest-payment header, 472 characters, so eight keep the header under 4 KB, well inside the
   * 16 KB Node takes for every header together. More are refused `batch`, and the standard's client
   * sends halves.
   */
  maxPaidKnocks: 8,
  /**
   * Closed ids of knocks it never held, kept for each folder: the latest this many removes. Every id
   * of a knock it held stays closed for good. The standard keeps every closed id, held or not; only
   * the folder's own keys can close one, but nothing else bounds them, so past this many the oldest
   * is forgotten, and a knock with that id is taken again if it comes.
   */
  maxClosed: 1_000,
  /** Push subscriptions a folder may hold here: one a key, for a few devices. */
  maxPushes: 5,
  /** Seconds between two pings of one folder, at least: news within them gives one more ping at their end. */
  pushSeconds: 10,
  /**
   * Requests in flight that check a key's signature: entries, lists and removes of knocks, buys,
   * balance reads and push registrations. One event loop checks them one after another: a full
   * request of entries takes about 0.3 s, and of profile entries, each signed by its main key, about
   * 1 s, so a read waits at most about 8 s behind eight; more in flight would only wait longer. Past
   * it, busy.
   */
  maxChecking: 8,
  /**
   * Bytes of writes' bodies held in memory at once: each upload, and each request of entries,
   * items, knocks or flags, counted at the size it is read to. Sized for one Railway service of
   * 8 GB: twenty of the largest file, about twice that at most while each is joined, with room for
   * Node and the pages it serves. Past it, busy, but one write alone is always taken, whatever its
   * size, so none waits for good.
   */
  maxHeld: 1_000_000_000,
  /**
   * Bytes of profile entries, counted as they came, kept read in memory (store.ts), the least lately
   * read going first: a knock or a list or remove request reads its folder's, about 30 ms for the
   * largest, and about 0.05 ms once kept. Read, one takes 4 to 5 times its bytes in memory, so this
   * is about 450 MB of the 8 GB, beside `maxHeld`.
   */
  profilesKept: 100_000_000,
  /** Seconds a busy answer asks a client to wait, its Retry-After: about one full request's check. */
  busySeconds: 1,
}

export type Choices = typeof CHOICES

/**
 * A hook's answer: take it, or refuse it with a reason the host answers as `refused`, and, when what
 * is missing is payment, the `payment` field the standard lets a refusal carry, the host's own: here,
 * what the write costs, in credits as decimal text, never the balance.
 */
export type Take = { take: true } | { take: false; reason: string; payment?: string }

/**
 * An entry that passed every check, before it is stored, and its size on the wire. Never asked about
 * a profile entry for a folder the host holds that is no larger than the one it holds: the standard
 * says a host MUST NOT refuse that, so the request code takes it without asking. Nor about one that
 * leaves, no larger than the one held and `leavingRoom`, which this host never refuses either.
 */
export type EntryAsk = { entry: Entry; size: number }
/** A file's bytes that passed every check, already written, before the host keeps them: the folders whose current entries name them, and the addresses of the conversations whose items do. */
export type FileAsk = { sha256: string; type: string; size: number; folders: string[]; conversations: string[] }
/** An item that passed every check, before it is numbered. */
export type ItemAsk = { item: Item; size: number }
/** A knock that passed every check, before it is stored, and its place in the request, from 0: a payment by position names it so. */
export type KnockAsk = { knock: Knock; size: number; i: number }

/**
 * The hooks. Each is synchronous and runs inside the transaction that stores what it takes, so a
 * hook that charges, from a table in the same database, charges exactly what is stored: both commit,
 * or neither. `payment` is the request's `forest-payment` header, as it came.
 */
export type Hooks = {
  entry(ask: EntryAsk, payment?: string): Take
  file(ask: FileAsk, payment?: string): Take
  item(ask: ItemAsk, payment?: string): Take
  knock(ask: KnockAsk, payment?: string): Take
}

const TAKE: Take = { take: true }

/** Every hook takes, for nothing. */
export const FREE: Hooks = {
  entry: () => TAKE,
  file: () => TAKE,
  item: () => TAKE,
  knock: () => TAKE,
}
