// The markets, from the checkout of foundationforest/markets at the commit in MARKETS that
// standard.sh makes beside this directory (../markets), never over the network, through its own
// package, @foundationforest/markets: the directory, each market file, checkEntry, which
// tools/write.ts runs on a public entry's body before this copy signs it, the one check the index
// lists by, and ask, which says what a market asks each role. A copy reads them once, at start
// (server.ts); a test hands it a checkout of its own.
//
// The kinds of entry this copy writes are four of the markets manual's, the same in every market:
// listing, review, vouch and report, each with the fields every market's hold (the package's SHARED:
// a listing's contact, and what every review, vouch and report holds). An entry of a kind sits at
// `<kind>/<id>`. A listing and a review fit only in a market profile, a vouch only in People, the
// person's one profile outside any market, and a report in either. The manual's connection, which
// fits only in People, is not one of them: no tool writes or describes one.

import { type Asked, type Market, type Markets, PEOPLE, previewOf } from '@foundationforest/markets'
import { refuse } from './forest.ts'

/** The kinds of entry this copy writes and describes: listing, review, vouch and report. */
export const KINDS = ['listing', 'review', 'vouch', 'report']

/** A market's file, by a name the directory lists. */
export function marketFile(markets: Markets, name: string): Market {
  return markets.market(name) ?? refuse(`${name} is not a market in the directory; markets lists them`)
}

/**
 * How the values of each shared list the markets name are written, in place of its every value: the
 * markets' build/lists.json holds languages by their ISO 639-1 codes and countries by their ISO
 * 3166-1 alpha-2 codes, which any AI knows, and checkEntry refuses a code the list lacks. A list
 * not named here comes with its values, as any choice's.
 */
const LISTS: { [list: string]: string } = {
  languages: 'a language as its ISO 639-1 code in lower case, such as "es"',
  countries: 'a country as its ISO 3166-1 alpha-2 code in upper case, such as "MX"',
}

/** A field's words for one role, as ask gives them: where it sits in the order, and how to ask it. */
type Words = Pick<Asked, 'name' | 'label' | 'question' | 'hint' | 'start'>
const wordsOf = ({ name, label, question, hint, start }: Asked): Words => ({ name, label, question, ...(hint !== undefined && { hint }), ...(start !== undefined && { start }) })

/**
 * A field's rules, the same for every role, as ask gives them, with how an answer is written
 * (`takes`): a choice's values with how each reads, or for a shared list named in LISTS, its name and
 * how its values are written. Its suggestions, `ask`, are left out: ask has already put them into
 * each role's words.
 */
function rulesOf(asked: Asked) {
  const { name: _, label: __, question: ___, hint: ____, start: _____, ask: ______, choices, values, takes, ...rules } = asked
  const list = typeof values === 'string' ? { list: values } : {}
  if (typeof values === 'string' && Object.hasOwn(LISTS, values)) return { ...rules, ...list, takes: takes.replace(`one of the values in the ${values} list`, LISTS[values]!) }
  return { ...rules, ...list, ...(choices && { choices: Object.fromEntries(choices.map((c) => [c.value, c.label])) }), takes }
}

/** Whether two rules are the same: they are JSON the package made, so the same text. */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * What a market asks, from the package's ask: its file but its fields, with its preview; each
 * field's rules once, by kind (`fields`); and each role's words, in the order a form asks them
 * (`roles`): for its listings, and for a review about a profile of that role, whose fields and words
 * the role reviewed picks. A vouch's and a report's are the same for every role: a vouch's as
 * People asks them, where every vouch is written.
 *
 * A rule may differ by role: a field several only from the roles it names, a price for one spot in a
 * listing by a role that spots is for, and so how its answer is written. So `fields` holds each rule
 * that is the same for every role asked the field, and a role's words hold, beside them, each of its
 * own that is not, so no role reads another's.
 */
export function describe(markets: Markets, market: Market) {
  const { listing: _, review: __, ...file } = market
  const fields: { [kind: string]: { [name: string]: Partial<ReturnType<typeof rulesOf>> } } = Object.fromEntries(KINDS.map((kind) => [kind, {}]))
  const keep = (kind: string, byRole: Array<[string, Asked[]]>) => {
    const all = new Map<string, Array<ReturnType<typeof rulesOf>>>()
    for (const [, asked] of byRole) for (const a of asked) all.set(a.name, [...(all.get(a.name) ?? []), rulesOf(a)])
    for (const [name, rules] of all) fields[kind]![name] = Object.fromEntries(Object.entries(rules[0]!).filter(([key, value]) => rules.every((r) => same(r[key as keyof typeof r], value))))
    return Object.fromEntries(
      byRole.map(([role, asked]) => [
        role,
        asked.map((a) => ({ ...wordsOf(a), ...Object.fromEntries(Object.entries(rulesOf(a)).filter(([key]) => !Object.hasOwn(fields[kind]![a.name]!, key))) })),
      ]),
    )
  }
  const listings = keep('listing', market.roles.map(({ role }) => [role, markets.ask(market.name, role)]))
  const reviews = keep('review', market.roles.map(({ role }) => [role, markets.ask(market.name, role, 'review', role)]))
  const roles = Object.fromEntries(market.roles.map(({ role }) => [role, { listing: listings[role]!, review: reviews[role]! }]))
  const first = market.roles[0]!.role
  const vouch = keep('vouch', [[first, markets.ask(PEOPLE, 'vouch')]])[first]!
  const report = keep('report', [[first, markets.ask(market.name, first, 'report')]])[first]!
  return { market: { ...file, preview: previewOf(market) }, fields, roles, vouch, report }
}
