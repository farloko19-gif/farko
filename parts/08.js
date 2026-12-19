
/* ------------------------------------------------ email ownership + public signals
   A code proves the address before anything is checked. No passwords, no logins,
   no signup/login probing anywhere: only public signals are queried. */

async function emailHash(email) {
  // Gravatar accepts SHA-256 as well as MD5; WebCrypto gives us SHA-256 natively.
  const data = new TextEncoder().encode(String(email).trim().toLowerCase());
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function mailSend(env, to, subject, text) {
  /* Dry run: the whole message is built and stored, and nothing is sent. It exists
     so the only unproven part of an alert is the send call itself, which stays
     unproven until the provider keys are in place. */
  if (env && String(env.MAIL_DRY_RUN) === '1' && env.SUBS) {
    const id = new Date().toISOString().replace(/[:.]/g, '-') + '-' + randToken(3);
    await env.SUBS.put('mailout:' + id, JSON.stringify({ id, to, subject, text, at: new Date().toISOString(), dryRun: true }), { expirationTtl: 60 * 60 * 24 * 7 });
    return { ok: true, dryRun: true, id };
  }
  /* Mailjet: HTTP Basic auth with the API key as the username and the secret as the
     password. Both live in the Pages environment, never in this file. */
  const key = env && env.MAILJET_API_KEY;
  const secret = env && env.MAILJET_SECRET_KEY;
  const from = (env && env.MAIL_FROM) || 'farloko19@gmail.com';
  if (!key || !secret) {
    return {
      ok: false,
      reason: 'no mail sender configured yet: the Mailjet key and secret are not set in the environment. email verification stays off until they are.',
    };
  }
  const body = {
    Messages: [
      {
        From: { Email: from, Name: 'FARKO' },
        To: [{ Email: to }],
        Subject: subject,
        TextPart: text,
      },
    ],
  };
  try {
    const res = await timed('https://api.mailjet.com/v3.1/send', {
      method: 'POST',
      headers: {
        authorization: 'Basic ' + btoa(key + ':' + secret),
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(body),
    }, 12000);
    if (!res.ok) {
      return { ok: false, reason: 'the mail provider refused the send (HTTP ' + res.status + '). verification stays off.' };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'could not reach the mail provider.' };
  }
}

async function mailerSend(env, to, code) {
  return mailSend(env, to, 'verification code — FARKO',
    'your verification code: ' + code + '\nvalid 10 minutes. ignore it if you did not ask for it.');
}

function sixDigits() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  return String(n).padStart(6, '0');
}


/* an address is personal data: the store gets a hash of it, never the address.
   the mailer still needs the real address at send time, and it has it in memory. */
async function emailKey(email) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(email || '').toLowerCase()));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

async function verifyStart(request, env) {
  if (!env || !env.SUBS) return jsonOut({ error: 'storage_unavailable' }, 503);
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  if (!validEmail(email)) return jsonOut({ error: 'bad_email', message: 'invalid email.' }, 400);
  const ip = request.headers.get('cf-connecting-ip') || 'anon';
  const hourKey = Math.floor(Date.now() / 3600000);
  const ek = await emailKey(email);
  const perEmail = Number((await env.SUBS.get('rl:mail:' + ek + ':' + hourKey)) || 0);
  const perIp = Number((await env.SUBS.get('rl:ip:' + ip + ':' + hourKey)) || 0);
  if (perEmail >= 3 || perIp >= 15) {
    return jsonOut({ error: 'rate_limited', message: 'too many attempts. try again in an hour.' }, 429);
  }
  await env.SUBS.put('rl:mail:' + ek + ':' + hourKey, String(perEmail + 1), { expirationTtl: 3700 });
  await env.SUBS.put('rl:ip:' + ip + ':' + hourKey, String(perIp + 1), { expirationTtl: 3700 });

  const code = sixDigits();
  const sent = await mailerSend(env, email, code);
  if (!sent.ok) return jsonOut({ error: 'mailer_unavailable', message: sent.reason }, 503);
  await env.SUBS.put('code:' + ek, JSON.stringify({ code, expires: Date.now() + 10 * 60000, attempts: 0 }), { expirationTtl: 900 });
  return jsonOut({ ok: true, message: 'sent a 6-digit code to ' + email + '. valid for 10 minutes.' });
}

