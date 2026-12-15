// The three checks: Didit's API, and what the verifier requires of what it says.
//
// Didit runs each check on its own page and holds the face, and for an ID check the document. The
// three checks are workflows in one Didit application, with one key: the face check (a live
// selfie), the ID check's photo way (the document's photo, a live selfie and the two matched: the
// ID recipe) and its strong way (the same, and the person's government confirming them: the strong
// recipe, ways.ts). Didit decides who is the same person: each workflow compares its check with every
// other user's in the application, faces and documents, and declines a person it has seen, as its
// settings say. The verifier asks Didit ten things: to open a session on a check's workflow, with
// the country and document the person picked for an ID check; later what that session decided; the
// selfie the session took, to compute the face's embedding (face.ts); whose faces it holds that are
// like that selfie (`faceSearch`); to delete a session, keeping its face template or not; to list its
// users, and to read one again; to list the face templates kept on a user; to delete a user, keeping
// its face template or not; and to purge a face template (server.ts's `sweep` and `sweepUsers`). From a
// decision it reads the session's workflow and `vendor_data`, its status, the status of each step
// (liveness; for an ID check also the document and the face match; for the strong way the government
// step), the faces each liveness step found like the selfie (`matches`), the risk of each warning that
// set a Declined or In Review status (`decision_trace.status_warnings`), the selfie's address, from the
// document step the text it read on the document (`fieldsOf`), which an ID check's facts are made from
// (facts.ts), and the names its machine-readable zone holds, which the scrambled copy is made from
// (copies.ts), and from the government step which step it was and the name and birth date it returned.
// Everything else Didit returns is dropped the moment the answer is parsed. Nothing Didit says is
// stored as it is, but a face template's id and when Didit says it purges it (store.ts's `faces`).
//
// One Didit user a number: every session the verifier opens for a number, face or ID, carries the
// same `vendor_data`, the keyed hash of that number (`numberHash`), and nothing else. Didit leaves a
// user's own faces out of its search for a person seen before, so a person's earlier checks never
// refuse their next one, and every other user's count. It names nobody: without the verifier's
// secret, no number gives its hash. A face template kept when its user is deleted has no user, so
// Didit counts it as anyone's: a number whose face Didit keeps opens no face session (server.ts), and
// a session's own liveness step lists its number's template among the faces like its selfie.
//
// The verifier signs only for an Approved session; Declined and In Review are a refusal, answered as
// one code (`reasonOf`), from the risks that set the status, the first that applies in REASONS's
// order. When the sweep deletes each session is server.ts's `sweep`.
//
// Didit's API as read in November and December 2026 (docs.didit.me, through Didit's own
// documentation search: creating, retrieving and deleting a session, the decision's
// `decision_trace`, the liveness, face match and ID verification warnings, the liveness report's
// `age_estimation`, which every workflow liveness report carries, the ID verification
// report as its Data models page lists it, its methods (`verification_method`, `id_lookup`,
// `wallet_verification`), expected details, the Face Search API, and vendor_data's uniqueness and
// scope): version 3, `x-api-key` header, `POST /v3/session/` (with `vendor_data`; `callback`, the
// page Didit sends the person to when the check is done; and `expected_details`, whose `id_country`
// Didit compares with the document's `issuing_state` (`COUNTRY_MISMATCH_WITH_PROVIDED`) and whose
// `expected_document_types` lists the types it takes; with both, Didit's page skips its country and
// document screens. An unfinished session of the same `vendor_data` on the workflow's latest
// version is answered again, its `callback` updated and nothing else, so server.ts never takes one
// opened with other presets), `GET /v3/session/{id}/decision/`, `DELETE /v3/session/{id}/delete/`
// (`retain_face_embeddings` true with `face_retention_days`, or false, overriding the application's
// own setting; 200 with `face_retention_outcome`, `retained_with_user` and the kept template's
// `biometric_template_uuid` and `biometric_template_expires_at`, when Didit purges it, when it kept
// one; 404 for a session already gone), `GET /v3/users/` (`limit`, `offset`; `results[]`, each user
// with its `vendor_data`, null for one the verifier did not name, and `last_session_at`, when its
// newest session was opened, newest first; `next`, the next page's address, or null),
// `GET /v3/users/{vendor_data}/` (one user, by its exact `vendor_data`, with its `last_session_at`;
// 404 for none), `GET /v3/biometric-templates/` (`vendor_data`, which matches any user's that
// contains it, in any case; `limit`, `offset`; `results[]`, each template with its `uuid`, its user's
// `vendor_data` and its `expires_at`; `next`, as for users; a purged template is never listed),
// `POST /v3/users/delete/` (`vendor_data_list`; the user goes with every session of it, open ones
// too, and every face template kept for it, unless `retain_face_embeddings` is true with
// `face_retention_days`: then each is kept that many days with no user, its `vendor_data` null, and
// listed in `retained_face_templates[]` by its `uuid`, with its `expires_at`; 200, and nothing done
// for one already gone; a 409 or a 503 may be sent again), `POST /v3/biometric-templates/delete/`
// (`template_uuids`; 200, each purged now or before; 404 for one Didit does not have; a 503 may be
// sent again), and `POST /v3/face-search/` (multipart, the image as `user_image`; with
// `save_api_request` false Didit keeps nothing of the request; its `face_search.matches[]`, at most
// five, closest first). A face found like a selfie, in a face search's matches or a liveness step's
// (`matches[]`, at most five a step, the faces over Didit's own threshold of likeness: those of
// Approved sessions and kept templates, the session's own user's left out), carries its
// `similarity_percentage`, its `source` (`session`, or `retained_template` for a face kept when its
// session or its user was deleted, with its `biometric_template_id`), its `session_id` and its user's
// `vendor_data`, null for a template whose user is gone. A liveness step's `reference_image` is a
// signed URL to the selfie, valid for hours.
// A decision's `decision_trace.status_warnings[]` lists the warnings
// that set a Declined or In Review status, each with its `risk`; a status set by hand lists none. An
// ID step's report (`id_verifications[]`, one an ID step) holds its `verification_method`: `document`
// for the document's photo, `id_lookup` for a register Didit asked (its `id_lookup.comparison[]`,
// each field the document gave and what the register holds), `wallet` for an identity wallet the
// person signed in with (its `wallet_provider`); and, beside it, the person's names and birth date
// as the document or the wallet gave them, the text read on the document (DOCUMENT_FIELDS, and
// `extra_fields`, its document-specific ones), dates as YYYY-MM-DD and countries as ISO 3166-1
// alpha-3, and `mrz`, its machine-readable zone as Didit read it (its `name`, the given names, and
// `surname`, among others), beside the step's own status, signed URLs to its images and video,
// scores, Didit's own derivations and other sessions' matches. A refusal's body varies by endpoint; a
// stable `code` sits beside `detail`, Didit's own words, when it sends one. The thrown error keeps
// the status and that code, for the log line (server.ts), and never `detail`.

