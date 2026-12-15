// The real Didit client against a local stand-in that answers the way Didit's documents say it does
// (November 2026, API v3). Nothing here reaches Didit itself.
//
//   npm test

import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

import { CODES } from '../src/codes.ts'
import { DiditClient, DiditUnavailable, REASONS, judge, numberHash, parseDecision, parseMatches, plausibleBirth, reasonFor, reasonOf, sameAsDocument } from '../src/didit.ts'

const KEY = 'test-api-key'
const WORKFLOW = '550e8400-e29b-41d4-a716-446655440000'
const SESSION = '4c5c7f3a-1f82-4f3b-8d8e-1a8d2d2f9b7a'
/** A key for the hash of a number at the verifier, and that number's vendor_data under it. */
const HASH_KEY = new Uint8Array(32).fill(9)
const VENDOR_DATA = numberHash(HASH_KEY, 5n)

/** A decision in the shape of Didit's own example: an uppercase status, reports as arrays, extra fields. */
function decisionBody(over: Record<string, unknown> = {}) {
  return {
    session_id: SESSION,
    session_kind: 'user',
    session_number: 1024,
    status: 'APPROVED',
    workflow_id: WORKFLOW,
    vendor_data: VENDOR_DATA,
    features: 'LIVENESS',
    id_verifications: null,
    liveness_checks: [
      {
        node_id: 'feature_liveness_1',
        status: 'Approved',
        method: 'PASSIVE',
        score: 0.98,
        reference_image: 'https://example.com/face.jpg',
        age_estimation: 24.3,
        matches: [],
        warnings: [],
      },
    ],
    face_matches: null,
    reviews: [],
    ...over,
  }
}

type Seen = { method: string; url: string; key: string | undefined; body: string }
const seen: Seen[] = []
let reply: (req: IncomingMessage) => [number, unknown] = () => [500, {}]
let base = ''
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    seen.push({ method: req.method!, url: req.url!, key: req.headers['x-api-key'] as string | undefined, body })
    const [status, json] = reply(req)
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(typeof json === 'string' ? json : JSON.stringify(json))
  })
})

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => server.close())

const client = (scenario?: string) => new DiditClient({ apiKey: KEY, workflowId: WORKFLOW, baseUrl: base + '/', scenario })

test("a session is opened on the workflow under the vendor_data it is given: its number's keyed hash, the same for every check; an ID session with the country and document type picked, as expected_details", async () => {
  seen.length = 0
  reply = () => [201, { session_id: SESSION, session_number: 1, url: 'https://verify.didit.me/session/abc', status: 'Not Started', workflow_id: WORKFLOW }]
  const first = await client().createSession({ vendorData: VENDOR_DATA })
  await client().createSession({ vendorData: VENDOR_DATA })
  assert.deepEqual(first, { sessionId: SESSION, url: 'https://verify.didit.me/session/abc' })

  const [a, b] = seen
  assert.equal(a.method, 'POST')
  assert.equal(a.url, '/v3/session/')
  assert.equal(a.key, KEY)
  const bodyA = JSON.parse(a.body)
  assert.deepEqual(Object.keys(bodyA).sort(), ['vendor_data', 'workflow_id'], 'nothing about the person')
  assert.deepEqual(bodyA, { workflow_id: WORKFLOW, vendor_data: VENDOR_DATA })
  assert.equal(JSON.parse(b.body).vendor_data, VENDOR_DATA, 'one Didit user for the number')
  // Anything but a number's keyed hash, as every session carried before, is refused before Didit is asked.
  for (const vendorData of [`face-${VENDOR_DATA}-c0ffee00-0000-4000-8000-000000000000`, VENDOR_DATA.toUpperCase(), VENDOR_DATA.slice(1), 'c0ffee00-0000-4000-8000-000000000000', '']) {
    await assert.rejects(client().createSession({ vendorData }), /vendor_data/, vendorData)
  }
  assert.equal(seen.length, 2)

  // With a callback, Didit is told where to send the person back to, and nothing more.
  await client().createSession({ vendorData: VENDOR_DATA, callback: 'https://app.example/after?check=face' })
  const withCallback = JSON.parse(seen[2]!.body)
  assert.deepEqual(Object.keys(withCallback).sort(), ['callback', 'vendor_data', 'workflow_id'])
  assert.equal(withCallback.callback, 'https://app.example/after?check=face')

  // In the sandbox, a scenario says what the session comes to; nothing else ever sends one.
  await client('decline_duplicated_face').createSession({ vendorData: VENDOR_DATA })
  const sandboxed = JSON.parse(seen[3]!.body)
  assert.deepEqual(Object.keys(sandboxed).sort(), ['sandbox_scenario', 'vendor_data', 'workflow_id'])
  assert.equal(sandboxed.sandbox_scenario, 'decline_duplicated_face')

  // An ID session, either way: the country picked, as Didit's `id_country`, and the document type, when one was, as its one expected type.
  await client().createSession({ vendorData: VENDOR_DATA, expected: { country: 'ARG' } })
  await client().createSession({ vendorData: VENDOR_DATA, expected: { country: 'SWE', documentType: 'ID' } })
  assert.deepEqual(JSON.parse(seen[4]!.body), { workflow_id: WORKFLOW, vendor_data: VENDOR_DATA, expected_details: { id_country: 'ARG' } })
  assert.deepEqual(JSON.parse(seen[5]!.body), { workflow_id: WORKFLOW, vendor_data: VENDOR_DATA, expected_details: { id_country: 'SWE', expected_document_types: ['ID'] } })
})

test('a decision is read from GET /v3/session/{id}/decision/ and cut down', async () => {
  seen.length = 0
  reply = () => [200, decisionBody()]
  const decision = await client().decision(SESSION)
  assert.deepEqual(seen[0], { method: 'GET', url: `/v3/session/${SESSION}/decision/`, key: KEY, body: '' })
  assert.deepEqual(decision, {
    workflowId: WORKFLOW,
    vendorData: VENDOR_DATA,
    status: 'APPROVED',
    liveness: [{ status: 'Approved' }],
    documents: [],
    government: [],
    faceMatches: [],
    matches: [],
    selfieMatches: [],
    risks: [],
    faceImage: 'https://example.com/face.jpg',
    age: 24.3,
    document: null,
    mrz: null,
  })
  assert.equal(judge(decision, WORKFLOW), null, 'an uppercase APPROVED counts')
  // The estimate is a number, or none.
  for (const age_estimation of [null, '24.3', Number.NaN, undefined]) {
    const step = { ...decisionBody().liveness_checks[0], age_estimation }
    assert.equal(parseDecision(decisionBody({ liveness_checks: [step] })).age, null, String(age_estimation))
  }
})

