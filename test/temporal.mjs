/* Known-answer tests for the temporal engines, read out of the shipped part by markers. */
import { blockFrom } from './parts-helper.mjs';
const found = blockFrom('temporal');
if (!found) { console.error('FAIL: no part carries the temporal markers'); process.exit(1); }
const api = new Function(found.body + '\nreturn { temporalOrder, coincidence, temporalReport };')();

let failed = 0;
const check = (n, c, d) => { if (c) console.log('ok: ' + n); else { failed++; console.error('FAIL: ' + n + (d === undefined ? '' : ' — ' + JSON.stringify(d))); } };

const ev = [
  { label: 'registered', date: '1995-01-06' },
  { label: 'domain created', date: '1995-01-06' },
  { label: 'first filing', date: '1996-03-01' },
  { label: 'undated note', date: '' },
];

const order = api.temporalOrder(ev);
check('events are ordered by date', order.dated[0].label === 'registered' && order.dated[2].label === 'first filing', order.dated);
check('an undated event is left out, not guessed', order.undatedCount === 1 && order.undated.length === 1, order.undated);
check('the same day is not ordered', order.relations[0].relation === 'same-day' && /مفيش واحد بيتعرض على إنه الأول/.test(order.relations[0].note), order.relations[0]);
check('a gap is measured in days', order.relations[1].gapDays === 420, order.relations[1]);

const near = api.coincidence([
  { label: 'a', date: '2026-01-01' },
  { label: 'b', date: '2026-01-11' },
], { windowDays: 30 });
check('a pair inside the window is reported', near.pairs.length === 1 && near.pairs[0].gapDays === 10, near.pairs);
check('proximity never claims a cause', near.causalClaim === false && /مش دليل إن واحد سبب التاني/.test(near.note), near.note);

const far = api.coincidence([
  { label: 'a', date: '2020-01-01' },
  { label: 'b', date: '2021-01-01' },
], { windowDays: 30 });
check('a pair outside the window is not reported', far.pairs.length === 0 && /مفيش حدثين بتاريخ/.test(far.note), far.note);

const edge = api.coincidence([
  { label: 'a', date: '2026-01-01' },
  { label: 'b', date: '2026-01-31' },
], { windowDays: 30 });
check('the window boundary is inclusive', edge.pairs.length === 1 && edge.pairs[0].gapDays === 30, edge.pairs);

const empty = api.temporalReport([{ label: 'x', date: 'not a date' }]);
check('nothing dated means no timeline', empty.order.dated.length === 0 && /مفيش خط زمني بيترسم/.test(empty.note), empty.note);
check('an empty timeline has no span', empty.spanDays === null, empty.spanDays);

const rep = api.temporalReport(ev, { windowDays: 30 });
check('the report states the span in days', rep.spanDays === 420, rep.spanDays);
check('the report carries the no-cause sentence', /مابيقولش إيه سبب إيه/.test(rep.note), rep.note);
check('the algorithms are named with versions', rep.algorithm === 'temporal@1' && rep.order.algorithm === 'temporal-order@1' && rep.proximity.algorithm === 'temporal-proximity@1', [rep.algorithm, rep.order.algorithm, rep.proximity.algorithm]);

console.log(failed ? '\ntemporal: ' + failed + ' FAILED' : '\ntemporal: passed (' + found.file + ')');
process.exit(failed ? 1 : 0);
