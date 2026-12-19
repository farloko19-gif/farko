/* A stage that must not lose the budget race reserves its requests when it is fired, not when it
   runs. This reads the shipped budget code out of parts/01.js and checks the three properties the
   corporate stage depends on: a reservation is subtracted from what other sources can see, an
   unreserved call cannot spend into it, and a reserved call can. */
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const src = fs.readFileSync(path.join(here, '..', 'parts', '01.js'), 'utf8');
/* from the counter itself to the end of the subrequest block: everything the reservation needs,
   and nothing that pulls in the rest of the worker */
const a = src.indexOf('let SUBS_REQ = 0;');
const b = src.indexOf('/* == subrequests:end == */');
if (a < 0 || b < 0) { console.error('FAIL: the subrequest block is not where it was'); process.exit(1); }
const body = src.slice(a, b);

let calls = 0;
const fakeFetch = async () => { calls += 1; return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };

function fresh() {
  calls = 0;
  return new Function('fetch', 'UA', body + '\nreturn { timed, subsLeft, reserveSubs, releaseSubs, reservationLeft, releaseReservation, subrequestsReserved, subrequestsUsed, SUBS_BUDGET, budgetWasHit, isBudgetError, BUDGET_NOTE, BUDGET_NOTE_RESERVED };')(fakeFetch, 'FARKO/1.0 (test)');
}

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

/* A: a reservation is taken out of what everyone else can see */
let api = fresh();
check('the report starts with its whole budget', api.subsLeft() === api.SUBS_BUDGET, api.subsLeft());
const granted = api.reserveSubs(5);
check('five requests can be reserved at the start', granted.taken === 5 && api.reservationLeft(granted) === 5 && api.subrequestsReserved() === 5, { granted, reserved: api.subrequestsReserved() });
check('a reservation is subtracted from what other sources see', api.subsLeft() === api.SUBS_BUDGET - 5, api.subsLeft());
check('a reservation spends nothing by itself', api.subrequestsUsed() === 0 && calls === 0, { used: api.subrequestsUsed(), calls });

/* B: an unreserved source cannot spend into the reservation */
api = fresh();
api.reserveSubs(5);
for (let i = 0; i < api.SUBS_BUDGET - 5; i++) await api.timed('https://example.test/' + i);
check('other sources spend up to the unreserved line', api.subrequestsUsed() === api.SUBS_BUDGET - 5 && calls === api.SUBS_BUDGET - 5, { used: api.subrequestsUsed(), calls });
let err = null;
try { await api.timed('https://example.test/over'); } catch (e) { err = e; }
check('an unreserved call cannot spend into the reservation', Boolean(err) && api.isBudgetError(err), err && err.message);
check('that refusal names the reservation, not a spent ceiling', err && err.message === api.BUDGET_NOTE_RESERVED, err && err.message);
check('a reservation refusal does not claim the whole budget was hit', api.budgetWasHit() === false, api.budgetWasHit());
check('the reserved requests are still there', api.subsLeft() === 0 && api.subrequestsReserved() === 5, { left: api.subsLeft(), reserved: api.subrequestsReserved() });

/* C: the stage that reserved them can still spend them */
await api.timed('https://example.test/corp', {}, 9000, true);
check('a reserved call goes through', api.subrequestsUsed() === api.SUBS_BUDGET - 4, api.subrequestsUsed());
check('spending a reserved request gives that reservation back', api.subrequestsReserved() === 4, api.subrequestsReserved());

/* D: what is not spent goes back to the report */
api.releaseSubs(api.subrequestsReserved());
check('releasing returns the unspent reservation', api.subrequestsReserved() === 0 && api.subsLeft() === 4, { reserved: api.subrequestsReserved(), left: api.subsLeft() });
for (let i = 0; i < 4; i++) await api.timed('https://example.test/tail' + i);
check('the released requests are usable again', api.subrequestsUsed() === api.SUBS_BUDGET, api.subrequestsUsed());

/* E: the real ceiling is still the real ceiling, and still says so */
err = null;
try { await api.timed('https://example.test/past'); } catch (e) { err = e; }
check('past the whole budget the refusal is the ceiling', err && err.message === api.BUDGET_NOTE, err && err.message);
check('past the whole budget the report knows it', api.budgetWasHit() === true, api.budgetWasHit());

/* F: a reservation cannot exceed what is left, and releasing cannot go below zero */
api = fresh();
check('a reservation is capped by what is left', api.reserveSubs(1000).taken === api.SUBS_BUDGET && api.subsLeft() === 0, { granted: api.subrequestsReserved(), left: api.subsLeft() });
api.releaseSubs(1000);
check('releasing more than was reserved stops at zero', api.subrequestsReserved() === 0 && api.subsLeft() === api.SUBS_BUDGET, { reserved: api.subrequestsReserved(), left: api.subsLeft() });

/* G: the refusal is an error, never a status code: a source that was not asked must not be
   readable as one that answered and refused */
err = null;
api = fresh();
api.reserveSubs(api.SUBS_BUDGET);
try { await api.timed('https://example.test/never'); } catch (e) { err = e; }
check('the refusal carries no HTTP status', Boolean(err) && err.status === undefined, err && err.status);
check('the refusal is a BudgetReached error', Boolean(err) && err.name === 'BudgetReached', err && err.name);

console.log(failed ? '\nsubrequest-reservation: ' + failed + ' FAILED' : '\nsubrequest-reservation: passed');
process.exit(failed ? 1 : 0);
