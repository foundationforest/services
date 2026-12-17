// This index's own choices, each a number the README's Its choices lists beside its name
// (test/readme.test.ts holds the two to each other).

export const CHOICES = {
  /** Seconds a fetch may take, its body read included. */
  fetchSeconds: 60,
  /** Bytes a fetch's answer may hold: a feed page past this ends the read of that host. */
  fetchBytes: 16_777_216,
  /** Redirects a fetch follows, each checked as the first request is. */
  redirects: 3,
  /** Pages a pass reads from one host before it moves on: the next pass goes on from there. */
  pages: 10,
  /** Rows a page of `GET /v1/seen` holds. */
  seenPage: 1000,
  /** Listings a page of search holds at most. */
  searchPage: 20,
  /** Listings a search looks at, at most, before it answers with what it found and a cursor. */
  searchScan: 2000,
  /** Milliseconds a search runs, at most, before it answers the same way. */
  searchMs: 100,
  /** Degrees of latitude and longitude a grid cell of the place index spans. */
  cellDegrees: 0.5,
  /** Names of places a list of the place picker's suggestions gives at most, those with the most listings. */
  placeNames: 200,
  /** People at least in each city the place picker suggests after the places listings are in, so a person finds their own. */
  cityPeople: 500_000,
  /** Listings not listed a folder's answer shows, at most, by id: each says why at its own route too. */
  folderListings: 1000,
  /** Reviews, reports or connections a page of their routes holds. */
  feedbackPage: 20,
  /** A proof counts through this many days from its signing. */
  proofDays: 30,
  /** Days before signing a list again even with nothing changed. */
  signDays: 15,
  /** Years a link is kept once its folder no longer counts with its profile id and nothing hangs on it. */
  linkYears: 5,
} as const

export type Choices = { [K in keyof typeof CHOICES]: number }
