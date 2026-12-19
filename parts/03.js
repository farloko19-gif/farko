/* ------------------------------------------------------- the entity website */

const SOCIAL_PATTERNS = [
  { platform: 'instagram', label: 'Instagram', re: /https?:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9_.]{2,40})/gi },
  { platform: 'facebook', label: 'Facebook', re: /https?:\/\/(?:www\.|web\.|m\.)?facebook\.com\/([A-Za-z0-9_.\-]{2,60})/gi },
  { platform: 'tiktok', label: 'TikTok', re: /https?:\/\/(?:www\.)?tiktok\.com\/@([A-Za-z0-9_.]{2,40})/gi },
  { platform: 'x', label: 'X (Twitter)', re: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/([A-Za-z0-9_]{2,20})/gi },
  { platform: 'youtube', label: 'YouTube', re: /https?:\/\/(?:www\.)?youtube\.com\/(?:c\/|channel\/|@)([A-Za-z0-9_.\-]{2,60})/gi },
  { platform: 'linkedin', label: 'LinkedIn', re: /https?:\/\/(?:www\.)?linkedin\.com\/(?:company|in)\/([A-Za-z0-9_.\-%]{2,80})/gi },
  { platform: 'whatsapp', label: 'WhatsApp', re: /https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send\?phone=|chat\.whatsapp\.com\/)[^\s"'<>]*/gi },
];

const SOCIAL_RESERVED = new Set([
  'accounts', 'account', 'login', 'signin', 'signup', 'sharer', 'share', 'intent', 'home', 'explore',
  'p', 'reel', 'reels', 'stories', 'watch', 'results', 'search', 'hashtag', 'tr', 'plugins', 'profile.php',
  'pages', 'dialog', 'help', 'about', 'privacy', 'policies', 'terms', 'sharer.php', 'share.php', 'groups',
]);

function extractSocials(html, baseUrl, sourceName) {
  const out = [];
  const seen = new Set();
  for (const p of SOCIAL_PATTERNS) {
    p.re.lastIndex = 0;
    let m;
    while ((m = p.re.exec(html)) !== null) {
      const raw = m[0].replace(/["'<>\\].*$/, '');
      let handle = p.platform === 'whatsapp' ? raw : (m[1] || '').toLowerCase();
      if (p.platform === 'whatsapp') {
        const digits = (raw.match(/(\d{7,15})/) || [])[1];
        if (!digits) continue;
        handle = '+' + digits;
      }
      if (!handle || SOCIAL_RESERVED.has(handle)) continue;
      const key = p.platform + ':' + handle;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        platform: p.platform,
        platformLabel: p.label,
        handle,
        url: cleanUrl(raw, baseUrl) || raw,
        evidence: ev(LABEL.site, sourceName, cleanUrl(raw, baseUrl) || baseUrl, 3, today()),
      });
    }
  }
  return out;
}

