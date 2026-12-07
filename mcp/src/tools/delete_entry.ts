// Deleting one of the person's listings, reviews, vouches or reports: its entry at <kind>/<id>
// written as deleted, signed with the profile's access key. Nothing else: not the profile entry, not
// the person's notes, not the copies of what it sent.

import { ownFolder, ownProfile, bodyAt, publish } from '../act.ts'
import { pathOf } from '../entries.ts'
import { refuse } from '../forest.ts'
import type { Args, Ctx, Param } from '../params.ts'

export const name = 'delete_entry'
export const title = 'Delete a listing, review, vouch or report'
export const description =
  "Deletes one of the person's own listings, reviews, vouches or reports, in their profile named by label. path names an entry in that profile's folder, not an API endpoint: listing/<id>, review/<id>, vouch/<id> or report/<id>, as list_my_profiles(label) gives it (a listing's id, a written entry's path). The entry is written again with a null body, which deletes its path (Forest's standard: https://github.com/foundationforest/standards/blob/e61a9ae9e2c2c7032e569514393e8f7e8146daeb/folders/README.md#entries). It cannot be undone. Answers the path deleted. Needs the person's login."
export const params: Param[] = [
  { name: 'label', type: 'string', required: true, description: "The person's profile, by its label: <market>/<role>, such as tutoring/tutor." },
  { name: 'path', type: 'string', required: true, description: "An entry in the person's own profile, by its path: listing/<id>, review/<id>, vouch/<id> or report/<id>, as list_my_profiles(label) gives it. Not an API endpoint." },
]
export const login = true
export const annotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: true }

export async function run(args: Args, ctx: Ctx) {
  const path = pathOf(args.path as string)
  const [kind, id, ...more] = path.split('/')
  if (!['listing', 'review', 'vouch', 'report'].includes(kind!) || id === undefined || more.length) refuse('delete_entry takes listing/<id>, review/<id>, vouch/<id> or report/<id>')
  const me = await ownProfile(ctx, args.label as string)
  const { view } = await ownFolder(ctx, me)
  if (bodyAt(view, path) === null) refuse(`${me.label} has no ${path}: list_my_profiles(label) lists what it holds`)
  await publish(ctx, me, view, path, null)
  return { deleted: path }
}
