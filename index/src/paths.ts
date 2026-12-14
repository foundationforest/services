// The paths this index keeps, in one place: the profile entry, a verification proof under each
// verifier key, `proof/verification/<64 lowercase hex>`, as the standard writes a verifier key, and
// the reports and trust proofs under each index key (also 64 lowercase hex),
// a listing, `listing/<id>`, a review, `review/<id>`, a report, `report/<id>`, and a connection,
// `connection/<id>`, each id one path segment, as the shapes place them. Everything else a host
// serves is read past and not kept. A step that adds a path here has each host read again from the
// start (index.ts), and what is already held stays.

import { REPORTS_PATH, TRUST_PATH } from '@foundationforest/indexes'
import { PROFILE_PATH } from '@foundationforest/hosts'
import { VERIFICATION_PATH } from '@foundationforest/verifiers'

/** Where verification proofs are, `proof/verification/<verifier key>`. */
export const PROOFS = `${VERIFICATION_PATH}/`

export const REPORTS = REPORTS_PATH + '/'
export const TRUST_PROOFS = TRUST_PATH + '/'
export const proofKind = (path: string) =>
  path.startsWith(REPORTS) && PROOF.test(path.slice(REPORTS.length)) ? 'reports' :
  path.startsWith(TRUST_PROOFS) && PROOF.test(path.slice(TRUST_PROOFS.length)) ? 'trust' : null

/** Where listings are, `listing/<id>`: the shapes' kind, never a market's name. */
export const LISTINGS = 'listing/'

/** The kinds of what is said about a profile, each at `<kind>/<id>`: the shapes' kinds, never a market's name. */
export const FEEDBACK_KINDS = ['review', 'report', 'connection'] as const
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]

/** The paths kept, as `GET /` shows them and each host's row records what it was read for. */
export const KEPT: readonly string[] = [PROFILE_PATH, `${PROOFS}<verifier key>`, `${REPORTS}<index key>`, `${TRUST_PROOFS}<index key>`, `${LISTINGS}<id>`, ...FEEDBACK_KINDS.map((kind) => `${kind}/<id>`)]

const PROOF = /^[0-9a-f]{64}$/
/** One path segment, as hosts spells one. */
const SEGMENT = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** Whether a path is a listing's, `listing/<id>`. */
export const isListing = (path: string): boolean => path.startsWith(LISTINGS) && SEGMENT.test(path.slice(LISTINGS.length))

/** The kind of a review's, a report's or a connection's path, `<kind>/<id>`, or null for any other path. */
export function kindOf(path: string): FeedbackKind | null {
  const at = path.indexOf('/')
  const kind = path.slice(0, at) as FeedbackKind
  return at > 0 && FEEDBACK_KINDS.includes(kind) && SEGMENT.test(path.slice(at + 1)) ? kind : null
}

/** Whether this index keeps entries at this path. */
export const isKept = (path: string): boolean => path === PROFILE_PATH || (path.startsWith(PROOFS) && PROOF.test(path.slice(PROOFS.length))) || proofKind(path) !== null || isListing(path) || kindOf(path) !== null