async function verifyCheck(request, env) {
  if (!env || !env.SUBS) return jsonOut({ error: 'storage_unavailable' }, 503);
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const code = String(body.code || '').replace(/\D/g, '');
  if (!validEmail(email) || code.length !== 6) return jsonOut({ error: 'bad_input', message: 'invalid email or code.' }, 400);
  const ek = await emailKey(email);
  const raw = await env.SUBS.get('code:' + ek);
  if (!raw) return jsonOut({ error: 'no_code', message: 'no active code for this address. request a new one.' }, 400);
  const rec = JSON.parse(raw);
  if (Date.now() > rec.expires) return jsonOut({ error: 'expired', message: 'the code expired. request a new one.' }, 400);
  if (rec.attempts >= 5) return jsonOut({ error: 'too_many', message: 'too many attempts on this code. request a new one.' }, 429);
  if (!sameSecret(code, rec.code)) {
    rec.attempts += 1;
    await env.SUBS.put('code:' + ek, JSON.stringify(rec), { expirationTtl: 900 });
    return jsonOut({ error: 'wrong_code', message: 'wrong code.' }, 400);
  }
  await env.SUBS.delete('code:' + ek);
  const token = randToken(24);
  await env.SUBS.put('ver:' + token, ek, { expirationTtl: 3600 });
  return jsonOut({ ok: true, token, message: 'email ownership verified. public checks are ready.' });
}

