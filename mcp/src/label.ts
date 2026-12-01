// A profile entry's label, as its `label` states it, and the label's two halves where a tool needs
// them: a market profile's is `<market>/<role>`, People's `people`, one word. A profile entry with
// no `label` states none (the standard's folders/README.md, The profile entry).
//
// labelBeforeLaunch is the one place this copy reads a profile entry written before `label` was its
// one field: `market` and `role`, and no `label`. The directories' reviewers use test profiles in
// that shape. Launch wipes them, and this goes with them (the repo's README, At launch).

import type { Body } from '@foundationforest/folders'

/** A profile entry's label, or null when it states none. */
export const labelIn = (profile: Body): string | null => (typeof profile.label === 'string' ? profile.label : labelBeforeLaunch(profile))

/** A label's market and role, `<market>/<role>`; null for a label with no slash, or more than one. */
export function halvesOf(label: string | null): { market: string; role: string } | null {
  const [market, role, ...more] = label?.split('/') ?? []
  return market && role && more.length === 0 ? { market, role } : null
}

/** A profile entry with `market` and `role` and no `label` read as `<market>/<role>`; any other, null. Goes at launch. */
function labelBeforeLaunch(profile: Body): string | null {
  return typeof profile.market === 'string' && typeof profile.role === 'string' ? `${profile.market}/${profile.role}` : null
}
