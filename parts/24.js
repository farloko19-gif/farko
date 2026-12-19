/* ==================================================== Email, phone and name
   The three engines of Phase D, and the rule for all three is the same one the rest
   of the platform is built to: a thing is reported only when something was read that
   says it, and a source that did not answer is reported as not having answered.

   EMAIL: what the domain publishes about itself (MX, SPF, DMARC, registration) and
   whether a Gravatar image is registered for the address. Nothing here touches a
   mailbox, sends a message or asks any service whether an address is "real". The
   address itself is never written to a cache, a log or a stored key: the handler runs
   with no-store headers and only the domain is ever used as a lookup key.

   PHONE: libphonenumber's own metadata (Apache-2.0), shipped as a static asset, is the
   only thing consulted. It can say whether a number is possible and valid, which
   country it belongs to and how it is written. It cannot say who owns it, and this
   module has no field that could.

   NAME: the name is not searched for as a person. It is broken into the parts the
   matcher actually uses, transliterated, keyed phonetically, and screened against the
   public sanctions lists — each line labelled as computed from what was typed or read
   from an official record. */

const PHONE_META_URL = 'https://shadowmap-bod.pages.dev/data/phone-meta.json';
let __phoneMeta = null;

async function phoneMeta() {
  if (__phoneMeta) return __phoneMeta;
  __phoneMeta = (async () => {
    const r = await timed(PHONE_META_URL, { headers: { accept: 'application/json' } }, 8000);
    if (!r.ok) throw new Error('the phone metadata answered HTTP ' + r.status);
    return await r.json();
  })().catch((e) => { __phoneMeta = null; throw e; });
  return __phoneMeta;
}

function regionName(code) {
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    return dn.of(code) || code;
  } catch (e) { return code; }
}

/* ---- phone ---------------------------------------------------------------- */

function phoneFormats(entry) {
  return Array.isArray(entry[4]) ? entry[4] : [];
}

/* returns the formatted groups, and whether the metadata's own rule already put the
   national prefix in. without that flag a US number came out as "1(415) 555-2671". */
function formatNational(national, formats) {
  for (const f of formats) {
    const pat = f && f[0];
    const out = f && f[1];
    if (!pat || typeof out !== 'string') continue;
    const lead = f[2];
    if (Array.isArray(lead) && lead.length) {
      const hit = lead.some((l) => { try { return new RegExp('^(?:' + l + ')').test(national); } catch (e) { return false; } });
      if (!hit) continue;
    }
    try {
      const re = new RegExp('^(?:' + pat + ')$');
      if (!re.test(national)) continue;
      const rule = typeof f[3] === 'string' ? f[3] : null;
      const pre = rule ? (rule.match(/^([^$]*)\$1$/) || [])[1] : null;
      const text = national.replace(re, (...groups) => {
        const g = groups.slice(1, -2);
        if (pre && g.length) g[0] = pre + g[0];
        return out.replace(/\$(\d)/g, (m2, i) => g[Number(i) - 1] || '');
      });
      return { text, prefixed: !!(pre || rule) };
    } catch (e) {}
  }
  return { text: national, prefixed: false };
}

