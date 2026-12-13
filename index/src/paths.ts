// The paths this index keeps, in one place: the profile entry, a verification proof under each
// verifier key, `proof/verification/<64 lowercase hex>`, as the standard writes a verifier key, and
// a listing, `listing/<id>`, its id one path segment, as the shapes place one. Everything else a
// host serves is read past and not kept. A step that adds a path here has each host read again from
// the start (index.ts), and what is already held stays. Later steps add review/, report/,
// connection/, proof/reports/ and proof/trust/.

import { PROFILE_PATH } from '@foundationforest/hosts'
import { VERIFICATION_PATH } from '@foundationforest/verifiers'

/** Where verification proofs are, `proof/verification/<verifier key>`. */
export const PROOFS = `${VERIFICATION_PATH}/`

/** Where listings are, `listing/<id>`: the shapes' kind, never a market's name. */
export const LISTINGS = 'listing/'

/** The paths kept, as `GET /` shows them and each host's row records what it was read for. */
export const KEPT: readonly string[] = [PROFILE_PATH, `${PROOFS}<verifier key>`, `${LISTINGS}<id>`]

const PROOF = /^[0-9a-f]{64}$/
/** One path segment, as hosts spells one. */
const SEGMENT = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** Whether a path is a listing's, `listing/<id>`. */
export const isListing = (path: string): boolean => path.startsWith(LISTINGS) && SEGMENT.test(path.slice(LISTINGS.length))

/** Whether this index keeps entries at this path. */
export const isKept = (path: string): boolean => path === PROFILE_PATH || (path.startsWith(PROOFS) && PROOF.test(path.slice(PROOFS.length))) || isListing(path)
