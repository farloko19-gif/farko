/* Public scans of a domain: the defect this test exists for is a number that looked like a fact.
   "أقدم فحص مفهرس" used to be the oldest of whatever five results came back, which on a domain
   with more scans than that is simply wrong. Known-answer test with a stubbed transport. */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('scans');
if (!found) { console.error('FAIL: no part carries the scans markers'); process.exit(1); }

const cf = (key, label, value) => ({ key, label, value });
const httpStatusWords = (n) => 'HTTP ' + n;
/* domainBasisField lives in the archive part and has its own checks in test/archive.mjs; here it
   only has to exist, so this test measures the scans section and not the wording of that row */
const domainBasisField = (d, b) => (d ? { status: 'computed', value: d, reason: b || 'declared' } : null);

function load(behaviour) {
  const counter = { n: 0 };
  const timed = async (url) => {
    counter.n += 1;
    if (behaviour.throws) throw new Error(behaviour.throws);
    return { ok: behaviour.status ? behaviour.status < 400 : true, status: behaviour.status || 200, json: async () => behaviour.json };
  };
  const api = new Function('CONNECTORS', 'cf', 'timed', 'httpStatusWords', 'domainBasisField',
    found.body + '\nreturn { scansSection, SCAN_LIMITS, connector: CONNECTORS[0] };')([], cf, timed, httpStatusWords, domainBasisField);
  api.counter = counter;
  return api;
}

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

const scan = (day, ip) => ({ task: { time: day + 'T10:00:00.000Z', url: 'https://urlscan.io/result/' + day }, page: { ip } });

/* 1. more scans exist than the sample holds */
const many = load({ json: { total: 240, results: [scan('2026-12-18', '1.1.1.1'), scan('2024-05-02', '2.2.2.2'), scan('2021-03-09', '1.1.1.1')] } });
const manyRes = await many.connector.run('jumia.com.eg', {});
check('one call only', many.counter.n === 1, many.counter.n);
check('the sample is not called the oldest scan', manyRes.data.oldestIsTrue === false, manyRes.data.oldestIsTrue);
check('the date itself is the oldest of the sample', manyRes.data.oldest === '2021-03-09', manyRes.data.oldest);
const manyFact = (manyRes.facts || []).find((f) => /oldest/.test(f.key)) || {};
check('the printed label says sample, not domain', manyFact.label === 'أقدم فحص في العينة', manyFact.label);
check('the printed value carries the sample size and the total', /3 من 240/.test(String(manyFact.value)), manyFact.value);
const manySection = many.scansSection(manyRes, 'jumia.com.eg');
check('the section repeats the sample size and the total', /3 من 240/.test(manySection.oldest.reason) && /مش أقدم فحص للدومين/.test(manySection.oldest.reason), manySection.oldest.reason);
check('the section states the three limits', Array.isArray(manySection.limits) && manySection.limits.length === 3, manySection.limits);
check('the newest scan is the newest of the sample', manySection.newest.value === '2026-12-18', manySection.newest);
check('duplicate addresses are listed once', (manyRes.data.ips || []).length === 2, manyRes.data.ips);

/* 2. the sample covers every scan, so the oldest is the oldest */
const few = load({ json: { total: 2, results: [scan('2026-12-02', '3.3.3.3'), scan('2026-11-30', '3.3.3.3')] } });
const fewRes = await few.connector.run('small.example', {});
check('when the sample covers everything the oldest is the oldest', fewRes.data.oldestIsTrue === true, fewRes.data);
const fewFact = (fewRes.facts || []).find((f) => /oldest/.test(f.key)) || {};
check('and only then is it labelled as the indexed oldest', fewFact.label === 'أقدم فحص مفهرس', fewFact.label);
const fewSection = few.scansSection(fewRes, 'small.example');
check('the section says the sample covered every scan', /غطت كل الفحوصات/.test(fewSection.oldest.reason), fewSection.oldest.reason);

/* 3. no scans at all */
const none = load({ json: { total: 0, results: [] } });
const noneRes = await none.connector.run('quiet.example', {});
check('no scans is answered-empty, not a failure', noneRes.status === 'answered-empty', noneRes.status);
const noneSection = none.scansSection(noneRes, 'quiet.example');
check('the section says there is no indexed scan', noneSection.total.status === 'not-found' && noneSection.total.value === 'مفيش فحص عام مفهرس', noneSection.total);

/* 4. the source refused */
const refused = load({ status: 503, json: {} });
const refusedRes = await refused.connector.run('x.example', {});
check('a 503 is refused', refusedRes.status === 'refused', refusedRes.status);
const refusedSection = refused.scansSection(refusedRes, 'x.example');
check('the section says it could not be read, not that there are no scans', refusedSection.total.status === 'unavailable', refusedSection.total);

/* 5. no domain, and a source that was not asked */
const noDomain = await load({ json: {} }).connector.run('شركة النيل', {});
check('a query with no domain is not-applicable', noDomain.status === 'not-applicable', noDomain.status);
const notAsked = many.scansSection({ status: 'not-asked-budget', note: 'متسألش: وصلنا سقف الطلبات' }, 'x.com');
check('a source that was not asked says so, with the reason', notAsked.total.status === 'not-run-yet' && /سقف الطلبات/.test(notAsked.total.reason), notAsked.total);

if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('scans: all checks passed');