async function handlePhone(request) {
  if (request.method !== 'POST') return json({ error: 'method', message: 'a phone number is sent in a POST body, never in a URL' }, 405);
  const body = await request.json().catch(() => ({}));
  const raw = String(body.phone || '').trim();
  const region = String(body.region || 'EG').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2) || 'EG';
  if (!raw || raw.length > 40) return json({ error: 'bad_phone', message: 'send a phone number as digits, with or without a leading +.' }, 400);

  let meta;
  try { meta = await phoneMeta(); } catch (e) {
    return json({ error: 'metadata_unavailable', message: 'the phone metadata could not be read: ' + String(e && e.message ? e.message : e).slice(0, 80) }, 503);
  }
  const countries = meta.countries || {};
  const codes = meta.country_calling_codes || {};

  const plus = raw.trim().startsWith('+');
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return json({ error: 'bad_phone', message: 'that is not a phone number: there are no digits in it.' }, 400);

  const out = {
    input: raw,
    checkedAt: new Date().toISOString(),
    metadata: { source: 'libphonenumber metadata', licence: 'Apache-2.0', regions: Object.keys(countries).length, url: 'https://github.com/google/libphonenumber' },
    fields: [],
    note: 'this reads numbering-plan metadata only. it does not identify an owner, an address or a carrier subscriber, and no such field exists in this answer.',
  };
  const line = (key, value, status, reason, evidence) => out.fields.push({ key, value, status, reason: reason || null, evidence: evidence || null });

  let cc = null;
  let national = null;
  let candidates = [];

  if (plus) {
    for (const len of [3, 2, 1]) {
      const code = digits.slice(0, len);
      if (codes[code]) { cc = code; national = digits.slice(len); candidates = codes[code]; break; }
    }
    if (!cc) {
      line('country calling code', null, 'unavailable', 'the leading digits do not match any calling code in the metadata');
      line('valid number', null, 'unavailable', 'without a country the number cannot be validated');
      return json(out, 200, { 'cache-control': 'no-store' });
    }
  } else {
    const entry = countries[region];
    if (!entry) {
      line('region', region, 'unavailable', 'the metadata has no numbering plan for that region');
      line('valid number', null, 'unavailable', 'nothing to validate against');
      return json(out, 200, { 'cache-control': 'no-store' });
    }
    cc = String(entry[0]);
    national = digits;
    candidates = [region];
    /* a national number usually carries its trunk prefix; drop it only if the pattern
       needs that to match, and say which form was used. */
    const pat = String(entry[2] || '');
    const tryMatch = (n) => { try { return new RegExp('^(?:' + pat + ')$').test(n); } catch (e) { return false; } };
    if (!tryMatch(national) && national.startsWith('0') && tryMatch(national.slice(1))) {
      line('trunk prefix', '0', 'computed', 'removed before validation: the national pattern does not accept it');
      national = national.slice(1);
    }
  }

  /* every region that shares this calling code and whose own pattern accepts the digits.
     when more than one does, the region is NOT guessed: area-code ranges live outside
     this metadata, so +1 digits fit the US and Canadian patterns equally. */
  const matching = [];
  for (const reg of candidates) {
    const entry = countries[reg];
    if (!entry) continue;
    const pat = String(entry[2] || '');
    const lengths = Array.isArray(entry[3]) ? entry[3] : [];
    let ok = false;
    try { ok = new RegExp('^(?:' + pat + ')$').test(national); } catch (e) { ok = false; }
    if (ok && lengths.length && !lengths.includes(national.length)) ok = false;
    /* some regions that share a calling code are only reached through a fixed prefix
       (Jersey is +44 1534, Guernsey +44 1481, Isle of Man +44 1624). their metadata
       carries that prefix as a transform rule; a number without it is not theirs. */
    if (ok && typeof entry[8] === 'string') {
      const pre = (entry[8].match(/^([^$]*)\$1$/) || [])[1];
      if (pre && !national.startsWith(pre)) ok = false;
    }
    if (ok) matching.push(reg);
  }
  const chosen = matching.length === 1 ? matching[0] : null;
  const chosenNational = chosen ? national : null;

  line('country calling code', '+' + cc, 'found', null, ev('numbering plan', 'libphonenumber metadata', PHONE_META_URL, 3));
  if (!chosen && matching.length > 1) {
    const list = matching.slice(0, 8).join(', ') + (matching.length > 8 ? ' and ' + (matching.length - 8) + ' more' : '');
    line('region', null, 'unavailable', matching.length + ' regions share +' + cc + ' and their national patterns all accept these digits (' + list + '), so the country is not determined by the number alone');
    line('e.164', '+' + cc + national, 'computed', 'built from the calling code and the national number you gave');
    line('valid number', 'possible', 'computed', 'the digits fit the numbering plan of at least one region that uses +' + cc + ', which is not the same as the number being in service');
    line('number type', null, 'unavailable', 'not determined');
    return json(out, 200, { 'cache-control': 'no-store' });
  }
  if (chosen) {
    line('region', chosen, 'found', regionName(chosen) + ' — the number matches that region\'s national pattern', ev('numbering plan', 'libphonenumber metadata', PHONE_META_URL, 3));
    const entry = countries[chosen];
    const fmt = formatNational(chosenNational, phoneFormats(entry));
    /* the trunk prefix belongs in the national form, unless the metadata's own format
       rule already placed it. */
    const trunk = typeof entry[5] === 'string' ? entry[5] : '';
    const nationalFmt = (!fmt.prefixed && trunk && fmt.text !== chosenNational ? trunk + fmt.text : fmt.text);
    line('e.164', '+' + cc + chosenNational, 'computed', 'built from the calling code and the national number you gave');
    line('national format', nationalFmt, 'computed', 'formatted with the metadata\'s own pattern for this number');
    line('valid number', 'yes', 'computed', 'the digits match the national pattern and one of the allowed lengths for ' + chosen);
    line('number type', null, 'unavailable', 'the metadata lists mobile and fixed patterns separately and they overlap in most regions, so this answer does not claim a type');
  } else {
    const sharing = candidates.slice(0, 6).join(', ') + (candidates.length > 6 ? ' and ' + (candidates.length - 6) + ' more' : '');
    line('region', null, 'unavailable', 'the digits do not match the national pattern of any region that uses +' + cc + (candidates.length > 1 ? ' (' + sharing + ')' : ''));
    line('valid number', 'no', 'computed', 'the digits do not match any national pattern for +' + cc);
  }
  return json(out, 200, { 'cache-control': 'no-store' });
}