import { createHmac } from 'node:crypto'

import { toBytes32 } from './number.ts'

/** The three checks: by face; by a government document's photo and a live face; and the same, with the government confirming them. */
export type Check = 'face' | 'id' | 'strong'

/** The document types a person may pick for an ID check, as Didit writes them: passport, ID card, driving licence, residence permit. */
export const DOCUMENT_TYPES = ['P', 'ID', 'DL', 'RP'] as const

/** What an ID session is opened for: the country the person picked (ISO 3166-1 alpha-3), and the document type, when they picked one. */
export type Expected = { country: string; documentType?: string }

/**
 * What a document step read on the document: each text field, by Didit's name, its value as Didit
 * gives it; each of `extra_fields` as `extra_fields.<its key>`, the name Didit's own workflow rules
 * give it. A field Didit did not read is absent.
 */
export type Document = Record<string, string>

/**
 * The text a document step's report reads on the document, by Didit's names. Not these: the step's
 * own status, node, method and assurance; every image and video (signed URLs); its scores; what
 * Didit works out itself (`age`, `issuing_state_name`, `formatted_address`, `parsed_address`); the
 * same text again in machine form (`mrz`, `barcodes`, `extracted_data`); and other sessions'
 * matches.
 */
export const DOCUMENT_FIELDS = [
  'address',
  'date_of_birth',
  'date_of_issue',
  'document_number',
  'document_subtype',
  'document_type',
  'expiration_date',
  'first_name',
  'full_name',
  'gender',
  'issuing_state',
  'last_name',
  'marital_status',
  'nationality',
  'personal_number',
  'place_of_birth',
  'region',
] as const

/** Text a field can hold: a string, not empty, with no lone surrogate, so it has one UTF-8 spelling to hash. */
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.isWellFormed()

/** What a document step's report read on the document (`Document`): its text fields, and those of its `extra_fields`. */
export function fieldsOf(step: Record<string, unknown>): Document {
  const fields: Document = {}
  for (const name of DOCUMENT_FIELDS) if (isText(step[name])) fields[name] = step[name]
  const extra = step.extra_fields
  if (typeof extra === 'object' && extra !== null && !Array.isArray(extra)) {
    for (const [key, value] of Object.entries(extra)) if (isText(value)) fields[`extra_fields.${key}`] = value
  }
  return fields
}

/**
 * A government step: the register Didit asked (`id_lookup`) or the wallet the person signed in with
 * (`wallet`), its own status, which wallet, and the name and birth date it returned, '' for one it
 * did not.
 */
export type Government = { method: 'id_lookup' | 'wallet'; status: string; wallet: string; name: string; birth: string }

