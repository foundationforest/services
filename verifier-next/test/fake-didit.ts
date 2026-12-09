// A stand-in for Didit, for tests on this machine only: the verifier's own test of its three recipes,
// since a script has no face. It answers the calls the verifier's Didit client makes (src/didit.ts),
// in Didit's API v3 shape, for one application with three workflows: the face recipe's, the ID
// recipe's and the strong recipe's, named by FAKE_DIDIT_FACE_WORKFLOW_ID, FAKE_DIDIT_ID_WORKFLOW_ID and
// FAKE_DIDIT_STRONG_WORKFLOW_ID.
//
//   POST /v3/session/                   opens a session on one of the three workflows, under the
//                                       `vendor_data` it is sent: {session_id, url}; a session on any
//                                       other workflow is a 400
//   GET  /v3/session/{id}/decision/     what the session came to, by the `sandbox_scenario` it was
//                                       opened with, as Didit's sandbox application does: `review_…` is
//                                       In Review, `decline_…` Declined, anything else (or none)
//                                       Approved; a scenario that names `duplicated_face` is a face
//                                       Didit has seen under another user, Declined, its
//                                       `decision_trace.status_warnings` naming DUPLICATED_FACE; its
//                                       `vendor_data`; one liveness step of that status, with a selfie
//                                       and its `matches`: each template kept of its user once that user
//                                       was deleted keeping it, at 99%, as its own user's faces are left
//                                       out;
//                                       on the ID and strong workflows, one document step and one face
//                                       match of that status too, the document read as a name and a
//                                       document number made up for that session, a fixed birth date,
//                                       and the country of its `expected_details` (else GBR); on the
//                                       strong workflow, then the government step ways.json names for
//                                       that country, the register's ID lookup or the first wallet, of
//                                       that status, returning that name and birth date. A session it
//                                       never opened is a 404.
//   POST /v3/face-search/               the faces like the selfie sent: it cannot see a face, so every
//                                       face of the user whose session the selfie came from, at 99%,
//                                       each session it holds of that user and each template kept of
//                                       it, by its `biometric_template_id`, under its user's
//                                       `vendor_data`, or none once that user was deleted keeping it
//   DELETE /v3/session/{id}/delete/     deletes the session: its decision and its photo are gone; 200
//                                       {session_id, face_retention_outcome}, `retained_with_user` and
//                                       the new template's `biometric_template_uuid` and
//                                       `biometric_template_expires_at` when the body asks to retain
//                                       the face (`retain_face_embeddings`, for `face_retention_days`),
//                                       the template kept under its user, else `deleted`; 404 for a
//                                       session it does not have
//   GET  /v3/users/?limit=&offset=      its users, newest session first: {count, next, previous,
//                                       results}, each result its vendor_data and last_session_at
//   GET  /v3/users/{vendor_data}/       one user, its vendor_data and last_session_at; 404 for none
//   GET  /v3/biometric-templates/?vendor_data=&limit=&offset=
//                                       the templates kept on each user whose vendor_data holds the one
//                                       asked, in any case: {count, next, previous, results}, each its
//                                       uuid, its user's vendor_data and when it expires
//   POST /v3/users/delete/              deletes the users of `vendor_data_list` and every session of
//                                       theirs, open ones too; their templates purged, or, when the body
//                                       asks to retain them, kept with no user: 200 {deleted,
//                                       retained_face_templates}, each kept template's uuid and when it
//                                       expires
//   POST /v3/biometric-templates/delete/  purges the templates of `template_uuids`: 200 {results}, each
//                                       `purged` or `already_purged`; 404 for one it never kept
//   GET  /photo/{id}                    the selfie: a few bytes that are no photo, naming its session.
//                                       The verifier runs with FACE_MODEL=stand-in beside it, one
//                                       embedding for everyone, so nothing reads them as a face.
//
// It cannot see a face, so it has seen no one but by a scenario: every check passes unless a scenario
// says otherwise, each ID check for a person and a document no one has seen.
// It listens on 127.0.0.1 only, and the verifier takes the stand-in embedding only with a Didit on
// loopback; nothing in the verifier's image starts it. It keeps in memory the sessions it holds, their
// workflows, `vendor_data`, scenarios and presets and, for an ID or strong session, the name and the
// number it made up; its users, with when each one's newest session opened; and the templates it
// kept, each with the user it was of and when it expires, and the ids of those it purged, nothing
// else, and forgets them when it stops. It logs nothing per request.

