// `/profiles/<address>`: a profile this index holds a profile entry for, a market profile or a
// People profile. Its profile entry; each proof on it with what this index made of it; the checks
// it counts for; what it shows (its badge, ratings, trust, New and voice; a People profile's
// Judgment, with the people it is connected to, connections and reports too) and the statement
// that signs it; its listings, listed or not and why, each with its page and its photos; the
// reviews, reports, connections and vouches it received and gave, each with whether it counts and
// why not, and its weight, and each with the other profile's market, role and checks, its writer's
// or its subject's; each listing, review, report, connection and vouch with its entry's own time;
// and where to message it.
//
// A market profile's page is drawn for a buyer, as the app would show it: its animal, big, on its
// market's color, its name and badges, its rating and how many reviews count, its trust, and the
// button to message it; then a fold saying what its numbers mean, with its own; its listings, as its
// market shows them (a grid or a list, common.ts, layoutOf), and the reviews it received, each with
// its writer's animal and short name; and one fold with everything else this index read. A People
// profile's draws its trust in place of a rating, then the people it is connected to in place of
// listings and reviews. A profile whose market has left the directory says so. On a laptop, the
// head and the folds on the left, the lists on the right.

import { type Check, labelOf } from '../filter.ts'
import { halvesOf, labelIn } from '../label.ts'
import { parse } from '../store.ts'
import { aggregateOf, animalHtml, badgeHtml, firstHost, goneHtml, inWords, isGone, layoutOf, type Listing, listingOf, messageOf, nameText, numbersHtml, type PeopleNumbers, personOf, ratedHtml, resultsHtml, reviewHtml, type Shown, shownFor, trustHtml, wordOf } from './common.ts'
import { icon } from './icons.ts'
import { html, type Page, type Raw, short, urls } from './template.ts'

/**
 * The other profile on an entry: its writer on one received, its subject on one given. Its market,
 * role and checks as the profiles table holds them; null, null and none with no profile entry here.
 */
export type Other = { market: string | null; role: string | null; checks: Check[] }
export type ReviewEntry = {
  reviewer: string
  address: string
  body: { [key: string]: unknown }
  /** The entry's own time, in ms since 1970: its writer's word. */
  time: number
  counted: boolean
  why?: string
  weight: number
} & Other
/** A report, a connection or a vouch: a report's weight is its writer's share of the last voice it showed, a connection's its writer's voice, from 0 to 1; 0 for one that does not count, every vouch among them. */
export type SaidEntry = { writer: string; address: string; body: { [key: string]: unknown }; time: number; counted: boolean; why?: string; weight: number } & Other
type Both<T> = { received: T[]; given: T[] }
export type ProfilePage = {
  index: string
  address: string
  /** Which kind of profile its label makes, when it is one this index counts: market, people, or null. */
  kind: 'market' | 'people' | null
  profile: { [key: string]: unknown }
  checks: Check[]
  /** Each listing with its entry's time, its page and its photos; a deleted one with its last body and that body's time. */
  listings: Array<Listing & { time: number; listed: boolean; why?: string }>
  reviews: Both<ReviewEntry>
  reports: Both<SaidEntry>
  connections: Both<SaidEntry>
  vouches: Both<SaidEntry>
  proofs: Array<{ circuit: unknown; result: string; [key: string]: unknown }>
} & Shown & {
  /** A counted People profile's own numbers: Judgment, connections' total weight and reports' total, and each person it is connected to with how much of their trust they kept against their reports, from 0 to 1, null when their numbers are not known. */
  people?: PeopleNumbers & { connected: Array<{ profile: string; kept: number | null }> }
  statement?: string
  signature?: string
  /** Where to message it: one link per app this index lists. */
  message: Array<{ name: string; url: string }>
}

/** The other profile's columns, from a left join on the profiles table: all null with no profile entry. */
type OtherColumns = { market: string | null; role: string | null; checks: string | null }
const otherOf = (r: OtherColumns): Other => ({ market: r.market, role: r.role, checks: r.checks === null ? [] : parse(r.checks) })

// The other profile's fields come after every field an entry gave before them, so each of those
// keeps its place.
export type ReviewColumns = { address: string; reviewer: string; body: string; time: number; counted: number; why: string | null; weight: number } & OtherColumns
/** A review as a page's JSON gives it, from its row in the reviews table and its other profile's columns. */
export const reviewEntry = (r: ReviewColumns): ReviewEntry => {
  const body = parse<{ [key: string]: unknown }>(r.body)
  return {
    reviewer: r.reviewer,
    address: r.address,
    body,
    time: r.time,
    counted: r.counted === 1,
    ...(r.why !== null && { why: r.why }),
    weight: r.weight,
    ...otherOf(r),
  }
}
type SaidColumns = { address: string; writer: string; body: string; time: number; counted: number; why: string | null; weight: number } & OtherColumns
const said = (r: SaidColumns): SaidEntry => ({ writer: r.writer, address: r.address, body: parse(r.body), time: r.time, counted: r.counted === 1, ...(r.why !== null && { why: r.why }), weight: r.weight, ...otherOf(r) })