test("an ID check's decision: every text field read on the document, by Didit's names, and the face match; nothing else", () => {
  // A report shaped as Didit's Data models page gives one (docs.didit.me, ID verification).
  const report = {
    status: 'Approved',
    node_id: 'ocr',
    verification_method: 'document',
    assurance: 'documentary',
    wallet_provider: null,
    document_type: 'Passport',
    document_subtype: 'PASSPORT_GENERIC',
    document_number: 'AB1234567',
    personal_number: '99999999R',
    portrait_image: 'https://media.example/portrait.jpg?signature=1',
    front_image: 'https://media.example/front.jpg?signature=1',
    front_video: 'https://media.example/front.mp4?signature=1',
    back_image: null,
    back_video: null,
    full_front_image: 'https://media.example/full_front.jpg?signature=1',
    full_back_image: null,
    front_image_camera_front: 'https://media.example/camera.jpg?signature=1',
    back_image_camera_front: null,
    front_image_quality_score: { focus_score: 91, overall_score: 88.5 },
    document_liveness: { portrait_replace: { score: 96.46, bucket: 'approve' } },
    date_of_birth: '1990-05-12',
    age: 35,
    expiration_date: '2032-05-11',
    date_of_issue: '2022-05-11',
    issuing_state: 'ESP',
    issuing_state_name: 'Spain',
    first_name: 'María',
    last_name: 'García López',
    full_name: 'María García López',
    gender: 'F',
    address: 'Calle Mayor 1, 28001 Madrid',
    formatted_address: 'Calle Mayor 1, 28001 Madrid, Spain',
    parsed_address: { street_1: 'Calle Mayor 1', city: 'Madrid', postal_code: '28001', country: 'ES' },
    place_of_birth: 'Madrid',
    marital_status: null,
    nationality: 'ESP',
    region: '',
    extra_fields: { profession: 'Ingeniera', 'DL Class': 'B', blood_group: 7, dl_categories: ['B'] },
    // As Didit reads a machine-readable zone: its given names as `name`.
    mrz: { document_number: 'AB1234567', surname: 'GARCIA LOPEZ', name: 'MARIA', country: 'ESP', birth_date: '900512', mrz_string: 'IDESPAB1234567' },
    barcodes: [{ type: 'PDF417', data: 'ANSI 636000' }],
    extracted_data: { first_name: 'MARIA' },
    extra_files: ['https://media.example/extra.jpg?signature=1'],
    matches: [{ session_id: '11111111-2222-3333-4444-555555555555', user_details: { name: 'Someone Else' } }],
    document_selfie_face_matches: null,
    warnings: [],
  }
  const decision = parseDecision(
    decisionBody({
      features: 'OCR + LIVENESS + FACE_MATCH',
      id_verifications: [report, { ...report, first_name: 'Otra' }],
      liveness_checks: [
        {
          node_id: 'liveness',
          status: 'Approved',
          reference_image: 'https://example.com/selfie.jpg',
          matches: [
            { session_id: '11111111-2222-3333-4444-555555555555', vendor_data: 'id-c0ffee00-0000-4000-8000-000000000001', similarity_percentage: 98.1, source: 'session', user_details: { full_name: 'Someone Else' } },
            { session_id: null, vendor_data: null, similarity_percentage: 91, source: 'retained_template', biometric_template_id: 'aaaaaaaa-1c3a-4e8f-b7d5-0a1c2e3f4a5b', vendor_user_id: null, user_details: null },
            { session_id: '66666666-2222-3333-4444-555555555555', vendor_data: 'id-c0ffee00-0000-4000-8000-000000000001', similarity_percentage: 90 },
            { session_id: null, vendor_data: null, source: 'list_entry', is_blocklisted: true },
            // Didit leaves the session's own user out; were it ever listed, it is no other person.
            { session_id: null, vendor_data: VENDOR_DATA, source: 'retained_template' },
          ],
          warnings: [{ feature: 'LIVENESS', risk: 'DUPLICATED_FACE', log_type: 'information', short_description: 'Duplicated face', node_id: 'liveness', additional_data: { duplicated_session_id: '11111111-2222-3333-4444-555555555555', duplicated_session_number: 7, api_service: null } }],
        },
        {
          node_id: 'liveness_2',
          status: 'Approved',
          matches: [{ vendor_data: 'id-c0ffee00-0000-4000-8000-000000000003', similarity_percentage: 88, source: 'session' }, { vendor_data: 7 }],
          warnings: [
            { feature: 'LIVENESS', risk: 'LOW_FACE_QUALITY' },
            { risk: 7 },
            { risk: 'POSSIBLE_DUPLICATED_FACE', additional_data: { duplicated_session_id: '77777777-2222-3333-4444-555555555555' } },
            { risk: 'POSSIBLE_DUPLICATED_FACE', additional_data: { duplicated_session_id: null } },
            { risk: 'DUPLICATED_FACE_NAME_MISMATCH', additional_data: { duplicated_session_id: '88888888-2222-3333-4444-555555555555' } },
          ],
        },
      ],
      face_matches: [{ node_id: 'face_match', status: 'Approved', score: 91, warnings: [] }],
    }),
  )
  assert.deepEqual(decision, {
    workflowId: WORKFLOW,
    vendorData: VENDOR_DATA,
    status: 'APPROVED',
    liveness: [{ status: 'Approved' }, { status: 'Approved' }],
    documents: [{ status: 'Approved' }, { status: 'Approved' }],
    government: [],
    faceMatches: [{ status: 'Approved' }],
    // The faces each liveness step listed like the selfie: how each is kept, which session or template,
    // under whose vendor_data, and how like; nothing of who it is.
    matches: [
      { sessionId: '11111111-2222-3333-4444-555555555555', source: 'session', templateId: '', vendorData: 'id-c0ffee00-0000-4000-8000-000000000001', similarity: 98.1 },
      { sessionId: '', source: 'retained_template', templateId: 'aaaaaaaa-1c3a-4e8f-b7d5-0a1c2e3f4a5b', vendorData: '', similarity: 91 },
      { sessionId: '66666666-2222-3333-4444-555555555555', source: '', templateId: '', vendorData: 'id-c0ffee00-0000-4000-8000-000000000001', similarity: 90 },
      { sessionId: '', source: 'list_entry', templateId: '', vendorData: '', similarity: 0 },
      { sessionId: '', source: 'retained_template', templateId: '', vendorData: VENDOR_DATA, similarity: 0 },
      { sessionId: '', source: 'session', templateId: '', vendorData: 'id-c0ffee00-0000-4000-8000-000000000003', similarity: 88 },
      { sessionId: '', source: '', templateId: '', vendorData: '', similarity: 0 },
    ],
    // The selfie the verifier takes is the first step's: only its own matches tell whether it is a face the number holds.
    selfieMatches: [
      { sessionId: '11111111-2222-3333-4444-555555555555', source: 'session', templateId: '', vendorData: 'id-c0ffee00-0000-4000-8000-000000000001', similarity: 98.1 },
      { sessionId: '', source: 'retained_template', templateId: 'aaaaaaaa-1c3a-4e8f-b7d5-0a1c2e3f4a5b', vendorData: '', similarity: 91 },
      { sessionId: '66666666-2222-3333-4444-555555555555', source: '', templateId: '', vendorData: 'id-c0ffee00-0000-4000-8000-000000000001', similarity: 90 },
      { sessionId: '', source: 'list_entry', templateId: '', vendorData: '', similarity: 0 },
      { sessionId: '', source: 'retained_template', templateId: '', vendorData: VENDOR_DATA, similarity: 0 },
    ],
    // Approved: no warning set its status, whatever the steps' own warnings say.
    risks: [],
    faceImage: 'https://example.com/selfie.jpg',
    age: null,
    // The first document step's text, as Didit read it; a field with no text (null, empty, a number, a list) is absent.
    document: {
      address: 'Calle Mayor 1, 28001 Madrid',
      date_of_birth: '1990-05-12',
      date_of_issue: '2022-05-11',
      document_number: 'AB1234567',
      document_subtype: 'PASSPORT_GENERIC',
      document_type: 'Passport',
      expiration_date: '2032-05-11',
      'extra_fields.DL Class': 'B',
      'extra_fields.profession': 'Ingeniera',
      first_name: 'María',
      full_name: 'María García López',
      gender: 'F',
      issuing_state: 'ESP',
      last_name: 'García López',
      nationality: 'ESP',
      personal_number: '99999999R',
      place_of_birth: 'Madrid',
    },
    // Of its machine-readable zone, only the names.
    mrz: { given: 'MARIA', family: 'GARCIA LOPEZ' },
  })
  const text = JSON.stringify(decision)
  for (const never of ['media.example', 'Spain', 'Madrid, Spain', '900512', 'IDESP', 'ANSI', '77777777', '88888888', 'Someone Else', 'is_blocklisted', 'ocr', 'documentary', 'LOW_FACE_QUALITY', 'DUPLICATED_FACE']) {
    assert.equal(text.includes(never), false, `${never} is not read`)
  }
  assert.equal(judge(decision, WORKFLOW, 'id'), null)
})