function extractImages(html, baseUrl, limit = 6) {
  const out = [];
  const seen = new Set();
  const push = (src, alt, kind) => {
    const abs = cleanUrl(src, baseUrl);
    if (!abs) return;
    if (/\.svg($|\?)/i.test(abs)) return;
    if (/sprite|icon|logo-|favicon|placeholder|1x1|pixel/i.test(abs)) return;
    if (seen.has(abs)) return;
    seen.add(abs);
    out.push({ url: abs, alt: (alt || '').slice(0, 120), kind });
  };
  const og = metaContent(html, ['og:image', 'twitter:image', 'twitter:image:src']);
  if (og) push(og, '', 'og');
  const imgRe = /<img\b[^>]*>/gi;
  let m;
  while ((m = imgRe.exec(html)) !== null && out.length < limit) {
    const tag = m[0];
    const src =
      (tag.match(/\bdata-src=["']([^"']+)["']/i) || [])[1] ||
      (tag.match(/\bsrcset=["']([^"'\s,]+)/i) || [])[1] ||
      (tag.match(/\bsrc=["']([^"']+)["']/i) || [])[1];
    const alt = (tag.match(/\balt=["']([^"']*)["']/i) || [])[1] || '';
    if (src && !/^data:/i.test(src)) push(src, alt, 'img');
  }
  return out.slice(0, limit);
}

const PARKED_HINTS = [
  'الدومين للبيع', 'اشتري الدومين ده', 'الدومين ده متاح', 'دومين متوقف',
  'الصفحة دي متوقفة', 'sedoparking', 'دومين للبيع', 'النطاق معروض للبيع',
  'هذا النطاق للبيع', 'متوقف مجاناً', 'hugedomains', 'afternic', 'dan.com/buy-domain',
];

const ROLE_WORDS = [
  'المدير التنفيذي', 'الرئيس التنفيذي', 'المؤسس', 'الشريك المؤسس', 'المؤسسين', 'رئيس مجلس الإدارة',
  'المدير العام', 'مدير عام', 'المدير الإداري', 'الرئيس', 'نائب الرئيس', 'الشيف', 'الطاهي', 'المالك',
  'صاحب', 'owner', 'founder', 'co-founder', 'ceo', 'المدير التنفيذي', 'العضو المنتدب', 'المدير العام',
  'chairman', 'president', 'director', 'head chef', 'الشيف التنفيذي', 'chef', 'partner',
];

const NAME_STOP = new Set([
  'vice', 'president', 'the', 'and', 'every', 'guest', 'experience', 'our', 'team', 'read', 'more',
  'contact', 'about', 'home', 'page', 'click', 'here', 'we', 'are', 'is', 'of', 'for', 'with', 'by',
  'in', 'at', 'to', 'a', 'an', 'on', 'from', 'your', 'you', 'all', 'new', 'view', 'learn', 'see',
  'من', 'في', 'على', 'عن', 'إلى', 'هو', 'هي', 'مع', 'هذا', 'هذه', 'كل', 'ثم', 'أو', 'و', 'التي', 'الذي',
]);

function stripRoles(raw) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  for (const r of ROLE_WORDS) {
    const esc = r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp('(^|\\s)' + esc + '(\\s|$)', 'giu'), ' ').replace(/\s+/g, ' ').trim();
  }
  return s;
}

function looksLikeName(s) {
  const t = String(s || '').trim();
  if (t.length < 5 || t.length > 42) return false;
  const words = t.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  if (/[0-9@#\/\\|•·:;،]/.test(t)) return false;
  if (!/^[\p{L}\p{M} .'\-]+$/u.test(t)) return false;
  for (const w of words) {
    if (w.length < 3) return false;
    if (NAME_STOP.has(w.toLowerCase())) return false;
  }
  return true;
}

function extractPeople(html, pageUrl) {
  const text = stripTags(html);
  const found = [];
  const seen = new Set();
  for (const role of ROLE_WORDS) {
    const esc = role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
      new RegExp(esc + "\\s*[:\\-–—]?\\s*([\\p{L}][\\p{L} .\\-']{3,40})", 'giu'),
      new RegExp("([\\p{L}][\\p{L} .\\-']{3,40})\\s*[:\\-–—]?\\s*" + esc, 'giu'),
    ];
    for (const re of patterns) {
      let m;
      let guard = 0;
      while ((m = re.exec(text)) !== null && guard++ < 20) {
        const candidate = stripRoles(m[1]);
        if (!looksLikeName(candidate)) continue;
        const key = norm(candidate);
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ name: candidate, role, page: pageUrl });
        if (found.length >= 8) return found;
      }
    }
  }
  return found;
}

const OFFER_STOP = /^(اتصل بنا|تواصل معنا|الرئيسية|من نحن|سياسة|الشروط|حقوق|جميع الحقوق|تسجيل|دخول|contact|home|about|login|sign up|privacy|terms|copyright|all rights)/i;

function extractOfferings(html, pageUrl) {
  const out = [];
  const seen = new Set();
  const add = (t) => {
    const s = String(t || '').replace(/\s+/g, ' ').trim();
    if (s.length < 6 || s.length > 110) return;
    if (OFFER_STOP.test(s)) return;
    if (/[<>{}]/.test(s)) return;
    const k = norm(s);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ text: s, page: pageUrl });
  };
  const headings = html.match(/<h[12][^>]*>([\s\S]{1,200}?)<\/h[12]>/gi) || [];
  for (const h of headings.slice(0, 24)) add(stripTags(h));
  const lis = html.match(/<li[^>]*>([\s\S]{1,240}?)<\/li>/gi) || [];
  for (const li of lis.slice(0, 40)) add(stripTags(li));
  const desc = metaContent(html, ['description', 'og:description']);
  if (desc) add(desc);
  return out.slice(0, 12);
}

