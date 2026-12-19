#!/usr/bin/env node
/* Same input, same answer.
 *
 * On 18 December the live site gave, for the identical query "Deutsche Telekom" with DE and
 * the same build id, four cold runs: two "Telekom Shop / low" and two "DEUTSCHE TELEKOM AG /
 * high". A tool whose answer depends on which source happened to answer in time cannot be
 * trusted with either answer, and the reader has no way to tell which run they got.
 *
 * This runs one query three times cold and asserts the entity and the confidence are
 * identical every time, or that the report states plainly why the resolution is incomplete.
 *
 *   node tools/build-worker.mjs && node test/determinism.mjs
 */
const worker = (await import(new URL('../public/_worker.js', import.meta.url).href + '?' + Date.now())).default;

const Q = process.env.DET_Q || 'Deutsche Telekom';
const C = process.env.DET_C == null ? 'DE' : process.env.DET_C;
const RUNS = 3;

const seen = [];
for (let i = 0; i < RUNS; i++) {
  const r = await worker.fetch(new Request('https://farko.test/api/report?fresh=1', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q: Q, country: C }),
  }), {}, { waitUntil() {} });
  const j = await r.json().catch(() => ({}));
  seen.push({
    status: r.status,
    /* the build id goes in every line: the 18 December "nondeterminism" was two answers from
       two deployments, and without this field the output could not tell you that */
    build: (j.meta && j.meta.build) || null,
    entity: (j.entity && j.entity.name) || null,
    confidence: (j.confidence && j.confidence.label) || null,
    score: (j.confidence && j.confidence.score) || null,
    resolution: (j.resolution && j.resolution.status) || null,
    reason: (j.resolution && j.resolution.reason) || null,
    /* the number is a sum of weights and which of them earn depends on which sources answered,
       so it is allowed to differ between runs. what must not differ is the entity, and when the
       number does differ the report has to name the weights that did not land. */
    sum: j.confidence && Array.isArray(j.confidence.weights) ? j.confidence.weights.reduce((n, w) => n + (w.earned || 0), 0) : null,
    notEarned: (j.confidence && j.confidence.notEarned && j.confidence.notEarned.names) || [],
  });
  console.log('  run ' + (i + 1) + ': ' + JSON.stringify(seen[i]));
}

const key = (x) => JSON.stringify([x.entity, x.confidence, x.resolution]);
const builds = new Set(seen.map((x) => x.build));
const distinct = new Set(seen.map(key));
const scores = new Set(seen.map((x) => x.score));
const problems = [];
if (distinct.size > 1) problems.push('the same query produced ' + distinct.size + ' different answers across ' + RUNS + ' cold runs');
/* a score that moves is allowed only when the run says which weights did not land, and it must
   always equal the sum of the weights printed beside it */
for (const x of seen) {
  if (x.sum != null && x.score != null && x.sum !== x.score) problems.push('a run printed score ' + x.score + ' with a breakdown that sums to ' + x.sum);
}
if (scores.size > 1) {
  const unexplained = seen.filter((x) => !x.notEarned.length && x.score !== Math.max(...seen.map((y) => y.score)));
  if (unexplained.length) problems.push('the score moved between runs without the report naming a weight that did not land');
}
if (builds.size > 1) problems.push('the runs came from ' + builds.size + ' different builds (' + [...builds].join(', ') + '): that is a mixed measurement, not a nondeterministic engine');
for (const s of seen) {
  if (s.status !== 200) problems.push('a run returned HTTP ' + s.status);
  if (!s.entity && !s.resolution) problems.push('a run resolved nothing and did not say why');
  /* an incomplete resolution is allowed, but only as an explicit statement */
  if (s.resolution === 'incomplete' && !s.reason) problems.push('a run said the resolution was incomplete without naming the source that did not answer');
}
if (problems.length) {
  console.error('FAIL — determinism, "' + Q + '"' + (C ? ' / ' + C : '') + ':');
  for (const p of problems) console.error('  - ' + p);
  process.exit(1);
}
console.log('PASS — ' + RUNS + ' cold runs of "' + Q + '"' + (C ? ' / ' + C : '') + ' agree on the entity and the confidence label'
  + (scores.size > 1 ? ', the score moved only where the report names the weights that did not land (' + [...scores].join(', ') + ')' : ' and on the score')
  + ', and every score equals the sum of its own breakdown.');