test("a decision's risks are those of the warnings Didit says set its status, once each, and no other warning's", () => {
  const trace = (status_warnings: unknown) => parseDecision(decisionBody({ status: 'Declined', decision_trace: { status: 'Declined', decided_by: 'automatic', status_warnings } })).risks
  const warning = (risk: unknown) => ({ risk, feature: 'LIVENESS', node_id: 'liveness', log_type: 'error', check_status: 'Declined', source: 'liveness_checks', short_description: 'Duplicated face' })
  assert.deepEqual(trace([warning('DUPLICATED_FACE'), warning('LOW_LIVENESS_SCORE'), warning('DUPLICATED_FACE')]), ['DUPLICATED_FACE', 'LOW_LIVENESS_SCORE'])
  assert.deepEqual(trace([warning(7), warning(''), 'DUPLICATED_FACE', null]), [], 'nothing that is no risk')
  for (const none of [[], null, 'DUPLICATED_FACE', undefined]) assert.deepEqual(trace(none), [], JSON.stringify(none))
  // A status set by hand lists none, as Didit's sandbox shows: whatever the steps' own warnings say.
  const byHand = parseDecision(decisionBody({ status: 'Declined', decision_trace: { status: 'Declined', decided_by: 'manual', status_warnings: [] }, liveness_checks: [{ status: 'Declined', warnings: [warning('DUPLICATED_FACE')] }] }))
  assert.deepEqual(byHand.risks, [])
  assert.equal(judge(byHand, WORKFLOW), 'other')
})

test('a refusal is one code: the first of known_face, wrong_country, face_mismatch, id_unclear and face_unclear that a risk says, else other; Didit never says known_person', () => {
  assert.deepEqual(REASONS.map(([reason]) => reason), ['known_face', 'wrong_country', 'face_mismatch', 'id_unclear', 'face_unclear'])
  const all = REASONS.flatMap(([, risks]) => [...risks])
  assert.equal(new Set(all).size, all.length, 'each risk says one code')
  for (const [reason, risks] of REASONS) {
    assert.ok(CODES.includes(reason), `${reason} is a code`)
    for (const risk of risks) assert.equal(reasonOf([risk]), reason, risk)
  }
  assert.ok(CODES.includes('other'))
  // Didit's own name check compares only with ID checks it still holds, which the verifier deletes after an hour, and
  // refuses without comparing faces: it is no reason at all, so `known_person` is only ever the verifier's own refusal.
  assert.equal(REASONS.flatMap(([, risks]) => [...risks]).includes('POSSIBLE_DUPLICATED_USER' as never), false)
  assert.equal(reasonOf(['POSSIBLE_DUPLICATED_USER']), 'other')
  assert.equal(reasonOf(['POSSIBLE_DUPLICATED_USER', 'LOW_LIVENESS_SCORE']), 'face_unclear', 'and it changes no other reason')
  assert.equal(reasonOf(['DUPLICATED_FACE']), 'known_face')
  assert.equal(reasonOf(['POSSIBLE_DUPLICATED_FACE']), 'known_face', 'the whole duplicated-face family')
  assert.equal(reasonOf(['LOW_FACE_MATCH_SIMILARITY']), 'face_mismatch')
  assert.equal(reasonOf(['COUNTRY_MISMATCH_WITH_PROVIDED']), 'wrong_country', 'a document of another country than the one picked')
  assert.equal(reasonOf(['COUNTRY_MISMATCH_WITH_PROVIDED', 'DOCUMENT_EXPIRED']), 'wrong_country')
  for (const risk of ['IMAGE_TOO_BLURRY', 'DOCUMENT_EXPIRED', 'DOCUMENT_NOT_SUPPORTED_FOR_APPLICATION', 'PORTRAIT_MANIPULATION_DETECTED']) assert.equal(reasonOf([risk]), 'id_unclear', risk)
  for (const risk of ['LIVENESS_FACE_ATTACK', 'LOW_LIVENESS_SCORE', 'NO_FACE_DETECTED', 'MULTIPLE_FACES_DETECTED']) assert.equal(reasonOf([risk]), 'face_unclear', risk)
  // Several: the first in that order, whatever order Didit lists them in.
  assert.equal(reasonOf(['LOW_LIVENESS_SCORE', 'DOCUMENT_EXPIRED', 'LOW_FACE_MATCH_SIMILARITY', 'DUPLICATED_FACE', 'POSSIBLE_DUPLICATED_USER']), 'known_face')
  assert.equal(reasonOf(['LOW_LIVENESS_SCORE', 'DOCUMENT_EXPIRED', 'LOW_FACE_MATCH_SIMILARITY', 'AGE_BELOW_MINIMUM', 'DUPLICATED_FACE']), 'known_face')
  assert.equal(reasonOf(['LOW_LIVENESS_SCORE', 'DOCUMENT_EXPIRED', 'LOW_FACE_MATCH_SIMILARITY']), 'face_mismatch')
  assert.equal(reasonOf(['LOW_LIVENESS_SCORE', 'DOCUMENT_EXPIRED']), 'id_unclear')
  assert.equal(reasonOf(['FACE_IN_BLOCKLIST', 'LOW_LIVENESS_SCORE']), 'face_unclear')
  // Any other risk, or none.
  for (const risks of [[], ['FACE_IN_BLOCKLIST'], ['MAXIMUM_AGE_EXCEEDED'], ['AML_HIT'], ['duplicated_face']]) assert.equal(reasonOf(risks), 'other', JSON.stringify(risks))
})