function extractPrices(html, pageUrl) {
  const text = stripTags(html);
  const out = [];
  const seen = new Set();
  const re = /([\p{L}\p{N} .,'’\-]{0,40}?)(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?)\s*(ج\.?\s?م|جنيه|EGP|SAR|AED|USD|\$|€|ريال|درهم)/giu;
  let m;
  let guard = 0;
  while ((m = re.exec(text)) !== null && guard++ < 40) {
    const amount = m[2];
    const cur = m[3];
    const ctx = (m[1] || '').trim().slice(-40);
    const key = amount + cur;
    if (seen.has(key)) continue;
    if (!amount || Number(amount.replace(/[.,]/g, '')) === 0) continue;
    seen.add(key);
    out.push({ text: (ctx ? ctx + ' ' : '') + amount + ' ' + cur, page: pageUrl });
    if (out.length >= 6) break;
  }
  return out;
}

/* A page fetched for a report is kept at the edge for half an hour. This is what
   lets a report survive being killed mid-build: the app retries after a 503, and a
   retry now re-uses the pages the first attempt already read instead of starting
   cold. Only successful text pages are kept, and only for the report path. */
async function fetchPage(url, ms = TIMEOUTS.site, reservation) {
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const key = cache ? new Request('https://fark.internal/page/' + encodeURIComponent(url)) : null;
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) {
        const saved = await hit.json();
        if (saved && typeof saved.html === 'string') return saved;
      }
    } catch (e) { /* a cache miss is the normal case */ }
  }
  try {
    const res = await timed(
      url,
      {
        headers: {
          'user-agent': CLIENT_UA,
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'ar,en;q=0.8',
        },
        redirect: 'follow',
      },
      ms,
      reservation
    );
    const buf = await res.arrayBuffer();
    const html = new TextDecoder('utf-8').decode(buf.slice(0, 900000));
    const page = { ok: res.ok, status: res.status, finalUrl: res.url || url, html };
    if (cache && res.ok && html) {
      try {
        await cache.put(key, new Response(JSON.stringify(page), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=1800' } }));
      } catch (e) { /* storing is a bonus, never a requirement */ }
    }
    return { ...page, headers: res.headers };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e), finalUrl: url, html: '' };
  }
}

const CRAWL_HINT = /(about|about-us|team|company|services|products|rooms|facilities|offers|menu|contact|من-نحن|عن-الشركة|عن-المكان|خدمات|منتجات|غرف|فريق|تواصل)/i;

function internalLinks(html, baseUrl, limit = 3) {
  const base = new URL(baseUrl);
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"'#]+)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const abs = cleanUrl(m[1], baseUrl);
    if (!abs) continue;
    let u;
    try {
      u = new URL(abs);
    } catch (e) {
      continue;
    }
    if (u.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    if (!CRAWL_HINT.test(u.pathname)) continue;
    if (seen.has(abs)) continue;
    seen.add(abs);
    out.push(abs);
    if (out.length >= limit) break;
  }
  return out;
}

/* ------------------------------------------------- published contact details
   Only what the entity itself publishes: mailto:/tel: links, addresses written on
   the page, and snippets of pages found by search. Never built from a name pattern. */

const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
const EG_PHONE_RE = /(?:\+?20|0020)?0?1[0125]\d{8}/g;
const INTL_PHONE_RE = /\+\d{8,15}/g;
const BAD_EMAIL = /(example\.(com|org)|sentry|wixpress|\.png$|\.jpg$|\.jpeg$|\.gif$|\.webp$|\.svg$|@2x|domain\.com|email\.com|firstname|lastname|yourname|your\.name|name@|email@|user@|test@|someone@|abc@)/i;

