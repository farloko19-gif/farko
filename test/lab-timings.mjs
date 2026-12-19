/* The lab timings must be a measurement, not the clock's floor.
 *
 * On the live build every engine printed "1 µS": performance.now() in the Workers runtime counts
 * whole milliseconds, so a single call divided by a thousand was the resolution of the clock, not
 * the cost of the engine. This reads the shipped timing code and drives it with a clock that
 * behaves like the runtime's (whole milliseconds) and with one that never moves at all.
 */
import { blockFrom } from './parts-helper.mjs';

const found = blockFrom('lab');
if (!found) { console.error('FAIL: no part carries the lab markers'); process.exit(1); }
/* the engines the benchmarks call live in other parts; the test supplies stand-ins so what is
   measured here is the timing code and nothing else */
const engines = {
  buildAdjacency: () => ({}),
  pageRank: () => ({ values: {} }),
  betweennessCentrality: () => ({ values: {} }),
  louvain: () => ({ communities: {} }),
  modifiedZ: () => ({ anomalies: [] }),
  scoreEvidence: () => ({ claimSupport: 0 }),
  sequentialGain: () => ({ totalGain: 0 }),
};
const api = new Function(...Object.keys(engines), found.body + '\nreturn { labRun, labTimed, labClockResolution };')(...Object.values(engines));

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

const realPerformance = globalThis.performance;
/* a clock that counts whole milliseconds, like the Workers runtime: work is counted in units of
   1 µs, and the clock only ever shows the millisecond boundary */
function workersClock(unitsPerMs) {
  const state = { work: 0 };
  globalThis.performance = { now: () => Math.floor(state.work / unitsPerMs) };
  return state;
}
function restore() { globalThis.performance = realPerformance; }

/* A: a 1 ms clock and work too cheap to clear it inside the caps: the loop must stop at its
   ceiling, say it was capped, and print no number rather than a floor */
let state = workersClock(1000);
let r = api.labTimed('unit-cost', () => { state.work += 1; });
restore();
check('the loop stops at its hard iteration cap', r.iterations === 128, r.iterations);
check('it says the loop was capped', r.capped === true, r);
check('a capped loop prints no number', r.us === null && r.ms === null, r);
check('and says the result is under the clock', r.underClockResolution === true, r);
check('the run count travels with the row', r.iterations > 0, r.iterations);
check('the clock resolution is reported with the row', r.clockResolutionMs === 1, r.clockResolutionMs);
check('a floor is not printed as a result', !(r.us === 1 && r.iterations < 1000), r);

/* B: work that clears the clock on its first run: one run, and the number is that run */
state = workersClock(1);
r = api.labTimed('expensive', () => { state.work += 1; });
restore();
check('an engine that clears the clock needs one run', r.iterations === 1, r.iterations);
check('its number is the total divided by the runs', r.us != null && Math.abs(r.us - (r.totalMs * 1000) / r.iterations) < 0.1, r);
check('it is not marked capped', r.capped === false, r);

/* C: a clock that never moves while the work happens: the page says "under the clock", it does
   not print a number, and it says the loop was capped */
state = workersClock(1e12);
r = api.labTimed('under-the-clock', () => { state.work += 1; });
restore();
check('a clock that never moves yields no number', r.us === null && r.ms === null, r);
check('and says the result is under the clock', r.underClockResolution === true, r);
check('and says the loop was capped', r.capped === true, r);
check('after the loop grew to its ceiling', r.iterations >= 128, r.iterations);

/* D: the whole lab payload carries the count and the clock, and never a zero */
state = workersClock(1e12);
const payload = api.labRun();
restore();
check('every benchmark carries its run count', (payload.benchmarks || []).every((b) => typeof b.iterations === 'number'), payload.benchmarks.map((b) => b.iterations));
check('every benchmark carries the clock resolution', (payload.benchmarks || []).every((b) => typeof b.clockResolutionMs === 'number' && b.clockResolutionMs > 0), payload.benchmarks.map((b) => b.clockResolutionMs));
check('the payload states the clock, not only the unit', Boolean(payload.clock && payload.clock.resolutionMs > 0 && payload.clock.note), payload.clock);
check('the note says the number is an average of runs', /متوسط التشغيلات المكتوبة جنبه/.test(payload.note || ''), payload.note);
check('no benchmark prints a zero', (payload.benchmarks || []).every((b) => b.us === null || b.us > 0), payload.benchmarks.map((b) => b.us));
check('under a clock that never moves every benchmark says so rather than printing a floor', (payload.benchmarks || []).every((b) => b.us === null && b.underClockResolution === true), payload.benchmarks.map((b) => ({ us: b.us, under: b.underClockResolution })));
check('every benchmark says the loop was capped', (payload.benchmarks || []).every((b) => b.capped === true), payload.benchmarks.map((b) => b.capped));
check('the payload states its cost ceilings', Boolean(payload.budget && payload.budget.maxIterationsPerEngine > 0 && payload.budget.maxIterationsPerPage >= payload.budget.maxIterationsPerEngine && payload.budget.maxPageMs > 0), payload.budget);
check('the payload reports what the page spent', typeof payload.budget.usedIterations === 'number' && typeof payload.budget.usedMs === 'number', payload.budget);


/* E: the shipped page prints the unit, the run count and the clock */
const page = (await import('node:fs')).readFileSync(new URL('../public/v2/lab.js', import.meta.url), 'utf8');
check('the page prints the run count', /average of ' \+ fmtN\(x\.iterations\)/.test(page), page.includes('fmtN(x.iterations)'));
check('the page prints the clock', /clock that counts ' \+ clock/.test(page), page.includes('clock that counts'));
check('the page says "under the clock" instead of a number when there is none', /under ' \+ clock/.test(page), page.includes("under ' + clock"));
check('the page says when the loop was capped', /the loop was capped by the page budget/.test(page), page.includes('capped by the page budget'));

console.log(failed ? '\nlab-timings: ' + failed + ' FAILED' : '\nlab-timings: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
