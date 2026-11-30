// The words the searcher's own amount and a place read in on these pages, as the Forest app says
// them. A listing's prices read as the markets' read says them (pages.test.ts); which name a circle
// gets, places.test.ts.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { amountText, placeText } from '../src/pages/words.ts'

test('an amount in its currency, in English number format, no decimals on a whole amount; as written when it is no code', () => {
  assert.equal(amountText('15', 'EUR'), '€15')
  assert.equal(amountText('12.5', 'USD'), '$12.50')
  assert.equal(amountText('1300', 'MXN'), 'MX$1,300')
  assert.equal(amountText('20', 'GBP'), '£20')
  assert.equal(amountText('30', 'coins'), '30 coins')
  assert.equal(amountText('a lot', 'EUR'), 'a lot EUR')
})

test('a place: its size and the caption the place file gives its centre, or its size alone', () => {
  assert.equal(placeText({ radiusKm: 10 }, 'Camden, London'), 'Within 10 km of Camden, London')
  assert.equal(placeText({ radiusKm: 0 }, 'Sol, Madrid'), 'Exact spot near Sol, Madrid')
  assert.equal(placeText({ radiusKm: 10 }, null), 'Within 10 km')
  assert.equal(placeText({ radiusKm: 0 }), 'An exact spot')
})
