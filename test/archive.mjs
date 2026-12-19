/* The public archive: two free calls, and every way they can land. Known-answer test with a
   stubbed transport, read out of the shipped source. Most of these checks are about what the
   report must NOT say: a failed call never becomes "no archive", a first capture never becomes
   the day the site was created, and a call that ran out of budget is "not asked", not "empty". */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('archive');
if (!found) { console.error('FAIL: no part carries the archive markers'); process.exit(1); }

const cf = (key, label, value) => ({ key, label, value });
const isBudgetError = (e) => Boolean(e && e.budget === true);
const httpStatusWords = (n) => 'HTTP ' + n;

function makeTimed(behaviour, counter) {
  return async (url, opts, ms, reserved) => {
    /* the real timed() gives the reservation back as it spends it; the stub has to as well, or
       the check below measures the stub instead of the connector */
    /* the real timed() spends from the handle it was given, and from the pool with it */
    if (reserved && typeof reserved === 'object') {
      if (reserved.left > 0) { reserved.left -= 1; reservedHeld = Math.max(0, reservedHeld - 1); }
    } else if (reserved) reservedHeld = Math.max(0, reservedHeld - 1);
    const which = /wayback\/available/.test(url) ? 'avail' : 'cdx';
    const b = behaviour[which];
    if (!b) throw new Error('unexpected call ' + url);
    if (counter) counter.n += 1;
    if (typeof b === 'function') return b();
    if (b.budget) { const e = new Error('budget'); e.budget = true; throw e; }
    if (b.throws) throw new Error(b.throws);
    return { ok: b.status ? b.status < 400 : true, status: b.status || 200, json: async () => b.json };
  };
}
let reservedHeld = 0;
/* the shipped pool hands out a handle with an owner, so the stub does too */
const reserveSubs = (n) => { const g = Math.max(0, Math.min(n, 30 - reservedHeld)); reservedHeld += g; return { taken: g, left: g }; };
const releaseSubs = (n) => { reservedHeld = Math.max(0, reservedHeld - n); return reservedHeld; };
const reservationLeft = (h) => (h && typeof h === 'object' ? Math.max(0, h.left || 0) : 0);
const releaseReservation = (h) => {
  const back = reservationLeft(h);
  if (h && typeof h === 'object') h.left = 0;
  reservedHeld = Math.max(0, reservedHeld - back);
  return reservedHeld;
};
function load(behaviour, left) {
  const counter = { n: 0 };
  const subsLeft = typeof left === 'function' ? left : () => (typeof left === 'number' ? left : 10);
  const api = new Function('CONNECTORS', 'cf', 'timed', 'isBudgetError', 'httpStatusWords', 'subsLeft', 'reserveSubs', 'releaseSubs', 'reservationLeft', 'releaseReservation', 'SUBS_BUDGET', 'subrequestsUsed',
    found.body + '\nreturn { archiveSection, ARCHIVE_LIMITS, domainBasisField, connector: CONNECTORS[0] };')([], cf, makeTimed(behaviour, counter), isBudgetError, httpStatusWords, subsLeft, reserveSubs, releaseSubs, reservationLeft, releaseReservation, 30, () => 30);
  api.counter = counter;
  return api;
}

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

const OK_BOTH = {
  avail: { json: { archived_snapshots: { closest: { available: true, timestamp: '20261122205038', url: 'http://web.archive.org/web/20261122205038/https://www.jumia.com.eg/' } } } },
  cdx: { json: [['timestamp'], ['20121104133317']] },
};

/* 1. both calls land */
const api = load(OK_BOTH);
const answered = await api.connector.run('jumia.com.eg', {});
check('answered status when the archive has captures', answered.status === 'answered', answered.status);
check('the closest snapshot comes from the availability call', answered.data.lastDate === '2026-11-22', answered.data.lastDate);
check('the first capture comes from the index', answered.data.firstDate === '2012-11-04', answered.data.firstDate);
check('the snapshot link is carried', /web\.archive\.org\/web\/20261122205038/.test(answered.data.snapshotUrl || ''), answered.data.snapshotUrl);
check('two calls, no more', api.counter.n === 2, api.counter.n);
check('no duration on the connector result: the runner measures it, not the source', !('ms' in answered), Object.keys(answered));
const section = api.archiveSection(answered, 'jumia.com.eg');
check('section carries the first capture with its basis', section.firstCapture.status === 'found' && /مش تاريخ إنشاء الموقع/.test(section.firstCapture.reason), section.firstCapture);
check('section carries the closest snapshot', section.lastCapture.value === '2026-11-22', section.lastCapture);
check('section states its three limits', Array.isArray(section.limits) && section.limits.length === 3, section.limits);
check('section carries the basis of both dates', /فهرس CDX/.test(section.basis.value) && /واجهة التوفّر/.test(section.basis.value), section.basis);

/* 2. the archive answers, and the answer is "nothing" */
const empty = await load({ avail: { json: { archived_snapshots: {} } }, cdx: { json: [['timestamp']] } }).connector.run('example.com', {});
check('a determinate empty answer is answered-empty, not a failure', empty.status === 'answered-empty', empty.status);
check('and it says it is an answer, not a conflict', /ده رد، مش تعارض/.test(empty.note), empty.note);
const emptySection = api.archiveSection(empty, 'example.com');
check('empty section says there is no capture instead of leaving a blank', emptySection.firstCapture.status === 'not-found' && emptySection.firstCapture.value === 'مفيش حفظ في الفهرس', emptySection.firstCapture);

