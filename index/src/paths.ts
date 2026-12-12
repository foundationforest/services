// The paths this index keeps, in one place: a path ending in `/` keeps every path under it, any
// other keeps itself alone. Everything else a host serves is read past and not kept. A later step
// adds its own here (listing/, review/, report/, connection/, proof/reports/, proof/trust/): each host
// is then read again from the start (read.ts), and what is already held stays.

import { PROFILE_PATH } from '@foundationforest/hosts'
import { VERIFICATION_PATH } from '@foundationforest/verifiers'

/** Where verification proofs are, `proof/verification/<verifier key>`. */
export const PROOFS = `${VERIFICATION_PATH}/`

export const KEPT: readonly string[] = [PROFILE_PATH, PROOFS]

/** Whether this index keeps entries at this path. */
export const isKept = (path: string): boolean => KEPT.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p))