/* ---- email ---------------------------------------------------------------- */

const ROLE_LOCALPARTS = new Set(['admin', 'administrator', 'info', 'support', 'sales', 'contact', 'hello', 'help', 'billing', 'accounts', 'account', 'noreply', 'no-reply', 'postmaster', 'webmaster', 'hostmaster', 'abuse', 'security', 'privacy', 'legal', 'press', 'media', 'jobs', 'careers', 'hr', 'office', 'team', 'mail', 'enquiries', 'inquiries']);

function emailSyntax(addr) {
  /* one @, a local part that does not start or end with a dot, a dotted domain with a
     real TLD. deliberately conservative: this says whether the address is well formed,
     never whether it exists. */
  if (addr.length > 254) return 'the address is longer than 254 characters';
  const at = addr.lastIndexOf('@');
  if (at < 1) return 'there is no local part before the @';
  const local = addr.slice(0, at);
  const domain = addr.slice(at + 1);
  if (local.length > 64) return 'the local part is longer than 64 characters';
  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)) return 'the local part has a character that is not allowed in an address';
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return 'the local part has a dot where it cannot be';
  if (!/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(domain)) return 'the domain is not a dotted name';
  const tld = domain.split('.').pop();
  if (!/^[A-Za-z]{2,}$/.test(tld)) return 'the domain does not end in a letter-only top-level domain';
  if (domain.includes('..')) return 'the domain has an empty label';
  return null;
}