/* 3. the availability call failed: the index answer must survive */
const availDown = await load({ avail: { throws: 'boom' }, cdx: { json: [['timestamp'], ['20150101000000']] } }).connector.run('old.example', {});
check('a failed availability call still yields the first capture', availDown.status === 'answered' && availDown.data.firstDate === '2015-01-01', { s: availDown.status, d: availDown.data });
const availDownSection = api.archiveSection(availDown, 'old.example');
check('and the section marks the missing half unavailable rather than empty', availDownSection.lastCapture.status === 'unavailable', availDownSection.lastCapture);

/* 4. the index was not asked because the budget ran out mid-connector */
reservedHeld = 0;
const ranOut = await load({ avail: { budget: true }, cdx: { json: [['timestamp'], ['20121104133317']] } }).connector.run('jumia.com.eg', {});
check('the reservation is not left behind when the reserved call throws', reservedHeld === 0, reservedHeld);
check('a budget stop on the second call keeps the first answer', ranOut.status === 'answered' && ranOut.data.firstDate === '2012-11-04', { s: ranOut.status, d: ranOut.data });
check('and it says the recent-copy check was not asked, not that it was empty', ranOut.data.lastState === 'not-asked' && /ماتقريتش/.test(ranOut.data.lastNote || ''), ranOut.data.lastNote);
const ranOutSection = api.archiveSection(ranOut, 'jumia.com.eg');
check('the section shows the half it has and names the half it does not', ranOutSection.lastCapture.status === 'not-run-yet' && ranOutSection.firstCapture.status === 'found', ranOutSection.lastCapture);
reservedHeld = 0;
const zeroLeft = await load({ avail: OK_BOTH.avail, cdx: { json: [['timestamp'], ['20121104133317']] } }, () => 0).connector.run('jumia.com.eg', {});
check('the reserved call still runs when the general budget is gone', zeroLeft.data.lastState === 'found', zeroLeft.data.lastState);
check('and the reservation is spent, not left held', reservedHeld === 0, reservedHeld);

/* 5. no budget at all: the source was never asked */
let threw = null;
try { await load({ avail: OK_BOTH.avail, cdx: { budget: true } }).connector.run('jumia.com.eg', {}); } catch (e) { threw = e; }
check('a spent budget is rethrown so the runner reports "not asked"', isBudgetError(threw) === true, threw && threw.message);

/* 6. both calls failed */
const bothDown = await load({ avail: { throws: 'boom' }, cdx: { throws: 'boom' } }).connector.run('x.example', {});
check('both calls failing is refused, never answered-empty', bothDown.status === 'refused', bothDown.status);
check('and the note says it will not claim there is no copy', /مش هنقول إن مفيش نسخة/.test(bothDown.note), bothDown.note);

/* 7. a site the archive stopped keeping */
const stale = await load({
  avail: { json: { archived_snapshots: { closest: { available: true, timestamp: '20190601000000', url: 'http://web.archive.org/web/20190601000000/http://old.example/' } } } },
  cdx: { json: [['timestamp'], ['20150101000000']] },
}).connector.run('old.example', {});
const staleSection = api.archiveSection(stale, 'old.example');
check('a last capture older than 18 months produces a staleness line', Boolean(staleSection.staleness), staleSection.staleness);
check('and the staleness line does not claim the site closed', /مش دليل إن الموقع قفل/.test(staleSection.staleness.reason), staleSection.staleness);

/* 8. no domain in the query */
const noDomain = await load({}).connector.run('شركة النيل', {});
check('a query with no domain is not-applicable', noDomain.status === 'not-applicable', noDomain.status);

/* 9. a source that was not asked at all says so in the section */
const notAsked = api.archiveSection({ status: 'not-asked-budget', note: 'متسألش: وصلنا سقف الطلبات', ms: null }, 'x.com');
check('a source that was not asked says so, with the reason', notAsked.firstCapture.status === 'not-run-yet' && /سقف الطلبات/.test(notAsked.firstCapture.reason), notAsked.firstCapture);

/* 10. the panel says which domain it is about, and whether that domain is declared or guessed */
const typedField = api.domainBasisField ? api.domainBasisField('telekom.com', 'typed') : null;
check('a typed domain is named as the one the reader wrote', Boolean(typedField) && /انت كتبته/.test(typedField.reason), typedField);
const guessedField = api.domainBasisField ? api.domainBasisField('telekom.gr', 'guessed') : null;
check('a guessed domain says it is not declared, and says to confirm it', Boolean(guessedField) && /مش معلن/.test(guessedField.reason) && /اتأكد منه/.test(guessedField.reason), guessedField);
const declaredField = api.domainBasisField ? api.domainBasisField('telekom.com', 'declared') : null;
check('a declared domain is named as the declared one', Boolean(declaredField) && /المعلن/.test(declaredField.reason), declaredField);
const withDomain = api.archiveSection(answered, 'telekom.com', 'declared');
check('the section carries the domain row first', Boolean(withDomain.domain) && withDomain.domain.value === 'telekom.com', withDomain.domain);

/* 11. the post-resolution pass: one reserved call, and the other half says it was not asked */
const late = await load({ avail: OK_BOTH.avail, cdx: { json: [['timestamp'], ['20000511120000']] } });
const lateRes = await late.connector.run('telekom.com', { reserved: true, oneCall: true });
check('the pass makes exactly one call', late.counter.n === 1, late.counter.n);
check('and the call is the index, so first-seen is answered', lateRes.data.firstDate === '2000-05-11', lateRes.data.firstDate);
check('the recent-copy half says it was not asked, with the reason', lateRes.data.lastState === 'not-asked' && /الطلب المحجوز/.test(lateRes.data.lastNote || ''), lateRes.data.lastNote);
check('and the reason carries the ceiling, not just the word not asked', /الحد 30/.test(lateRes.data.lastNote || ''), lateRes.data.lastNote);

if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('archive: all checks passed');
