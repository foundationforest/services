// The words the searcher's own amount and a place read in on these pages, as the Forest app says
// them, and how places' names for a point pick the one for a circle. A listing's prices read as the
// markets' read says them (pages.test.ts).

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { amountText, captionOf, placeText } from '../src/pages/words.ts'

test('an amount in its currency, in English number format, no decimals on a whole amount; as written when it is no code', () => {
  assert.equal(amountText('15', 'EUR'), '€15')
  assert.equal(amountText('12.5', 'USD'), '$12.50')
  assert.equal(amountText('1300', 'MXN'), 'MX$1,300')
  assert.equal(amountText('20', 'GBP'), '£20')
  assert.equal(amountText('30', 'coins'), '30 coins')
  assert.equal(amountText('a lot', 'EUR'), 'a lot EUR')
})

test('a place: its size and the caption places gives its centre, or its size alone', () => {
  assert.equal(placeText({ radiusKm: 10 }, 'Camden, London'), 'Within 10 km of Camden, London')
  assert.equal(placeText({ radiusKm: 0 }, 'Sol, Madrid'), 'Exact spot near Sol, Madrid')
  assert.equal(placeText({ radiusKm: 10 }, null), 'Within 10 km')
  assert.equal(placeText({ radiusKm: 0 }), 'An exact spot')
})

test("of places' names for a point, nearest first, the first whose size times 5 reaches the circle's, else the nearest", () => {
  const answers = [
    { caption: 'Del Valle, San Pedro Garza García', radiusKm: 1 },
    { caption: 'San Pedro Garza García, Nuevo León', radiusKm: 3 },
    { caption: 'Monterrey, Nuevo León', radiusKm: 10 },
  ]
  assert.equal(captionOf(answers, 0), 'Del Valle, San Pedro Garza García')
  assert.equal(captionOf(answers, 5), 'Del Valle, San Pedro Garza García')
  assert.equal(captionOf(answers, 6), 'San Pedro Garza García, Nuevo León')
  assert.equal(captionOf(answers, 50), 'Monterrey, Nuevo León')
  assert.equal(captionOf(answers, 51), 'Del Valle, San Pedro Garza García')
  assert.equal(captionOf([], 5), null)
})
