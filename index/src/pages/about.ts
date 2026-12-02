// `/about`, twin `/about.json`: this index's address, the lists it reads by, and the credit for the
// names of places on these pages, GeoNames' (../places.ts). Drawn as what this index is, in three
// short paragraphs; links to its JSON, its two signed lists, what it remembers, its file for AI
// agents and its source;
// then, quietly, what it reads, its address, the key that signs what each profile shows and its
// lists, and the credit.

import type { Lists } from '../lists.ts'
import { icon } from './icons.ts'
import { html, type Page, SOURCE, urls } from './template.ts'

export type ListsShown = {
  hosts: string[]
  keys: Array<{ key: string; verifier: string; label: string; confidence: number; until?: string }>
}

/** `credit`: the credit for the names of places on these pages; null with no place file. */
export type About = { index: string; lists: ListsShown; credit: string | null }

/** The lists this index reads by, as `/` and `/about` give them: each host, and each key with its confidence. */
export function listsOf(lists: Lists): ListsShown {
  return {
    hosts: lists.hosts,
    keys: lists.keys.map((k) => ({ key: k.key, verifier: k.verifier, label: k.label, confidence: k.confidence, ...(k.until !== undefined && { until: new Date(k.until).toISOString() }) })),
  }
}

/** A link, in the About page's list: its icon, its words and a chevron. */
const linkHtml = (href: string, name: string, words: string) => html`<a class="li" href="${href}"><span class="ico">${icon(name)}</span><span class="grow"><b>${words}</b></span>${icon('caret-right')}</a>`

export const about: Page<About> = {
  name: 'about',
  data: async ({ lists, self, places }) => ({ index: self, lists: listsOf(lists), credit: places.credit }),
  title: () => 'Forest index: about',
  body(o, base) {
    return html`<h1>About this index</h1>
<div class="prose"><p>It reads every listing, review, report and connection on the hosts it lists, and ranks them with open rules. It runs no ads, and nobody can pay to be higher.</p>
<p>A profile counts once it's verified as one real person. Trust comes from the people someone is connected to; a review or a report counts only with a handshake, which shows the two dealt, and weighs its writer's voice. It hides nothing: what it doesn't count, it shows with why.</p>
<p>Anyone can run another index with its own lists and rules, starting from this code.</p></div>
<div class="box">${linkHtml(`${base}/index.json`, 'file-code', 'Everything as JSON')}${linkHtml(`${base}/v1/lists/reports`, 'file-code', 'Its reports list, signed')}${linkHtml(`${base}/v1/lists/trust`, 'file-code', 'Its trust list, signed')}${linkHtml(`${base}/v1/remembered`, 'file-code', 'What it remembers')}${linkHtml(urls(base).skill, 'sparkle', 'For AI: skill.md')}${linkHtml(SOURCE, 'github-logo', 'Source code')}</div>
<h2>What it reads</h2>
<div class="box"><div class="fact"><span class="s">Hosts, each read in full</span>${o.lists.hosts.length ? o.lists.hosts.map((h) => html`<code>${h}</code>`) : html`<span>None</span>`}</div>
<div class="fact"><span class="s">Verifier keys it counts</span>${o.lists.keys.length ? o.lists.keys.map((k) => html`<span>The ${k.label} of ${k.verifier}, confidence ${k.confidence}${k.until ? `, until ${k.until}` : ''}: <code>${k.key}</code></span>`) : html`<span>None yet, so no profile counts here yet.</span>`}</div>
<div class="fact"><span class="s">Its address</span><code>${o.index}</code><span class="xs">The address of this index's key, which signs what each profile shows and each root of its reports list and its trust list.</span></div>${
      o.credit ? html`\n<div class="fact"><span class="s">Names of places</span><span>${o.credit}</span></div>` : ''
    }</div>`
  },
  ld(o, base, url) {
    return {
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'AboutPage', '@id': url, url, name: 'About this index', mainEntity: { '@type': 'WebSite', url: urls(base).home, name: 'Forest index', identifier: o.index } }],
    }
  },
}