/** What the verifier reads from a session's decision. */
export type Decision = {
  workflowId: string
  /** The session's own `vendor_data`, as the verifier opened it: its number's keyed hash (`numberHash`). */
  vendorData: string
  /** The session's overall status: `Approved`, `Declined`, `In Review`, `Expired`, `Abandoned`, and so on. */
  status: string
  /** One per liveness step the workflow ran, with that step's own status. */
  liveness: { status: string }[]
  /** One per document step the workflow ran (an ID step whose method is the document's photo), with that step's own status. */
  documents: { status: string }[]
  /** One per government step the workflow ran (an ID step whose method is a register or a wallet). */
  government: Government[]
  /** One per face-match step (the selfie against the document's photo), with that step's own status. */
  faceMatches: { status: string }[]
  /**
   * The faces Didit found like the selfie as each liveness step ran (`matches[]`), those over its own
   * threshold: of Approved sessions and kept templates, at most five a step, the session's own user's
   * left out.
   */
  matches: FaceMatch[]
  /**
   * The faces Didit found like the selfie the verifier takes (the first liveness step's), from that
   * step alone: what tells whether that selfie is a face the number holds (`sameFace`).
   */
  selfieMatches: FaceMatch[]
  /** The risk of each warning that set a Declined or In Review status (`decision_trace.status_warnings`), once each. */
  risks: string[]
  /** The first liveness step's selfie: a signed URL. Null when there is none. */
  faceImage: string | null
  /**
   * The age Didit estimates from the first liveness step's face (`age_estimation`), in years, which
   * every liveness report carries; null when it gives none. Read for the face check's floor
   * (FACE_AGE), and kept nowhere.
   */
  age: number | null
  /** What the first document step read. Null with no document step. */
  document: Document | null
  /** The names in the first document step's machine-readable zone, given and family. Null for a document without one. */
  mrz: { given: string; family: string } | null
}

/**
 * A face Didit holds that is like a selfie (a decision's `matches`, or `faceSearch`): kept how,
 * `session` or `retained_template`; which session's, or which template; under whose `vendor_data`,
 * '' for a template whose user is gone; and how like, in percent.
 */
export type FaceMatch = { sessionId: string; source: string; templateId: string; vendorData: string; similarity: number }

/** A Didit user (`listUsers`, `user`): its `vendor_data`, and when its newest session was opened, in ms; 0 for one with none. */
export type DiditUser = { vendorData: string; lastSessionAt: number }

/** A face template Didit keeps: its id, and when Didit says it purges it, in ms, or null when it does not say. */
export type Template = { template: string; expiresAt: number | null }

export interface FaceCheck {
  /**
   * Open a session on the check's workflow, under `vendorData`, the number's keyed hash
   * (`numberHash`): the page the person does the check on. With a callback, Didit sends the person
   * there when the check is done; with `expected`, an ID check's country and document type, Didit
   * takes only that country's document, of that type.
   */
  createSession(options: { vendorData: string; callback?: string; expected?: Expected }): Promise<{ sessionId: string; url: string }>
  /** What the session decided, or null if Didit has no such session. Throws if Didit can't answer. */
  decision(sessionId: string): Promise<Decision | null>
  /** The bytes of a photo a decision named (`faceImage`). Throws if they can't be had. */
  photo(url: string): Promise<Uint8Array>
  /** The faces Didit holds that are like this photo, closest first, at most five; Didit keeps nothing of the search. Throws if Didit can't answer. */
  faceSearch(photo: Uint8Array): Promise<FaceMatch[]>
  /**
   * Delete the session, keeping its face template for `keepDays` days, or none without them: what
   * Didit did with the face (`retained_with_user` when it kept the template, `deleted` when it did
   * not), or `gone` for a session Didit no longer has, and the template it kept, or null. Throws if
   * Didit can't answer, and the session is then still there.
   */
  deleteSession(sessionId: string, keepDays?: number): Promise<{ outcome: string; template: Template | null }>
  /**
   * Delete the Didit user under `vendorData` and every session of it, open ones too, and every face
   * template kept for it, or, with `keepDays`, keep each template that many days with no user: the
   * templates kept. Throws if Didit can't answer or refuses, and the user may still be there.
   */
  deleteUser(vendorData: string, keepDays?: number): Promise<Template[]>
  /** Every Didit user the verifier named, by its `vendor_data`. Throws if Didit can't answer. */
  listUsers(): Promise<DiditUser[]>
  /** The Didit user under `vendorData`, read now, or null when Didit has none. Throws if Didit can't answer. */
  user(vendorData: string): Promise<DiditUser | null>
  /** The face templates Didit keeps on the user under `vendorData`, while that user lasts. Throws if Didit can't answer. */
  templatesOf(vendorData: string): Promise<Template[]>
  /** Purge these face templates, by id: each goes now, or went before. Throws if Didit can't answer, and some may still be there. */
  purgeTemplates(templates: string[]): Promise<void>
}

/**
 * Why Didit refused a check, as the app is told, each with the risks that say it, in order: the first
 * that applies wins. Any other risk, or none, as for a status set by hand, is `other`; on the strong
 * way, `other` with its government step not passed is `government_mismatch` (`reasonFor`).
 *
 * There is no `known_person` here. Didit's own name check, `POSSIBLE_DUPLICATED_USER`, compares a
 * document only with ID checks Didit still holds, and the verifier deletes each an hour after its
 * signature, so it catches almost nothing, and it refuses without comparing faces. The ID workflows
 * take no action on it, it never becomes `known_person`, and nothing matches on it: `known_person` is
 * the verifier's own refusal (server.ts, copies.ts), which compares faces.
 */