function pushContact(list, value, sourceUrl, kind, seen, via, context) {
  const v = String(value || '').trim();
  if (!v) return;
  const key = kind + ':' + v.toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  list.push({ value: v, kind, source: sourceUrl, date: today(), via: via || 'text', context: context || null });
}

/* A number on a page is not proof that the number belongs to the entity. It is kept
   only when the markup says it is a contact (a tel: link) or when the words next to
   it do: call, hotline, contact, whatsapp, or the Arabic equivalents. Anything else
   is a number that happens to sit on the page, and that is exactly the kind of thing
   that turns out to be a courier's or an employee's phone. */
const PHONE_CONTEXT = /(tel|telephone|phone|call|hotline|contact|whatsapp|mobile|support|اتصل|هاتف|تليفون|موبايل|واتس|واتساب|خدمة العملاء|الخط الساخن|رقم)/i;
function phoneContextAt(text, index, length) {
  const from = Math.max(0, index - 70);
  const to = Math.min(text.length, index + length + 70);
  const windowText = text.slice(from, to);
  return PHONE_CONTEXT.test(windowText) ? windowText.replace(/\s+/g, ' ').trim().slice(0, 90) : null;
}

function extractContacts(html, baseUrl, emails, phones, seen) {
  const hrefs = html.match(/(?:href|data-href)=["'][^"']+["']/gi) || [];
  for (const h of hrefs) {
    const mailto = h.match(/mailto:([^"'?&]+)/i);
    if (mailto) {
      const e = decodeURIComponent(mailto[1]).trim();
      if (!BAD_EMAIL.test(e)) pushContact(emails, e, baseUrl, 'email', seen);
    }
    const tel = h.match(/tel:([^"']+)/i);
    if (tel) {
      const p = decodeURIComponent(tel[1]).replace(/[^\d+]/g, '');
      if (p.replace(/\D/g, '').length >= 8) pushContact(phones, p, baseUrl, 'phone', seen, 'tel-link', 'لينك tel على الصفحة');
    }
  }
  const text = stripTags(html);
  const pageHost = (() => { try { return new URL(baseUrl).host.replace(/^www\./, ''); } catch (e) { return ''; } })();
  const foundEmails = text.match(EMAIL_RE) || [];
  for (const e of foundEmails.slice(0, 8)) {
    if (BAD_EMAIL.test(e)) continue;
    if (e.length > 60) continue;
    /* an address in the page text counts only when it is on the site's own domain:
       anything else is someone else's address that happens to appear there */
    if (pageHost && !e.toLowerCase().endsWith('@' + pageHost)) continue;
    pushContact(emails, e, baseUrl, 'email', seen, 'text', 'an address on the site\u2019s own domain');
  }
  const keepPhone = (p, re) => {
    const m = new RegExp(re.source, re.flags.replace('g', '')).exec(text);
    if (!m) return;
    const ctx = phoneContextAt(text, m.index, m[0].length);
    if (ctx) pushContact(phones, p, baseUrl, 'phone', seen, 'context', ctx);
  };
  for (const p of (text.match(EG_PHONE_RE) || []).slice(0, 6)) keepPhone(p, EG_PHONE_RE);
  for (const p of (text.match(INTL_PHONE_RE) || []).slice(0, 6)) keepPhone(p, INTL_PHONE_RE);
}

function contactsFromText(text, sourceUrl, emails, phones, seen) {
  const t = String(text || '');
  for (const e of (t.match(EMAIL_RE) || []).slice(0, 5)) {
    if (!BAD_EMAIL.test(e) && e.length <= 60) pushContact(emails, e, sourceUrl, 'email', seen);
  }
  for (const p of (t.match(EG_PHONE_RE) || []).slice(0, 4)) {
    const i = t.indexOf(p);
    const ctx = i >= 0 ? phoneContextAt(t, i, p.length) : null;
    if (ctx) pushContact(phones, p, sourceUrl, 'phone', seen, 'context', ctx);
  }
  for (const p of (t.match(INTL_PHONE_RE) || []).slice(0, 4)) {
    const i = t.indexOf(p);
    const ctx = i >= 0 ? phoneContextAt(t, i, p.length) : null;
    if (ctx) pushContact(phones, p, sourceUrl, 'phone', seen, 'context', ctx);
  }
}
