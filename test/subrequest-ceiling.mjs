/* The platform's subrequest ceiling throws from whichever fetch is in flight, and that is how a
   healthy registry came back as "could not be reached" on the live build. These checks exercise
   the real throw, not a stubbed answer. */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('subrequests');
if (!found) { console.error('FAIL: no part carries the subrequests markers'); process.exit(1); }

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

/* the part reads and writes module-level counters, so build it with those in scope; the User-Agent
   constant lives outside the block and every request now carries it, so it has to be here too */
const api = new Function(`
  const UA = 'FARKO/1.0 (test)';
  let SUBS_REQ = 0;
  let SUBS_BUDGET = 30;
  /* the reservation counter the block reads; a test of the ceiling itself reserves nothing */
  let SUBS_RESERVED = 0;
  ${found.body}
  return { timed, get state() { return { SUBS_REQ, SUBS_BUDGET }; }, setReq(n) { SUBS_REQ = n; } };
`)();

/* a real platform throw is converted into the budget answer instead of killing the request */
let calls = 0;
globalThis.fetch = async () => { calls += 1; throw new Error('Too many subrequests by single Worker invocation. To configure this limit, refer to https://developers.cloudflare.com/workers/wrangler/configuration/#limits'); };
let thrownBudget = null;
try { await api.timed('https://api.gleif.org/api/v1/lei-records', {}, 1000); } catch (e) { thrownBudget = e; }
check('a spent budget throws instead of returning a response', thrownBudget && thrownBudget.name === 'BudgetReached', thrownBudget && thrownBudget.name);
check('the budget error carries the sentence and no status', /سقف الطلبات/.test(thrownBudget.message) && thrownBudget.status === undefined, thrownBudget.message);
check('the counter is taken to its limit so nothing else asks the network', api.state.SUBS_REQ === api.state.SUBS_BUDGET, api.state);
calls = 0;
let second = null;
try { await api.timed('https://api.gleif.org/api/v1/lei-records', {}, 1000); } catch (e) { second = e; }
check('after the ceiling is reached no further fetch is made', calls === 0 && second && second.name === 'BudgetReached', calls);

/* an ordinary network error still throws: only the ceiling is swallowed */
api.setReq(0);
globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
let threw = null;
try { await api.timed('https://example.test/x', {}, 1000); } catch (e) { threw = e; }
check('an ordinary network failure is not disguised as a budget answer', threw && /fetch failed/.test(threw.message), threw && threw.message);

/* a normal answer passes straight through */
api.setReq(0);
globalThis.fetch = async () => new Response('{"ok":true}', { status: 200 });
const normal = await api.timed('https://example.test/x', {}, 1000);
check('a normal answer passes through untouched', normal.status === 200, normal.status);

console.log(failed ? '\nsubrequest-ceiling: ' + failed + ' FAILED' : '\nsubrequest-ceiling: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