export const REASONS = [
  [
    'known_face',
    [
      'DUPLICATED_FACE',
      'POSSIBLE_DUPLICATED_FACE',
      'DUPLICATED_FACE_NAME_MISMATCH',
      'DUPLICATED_FACE_DOCUMENT_MISMATCH',
      'FRONT_CAMERA_DUPLICATED_FACE',
      'POSSIBLE_FRONT_CAMERA_DUPLICATED_FACE',
      'FRONT_CAMERA_DUPLICATED_FACE_NAME_MISMATCH',
      'FRONT_CAMERA_DUPLICATED_FACE_DOCUMENT_MISMATCH',
    ],
  ],
  // The document is not of the country the person picked: the `id_country` the session was opened with.
  ['wrong_country', ['COUNTRY_MISMATCH_WITH_PROVIDED']],
  ['face_mismatch', ['LOW_FACE_MATCH_SIMILARITY', 'FACE_MATCH_MAX_ATTEMPTS_EXCEEDED', 'LOW_FRONT_CAMERA_FACE_MATCH_SIMILARITY']],
  [
    'id_unclear',
    [
      // It can't be read.
      'COULD_NOT_RECOGNIZE_DOCUMENT',
      'COULD_NOT_DETECT_DOCUMENT_TYPE',
      'IMAGE_TOO_BLURRY',
      'IMAGE_TOO_DARK',
      'IMAGE_TOO_BRIGHT',
      'NAME_NOT_DETECTED',
      'DATE_OF_BIRTH_NOT_DETECTED',
      'DOCUMENT_NUMBER_NOT_DETECTED',
      'EXPIRATION_DATE_NOT_DETECTED',
      'INVALID_DATE',
      'MRZ_NOT_DETECTED',
      'QR_NOT_DETECTED',
      'BARCODE_NOT_DETECTED',
      'PORTRAIT_IMAGE_NOT_DETECTED',
      'DOCUMENT_HAS_NO_PORTRAIT',
      'CRITICAL_FIELD_OCCLUSION_DETECTED',
      'FACE_MATCH_NOT_COMPUTED',
      'NO_REFERENCE_IMAGE',
      // It is expired, or not accepted.
      'DOCUMENT_EXPIRED',
      'DOCUMENT_NOT_SUPPORTED_FOR_APPLICATION',
      // It looks altered.
      'SCREEN_CAPTURE_DETECTED',
      'PRINTED_COPY_DETECTED',
      'PORTRAIT_MANIPULATION_DETECTED',
      'SPECIMEN_DOCUMENT_DETECTED',
      'PUBLIC_DOCUMENT_IMAGE_DETECTED',
      'MRZ_VALIDATION_FAILED',
      'MRZ_AND_DATA_EXTRACTED_FROM_OCR_NOT_SAME',
      'DATA_INCONSISTENT',
      'DOCUMENT_SIDES_MISMATCH',
      'QR_VALIDATION_FAILED',
      'BARCODE_VALIDATION_FAILED',
      'BARCODE_SIGNATURE_INVALID',
      'DOCUMENT_NUMBER_FORMAT_MISMATCH',
      'PERSONAL_NUMBER_FORMAT_MISMATCH',
    ],
  ],
  [
    'face_unclear',
    [
      // Not a live face.
      'LIVENESS_FACE_ATTACK',
      'LOW_LIVENESS_SCORE',
      'VIRTUAL_CAMERA_DETECTED',
      'INJECTION_ATTACK_DETECTED',
      'FRAME_INJECTION_SUSPECTED',
      'SCREEN_CAPTURE_DURING_CAPTURE',
      'EXTERNAL_CAPTURE_DEVICE_DETECTED',
      'LIVENESS_VIDEO_ANOMALY',
      // The face can't be seen well.
      'NO_FACE_DETECTED',
      'NO_FACE_IN_SELFIE',
      'MULTIPLE_FACES_DETECTED',
      'LOW_FACE_QUALITY',
      'LOW_FACE_LUMINANCE',
      'HIGH_FACE_LUMINANCE',
    ],
  ],
] as const

/** Why Didit refused a check: one of REASONS, `government_mismatch` on the strong way, or `other`. */
export type Reason = (typeof REASONS)[number][0] | 'government_mismatch' | 'other'

/** The first of REASONS that one of these risks says, else `other`. */
export function reasonOf(risks: string[]): Reason {
  for (const [reason, says] of REASONS) if (risks.some((risk) => (says as readonly string[]).includes(risk))) return reason
  return 'other'
}

/** Whether a birth date could be a living person's at `at` (milliseconds): a real YYYY-MM-DD date, not to come, and not over 130 years past. */
export function plausibleBirth(birth: string, at: number): boolean {
  const read = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birth.trim())
  if (!read) return false
  const [y, m, d] = [Number(read[1]), Number(read[2]), Number(read[3])]
  // Date.UTC rolls 1990-02-30 over to March, and reads a year below 100 as 1900 and up: neither comes back the same.
  const born = new Date(Date.UTC(y, m - 1, d))
  if (born.toISOString().slice(0, 10) !== birth.trim()) return false
  const now = new Date(at)
  const years = now.getUTCFullYear() - y - (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d) ? 1 : 0)
  return years >= 0 && years <= 130
}

