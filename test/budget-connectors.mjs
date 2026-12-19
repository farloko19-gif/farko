/* The platform's subrequest ceiling throws from whichever fetch is in flight. This runs a real
   report through the built worker with that throw forced mid-run, then asserts what the named
   connectors say afterwards: a source that was never asked must never be printed as one that
   answered with a 429. */
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const workerPath = path.join(root, 'public/_worker.js');
if (!fs.existsSync(workerPath)) { console.error('FAIL: build the worker first (cat parts/*.js > public/_worker.js)'); process.exit(1); }

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

const NAMED = ['shodan-idb', 'rdap', 'techstack', 'github', 'hackertarget', 'icij-offshore'];

async function run(throwingAfter) {
  let n = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async (...a) => {
    n += 1;
    if (throwingAfter !== null && n > throwingAfter) throw new Error('Too many subrequests by single Worker invocation.');
    return real(...a);
  };
  try {
    const mod = await import(workerPath + '?v=' + Date.now());
    const r = await mod.default.fetch(new Request('https://x/api/report', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'telekom.com', phase: 'full' }),
    }), {}, { waitUntil() {} });
    const d = await r.json();
    return { status: r.status, report: d, fetches: n };
  } finally {
    globalThis.fetch = real;
  }
}

/* a run with no ceiling: the baseline these connectors reach on their own */
const base = await run(null);
check('the report answers without a forced ceiling', base.status === 200 && Array.isArray(base.report.connectors), base.status);

/* the ceiling lands in the middle of the connector list */
const cut = await run(14);
check('the report still answers when the ceiling is hit', cut.status === 200, cut.status);
const rows = (cut.report.connectors || []);
const named = rows.filter((c) => NAMED.indexOf(c.id) !== -1);
check('the named connectors are present in the report', named.length > 0, named.map((c) => c.id));

/* the rule: none of them may claim a provider status they never received */
const claiming429 = rows.filter((c) => c.status === 'rate-limited' && !c.http);
check('no source is rate-limited without an HTTP status to show for it', claiming429.length === 0, claiming429.map((c) => c.id));

const lying = rows.filter((c) => /answered HTTP 429/.test(String(c.note || c.line || '')));
check('no source claims "answered HTTP 429" after the ceiling was hit', lying.length === 0, lying.map((c) => c.id + ': ' + (c.note || c.line)));

/* and the ones that lost out say why, in the ceiling's own words */
const after = rows.filter((c) => c.status === 'not-asked-budget' || c.status === 'not-run');
check('sources that lost out say they were not asked', after.length > 0, after.map((c) => c.id + '=' + c.status));
const worded = after.every((c) => /subrequest|not asked|was not asked|budget|سقف الطلبات|ماتسألش|متسألش/i.test(String(c.note || c.line || c.status)));
check('each says the ceiling was the reason, not the provider', worded, after.map((c) => c.id + ': ' + String(c.note || c.line).slice(0, 80)));

/* ---- the other two surfaces that print a provider status ------------------------------- */

/* the Egypt registry table */
const eg = ((cut.report.registries || {}).egypt) || [];
const egLying = eg.filter((x) => /429/.test(String(x.note || '')) && x.status !== 'not-asked-budget');
check('the Egypt registry table prints no 429 for a source it never asked', egLying.length === 0, egLying.map((x) => x.id + ': ' + x.note));
const egBudget = eg.filter((x) => x.status === 'not-asked-budget');
check('an Egypt registry row that lost out says the ceiling was the reason', egBudget.every((x) => /سقف الطلبات/.test(String(x.note || ''))), egBudget.map((x) => x.note));

/* the registry block and the third-party APIs */
const reg = cut.report.registries || {};
const regRows = [reg.gleif, reg.sanctions].filter(Boolean);
check('the registry block never reports a rate limit without an HTTP status', regRows.every((g) => !(g.status === 'rate-limited' && !g.http)), regRows.map((g) => g.status + '/' + g.http));
const tp = (cut.report.thirdParty || []).filter((x) => /429/.test(String(x.reason || '')) && x.status !== 'not-asked-budget');
check('no third-party API row claims a 429 it was not given', tp.length === 0, tp.map((x) => x.id + ': ' + x.reason));

console.log(failed ? '\nbudget-connectors: ' + failed + ' FAILED' : '\nbudget-connectors: passed (' + rows.length + ' connectors, ceiling forced after ' + 14 + ' subrequests)');
process.exit(failed ? 1 : 0);
