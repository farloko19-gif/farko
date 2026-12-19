#!/usr/bin/env node
/* Entity resolution acceptance test — section 2 of the FARKO spec.
 *
 * The case is named because it happened: on 2026-12-18 the query "Deutsche Telekom"
 * resolved to "Telekom Shop", a mobile-phone shop in Bochum, and the report printed
 * confidence "high" over it. The registry search meanwhile found DEUTSCHE TELEKOM AG,
 * so the resolution step and the registry step disagreed about what was being
 * investigated.
 *
 * EXPECTED OUTCOME once section 2 lands:
 *   query "Deutsche Telekom" with country DE
 *     -> resolved entity DEUTSCHE TELEKOM AG (or no resolution at all)
 *     -> never "Telekom Shop"
 *     -> the names sent to the registry search are the names of the resolved entity
 *
 * THIS TEST IS EXPECTED TO FAIL UNTIL SECTION 2 LANDS. It is not wired into any build
 * script on purpose: a failing suite that everyone ignores is worse than a named test
 * that fails alone. Run it directly:
 *
 *   node test/entity-resolution.mjs
 *
 * Exit 0 = the case passes. Exit 1 = the defect is back, and the message names it.
 */
import { readFileSync } from 'node:fs';

const worker = (await import(new URL('../public/_worker.js', import.meta.url).href + '?' + Date.now())).default;

const searched = [];
const origFetch = globalThis.fetch;
globalThis.fetch = (u, o) => { searched.push(String(u && u.url ? u.url : u)); return origFetch(u, o); };

const res = await worker.fetch(new Request('https://farko.test/api/report?fresh=1', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ q: 'Deutsche Telekom', country: 'DE' }),
}), {}, { waitUntil() {} });
const rep = await res.json();
globalThis.fetch = origFetch;

const entity = (rep.entity && rep.entity.name) || null;
const label = (rep.confidence && rep.confidence.label) || null;
const gleifNames = [...new Set(searched
  .filter((u) => u.includes('gleif.org'))
  .map((u) => { const m = /legalName(?:%5D|\])=([^&]+)/.exec(u); return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : null; })
  .filter(Boolean))];

const problems = [];
if (entity && /telekom shop/i.test(entity)) problems.push('resolved to "' + entity + '", the Bochum phone shop: the case that named this test');
if (entity && !/deutsche telekom/i.test(entity)) problems.push('resolved to "' + entity + '", which is not the queried company');
if (!entity) problems.push('no entity was resolved at all (acceptable only if the page says so plainly)');
if (label === 'high' && entity && !/deutsche telekom/i.test(entity)) problems.push('confidence says "' + label + '" over a record that is not the query');
/* A searched name agrees if it is the query itself or the resolved entity. Anything else is
   the disagreement this case exists to catch: the registry being asked about a record the
   resolution never chose. Legal form is ignored, so "Deutsche Telekom" agrees with
   "DEUTSCHE TELEKOM AG". */
const LEGAL = new Set(['ag', 'sa', 'sas', 'sarl', 'gmbh', 'ltd', 'limited', 'inc', 'llc', 'plc', 'bv', 'nv', 'spa', 'srl', 'ooo', 'pjsc', 'jsc', 'co', 'شركة', 'kg', 'ug']);
const core = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !LEGAL.has(w)).join(' ');
const agree = new Set([core('Deutsche Telekom'), core(entity)]);
const disagree = gleifNames.filter((n) => !agree.has(core(n)));
if (disagree.length) problems.push('the registry search used names the resolution did not produce: ' + disagree.map((n) => '"' + n + '"').join(', '));

console.log(JSON.stringify({ query: 'Deutsche Telekom', country: 'DE', entity, confidence: label, gleifNames }, null, 1));
if (problems.length) {
  console.error('FAIL — entity resolution, named case "Deutsche Telekom":');
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log('PASS — the named case resolves to the queried company and the registry searches agree with it.');