const counts = (r: { counted: boolean; why?: string }, more = '') => html`<p>${r.counted ? `Counts${more}.` : html`<span class="red">Does not count: ${r.why}.</span>`}</p>`

function reviewLine(r: ReviewEntry, other: string, base: string): Raw {
  const score = typeof r.body.score === 'string' ? `${r.body.score} of 10` : 'no score'
  return html`<section><p>${score}, <a href="${urls(base).profile(other)}">${short(other)}</a>.${typeof r.body.text === 'string' ? html` ${r.body.text}` : ''}</p>
${counts(r, `, weight ${r.weight.toFixed(2)}`)}</section>`
}

function saidLine(kind: string, r: SaidEntry, other: string, base: string): Raw {
  return html`<section><p>A ${kind}, <a href="${urls(base).profile(other)}">${short(other)}</a>.${typeof r.body.text === 'string' ? html` ${r.body.text}` : ''}</p>
${counts(r, `, weight ${r.weight.toFixed(2)}`)}</section>`
}

const none = html`<p>None.</p>`
const listOf = <T>(items: T[], draw: (item: T) => Raw) => (items.length ? items.map(draw) : none)

export const profile: Page<ProfilePage> = {
  name: 'profile',
  async data({ store, lists, markets, self, base }, [address]) {
    const found = store.db.prepare('select address, body, market, role, label, checks, proofs from profiles where address = ?').get(address ?? '') as
      | { address: string; body: string; market: string | null; role: string | null; label: string | null; checks: string; proofs: string }
      | undefined
    if (!found) return null
    const listings = store.db.prepare('select address, body, time, listed, why from listings where profile = ? order by time desc, address').all(found.address) as Array<{
      address: string
      body: string
      time: number
      listed: number
      why: string | null
    }>
    // Each with the other profile, `other` its column: the writer of one received, the subject of one given.
    const reviews = (column: string, other: string) =>
      (
        store.db
          .prepare(
            `select e.address, e.reviewer, e.subject, e.body, e.time, e.counted, e.why, e.weight, f.market, f.role, f.checks
             from reviews e left join profiles f on f.address = e.${other} where e.${column} = ? order by e.time desc, e.address`,
          )
          .all(found.address) as ReviewColumns[]
      ).map(reviewEntry)
    const saidIn = (table: string) => {
      const of = (column: string, other: string) =>
        (
          store.db
            .prepare(
              `select e.address, e.writer, e.body, e.time, e.counted, e.why, e.weight, f.market, f.role, f.checks
               from ${table} e left join profiles f on f.address = e.${other} where e.${column} = ? order by e.time desc, e.address`,
            )
            .all(found.address) as SaidColumns[]
        ).map(said)
      return { received: of('subject', 'writer'), given: of('writer', 'subject') }
    }
    const entryBody = parse<{ [key: string]: unknown }>(found.body)
    const host = firstHost(entryBody)
    const labelled = labelOf(found, markets)
    const { people, ...shown } = shownFor(store, found.address)
    const connected = () =>
      store.db
        .prepare('select c.subject as profile, p.kept from connections c left join people p on p.profile = c.subject where c.writer = ? and c.counted = 1 order by c.subject')
        .all(found.address) as Array<{ profile: string; kept: number | null }>
    return {
      index: self,
      address: found.address,
      kind: 'kind' in labelled ? labelled.kind : null,
      profile: entryBody,
      checks: parse(found.checks),
      ...shown,
      ...(people && { people: { ...people, connected: connected() } }),
      listings: listings.map((l) => {
        const { address, body, url, photos } = listingOf(base, l.address, parse(l.body), host)
        return { address, body, time: l.time, listed: l.listed === 1, ...(l.why !== null && !l.listed && { why: l.why }), url, photos }
      }),
      reviews: { received: reviews('subject', 'reviewer'), given: reviews('reviewer', 'subject') },
      reports: saidIn('reports'),
      connections: saidIn('connections'),
      vouches: saidIn('vouches'),
      proofs: parse(found.proofs),
      message: messageOf(lists.apps, found.address),
    }
  },
  title: (o) => `Forest index: ${o.kind === 'people' ? 'People' : Object.values(halvesOf(labelIn(o.profile)) ?? {}).join(' ')} ${short(o.address)}`,
  // A review shows its entry's own time as its month, in UTC, the one zone a page with no script can
  // give every reader; the time is its writer's word, as the JSON says. Its writer is drawn by its
  // animal, on its market's color as the JSON gives it beside the review, and its short name.
  body(o, base, site) {
    const subjectOf = (r: { body: { [key: string]: unknown } }) => (typeof r.body.subject === 'string' ? r.body.subject : '')
    const { market = null, role = null } = halvesOf(labelIn(o.profile)) ?? {}
    const isPeople = o.kind === 'people'
    const word = wordOf(site, market, role)
    const counted = o.reviews.received.filter((r) => r.counted).length
    const [first, ...more] = o.message
    const listings = o.listings.map((l) => ({ market, role, listing: l }))
    const who = (address: string, after: Raw | string) =>
      html`<a class="li" href="${urls(base).profile(address)}">${animalHtml(site, address, null, null, 'xs')}<span class="grow">${short(address)}</span><span class="s">${after}</span></a>`
    const rated = isPeople ? trustHtml(o) : html`${ratedHtml(o, counted)}${o.checks.length ? html` <span class="s">·</span> ${trustHtml(o)}` : ''}`
    const lists = isPeople
      ? html`<h2>Connections</h2>
${o.people?.connected.length ? html`<div class="box">${o.people.connected.map((c) => who(c.profile, c.kept === null ? 'numbers not known' : `voice ${(o.connections.received.find((r) => r.writer === c.profile && r.counted)?.weight ?? 0).toFixed(2)}, kept ${c.kept.toFixed(2)}`))}</div>` : html`<p class="s">No one yet.</p>`}`
      : html`<h2>${word ? inWords(word) : 'Listings'}</h2>
${listings.length ? resultsHtml(site, listings, { layout: layoutOf(site, market) }) : html`<p class="s">None yet.</p>`}
<h2 id="reviews">Reviews</h2>
${o.reviews.received.length ? html`<div class="box reviews">${o.reviews.received.map((r) => reviewHtml(site, r, { address: r.reviewer, short: short(r.reviewer), url: urls(base).profile(r.reviewer) }))}</div>` : html`<p class="s">None yet.</p>`}`
    const proofWords = (p: ProfilePage['proofs'][number]) =>
      html`${String(p.circuit)} proof${p.verifier ? ` from ${p.verifier}` : ''}${p.index ? html`, index <code>${String(p.index)}</code>` : ''}${typeof p.total === 'number' ? `, total ${p.total}` : ''}${Array.isArray(p.numbers) ? `, copying ${p.numbers.join(', ')}` : ''}`
    return html`<div class="phead"><div class="me">${animalHtml(site, o.address, market, role, 'lg')}<div><h1>${nameText(market, role, isPeople)}${badgeHtml(o.checks, true)}</h1><span class="s">${short(o.address)}</span><span class="rated">${rated}</span></div></div>
${isGone(site, market) ? goneHtml(market) : ''}${first ? html`<a class="btn go wide" href="${first.url}">${icon('paper-plane-tilt', 'bold')}Message</a>${more.length ? html`<div class="s">${more.map((m, i) => html`${i ? ' · ' : ''}<a class="link" href="${m.url}">Message in the ${m.name}</a>`)}</div>` : ''}` : ''}</div>
${numbersHtml(o, isPeople)}
<div class="lists">${lists}</div>
<details class="fold all"><summary>${icon('file-code')}<span class="grow">Everything this index read about this profile</span>${icon('caret-down')}</summary><div class="fbody"><p>Its address: <code>${o.address}</code></p>
<h3>Reviews received</h3>
${listOf(o.reviews.received, (r) => reviewLine(r, r.reviewer, base))}
<h3>Reviews given</h3>
${listOf(o.reviews.given, (r) => reviewLine(r, subjectOf(r), base))}
<h3>Reports, connections and vouches received</h3>
${listOf([...o.reports.received.map((r) => saidLine('report', r, r.writer, base)), ...o.connections.received.map((r) => saidLine('connection', r, r.writer, base)), ...o.vouches.received.map((r) => saidLine('vouch', r, r.writer, base))], (x) => x)}
<h3>Reports, connections and vouches given</h3>
${listOf([...o.reports.given.map((r) => saidLine('report', r, subjectOf(r), base)), ...o.connections.given.map((r) => saidLine('connection', r, subjectOf(r), base)), ...o.vouches.given.map((r) => saidLine('vouch', r, subjectOf(r), base))], (x) => x)}
<h3>Proofs</h3>
${listOf(o.proofs, (p) => html`<section><p>${proofWords(p)}: ${p.result}.</p></section>`)}
<h3>Signed statement</h3>
${o.statement ? html`<p>What this index signed of what the profile shows, and its signature, which anyone checks against this index's address:</p><p><code>${o.statement}</code></p><p><code>${o.signature}</code></p>` : html`<p>None: this profile does not count here.</p>`}</div></details>`
  },
  ld(o, base, url) {
    const id = `${url}#profile`
    const rating = aggregateOf(o)
    return {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'ProfilePage', '@id': url, url, mainEntity: { '@id': id } },
        { ...personOf(o.address, base), '@id': id },
        ...(rating ? [{ ...rating, itemReviewed: { '@id': id } }] : []),
        ...o.reviews.received
          .filter((r) => r.counted)
          .map((r) => ({
            '@type': 'Review',
            itemReviewed: { '@id': id },
            author: personOf(r.reviewer, base),
            identifier: r.address,
            reviewRating: { '@type': 'Rating', ratingValue: Number(r.body.score), bestRating: 10, worstRating: 1 },
            ...(typeof r.body.text === 'string' && { reviewBody: r.body.text }),
          })),
      ],
    }
  },
}