test('a photo is fetched from its signed address without the API key, and only from https or this machine', async () => {
  seen.length = 0
  reply = () => [200, 'face bytes']
  const bytes = await client().photo(`${base}/photo/abc?signature=x`)
  assert.equal(new TextDecoder().decode(bytes), 'face bytes')
  assert.deepEqual([seen[0]!.method, seen[0]!.url, seen[0]!.key], ['GET', '/photo/abc?signature=x', undefined])

  reply = () => [403, {}]
  await assert.rejects(client().photo(`${base}/photo/abc`), DiditUnavailable)
  for (const url of ['http://example.com/face.jpg', 'ftp://example.com/face.jpg', 'not a url']) {
    await assert.rejects(client().photo(url), DiditUnavailable, url)
  }
})

const TEMPLATE = '9d2f4b6e-1c3a-4e8f-b7d5-0a1c2e3f4a5b'

test('a session is deleted with DELETE /v3/session/{id}/delete/, asking Didit to keep its face template for the days given, with the id it kept and the day it purges it, or to keep nothing', async () => {
  seen.length = 0
  reply = () => [200, { session_id: SESSION, session_number: 1024, face_retention_outcome: 'retained_with_user', biometric_template_uuid: TEMPLATE, biometric_template_expires_at: '2031-10-20T00:00:00Z', deleted_child_verifications: 0 }]
  assert.deepEqual(await client().deleteSession(SESSION, 1824), { outcome: 'retained_with_user', template: { template: TEMPLATE, expiresAt: Date.parse('2031-10-20T00:00:00Z') } })
  assert.deepEqual([seen[0]!.method, seen[0]!.url, seen[0]!.key], ['DELETE', `/v3/session/${SESSION}/delete/`, KEY])
  assert.deepEqual(JSON.parse(seen[0]!.body), { retain_face_embeddings: true, face_retention_days: 1824 })

  reply = () => [200, { session_id: SESSION, face_retention_outcome: 'deleted' }]
  assert.deepEqual(await client().deleteSession(SESSION), { outcome: 'deleted', template: null }, 'what Didit did, as it says it')
  assert.deepEqual(JSON.parse(seen[1]!.body), { retain_face_embeddings: false }, 'the face goes with the session, whatever the application’s own setting')
  reply = () => [200, { session_id: SESSION, face_retention_outcome: 'none', biometric_template_uuid: null }]
  assert.deepEqual(await client().deleteSession(SESSION, 3), { outcome: 'none', template: null })
  reply = () => [200, { session_id: SESSION, face_retention_outcome: 'retained_with_user', biometric_template_uuid: TEMPLATE, biometric_template_expires_at: 'soon' }]
  assert.deepEqual(await client().deleteSession(SESSION, 3), { outcome: 'retained_with_user', template: { template: TEMPLATE, expiresAt: null } }, 'a day that is not a time is no day')
  reply = () => [404, { detail: 'Not found.' }]
  assert.deepEqual(await client().deleteSession(SESSION, 3), { outcome: 'gone', template: null }, 'a session already deleted')
  for (const answer of [[503, { detail: 'The session could not be deleted because a storage service is unavailable.' }], [403, {}]] as [number, unknown][]) {
    reply = () => answer
    await assert.rejects(client().deleteSession(SESSION), (error: Error) => error instanceof DiditUnavailable && error.status === answer[0] && error.codes.length === 0 && !error.message.includes(SESSION))
  }
})

test('a user is deleted with POST /v3/users/delete/, by its vendor_data alone, its templates with it, or kept for the days given with no user, by the ids and days Didit lists; one already gone is no error, a refusal throws', async () => {
  seen.length = 0
  reply = () => [200, { deleted: 1, deleted_verifications: 2, deleted_transactions: 0, retained_face_templates: [] }]
  assert.deepEqual(await client().deleteUser(VENDOR_DATA), [])
  assert.deepEqual([seen[0]!.method, seen[0]!.url, seen[0]!.key], ['POST', '/v3/users/delete/', KEY])
  assert.deepEqual(JSON.parse(seen[0]!.body), { vendor_data_list: [VENDOR_DATA] }, 'Didit’s default: its templates go with it')
  reply = () => [200, { deleted: 1, retained_face_templates: [{ uuid: TEMPLATE, expires_at: '2031-10-20T00:00:00Z' }, { uuid: 7 }, 'x'] }]
  assert.deepEqual(await client().deleteUser(VENDOR_DATA, 400), [{ template: TEMPLATE, expiresAt: Date.parse('2031-10-20T00:00:00Z') }], 'the ids of the templates kept and the day each is purged, and nothing else of them')
  assert.deepEqual(JSON.parse(seen[1]!.body), { vendor_data_list: [VENDOR_DATA], retain_face_embeddings: true, face_retention_days: 400 })
  reply = () => [200, { deleted: 0 }]
  assert.deepEqual(await client().deleteUser(VENDOR_DATA), [])
  for (const answer of [[409, { code: 'subject_deletion_in_progress', detail: 'Another request is deleting this person.' }], [503, { detail: 'An external store is unavailable.' }], [429, {}]] as [number, unknown][]) {
    reply = () => answer
    await assert.rejects(client().deleteUser(VENDOR_DATA), (error: Error) => error instanceof DiditUnavailable && error.status === answer[0] && !error.message.includes(VENDOR_DATA) && !JSON.stringify(error).includes('person'))
  }
})