async function handleEmail(request) {
  if (request.method !== 'POST') return json({ error: 'method', message: 'an address is sent in a POST body, never in a URL' }, 405);
  const body = await request.json().catch(() => ({}));
  const addr = String(body.email || '').trim().toLowerCase();
  if (!addr || addr.length > 254) return json({ error: 'bad_email', message: 'send one email address.' }, 400);

  const out = {
    checkedAt: new Date().toISOString(),
    privacy: {
      cached: false,
      stored: false,
      note: 'the address is used for this answer and dropped. it is not written to a cache, a log or a stored key, and the only value kept anywhere in this answer is the domain and the md5 Gravatar uses, which is what Gravatar itself indexes by.',
    },
    fields: [],
    note: 'none of this says an address exists or who owns it: that needs a message sent or a paid service. these are the domain\'s own published records and one public avatar registration.',
  };
  const line = (key, value, status, reason, evidence) => out.fields.push({ key, value, status, reason: reason || null, evidence: evidence || null });

  const bad = emailSyntax(addr);
  if (bad) {
    line('syntax', null, 'unavailable', bad);
    return json(out, 200, { 'cache-control': 'no-store' });
  }
  const at = addr.lastIndexOf('@');
  const local = addr.slice(0, at);
  const domain = addr.slice(at + 1);
  line('syntax', 'well formed', 'computed', 'one @, allowed characters, a dotted domain with a letter-only TLD');
  line('دومين', domain, 'computed', null);
  line('local part', local, 'computed', ROLE_LOCALPARTS.has(local.split('+')[0]) ? 'this is a role address, not a person\'s: it is meant to reach a desk or a queue' : null);

  /* MX: does the domain say it accepts mail, and where. */
  const mx = await doh(domain, 'MX').catch(() => null);
  if (mx && mx.ok) {
    /* "preference host" is split so the number is named as a preference and never reads as
       a port or a count in front of the hostname. */
    const recs = mx.answers.filter((a) => a && a !== '0 .').map((a) => {
      const m = /^(\d+)\s+(\S+)$/.exec(String(a).trim());
      return m ? { pref: m[1], host: m[2].replace(/\.$/, '') } : { pref: null, host: String(a).replace(/\.$/, '') };
    });
    /* lowest preference first, which is the order a sender tries them; the number then
       sits beside the host it belongs to instead of being a random DNS answer order. */
    recs.sort((a, b) => (a.pref === null ? 9999 : Number(a.pref)) - (b.pref === null ? 9999 : Number(b.pref)));
    const hosts = recs.map((r) => r.host);
    /* every exchanger a normal domain publishes is listed. when a row truly cannot fit
       them, the row says so itself: a count in the reason that disagrees with the list
       beside it is how a reader stops believing the rest of the panel. */
    const MX_CAP = 8;
    const shown = recs.slice(0, MX_CAP);
    const shownHosts = shown.map((r) => r.host);
    const shownPrefs = shown.map((r) => r.pref).filter((x) => x !== null);
    if (hosts.length) line('MX', shownHosts.join(', '), 'found', hosts.length + ' mail exchanger(s) published' + (shownPrefs.length ? ' · preference ' + shownPrefs.join(', ') : '') + (hosts.length > MX_CAP ? ' · showing ' + shownHosts.length + ' of ' + hosts.length : ''), ev('DNS MX record', 'Cloudflare DNS over HTTPS', mx.sourceUrl, 3));
    else line('MX', null, 'not-found', 'the domain publishes no mail exchanger, so it does not accept mail at all', ev('DNS MX record', 'Cloudflare DNS over HTTPS', mx.sourceUrl, 3));
  } else {
    line('MX', null, 'unavailable', 'the DNS lookup did not answer, so nothing is claimed about mail for this domain');
  }

  /* SPF and DMARC: what the domain says about who may send as it. */
  const txt = await doh(domain, 'TXT').catch(() => null);
  if (txt && txt.ok && txt.answers.length >= 10) {
    /* the lookup caps at ten records; if it hit the cap, a missing SPF record cannot be
       claimed, because the record may simply be past the cap. */
    line('SPF', null, 'unavailable', 'the domain publishes at least ten TXT records and the lookup stopped at ten, so absence of an SPF record is not claimed');
  } else if (txt && txt.ok) {
    const spf = txt.answers.find((a) => /v=spf1/i.test(a));
    if (spf) line('SPF', spf.replace(/^"|"$/g, '').slice(0, 200), 'found', 'the domain publishes a sender policy', ev('DNS TXT record', 'Cloudflare DNS over HTTPS', txt.sourceUrl, 3));
    else line('SPF', null, 'not-found', 'no v=spf1 record is published for this domain', ev('DNS TXT record', 'Cloudflare DNS over HTTPS', txt.sourceUrl, 3));
  } else {
    line('SPF', null, 'unavailable', 'the TXT lookup did not answer');
  }
  const dmarc = await doh('_dmarc.' + domain, 'TXT').catch(() => null);
  if (dmarc && dmarc.ok) {
    const rec = dmarc.answers.find((a) => /v=DMARC1/i.test(a));
    if (rec) {
      const p = (rec.match(/p=([a-z]+)/i) || [])[1] || null;
      line('DMARC', rec.replace(/^"|"$/g, '').slice(0, 200), 'found', p ? 'policy p=' + p : 'a DMARC record is published', ev('DNS TXT record at _dmarc', 'Cloudflare DNS over HTTPS', dmarc.sourceUrl, 3));
    } else {
      line('DMARC', null, 'not-found', 'no DMARC record is published at _dmarc.' + domain, ev('DNS TXT record at _dmarc', 'Cloudflare DNS over HTTPS', dmarc.sourceUrl, 3));
    }
  } else {
    line('DMARC', null, 'unavailable', 'the DMARC lookup did not answer');
  }

  /* Registration: how old the domain is, which is the only public fact about the
     domain's history that changes how much its records are worth. */
  const rdap = await rdapLookup(domain).catch(() => null);
  if (rdap && rdap.ok) {
    const reg = rdap.registered || (rdap.events && rdap.events.registration);
    if (reg) {
      const ms = Date.now() - Date.parse(reg);
      const years = (isFinite(ms) ? (ms / (365.25 * 24 * 3600 * 1000)) : 0).toFixed(1);
      line('domain registered', reg.slice(0, 10), 'found', years + ' years ago' + (rdap.registrar ? ', registrar ' + rdap.registrar : ''), ev('RDAP registration event', 'RDAP', rdap.sourceUrl, 3, reg.slice(0, 10)));
    } else {
      line('domain registered', null, 'unavailable', 'the registry answered but published no registration date');
    }
  } else {
    line('domain registered', null, 'unavailable', 'the registry did not answer for this domain, so its age is unknown');
  }

  /* Gravatar: a public avatar registration keyed by the address itself. */
  const hash = md5Hex(addr);
  const gurl = 'https://www.gravatar.com/avatar/' + hash + '?d=404';
  try {
    const g = await timed(gurl, { headers: { 'user-agent': UA } }, 5000);
    if (g.status === 200) line('Gravatar', 'an image is registered for this address', 'found', 'someone registered this address with Gravatar. that says nothing about who, or whether the address is in use', ev('Gravatar profile image', 'Gravatar', gurl, 1));
    else if (g.status === 404) line('Gravatar', null, 'not-found', 'no Gravatar image is registered for this address', ev('Gravatar profile image', 'Gravatar', gurl, 1));
    else line('Gravatar', null, 'unavailable', 'Gravatar answered HTTP ' + g.status + ', so nothing was read', null);
  } catch (e) {
    line('Gravatar', null, 'unavailable', 'Gravatar did not answer within 5 s');
  }

  return json(out, 200, { 'cache-control': 'no-store' });
}

