
/* ============================================================
   09. watch list — the paid tier.
   A saved entity is compared with a fresh report; only changes
   are stored as alerts, each with the old value, the new value,
   the source and the date. No email is sent: there is no sender
   yet, so alerts live here and in the watched-list page.
   ============================================================ */

function watchSlug(q, city) {
  return String(q + '|' + (city || '')).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}

function snapshotOf(r) {
  const d = r.domain || {};
  const s = r.site || {};
  const id = r.identity || {};
  const reg = (r.registries && r.registries.sanctions) || {};
  return {
    domainName: d.domain || null,
    domainExpiry: (d.expires && d.expires.value) || null,
    domainCreated: (d.registered && d.registered.value) || null,
    domainRegistrar: (d.registrar && d.registrar.value) || null,
    siteLive: s.live === null || s.live === undefined ? null : !!s.live,
    siteUrl: s.finalUrl || null,
    siteTitle: s.title || null,
    phones: ((r.contacts && r.contacts.phones) || []).map((p) => p.value).sort(),
    emails: ((r.contacts && r.contacts.emails) || []).map((m) => m.value).sort(),
    address: (id.address && id.address.value) || null,
    sanctionsStatus: reg.status || null,
    sanctionsHits: (reg.items || []).map((x) => x.name).filter(Boolean).sort(),
    newsTop: ((r.reputation && r.reputation.news) || []).slice(0, 3).map((n) => n.title),
    socials: (r.socials || []).map((x) => x.platform + ':' + x.handle).sort(),
    verdict: (r.verdict && r.verdict.level) || null,
  };
}

const WATCH_FIELDS = [
  ['domainExpiry', 'domain expiry'],
  ['domainCreated', 'domain registration date'],
  ['domainRegistrar', 'domain registrar'],
  ['siteLive', 'site live status'],
  ['siteUrl', 'site address'],
  ['siteTitle', 'site title'],
  ['phones', 'published phone'],
  ['emails', 'published email'],
  ['address', 'address'],
  ['sanctionsStatus', 'sanctions check'],
  ['sanctionsHits', 'sanctions or PEP hit'],
  ['newsTop', 'أخبار منشورة'],
  ['socials', 'social profile'],
  ['verdict', 'verdict'],
];

function diffSnapshots(oldS, newS, sourceUrl) {
  const alerts = [];
  for (const [field, label] of WATCH_FIELDS) {
    const a = oldS ? oldS[field] : undefined;
    const b = newS ? newS[field] : undefined;
    const sa = JSON.stringify(a === undefined ? null : a);
    const sb = JSON.stringify(b === undefined ? null : b);
    if (sa === sb) continue;
    alerts.push({
      field,
      label,
      oldValue: a === undefined ? null : a,
      newValue: b === undefined ? null : b,
      source: sourceUrl || null,
      at: new Date().toISOString(),
    });
  }
  return alerts;
}

/* The gate: an address opens watching once it is marked active, whatever the plan
   says. There is no payment gateway yet, so the owner approves an address by hand
   and it lands here as plan 'manual'. Nothing in this path spends money. */
async function watchAccess(email, env) {
  if (!env || !env.SUBS) return { ok: false, reason: 'storage_unavailable' };
  const raw = await env.SUBS.get('user:' + String(email || '').toLowerCase());
  if (!raw) return { ok: false, reason: 'no_subscription' };
  let rec = {};
  try { rec = JSON.parse(raw); } catch (e) { return { ok: false, reason: 'no_subscription' }; }
  if (rec.status !== 'active') return { ok: false, reason: 'not_active' };
  if (rec.until && new Date(rec.until) <= new Date()) return { ok: false, reason: 'expired' };
  return { ok: true, record: rec };
}

/* One digest per address, only when a run actually changed something. A run that
   changes nothing sends nothing: silence has to mean "checked, nothing new". */
function digestText(email, changes) {
  const lines = ['FARKO watch: ' + changes.length + ' change(s) across ' + new Set(changes.map((c) => c.name)).size + ' watched entity(ies).', ''];
  for (const c of changes) {
    lines.push(c.name + (c.city ? ' (' + c.city + ')' : ''));
    const show = (v) => (v === null || v === undefined || (Array.isArray(v) && !v.length) ? 'nothing'
      : Array.isArray(v) ? v.join(', ')
      : typeof v === 'string' ? v : JSON.stringify(v));
    lines.push('  ' + c.label + ': ' + show(c.oldValue) + ' -> ' + show(c.newValue));
    if (c.source) lines.push('  source: ' + c.source);
    lines.push('');
  }
  lines.push('open https://shadowmap-bod.pages.dev/watches to see the list.');
  return lines.join('\n');
}

