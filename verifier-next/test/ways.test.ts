// ways.json, the strong way's one list, and the strong recipe's graph made from it: the countries and
// the government steps the task names, each once; the graph `npm run strong-graph` prints allows the
// document's photo and the government step in exactly those countries, with no photo fallback and any
// failure a decline.
//
//   npm test

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { WAYS, readWays, stepsOf, strongGraph, type Way } from '../src/ways.ts'

const file = JSON.parse(readFileSync(new URL('../ways.json', import.meta.url), 'utf8'))

test('ways.json: each country with a strong way, by its ISO alpha-3 code, and its government step as Didit names it', () => {
  assert.deepEqual(WAYS, file)
  assert.deepEqual(
    Object.fromEntries(Object.entries(WAYS).map(([country, way]) => [country, stepsOf(way)])),
    {
      // Registers Didit asks.
      ARG: ['arg_renaper'],
      BRA: ['bra_unico_idcloud'],
      NGA: ['nga_national_id'],
      PAN: ['pan_cedula_sib'],
      ZAF: ['zaf_africa_national_id'],
      // Wallets the person signs in with.
      BEL: ['smart_id'],
      CZE: ['bankid_cz'],
      DEU: ['personalausweis'],
      DNK: ['mitid'],
      EST: ['smart_id', 'mobile_id'],
      FIN: ['ftn'],
      LTU: ['smart_id', 'mobile_id'],
      LVA: ['smart_id'],
      NLD: ['idin'],
      NOR: ['bankid_no'],
      SWE: ['bankid_se'],
    },
  )
  // South Africa's register, once a payment; no other country is limited.
  assert.deepEqual(Object.entries(WAYS).filter(([, way]) => way.tries !== undefined), [['ZAF', { register: 'zaf_africa_national_id', tries: 1 }]])
})

test('ways.json is checked as it is read: anything but countries with a register or wallets stops the verifier', () => {
  for (const bad of [
    [],
    null,
    { arg: { register: 'arg_renaper' } },
    { ARGE: { register: 'arg_renaper' } },
    { ARG: {} },
    { ARG: { register: 'arg_renaper', wallets: ['mitid'] } },
    { ARG: { register: 'ARG RENAPER' } },
    { ARG: { register: 'arg_renaper', more: 1 } },
    { DNK: { wallets: [] } },
    { DNK: { wallets: 'mitid' } },
    { ZAF: { register: 'zaf_africa_national_id', tries: 0 } },
    { ZAF: { register: 'zaf_africa_national_id', tries: 1.5 } },
  ]) {
    assert.throws(() => readWays(bad), /ways\.json/, JSON.stringify(bad))
  }
  assert.deepEqual(readWays({ ARG: { register: 'arg_renaper', tries: 2 } }), { ARG: { register: 'arg_renaper', tries: 2 } })
})

test('the strong recipe’s graph: the document’s photo, then the government step, in exactly ways.json’s countries, each its own steps, no photo fallback, any failure a decline; what `npm run strong-graph` prints', () => {
  const graph = strongGraph(WAYS)
  const countries = Object.keys(WAYS).sort()
  const { document, government, liveness, face_match: faceMatch } = graph.nodes
  assert.equal(graph.start_node, 'document')
  assert.deepEqual([document.next, government.next, liveness.next, faceMatch.next], ['government', 'liveness', 'face_match', 'final_status'], 'in that order')
  assert.deepEqual(Object.keys(document.config.documents_allowed), countries, 'the photo step allowed in these countries only')
  assert.deepEqual(Object.keys(government.config.documents_allowed), countries)
  assert.deepEqual(Object.keys(government.config.methods), countries, 'the government step in the same countries')
  for (const country of countries) {
    const way: Way = WAYS[country]!
    const methods = government.config.methods[country]!
    assert.deepEqual(methods.document, { enabled: false }, `${country}: no photo fallback`)
    if ('register' in way) {
      assert.deepEqual([methods.id_lookup.enabled, methods.id_lookup.source, methods.wallet.enabled], [true, way.register, false], country)
      assert.deepEqual([methods.id_lookup.on_no_match, methods.id_lookup.on_partial_match, methods.id_lookup.on_provider_error], ['decline', 'decline', 'decline'], `${country}: any failure a decline`)
      assert.equal(methods.id_lookup.max_attempts, way.tries ?? 2)
    } else {
      assert.deepEqual([methods.wallet.enabled, methods.wallet.providers, methods.id_lookup.enabled], [true, way.wallets, false], country)
      assert.equal(methods.wallet.on_failure, 'decline', `${country}: any failure a decline`)
    }
  }
  // No age check: Forest is for people 18 and older, which the person says themselves, and the graph asks nothing of an age.
  assert.equal(/age/.test(JSON.stringify(graph).replace(/image|page/g, '')), false, 'no age setting, on any step')
  // The script prints exactly this graph.
  const script = fileURLToPath(new URL('../scripts/strong-graph.ts', import.meta.url))
  const printed = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', script], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(printed), graph)
})
