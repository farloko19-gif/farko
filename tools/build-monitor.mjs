/* Build the monitor feed from GDELT on a network that can reach it, and write it
   as a site asset.

   One source, one retry, then stop. The old shape waited 30, 60, 90 seconds between
   attempts and held the whole build open: a third party throttling us cost three
   minutes of doing nothing and, on a bad hour, the refresh did not happen at all.
   Now a failure after the retry writes only the state file, leaves the stored feed
   exactly as it was, and exits non-zero. The state file is what lets the page say
   which source is missing and since when, instead of quietly showing a shorter list.

   MONITOR_GDELT_URL overrides the endpoint so the failure path can be tested
   without waiting for GDELT to refuse us. */
import fs from 'node:fs';

const Q = '(cyberattack OR ransomware OR "data breach" OR outage OR blackout OR airstrike OR earthquake OR flood OR wildfire OR hurricane OR "undersea cable" OR pipeline OR "port closure") sourcelang:english';
const API = process.env.MONITOR_GDELT_URL || ('https://api.gdeltproject.org/api/v2/doc/doc?query=' + encodeURIComponent(Q) + '&mode=artlist&format=json&maxrecords=250&sort=datedesc');
const FEED = 'public/monitor/feed.json';
const STATE = 'public/monitor/state.json';
const SOURCE = 'GDELT document API';
const KEY = {
  cyber: /cyber|ransom|breach|hack|malware|ddos/i,
  outage: /outage|blackout|down|disrupt|suspend/i,
  conflict: /strike|conflict|attack|offensive|militar|war\b|clash/i,
  disaster: /earthquake|flood|wildfire|hurricane|storm|cyclone|tsunami|volcan/i,
  infrastructure: /cable|pipeline|port|airport|rail|grid|power plant|substation/i,
};

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }

const prevState = readJson(STATE) || {};
const prevFeed = readJson(FEED) || {};
/* the last time this source actually answered: carried across failures so the page can
   say "since when" without needing a second file to be trusted */
const lastAnsweredAt = prevState.lastAnsweredAt || prevFeed.generated || null;
const lastItems = typeof prevState.lastItems === 'number' ? prevState.lastItems : (Array.isArray(prevFeed.items) ? prevFeed.items.length : null);

async function attempt() {
  const res = await fetch(API, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 FARK-feed/1.0' } });
  if (!res.ok) throw new Error('GDELT answered HTTP ' + res.status);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { throw new Error('GDELT answered with something that is not JSON'); }
  const items = [];
  for (const a of (data.articles || [])) {
    const title = String(a.title || '');
    let layer = null;
    for (const k of Object.keys(KEY)) if (KEY[k].test(title)) { layer = k; break; }
    if (!layer) continue;
    items.push({
      layer, title: title.slice(0, 160), url: a.url || null, domain: a.domain || null,
      country: a.sourcecountry || null,
      date: String(a.seendate || '').replace(/^(\d{4})(\d{2})(\d{2}).*/, '$1-$2-$3') || null,
    });
  }
  if (items.length < 20) throw new Error('only ' + items.length + ' items, refusing to publish a feed this thin');
  return items;
}

let items = null, err = null;
for (let i = 1; i <= 2; i += 1) {
  try { items = await attempt(); break; }
  catch (e) {
    err = e;
    console.error('attempt ' + i + ' failed: ' + e.message);
    if (i === 1) await new Promise((r) => setTimeout(r, 6000));
  }
}

fs.mkdirSync('public/monitor', { recursive: true });

if (!items) {
  /* nothing is written over the feed: the stored copy stays, and the state says why */
  const state = {
    lastAttemptAt: new Date().toISOString(),
    ok: false,
    error: String((err && err.message) || err),
    source: SOURCE,
    lastAnsweredAt,
    lastItems,
  };
  fs.writeFileSync(STATE, JSON.stringify(state));
  console.error('FEED NOT WRITTEN: ' + state.error + ' - the stored feed is untouched and the page will name the source as unread');
  process.exit(1);
}

const generated = new Date().toISOString();
const layers = ['cyber', 'outage', 'conflict', 'disaster', 'infrastructure'].map((id) => ({ id, count: items.filter((x) => x.layer === id).length }));
const out = { generated, source: SOURCE, items, layers };
fs.writeFileSync(FEED, JSON.stringify(out));
fs.writeFileSync(STATE, JSON.stringify({
  lastAttemptAt: generated, ok: true, error: null, source: SOURCE,
  lastAnsweredAt: generated, lastItems: items.length,
}));
console.log('items', items.length, 'layers', JSON.stringify(layers), 'bytes', fs.statSync(FEED).size);