/* Refresh one saved watch in place and return the alerts it produced. */
async function refreshWatch(store, key, rec, env) {
  let report = null;
  try { report = await buildReport(rec.name, rec.city, env); } catch (e) { return { ok: false, alerts: [] }; }
  const fresh = snapshotOf(report);
  const alerts = diffSnapshots(rec.snapshot, fresh, report.site && report.site.finalUrl);
  rec.alerts = [...alerts.map((a) => ({ ...a, runAt: new Date().toISOString() })), ...(rec.alerts || [])].slice(0, 50);
  rec.snapshot = fresh;
  rec.lastRun = new Date().toISOString();
  rec.lastVerdict = fresh.verdict;
  await store.put(key, JSON.stringify(rec));
  return { ok: true, alerts };
}

async function handleWatch(request, env) {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: 'bad_request', message: 'send JSON.' }, 400); }
  const email = String(body.email || '').trim().toLowerCase();
  const action = String(body.action || 'list');
  const access = await watchAccess(email, env);
  if (!access.ok) {
    return json({
      error: access.reason,
      message: access.reason === 'not_active'
        ? 'watching needs an active subscription. the one-off report stays free.'
        : 'no active subscription for this address.',
    }, 403);
  }
  const store = env.SUBS;

  if (action === 'list') {
    const list = await store.list({ prefix: 'watch:' + email + ':', limit: 100 });
    const out = [];
    for (const k of list.keys) {
      const raw = await store.get(k.name);
      if (!raw) continue;
      try {
        const w = JSON.parse(raw);
        out.push({
          slug: w.slug, name: w.name, city: w.city, createdAt: w.createdAt, lastRun: w.lastRun || null,
          alerts: (w.alerts || []).slice(0, 20),
          lastVerdict: w.snapshot ? w.snapshot.verdict : null,
        });
      } catch (e) {}
    }
    return json({ watches: out, count: out.length });
  }

  if (action === 'add') {
    const q = String(body.q || '').trim().slice(0, 200);
    const city = String(body.city || '').trim().slice(0, 80);
    if (!q) return json({ error: 'missing_q', message: 'enter the entity you want watched.' }, 400);
    const list = await store.list({ prefix: 'watch:' + email + ':', limit: 100 });
    if (list.keys.length >= 10) return json({ error: 'watch_limit', message: 'ten watched entities is the limit on one subscription.' }, 429);
    const slug = watchSlug(q, city);
    const key = 'watch:' + email + ':' + slug;
    const existing = await store.get(key);
    if (existing) return json({ error: 'already_watched', message: 'this entity is already on the list.' }, 409);
    let report = null;
    try { report = await buildReport(q, city, env); } catch (e) {}
    const rec = {
      slug, name: q, city, email,
      createdAt: new Date().toISOString(),
      lastRun: new Date().toISOString(),
      snapshot: report ? snapshotOf(report) : null,
      alerts: [],
    };
    await store.put(key, JSON.stringify(rec));
    return json({ added: true, slug, watched: rec.name, baseline: !!report });
  }

  if (action === 'remove') {
    const slug = String(body.slug || '');
    if (!slug) return json({ error: 'missing_slug' }, 400);
    await store.delete('watch:' + email + ':' + slug);
    return json({ removed: true, slug });
  }

  if (action === 'refresh') {
    const slug = String(body.slug || '');
    const key = 'watch:' + email + ':' + slug;
    const raw = await store.get(key);
    if (!raw) return json({ error: 'not_watched' }, 404);
    const w = JSON.parse(raw);
    const run = await refreshWatch(store, key, w, env);
    if (!run.ok) return json({ error: 'refresh_failed', message: 'the fresh report could not be built. nothing was changed on the watch.' }, 502);
    let mail = null;
    if (run.alerts.length) {
      const sent = await mailSend(env, email, 'FARKO watch: ' + run.alerts.length + ' change(s) on ' + w.name,
        digestText(email, run.alerts.map((a) => ({ ...a, name: w.name, city: w.city }))));
      mail = sent.ok ? (sent.dryRun ? 'dry run: stored in the outbox as ' + sent.id : 'sent') : sent.reason;
    }
    return json({ refreshed: true, slug, changes: run.alerts.length, alerts: run.alerts.slice(0, 20), mail });
  }

  return json({ error: 'unknown_action' }, 400);
}


