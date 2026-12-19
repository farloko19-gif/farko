/* Evidence dependency: proves the grouping rule against the shipped code, not a copy of it.
   The functions are read out of the built worker, so a change to the worker that breaks the
   rule fails here. */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const worker = fs.readFileSync(path.join(root, 'public/_worker.js'), 'utf8');
const start = worker.indexOf('const EVIDENCE_STOP');
const end = worker.indexOf('async function gleifLookup');
if (start < 0 || end < 0) {
  console.error('FAIL: the evidence functions are not in the built worker');
  process.exit(1);
}
const src = worker.slice(start, end);
const mod = new Function(src + '\nreturn { evidenceSummary };')();
const { evidenceSummary } = mod;

function check(name, cond, detail) {
  if (!cond) { console.error('FAIL: ' + name + (detail ? ' — ' + detail : '')); process.exitCode = 1; }
  else console.log('ok: ' + name);
}

/* one story, republished by three outlets under different wording, must be one origin */
const syndicated = evidenceSummary([
  { title: 'Telecom Egypt reports 12% rise in annual profit', source: 'Reuters', url: 'https://news.google.com/rss/a1', date: '2026-12-01' },
  { title: 'Telecom Egypt annual profit rises 12 percent', source: 'Ahram Online', url: 'https://news.google.com/rss/a2', date: '2026-12-02' },
  { title: 'Telecom Egypt annual profit rises 12 percent', source: 'Daily News Egypt', url: 'https://news.google.com/rss/a3', date: '2026-12-02' },
]);
check('syndicated story collapses to fewer origins than items', syndicated.origins < syndicated.items,
  syndicated.items + ' items / ' + syndicated.origins + ' origins');
check('the syndicated group is counted once', syndicated.groups.some((g) => g.count === 3));

/* an aggregator host is never an origin */
const aggregator = evidenceSummary([
  { title: 'An item with no publisher named at all', source: 'Google News', url: 'https://news.google.com/rss/x1', date: '2026-12-03' },
]);
check('a bare aggregator link is not counted as an origin', aggregator.origins === 0 && aggregator.unattributed === 1,
  JSON.stringify({ origins: aggregator.origins, unattributed: aggregator.unattributed }));

/* different stories stay separate */
const distinct = evidenceSummary([
  { title: 'Fibre licensing rules change in January', source: 'Zawya', url: 'https://zawya.com/1', date: '2026-12-04' },
  { title: 'Quarterly dividend declared by the board', source: 'Enterprise', url: 'https://enterprise.press/2', date: '2026-12-05' },
]);
check('unrelated stories are not merged', distinct.origins === 2, JSON.stringify(distinct.groups.map((g) => g.origin)));

/* the publisher is preferred over the redirect host */
const publisher = evidenceSummary([
  { title: 'Same story told once', source: 'Reuters', url: 'https://news.google.com/rss/z', date: '2026-12-06' },
]);
check('origin comes from the publisher, not the redirect host', publisher.groups[0].origin === 'Reuters', publisher.groups[0].origin);

if (process.exitCode) console.error('\nevidence-dependency: FAILED');
else console.log('\nevidence-dependency: passed');
