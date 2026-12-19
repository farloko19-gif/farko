/* The GLEIF path must tell a rate limit apart from an unreachable registry, retry the same
   name after a pause, and still try the other names. Known-answer test with a stubbed
   transport, read out of the shipped source. */
import fs from 'node:fs';
import path from 'node:path';
import { blockFrom } from './parts-helper.mjs';
/* the part is found by its markers, not by a hard-coded file number */
const found = blockFrom('gleif');
if (!found) { console.error('FAIL: no part carries the gleif markers'); process.exit(1); }
const body = found.body.replace('gleifSleep(retry === 1 ? 500 : 1200)', 'gleifSleep(0)');
/* the name filter uses the worker's own similarity(); it lives in another part, so the test
   supplies an equivalent rather than pulling in the whole worker */
const similarity = (a, b) => {
  const A = String(a || '').toLowerCase(); const B = String(b || '').toLowerCase();
  if (!A || !B) return 0;
  return A === B ? 1 : (A.includes(B) || B.includes(A) ? 0.8 : 0.2);
};
/* subsLeft() lives in another part; the test supplies it so the budget path can be exercised.
   It is a variable because one check has to spend the budget between two attempts. */
let __left = 30;
const subsLeft = () => __left;
/* reservationLeft() lives with the pool in another part; the lookup holds a reservation of its own
   there, and the test supplies the reading of it so the budget path can be exercised */
const reservationLeft = (h) => (h && typeof h === 'object' ? Math.max(0, h.left || 0) : 0);
const api = new Function('similarity', 'subsLeft', 'reservationLeft', body + '\nreturn { gleifLookup, gleifOnce };')(similarity, subsLeft, reservationLeft);

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

const record = (name) => ({
  ok: true, status: 200, data: { data: [{ id: 'LEI-' + name.replace(/\W/g, ''), attributes: { entity: { legalName: { name }, legalAddress: { city: 'Bonn', country: 'DE' }, registeredAs: 'HRB 1234' }, registration: { status: 'ISSUED', initialRegistrationDate: '1995-01-01' } } }] },
});

function stub(sequence) {
  let i = 0;
  globalThis.__urls = [];
  globalThis.getJSON = async (url) => {
    const r = sequence[Math.min(i, sequence.length - 1)];
    i += 1;
    globalThis.__urls.push(url);
    if (typeof r === 'function') return r();
    if (r && r.throws) throw r.throws;
    return r;
  };
  globalThis.__calls = () => i;
}

/* A: one 429, then the same name answers */
stub([{ ok: false, status: 429, data: null }, record('DEUTSCHE TELEKOM AG')]);
let res = await api.gleifLookup('DEUTSCHE TELEKOM', ['DEUTSCHE TELEKOM AG'], 'DE');
check('a 429 is retried and the same name answers', res.status === 'ok' && res.items.length === 1, res.status);
check('the retry is recorded as a retry, not as a failure', res.attempts.some((a) => a.retry === 1 && a.status === 'ok'), res.attempts);
check('the run says the registry rate-limited a request before answering', res.limitedRequests === 1 && /حدّد 1 طلب/.test(res.note || ''), res.note);

/* B: the limit holds for every name asked */
stub([{ ok: false, status: 429, data: null }]);
res = await api.gleifLookup('ALPHA', ['ALPHA TWO'], 'DE');
check('a held rate limit is its own status', res.status === 'rate-limited', res.status);
check('a rate limit is not reported as an unreachable registry', !/could not be reached|did not answer/i.test(res.reason || ''), res.reason);
check('the reason names the limit and the HTTP status', /حدّد الطلبات في التشغيل ده/.test(res.reason) && /429/.test(res.reason), res.reason);
check('the reason says this is not a missing record', /مش كلام إن السجل مافيهوش سجل/.test(res.reason), res.reason);
check('every attempt is kept for the page', res.attempts.length >= 3, res.attempts.length);

/* C: a failure on one name does not stop the next name */
stub([{ ok: false, status: 500, data: null }, record('ALPHA TWO')]);
res = await api.gleifLookup('ALPHA', ['ALPHA TWO'], 'DE');
check('a failure on one name carries on to the next', res.status === 'ok' && res.items.length === 1, res);
check('the failed attempt is still recorded', res.attempts[0].status === 'failed' && res.attempts[0].http === 500, res.attempts[0]);

