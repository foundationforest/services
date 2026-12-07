// Prints the strong recipe's graph, as Didit's workflow API takes it, made from ways.json alone
// (src/ways.ts): the document's photo step in the strong way's countries only, then the government
// step in the same countries, with no photo fallback and any failure a decline. It changes nothing at
// Didit: whoever sets the recipe pastes it there, and checks the recipe the verifier is pointed at
// against it.
//
//   npm run strong-graph

import { WAYS, strongGraph } from '../src/ways.ts'

console.log(JSON.stringify(strongGraph(WAYS), null, 2))