/** A name's words, to compare one source's name with another's: capitals, no accents, letters and digits only. */
const wordsOf = (name: string) =>
  name
    .toUpperCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/['’ʼ`´]/gu, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** A document's or a government step's name, whole: its full name, else its given and family names. */
const nameOf = (full: string | undefined, first: string | undefined, last: string | undefined) => (full || [first, last].filter(Boolean).join(' ')).trim()

/**
 * Whether the government step returned the person the document shows: the same birth date, and every
 * word of the shorter name among the longer's, so a name the register or the wallet writes without a
 * second given name, or with one the document leaves out, still matches. A name of one word matches
 * only a name of one word: a given name alone is not the person.
 */
export function sameAsDocument(government: Government, document: Document): boolean {
  const birth = (document.date_of_birth ?? '').trim()
  if (birth === '' || government.birth.trim() !== birth) return false
  const [a, b] = [wordsOf(government.name), wordsOf(nameOf(document.full_name, document.first_name, document.last_name))]
  if (a.length === 0 || b.length === 0) return false
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a]
  if (shorter.length === 1 && longer.length > 1) return false
  const words = new Set(longer)
  return shorter.every((word) => words.has(word))
}

/** Whether every government step ran and passed, and returned the person the document shows. */
const governmentPassed = (decision: Decision) =>
  decision.government.length > 0 && decision.government.every((step) => is(step.status, 'approved') && decision.document !== null && sameAsDocument(step, decision.document))

/**
 * Why Didit refused this check (`reasonOf`). On the strong way, a refusal with no other reason whose
 * government step did not pass is `government_mismatch`: the register had no such person, the
 * wallet's sign-in failed, or neither answered.
 */
export function reasonFor(decision: Decision, check: Check): Reason {
  const reason = reasonOf(decision.risks)
  return reason === 'other' && check === 'strong' && !governmentPassed(decision) ? 'government_mismatch' : reason
}

/** What a decision means when it gives no signature: a session not the verifier's to judge, one unfinished, or Didit's refusal. */
export type Refusal = 'unknown_session' | 'wrong_workflow' | 'expired' | 'not_approved' | Reason

/** The keyed hash of a number at this verifier, every session's `vendor_data`: HMAC-SHA256 under `key` of its 32 bytes, big-endian, in hex. */
export function numberHash(key: Uint8Array, number: bigint): string {
  return createHmac('sha256', key).update(toBytes32(number)).digest('hex')
}

/** A `vendor_data` as the verifier writes one: a number's keyed hash. */
const VENDOR_DATA = /^[0-9a-f]{64}$/

// Didit's own documents write a status both as `Approved` and as `APPROVED`, and `Not Started` as `NOT_STARTED`.
const is = (status: string, want: string) => status.toLowerCase().replace(/[\s_]+/g, ' ') === want

/** Each step of this kind ran, and each passed. */
const ran = (list: { status: string }[]) => list.length > 0 && list.every((step) => is(step.status, 'approved'))

/**
 * What Didit's decision means to the verifier: a session on the check's own workflow;
 * Declined or In Review, Didit's refusal, by its risks (`reasonFor`); Expired or Abandoned (the
 * person did not finish in time), `expired`; anything else but Approved, unfinished, `not_approved`.
 * Approved, it passes, with every liveness step run and passed and, for an ID check, every document
 * step and face match too, and the document read: an approved session without them was not run on a
 * workflow that makes this check, which is `wrong_workflow`. On the strong way, its government step
 * must have run and passed and returned the document's name and birth date (`sameAsDocument`), or it
 * is `government_mismatch`. Null means Didit passed it.
 */
export function judge(decision: Decision | null, workflowId: string, check: Check = 'face'): Refusal | null {
  if (!decision) return 'unknown_session'
  if (decision.workflowId !== workflowId) return 'wrong_workflow'
  if (is(decision.status, 'declined') || is(decision.status, 'in review')) return reasonFor(decision, check)
  if (is(decision.status, 'expired') || is(decision.status, 'abandoned')) return 'expired'
  if (!is(decision.status, 'approved')) return 'not_approved'
  if (check === 'face') return ran(decision.liveness) ? null : 'wrong_workflow'
  if (!(ran(decision.liveness) && ran(decision.documents) && ran(decision.faceMatches) && decision.document !== null)) return 'wrong_workflow'
  return check === 'strong' && !governmentPassed(decision) ? 'government_mismatch' : null
}

/** Whether Didit refuses the session, Declined or In Review: the sweep deletes such a session at once. */
export const refuses = (decision: Decision) => is(decision.status, 'declined') || is(decision.status, 'in review')

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const object = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const reports = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((r) => typeof r === 'object' && r !== null) : []

/**
 * A government step's name and birth date: for a register, what the register holds for each field
 * it compared (`id_lookup.comparison[].record`); for a wallet, what the wallet returned
 * (`wallet_verification.attributes`); else the step's own names and birth date, which Didit gives as
 * the register or the wallet returned them.
 */
