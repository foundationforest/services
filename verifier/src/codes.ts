// Every code the verifier answers, as `{"error": "<code>"}`, in one list: the server answers none
// that is not here (its errors take a `Code`), README.md's Its API says each, and
// test/readme.test.ts holds the two together. An app imports the list to say each code in its own
// words. It imports nothing, so an app in a browser imports it as it is. A gift's own `bad_gift`,
// `given` and `no_gift` are not here: they ride inside a signature's answer, in its `gift`, not as
// its error.
// PAYMENT_DONE, below the list, is no error: it is the one message the payment page posts.

export const CODES = [
  // 400: a body the route does not take: not a JSON object of exactly its fields, each a string; or
  // one of them not what it takes
  'bad_request',
  'bad_session_id',
  'bad_number',
  'bad_return_url',
  'bad_payment',
  'bad_way',
  'bad_country',
  'bad_document_type',
  'no_strong_way',
  // 402
  'not_paid',
  // 403: the check does not count. The verifier's own refusals; Didit's, the first that applies in
  // this order (didit.ts's REASONS); and then a session not the verifier's to judge, or one unfinished
  'known_person',
  'known_document',
  'known_name',
  'different_face',
  'known_face',
  'wrong_country',
  'face_mismatch',
  'id_unclear',
  'face_unclear',
  'government_mismatch',
  'other',
  'unknown_session',
  'wrong_workflow',
  'expired',
  'not_approved',
  // 403, the verifier's own age floors: an ID's birth date under 18, a face Didit estimates under FACE_AGE
  'under_18',
  'face_young',
  // 409
  'session_used',
  'payment_used',
  'check_ended',
  'strong_tries_used',
  'face_tries_used',
  'face_kept',
  // free face checks closed: by hand, or for a while after Didit refused one for want of credits
  'face_closed',
  'nothing_to_delete',
  'nothing_to_undo',
  // 404, 405, 413, 502, 503, 500
  'not_found',
  'post_only',
  'get_only',
  'too_large',
  'face_check_unavailable',
  'payment_unavailable',
  'not_for_sale',
  'internal',
] as const

/** One of the verifier's codes. */
export type Code = (typeof CODES)[number]

/**
 * The one message the payment page (`GET /id/pay`, page.ts) posts to the app around it, once the
 * person has paid on it: all Stripe's hosted page tells the app by sending the person back, which is
 * nothing but that they are done. The app then sends `POST /id/session` with the payment it holds,
 * and the verifier asks Stripe whether the money is held.
 */
export const PAYMENT_DONE = 'payment_done'