test("Didit's users are listed with GET /v3/users/, page after page till Didit names no next: each one's vendor_data and when its newest session opened, only for a vendor_data that is a number's hash, and nothing else of them", async () => {
  seen.length = 0
  const other = numberHash(HASH_KEY, 6n)
  const pages: unknown[] = [
    { count: 3, next: 'https://verification.didit.me/v3/users/?limit=100&offset=2', previous: null, results: [
      { didit_internal_id: '11111111-2222-3333-4444-555555555555', vendor_data: VENDOR_DATA, full_name: 'Ada Lovelace', last_session_at: '2026-12-08T10:30:00Z' },
      { vendor_data: 'user-42', last_session_at: '2026-12-08T10:00:00Z' },
    ] },
    { count: 3, next: null, previous: 'https://verification.didit.me/v3/users/?limit=100', results: [
      { vendor_data: other, last_session_at: null },
      { vendor_data: null, last_session_at: '2026-12-01T00:00:00Z' },
      { vendor_data: numberHash(HASH_KEY, 7n) },
      { vendor_data: VENDOR_DATA, last_session_at: '2026-12-01T00:00:00Z' },
    ] },
  ]
  reply = () => [200, pages[seen.length - 1]]
  assert.deepEqual(await client().listUsers(), [
    { vendorData: VENDOR_DATA, lastSessionAt: Date.parse('2026-12-08T10:30:00Z') },
    { vendorData: other, lastSessionAt: 0 },
  ], 'a user with no session is as old as can be; one whose time Didit does not say is left out, as is one the verifier did not name')
  assert.deepEqual(seen.map((asked) => [asked.method, asked.url, asked.key, asked.body]), [
    ['GET', '/v3/users/?limit=100&offset=0', KEY, ''],
    ['GET', '/v3/users/?limit=100&offset=2', KEY, ''],
  ], 'every page, at Didit’s own address, the API key going nowhere else')
  reply = () => [200, { detail: 'no results' }]
  await assert.rejects(client().listUsers(), (error: Error) => error instanceof DiditUnavailable && error.status === 200)
  reply = () => [503, { code: 'unavailable' }]
  await assert.rejects(client().listUsers(), (error: Error) => error instanceof DiditUnavailable && error.status === 503)
})

test('a user is read alone with GET /v3/users/{vendor_data}/, by its exact vendor_data: when its newest session opened; none for one Didit does not have; an answer without them, or a refusal, throws', async () => {
  seen.length = 0
  reply = () => [200, { didit_internal_id: '11111111-2222-3333-4444-555555555555', vendor_data: VENDOR_DATA, full_name: 'Ada Lovelace', last_session_at: '2026-12-08T10:30:00Z', session_count: 3 }]
  assert.deepEqual(await client().user(VENDOR_DATA), { vendorData: VENDOR_DATA, lastSessionAt: Date.parse('2026-12-08T10:30:00Z') }, 'nothing else of it')
  assert.deepEqual(seen.map((asked) => [asked.method, asked.url, asked.key, asked.body]), [['GET', `/v3/users/${VENDOR_DATA}/`, KEY, '']])
  reply = () => [200, { vendor_data: VENDOR_DATA, last_session_at: null }]
  assert.deepEqual(await client().user(VENDOR_DATA), { vendorData: VENDOR_DATA, lastSessionAt: 0 }, 'with no session, as old as can be')
  reply = () => [404, { detail: 'Not found.' }]
  assert.equal(await client().user(VENDOR_DATA), null)
  for (const answer of [[200, { vendor_data: VENDOR_DATA }], [200, { vendor_data: 'user-42', last_session_at: '2026-12-08T10:30:00Z' }], [503, {}]] as [number, unknown][]) {
    reply = () => answer
    await assert.rejects(client().user(VENDOR_DATA), (error: Error) => error instanceof DiditUnavailable && error.status === answer[0] && !error.message.includes(VENDOR_DATA), JSON.stringify(answer))
  }
})

test("the templates on a user are listed with GET /v3/biometric-templates/?vendor_data=, page after page: each one's id and the day Didit purges it, only for the user's own vendor_data, as Didit matches any that holds it", async () => {
  seen.length = 0
  const other = '0d2f4b6e-1c3a-4e8f-b7d5-0a1c2e3f4a5b'
  const pages: unknown[] = [
    { count: 3, next: 'https://verification.didit.me/v3/biometric-templates/?limit=100&offset=2', previous: null, results: [
      { uuid: TEMPLATE, vendor_user_uuid: '2f7c1a9e-8b4d-4c6a-9e1f-3d5b7a9c1e2f', vendor_data: VENDOR_DATA, source_type: 'session_delete', expires_at: '2031-10-20T00:00:00Z', status: 'active' },
      { uuid: '1d2f4b6e-1c3a-4e8f-b7d5-0a1c2e3f4a5b', vendor_data: `${VENDOR_DATA}-other`, expires_at: '2031-10-20T00:00:00Z', status: 'active' },
    ] },
    { count: 3, next: null, previous: null, results: [{ uuid: other, vendor_data: VENDOR_DATA.toUpperCase(), status: 'active' }, { uuid: 7, vendor_data: VENDOR_DATA }, { uuid: other, vendor_data: VENDOR_DATA, expires_at: null, status: 'purge_failed' }] },
  ]
  reply = () => [200, pages[seen.length - 1]]
  assert.deepEqual(await client().templatesOf(VENDOR_DATA), [{ template: TEMPLATE, expiresAt: Date.parse('2031-10-20T00:00:00Z') }, { template: other, expiresAt: null }])
  assert.deepEqual(seen.map((asked) => [asked.method, asked.url, asked.key]), [
    ['GET', `/v3/biometric-templates/?vendor_data=${VENDOR_DATA}&limit=100&offset=0`, KEY],
    ['GET', `/v3/biometric-templates/?vendor_data=${VENDOR_DATA}&limit=100&offset=2`, KEY],
  ])
  reply = () => [200, { detail: 'no results' }]
  await assert.rejects(client().templatesOf(VENDOR_DATA), (error: Error) => error instanceof DiditUnavailable && error.status === 200)
  reply = () => [503, {}]
  await assert.rejects(client().templatesOf(VENDOR_DATA), (error: Error) => error instanceof DiditUnavailable && error.status === 503 && !error.message.includes(VENDOR_DATA))
})