function governmentOf(step: Record<string, unknown>, method: 'id_lookup' | 'wallet'): Government {
  const listed: Record<string, string> = {}
  for (const field of reports(object(step.id_lookup).comparison)) if (isText(field.field) && isText(field.record)) listed[field.field] = field.record
  const wallet = object(step.wallet_verification)
  const returned = object(wallet.attributes)
  const own = (name: string) => (isText(step[name]) ? (step[name] as string) : undefined)
  const pick = (...values: unknown[]) => values.find(isText)
  return {
    method,
    status: text(step.status),
    wallet: text(step.wallet_provider) || text(wallet.provider),
    name: nameOf(
      pick(listed.full_name, own('full_name')),
      pick(listed.first_name, returned.given_name, own('first_name')),
      pick(listed.last_name, returned.family_name, own('last_name')),
    ),
    birth: (pick(listed.date_of_birth, returned.birthdate, own('date_of_birth')) ?? '').trim(),
  }
}

/** A decision as Didit returns it, cut down to what the verifier reads. */
export function parseDecision(body: unknown): Decision {
  const json = object(body)
  const liveness = reports(json.liveness_checks)
  const steps = reports(json.id_verifications)
  // A step names its method; one that names none is the document's photo, as before Didit had others.
  const methodOf = (step: Record<string, unknown>) => text(step.verification_method) || 'document'
  const documents = steps.filter((step) => methodOf(step) === 'document')
  const government = steps.flatMap((step) => {
    const method = methodOf(step)
    return method === 'id_lookup' || method === 'wallet' ? [governmentOf(step, method)] : []
  })
  const status = (step: Record<string, unknown>) => ({ status: text(step.status) })
  const first = documents[0]
  const trace = object(json.decision_trace)
  const mrz = object(first?.mrz)
  const given = isText(mrz.name) ? mrz.name : ''
  const family = isText(mrz.surname) ? mrz.surname : ''
  return {
    workflowId: text(json.workflow_id),
    vendorData: text(json.vendor_data),
    status: text(json.status),
    liveness: liveness.map(status),
    documents: documents.map(status),
    government,
    faceMatches: reports(json.face_matches).map(status),
    matches: liveness.flatMap((step) => matchesOf(step.matches)),
    selfieMatches: liveness[0] ? matchesOf(liveness[0].matches) : [],
    risks: [...new Set(reports(trace.status_warnings).map((warning) => text(warning.risk)).filter(Boolean))],
    faceImage: text(liveness[0]?.reference_image) || null,
    age: typeof liveness[0]?.age_estimation === 'number' && Number.isFinite(liveness[0].age_estimation) ? liveness[0].age_estimation : null,
    document: first ? fieldsOf(first) : null,
    mrz: given || family ? { given, family } : null,
  }
}

/** Faces found like a selfie, as Didit lists them, cut down to what the verifier reads. */
const matchesOf = (list: unknown): FaceMatch[] =>
  reports(list).map((match) => ({
    sessionId: text(match.session_id),
    source: text(match.source),
    templateId: text(match.biometric_template_id),
    vendorData: text(match.vendor_data),
    similarity: typeof match.similarity_percentage === 'number' ? match.similarity_percentage : 0,
  }))

/** A face search's matches as Didit returns them, cut down to what the verifier reads. */
export const parseMatches = (body: unknown): FaceMatch[] => matchesOf(object(object(body).face_search).matches)

/** A time Didit gave, in ms, or null for none or one that is not a time. */
function timeOf(value: unknown): number | null {
  const at = isText(value) ? Date.parse(value) : Number.NaN
  return Number.isNaN(at) ? null : at
}

/**
 * Didit could not be asked, refused, or answered something other than a session. Its message names
 * no session. With an answer, its HTTP status; with a refusal, its `code`, as Didit sent it, and
 * whether it refused for want of credits (`noCredits`).
 */
export class DiditUnavailable extends Error {
  readonly status: number | undefined
  readonly codes: unknown[]
  readonly noCredits: boolean
  constructor(message: string, answer?: { status: number; codes?: unknown[]; noCredits?: boolean }) {
    super(message)
    this.status = answer?.status
    this.codes = answer?.codes ?? []
    this.noCredits = answer?.noCredits ?? false
  }
}

/** What a refusal's body may hold that the verifier reads: its `code`, and its `detail` only to tell a want of credits. */
type RefusalBody = { code?: unknown; detail?: unknown } | null

/**
 * Whether Didit refused for want of credits, as its API errors page says (docs.didit.me,
 * integration/api-errors, Not enough credits, read in December 2026): `POST /v3/session/` answers 400
 * with a `detail` about credits and no code, the one way it says so there; elsewhere a 402, "the check
 * could not be paid for", or the stable code `insufficient_credits`. Didit warns that its words can
 * change, so the 400's is the weakest sign: reworded, a new session refused this way is no longer
 * known as wanting credits, and the face check answers as for any refusal.
 */
const wantsCredits = (status: number, json: RefusalBody) =>
  status === 402 || json?.code === 'insufficient_credits' || (status === 400 && typeof json?.detail === 'string' && /\bcredits?\b/i.test(json.detail))

