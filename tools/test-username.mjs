#!/usr/bin/env node
/* Self-test for the username module — the guard that should have existed first.
 *
 * The rule it enforces: an impossible handle must return approximately zero "found"
 * results. If a handle that cannot exist comes back as found anywhere, the found state
 * is not evidence of anything and the module must not ship.
 *
 * It runs the same batches twice: once with a real handle, once with a handle that
 * cannot exist, and compares the found sets. Exits non-zero if the impossible handle
 * finds anything, so a build can fail on it.
 *
 *   node tools/test-username.mjs                  # 72-site sample, both lists, local worker
 *   node tools/test-username.mjs --list maigret    # just that list
 *   node tools/test-username.mjs --full            # every site in the list
 *   node tools/test-username.mjs --live            # against the deployed site
 *
 * The 72-site sample always includes the sites that have caught real bugs — the echo
 * pages, the ones that print the name in their own denial sentence, the client-rendered
 * ones and the one whose profile header sits past 60 KB. A full sweep hammers 481 (or
 * 1,679) third-party sites twice over, so it is for a rule change, not for every run.
 */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const live = args.includes('--live');
const full = args.includes('--full');
const argOf = (name, dflt) => {
  const i = args.indexOf(name);
  return i > -1 ? args[i + 1] : dflt;
};
const BATCH = parseInt(argOf('--batch', '8'), 10) || 8;
const CONCURRENCY = parseInt(process.env.TEST_CONCURRENCY || '8', 10);
const REAL = argOf('--handle', 'torvalds');
const IMPOSSIBLE = 'zzqq7x9k2m';

const FOCUS = [
  'Wikipedia', 'GitHub', 'Twitch', 'CSSBattle', 'Spotify', 'Duolingo', 'YouNow', 'Kik',
  'kaskus', 'Hashnode', 'Needrom', 'Shelf', 'Codolio', 'Audiojungle', 'Keybase',
  'HackerNews', 'Bluesky', 'Twitter', 'Reddit', '7Cups', 'Patreon', 'SoundCloud',
];

const lists = argOf('--list', 'sherlock,maigret').split(',').map((s) => s.trim()).filter(Boolean);
const listFile = (l) => path.join('public', 'data', l + '.json');

function indicesFor(list, size) {
  const data = JSON.parse(fs.readFileSync(listFile(list), 'utf8'));
  const names = Object.keys(data.sites || {});
  if (full) return { names, queue: names.map((_, i) => i) };
  const focus = FOCUS.map((n) => names.findIndex((x) => x.toLowerCase() === n.toLowerCase())).filter((i) => i >= 0);
  const queue = [...new Set(focus)];
  for (let i = 0; i < names.length && queue.length < size; i++) if (!queue.includes(i)) queue.push(i);
  queue.sort((a, b) => a - b);
  return { names, queue };
}

function batches(queue) {
  const out = [];
  for (let i = 0; i < queue.length; i += BATCH) out.push({ from: queue[i], size: Math.min(BATCH, queue.length - i) });
  return out;
}

async function runLocal(handle, list, queue) {
  const body = fs.readFileSync(listFile(list), 'utf8');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    const url = typeof u === 'string' ? u : (u && u.url) || String(u);
    if (url.indexOf('/data/') !== -1 && url.indexOf('.json') !== -1) return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    return realFetch(u, o);
  };
  const mod = await import(path.resolve('public/_worker.js') + '?' + Date.now() + list);
  const handler = mod.default;
  const out = [];
  const work = batches(queue);
  const take = async () => {
    for (;;) {
      const job = work.shift();
      if (!job) return;
      const req = new Request('https://shadowmap-bod.pages.dev/api/username', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle, from: job.from, size: job.size, list }),
      });
      const d = await (await handler.fetch(req, {}, { waitUntil() {} })).json();
      if (d.error) throw new Error(handle + ' batch ' + job.from + ': ' + (d.message || d.error));
      out.push(...(d.sites || []));
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, take));
  return out;
}

async function runLive(handle, list, queue) {
  const out = [];
  const work = batches(queue);
  const take = async () => {
    for (;;) {
      const job = work.shift();
      if (!job) return;
      const res = await fetch('https://shadowmap-bod.pages.dev/api/username', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle, from: job.from, size: job.size, list }),
      });
      const d = await res.json();
      if (d.error) throw new Error(handle + ' batch ' + job.from + ': ' + (d.message || d.error));
      out.push(...(d.sites || []));
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, take));
  return out;
}

/* A control that only proves nothing is found cannot tell a correct module from a dead
   one: both return zero. So each list also names a site the real handle is known to exist
   on, and the run fails if that row is not FOUND. If the module ever goes silent, this
   catches it the same night. */
const POSITIVE = { sherlock: 'GitHub', maigret: 'LeetCode CN' };

const summarise = (rows) => ({
  counts: rows.reduce((a, r) => ((a[r.state] = (a[r.state] || 0) + 1), a), {}),
  found: rows.filter((r) => r.state === 'found').map((r) => r.name).sort(),
});

const run = live ? runLive : runLocal;
let failed = 0;
console.log(live ? 'live site' : 'local worker', '· handle', REAL, 'vs', IMPOSSIBLE, '· batch', BATCH);

for (const list of lists) {
  const { queue } = indicesFor(list, full ? 0 : 72);
  const [realRows, fakeRows] = await Promise.all([run(REAL, list, queue), run(IMPOSSIBLE, list, queue)]);
  const real = summarise(realRows);
  const fake = summarise(fakeRows);
  console.log('\n[' + list + '] ' + queue.length + ' sites');
  console.log('  ' + REAL.padEnd(12), JSON.stringify(real.counts));
  console.log('  found:', real.found.join(', ') || '(none)');
  console.log('  ' + IMPOSSIBLE.padEnd(12), JSON.stringify(fake.counts));
  if (fake.found.length) {
    failed++;
    console.log('  FAIL — an impossible handle was found here: ' + fake.found.join(', '));
  } else {
    console.log('  PASS — the impossible handle found nothing');
  }

  const want = POSITIVE[list];
  if (want) {
    const row = realRows.find((r) => r.name === want);
    if (!row) {
      console.log('  positive control: ' + want + ' was not in this sample — skipped');
    } else if (row.state === 'found') {
      console.log('  PASS — positive control: ' + REAL + ' is FOUND on ' + want);
    } else {
      failed++;
      console.log('  FAIL — positive control: ' + REAL + ' came back "' + row.state + '" on ' + want + ', where the profile exists. the module is silent, not strict.');
    }
  }
}

if (failed) {
  console.log('\nFAILED: ' + failed + ' list(s) reported a handle that cannot exist.');
  process.exit(1);
}
console.log('\nPASS — a found result means the handle was on the page.');