async function publicSignals(email) {
  const out = [];
  const hash = await emailHash(email);
  try {
    const res = await timed('https://www.gravatar.com/avatar/' + hash + '?d=404', { headers: { 'user-agent': UA } }, 8000);
    out.push({
      site: 'Gravatar',
      status: res.status === 200 ? 'registered' : res.status === 404 ? 'not_registered' : 'unknown',
      method: 'public Gravatar profile',
      url: 'https://gravatar.com/' + hash,
    });
  } catch (e) {
    out.push({ site: 'Gravatar', status: 'unknown', method: 'could not reach', url: 'https://gravatar.com/' + hash });
  }
  try {
    const r = await getJSON('https://api.github.com/search/users?q=' + encodeURIComponent(email) + '+in:email&per_page=3', { headers: { accept: 'application/vnd.github+json', 'user-agent': UA } }, 9000);
    if (!r.ok) out.push({ site: 'GitHub', status: 'unknown', method: 'public search refused the request (HTTP ' + r.status + ')' });
    else {
      const items = (r.data.items || []).slice(0, 3).map((u) => ({ login: u.login, url: u.html_url }));
      out.push({ site: 'GitHub', status: items.length ? 'registered' : 'not_registered', method: 'GitHub public search by email', items, url: 'https://github.com/search?q=' + encodeURIComponent(email) + '&type=users' });
    }
  } catch (e) {
    out.push({ site: 'GitHub', status: 'unknown', method: 'could not reach' });
  }
  /* public PGP keyserver: an address that published a key did so on purpose */
  try {
    const k = await timed('https://keys.openpgp.org/vks/v1/by-email/' + encodeURIComponent(email), { headers: { 'user-agent': UA, accept: 'application/pgp-keys, text/plain' } }, 9000);
    out.push({
      site: 'PGP keyserver',
      status: k.status === 200 ? 'registered' : k.status === 404 ? 'not_registered' : 'unknown',
      method: k.status === 200 ? 'keys.openpgp.org holds a published key for this address' : k.status === 404 ? 'keys.openpgp.org holds no key for this address' : 'the keyserver answered HTTP ' + k.status,
      url: 'https://keys.openpgp.org/search?q=' + encodeURIComponent(email),
      date: new Date().toISOString().slice(0, 10),
    });
  } catch (e) {
    out.push({ site: 'PGP keyserver', status: 'unknown', method: 'could not reach keys.openpgp.org', url: 'https://keys.openpgp.org/search?q=' + encodeURIComponent(email), date: new Date().toISOString().slice(0, 10) });
  }
  /* public commits that carry this author address on public repositories */
  try {
    const c = await timed('https://api.github.com/search/commits?q=' + encodeURIComponent('author-email:' + email) + '&per_page=3', {
      headers: { accept: 'application/vnd.github+json', 'user-agent': UA, 'x-github-api-version': '2022-11-28' },
    }, 9000);
    if (!c.ok) out.push({ site: 'public commits', status: 'unknown', method: 'the commit search answered HTTP ' + c.status + ', so it tells us nothing either way', url: 'https://github.com/search?q=' + encodeURIComponent('author-email:' + email) + '&type=commits', date: new Date().toISOString().slice(0, 10) });
    else {
      const cd = JSON.parse((await c.text()).slice(0, 200000));
      const items = ((cd.items || [])).slice(0, 3).map((i) => ({ login: (i.repository && i.repository.full_name) || 'commit', url: i.html_url }));
      out.push({ site: 'public commits', status: items.length ? 'registered' : 'not_registered', method: items.length ? cd.total_count + ' public commit(s) carry this author address' : 'no public commit carries this author address', items, url: 'https://github.com/search?q=' + encodeURIComponent('author-email:' + email) + '&type=commits', date: new Date().toISOString().slice(0, 10) });
    }
  } catch (e) {
    out.push({ site: 'public commits', status: 'unknown', method: 'could not reach the commit search', date: new Date().toISOString().slice(0, 10) });
  }
  /* the domain's own site, when the address sits on a company domain */
  const dom = String(email).split('@')[1] || '';
  if (dom && !/^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|proton|protonmail|aol|gmx|mail|yandex)\./.test(dom)) {
    try {
      const site = await timed('https://' + dom + '/', { headers: { 'user-agent': UA, accept: 'text/html' } }, 9000);
      if (site.ok) {
        const html = (await site.text()).slice(0, 300000);
        const named = html.toLowerCase().indexOf(String(email).toLowerCase()) !== -1;
        out.push({ site: 'own domain site', status: named ? 'registered' : 'not_registered', method: named ? 'the site on this domain prints this address itself' : 'the site on this domain answers but does not print this address on its home page', url: 'https://' + dom + '/', date: new Date().toISOString().slice(0, 10) });
      } else {
        out.push({ site: 'own domain site', status: 'unknown', method: 'the site on this domain answered HTTP ' + site.status, url: 'https://' + dom + '/', date: new Date().toISOString().slice(0, 10) });
      }
    } catch (e) {
      out.push({ site: 'own domain site', status: 'unknown', method: 'the site on this domain did not answer', url: 'https://' + dom + '/', date: new Date().toISOString().slice(0, 10) });
    }
  }
  /* public pages that name the address themselves */
  try {
    const web = await broadSearch('"' + email + '"');
    const items = (web.items || []).slice(0, 5).map((i) => ({ login: String(i.title).slice(0, 40), url: i.url }));
    out.push({
      site: 'pages naming it',
      status: items.length ? 'registered' : 'not_registered',
      method: items.length ? items.length + ' public page(s) returned for the address itself' : 'the public engines returned no page that names this address',
      items,
      url: 'https://shadowmap-bod.pages.dev/',
      date: new Date().toISOString().slice(0, 10),
    });
  } catch (e) {
    out.push({ site: 'pages naming it', status: 'unknown', method: 'the public search did not answer', date: new Date().toISOString().slice(0, 10) });
  }
  out.push({ site: 'Bluesky', status: 'unknown', method: 'its public API offers no email search' });
  out.push({ site: 'all other sites', status: 'unknown', method: 'we do not probe signup or login forms on any site — public list only' });
  return out;
}

async function emailSignals(request, env) {
  if (!env || !env.SUBS) return jsonOut({ error: 'storage_unavailable' }, 503);
  if (request.method !== 'POST') {
    return jsonOut({ error: 'personal_query_needs_post', message: 'an email address is sent in a POST body, not in a URL. reload the page and run it from the form.' }, 400);
  }
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const token = String(body.token || '');
  if (!validEmail(email) || !token) return jsonOut({ error: 'bad_input' }, 400);
  const ek = await emailKey(email);
  const bound = await env.SUBS.get('ver:' + token);
  if (!bound || bound !== ek) {
    return jsonOut({ error: 'not_verified', message: 'no address is checked before its ownership is verified by code.' }, 403);
  }
  const cacheKey = 'sig:' + ek;
  const cached = await env.SUBS.get(cacheKey);
  if (cached) return jsonOut({ ok: true, cached: true, email, results: JSON.parse(cached) });
  const results = await publicSignals(email);
  await env.SUBS.put(cacheKey, JSON.stringify(results), { expirationTtl: 21600 });
  return jsonOut({ ok: true, cached: false, email, results });
}
