// The ways an ID check runs, and the one list of the strong way's countries (ways.json).
//
// An ID check has two ways, each its own Didit workflow, and a payment opens sessions of either:
//
//   photo    the document's photo and a live selfie, in every country Didit reads documents in: the
//            ID recipe; not listed here
//   strong   the same, and then the person's government confirms them, in the countries ways.json
//            lists, each with its government step as Didit names it: a register Didit looks the
//            person up in (`register`), or the wallets they sign in with (`wallets`): the strong
//            recipe
//
// A country's `tries`, when it has one, is how many strong sessions of that country one payment
// opens, and how many times Didit asks its register in one: South Africa's register is asked once.
//
// `strongGraph` is the strong recipe's graph as Didit's workflow API takes it, made from ways.json
// alone (`npm run strong-graph` prints it): the document's photo step, allowed in these countries
// only; then the government step in the same countries, with no photo fallback, any failure a
// decline; then the live selfie and the selfie matched to the document's photo. Its other settings
// are the sandbox strong recipe's, the one the foundation tested (scripts/sandbox.ts).

import { readFileSync } from 'node:fs'

/** A country's strong way: a register, or the wallets, as Didit names them; and its tries, when it has a limit. */
export type Way = { register: string; tries?: number } | { wallets: string[]; tries?: number }

/** An ISO 3166-1 alpha-3 code, as Didit writes a country. */
export const COUNTRY = /^[A-Z]{3}$/

/** A government step's name, as Didit's catalog writes it. */
const STEP = /^[a-z][a-z0-9_]*$/

/** ways.json, checked: every country a code, every way a register or wallets, tries a whole number from 1. */
export function readWays(value: unknown): Record<string, Way> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('ways.json is an object of countries')
  for (const [country, way] of Object.entries(value)) {
    const fields = typeof way === 'object' && way !== null ? Object.keys(way).sort().join() : ''
    const ok =
      COUNTRY.test(country) &&
      (fields === 'register' || fields === 'register,tries' || fields === 'wallets' || fields === 'tries,wallets') &&
      ('register' in way ? typeof way.register === 'string' && STEP.test(way.register) : Array.isArray(way.wallets) && way.wallets.length > 0 && way.wallets.every((w: unknown) => typeof w === 'string' && STEP.test(w))) &&
      (!('tries' in way) || (Number.isSafeInteger(way.tries) && way.tries >= 1 && way.tries <= 5))
    if (!ok) throw new Error(`ways.json: ${country} is not a country with a register or wallets`)
  }
  return value as Record<string, Way>
}

/** The strong way's countries, from ways.json beside this directory. */
export const WAYS: Record<string, Way> = readWays(JSON.parse(readFileSync(new URL('../ways.json', import.meta.url), 'utf8')))

/** A country's government steps, as Didit names them: its register, or its wallets. */
export const stepsOf = (way: Way): string[] => ('register' in way ? [way.register] : way.wallets)

/** The document types the strong recipe's photo step takes in each country: every one Didit reads there. */
const TYPES = ['P', 'ID', 'DL', 'RP'] as const

/** How many times Didit asks a register in one session, for a country with no `tries`: the sandbox strong recipe's. */
const LOOKUPS = 2

/** The strong recipe's graph, as Didit's workflow API takes it, from the ways. */
export function strongGraph(ways: Record<string, Way>) {
  const countries = Object.keys(ways).sort()
  const documentsAllowed = Object.fromEntries(countries.map((c) => [c, Object.fromEntries(TYPES.map((t) => [t, { enabled: 1 }]))]))
  const methods = Object.fromEntries(
    countries.map((c) => {
      const way = ways[c]!
      return [
        c,
        {
          document: { enabled: false },
          id_lookup:
            'register' in way
              ? { enabled: true, source: way.register, max_attempts: way.tries ?? LOOKUPS, on_no_match: 'decline', on_partial_match: 'decline', on_provider_error: 'decline', skip_liveness_and_face_match: false }
              : { enabled: false },
          wallet: 'wallets' in way ? { enabled: true, providers: way.wallets, on_failure: 'decline' } : { enabled: false },
        },
      ]
    }),
  )
  return {
    start_node: 'document',
    nodes: {
      document: {
        node_type: 'feature',
        feature: 'OCR',
        label: 'Document',
        next: 'government',
        config: {
          documents_allowed: documentsAllowed,
          image_capture_methods_allowed: ['CAMERA_SCAN'],
          is_age_restrictions_enabled: true,
          minimum_age: 18,
          minimum_age_action: 'DECLINE',
          invalid_mrz_action: 'DECLINE',
          inconsistent_data_action: 'DECLINE',
          invalid_validation_action: 'DECLINE',
          critical_field_occlusion_action: 'DECLINE',
          cross_org_fraud_document_action: 'DECLINE',
          document_without_portrait_action: 'DECLINE',
          document_or_personal_number_format_mismatch_action: 'DECLINE',
          document_selfie_portrait_match_not_computed_action: 'DECLINE',
          is_document_selfie_portrait_match_enabled: true,
          document_selfie_face_search_enabled: true,
          id_verification_max_retry_attempts: 3,
        },
      },
      government: {
        node_type: 'feature',
        feature: 'OCR',
        label: 'Government confirmation',
        next: 'liveness',
        config: { documents_allowed: documentsAllowed, methods, inconsistent_data_action: 'DECLINE' },
      },
      liveness: {
        node_type: 'feature',
        feature: 'LIVENESS',
        label: 'Live selfie',
        next: 'face_match',
        config: { face_liveness_method: 'PASSIVE', face_search_enabled: true, face_liveness_max_attempts: 3 },
      },
      face_match: {
        node_type: 'feature',
        feature: 'FACE_MATCH',
        label: 'Selfie to document photo',
        next: 'final_status',
        config: { face_match_max_attempts: 3, face_match_score_decline_threshold: 40, face_match_score_review_threshold: 40 },
      },
      final_status: { node_type: 'status', session_status: 'Determine' },
    },
  }
}