test('face templates are purged with POST /v3/biometric-templates/delete/, one a request, by id; one Didit does not have is gone already, a refusal throws', async () => {
  seen.length = 0
  const second = '0d2f4b6e-1c3a-4e8f-b7d5-0a1c2e3f4a5b'
  reply = () => (seen.length === 1 ? [200, { results: [{ uuid: TEMPLATE, outcome: 'purged' }] }] : [404, { detail: 'Biometric template not found.' }])
  await client().purgeTemplates([TEMPLATE, second])
  assert.deepEqual(seen.map((asked) => [asked.method, asked.url, asked.key, JSON.parse(asked.body)]), [
    ['POST', '/v3/biometric-templates/delete/', KEY, { template_uuids: [TEMPLATE] }],
    ['POST', '/v3/biometric-templates/delete/', KEY, { template_uuids: [second] }],
  ])
  seen.length = 0
  await client().purgeTemplates([])
  assert.equal(seen.length, 0, 'none asked, nothing sent')
  reply = () => [503, { detail: 'The biometric-template operation could not finish because an external store is unavailable.' }]
  await assert.rejects(client().purgeTemplates([TEMPLATE]), (error: Error) => error instanceof DiditUnavailable && error.status === 503 && !error.message.includes(TEMPLATE))
})

test('a session Didit does not know is no decision; anything else unexpected throws, naming no session', async () => {
  reply = () => [404, { detail: 'Not found.' }]
  assert.equal(await client().decision(SESSION), null)

  for (const answer of [[500, {}], [401, { detail: 'bad key' }], [200, 'not json']] as [number, unknown][]) {
    reply = () => answer
    await assert.rejects(client().decision(SESSION), (error: Error) => {
      assert.ok(error instanceof DiditUnavailable)
      assert.ok(!error.message.includes(SESSION), 'the message carries no session id')
      return true
    })
  }
  reply = () => [201, { url: 'https://verify.didit.me/x' }]
  await assert.rejects(client().createSession({ vendorData: VENDOR_DATA }), DiditUnavailable)

  // A refusal: its status, and the `code` Didit sends beside `detail`; never `detail`, Didit's own words.
  reply = () => [402, { detail: `Not enough credits to open a session on ${WORKFLOW}.`, code: 'insufficient_credits' }]
  await assert.rejects(client().createSession({ vendorData: VENDOR_DATA }), (error: Error) => {
    assert.ok(error instanceof DiditUnavailable)
    assert.deepEqual([error.message, error.status, error.codes], ['Didit answered 402 to a new session', 402, ['insufficient_credits']])
    assert.ok(!JSON.stringify(error).includes('credits to'), 'not its detail')
    return true
  })
  for (const [answer, codes] of [[{ detail: 'bad key' }, []], ['<html>oops</html>', []], [{ detail: 'Not found.', code: 'not_found' }, ['not_found']], [{ code: KEY }, []]] as [unknown, string[]][]) {
    reply = () => [401, answer]
    await assert.rejects(client().decision(SESSION), (error: Error) => error instanceof DiditUnavailable && error.message === 'Didit answered 401 to a decision' && error.status === 401 && JSON.stringify(error.codes) === JSON.stringify(codes))
  }

  const unreachable = new DiditClient({ apiKey: KEY, workflowId: WORKFLOW, baseUrl: 'http://127.0.0.1:1' })
  await assert.rejects(unreachable.decision(SESSION), (error: Error) => {
    assert.ok(error instanceof DiditUnavailable)
    assert.ok(!error.message.includes(SESSION))
    return true
  })
})

test("a new session refused for want of credits is known as such: Didit's 400 with a detail about credits, as its API errors page says, or a 402, or the code insufficient_credits; its words never kept; any other refusal is not", async () => {
  const wants = async (status: number, answer: unknown) => {
    reply = () => [status, answer]
    let thrown: unknown
    await assert.rejects(client().createSession({ vendorData: VENDOR_DATA }), (error: Error) => ((thrown = error), error instanceof DiditUnavailable))
    const error = thrown as DiditUnavailable
    assert.ok(!JSON.stringify(error).includes('top up') && !error.message.includes('credits'), 'not its detail')
    return [error.noCredits, error.codes] as const
  }
  // The one answer Didit documents for POST /v3/session/: a 400, its detail alone.
  assert.deepEqual(await wants(400, { detail: "You don't have enough credits to perform this request. Please top up at https://business.didit.me" }), [true, []])
  assert.deepEqual(await wants(402, { detail: 'Not enough credits.', code: 'insufficient_credits' }), [true, ['insufficient_credits']])
  assert.deepEqual(await wants(402, '<html>Payment Required</html>'), [true, []])
  assert.deepEqual(await wants(403, { detail: 'No.', code: 'insufficient_credits' }), [true, ['insufficient_credits']])
  // Anything else: a 400 about another thing, a contract paused, a key refused, Didit down.
  assert.deepEqual(await wants(400, { workflow_id: ['This field is required.'] }), [false, []])
  assert.deepEqual(await wants(400, { detail: 'Invalid vendor_data.' }), [false, []])
  assert.deepEqual(await wants(400, ['credits']), [false, []])
  assert.deepEqual(await wants(403, { detail: 'Paid services are paused.', code: 'contract_billing_suspended' }), [false, ['contract_billing_suspended']])
  assert.deepEqual(await wants(403, { error: "You don't have enough credits to perform this request." }), [false, []])
  assert.deepEqual(await wants(503, {}), [false, []])
  assert.equal(new DiditUnavailable('Didit could not be reached').noCredits, false)
})