import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

import { WAYS } from '../src/ways.ts'

const port = Number(process.env.FAKE_DIDIT_PORT || 8090)
const workflows = { face: process.env.FAKE_DIDIT_FACE_WORKFLOW_ID, id: process.env.FAKE_DIDIT_ID_WORKFLOW_ID, strong: process.env.FAKE_DIDIT_STRONG_WORKFLOW_ID }
for (const [check, workflow] of Object.entries(workflows)) if (!workflow) throw new Error(`fake-didit: no workflow for the ${check} recipe`)

type Session = { workflow: string; vendorData: string; status: string; seen: boolean; country: string; lastName?: string; number?: string }
/** Each session it opened: its workflow, its `vendor_data`, its status, whether it saw the face before, its country, and for an ID or strong session the name and the document number it makes up. */
const opened = new Map<string, Session>()
/** Each user, by `vendor_data`: when its newest session opened. */
const users = new Map<string, number>()
/** Each template kept, by its id: whose face it is, the user it is kept under, or null once that user was deleted keeping it, and when it expires. */
const templates = new Map<string, { of: string; user: string | null; expires: string }>()
/** The ids of the templates it purged. */
const purged = new Set<string>()
const decision = /^\/v3\/session\/([0-9a-f-]{36})\/decision\/$/
const deletion = /^\/v3\/session\/([0-9a-f-]{36})\/delete\/$/
const photo = /^\/photo\/([0-9a-f-]{36})$/
const list = /^\/v3\/users\/\?(.*)$/
const oneUser = /^\/v3\/users\/([^/?]+)\/$/
const kept = /^\/v3\/biometric-templates\/\?(.*)$/
/** When a template kept now for `days` days expires. */
const expiry = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
/** A number of days a template may be kept for, as Didit takes it. */
const retention = (days: unknown) => Number.isInteger(days) && (days as number) >= 1 && (days as number) <= 3650
/** What the selfie's bytes say: no face, and its session. */
const SELFIE = 'stand-in selfie: no face, session '

/** The status a sandbox scenario comes to. */
const statusOf = (scenario: string) => (scenario.startsWith('review') ? 'In Review' : scenario.startsWith('decline') ? 'Declined' : 'Approved')

const BIRTH = '1990-01-01'

/** The government step of a strong session: its country's register, or its first wallet, returning the document's name and birth date. */
function governmentStep(session: Session, status: string): Record<string, unknown> {
  const way = WAYS[session.country]
  const name = { first_name: 'Sam', last_name: session.lastName, full_name: `Sam ${session.lastName}`, date_of_birth: BIRTH }
  if (way && 'wallets' in way) {
    return { status, verification_method: 'wallet', wallet_provider: way.wallets[0], wallet_verification: { provider: way.wallets[0], attributes: { given_name: 'Sam', family_name: session.lastName, birthdate: BIRTH } }, ...name }
  }
  const comparison = Object.entries({ full_name: name.full_name, date_of_birth: BIRTH }).map(([field, value]) => ({ field, provided: value, record: value, result: 'match' }))
  return { status, verification_method: 'id_lookup', id_lookup: { source: 'register', comparison }, ...name }
}

