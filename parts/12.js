
/* ================================================== DOMAIN EXPOSURE (owner only)
   A domain owner proves control by publishing one TXT record. Only then does the
   report open, and the breach section is printed as what it is: a section that
   needs a paid key we do not have. Nothing is guessed and nothing is implied. */
async function domKey(domain) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(domain || '').toLowerCase()));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}

function cleanDomain(d) {
  return String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
}

async function domStart(request, env) {
  if (!env || !env.SUBS) return jsonOut({ error: 'storage_unavailable' }, 503);
  const body = await request.json().catch(() => ({}));
  const domain = cleanDomain(body.domain);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return jsonOut({ error: 'bad_domain', message: 'that is not a domain name.' }, 400);
  const token = 'fark-verify=' + randToken(10).toLowerCase();
  const k = await domKey(domain);
  await env.SUBS.put('dom:' + k, JSON.stringify({ token, domain, expires: Date.now() + 86400000 }), { expirationTtl: 90000 });
  return jsonOut({
    ok: true,
    domain,
    record: { type: 'TXT', name: '_fark.' + domain, value: token },
    message: 'publish this TXT record, wait for DNS to carry it, then check. nothing about the domain is reported before that.',
    note: 'proof of control is a DNS record. no file upload, no sign-in, no access to the mailbox.',
  });
}

async function dohTxt(name) {
  const res = await timed('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=TXT', { headers: { accept: 'application/dns-json', 'user-agent': UA } }, 8000);
  if (!res.ok) return { ok: false, status: res.status, values: [] };
  const d = JSON.parse(await res.text());
  const values = (d.Answer || []).filter((a) => a.type === 16).map((a) => String(a.data || '').replace(/^"|"$/g, '').replace(/\\"/g, ''));
  return { ok: true, status: res.status, values };
}

async function domCheck(request, env) {
  if (!env || !env.SUBS) return jsonOut({ error: 'storage_unavailable' }, 503);
  const body = await request.json().catch(() => ({}));
  const domain = cleanDomain(body.domain);
  const k = await domKey(domain);
  const raw = await env.SUBS.get('dom:' + k);
  if (!raw) return jsonOut({ error: 'no_request', message: 'start again: no record was issued for this domain.' }, 400);
  const rec = JSON.parse(raw);
  if (Date.now() > rec.expires) return jsonOut({ error: 'expired', message: 'the record expired. start again.' }, 400);
  let dns = null;
  try { dns = await dohTxt('_fark.' + domain); } catch (e) { dns = { ok: false, status: 0, values: [] }; }
  if (!dns.ok) return jsonOut({ error: 'dns_unavailable', message: 'the DNS resolver did not answer, so control cannot be confirmed right now.' }, 503);
  const found = dns.values.some((v) => v.trim() === rec.token);
  if (!found) {
    return jsonOut({
      ok: false,
      verified: false,
      message: 'the record was not found yet. DNS can take a few minutes to carry it.',
      looked: '_fark.' + domain,
      saw: dns.values.slice(0, 4),
    }, 200);
  }
  const token = randToken(24);
  await env.SUBS.put('domver:' + token, k, { expirationTtl: 3600 });
  return jsonOut({ ok: true, verified: true, token, message: 'control of ' + domain + ' is proven. the report opens.' });
}

async function domReport(request, env) {
  if (!env || !env.SUBS) return jsonOut({ error: 'storage_unavailable' }, 503);
  const body = await request.json().catch(() => ({}));
  const domain = cleanDomain(body.domain);
  const token = String(body.token || '');
  const k = await domKey(domain);
  const bound = await env.SUBS.get('domver:' + token);
  if (!bound || bound !== k) return jsonOut({ error: 'not_verified', message: 'no domain is reported before control of it is proven by DNS record.' }, 403);

  const today = new Date().toISOString().slice(0, 10);
  const facts = [];
  try {
    const r = await timed('https://rdap.org/domain/' + encodeURIComponent(domain), { headers: { accept: 'application/rdap+json, application/json', 'user-agent': UA } }, 9000);
    if (r.ok) {
      const d = JSON.parse(await r.text());
      const ev = d.events || [];
      const pick = (t) => (ev.find((e) => e.eventAction === t) || {}).eventDate || null;
      facts.push({ label: 'سجل السجل', value: (d.ldhName || domain) + (pick('registration') ? ' · متسجل في ' + String(pick('registration')).slice(0, 10) : ''), source: 'rdap.org', url: 'https://rdap.org/domain/' + domain, date: today, status: 'read' });
    } else {
      facts.push({ label: 'سجل السجل', value: 'not read: the registry answered HTTP ' + r.status, source: 'rdap.org', url: 'https://rdap.org/domain/' + domain, date: today, status: 'not-read' });
    }
  } catch (e) {
    facts.push({ label: 'سجل السجل', value: 'not read: the registry did not answer', source: 'rdap.org', url: 'https://rdap.org/domain/' + domain, date: today, status: 'not-read' });
  }
  try {
    const mx = await timed('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(domain) + '&type=MX', { headers: { accept: 'application/dns-json', 'user-agent': UA } }, 8000);
    if (mx.ok) {
      const d = JSON.parse(await mx.text());
      const hosts = (d.Answer || []).filter((a) => a.type === 15).map((a) => String(a.data || '').split(' ').pop());
      facts.push({ label: 'mail is handled by', value: hosts.length ? hosts.join(', ') : 'no MX record: this domain does not receive mail', source: 'DNS (cloudflare-dns.com)', url: 'https://cloudflare-dns.com/dns-query?name=' + domain + '&type=MX', date: today, status: 'read' });
    }
  } catch (e) { /* left out rather than guessed */ }

  return jsonOut({
    ok: true,
    domain,
    provenAt: today,
    facts,
    breach: {
      status: 'needs-key',
      title: 'addresses on this domain in published breach data',
      value: 'not shown',
      note: 'this section needs a paid breach-data API key, and we have none. HIBP domain search is a paid plan, so nothing is looked up, nothing is listed and nothing is guessed. this is not an all-clear: it says the check did not run.',
      method: 'the one free lawful route is the owner checking their own addresses on HIBP\'s own site, which we link to and never automate.',
      url: 'https://haveibeenpwned.com/',
    },
    note: 'proven by a DNS record the owner published. nothing here is inferred about people.',
  });
}
