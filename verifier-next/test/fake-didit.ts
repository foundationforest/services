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
//                                       `vendor_data`; one liveness step of that status, with a selfie;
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
//                                       each session it holds of that user and each template kept
//   DELETE /v3/session/{id}/delete/     deletes the session: its decision and its photo are gone; 200
//                                       {session_id, face_retention_outcome}, `retained_with_user` when
//                                       the body asks to retain the face (`retain_face_embeddings`), and
//                                       the template kept under its user, else `deleted`; a privacy
//                                       erasure (`deletion_instruction`) that asks to retain it is a 400,
//                                       as at Didit; 404 for a session it does not have
//   GET  /v3/sessions/?vendor_data=     the sessions it holds under that `vendor_data`: {count, next,
//                                       previous, results}, each result its session_id, vendor_data and
//                                       status
//   POST /v3/users/delete/              deletes the users of `vendor_data_list`, and their templates: 200
//                                       {deleted}, how many of its sessions carry one; their sessions
//                                       stay, as at Didit
//   GET  /photo/{id}                    the selfie: a few bytes that are no photo, naming its session.
//                                       The verifier runs with FACE_MODEL=stand-in beside it, one
//                                       embedding for everyone, so nothing reads them as a face.
//
// It cannot see a face, so it has seen no one but by a scenario: every check passes unless a scenario
// says otherwise, each ID check for a person and a document no one has seen.
// It listens on 127.0.0.1 only, and the verifier takes the stand-in embedding only with a Didit on
// loopback; nothing in the verifier's image starts it. It keeps in memory the sessions it opened, their
// workflows, `vendor_data`, scenarios and presets and, for an ID or strong session, the name and the
// number it made up, and the users whose templates it kept, nothing else, and forgets them when it
// stops. It logs nothing per request.

import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

import { WAYS } from '../src/ways.ts'

const port = Number(process.env.FAKE_DIDIT_PORT || 8090)
const workflows = { face: process.env.FAKE_DIDIT_FACE_WORKFLOW_ID, id: process.env.FAKE_DIDIT_ID_WORKFLOW_ID, strong: process.env.FAKE_DIDIT_STRONG_WORKFLOW_ID }
for (const [check, workflow] of Object.entries(workflows)) if (!workflow) throw new Error(`fake-didit: no workflow for the ${check} recipe`)

type Session = { workflow: string; vendorData: string; status: string; seen: boolean; country: string; lastName?: string; number?: string }
/** Each session it opened: its workflow, its `vendor_data`, its status, whether it saw the face before, its country, and for an ID or strong session the name and the document number it makes up. */
const opened = new Map<string, Session>()
/** The users whose face templates it kept, by `vendor_data`. */
const templates = new Set<string>()
const decision = /^\/v3\/session\/([0-9a-f-]{36})\/decision\/$/
const deletion = /^\/v3\/session\/([0-9a-f-]{36})\/delete\/$/
const photo = /^\/photo\/([0-9a-f-]{36})$/
const list = /^\/v3\/sessions\/\?(.*)$/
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
      return send(201, { session_id: id, url: `https://fake-didit.invalid/session/${id}`, status: 'Not Started', workflow_id: workflow })
    }
    if (req.method === 'POST' && req.url === '/v3/face-search/') {
      const from = new RegExp(`${SELFIE}([0-9a-f-]{36})`).exec(Buffer.concat(chunks).toString('latin1'))
      const user = from ? opened.get(from[1]!)?.vendorData : undefined
      const sessions = [...opened].filter(([, session]) => user !== undefined && session.vendorData === user)
      const matches = [
        ...sessions.map(([id, session]) => ({ session_id: id, session_number: 0, similarity_percentage: 99, source: 'session', vendor_data: session.vendorData })),
        ...(user !== undefined && templates.has(user) ? [{ session_id: null, similarity_percentage: 99, source: 'retained_template', vendor_data: user }] : []),
      ]
      return send(200, { request_id: randomUUID(), face_search: { status: 'Approved', total_matches: matches.length, matches } })
    }
    if (req.method === 'POST' && req.url === '/v3/users/delete/') {
      const body = json() as { vendor_data_list?: unknown }
      const list = Array.isArray(body.vendor_data_list) ? body.vendor_data_list : []
      if (list.length === 0) return send(400, { vendor_data_list: ['This field is required unless delete_all is true.'] })
      for (const user of list) templates.delete(user)
      return send(200, { deleted: new Set([...opened.values()].map((session) => session.vendorData).filter((v) => list.includes(v))).size })
    }
    const deleted = req.method === 'DELETE' ? deletion.exec(req.url ?? '') : null
    if (deleted) {
      const gone = opened.get(deleted[1]!)
      if (!gone) return send(404, { detail: 'Not found.' })
      const body = json() as { retain_face_embeddings?: unknown; deletion_instruction?: unknown }
      if (body.deletion_instruction === 'privacy_erasure' && body.retain_face_embeddings === true) return send(400, { detail: 'A privacy erasure keeps no template.' })
      opened.delete(deleted[1]!)
      const outcome = body.retain_face_embeddings === true ? 'retained_with_user' : 'deleted'
      if (outcome === 'retained_with_user') templates.add(gone.vendorData)
      return send(200, { session_id: deleted[1], session_number: 0, face_retention_outcome: outcome, deleted_child_verifications: 0 })
    }
    const listed = req.method === 'GET' ? list.exec(req.url ?? '') : null
    if (listed) {
      const vendorData = new URLSearchParams(listed[1]).get('vendor_data') ?? ''
      const results = [...opened].filter(([, session]) => session.vendorData === vendorData).map(([id, session]) => ({ session_id: id, vendor_data: session.vendorData, status: session.status }))
      return send(200, { count: results.length, next: null, previous: null, results })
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
          },
        ],
        face_matches: session.lastName ? [step] : null,
      })
    }
    send(404, { detail: 'Not found.' })
  })
})

server.listen(port, '127.0.0.1', () => console.log(`fake-didit: stand-in for Didit on 127.0.0.1:${port}; a session comes to what its sandbox_scenario says, else approved`))
