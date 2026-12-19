/* The corporate stage must not be able to lose the budget race.
 *
 * On the live build, 2 of 16 concurrent reports printed the corporate structure as "مؤجل"
 * while identity was correct. The cause was not the order of the two stages: the corporate
 * stage is chained on the registry, so it runs second. The cause was WHEN its allowance was
 * computed. It was `subsLeft() - 4`, evaluated at the moment the registry answered, and the
 * rest of the report keeps spending while the registry is in flight. A registry that answers
 * late (a 429, then a backoff, then a retry) therefore hands the corporate stage an allowance
 * of zero.
 *
 * These checks read the shipped source, because the defect is in an ordering decision that only
 * exists in that source: the allowance must be a reservation taken when the registry is fired,
 * and the corporate fetches must be allowed to spend it.
 */
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const report = fs.readFileSync(path.join(here, '..', 'parts', '04.js'), 'utf8');
const corporate = fs.readFileSync(path.join(here, '..', 'parts', '20.js'), 'utf8');

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

const fireAt = report.indexOf('__corpReservation = reserveSubs(5)');
const chainAt = report.indexOf('__corpEarly = __registryEarly');
const callAt = report.indexOf('corporateRelations(__lei || null, __lookup, __corpReservation');

check('the reservation is taken', fireAt > 0, fireAt);
check('it is taken before the corporate stage is chained', fireAt > 0 && chainAt > fireAt, { fireAt, chainAt });
check('it is taken in the same breath as the registry call, not later', fireAt > report.indexOf('__registryEarly = Promise.all('), fireAt);
check('the corporate stage is given the reserved number, not a fresh reading of the budget', callAt > 0, callAt);
check('the old live reading of the budget is gone', !/corporateRelations\(__lei \|\| null, __lookup, Math\.max\(0, subsLeft\(\) - 4\)/.test(report), 'subsLeft() - 4 is still the corporate allowance');
/* the stage gives back only what it reserved: releasing every reservation took the archive's with
   it, which starved the availability call on a full report */
check('what the stage does not spend goes back to the report',
  /\.finally\(\(\) => \{ releaseReservation\(__corpReservation\); \}\);/.test(report),
  'no release of its own reservation after the corporate stage');
check('and the release is scoped to what this stage held',
  /__corpReservation = reserveSubs\(5\);/.test(report) && /releaseReservation\(__corpReservation\)/.test(report), 'the release is not scoped');
/* the release hangs on the chain, not inside the callback: a registry promise that rejects never
   runs the callback, and a release written inside it would never run either */
check('the release runs even when the registry promise rejects',
  /\.then\(\(\[__g\]\) => \{[\s\S]{0,900}?\}\)\s*\/\*[\s\S]{0,900}?\*\/\s*\.finally\(\(\) => \{ releaseReservation\(__corpReservation\); \}\);/.test(report),
  'the release is inside the callback, so a rejection skips it');
check('it no longer gives away every reservation in the report', !/releaseSubs\(subrequestsReserved\(\)\)/.test(report), 'the blanket release is still there');
check('the report states how much was reserved for it', /reservedForCorporate: __corpReserve/.test(report), 'the budget does not report the reservation');

/* the corporate fetches must be able to spend the reservation: a reserved call is allowed up to
   the ceiling itself, an unreserved one is not */
const corpFetches = corporate.match(/timed\([^;]*?8000[^;]*?\)/g) || [];
/* the fourth argument is the reservation the call is charged to: the handle this stage was given,
   or `true` for a caller that has none to hand over. Both are a reserved call. */
check('every corporate fetch is marked reserved', corpFetches.length >= 2 && corpFetches.every((c) => /,\s*(true|reservation \|\| true|__res \|\| true)\)$/.test(c)), corpFetches);
const nameSearch = corporate.slice(corporate.indexOf('async function gleifFindLei'), corporate.indexOf('async function corporateRelations'));
check('the corporate name search is one of them', /await timed\(url,[\s\S]*?8000, reservation \|\| true\)/.test(nameSearch), 'the name search is not reserved');

/* and the machinery it depends on exists where it is claimed to be */
const budget = fs.readFileSync(path.join(here, '..', 'parts', '01.js'), 'utf8');
check('a reservation is subtracted from what other sources see', /function subsLeft\(\) \{ return SUBS_BUDGET - SUBS_REQ - SUBS_RESERVED; \}/.test(budget), 'subsLeft does not account for a reservation');
check('an unreserved call cannot spend into a reservation', /const ceiling = reserved \? SUBS_BUDGET : SUBS_BUDGET - SUBS_RESERVED;/.test(budget), 'timed does not enforce the reservation');
/* the spend is charged to the pool and to the handle that owns it, so a stage cannot spend past
   what it reserved and the report can say afterwards what each stage still holds */
check('a reserved call can', /if \(reserved\) \{\s*SUBS_RESERVED = Math\.max\(0, SUBS_RESERVED - 1\);\s*if \(owned\) reservation\.left = Math\.max\(0, reservationLeft\(reservation\) - 1\);/.test(budget), 'a reserved call does not give its reservation back as it spends');

console.log(failed ? '\ncorporate-reservation: ' + failed + ' FAILED' : '\ncorporate-reservation: passed');
process.exit(failed ? 1 : 0);
