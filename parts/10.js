
/* ============================================================
   10. extra public sources.
   Each one is free or free-key, each returns its own sourced line
   with a date, and a source that cannot run prints NOT RUN with
   its link. Nothing here is a paid dataset, and nothing here reads
   a private profile.
   ============================================================ */

function xsItem(id, name, status, detail, sourceUrl, items, reason) {
  return { id, name, status, detail: detail || null, sourceUrl: sourceUrl || null, items: items || [], reason: reason || null };
}

async function xsCrtSh(domain) {
  const page = 'https://crt.sh/?q=' + encodeURIComponent(domain);
  /* crt.sh answers 502 under load often enough that one retry is worth it, with the
     Identity form it prefers */
  const urls = [
    'https://crt.sh/?q=' + encodeURIComponent(domain) + '&output=json&exclude=expired',
    'https://crt.sh/?Identity=' + encodeURIComponent('%' + domain) + '&output=json&exclude=expired',
  ];
  try {
    let res = null;
    for (const u of urls) {
      res = await timed(u, { headers: { accept: 'application/json' } }, 11000);
      if (res.ok) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    if (!res || !res.ok) return xsItem('crtsh', 'crt.sh certs', 'failed', null, page, [], 'crt.sh refused the request (HTTP ' + (res ? res.status : 'no answer') + ') — it is often overloaded. the link opens the same search by hand.');
    const text = (await res.text()).slice(0, 60000);
    let rows = [];
    try { rows = JSON.parse(text); } catch (e) { rows = []; }
    if (!Array.isArray(rows) || !rows.length) return xsItem('crtsh', 'crt.sh certs', 'none', 'no certificate rows returned', 'https://crt.sh/?q=' + encodeURIComponent(domain));
    const issuers = {};
    let first = null;
    const names = new Set();
    for (const r of rows.slice(0, 400)) {
      const iss = String(r.issuer_name || '').split('\n').map((x) => x.trim()).filter(Boolean).join(' / ').slice(0, 60);
      if (iss) issuers[iss] = (issuers[iss] || 0) + 1;
      const nb = r.not_before ? String(r.not_before).slice(0, 10) : null;
      if (nb && (!first || nb < first)) first = nb;
      String(r.name_value || '').split('\n').forEach((n) => { if (n && n.length < 80) names.add(n.toLowerCase()); });
    }
    const topIssuers = Object.keys(issuers).sort((a, b) => issuers[b] - issuers[a]).slice(0, 2);
    const subs = [...names].filter((n) => n.endsWith('.' + domain)).slice(0, 6);
    const detail = rows.length + ' certificate(s)' + (first ? ' · earliest ' + first : '') + (topIssuers.length ? ' · issuer ' + topIssuers.join(', ') : '');
    const items = subs.map((s) => ({ text: 'subdomain in the certificate log: ' + s }));
    return xsItem('crtsh', 'crt.sh certs', 'found', detail, 'https://crt.sh/?q=' + encodeURIComponent(domain), items, subs.length ? 'subdomains seen in public certificates — worth checking they are the entity own' : null);
  } catch (e) {
    return xsItem('crtsh', 'crt.sh certs', 'failed', null, 'https://crt.sh/?q=' + encodeURIComponent(domain), [], 'crt.sh did not answer in time.');
  }
}

async function xsVirusTotal(domain, env) {
  const key = env && env.VIRUSTOTAL_API_KEY;
  const link = 'https://www.virustotal.com/gui/domain/' + domain;
  if (!key) return xsItem('virustotal', 'VirusTotal', 'unavailable', null, link, [], 'not run: VirusTotal needs a free API key that is not set. open the link to check the domain yourself.');
  try {
    const r = await getJSON('https://www.virustotal.com/api/v3/domains/' + encodeURIComponent(domain), { headers: { 'x-apikey': key } }, 10000);
    if (!r.ok || !r.data || !r.data.data) return xsItem('virustotal', 'VirusTotal', 'failed', null, link, [], 'VirusTotal refused the request (HTTP ' + r.status + ').');
    const a = r.data.data.attributes || {};
    const stats = a.last_analysis_stats || {};
    const detail = 'malicious ' + (stats.malicious || 0) + ' · suspicious ' + (stats.suspicious || 0) + ' · harmless ' + (stats.harmless || 0) + (a.creation_date ? ' · created ' + new Date(a.creation_date * 1000).toISOString().slice(0, 10) : '');
    return xsItem('virustotal', 'VirusTotal', 'found', detail, link);
  } catch (e) {
    return xsItem('virustotal', 'VirusTotal', 'failed', null, link, [], 'VirusTotal did not answer.');
  }
}

async function xsCompaniesHouse(name, env) {
  const link = 'https://find-and-update.company-information.service.gov.uk/search?q=' + encodeURIComponent(name);
  const key = env && env.COMPANIES_HOUSE_API_KEY;
  if (!key) return xsItem('companieshouse', 'Companies House', 'unavailable', null, link, [], 'not run: the UK register needs a free API key that is not set. open the link to search by hand.');
  try {
    const r = await getJSON('https://api.company-information.service.gov.uk/search/companies?q=' + encodeURIComponent(name) + '&items_per_page=5', { headers: { authorization: 'Basic ' + btoa(key + ':') } }, 10000);
    if (!r.ok || !r.data) return xsItem('companieshouse', 'Companies House', 'failed', null, link, [], 'Companies House refused the request (HTTP ' + r.status + ').');
    const items = (r.data.items || []).slice(0, 5).map((c) => ({
      text: c.title + (c.company_number ? ' · ' + c.company_number : '') + (c.company_status ? ' · ' + c.company_status : ''),
      url: c.company_number ? 'https://find-and-update.company-information.service.gov.uk/company/' + c.company_number : link,
      date: c.date_of_creation || null,
    }));
    return xsItem('companieshouse', 'Companies House', items.length ? 'found' : 'none', items.length + ' match(es) on the UK register', link, items);
  } catch (e) {
    return xsItem('companieshouse', 'Companies House', 'failed', null, link, [], 'Companies House did not answer.');
  }
}

async function xsOpenCorporates(name, env) {
  const link = 'https://opencorporates.com/companies?q=' + encodeURIComponent(name);
  const key = env && env.OPENCORPORATES_API_KEY;
  if (!key) return xsItem('opencorporates', 'OpenCorporates', 'unavailable', null, link, [], 'not run: the OpenCorporates API needs a key (their free tier now requires one) and none is set. open the link to search by hand.');
  try {
    const r = await getJSON('https://api.opencorporates.com/v0.4/companies/search?q=' + encodeURIComponent(name) + '&per_page=5&api_token=' + encodeURIComponent(key), {}, 10000);
    if (!r.ok || !r.data) return xsItem('opencorporates', 'OpenCorporates', 'failed', null, link, [], 'OpenCorporates refused the request (HTTP ' + r.status + ').');
    const rows = (r.data.results && r.data.results.companies) || [];
    const items = rows.slice(0, 5).map((x) => ({ text: x.company.name + ' · ' + x.company.jurisdiction_code + (x.company.company_number ? ' · ' + x.company.company_number : ''), url: x.company.opencorporates_url || link, date: x.company.incorporation_date || null }));
    return xsItem('opencorporates', 'OpenCorporates', items.length ? 'found' : 'none', items.length + ' match(es) across registers', link, items);
  } catch (e) {
    return xsItem('opencorporates', 'OpenCorporates', 'failed', null, link, [], 'OpenCorporates did not answer.');
  }
}

async function xsSecEdgar(name) {
  const link = 'https://efts.sec.gov/LATEST/search-index?q=' + encodeURIComponent('"' + name + '"');
  const browse = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&company=' + encodeURIComponent(name) + '&type=&dateb=&owner=include&count=10&output=atom';
  try {
    const res = await timed(browse, { headers: { 'user-agent': 'FARKO/1.0 (farloko19@gmail.com)', accept: 'application/atom+xml,application/xml,text/xml' } }, 10000);
    if (!res.ok) return xsItem('sec', 'SEC EDGAR (US)', 'failed', null, 'https://www.sec.gov/edgar/search/#/q=' + encodeURIComponent('"' + name + '"'), [], 'EDGAR refused the request (HTTP ' + res.status + ').');
    const xml = (await res.text()).slice(0, 200000);
    const entries = (xml.match(/<entry>/g) || []).length;
    const titles = [...xml.matchAll(/<title>([^<]{3,120})<\/title>/g)].map((m) => m[1]).slice(0, 3);
    const dates = [...xml.matchAll(/<filing-date>([^<]+)<\/filing-date>/g)].map((m) => m[1]).slice(0, 3);
    if (!entries) return xsItem('sec', 'SEC EDGAR (US)', 'none', 'no US registrant found under this name', 'https://www.sec.gov/edgar/search/#/q=' + encodeURIComponent('"' + name + '"'));
    return xsItem('sec', 'SEC EDGAR (US)', 'found', entries + ' filing(s)', 'https://www.sec.gov/edgar/search/#/q=' + encodeURIComponent('"' + name + '"'),
      titles.map((t, i) => ({ text: t, date: dates[i] || null })));
  } catch (e) {
    return xsItem('sec', 'SEC EDGAR (US)', 'failed', null, 'https://www.sec.gov/edgar/search/#/q=' + encodeURIComponent('"' + name + '"'), [], 'EDGAR did not answer.');
  }
}

async function xsTelegram(report) {
  const tg = ((report.socials || []).find((s) => s.platform === 'telegram') || {}).handle || null;
  const link = tg ? 'https://t.me/s/' + tg : 'https://t.me/s/';
  if (!tg) return xsItem('telegram', 'Telegram public channel', 'unavailable', null, link, [], 'not run: no public t.me channel was found on the entity own pages. nothing is guessed from the name.');
  try {
    const res = await timed(link, { headers: { 'user-agent': CLIENT_UA } }, 9000);
    if (!res.ok) return xsItem('telegram', 'Telegram public channel', 'failed', null, link, [], 'Telegram did not serve the public preview (HTTP ' + res.status + ').');
    const html = (await res.text()).slice(0, 200000);
    const title = (html.match(/<meta property="og:title" content="([^"]{2,120})"/) || [])[1] || null;
    const desc = (html.match(/<meta property="og:description" content="([^"]{2,200})"/) || [])[1] || null;
    return xsItem('telegram', 'Telegram public channel', title ? 'found' : 'none', [title, desc].filter(Boolean).join(' · ') || 'channel page served without a title', link);
  } catch (e) {
    return xsItem('telegram', 'Telegram public channel', 'failed', null, link, [], 'Telegram did not answer.');
  }
}

async function xsMastodon(name) {
  const link = 'https://mastodon.social/search?q=' + encodeURIComponent(name);
  try {
    const r = await getJSON('https://mastodon.social/api/v2/search?q=' + encodeURIComponent(name) + '&type=accounts&limit=3', {}, 9000);
    if (r.status === 401 || r.status === 403) return xsItem('mastodon', 'Mastodon search', 'unavailable', null, link, [], 'not run: the public search API now requires a token. open the link to search by hand.');
    if (!r.ok || !r.data) return xsItem('mastodon', 'Mastodon search', 'failed', null, link, [], 'Mastodon refused the request (HTTP ' + r.status + ').');
    const accs = (r.data.accounts || []).slice(0, 3);
    return xsItem('mastodon', 'Mastodon search', accs.length ? 'found' : 'none', accs.length + ' account(s) matching the name',
      link, accs.map((a) => ({ text: a.acct + (a.display_name ? ' · ' + a.display_name : ''), url: a.url })), 'name matches only — the identity is not verified');
  } catch (e) {
    return xsItem('mastodon', 'Mastodon search', 'failed', null, link, [], 'Mastodon did not answer.');
  }
}

async function xsHosting(domain, env) {
  const link = 'https://ipinfo.io/' + domain;
  try {
    const a = await doh(domain, 'A');
    const ip = (a.answers || []).map((x) => (x.match(/\d+\.\d+\.\d+\.\d+/) || [])[0]).filter(Boolean)[0];
    if (!ip) return xsItem('hosting', 'Hosting and ASN', 'none', 'no A record, so there is no address to look up', link);
    const UA = { 'user-agent': CLIENT_UA, accept: 'application/json' };

    /* 1. the IP registry record: keyless, and it names the network and the country */
    const rdapUrls = ['https://rdap.org/ip/' + ip, 'https://rdap.arin.net/registry/ip/' + ip];
    for (const rdapUrl of rdapUrls) {
    try {
      const rd = await getJSON(rdapUrl, { headers: { 'user-agent': CLIENT_UA, accept: 'application/rdap+json, application/json' } }, 10000);
      if (rd.ok && rd.data && (rd.data.name || rd.data.handle || rd.data.country || (rd.data.entities || []).length)) {
        const d = rd.data;
        const handles = [];
        const stack = [...(d.entities || [])];
        while (stack.length && handles.length < 3) {
          const e = stack.shift();
          if (e && e.handle) handles.push(String(e.handle));
          if (e && e.entities) stack.push(...e.entities);
        }
        const detail = [ip, d.country, d.name || (d.handle ? 'network ' + d.handle : null), handles.find((h) => /AS\d+|NET$|LLC|INC|LTD/i.test(h)) || null]
          .filter(Boolean).join(' · ');
        return xsItem('hosting', 'Hosting and ASN', 'found', detail, rdapUrl, [], 'hosting country and network come from the IP registry record for the العنوان اللي الدومين بيوصّل له');
      }
    } catch (e) {}
    }

    /* 2. a keyless address lookup */
    try {
      const w = await getJSON('https://ipwho.is/' + ip, { headers: UA }, 9000);
      if (w.ok && w.data && w.data.success !== false) {
        const d = w.data;
        const conn = d.connection || {};
        const detail = [ip, d.country, conn.org || conn.isp, conn.asn ? 'AS' + conn.asn : null].filter(Boolean).join(' · ');
        return xsItem('hosting', 'Hosting and ASN', 'found', detail, 'https://ipwho.is/' + ip);
      }
    } catch (e) {}

    /* 3. ipinfo, with the free token when one is set */
    const token = env && env.IPINFO_TOKEN;
    try {
      const r = await getJSON('https://ipinfo.io/' + ip + '/json' + (token ? '?token=' + encodeURIComponent(token) : ''), { headers: UA }, 9000);
      if (r.ok && r.data && !r.data.error) {
        const d = r.data;
        return xsItem('hosting', 'Hosting and ASN', 'found', [ip, d.country, d.org].filter(Boolean).join(' · '), 'https://ipinfo.io/' + ip);
      }
    } catch (e) {}

    return xsItem('hosting', 'Hosting and ASN', 'failed', null, 'https://ipinfo.io/' + ip, [], 'the address lookups refused the request. the domain resolves to ' + ip + ', which is what the registry record would name.');
  } catch (e) {
    return xsItem('hosting', 'Hosting and ASN', 'failed', null, link, [], 'the address lookup did not answer.');
  }
}


/* ---------------------------------------------------------------- reputation
   What the public says, in three keyless signals. No review platform that
   sells placements, no scraped star rating, no invented score: GDELT counts
   published articles, Hacker News counts its own threads, and Scamadviser is
   quoted as its own verdict with a link, never restated as ours. */

function xsDecode(t) {
  return String(t || '')
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function xsGdeltDate(v) {
  const s = String(v || '');
  return /^\d{8}/.test(s) ? s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) : null;
}

async function xsReputation(name, domain) {
  const link = 'https://hn.algolia.com/api/v1/search?query=' + encodeURIComponent(String(name || '')) + '&tags=story';
  const q = String(name || '').trim();
  if (!q) return xsItem('reputation', 'Reputation', 'none', null, link, [], 'no name to search.');
  const items = [];
  const parts = [];
  const reasons = [];
  let answered = false;

  /* GDELT was tried here and dropped: it allows one request every five seconds
     per address, and a shared worker egress trips that constantly. A source that
     mostly answers "rate limited" is worse than no source, so the news count
     comes from the news section and this line stays quiet about it. */

  /* 2. Hacker News, through its own public search */
  try {
    const r = await getJSON('https://hn.algolia.com/api/v1/search?query=' + encodeURIComponent(q) + '&tags=story&hitsPerPage=3', { headers: { 'user-agent': CLIENT_UA, accept: 'application/json' } }, 10000);
    if (r.ok && r.data) {
      answered = true;
      const n = Number(r.data.nbHits || 0);
      parts.push(n + ' Hacker News hit(s)');
      if (!n) reasons.push('no Hacker News story names this entity.');
      for (const h of (r.data.hits || []).slice(0, 2)) {
        const t = xsDecode(h.title || h.story_title || '');
        if (!t) continue;
        items.push({ text: 'Hacker News: ' + t.slice(0, 120) + ' — https://news.ycombinator.com/item?id=' + (h.objectID || '') });
      }
    } else reasons.push('Hacker News did not answer.');
  } catch (e) { reasons.push('Hacker News did not answer.'); }

  /* 3. Scamadviser, quoted as its own verdict, only when a domain is known */
  if (domain) {
    try {
      const res = await timed('https://www.scamadviser.com/check-website/' + encodeURIComponent(domain), { headers: { 'user-agent': CLIENT_UA } }, 12000);
      if (res.ok) {
        answered = true;
        const html = xsDecode((await res.text()).slice(0, 200000));
        /* the domain itself contains dots, so stop at the closing tag rather than at a full stop */
        const m = html.match(/In summary, we think ([^<]{0,200})/i) || html.match(/(why does [^<]{0,60} have an? [^<]{0,90} trust score)/i);
        if (m) {
          parts.push('Scamadviser publishes its own verdict');
          const said = m[1].replace(/\s+/g, ' ').replace(/[\s."]+$/, '').trim();
          items.push({ text: 'Scamadviser, in its own words: "' + said + '." — not our assessment' });
        } else reasons.push('Scamadviser answered but its verdict was not in the page.');
      } else reasons.push('Scamadviser refused the request (HTTP ' + res.status + ').');
    } catch (e) { reasons.push('Scamadviser did not answer.'); }
  }

  reasons.push('Google and Meta reviews are paid data and are not read; no star rating is shown.');

  if (!items.length) {
    return xsItem('reputation', 'Reputation', answered ? 'none' : 'unavailable', answered ? parts.join(' · ') : null, link, [],
      reasons.join(' ') || 'no public reputation signal could be read.');
  }
  return xsItem('reputation', 'Reputation', 'found', parts.join(' · '), link, items, reasons.join(' ') || null);
}

/* ------------------------------------------------------- Egyptian registers
   There is no public, keyless per-company lookup in Egypt. The commercial
   register, the ITIDA company portal and the exchange each need an account,
   so this line states the routes and refuses to invent an entry. */
async function xsEgyptRegistry(name) {
  const links = 'https://www.gafi.gov.eg/English/Pages/default.aspx';
  const items = [
    { text: 'commercial register, through GAFI: a per-company lookup needs an account — https://www.gafi.gov.eg' },
    { text: 'ITIDA company portal: login only, no public company page — https://ucp.itida.gov.eg/company/login-landing' },
    { text: 'EGX (the Egyptian exchange): lists only listed companies, and its site answers only its own app — https://www.egx.com.eg' },
  ];
  return xsItem('egyptregister', 'Egypt register', 'unavailable', null, links, items,
    'Egypt has no public keyless register endpoint. these three official routes each need an account or a subscription, so nothing was read and nothing is claimed about ' + String(name || 'this entity') + '.');
}

async function extraSources(report, env) {
  const domain = (report.domain && report.domain.domain) || null;
  const name = (report.entity && (report.entity.nameEn || report.entity.name)) || report.meta.query;
  const jobs = [];
  if (domain) {
    /* wayback and urlscan used to run here as well as in the connector list, so the same source
       was asked twice per report and only the connector's copy was ever printed. The extra
       subrequests bought a count and nothing a reader could see. */
    jobs.push(xsCrtSh(domain));
    jobs.push(xsVirusTotal(domain, env));
    jobs.push(xsHosting(domain, env));
  }
  jobs.push(xsCompaniesHouse(name, env));
  jobs.push(xsOpenCorporates(name, env));
  jobs.push(xsSecEdgar(name));
  jobs.push(xsTelegram(report));
  jobs.push(xsMastodon(name));
  if (domain) jobs.push(xsCommonCrawl(domain));
  jobs.push(xsArabicWiki(name));
  jobs.push(xsReputation(name, domain));
  jobs.push(xsEgyptRegistry(name));
  const settled = await Promise.allSettled(jobs);
  const out = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value) out.push(s.value);
    else out.push(xsItem('unknown', 'source', 'failed', null, null, [], 'this source did not answer.'));
  }
  return out;
}

async function xsCommonCrawl(domain) {
  const link = 'https://index.commoncrawl.org/collinfo.json';
  try {
    const info = await getJSON(link, { headers: { 'user-agent': CLIENT_UA, accept: 'application/json' } }, 9000);
    if (!info.ok || !Array.isArray(info.data) || !info.data.length) {
      return xsItem('commoncrawl', 'Common Crawl index', 'failed', null, 'https://commoncrawl.org/cc-index/', [], 'the index list did not answer.');
    }
    const latest = info.data[0];
    const idx = latest['cdx-api'] || latest.id;
    const q = String(idx).replace(/\/$/, '') + '?url=' + encodeURIComponent(domain) + '&matchType=domain&output=json&limit=2';
    let res = await timed(q, { headers: { 'user-agent': CLIENT_UA } }, 10000);
    if (!res.ok) {
      await new Promise((r) => setTimeout(r, 900));
      res = await timed(q, { headers: { 'user-agent': CLIENT_UA } }, 12000);
    }
    if (!res.ok) return xsItem('commoncrawl', 'Common Crawl index', 'failed', null, 'https://index.commoncrawl.org/', [], 'the crawl index refused the request (HTTP ' + res.status + ') — it answers with a gateway error under load. the link opens the same index by hand.');
    const text = (await res.text()).slice(0, 20000);
    const rows = text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
    if (!rows.length) return xsItem('commoncrawl', 'Common Crawl index', 'none', 'not present in the latest crawl index', 'https://index.commoncrawl.org/');
    const r0 = rows[0];
    const stamp = r0.timestamp ? r0.timestamp.slice(0, 4) + '-' + r0.timestamp.slice(4, 6) + '-' + r0.timestamp.slice(6, 8) : null;
    return xsItem('commoncrawl', 'Common Crawl index', 'found',
      (latest.id || 'latest crawl') + (stamp ? ' · seen ' + stamp : '') + (r0.status ? ' · HTTP ' + r0.status : ''),
      String(idx).replace(/\/$/, '') + '?url=' + encodeURIComponent(domain) + '&matchType=domain',
      [], 'the open web crawl, independent of the search provider');
  } catch (e) {
    return xsItem('commoncrawl', 'Common Crawl index', 'failed', null, 'https://index.commoncrawl.org/', [], 'the crawl index did not answer.');
  }
}

async function xsArabicWiki(name) {
  const search = 'https://ar.wikipedia.org/w/api.php?action=query&list=search&srsearch=' + encodeURIComponent(name) + '&srlimit=3&format=json&origin=*';
  try {
    const s = await getJSON(search, { headers: { 'user-agent': CLIENT_UA } }, 9000);
    if (!s.ok || !s.data) return xsItem('arwiki', 'Arabic Wikipedia', 'failed', null, 'https://ar.wikipedia.org/w/index.php?search=' + encodeURIComponent(name), [], 'the Arabic Wikipedia API did not answer.');
    const hits = ((s.data.query && s.data.query.search) || []).slice(0, 3);
    if (!hits.length) return xsItem('arwiki', 'Arabic Wikipedia', 'none', 'no Arabic article carries this name', 'https://ar.wikipedia.org/w/index.php?search=' + encodeURIComponent(name));
    const items = hits.map((h) => ({
      text: h.title + ' — ' + String(h.snippet || '').replace(/<[^>]+>/g, '').slice(0, 140),
      url: 'https://ar.wikipedia.org/wiki/' + encodeURIComponent(h.title.replace(/ /g, '_')),
      date: h.timestamp ? String(h.timestamp).slice(0, 10) : null,
    }));
    return xsItem('arwiki', 'Arabic Wikipedia', 'found', hits.length + ' Arabic article(s) matching the name', 'https://ar.wikipedia.org/w/index.php?search=' + encodeURIComponent(name), items, 'an article is a name match, not proof of identity');
  } catch (e) {
    return xsItem('arwiki', 'Arabic Wikipedia', 'failed', null, 'https://ar.wikipedia.org/w/index.php?search=' + encodeURIComponent(name), [], 'Arabic Wikipedia did not answer.');
  }
}

/* ---------------------------------------------------------- engine probe
   Which free search engines actually answer a request from inside the worker.
   Each one gets a short budget and is asked once; an engine that refuses is
   recorded as refused, never retried, and never allowed to look like a source
   that searched and found nothing. */
const PROBE_ENGINES = [
  ['duckduckgo', 'DuckDuckGo HTML', 'https://html.duckduckgo.com/html/?q=%s'],
  ['mojeek', 'Mojeek', 'https://www.mojeek.com/search?q=%s'],
  ['marginalia', 'Marginalia', 'https://search.marginalia.nu/search?query=%s'],
  ['brave', 'Brave HTML', 'https://search.brave.com/search?q=%s'],
  ['startpage', 'Startpage', 'https://www.startpage.com/sp/search?query=%s'],
  ['yandex', 'Yandex', 'https://yandex.com/search/?text=%s'],
  ['bing', 'Bing HTML', 'https://www.bing.com/search?q=%s'],
  ['searxbe', 'SearXNG (searx.be)', 'https://searx.be/search?q=%s'],
  ['searxng', 'SearXNG (searxng.site)', 'https://searxng.site/search?q=%s'],
  ['commoncrawl', 'Common Crawl index', 'https://index.commoncrawl.org/CC-MAIN-2025-05-index?url=%s&output=json'],
];

function countLinks(html, engine) {
  const m = String(html || '');
  const patterns = {
    duckduckgo: /class="result__a"/g,
    mojeek: /class="ob"/g,
    marginalia: /class="card search-result"|<h2><a /g,
    brave: /data-type="web"/g,
    startpage: /class="w-gl__result"/g,
    yandex: /class="OrganicTitle|serp-item/g,
    bing: /class="b_algo"/g,
    searxbe: /class="result"|<article class="result/g,
    searxng: /class="result"|<article class="result/g,
    commoncrawl: /"url":/g,
  };
  const re = patterns[engine];
  return re ? (m.match(re) || []).length : 0;
}

async function probeEngines(q) {
  const query = String(q || 'jumia').trim();
  const results = await Promise.all(PROBE_ENGINES.map(async ([id, name, tpl]) => {
    const url = tpl.replace('%s', encodeURIComponent(query));
    const started = Date.now();
    try {
      const res = await timed(url, { headers: { 'user-agent': CLIENT_UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' } }, 6000);
      const text = res.ok ? (await res.text()).slice(0, 400000) : '';
      const n = res.ok ? countLinks(text, id) : 0;
      const ext = [...text.matchAll(/href="(https?:\/\/[^"]+|\/url\?q=[^"]+)"/g)]
        .map((m) => m[1])
        .filter((u) => !/\b(duckduckgo|mojeek|marginalia|brave|startpage|yandex|bing|searx|google|w3\.org|schema\.org|creativecommons)\b/.test(u));
      return { id, name, url, status: res.ok ? 'answered' : 'refused', http: res.status, ms: Date.now() - started, hits: n, bytes: text.length, external: ext.length, sample: ext.slice(0, 3), note: res.ok && !n ? 'answered but no results parsed' : null };
    } catch (e) {
      const aborted = String(e && e.name) === 'AbortError' || /abort|timeout/i.test(String(e));
      return { id, name, url, status: aborted ? 'timed-out' : 'error', http: null, ms: Date.now() - started, hits: 0, note: String(e && e.message ? e.message : e).slice(0, 120) };
    }
  }));
  return results;
}

/* Tavily documents a keyless access mode: no account, no key, rate-limited.
   Asked with the header it names, and judged on what comes back. */
async function probeTavily(q) {
  const started = Date.now();
  try {
    const res = await timed('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tavily-access-mode': 'keyless', accept: 'application/json' },
      body: JSON.stringify({ query: q, max_results: 10 }),
    }, 8000);
    const text = res.ok ? (await res.text()).slice(0, 200000) : '';
    let data = null;
    try { data = JSON.parse(text); } catch (e) {}
    const items = (data && data.results) || [];
    return {
      id: 'tavily', name: 'Tavily (keyless)', url: 'https://api.tavily.com/search',
      status: budgetAnswer(res) ? 'not-asked-budget' : res.ok ? (items.length ? 'answered' : 'answered-empty') : (res.status === 429 ? 'rate-limited' : 'refused'),
      http: res.status, ms: Date.now() - started, hits: items.length,
      shape: items[0] ? Object.keys(items[0]) : null,
      sample: items.slice(0, 2).map((r) => ({ title: String(r.title || '').slice(0, 90), url: r.url, hasContent: Boolean(r.content) })),
      note: res.ok ? null : text.slice(0, 160),
    };
  } catch (e) {
    return { id: 'tavily', name: 'Tavily (keyless)', status: 'error', http: null, ms: Date.now() - started, hits: 0, note: String(e && e.message ? e.message : e).slice(0, 120) };
  }
}

async function probeExtras(q) {
  const query = String(q || 'jumia');
  const out = [];
  out.push(await probeTavily(query));
  /* DuckDuckGo lite and a SearXNG that advertises JSON */
  for (const [id, name, url, json] of [
    ['ddg-lite', 'DuckDuckGo lite', 'https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(query), false],
    ['searx-json', 'SearXNG JSON (searx.be)', 'https://searx.be/search?q=' + encodeURIComponent(query) + '&format=json', true],
  ]) {
    const started = Date.now();
    try {
      const res = await timed(url, { headers: { 'user-agent': CLIENT_UA, accept: json ? 'application/json' : 'text/html' } }, 6000);
      const text = res.ok ? (await res.text()).slice(0, 300000) : '';
      const n = json ? (() => { try { return (JSON.parse(text).results || []).length; } catch (e) { return 0; } })() : countLinks(text, 'duckduckgo');
      out.push({ id, name, url, status: budgetAnswer(res) ? 'not-asked-budget' : res.ok ? (n ? 'answered' : 'answered-empty') : (res.status === 429 ? 'rate-limited' : 'refused'), http: budgetAnswer(res) ? null : res.status, ms: Date.now() - started, hits: n, bytes: text.length });
    } catch (e) {
      out.push({ id, name, url, status: 'timed-out', http: null, ms: Date.now() - started, hits: 0 });
    }
  }
  return out;
}

/* --------------------------------------------------- connector probe
   One request per source, short budget, no retries. What answers is recorded;
   what refuses is recorded as refused. Nothing here decides anything. */
async function probeConnectors(q) {
  const name = String(q || 'fawry').trim();
  const domain = /\.[a-z]{2,}$/i.test(name) ? name : name.replace(/\s+/g, '') + '.com';
  const enc = encodeURIComponent;
  const jobs = [
    ['overpass', 'Overpass (OSM)', 'POST', 'https://overpass-api.de/api/interpreter',
      'data=' + enc('[out:json][timeout:8];node["name"~"' + name.replace(/"/g, '') + '",i](around:20000,30.0444,31.2357);out 5;'),
      'application/x-www-form-urlencoded',
      (t) => { try { return (JSON.parse(t).elements || []).length; } catch (e) { return 0; } }],
    ['shodan-idb', 'Shodan InternetDB', 'GET', 'https://internetdb.shodan.io/104.17.194.6', null, null,
      (t) => { try { const d = JSON.parse(t); return (d.ports || []).length; } catch (e) { return 0; } }],
    ['rdap', 'RDAP (rdap.org)', 'GET', 'https://rdap.org/domain/' + enc(domain), null, null,
      (t) => { try { const d = JSON.parse(t); return d.ldhName ? 1 : 0; } catch (e) { return 0; } }],
    ['wikidata', 'Wikidata SPARQL', 'GET', 'https://query.wikidata.org/sparql?format=json&query=' + enc('SELECT ?item WHERE { ?item rdfs:label "' + name + '"@en . } LIMIT 5'), null, null,
      (t) => { try { return (JSON.parse(t).results.bindings || []).length; } catch (e) { return 0; } }],
    ['icij', 'ICIJ Offshore Leaks', 'GET', 'https://offshoreleaks.icij.org/api/search?q=' + enc(name), null, null,
      (t) => { try { const d = JSON.parse(t); return (d.results || d.data || []).length; } catch (e) { return 0; } }],
    ['opencorporates', 'OpenCorporates', 'GET', 'https://api.opencorporates.com/v0.4/companies/search?q=' + enc(name), null, null,
      (t) => { try { return ((JSON.parse(t).results || {}).companies || []).length; } catch (e) { return 0; } }],
    ['companieshouse', 'Companies House', 'GET', 'https://api.company-information.service.gov.uk/search/companies?q=' + enc(name), null, null,
      (t) => { try { return (JSON.parse(t).items || []).length; } catch (e) { return 0; } }],
    ['sec-edgar', 'SEC EDGAR full text', 'GET', 'https://efts.sec.gov/LATEST/search-index?q=' + enc('"' + name + '"'), null, null,
      (t) => { try { const d = JSON.parse(t); return ((d.hits || {}).total || {}).value || 0; } catch (e) { return 0; } }],
    ['pypi', 'PyPI', 'GET', 'https://pypi.org/pypi/' + enc(name.toLowerCase().replace(/\s+/g, '-')) + '/json', null, null,
      (t) => { try { return JSON.parse(t).info ? 1 : 0; } catch (e) { return 0; } }],
    ['npm', 'npm registry', 'GET', 'https://registry.npmjs.org/' + enc(name.toLowerCase().replace(/\s+/g, '-')), null, null,
      (t) => { try { const d = JSON.parse(t); return d.name ? 1 : 0; } catch (e) { return 0; } }],
  ];
  const out = await Promise.all(jobs.map(async ([id, label, method, url, body, ctype, count]) => {
    const started = Date.now();
    try {
      const res = await timed(url, {
        method,
        headers: { 'user-agent': CLIENT_UA, accept: 'application/json, text/plain;q=0.9', ...(ctype ? { 'content-type': ctype } : {}) },
        ...(body ? { body } : {}),
      }, 8000);
      const text = res.ok ? (await res.text()).slice(0, 200000) : '';
      const n = res.ok ? count(text) : 0;
      return { id, label, url, status: budgetAnswer(res) ? 'not-asked-budget' : res.ok ? (n ? 'answered' : 'answered-empty') : (res.status === 429 ? 'rate-limited' : 'refused'), http: budgetAnswer(res) ? null : res.status, ms: Date.now() - started, hits: n };
    } catch (e) {
      const aborted = String(e && e.name) === 'AbortError' || /abort|timeout/i.test(String(e));
      return { id, label, url, status: aborted ? 'timed-out' : 'error', http: null, ms: Date.now() - started, hits: 0, note: String(e && e.message ? e.message : e).slice(0, 90) };
    }
  }));
  return out;
}