test('Didit\'s own age warnings are no reason of the verifier\'s: an approved ID of a 17-year-old passes Didit\'s judging, and the verifier\'s own floors refuse it later (server.ts)', () => {
  assert.equal(CODES.includes('too_young' as never), false, 'no code for it')
  const all = REASONS.flatMap(([, risks]) => [...risks]) as string[]
  for (const risk of ['AGE_BELOW_MINIMUM', 'MINIMUM_AGE_NOT_MET', 'AGE_NOT_DETECTED']) {
    assert.equal(all.includes(risk), false, risk)
    assert.equal(reasonOf([risk]), 'other', risk)
  }
  const refused = (risks: string[], document: Record<string, string> | null) => ({ ...parseDecision(decisionBody({ status: 'Declined' })), risks, document })
  assert.equal(reasonFor(refused(['AGE_BELOW_MINIMUM'], null), 'face'), 'other', 'a face estimated young')
  assert.equal(reasonFor(refused(['MINIMUM_AGE_NOT_MET'], { date_of_birth: '2009-11-25' }), 'id'), 'other', 'a birth date read young')
  assert.equal(reasonFor(refused(['MINIMUM_AGE_NOT_MET', 'LOW_FACE_MATCH_SIMILARITY'], {}), 'id'), 'face_mismatch', 'and it changes no other reason')
  const young = { ...parseDecision(decisionBody()), documents: [{ status: 'Approved' }], faceMatches: [{ status: 'Approved' }], document: { first_name: 'Lena', date_of_birth: '2009-11-25' } }
  assert.equal(judge(young, WORKFLOW, 'id'), null)
})

test('a plausible birth date: a real date, not to come, at most 130 years past', () => {
  const at = Date.UTC(2026, 10, 24)
  for (const birth of ['2008-11-24', '2008-11-25', '1990-02-28', '2026-11-24', '1896-11-24']) assert.equal(plausibleBirth(birth, at), true, birth)
  for (const birth of ['', '24/11/2008', '2008-02-30', '0099-01-01', '2027-01-01', '1890-01-01', ' 2008-11-24x']) assert.equal(plausibleBirth(birth, at), false, birth)
})

test("what Didit's decision means to the verifier, in order", () => {
  const ok = parseDecision(decisionBody())
  assert.equal(judge(null, WORKFLOW), 'unknown_session')
  assert.equal(judge(ok, 'another'), 'wrong_workflow')
  assert.equal(judge(parseDecision({}), WORKFLOW), 'wrong_workflow', 'an empty answer counts for nothing')
  // Declined or In Review: Didit's refusal, by the risks that set it; none, other.
  for (const status of ['Declined', 'DECLINED', 'In Review', 'IN_REVIEW']) {
    assert.equal(judge({ ...ok, status }, WORKFLOW), 'other', status)
    assert.equal(judge({ ...ok, status, risks: ['DUPLICATED_FACE'] }, WORKFLOW), 'known_face', status)
    assert.equal(judge({ ...ok, status, risks: ['DOCUMENT_EXPIRED', 'POSSIBLE_DUPLICATED_USER'] }, WORKFLOW, 'id'), 'id_unclear', status)
    assert.equal(judge({ ...ok, status, risks: ['POSSIBLE_DUPLICATED_USER'] }, WORKFLOW, 'id'), 'other', `${status}: Didit’s name check alone is no known_person`)
  }
  assert.equal(judge({ ...ok, risks: ['DUPLICATED_FACE'] }, WORKFLOW), null, 'Approved is Didit passing it, whatever it says')
  for (const status of ['Expired', 'EXPIRED', 'Abandoned', 'ABANDONED']) assert.equal(judge({ ...ok, status }, WORKFLOW), 'expired', status)
  for (const status of ['Not Started', 'NOT_STARTED', 'In Progress', 'Resubmitted', 'Kyc Expired', '']) {
    assert.equal(judge({ ...ok, status }, WORKFLOW), 'not_approved', status)
  }
  // Approved, without a step its check needs: not a workflow that makes this check.
  assert.equal(judge({ ...ok, liveness: [] }, WORKFLOW), 'wrong_workflow')
  assert.equal(judge({ ...ok, liveness: [{ status: 'Not Finished' }] }, WORKFLOW), 'wrong_workflow')

  // The ID check: the same, with every document step and every face match.
  const id = { ...ok, documents: [{ status: 'Approved' }], faceMatches: [{ status: 'Approved' }], document: {} }
  assert.equal(judge(id, WORKFLOW, 'id'), null)
  assert.equal(judge(ok, WORKFLOW, 'id'), 'wrong_workflow', 'a face check is not an ID check')
  for (const over of [{ liveness: [] }, { documents: [{ status: 'Declined' }] }, { faceMatches: [] }, { faceMatches: [{ status: 'In Review' }] }, { document: null }]) {
    assert.equal(judge({ ...id, ...over }, WORKFLOW, 'id'), 'wrong_workflow', JSON.stringify(over))
  }
})

test("the strong way's decision: each government step, the register Didit asked or the wallet the person signed in with, its status, which wallet, and the name and birth date it returned; the document's photo step stays the document", () => {
  const photo = { status: 'Approved', verification_method: 'document', document_number: 'AR1234', issuing_state: 'ARG', full_name: 'Ernesto Sabato', first_name: 'Ernesto', last_name: 'Sabato', date_of_birth: '1911-06-24' }
  // A register: what it holds for each field it compared, as Didit's `id_lookup.comparison[]` gives it.
  const register = {
    status: 'Approved',
    verification_method: 'id_lookup',
    wallet_provider: null,
    full_name: 'Ernesto Sabato',
    date_of_birth: '1911-06-24',
    id_lookup: {
      comparison: [
        { field: 'full_name', provided: 'Ernesto Sabato', record: 'ERNESTO R. SABATO', result: 'partial_match' },
        { field: 'date_of_birth', provided: '1911-06-24', record: '1911-06-24', result: 'match' },
        { field: 7, record: 'x' },
      ],
    },
  }
  const strong = parseDecision(decisionBody({ id_verifications: [photo, register], face_matches: [{ status: 'Approved' }] }))
  assert.deepEqual(strong.documents, [{ status: 'Approved' }], 'the photo step alone is the document')
  assert.equal(strong.document?.document_number, 'AR1234')
  assert.deepEqual(strong.government, [{ method: 'id_lookup', status: 'Approved', wallet: '', name: 'ERNESTO R. SABATO', birth: '1911-06-24' }], 'the register’s own record, not what the document gave')
  // A wallet: what it returned, as Didit's `wallet_verification.attributes` gives it.
  const wallet = { status: 'Approved', verification_method: 'wallet', wallet_provider: 'mitid', wallet_verification: { provider: 'mitid', attributes: { given_name: 'Mette', family_name: 'Holm', birthdate: '1980-02-01' } } }
  assert.deepEqual(parseDecision(decisionBody({ id_verifications: [photo, wallet] })).government, [{ method: 'wallet', status: 'Approved', wallet: 'mitid', name: 'Mette Holm', birth: '1980-02-01' }])
  // Neither: the step's own names, as Didit gives them; a step that names no method is a document's photo, as before Didit had others.
  assert.deepEqual(parseDecision(decisionBody({ id_verifications: [{ ...photo, verification_method: undefined }, { status: 'Declined', verification_method: 'id_lookup', first_name: 'Ada', last_name: 'Otra' }] })).government, [{ method: 'id_lookup', status: 'Declined', wallet: '', name: 'Ada Otra', birth: '' }])
  assert.deepEqual(parseDecision(decisionBody({ id_verifications: [photo] })).government, [])
})