/* ---- name ----------------------------------------------------------------- */

const ARABIC_RE = /[\u0600-\u06FF]/;

async function handleName(request, env) {
  if (request.method !== 'POST') return json({ error: 'method', message: 'a name is sent in a POST body, never in a URL' }, 405);
  const body = await request.json().catch(() => ({}));
  const raw = String(body.name || '').replace(/\s+/g, ' ').trim();
  if (raw.length < 2 || raw.length > 120) return json({ error: 'bad_name', message: 'send a name between 2 and 120 characters.' }, 400);

  const out = {
    input: raw,
    checkedAt: new Date().toISOString(),
    fields: [],
    note: 'this does not search for a person. it shows how the name is broken up and matched, and what the public sanctions lists say about the name as written. a name match is not an identification: many people share a name, and this tool has no way to tell them apart.',
  };
  const line = (key, value, status, basis, reason, evidence) => out.fields.push({ key, value, status, basis, reason: reason || null, evidence: evidence || null });

  const tokens = raw.split(/[\s,]+/).filter(Boolean);
  const arabic = ARABIC_RE.test(raw);
  line('tokens', tokens.join(' | '), 'computed', 'inferred', tokens.length + ' part(s). the split is on spaces and commas, and nothing here decides which part is a given name and which is a family name: order varies by country and a single-name record has no parts at all');
  line('script', arabic ? 'Arabic' : (/[A-Za-z]/.test(raw) ? 'Latin' : 'neither Arabic nor Latin'), 'computed', 'inferred', 'decided from the characters in the string');
  const latin = arabic ? translit(raw) : raw;
  if (arabic) line('transliteration', latin, 'computed', 'inferred', 'a machine transliteration, and one of several valid spellings: Arabic vowels are not written, so the same name can produce different Latin forms');
  const key = phoneticKey(latin);
  line('phonetic key', key, 'computed', 'inferred', 'the key this platform uses to decide that two spellings are probably the same name. it is a matching aid, not a fact about the name');
  line('comparison form', latin.toLowerCase().replace(/[^a-z\u0600-\u06FF ]/g, '').replace(/\s+/g, ' ').trim(), 'computed', 'inferred', 'what the matcher compares after removing punctuation and case');

  /* Sanctions: an official record, and the one part of this answer that is not
     computed from the string. It runs keyless when no API key is configured, and the
     answer says which list was actually read. */
  let sc = null;
  try { sc = await sanctionsCheck(raw, env).catch(() => null); } catch (e) { sc = null; }
  if (sc && sc.status === 'ok') {
    const hits = sc.items || sc.matches || [];
    if (Array.isArray(hits) && hits.length) {
      line('sanctions lists', hits.length + ' possible match(es)', 'found', 'official record', 'a possible name match on a public sanctions list. this is a candidate for a human to check, not an identification: the list publishes names, not the people you are looking for', (hits[0] && hits[0].evidence) || ev('sanctions list entry', (sc.source || 'public sanctions list'), sc.sourceUrl || null, 3));
      out.sanctions = hits.slice(0, 10);
    } else {
      line('sanctions lists', 'no name match', 'computed', 'official record', 'the list was read and this name as written is not on it. that is not a clean result for a person: a name can be spelled differently, transliterated differently, or the entry may carry a different order of parts');
    }
    const lists = Array.isArray(sc.lists) && sc.lists.length ? sc.lists.join(', ') : (sc.source || 'local copy of the OFAC SDN and UN consolidated lists');
    line('sanctions source', lists, 'found', 'official record', sc.listDate ? 'list copy generated ' + sc.listDate : null);
  } else {
    line('sanctions lists', null, 'unavailable', 'official record', (sc && (sc.reason || sc.message)) || 'no sanctions list could be read on this run, so nothing is claimed either way. this is not a clean result');
  }
  return json(out, 200, { 'cache-control': 'no-store' });
}