/* Unattended runs need a trigger, and Pages has no cron of its own. Any free
   scheduler can call this with the token from the environment; with no token set
   the endpoint refuses instead of running open to the world. */
async function handleWatchRun(request, env) {
  if (!env || !env.SUBS) return json({ error: 'storage_unavailable' }, 503);
  /* Two ways in: the token a scheduler sends, or the owner signed in on the admin
     page. The second one is what makes a manual run enough on its own. */
  const want = env && env.WATCH_RUN_TOKEN;
  const got = request.headers.get('x-watch-token') || '';
  const byToken = Boolean(want) && sameSecret(got, want);
  if (!byToken && !(await requireAdmin(request, env))) {
    return json({ error: want ? 'unauthorized' : 'not_configured',
      message: want ? 'the token did not match.' : 'no WATCH_RUN_TOKEN is set and no admin session was sent. sign in on the admin page and run it from there.' }, want ? 401 : 503);
  }
  const store = env.SUBS;
  const list = await store.list({ prefix: 'watch:', limit: 500 });
  const byEmail = new Map();
  let checked = 0;
  for (const k of list.keys) {
    const raw = await store.get(k.name);
    if (!raw) continue;
    let rec = null;
    try { rec = JSON.parse(raw); } catch (e) { continue; }
    const email = rec.email || k.name.split(':')[1];
    const run = await refreshWatch(store, k.name, rec, env);
    if (!run.ok) continue;
    checked += 1;
    if (!run.alerts.length) continue;
    if (!byEmail.has(email)) byEmail.set(email, []);
    for (const a of run.alerts) byEmail.get(email).push({ ...a, name: rec.name, city: rec.city });
  }
  let mailed = 0;
  let dryRun = 0;
  const mailNotes = [];
  for (const [email, changes] of byEmail) {
    const sent = await mailSend(env, email, 'FARKO watch: ' + changes.length + ' change(s)', digestText(email, changes));
    if (sent.ok) { mailed += 1; if (sent.dryRun) dryRun += 1; } else mailNotes.push(sent.reason);
  }
  return json({ ok: true, watched: list.keys.length, checked, addressesWithChanges: byEmail.size, mailed, dryRun, mailNotes: [...new Set(mailNotes)] });
}


/* ============================================================
   shared reports: a report stored once and readable by link.
   The link carries an opaque id, never the query, so a shared
   report cannot leak what was searched for in the URL.
   ============================================================ */

function shareId() {
  return randToken(6);
}

async function handleShareCreate(request, env) {
  if (!env || !env.SUBS) return json({ error: 'storage_unavailable' }, 503);
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const q = String(body.q || '').trim().slice(0, 120);
  const city = String(body.city || '').trim().slice(0, 80);
  const pick = String(body.pick || '').trim().slice(0, 300);
  if (!q) return json({ error: 'missing_q' }, 400);
  /* a personal identifier is never stored for sharing: the whole point of the
     personal path is that it is not kept anywhere */
  const personal = q.includes('@') || /^[+\d\s()-]{7,}$/.test(q);
  if (personal) {
    return json({ error: 'personal_not_shareable', message: 'a report built from a phone number, an email address or a national ID is not stored for sharing. open the report and print it instead.' }, 400);
  }
  let report = null;
  try { report = await buildReport(q, city, env, pick ? { pick } : {}); } catch (e) { return json({ error: 'build_failed' }, 502); }
  const id = shareId();
  const rec = { id, at: new Date().toISOString(), report };
  await env.SUBS.put('share:' + id, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 90 });
  return json({ ok: true, id, path: '/r/' + id, at: rec.at });
}

async function handleShareGet(url, env) {
  if (!env || !env.SUBS) return json({ error: 'storage_unavailable' }, 503);
  const id = String(url.searchParams.get('id') || '').replace(/[^a-z0-9]/gi, '').slice(0, 20);
  if (!id) return json({ error: 'missing_id' }, 400);
  const raw = await env.SUBS.get('share:' + id);
  if (!raw) return json({ error: 'not_found', message: 'this shared report has expired or never existed. a share lasts 90 days.' }, 404);
  let rec = null;
  try { rec = JSON.parse(raw); } catch (e) { return json({ error: 'unreadable' }, 500); }
  return json({ ok: true, id, at: rec.at, report: rec.report });
}
