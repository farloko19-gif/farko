#!/usr/bin/env node
/* The report must complete inside its own source budget.
 *
 * On 18 December a patch that added two optional sources took the live page from "works" to
 * "Nothing was returned: too many subrequests by single Worker invocation". The API alone
 * stayed under the ceiling; the page crossed it. This asserts the contract that was missing:
 * for a set of ordinary queries the report returns 200, stays at or under the internal
 * budget, and says what it did not run.
 */
const worker = (await import(new URL('../public/_worker.js', import.meta.url).href + '?' + Date.now())).default;

const cases = [['Deutsche Telekom', 'DE'], ['Stripe', ''], ['github.com', ''], ['Telekom Shop', '']];
let bad = 0;
for (const [q, country] of cases) {
  const r = await worker.fetch(new Request('https://farko.test/api/report?fresh=1', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q, country }),
  }), {}, { waitUntil() {} });
  const j = await r.json().catch(() => ({}));
  const b = (j.meta && j.meta.budget) || {};
  const problems = [];
  if (r.status !== 200) problems.push('HTTP ' + r.status + (j.message ? ': ' + String(j.message).slice(0, 80) : ''));
  if (!j.entity) problems.push('no entity in the response');
  if (b.limit == null) problems.push('the report does not state its budget');
  if (b.used != null && b.limit != null && b.used > b.limit) problems.push('used ' + b.used + ' of ' + b.limit + ' subrequests');
  console.log((problems.length ? '  FAIL ' : '  PASS ') + q + (country ? ' / ' + country : '') + ' — ' + (b.used != null ? b.used + ' of ' + b.limit + ' subrequests, ' + ((b.skipped || []).length) + ' stage(s) skipped' : 'no budget reported') + (problems.length ? ' :: ' + problems.join('; ') : ''));
  if (problems.length) bad++;
}
if (bad) { console.error('FAIL — ' + bad + ' case(s): the report does not complete inside its budget.'); process.exit(1); }
console.log('PASS — every case completed, inside budget, with its skips stated.');
