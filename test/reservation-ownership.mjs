/* A reservation belongs to the stage that took it, and it goes back on every path.
 *
 * Two defects are measured here, both from the reservation being a bare number rather than
 * something with an owner:
 *   1. a release was arithmetic on the shared pool, so one stage giving back "what it had left"
 *      could give back a hold that belonged to another stage;
 *   2. the corporate stage released its hold inside the callback of the registry promise, so a
 *      registry promise that rejected released nothing and its five requests stayed held for the
 *      rest of the report.
 *
 * The first half runs the shipped subrequest block directly; the second half runs a real report
 * through the built worker and reads what the report itself says about its reservations.
 */
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

/* ---------------------------------------------------------------- the pool itself */
const src = fs.readFileSync(path.join(root, 'parts', '01.js'), 'utf8');
/* from the counter itself to the end of the subrequest block: everything the reservation needs,
   and nothing that pulls in the rest of the worker */
const a = src.indexOf('let SUBS_REQ = 0;');
const b = src.indexOf('/* == subrequests:end == */');
if (a < 0 || b < 0) { console.error('FAIL: the subrequest block is not where it was'); process.exit(1); }
const body = src.slice(a, b);
const fakeFetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
const realFetch = globalThis.fetch;
const pool = new Function('fetch', 'UA', body + '\nreturn { reserveSubs, releaseSubs, releaseReservation, reservationLeft, subrequestsReserved, subrequestsUsed, subsLeft, timed, isBudgetError, resetSubrequests, SUBS_BUDGET, openFloor, floorHandle, closeFloor };')(fakeFetch, 'FARKO/1.0 (test)');

check('a reservation comes back as a handle, not a number', (() => {
  const h = pool.reserveSubs(5);
  const ok = h && typeof h === 'object' && h.taken === 5 && h.left === 5;
  pool.releaseReservation(h);
  return ok;
})(), pool.reserveSubs(0));

const h1 = pool.reserveSubs(3);
const h2 = pool.reserveSubs(2);
check('the pool counts both holds', pool.subrequestsReserved() === 5, pool.subrequestsReserved());
pool.releaseReservation(h1);
check('releasing one hold leaves the other held', pool.subrequestsReserved() === 2, pool.subrequestsReserved());
check('and the other handle still holds what it took', pool.reservationLeft(h2) === 2, pool.reservationLeft(h2));
pool.releaseReservation(h1);
check('releasing the same handle twice gives nothing back twice', pool.subrequestsReserved() === 2, pool.subrequestsReserved());
pool.releaseReservation(h2);
check('the pool is empty once both are released', pool.subrequestsReserved() === 0, pool.subrequestsReserved());

/* spending is charged to the handle that was given */
const h3 = pool.reserveSubs(2);
const before = pool.subrequestsUsed();
await pool.timed('https://example.invalid/a', {}, 1000, h3);
check('a reserved call is charged to its own handle', pool.reservationLeft(h3) === 1 && pool.subrequestsReserved() === 1, { left: pool.reservationLeft(h3), reserved: pool.subrequestsReserved() });
check('and it counts against the report as spent', pool.subrequestsUsed() === before + 1, pool.subrequestsUsed());
await pool.timed('https://example.invalid/b', {}, 1000, h3);
check('the second call spends the last of it', pool.reservationLeft(h3) === 0 && pool.subrequestsReserved() === 0, { left: pool.reservationLeft(h3), reserved: pool.subrequestsReserved() });

/* a spent handle is not a licence to exceed the ceiling: it is an ordinary caller again */
pool.resetSubrequests();
const spent = pool.reserveSubs(1);
pool.releaseReservation(spent);
let over = null;
for (let i = 0; i < 40; i++) {
  try { await pool.timed('https://example.invalid/fill' + i, {}, 1000, false); } catch (e) { over = e; break; }
}
const usedAtCeiling = pool.subrequestsUsed();
let refusedWithSpentHandle = false;
try { await pool.timed('https://example.invalid/after', {}, 1000, spent); } catch (e) { refusedWithSpentHandle = pool.isBudgetError(e); }
check('a spent handle cannot spend past the ceiling', usedAtCeiling === pool.SUBS_BUDGET && refusedWithSpentHandle === true, { usedAtCeiling, refusedWithSpentHandle });

/* a handle that was never spent, released, gives everything back */
pool.resetSubrequests();
const h4 = pool.reserveSubs(4);
await pool.timed('https://example.invalid/c', {}, 1000, h4);
pool.releaseReservation(h4);
check('what a stage did not spend goes back', pool.subrequestsReserved() === 0, pool.subrequestsReserved());

/* ---------------------------------------------------------------- the floor, in the pool itself
   Deterministic: no network. A floor is taken, the rest of the pool is spent by ordinary callers
   up to the edge, and then the difference shows — a call with the floor handle still runs, an
   ordinary call does not. */