/* D: 503 is a "try again later", not a missing record */
stub([{ ok: false, status: 503, data: null }]);
res = await api.gleifLookup('ALPHA', [], 'DE');
check('503 is treated as a limit, not an absence', res.status === 'rate-limited', res.status);

/* E: an ok answer with no matching record stays "answered, no record" */
stub([{ ok: true, status: 200, data: { data: [] } }]);
res = await api.gleifLookup('ALPHA', [], 'DE');
check('an empty answer is ok with no record, not a failure', res.status === 'ok' && res.items.length === 0, res.status);

/* ---- the real fetch path: a request that throws, which the stubbed-answer tests could not see */

/* F: every attempt throws a TypeError, the way a broken fetch in the runtime does */
const typeError = { throws: Object.assign(new TypeError('fetch failed'), { name: 'TypeError' }) };
stub([typeError]);
res = await api.gleifLookup('SIEMENS', [], 'DE');
check('a thrown request is its own status, not "failed"', res.status === 'threw', res.status);
check('the throw is named with the runtime error', /TypeError: fetch failed/.test(res.reason || ''), res.reason);
check('a throw is not reported as a registry with no record', !/could not be reached for any name/.test(res.reason || ''), res.reason);
check('every attempt carries its own reason', res.attempts.every((a) => a.status === 'threw' && a.reason), res.attempts);
check('a throw is retried once with the encoded filter form', globalThis.__urls.some((u) => u.indexOf('filter%5Bentity.legalName%5D=') !== -1), globalThis.__urls);
check('the encoded retry is marked in the attempts', res.attempts.some((a) => a.retry === 1 && a.encoded === true), res.attempts);

/* G: the throw is a runtime quirk and the encoded form answers */
stub([typeError, record('SIEMENS AG')]);
res = await api.gleifLookup('SIEMENS', [], 'DE');
check('a throw followed by an answer is reported as an answer', res.status === 'ok' && res.items.length === 1, res.status);
check('the successful retry is the encoded form', /filter%5Bentity%2ElegalName%5D|filter%5Bentity.legalName%5D/.test(globalThis.__urls[1] || ''), globalThis.__urls[1]);

/* H: an abort is a timeout, not a throw and not an answer */
const abort = { throws: Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }) };
stub([abort]);
res = await api.gleifLookup('SIEMENS', [], 'DE');
check('an aborted request is reported as timed out', res.status === 'timed-out', res.status);
check('the timeout says how long it waited', /4000 مللي ثانية/.test(res.reason || ''), res.reason);

/* I: the request count is bounded, so one source cannot eat the invocation budget */
stub([typeError]);
res = await api.gleifLookup('A', ['B', 'C', 'D', 'E'], 'DE');
check('the lookup stops at its request ceiling', globalThis.__urls.length <= 4, globalThis.__urls.length);

/* the report's own budget answer is not the registry rate-limiting us, and is never retried */
stub([{ ok: false, status: 429, error: 'bad-json', data: null }]);
res = await api.gleifLookup('SIEMENS', ['SIEMENS AG'], 'DE');
check('a budget answer is reported as the source not being asked', res.status === 'not-run', res.status);
check('a budget answer says the ceiling was reached, not that the registry refused', /سقف طلباته/.test(res.reason || ''), res.reason);
check('a budget answer is not retried', globalThis.__urls.length === 1, globalThis.__urls.length);

/* A refusal followed by a budget stop is a refusal, not a source that was never asked. The second
   name is never sent, and the row must not report that as "the registry was not asked" while the
   attempts list carries the 429 it did send. */
__left = 30;
let asked = 0;
globalThis.getJSON = async () => { asked += 1; if (asked === 1) __left = 0; return { ok: false, status: 429, data: null }; };
res = await api.gleifLookup('Deutsche Telekom', ['Telekom'], 'DE');
check('a refusal survives a budget stop on the next name', res.status === 'rate-limited', res.status);
check('and the row says the next question did not run, not that the registry was never asked', /ماتعملش/.test(res.reason || ''), res.reason);
check('and the refusal itself is still in the attempts', (res.attempts || []).some((a) => a.http === 429), res.attempts);
check('and it was not printed as a source that was skipped', res.status !== 'not-run', res.status);
__left = 30;

console.log(failed ? '\ngleif-ratelimit: ' + failed + ' FAILED' : '\ngleif-ratelimit: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
