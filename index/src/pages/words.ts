// How the searcher's own amount and a place read on these pages, as the Forest app says them
// (foundationforest/app, src/show.ts), in English's number format, this page having no reader's own.
// A listing's price reads as the markets' `read` says it (common.ts, priceText).
//
//   an amount  in its currency, as a price filter's chip says it: €15, $12.50, MX$1,300; as written
//              when it is no number or its currency no code
//   a place    its size and the caption the places service gives its centre: Within 10 km of
//              Camden, London; Exact spot near Sol, Madrid; with no caption, Within 10 km, An exact
//              spot
//
// Pure functions: the pages draw with them, and the tests read them alone.

/**
 * An amount in its currency, as people write a price: $30, €12.50, MX$1,300, no decimals on a whole
 * amount; as written when the amount is no number or the currency no code, "30 coins".
 */
export function amountText(amount: unknown, currency: unknown): string {
  const n = Number(amount)
  if (typeof amount === 'string' && amount.trim() !== '' && Number.isFinite(n)) {
    try {
      return new Intl.NumberFormat('en', { style: 'currency', currency: String(currency), trailingZeroDisplay: 'stripIfInteger' }).format(n)
    } catch {
      // Not a currency code: as it was written.
    }
  }
  return `${String(amount)} ${String(currency)}`
}

/** A place in words: its size, then the caption places gave its centre, where it gave one. */
export function placeText(p: { radiusKm: number }, caption?: string | null): string {
  if (caption) return p.radiusKm === 0 ? `Exact spot near ${caption}` : `Within ${p.radiusKm} km of ${caption}`
  return p.radiusKm === 0 ? 'An exact spot' : `Within ${p.radiusKm} km`
}

/**
 * Which of places' names for a point names a circle there: the first, nearest first, whose own size
 * times 5 is at least the circle's, so a town names a wide circle and a colonia a small one; else the
 * nearest. None when places gave none.
 */
export function captionOf(answers: Array<{ caption: string; radiusKm: number }>, radiusKm: number): string | null {
  return (answers.find((a) => a.radiusKm * 5 >= radiusKm) ?? answers[0])?.caption ?? null
}
