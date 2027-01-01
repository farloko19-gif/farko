/* ------------------------------------------------------- paid tier: manual Vodafone Cash
   Flow: subscribe page → customer transfers → uploads the transfer screenshot →
   submission sits in KV as pending → Osama opens the passcode-protected panel,
   sees the image, approves or rejects → approved email unlocks the paid tier.
   A screenshot proves nothing by itself: the panel shows the image and the decision
   is his. Nothing here spends or moves money; it only records a claim. */

const SUB_MAX_BYTES = 6 * 1024 * 1024;
const SESSION_TTL = 60 * 60 * 12;

function nowIso() {
  return new Date().toISOString();
}

function jsonOut(obj, status = 200, extraHeaders) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(extraHeaders || {}) },
  });
}

function randToken(len = 32) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sameSecret(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function validEmail(v) {
  return /^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,}$/i.test(String(v || '').trim());
}

async function requireAdmin(request, env) {
  const token = request.headers.get('x-admin-token') || '';
  if (!token || !env || !env.SUBS) return false;
  const rec = await env.SUBS.get('admin:session:' + token);
  return Boolean(rec);
}

async function handleSubscribe(request, env) {
  if (!env || !env.SUBS) return jsonOut({ error: 'storage_unavailable', message: 'storage is not configured yet.' }, 503);
  const form = await request.formData().catch(() => null);
  if (!form) return jsonOut({ error: 'bad_form', message: 'resend the form.' }, 400);

  const email = String(form.get('email') || '').trim().toLowerCase();
  const name = String(form.get('name') || '').trim().slice(0, 80);
  const plan = String(form.get('plan') || 'monthly').slice(0, 20);
  const amount = String(form.get('amount') || '').slice(0, 20);
  const file = form.get('proof');

  if (!validEmail(email)) return jsonOut({ error: 'bad_email', message: 'enter a valid email — the subscription opens on it.' }, 400);
  if (!file || typeof file === 'string') return jsonOut({ error: 'no_file', message: 'attach the transfer screenshot.' }, 400);
  if (file.size > SUB_MAX_BYTES) return jsonOut({ error: 'too_big', message: 'the image is larger than 6 MB.' }, 400);
  const mime = file.type || 'application/octet-stream';
  if (!/^image\//.test(mime)) return jsonOut({ error: 'bad_type', message: 'the proof must be an image (JPG or PNG).' }, 400);

  const id = Date.now().toString(36) + randToken(6);
  const bytes = await file.arrayBuffer();
  const record = {
    id,
    email,
    name,
    plan,
    amount,
    status: 'pending',
    createdAt: nowIso(),
    mime,
    size: bytes.byteLength,
    filename: (file.name || 'proof').slice(0, 120),
  };
  await env.SUBS.put('img:' + id, bytes, { metadata: { mime } });
  await env.SUBS.put('sub:' + id, JSON.stringify(record));
  await env.SUBS.put('pending:' + id, record.createdAt);
  return jsonOut({ ok: true, id, message: 'proof received. access opens after the payment is confirmed by hand.' });
}

/* The passcode is the only door to grant, reject, purge and list subscribers, so wrong
   guesses are counted per client IP in KV. An isolate's memory is not a place to count
   them: the isolate is recycled and the counter walks away with it. The first two wrong
   guesses cost nothing, then each one costs the next attempt a longer wait, and a correct
   passcode clears the record. */
const ADMIN_BACKOFF = [0, 0, 2, 10, 30, 120, 600, 3600]; // seconds of lockout, by failure count
const adminFailKey = (ip) => 'admin:fail:' + ip;

function adminClientIp(request) {
  const h = request.headers;
  const raw = h.get('cf-connecting-ip') || h.get('x-forwarded-for') || 'anon';
  return String(raw).split(',')[0].trim().slice(0, 64) || 'anon';
}

async function adminFailState(env, ip) {
  if (!env || !env.SUBS) return { n: 0, until: 0 };
  try {
    const raw = await env.SUBS.get(adminFailKey(ip));
    if (!raw) return { n: 0, until: 0 };
    const st = JSON.parse(raw);
    return { n: Number(st && st.n) || 0, until: Number(st && st.until) || 0 };
  } catch (e) {
    return { n: 0, until: 0 };
  }
}

async function handleAdminLogin(request, env) {
  if (!env || !env.ADMIN_PASSCODE) return jsonOut({ error: 'no_passcode', message: 'the admin passcode is not set yet.' }, 503);
  const ip = adminClientIp(request);
  const state = await adminFailState(env, ip);
  const now = Date.now();
  if (state.until > now) {
    const wait = Math.max(1, Math.ceil((state.until - now) / 1000));
    return jsonOut({ error: 'rate_limited', message: 'wrong codes came in too fast from this address. wait ' + wait + ' seconds.', retryAfterSeconds: wait }, 429, { 'retry-after': String(wait) });
  }
  const body = await request.json().catch(() => ({}));
  if (!sameSecret(body.passcode, env.ADMIN_PASSCODE)) {
    const n = state.n + 1;
    const delay = ADMIN_BACKOFF[Math.min(n, ADMIN_BACKOFF.length - 1)];
    if (env.SUBS) {
      try {
        await env.SUBS.put(adminFailKey(ip), JSON.stringify({ n, until: now + delay * 1000, last: new Date(now).toISOString() }), { expirationTtl: Math.max(60, Math.min(delay * 2, 3600)) });
      } catch (e) {}
    }
    await new Promise((r) => setTimeout(r, 400));
    return jsonOut({ error: 'bad_passcode', message: 'wrong code.' }, 401, delay > 0 ? { 'retry-after': String(delay) } : undefined);
  }
  if (env.SUBS && state.n) {
    try { await env.SUBS.delete(adminFailKey(ip)); } catch (e) {}
  }
  const token = randToken(24);
  await env.SUBS.put('admin:session:' + token, nowIso(), { expirationTtl: SESSION_TTL });
  return jsonOut({ ok: true, token, expiresInSeconds: SESSION_TTL });
}

async function handleAdminList(request, env) {
  if (!(await requireAdmin(request, env))) return jsonOut({ error: 'unauthorized' }, 401);
  const list = await env.SUBS.list({ prefix: 'sub:', limit: 200 });
  const items = [];
  for (const key of list.keys) {
    const raw = await env.SUBS.get(key.name);
    if (!raw) continue;
    try {
      items.push(JSON.parse(raw));
    } catch (e) {}
  }
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return jsonOut({ ok: true, items });
}

async function handleAdminPurge(request, env) {
  if (!(await requireAdmin(request, env))) return jsonOut({ error: 'unauthorized' }, 401);
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const id = String(body.id || '').trim();
  const deleted = [];
  if (id) {
    await env.SUBS.delete('sub:' + id);
    await env.SUBS.delete('pending:' + id);
    deleted.push('sub:' + id);
  }
  if (email) {
    await env.SUBS.delete('user:' + email);
    deleted.push('user:' + email);
    const list = await env.SUBS.list({ prefix: 'watch:' + email + ':', limit: 100 });
    for (const k of list.keys) {
      await env.SUBS.delete(k.name);
      deleted.push(k.name);
    }
  }
  return jsonOut({ ok: true, deleted });
}

async function handleAdminDecision(request, env, action) {
  if (!(await requireAdmin(request, env))) return jsonOut({ error: 'unauthorized' }, 401);
  const body = await request.json().catch(() => ({}));
  const id = String(body.id || '');
  if (!id) return jsonOut({ error: 'missing_id' }, 400);
  const raw = await env.SUBS.get('sub:' + id);
  if (!raw) return jsonOut({ error: 'not_found' }, 404);
  const rec = JSON.parse(raw);
  if (action === 'approve') {
    const days = Number(body.days) > 0 ? Number(body.days) : 30;
    rec.status = 'active';
    rec.approvedAt = nowIso();
    rec.until = new Date(Date.now() + days * 86400000).toISOString();
    await env.SUBS.put('user:' + rec.email, JSON.stringify({ status: 'active', until: rec.until, plan: rec.plan }));
  } else {
    rec.status = 'rejected';
    rec.rejectedAt = nowIso();
    const existing = await env.SUBS.get('user:' + rec.email);
    if (!existing) await env.SUBS.put('user:' + rec.email, JSON.stringify({ status: 'rejected' }));
  }
  await env.SUBS.put('sub:' + id, JSON.stringify(rec));
  return jsonOut({ ok: true, item: rec });
}

async function handleAdminImage(request, env, url) {
  if (!(await requireAdmin(request, env))) return new Response('unauthorized', { status: 401 });
  const id = url.searchParams.get('id') || '';
  const data = await env.SUBS.get('img:' + id, 'arrayBuffer');
  if (!data) return new Response('not found', { status: 404 });
  const metaRaw = await env.SUBS.get('sub:' + id);
  let mime = 'image/jpeg';
  try {
    mime = JSON.parse(metaRaw || '{}').mime || mime;
  } catch (e) {}
  return new Response(data, { headers: { 'content-type': mime, 'cache-control': 'no-store' } });
}

async function handleAccess(url, env) {
  const email = (url.searchParams.get('email') || '').trim().toLowerCase();
  if (!validEmail(email)) return jsonOut({ error: 'bad_email' }, 400);
  if (!env || !env.SUBS) return jsonOut({ status: 'unknown' });
  const raw = await env.SUBS.get('user:' + email);
  if (!raw) return jsonOut({ email, status: 'free' });
  let rec = {};
  try {
    rec = JSON.parse(raw);
  } catch (e) {}
  const active = rec.status === 'active' && (!rec.until || new Date(rec.until) > new Date());
  return jsonOut({ email, status: active ? 'active' : rec.status || 'free', until: rec.until || null });
}

/* the pages are in English, so a period set in another language is shown in
   English: the raw value is kept beside it for anyone who wants it. */
const PERIOD_EN = { '\u0634\u0647\u0631\u064a\u064b\u0627': 'monthly', '\u0634\u0647\u0631': 'monthly', '\u0633\u0646\u0648\u064a\u064b\u0627': 'yearly', '\u0633\u0646\u0629': 'yearly' };

async function handlePublicConfig(env) {
  const price = (env && env.PRICE_EGP) || null;
  const vc = (env && env.VODAFONE_CASH) || null;
  const open = Boolean(price && vc);
  const rawPeriod = (env && env.PRICE_PERIOD) || 'monthly';
  // the wallet number is published only while payments are actually open
  return jsonOut({
    price: price || null,
    period: PERIOD_EN[String(rawPeriod).trim()] || rawPeriod,
    vodafoneCash: open ? vc : null,
    paymentsOpen: open,
  });
}


/* Hand approval, no payment involved: the owner marks an address active and the
   watch gate opens for it. The same call with status 'revoked' closes it again. */
async function handleAdminGrant(request, env) {
  if (!(await requireAdmin(request, env))) return jsonOut({ error: 'unauthorized' }, 401);
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const action = String(body.action || 'grant');
  if (!validEmail(email)) return jsonOut({ error: 'bad_email' }, 400);
  if (action === 'revoke') {
    await env.SUBS.delete('user:' + email);
    return jsonOut({ ok: true, email, status: 'revoked' });
  }
  const rec = { status: 'active', plan: 'manual', grantedAt: new Date().toISOString(), until: body.until || null, note: String(body.note || '').slice(0, 120) };
  await env.SUBS.put('user:' + email, JSON.stringify(rec));
  return jsonOut({ ok: true, email, status: 'active', plan: 'manual', until: rec.until });
}


/* What the mailer would have sent, newest first. With MAIL_DRY_RUN=1 this is the
   outbox; with the keys set it stays empty because real sends do not land here. */
async function handleAdminMailbox(request, env) {
  if (!(await requireAdmin(request, env))) return jsonOut({ error: 'unauthorized' }, 401);
  const list = await env.SUBS.list({ prefix: 'mailout:', limit: 200 });
  const out = [];
  for (const k of list.keys) {
    const raw = await env.SUBS.get(k.name);
    if (!raw) continue;
    try { out.push(JSON.parse(raw)); } catch (e) {}
  }
  out.sort((x, y) => String(y.at).localeCompare(String(x.at)));
  return jsonOut({ ok: true, dryRun: String(env.MAIL_DRY_RUN) === '1', count: out.length, items: out.slice(0, 20) });
}