const server = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (chunk: Buffer) => chunks.push(chunk))
  req.on('end', () => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const json = () => {
      try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
      } catch {
        return {}
      }
    }
    if (req.method === 'POST' && req.url === '/v3/session/') {
      const body = json() as { workflow_id?: unknown; vendor_data?: unknown; sandbox_scenario?: unknown; expected_details?: { id_country?: unknown } }
      const workflow = String(body.workflow_id ?? '')
      if (!Object.values(workflows).includes(workflow)) return send(400, { workflow_id: ['Workflow not found.'] })
      const id = randomUUID()
      const scenario = String(body.sandbox_scenario ?? '')
      const seen = scenario.includes('duplicated_face')
      const country = typeof body.expected_details?.id_country === 'string' ? body.expected_details.id_country : 'GBR'
      const session: Session = { workflow, vendorData: String(body.vendor_data ?? ''), status: seen ? 'Declined' : statusOf(scenario), seen, country }
      opened.set(id, workflow === workflows.face ? session : { ...session, lastName: `Standin ${randomBytes(6).toString('hex')}`, number: randomBytes(5).toString('hex').toUpperCase() })
      users.set(session.vendorData, Date.now())
      return send(201, { session_id: id, url: `https://fake-didit.invalid/session/${id}`, status: 'Not Started', workflow_id: workflow })
    }
    if (req.method === 'POST' && req.url === '/v3/face-search/') {
      const from = new RegExp(`${SELFIE}([0-9a-f-]{36})`).exec(Buffer.concat(chunks).toString('latin1'))
      const user = from ? opened.get(from[1]!)?.vendorData : undefined
      const sessions = [...opened].filter(([, session]) => user !== undefined && session.vendorData === user)
      const kept = [...templates].filter(([, template]) => user !== undefined && template.of === user)
      const matches = [
        ...sessions.map(([id, session]) => ({ session_id: id, session_number: 0, similarity_percentage: 99, source: 'session', vendor_data: session.vendorData })),
        ...kept.map(([id, template]) => ({ session_id: null, biometric_template_id: id, similarity_percentage: 99, source: 'retained_template', vendor_data: template.user })),
      ]
      return send(200, { request_id: randomUUID(), face_search: { status: 'Approved', total_matches: matches.length, matches } })
    }
    if (req.method === 'POST' && req.url === '/v3/users/delete/') {
      const body = json() as { vendor_data_list?: unknown; retain_face_embeddings?: unknown; face_retention_days?: unknown }
      const list = Array.isArray(body.vendor_data_list) ? body.vendor_data_list : []
      if (list.length === 0) return send(400, { vendor_data_list: ['This field is required unless delete_all is true.'] })
      const retain = body.retain_face_embeddings === true
      if (retain && !retention(body.face_retention_days)) return send(400, { face_retention_days: ['Between 1 and 3650.'] })
      const deleted = list.filter((user) => users.delete(user)).length
      for (const [id, session] of opened) if (list.includes(session.vendorData)) opened.delete(id)
      const kept: { uuid: string; expires_at: string }[] = []
      for (const [id, template] of templates) {
        if (template.user === null || !list.includes(template.user)) continue
        if (!retain) {
          templates.delete(id)
          purged.add(id)
          continue
        }
        template.user = null
        template.expires = expiry(body.face_retention_days as number)
        kept.push({ uuid: id, expires_at: template.expires })
      }
      return send(200, { deleted, retained_face_templates: kept })
    }
    if (req.method === 'POST' && req.url === '/v3/biometric-templates/delete/') {
      const body = json() as { template_uuids?: unknown }
      const ids = Array.isArray(body.template_uuids) ? body.template_uuids.map(String) : []
      if (ids.some((id) => !templates.has(id) && !purged.has(id))) return send(404, { detail: 'Biometric template not found.' })
      const results = ids.map((id) => ({ uuid: id, outcome: templates.delete(id) ? 'purged' : 'already_purged' }))
      for (const id of ids) purged.add(id)
      return send(200, { results })
    }
    const deleted = req.method === 'DELETE' ? deletion.exec(req.url ?? '') : null
    if (deleted) {
      const gone = opened.get(deleted[1]!)
      if (!gone) return send(404, { detail: 'Not found.' })
      const body = json() as { retain_face_embeddings?: unknown; face_retention_days?: unknown }
      const retain = body.retain_face_embeddings === true
      if (retain && !retention(body.face_retention_days)) return send(400, { face_retention_days: ['Between 1 and 3650.'] })
      opened.delete(deleted[1]!)
      if (!retain) return send(200, { session_id: deleted[1], session_number: 0, face_retention_outcome: 'deleted', deleted_child_verifications: 0 })
      const template = randomUUID()
      const expires = expiry(body.face_retention_days as number)
      templates.set(template, { of: gone.vendorData, user: gone.vendorData, expires })
      return send(200, { session_id: deleted[1], session_number: 0, face_retention_outcome: 'retained_with_user', biometric_template_uuid: template, biometric_template_expires_at: expires, deleted_child_verifications: 0 })
    }
    const listed = req.method === 'GET' ? list.exec(req.url ?? '') : null
    if (listed) {
      const query = new URLSearchParams(listed[1])
      const [limit, offset] = [Number(query.get('limit') ?? 50), Number(query.get('offset') ?? 0)]
      const all = [...users].sort(([, a], [, b]) => b - a)
      const results = all.slice(offset, offset + limit).map(([vendorData, at]) => ({ vendor_data: vendorData, last_session_at: new Date(at).toISOString() }))
      const next = offset + limit < all.length ? `http://127.0.0.1:${port}/v3/users/?limit=${limit}&offset=${offset + limit}` : null
      return send(200, { count: Math.min(all.length, 100), next, previous: null, results })
    }
    const one = req.method === 'GET' ? oneUser.exec(req.url ?? '') : null
    if (one) {
      const at = users.get(decodeURIComponent(one[1]!))
      if (at === undefined) return send(404, { detail: 'Not found.' })
      return send(200, { vendor_data: decodeURIComponent(one[1]!), last_session_at: new Date(at).toISOString(), session_count: 1 })
    }
    const templatesAsked = req.method === 'GET' ? kept.exec(req.url ?? '') : null
    if (templatesAsked) {
      const query = new URLSearchParams(templatesAsked[1])
      const [limit, offset] = [Number(query.get('limit') ?? 50), Number(query.get('offset') ?? 0)]
      const of = (query.get('vendor_data') ?? '').toLowerCase()
      const all = [...templates].filter(([, template]) => template.user !== null && template.user.toLowerCase().includes(of))
      const results = all.slice(offset, offset + limit).map(([id, template]) => ({ uuid: id, vendor_data: template.user, status: 'active', expires_at: template.expires }))
      const next = offset + limit < all.length ? `http://127.0.0.1:${port}/v3/biometric-templates/?limit=${limit}&offset=${offset + limit}` : null
      return send(200, { count: all.length, next, previous: null, results })
    }
    const asked = req.method === 'GET' ? photo.exec(req.url ?? '') : null
    if (asked && opened.has(asked[1]!)) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      return void res.end(SELFIE + asked[1])
    }
    const match = req.method === 'GET' ? decision.exec(req.url ?? '') : null
    const session = match ? opened.get(match[1]!) : undefined
    if (match && session) {
      const step = { status: session.status, warnings: [] }
      // A face seen before, under another user: Didit's own refusal, the warning that set it.
      const seen = { feature: 'LIVENESS', risk: 'DUPLICATED_FACE', log_type: 'error', source: 'liveness_checks' }
      const document = session.lastName
        ? [{ ...step, verification_method: 'document', first_name: 'Sam', last_name: session.lastName, full_name: `Sam ${session.lastName}`, date_of_birth: BIRTH, issuing_state: session.country, document_number: session.number }]
        : null
      return send(200, {
        session_id: match[1],
        status: session.status,
        workflow_id: session.workflow,
        vendor_data: session.vendorData,
        decision_trace: { status: session.status, decided_by: 'automatic', status_warnings: session.seen ? [seen] : [] },
        id_verifications: document && session.workflow === workflows.strong ? [...document, governmentStep(session, session.status)] : document,
        liveness_checks: [
          {
            ...step,
            ...(session.seen && { warnings: [seen] }),
            method: 'PASSIVE',
            reference_image: `http://127.0.0.1:${port}/photo/${match[1]}`,
            matches: [...templates]
              .filter(([, template]) => template.of === session.vendorData && template.user === null)
              .map(([id, template]) => ({ session_id: null, biometric_template_id: id, similarity_percentage: 99, source: 'retained_template', vendor_data: template.user })),
          },
        ],
        face_matches: session.lastName ? [step] : null,
      })
    }
    send(404, { detail: 'Not found.' })
  })
})

server.listen(port, '127.0.0.1', () => console.log(`fake-didit: stand-in for Didit on 127.0.0.1:${port}; a session comes to what its sandbox_scenario says, else approved`))
