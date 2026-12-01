// The public entries the tools write in a profile's folder: a listing, a review, a vouch or a report,
// each at `<kind>/<id>`, checked with the markets package's checkEntry, the index's own check, against
// the profile's market and role, or against the personal profile (label `personal`, no market and no
// role), before anything is signed, so a body refused here would not be listed. The
// subject of a review, vouch or report, and the profile a review's listing names, are checked to be
// addresses, which the markets manual leaves to the standard; a subject among the connection's own
// profiles is refused, as the Forest app refuses it, since nothing public links two profiles of one
// person for the index to catch.

import { randomBytes } from 'node:crypto'
import { type Body, FolderError, checkPath, hex, publicKeyFromAddress } from '@foundationforest/folders'
import { type Market, PERSONAL } from '@foundationforest/markets'
import { folderAt, profileEntryOf, type Own } from './act.ts'
import { refuse } from './forest.ts'
import { marketFile } from './markets.ts'
import type { Ctx } from './params.ts'

/** A new id: 8 random bytes in hex, which says nothing of what it names. */
export const newId = () => hex.encode(randomBytes(8))

/** `path` as a path in a folder, or a refusal saying why it is none. */
export function pathOf(path: string): string {
  try {
    checkPath(path)
  } catch (err) {
    refuse(err instanceof FolderError ? `${path} is no path: ${err.message}` : String(err))
  }
  return path
}

/** Whether a profile entry is the personal profile's: its label personal, with no market and no role. */
export const isPersonal = (profile: Body) => profile.label === PERSONAL && profile.market === undefined && profile.role === undefined

/** Where an entry in the person's profile is checked: its market and role, or the personal profile. */
export type Place = { market: Market; role: string } | { personal: true }

/** Where the profile entry says an entry is checked: the personal profile, or the market it names, as the directory holds it, and its role. */
export function placeOf(ctx: Ctx, me: Own, profile: Body): Place {
  if (isPersonal(profile)) return { personal: true }
  if (typeof profile.market !== 'string') refuse(`${me.label}'s profile entry names no market, so an entry has no kind to fit`)
  return { market: marketFile(ctx.markets, profile.market), role: typeof profile.role === 'string' ? profile.role : '' }
}

/** The market the profile entry names, for a listing: refused, in the markets' words, for the personal profile. */
export function marketOf(ctx: Ctx, me: Own, profile: Body): { market: Market; role: string } {
  const place = placeOf(ctx, me, profile)
  return 'personal' in place ? refuse(ctx.markets.checkEntry(PERSONAL, 'listing', {})!) : place
}

/**
 * The role of the profile a review is about, read from its profile entry, when the body holds a field
 * the market keeps for some roles and that profile is in this market; else none, and checkEntry
 * leaves such a field unchecked.
 */
async function aboutRole(ctx: Ctx, market: Market, body: Body): Promise<string | undefined> {
  const fields = market.review ?? {}
  if (!Object.keys(body).some((name) => fields[name]?.roles) || !publicKeyFromAddress(body.subject)) return undefined
  const theirs = await folderAt(ctx, body.subject as string)
  const profile = theirs && profileEntryOf(theirs)
  return profile?.market === market.name && market.roles.some((r) => r.role === profile.role) ? (profile.role as string) : undefined
}

/** Why `body` does not fit as a `kind` entry in the profile at `place`, or nothing: refused with the first reason. */
export async function checkPublic(ctx: Ctx, place: Place, kind: string, body: Body): Promise<void> {
  const fits =
    'personal' in place
      ? ctx.markets.checkEntry(PERSONAL, kind, body)
      : ctx.markets.checkEntry(place.market.name, place.role, kind, body, kind === 'review' ? await aboutRole(ctx, place.market, body) : undefined)
  const why =
    fits ??
    (kind === 'listing' || publicKeyFromAddress(body.subject) ? null : `subject is the address of the profile the ${kind} is about`) ??
    (kind === 'listing' || !(await ctx.connection()).profiles.some((p) => p.address === body.subject) ? null : `subject is one of the person's own profiles: a ${kind} is about someone else`) ??
    (kind !== 'review' || body.listing === undefined || publicKeyFromAddress((body.listing as string).split('/')[0]) ? null : "listing is a listing's address: <profile address>/listing/<id>")
  if (why) refuse(why)
}