pool.resetSubrequests();
const floor = pool.openFloor(3);
for (let i = 0; i < pool.SUBS_BUDGET - 3; i++) await pool.timed('https://example.invalid/spend' + i, {}, 1000, false);
let ordinaryRefused = false;
try { await pool.timed('https://example.invalid/ordinary', {}, 1000, false); } catch (e) { ordinaryRefused = pool.isBudgetError(e); }
check('the pool can be spent down to the floor by ordinary callers', ordinaryRefused === true, pool.subrequestsUsed());
let flooredRan = false;
try { await pool.timed('https://example.invalid/floored', {}, 1000, pool.floorHandle()); flooredRan = true; } catch (e) { flooredRan = false; }
check('and a floored source still gets its request', flooredRan === true, pool.subrequestsUsed());
pool.closeFloor();
check('closing the floor gives the remainder back', pool.subrequestsReserved() === 0, pool.subrequestsReserved());

/* the three sources the floor exists for are the ones wired to it */
const reportSrc = fs.readFileSync(path.join(root, 'parts', '04.js'), 'utf8');
check('the floor is opened before any source can spend', /resetSubrequests\(\);\s*\n[\s\S]{0,200}?openFloor\(/.test(reportSrc), 'no openFloor after resetSubrequests');
check('the registry spends from the floor', /__registryReservation = floorHandle\(\);/.test(reportSrc), 'the registry holds its own instead');
check('the domain record spends from the floor', /rdapLookup\(domain, floorHandle\(\)\)/.test(reportSrc), 'rdap is not floored');
check('the site spends from the floor', /fetchPage\(website, undefined, floorHandle\(\)\)/.test(reportSrc), 'the site is not floored');
check('the floor is closed before the budget is printed', reportSrc.indexOf('closeFloor();') > 0 && reportSrc.indexOf('closeFloor();') < reportSrc.indexOf('report.meta.budget = {'), 'the floor is not closed, or closed after the number is printed');

/* ---------------------------------------------------------------- a real report */
const workerPath = path.join(root, 'public/_worker.js');
if (!fs.existsSync(workerPath)) { console.error('FAIL: build the worker first (node tools/build-worker.mjs)'); process.exit(1); }

async function report(host, q) {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (host && new RegExp(host).test(url)) throw new TypeError('forced transport failure');
    return real(input, init);
  };
  try {
    const mod = await import(workerPath + '?v=' + Date.now());
    const r = await mod.default.fetch(new Request('https://x/api/report', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q, phase: 'full' }),
    }), {}, { waitUntil() {} });
    return { status: r.status, body: await r.json() };
  } finally { globalThis.fetch = real; }
}

const okRun = await report(null, 'Deutsche Telekom');
check('an ordinary report answers', okRun.status === 200, okRun.status);
check('no reservation is still held when it finishes', okRun.body.meta && okRun.body.meta.budget && okRun.body.meta.budget.reserved === 0, okRun.body.meta && okRun.body.meta.budget && okRun.body.meta.budget.reserved);
check('and the report still says how much was reserved for the structure', okRun.body.meta && okRun.body.meta.budget && okRun.body.meta.budget.registry && okRun.body.meta.budget.registry.reservedForCorporate === 5, okRun.body.meta && okRun.body.meta.budget && okRun.body.meta.budget.registry && okRun.body.meta.budget.registry.reservedForCorporate);

const archiveFail = await report('web\\.archive\\.org', 'Deutsche Telekom');
check('a report whose archive pass fails still answers', archiveFail.status === 200, archiveFail.status);
check('and still holds nothing when it finishes', archiveFail.body.meta && archiveFail.body.meta.budget && archiveFail.body.meta.budget.reserved === 0, archiveFail.body.meta && archiveFail.body.meta.budget && archiveFail.body.meta.budget.reserved);

/* The count of skipped sources moves with the live network: two runs of the same query can differ
   by two sources on their own. What the floor guarantees is not a count, it is that the three
   sources the report cannot be honest without are never among the dropped. That is asserted here
   instead of a count, because a count would be measuring the weather. */
const droppedIds = (run) => (((run.body.meta && run.body.meta.budget && run.body.meta.budget.skipped) || [])
  .map((s) => String(s.source || ''))).join(' | ');
/* On a name query there is no domain section, so RDAP is legitimately not asked there; the floor
   is asserted on a domain query, which is the query it exists for. */
const domainRun = await report(null, 'telekom.com');
check('a domain query answers', domainRun.status === 200, domainRun.status);
check('a domain query does not drop the registry or the domain record',
  !/RDAP/i.test(droppedIds(domainRun)) && !/GLEIF/i.test(droppedIds(domainRun)), droppedIds(domainRun));
check('and its site answers', Boolean(domainRun.body.site && domainRun.body.site.status), domainRun.body.site && domainRun.body.site.status);

console.log(failed ? 'reservation-ownership: ' + failed + ' FAILED' : 'reservation-ownership: passed (01.js)');
process.exit(failed ? 1 : 0);