/** Didit refused `what`: its status, its `code` when it sent one, unless it is the key, and whether it wants credits. `detail` is dropped. */
async function refused(res: Response, what: string, key: string): Promise<DiditUnavailable> {
  let json: RefusalBody = null
  try {
    json = (await res.json()) as RefusalBody
  } catch {
    // No JSON: the status alone says why.
  }
  const code = json?.code
  return new DiditUnavailable(`Didit answered ${res.status} to ${what}`, { status: res.status, codes: code === undefined || code === key ? [] : [code], noCredits: wantsCredits(res.status, json) })
}

/** The largest photo the verifier takes from Didit. */
export const MAX_PHOTO_BYTES = 10_000_000

async function body(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    throw new DiditUnavailable('Didit answered something that is not JSON', { status: res.status })
  }
}

/** An https address, or http on this machine (the stand-in Didit, for tests). */
function photoAddress(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new DiditUnavailable('Didit named a photo at no address')
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) throw new DiditUnavailable('Didit named a photo at an address that is not https')
  return parsed
}

export class DiditClient implements FaceCheck {
  readonly #apiKey: string
  readonly #workflowId: string
  readonly #baseUrl: string
  readonly #scenario: string | undefined

  /**
   * `scenario` is Didit's `sandbox_scenario`, the outcome a sandbox application's session comes to
   * (`approve`, `decline_…`, and others). Only `npm run sandbox` sets it; a live application ignores it.
   */
  constructor(options: { apiKey: string; workflowId: string; baseUrl?: string; scenario?: string }) {
    this.#apiKey = options.apiKey
    this.#workflowId = options.workflowId
    this.#baseUrl = (options.baseUrl ?? 'https://verification.didit.me').replace(/\/+$/, '')
    this.#scenario = options.scenario
  }

