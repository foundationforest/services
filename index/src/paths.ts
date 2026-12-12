// The paths this index keeps, in one place: the profile entry, and a verification proof under each
// verifier key, `proof/verification/<64 lowercase hex>`, as the standard writes a verifier key.
// Everything else a host serves is read past and not kept. A later step adds its own here (listing/,
// review/, report/, connection/, proof/reports/, proof/trust/): each host is then read again from
// the start (index.ts), and what is already held stays.

import { PROFILE_PATH } from '@foundationforest/hosts'
import { VERIFICATION_PATH } from '@foundationforest/verifiers'

/** Where verification proofs are, `proof/verification/<verifier key>`. */
export const PROOFS = `${VERIFICATION_PATH}/`

/** The paths kept, as `GET /` shows them and each host's row records what it was read for. */
export const KEPT: readonly string[] = [PROFILE_PATH, `${PROOFS}<verifier key>`]

const PROOF = /^[0-9a-f]{64}$/

/** Whether this index keeps entries at this path. */
export const isKept = (path: string): boolean => path === PROFILE_PATH || (path.startsWith(PROOFS) && PROOF.test(path.slice(PROOFS.length)))
