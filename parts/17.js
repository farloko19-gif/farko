
/* ========================================================= domain intelligence
   Certificate transparency, DNS over DoH, and the technology the site itself
   publishes. Cert Spotter is the primary certificate source because crt.sh is
   down more often than up; crt.sh stays as the retry path, exactly as it is
   described on the sources page. */

CONNECTORS.push(
  {
    id: 'certspotter',
    label: 'Cert Spotter (شفافية الشهادات)',
    kind: 'دومين',
    why: 'كل شهادة اتطلعت للدومين ومساراته الفرعية، بتواريخها',
    url: (q, ctx) => 'https://api.certspotter.com/v1/issuances?domain=' + encodeURIComponent((ctx && ctx.domain) || q) + '&include_subdomains=true&expand=dns_names',
    async run(q, ctx) {
      const domain = (ctx && ctx.domain) || (/\.[a-z]{2,}$/i.test(q) ? q : null);
      if (!domain) return { status: 'not-applicable', note: 'مفيش دومين في السؤال ده، فمفيش حاجة في سجلات الشهادات تتقرا' };
      const url = 'https://api.certspotter.com/v1/issuances?domain=' + encodeURIComponent(domain) + '&include_subdomains=true&expand=dns_names';
      let res = null;
      try { res = await timed(url, { headers: { accept: 'application/json', 'user-agent': CLIENT_UA } }, CONNECTOR_TIMEOUT); }
      catch (e) { return { status: 'timed-out', note: 'the certificate log did not answer within ' + CONNECTOR_TIMEOUT + ' ms' }; }
      if (res.status === 429) return { status: 'refused', note: 'the certificate log rate-limited this run' };
      if (!res.ok) return { status: 'refused', note: 'the certificate log answered HTTP ' + res.status };
      let rows = [];
      try { rows = await res.json(); } catch (e) { return { status: 'refused', note: 'the certificate log answered with something that is not a certificate list' }; }
      if (!Array.isArray(rows)) return { status: 'refused', note: 'the certificate log answered in an unexpected shape' };
      const names = new Set();
      let earliest = null;
      let latest = null;
      for (const r of rows) {
        for (const n of r.dns_names || []) {
          const s = String(n).replace(/^\*\./, '').toLowerCase();
          if (s.endsWith(domain)) names.add(s);
        }
        const d = String(r.not_before || '').slice(0, 10);
        if (d) { if (!earliest || d < earliest) earliest = d; if (!latest || d > latest) latest = d; }
      }
      const list = Array.from(names).sort();
      const facts = [];
      facts.push(cf('certificates', 'certificates issued', String(rows.length)));
      if (earliest) facts.push(cf('cert_first', 'earliest certificate in the log', earliest));
      if (latest) facts.push(cf('cert_last', 'latest certificate in the log', latest));
      for (const s of list.slice(0, 24)) facts.push(cf('subdomain', 'اسم على شهادة', s));
      return {
        status: list.length ? 'answered' : 'answered-empty',
        http: res.status,
        url,
        hits: list.length,
        facts,
        sample: list.slice(0, 12),
        note: 'تاريخ أول شهادة مش تاريخ إنشاء الدومين: ده أول شهادة السجل ده لسه شايلها.',
      };
    },
  },
  {
    id: 'dns',
    label: 'DNS عبر HTTPS (Cloudflare)',
    kind: 'دومين',
    why: 'السجلات اللي الدومين بينشرها دلوقتي',
    url: (q, ctx) => 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent((ctx && ctx.domain) || q),
    async run(q, ctx) {
      const domain = (ctx && ctx.domain) || (/\.[a-z]{2,}$/i.test(q) ? q : null);
      if (!domain) return { status: 'not-applicable', note: 'مفيش دومين في السؤال ده، فمفيش سجلات DNS تتقرا' };
      const types = ['A', 'AAAA', 'MX', 'NS', 'TXT'];
      const facts = [];
      const out = {};
      let ok = 0;
      for (const t of types) {
        const url = 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(domain) + '&type=' + t;
        try {
          const r = await timed(url, { headers: { accept: 'application/dns-json' } }, 5000);
          if (!r.ok) continue;
          const d = await r.json();
          const ans = (d.Answer || []).map((a) => String(a.data).replace(/^"|"$/g, '')).filter(Boolean);
          if (!ans.length) continue;
          ok += 1;
          out[t] = ans.slice(0, 6);
          if (t === 'A') for (const ip of ans.slice(0, 4)) facts.push(cf('ip', 'العنوان اللي الدومين بيوصّل له', ip));
          /* a DNS MX answer is "preference host". kept glued together it reads as a port or a
             count in front of a hostname ("0 github-com.mail.protection.outlook.com"), so the
             host is the value and the preference is named in the label. */
          if (t === 'MX') for (const m of ans.slice(0, 3)) {
            const mm = /^(\d+)\s+(\S+)$/.exec(String(m).trim());
            const host = (mm ? mm[2] : String(m)).replace(/\.$/, '');
            facts.push(cf('mx', mm ? 'mail exchanger · preference ' + mm[1] : 'mail exchanger', host));
          }
          if (t === 'NS') for (const m of ans.slice(0, 3)) facts.push(cf('ns', 'name server', String(m).replace(/\.$/, '')));
          if (t === 'TXT') for (const m of ans.slice(0, 3)) facts.push(cf('txt', 'text record', m.slice(0, 120)));
        } catch (e) {}
      }
      if (!ok) return { status: 'refused', note: 'the resolver did not return any record for this name' };
      return { status: 'answered', url: 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(domain), hits: ok, facts, sample: out };
    },
  },
  {
    id: 'techstack',
    label: 'الموقع نفسه (التقنية اللي بيعلنها)',
    kind: 'دومين',
    why: 'الموقع بيقول إيه عن طريقة بنائه',
    /* This source cost one subrequest, and this build spends that request on the web archive
       instead: knowing how recent the public copy of the site is beats knowing which framework
       it runs. It stays in the list so the page still names it, with the trade stated. */
    fixedStatus: 'not-asked-budget',
    note: 'ماتسألش في النسخة دي: الطلب الواحد اللي كان بياخده اتصرف على أرشيف الويب، لأن آخر نسخة محفوظة من الموقع أهم من التقنية اللي بني بيها. الصفحة اللي كانت هتتقرا هي الصفحة الرئيسية نفسها، وممكن تفتحها بنفسك.',
  },
);
