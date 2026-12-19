/* The monitor feed builder: one retry, then a named failure.

   Two facts are tested here, and neither needs GDELT:
   1. when the source refuses, the stored feed is not touched, the state file records the
      failure, and the last time the source answered survives the failure;
   2. when the source answers, both files are written and the state flips back to ok, so the
      page stops saying the source is unread.

   The builder takes MONITOR_GDELT_URL so both paths can be run against a local server. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';

let failed = 0;
function check(name, ok, detail) {
  if (ok) { console.log('ok: ' + name); return; }
  failed += 1;
  console.log('FAIL: ' + name + (detail === undefined ? '' : ' - ' + JSON.stringify(detail)));
}
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-state-'));
fs.mkdirSync(path.join(root, 'tools'), { recursive: true });
fs.mkdirSync(path.join(root, 'public', 'monitor'), { recursive: true });
fs.copyFileSync('tools/build-monitor.mjs', path.join(root, 'tools', 'build-monitor.mjs'));

const feedPath = path.join(root, 'public', 'monitor', 'feed.json');
const statePath = path.join(root, 'public', 'monitor', 'state.json');
const oldFeed = { generated: '2026-12-19T03:43:25.000Z', source: 'GDELT document API', items: [{ layer: 'cyber', title: 'old story' }], layers: [] };
fs.writeFileSync(feedPath, JSON.stringify(oldFeed));
const oldHash = sha(feedPath);

/* 1. the source refuses: nothing is written over the feed */
const refused = spawnSync(process.execPath, ['tools/build-monitor.mjs'], {
  cwd: root, encoding: 'utf8', timeout: 60000,
  env: { ...process.env, MONITOR_GDELT_URL: 'http://127.0.0.1:9/refused' },
});
check('a refused source exits non-zero', refused.status !== 0, refused.status);
check('the stored feed is byte-identical after a failure', sha(feedPath) === oldHash);
const st1 = JSON.parse(fs.readFileSync(statePath, 'utf8'));
check('the state says the last attempt failed', st1.ok === false, st1.ok);
check('the state names the error', typeof st1.error === 'string' && st1.error.length > 0, st1.error);
check('the last time the source answered survives the failure', st1.lastAnsweredAt === oldFeed.generated, st1.lastAnsweredAt);
check('the size of the last answer survives the failure', st1.lastItems === 1, st1.lastItems);
check('the state carries the attempt time', typeof st1.lastAttemptAt === 'string' && !isNaN(Date.parse(st1.lastAttemptAt)), st1.lastAttemptAt);

/* 2. the source answers: both files are written and the state clears */
const articles = [];
for (let i = 0; i < 25; i += 1) {
  articles.push({ title: 'ransomware hits hospital chain ' + i, url: 'https://example.invalid/' + i, domain: 'example.invalid', sourcecountry: 'United States', seendate: '20261219120000' });
}
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ articles }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
/* spawn, not spawnSync: spawnSync blocks this process's event loop, so the local server in
   this same process would never answer the child it is waiting for */
const served = await new Promise((resolve) => {
  const child = spawn(process.execPath, ['tools/build-monitor.mjs'], {
    cwd: root,
    env: { ...process.env, MONITOR_GDELT_URL: 'http://127.0.0.1:' + port + '/feed' },
  });
  let err = '';
  child.stderr.on('data', (d) => { err += String(d); });
  child.on('close', (code) => resolve({ status: code, stderr: err }));
});
server.close();
check('an answered source exits zero', served.status === 0, { status: served.status, err: served.stderr.slice(0, 200) });
const newFeed = JSON.parse(fs.readFileSync(feedPath, 'utf8'));
check('the feed is replaced with the new items', newFeed.items.length === 25, newFeed.items.length);
check('the feed carries a fresh generated time', newFeed.generated !== oldFeed.generated && !isNaN(Date.parse(newFeed.generated)), newFeed.generated);
const st2 = JSON.parse(fs.readFileSync(statePath, 'utf8'));
check('the state flips back to ok', st2.ok === true, st2.ok);
check('the state records the answer time', st2.lastAnsweredAt === newFeed.generated, st2.lastAnsweredAt);
check('the state records how many items answered', st2.lastItems === 25, st2.lastItems);
check('the state no longer carries an error', st2.error === null, st2.error);

fs.rmSync(root, { recursive: true, force: true });
if (failed) { console.error(failed + ' check(s) failed'); process.exit(1); }
console.log('monitor-state: passed (build-monitor failure and success paths)');
