/* Known-answer tests for the evidence scoring, read out of the shipped part by markers. */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('evidence-scoring');
if (!found) { console.error('FAIL: no part carries the evidence-scoring markers'); process.exit(1); }
const api = new Function(found.body + '\nreturn { scoreEvidence, scoreGroup, evidenceClass, evidenceRecency };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

const today = '2026-12-19';
const fresh = { origin: 'GLEIF', originUrl: 'https://search.gleif.org/#/record/X', originDate: today, count: 1 };

/* one fresh registry item is full weight, and the total is capped short of certainty */
let r = api.scoreEvidence([fresh], { today });
check('a registry item carries full class weight', r.groups[0].classWeight === 1.0, r.groups[0]);
check('a fresh item has a recency factor of 1', r.groups[0].recency === 1, r.groups[0].recency);
check('a single full-weight item is capped, not 1.0', r.claimSupport === 0.95 && r.capped === true, r);

/* two independent news items */
r = api.scoreEvidence([
  { origin: 'Reuters', originUrl: 'https://www.reuters.com/a', originDate: today, count: 1 },
  { origin: 'Ahram Online', originUrl: 'https://english.ahram.org.eg/b', originDate: today, count: 1 },
], { today });
check('two news items score 0.84, not 1.2', Math.abs(r.claimSupport - 0.84) < 0.0001, r.claimSupport);
check('the total states its formula', /1 - Π\(1 - group support\)/.test(r.formula), r.formula);

/* copies of one story add nothing */
const copies = api.scoreEvidence([{ origin: 'Reuters', originUrl: 'https://www.reuters.com/a', originDate: today, count: 4 }], { today });
const single = api.scoreEvidence([{ origin: 'Reuters', originUrl: 'https://www.reuters.com/a', originDate: today, count: 1 }], { today });
check('four copies score the same as one', copies.claimSupport === single.claimSupport, [copies.claimSupport, single.claimSupport]);
check('the copies are named as ignored', copies.copiesIgnored === 3, copies.copiesIgnored);

/* age decays by the stated half-life */
const aged = api.scoreEvidence([{ origin: 'Reuters', originUrl: 'https://www.reuters.com/a', originDate: '2025-06-27', count: 1 }], { today });
check('one half-life halves the weight', Math.abs(aged.groups[0].recency - 0.5) < 0.01, aged.groups[0].recency);
check('the age in days is stated', aged.groups[0].ageDays === 540, aged.groups[0].ageDays);

/* an unknown publisher is weak and says so */
const unknown = api.scoreEvidence([{ origin: 'someblog', originUrl: 'https://someblog.example/x', originDate: today, count: 1 }], { today });
check('an unknown publisher is the weakest class', unknown.groups[0].classWeight === 0.2, unknown.groups[0]);
check('the unknown class states its basis', /مش في أي فئة يعرفها البناء ده/.test(unknown.groups[0].classBasis), unknown.groups[0].classBasis);

/* the entity's own site is recognised by domain, and only then */
const own = api.scoreEvidence([{ origin: 'telekom.com', originUrl: 'https://telekom.com/press/x', originDate: today, count: 1 }], { today, entityDomain: 'telekom.com' });
check('the entity domain is recognised as its own site', own.groups[0].classId === 'official-site', own.groups[0]);

/* no items is a gap, never a zero */
const none = api.scoreEvidence([], { today });
check('no items gives no number, not zero', none.claimSupport === null, none.claimSupport);
check('no items says it is a gap in what was read', /مش نتيجة عن الادعاء/.test(none.note), none.note);

/* an unreadable date is held at half, and says so */
const nodate = api.scoreEvidence([{ origin: 'Reuters', originUrl: 'https://www.reuters.com/a', count: 1 }], { today });
check('an unreadable date is held at 0.5', nodate.groups[0].recency === 0.5, nodate.groups[0]);
check('the held value states why', /no readable date/.test(nodate.groups[0].recencyBasis), nodate.groups[0].recencyBasis);

console.log(failed ? '\nevidence-scoring: ' + failed + ' FAILED' : '\nevidence-scoring: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
