// `npm run sandbox`: the verifier, run by hand against Didit's sandbox application, which mocks every
// provider and never bills. Its key is DIDIT_SANDBOX_API_KEY, the sandbox application's own (a Didit
// key belongs to one application), for all three recipes; this script never uses DIDIT_API_KEY, the live
// one, and refuses to start when it is that.
//
//   DIDIT_SANDBOX_API_KEY=… npm run sandbox               each session it opens comes to `approve`
//   DIDIT_SANDBOX_API_KEY=… npm run sandbox -- decline_…  or to another of Didit's sandbox scenarios
//
// It runs the three recipes on the sandbox application's three workflows, with the SFace model (`npm
// run fetch -- models` first) and its own secret and file in data/sandbox/. PORT, VERIFIER_NAME,
// APP_ORIGINS, HOST_URL, FACE_CREDITS, ID_CREDITS, STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY and
// STRIPE_ID_PRICE are read as `npm start` reads them; a live Stripe key is refused, so the ID check is
// paid in Stripe's test mode only. Then, by hand: `POST /face/session`, open the page it answers and
// walk through Didit's mocked flow, and `POST /face/signature` with the session and a number at the
// verifier; for the ID check, `POST /id/payment` with the number first, paid on its page with one of
// Stripe's test cards, then `POST /id/session` with the payment it answered, a way and a country.
// The sandbox's strong workflow is the strong recipe as Didit holds it, which may differ from what
// `npm run strong-graph` prints from ways.json until it is set again.

import { DiditClient } from '../src/didit.ts'
import { readConfig, startVerifier } from '../src/service.ts'

/** The sandbox application's three workflows: the face recipe's, the ID recipe's and the strong recipe's. */
export const SANDBOX = { face: '8b1307a1-6076-41a9-93ba-e050dff5273b', id: '447164ec-8cb0-45fe-8c25-53b45bb2b37e', strong: 'a186044d-d79e-429f-9cfa-5e1410fa068a' }

const apiKey = process.env.DIDIT_SANDBOX_API_KEY
if (!apiKey) throw new Error('DIDIT_SANDBOX_API_KEY is not set: the sandbox application’s own Didit key')
if (apiKey === process.env.DIDIT_API_KEY) throw new Error('DIDIT_SANDBOX_API_KEY is a live key: the sandbox takes the sandbox application’s key, never a live one')
const scenario = process.argv[2] || 'approve'

const { PORT, VERIFIER_NAME, APP_ORIGINS, HOST_URL, FACE_CREDITS, ID_CREDITS, STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY, STRIPE_ID_PRICE } = process.env
if (STRIPE_SECRET_KEY?.includes('_live_')) throw new Error('STRIPE_SECRET_KEY is a live key: the sandbox takes a test-mode key only')
const config = readConfig({
  PORT,
  VERIFIER_NAME,
  APP_ORIGINS,
  HOST_URL,
  FACE_CREDITS,
  ID_CREDITS,
  STRIPE_SECRET_KEY,
  STRIPE_PUBLISHABLE_KEY,
  STRIPE_ID_PRICE,
  DIDIT_API_KEY: apiKey,
  DIDIT_FACE_WORKFLOW_ID: SANDBOX.face,
  DIDIT_ID_WORKFLOW_ID: SANDBOX.id,
  DIDIT_STRONG_WORKFLOW_ID: SANDBOX.strong,
  DATABASE_PATH: 'data/sandbox/verifier.sqlite',
})
const didit = (workflowId: string) => new DiditClient({ apiKey, workflowId, baseUrl: config.diditBaseUrl, scenario })
const verifier = await startVerifier(config, {
  faceCheck: didit(SANDBOX.face),
  idCheck: didit(SANDBOX.id),
  strongCheck: didit(SANDBOX.strong),
})
console.log(`verifier (Didit sandbox, scenario ${scenario}): ${verifier.url}`)
console.log(`face key ${verifier.keys.face}, ID key ${verifier.keys.id}, strong key ${verifier.keys.strong}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void verifier.close().then(() => process.exit(0))
  })
}
