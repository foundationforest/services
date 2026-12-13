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
} as const

export type Choices = typeof CHOICES