test('the strong way passes only when every government step passed and returned the person the document shows: the same birth date, and every word of the shorter name in the longer, whatever its case and marks', () => {
  const document = { full_name: 'Ada María Sábato', date_of_birth: '1990-04-01' }
  const step = (name: string, birth = '1990-04-01', status = 'Approved') => ({ method: 'id_lookup' as const, status, wallet: '', name, birth })
  for (const name of ['Ada Sabato', 'ADA MARÍA SÁBATO', 'ada sabato', 'Sábato Ada María']) assert.equal(sameAsDocument(step(name), document), true, name)
  for (const name of ['Ada Otra', 'Ada', 'Sábato', 'Bea Sabato', '']) assert.equal(sameAsDocument(step(name), document), false, name)
  assert.equal(sameAsDocument(step('Pelé'), { full_name: 'PELÉ', date_of_birth: '1990-04-01' }), true, 'a name of one word, the same')
  assert.equal(sameAsDocument(step('Ada Sabato', '1990-04-02'), document), false, 'another birth date')
  assert.equal(sameAsDocument(step('Ada Sabato', ''), document), false, 'none')
  assert.equal(sameAsDocument(step('Ada Sabato'), { full_name: 'Ada Sábato' }), false, 'a document with no birth date')

  const ok = parseDecision(decisionBody())
  const id = { ...ok, documents: [{ status: 'Approved' }], faceMatches: [{ status: 'Approved' }], document }
  assert.equal(judge({ ...id, government: [step('Ada Sabato')] }, WORKFLOW, 'strong'), null)
  assert.equal(judge({ ...id, government: [] }, WORKFLOW, 'strong'), 'government_mismatch', 'no government step')
  assert.equal(judge({ ...id, government: [step('Ada Sabato', '1990-04-01', 'Declined')] }, WORKFLOW, 'strong'), 'government_mismatch', 'a step not passed')
  assert.equal(judge({ ...id, government: [step('Ada Sabato'), step('Ada Otra')] }, WORKFLOW, 'strong'), 'government_mismatch', 'every step')
  assert.equal(judge({ ...id, government: [step('Ada Otra')] }, WORKFLOW, 'strong'), 'government_mismatch', 'another person')
  assert.equal(judge({ ...id, government: [] }, WORKFLOW, 'id'), null, 'the photo way asks for none')
  // Refused: a reason of its own stays; with none, its government step not passed is the reason.
  assert.equal(judge({ ...id, status: 'Declined', government: [step('Ada Sabato', '', 'Declined')] }, WORKFLOW, 'strong'), 'government_mismatch')
  assert.equal(judge({ ...id, status: 'Declined', risks: ['LOW_FACE_MATCH_SIMILARITY'], government: [step('Ada Sabato', '', 'Declined')] }, WORKFLOW, 'strong'), 'face_mismatch')
  assert.equal(judge({ ...id, status: 'Declined', government: [step('Ada Sabato')] }, WORKFLOW, 'strong'), 'other')
  assert.equal(reasonFor({ ...id, status: 'Declined', government: [] }, 'id'), 'other', 'the photo way: other')
})

test("a face search: POST /v3/face-search/, the selfie as `user_image`, Didit asked to keep nothing, and every face it found like it, with its similarity, its source, a kept template's id and its user's vendor_data, none for a template whose user is gone", async () => {
  seen.length = 0
  reply = () => [
    200,
    {
      request_id: 'c0ffee00-0000-4000-8000-000000000009',
      face_search: {
        status: 'Approved',
        total_matches: 3,
        matches: [
          { session_id: SESSION, session_number: 12, similarity_percentage: 97.4, source: 'session', vendor_data: VENDOR_DATA, user_details: { full_name: 'Ada' }, is_blocklisted: false },
          { session_id: null, similarity_percentage: 91, source: 'retained_template', vendor_data: VENDOR_DATA, biometric_template_id: TEMPLATE },
          { session_id: null, similarity_percentage: 88, source: 'retained_template', vendor_data: null, biometric_template_id: TEMPLATE },
          { session_id: null, similarity_percentage: 'high', source: 'list_entry', vendor_data: null },
        ],
      },
    },
  ]
  const matches = await client().faceSearch(new TextEncoder().encode('jpeg bytes'))
  assert.deepEqual(matches, [
    { sessionId: SESSION, source: 'session', templateId: '', vendorData: VENDOR_DATA, similarity: 97.4 },
    { sessionId: '', source: 'retained_template', templateId: TEMPLATE, vendorData: VENDOR_DATA, similarity: 91 },
    { sessionId: '', source: 'retained_template', templateId: TEMPLATE, vendorData: '', similarity: 88 },
    { sessionId: '', source: 'list_entry', templateId: '', vendorData: '', similarity: 0 },
  ], 'nothing of who the person is')
  const [asked] = seen
  assert.deepEqual([asked!.method, asked!.url, asked!.key], ['POST', '/v3/face-search/', KEY])
  assert.match(asked!.body, /name="user_image"; filename="selfie.jpg"\r\nContent-Type: image\/jpeg\r\n\r\njpeg bytes\r\n/)
  assert.match(asked!.body, /name="save_api_request"\r\n\r\nfalse\r\n/)
  assert.equal(asked!.body.includes('vendor_data'), false, 'searched across every user, the number’s own among them')
  assert.deepEqual(parseMatches({}), [])
  assert.deepEqual(parseMatches({ face_search: { matches: 'none' } }), [])

  reply = () => [403, { detail: 'You do not have permission to perform this action.', code: 'insufficient_credits' }]
  await assert.rejects(client().faceSearch(new Uint8Array(3)), (error: Error) => error instanceof DiditUnavailable && error.status === 403 && error.message === 'Didit answered 403 to a face search')
})
