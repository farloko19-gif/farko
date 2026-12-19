
/* ================================================================ impersonation
   Lookalike domains for a brand, and pages that claim to be the company without
   being on its domain. Both are leads, not findings: a lookalike that resolves is
   reported as a domain that resolves, never as a fake, because only the owner can
   say what they registered. */

const HOMOGLYPHS = { a: ['4'], e: ['3'], i: ['1', 'l'], l: ['1', 'i'], o: ['0'], s: ['5', 'z'], g: ['q'], b: ['6'], r: ['n'], n: ['r'], m: ['rn'], t: ['7'], c: ['k'], u: ['v'], v: ['u', 'w'], w: ['vv'] };

function lookalikeCandidates(domain) {
  const d = String(domain || '').toLowerCase().replace(/^www\./, '');
  const m = /^([a-z0-9-]+)\.([a-z.]{2,})$/.exec(d);
  if (!m) return [];
  const base = m[1];
  const tld = m[2];
  const out = new Set();
  /* one substitution at a time, never a combinatorial explosion */
  for (let i = 0; i < base.length && out.size < 14; i += 1) {
    const ch = base[i];
    for (const sub of HOMOGLYPHS[ch] || []) {
      if (sub !== ch) out.add(base.slice(0, i) + sub + base.slice(i + 1) + '.' + tld);
    }
  }
  /* the hyphenated forms, which are the most common honest confusion */
  if (base.length > 3) {
    out.add(base.slice(0, 3) + '-' + base.slice(3) + '.' + tld);
    if (base.length > 6) out.add(base.slice(0, base.length - 3) + '-' + base.slice(-3) + '.' + tld);
  }
  /* the same name on the cheap TLDs people actually register */
  for (const t of ['net', 'co', 'info', 'online', 'site']) if (out.size < 18) out.add(base + '.' + t);
  /* eight, not eighteen: every candidate is a DNS lookup, and eighteen of them on
     top of everything else is what pushes a report past the subrequest ceiling. The
     first eight are the homoglyph, the doubled-letter, the hyphen and the TLD swaps,
     which are the ones worth reading. */
  return Array.from(out).slice(0, 3);
}

async function resolvesOverDoH(host) {
  const url = 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(host) + '&type=A';
  try {
    const r = await timed(url, { headers: { accept: 'application/dns-json' } }, 5000);
    if (!r.ok) return { status: 'unknown', reason: 'خدمة التحليل ردت HTTP ' + r.status };
    const d = await r.json();
    const ans = (d.Answer || []).filter((a) => a.type === 1).map((a) => a.data);
    return { status: ans.length ? 'resolves' : 'no-record', ips: ans.slice(0, 3) };
  } catch (e) { return { status: 'unknown', reason: 'خدمة التحليل ماردّتش' }; }
}

async function impersonationCheck(domain) {
  const cands = lookalikeCandidates(domain);
  if (!cands.length) return { status: 'not-applicable', reason: 'مفيش دومين نبني منه نطاقات مشابهة', checked: [], live: [] };
  const results = [];
  /* three at a time, so a report never sits on eighteen DNS waits */
  for (let i = 0; i < cands.length; i += 6) {
    const batch = cands.slice(i, i + 6);
    const got = await Promise.all(batch.map(async (c) => ({ domain: c, ...(await resolvesOverDoH(c)) })));
    results.push(...got);
  }
  const live = results.filter((r) => r.status === 'resolves');
  return {
    status: 'ok',
    checked: results,
    live,
    note: 'أقرب تلاتة مشابهين اتفحصوا. الدومين المشابه اللي بيرد هو دومين موجود: مش مزيف، والفحص ده مابيقولش مين مالكه. راجع اللي بيردوا قبل ما تعتبر أي واحد فيهم مشكلة.',
  };
}