  /**
   * Every session of a number, face or ID, gets that number's `vendor_data` (`numberHash`), so Didit
   * holds them as one user and leaves them out of its search for a person seen before. An ID
   * session's country and document type go as `expected_details`.
   */
  async createSession({ vendorData, callback, expected }: { vendorData: string; callback?: string; expected?: Expected }): Promise<{ sessionId: string; url: string }> {
    if (!VENDOR_DATA.test(vendorData)) throw new Error("a session's vendor_data is its number's keyed hash, numberHash(…)")
    const res = await this.#fetch('/v3/session/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflow_id: this.#workflowId,
        vendor_data: vendorData,
        ...(callback && { callback }),
        ...(expected && { expected_details: { id_country: expected.country, ...(expected.documentType && { expected_document_types: [expected.documentType] }) } }),
        ...(this.#scenario && { sandbox_scenario: this.#scenario }),
      }),
    })
    if (!res.ok) throw await refused(res, 'a new session', this.#apiKey)
    const json = (await body(res)) as Record<string, unknown> | null
    if (typeof json?.session_id !== 'string' || typeof json.url !== 'string') {
      throw new DiditUnavailable('Didit answered a new session without an id or a page', { status: res.status })
    }
    return { sessionId: json.session_id, url: json.url }
  }

  /** Keeps the face template, or not, as asked, whatever the application's own setting says. */
  async deleteSession(sessionId: string, keepDays?: number): Promise<{ outcome: string; template: Template | null }> {
    const res = await this.#fetch(`/v3/session/${encodeURIComponent(sessionId)}/delete/`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(keepDays === undefined ? { retain_face_embeddings: false } : { retain_face_embeddings: true, face_retention_days: keepDays }),
    })
    if (res.status === 404) return { outcome: 'gone', template: null }
    if (!res.ok) throw await refused(res, 'a deletion', this.#apiKey)
    const json = object(await body(res))
    const template = isText(json.biometric_template_uuid) ? { template: json.biometric_template_uuid, expiresAt: timeOf(json.biometric_template_expires_at) } : null
    return { outcome: text(json.face_retention_outcome), template }
  }

  /** Without `keepDays`, Didit's own default: the user's templates go with it. */
  async deleteUser(vendorData: string, keepDays?: number): Promise<Template[]> {
    const res = await this.#fetch('/v3/users/delete/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ vendor_data_list: [vendorData], ...(keepDays !== undefined && { retain_face_embeddings: true, face_retention_days: keepDays }) }),
    })
    if (!res.ok) throw await refused(res, 'a user deletion', this.#apiKey)
    return reports(object(await body(res)).retained_face_templates).flatMap((kept) => (isText(kept.uuid) ? [{ template: kept.uuid, expiresAt: timeOf(kept.expires_at) }] : []))
  }

  /**
   * Page after page of 100, till Didit says there is no next. A user whose newest session opens while
   * it pages moves to the first page and can be missed: the next hour's list has it. A user whose
   * `vendor_data` is no number's hash the verifier did not name, and is left out; so is one whose
   * `last_session_at` is not a time, so an answer Didit changed deletes nobody.
   */
  async listUsers(): Promise<DiditUser[]> {
    const users = new Map<string, number>()
    for (let offset = 0; ; ) {
      const res = await this.#fetch(`/v3/users/?${new URLSearchParams({ limit: '100', offset: String(offset) })}`, { method: 'GET' })
      if (!res.ok) throw await refused(res, 'a list of users', this.#apiKey)
      const json = object(await body(res))
      if (!Array.isArray(json.results)) throw new DiditUnavailable('Didit answered a list of users without its results', { status: res.status })
      const page = reports(json.results)
      for (const user of page) {
        const vendorData = text(user.vendor_data)
        const at = user.last_session_at === null ? 0 : Date.parse(text(user.last_session_at))
        if (VENDOR_DATA.test(vendorData) && !Number.isNaN(at)) users.set(vendorData, Math.max(at, users.get(vendorData) ?? 0))
      }
      if (!json.next || page.length === 0) break
      offset += page.length
    }
    return [...users].map(([vendorData, lastSessionAt]) => ({ vendorData, lastSessionAt }))
  }

  /** By its exact `vendor_data`, as Didit asks. One whose `last_session_at` is not a time throws, so an answer Didit changed deletes nobody. */
  async user(vendorData: string): Promise<DiditUser | null> {
    const res = await this.#fetch(`/v3/users/${encodeURIComponent(vendorData)}/`, { method: 'GET' })
    if (res.status === 404) return null
    if (!res.ok) throw await refused(res, 'a user', this.#apiKey)
    const json = object(await body(res))
    const at = json.last_session_at === null ? 0 : Date.parse(text(json.last_session_at))
    if (text(json.vendor_data) !== vendorData || Number.isNaN(at)) throw new DiditUnavailable('Didit answered a user without its vendor_data or its newest session', { status: res.status })
    return { vendorData, lastSessionAt: at }
  }

  /**
   * Page after page of 100, till Didit says there is no next. Didit matches any user's `vendor_data`
   * that holds the one asked, in any case, so only the user's own are kept: a number's hash holds no
   * other's.
   */
  async templatesOf(vendorData: string): Promise<Template[]> {
    const templates: Template[] = []
    for (let offset = 0; ; ) {
      const res = await this.#fetch(`/v3/biometric-templates/?${new URLSearchParams({ vendor_data: vendorData, limit: '100', offset: String(offset) })}`, { method: 'GET' })
      if (!res.ok) throw await refused(res, 'a list of templates', this.#apiKey)
      const json = object(await body(res))
      if (!Array.isArray(json.results)) throw new DiditUnavailable('Didit answered a list of templates without its results', { status: res.status })
      const page = reports(json.results)
      for (const kept of page) if (isText(kept.uuid) && text(kept.vendor_data) === vendorData) templates.push({ template: kept.uuid, expiresAt: timeOf(kept.expires_at) })
      if (!json.next || page.length === 0) break
      offset += page.length
    }
    return templates
  }

  /** One request a template, so Didit's 404 names the one it does not have: gone already, as asked. */
  async purgeTemplates(templates: string[]): Promise<void> {
    for (const template of templates) {
      const res = await this.#fetch('/v3/biometric-templates/delete/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ template_uuids: [template] }) })
      if (res.status !== 404 && !res.ok) throw await refused(res, 'a purge', this.#apiKey)
    }
  }

  async decision(sessionId: string): Promise<Decision | null> {
    const res = await this.#fetch(`/v3/session/${encodeURIComponent(sessionId)}/decision/`, { method: 'GET' })
    if (res.status === 404) return null
    if (!res.ok) throw await refused(res, 'a decision', this.#apiKey)
    return parseDecision(await body(res))
  }

  /** The selfie, from its signed URL. The API key does not go with it: the URL carries its own signature. */
  async photo(url: string): Promise<Uint8Array> {
    const address = photoAddress(url)
    let res: Response
    try {
      res = await fetch(address, { signal: AbortSignal.timeout(20_000) })
    } catch {
      throw new DiditUnavailable('the photo could not be reached')
    }
    if (!res.ok) throw new DiditUnavailable(`the photo's address answered ${res.status}`, { status: res.status })
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length > MAX_PHOTO_BYTES) throw new DiditUnavailable('the photo is larger than the verifier takes')
    return bytes
  }

  /** Sent with no `vendor_data`, so this number's own faces are among those searched, and with `save_api_request` false, so Didit keeps nothing of it. */
  async faceSearch(photo: Uint8Array): Promise<FaceMatch[]> {
    const form = new FormData()
    form.set('user_image', new Blob([new Uint8Array(photo)], { type: 'image/jpeg' }), 'selfie.jpg')
    form.set('save_api_request', 'false')
    const res = await this.#fetch('/v3/face-search/', { method: 'POST', body: form })
    if (!res.ok) throw await refused(res, 'a face search', this.#apiKey)
    return parseMatches(await body(res))
  }

  async #fetch(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(this.#baseUrl + path, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), 'x-api-key': this.#apiKey },
        signal: AbortSignal.timeout(20_000),
      })
    } catch {
      // The network error may carry the URL, which may carry a session id: it is not passed on.
      throw new DiditUnavailable('Didit could not be reached')
    }
  }
}
