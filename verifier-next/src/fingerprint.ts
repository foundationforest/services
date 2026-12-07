// The scrambled copies of who an ID check is for, so the ID check counts each person and each
// document once across numbers (server.ts's `signId`). The table and its key keep the old name,
// `fingerprint`.
//
// Three kinds, each a label inside the scramble and the table's `kind` beside it, so one kind never
// matches another:
//
//   name     who: the first given name, the first family name and the birth date, cleaned; one copy
//            an ID check. Two IDs of one person match when their three details do, whatever their
//            countries.
//   number   which document: its issuing country and one of its numbers, as Didit read them; one
//            copy each for its document number and its personal number, when it has one. One
//            document always gives the same copies, so a document checked again matches itself.
//   personal the mark that a number's ID showed a national number (Didit's `personal_number`): the
//            ID's country and type, with that number's keyed hash, so the marks of two people of one
//            country never look alike. It tells a namesake from a person who deleted their face: two
//            IDs of one country and one type that show different national numbers are two people
//            (server.ts's `seenBefore`). The type too, as an ID card and a passport of one country do
//            not always put the same number in that field. The number itself has its `number` copy.
//
// Each is one value, scrambled by scrypt (RFC 7914), a scramble made slow on purpose, with the key the
// verifier's secret derives under `fingerprint` (secret.ts) as its salt: keyed, one-way, and the same
// details always the same value, so a check finds a match by its own value alone. Nothing else of the
// ID is kept, and no copy holds a rule of any country: the same for every ID. The copies go five years
// after Didit first kept their number's face (store.ts, server.ts's `sweep`).
//
// SCRYPT's cost, 64 MB and about a fifth of a second a copy, is the point: without the secret no
// guess can be tested at all; with it, only a guessed name and birth date, one at a time. Every birth
// date in a hundred years for one known name is about two hours of one machine's time; the whole
// table, every common first name by every common last name by every birth date, thousands of years.
//
// The names are cleaned: capitals, no accents, an apostrophe dropped and anything else that is not a
// letter a space, single spaces; then each is its first word. They come from the document's
// machine-readable zone when it has one, as passports and most ID cards do: written there without
// accents and in Latin letters by its own rules, they are the same on every such document of one
// person. Otherwise from what Didit read on its face. The first word, not Didit's
// `extra_fields.first_surname`, which only some IDs give: a first surname of three words is one word
// on one ID and three on another, and only its first word is the same on both. The birth date never
// comes from the zone, which writes its year in two digits: Didit's `date_of_birth` is whole, the same
// on every document. A document without a birth date or any name gives no copy, and its check is
// `id_unclear`: a signature made without one would count nobody.

import { scrypt } from 'node:crypto'

import { type Decision, yearsOld } from './didit.ts'

/** The kinds of copy: the label inside the scramble, and the table's `kind`. */
export type Kind = 'name' | 'number' | 'personal'

/** Who an ID check is for, as the copy takes it: the first given name and the first family name, cleaned, either empty, and the birth date. */
export type Person = { firstName: string; lastName: string; birth: string }

/** scrypt's cost: N, r and p, the memory it may take, and the length of its value. */
export const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024, bytes: 32 } as const

/** A name cleaned: capitals, no accents, no apostrophe, and anything else not a letter a space, single spaces. */
export function clean(name: string): string {
  return name
    .toUpperCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/['’ʼ`´]/gu, '')
    .replace(/\P{L}+/gu, ' ')
    .trim()
}

const first = (names: string) => clean(names).split(' ')[0] ?? ''

/** Who the document is for, from what Didit read, or null when it lacks a birth date (a real one, in a life, at `at`) or any name. */
export function personOf(decision: Decision, at: number): Person | null {
  const document = decision.document ?? {}
  const [given, family] = decision.mrz
    ? [decision.mrz.given, decision.mrz.family]
    : document.first_name || document.last_name
      ? [document.first_name ?? '', document.last_name ?? '']
      : [document.full_name ?? '', '']
  const person = { firstName: first(given), lastName: first(family), birth: (document.date_of_birth ?? '').trim() }
  if (!person.firstName && !person.lastName) return null
  if (yearsOld(person.birth, at) === null) return null
  return person
}

/** One copy: scrypt of the kind's label and the details, joined by 0 bytes, with `key` as its salt. */
export function scrambled(key: Uint8Array, kind: Kind, details: string[]): Promise<Uint8Array> {
  const { bytes, ...cost } = SCRYPT
  return new Promise((resolve, reject) => scrypt([kind, ...details].join('\0'), key, bytes, cost, (error, value) => (error ? reject(error) : resolve(new Uint8Array(value)))))
}

/** The person's copy. */
export const copyOf = (key: Uint8Array, person: Person) => scrambled(key, 'name', [person.firstName, person.lastName, person.birth])

/** What a national number's mark is of: the ID's issuing country and type, as Didit read them, trimmed. */
export type National = { country: string; type: string }

/** The ID's country and type when it shows a national number, its `personal_number`; null when Didit read no personal number, country or type. */
export function nationalOf(decision: Decision): National | null {
  const document = decision.document ?? {}
  const [personal, country, type] = [document.personal_number, document.issuing_state, document.document_type].map((value) => (value ?? '').trim())
  return personal && country && type ? { country, type } : null
}

/** The mark that the number under `vendorData` holds a national number on an ID of this country and type. */
export const markOf = (key: Uint8Array, vendorData: string, national: National) => scrambled(key, 'personal', [vendorData, national.country, national.type])

/** The document numbers the `number` copies are of, by Didit's names. */
export const NUMBERS = ['document_number', 'personal_number'] as const

/**
 * The document's copies, one for each of its numbers Didit read, each with its issuing country, as
 * Didit read them, trimmed: none for a document Didit read no document number on.
 */
export async function numbersOf(key: Uint8Array, decision: Decision): Promise<Uint8Array[]> {
  const document = decision.document ?? {}
  if (!document.document_number?.trim()) return []
  const country = (document.issuing_state ?? '').trim()
  const numbers = [...new Set(NUMBERS.map((name) => (document[name] ?? '').trim()).filter(Boolean))]
  return Promise.all(numbers.map((value) => scrambled(key, 'number', [country, value])))
}
