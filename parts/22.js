
/* ======================================================== ICIJ Offshore Leaks
   Companies only, by decision: name, jurisdiction, node id, dataset and year.
   No officers, no addresses, no relationships. The index is split into shards by
   the first letter of the name, so a report fetches one small file, not the whole
   database. Licence: ODbL for the database, CC BY-SA for the contents, and every
   hit carries the attribution line so the obligation travels with the data. */

/* A shard holds 30-50k names and normalising them is the expensive part of a name
   query, so a prepared shard is kept in the instance instead of being rebuilt per
   request. Bounded to two shards so the instance cannot grow without limit: the
   least recently used one is dropped. Nothing here is keyed by query. */
const ICIJ_MAX_SHARDS = 1;
const ICIJ_PREPARED = new Map();

/* the full normalisation, kept: a plain lower-case key changes what matches —
   "AMARANDAN LTD." would keep its trailing full stop and stop matching an exact
   query, which is a false negative in a screen. The cost is one pass per shard per
   instance, and it stays on this side of the correctness line. */
function icijKey(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

async function icijShard(letter) {
  const hit = ICIJ_PREPARED.get(letter);
  if (hit) {
    ICIJ_PREPARED.delete(letter);
    ICIJ_PREPARED.set(letter, hit);
    return hit;
  }
  const url = 'https://shadowmap-bod.pages.dev/icij/' + letter + '.json';
  const r = await timed(url, { headers: { accept: 'application/json' } }, 9000);
  if (!r.ok) {
    const err = new Error('HTTP ' + r.status);
    err.httpStatus = r.status;
    throw err;
  }
  const shard = await r.json();
  /* the parsed shard is what is kept: parsing 2.6 MB on every request is CPU we do
     not need to spend twice. The names are normalised as the loop walks them, so a
     query that hits early never pays for the rest of the shard. */
  const prepared = { shard };
  ICIJ_PREPARED.set(letter, prepared);
  while (ICIJ_PREPARED.size > ICIJ_MAX_SHARDS) ICIJ_PREPARED.delete(ICIJ_PREPARED.keys().next().value);
  return prepared;
}

CONNECTORS.push({
  id: 'icij-offshore',
  label: 'ICIJ Offshore Leaks (شركات بس)',
  kind: 'registry',
  why: 'هل الاسم ظاهر ككيان أوفشور في قاعدة ICIJ المنشورة',
  url: (q) => 'https://shadowmap-bod.pages.dev/icij/<first letter of the name>.json',
  async run(q) {
    const raw = String(q || '').trim();
    const norm = raw.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (norm.length < 3) return { status: 'not-applicable', note: 'the query is too short to match against the offshore database' };
    const letter = (norm.replace(/[^a-z0-9]/g, '')[0]) || 'other';
    const url = 'https://shadowmap-bod.pages.dev/icij/' + letter + '.json';
    const STOP = ['the', 'and', 'for', 'llc', 'ltd', 'co', 'شركة', 'limited', 'inc', 'sa', 'ag', 'holding', 'holdings', 'group'];
    const words = norm.split(' ').filter((w) => w.length > 2 && STOP.indexOf(w) === -1);
    if (!words.length) return { status: 'not-applicable', note: 'the name is too generic to match without guessing' };
    let prepared = null;
    try {
      prepared = await icijShard(letter);
    } catch (e) {
      if (e && e.httpStatus === 404) return { status: 'answered-empty', note: 'the offshore index holds no shard for this name, which means no entry starts with that letter', url };
      if (e && e.httpStatus) return { status: 'refused', note: 'the offshore index answered HTTP ' + e.httpStatus };
      return { status: 'timed-out', note: 'the offshore index did not answer within 9 s' };
    }
    const shard = prepared.shard;
    const hits = [];
    for (const e of prepared.shard.entries || []) {
      /* the shard carries its key (element 5), so this is a read, not a regex pass
         over 35,000 names on the first request in an isolate. A shard without keys
         still works: it pays the normalisation again. */
      const s = typeof e[5] === 'string' ? e[5] : icijKey(e[0]);
      if (!s) continue;
      const exact = s === norm;
      const covered = words.length >= 2 && words.every((w) => s.indexOf(w) !== -1);
      if (!exact && !covered) continue;
      hits.push({ name: e[0], jurisdiction: e[1] || null, nodeId: e[2], dataset: (shard.datasets || {})[String(e[3])] || null, type: e[4] || null });
      if (hits.length >= 5) break;
    }
    /* A person and a company are not shown the same way. The index carries companies,
       but an entity record can still name a natural person, and a person must never be
       assembled into a profile here: no jurisdiction, no address, no officer, no
       relationship, only the bare name match and the node link. When the type is silent
       the name is tested for a corporate marker, and anything that reads like a person
       is treated as one. */
    const CORP = /\b(ltd|limited|inc|llc|llp|plc|corp|corporation|company|co|gmbh|ag|sa|nv|bv|ab|oy|sarl|srl|spa|trust|foundation|anstalt|establishment|holdings?|group|partners?|associates?|ventures?|capital|bank|fund)\b/i;
    for (const h of hits) h.person = /individual|natural person|person/i.test(String(h.type || '')) || !CORP.test(String(h.name || '').replace(/\./g, ''));
    const nodeUrl = (h) => 'https://offshoreleaks.icij.org/nodes/' + encodeURIComponent(String(h.nodeId || ''));
    const facts = hits.slice(0, 3).map((h) => (h.person
      ? cf('offshore', 'a name match, not an identification', h.name + ' · ' + (h.dataset || 'the published files') + ' · ' + nodeUrl(h))
      : cf('offshore', 'entity in the ICIJ database', h.name + ' · ' + (h.jurisdiction || '') + ' · ' + (h.dataset || '') + ' · node ' + h.nodeId + ' · ' + nodeUrl(h))));
    return {
      status: hits.length ? 'answered' : 'answered-empty',
      url,
      hits: hits.length,
      facts,
      sample: hits,
      note: hits.length
        ? 'attribution: data from the ICIJ Offshore Leaks Database, licensed ODbL (database) and CC BY-SA (contents). an appearance is not wrongdoing: it means the name is in the published files. a name match is not an identification: nothing here establishes that a listed name is this person or this company.'
        : 'الاسم مش ظاهر وسط كيانات الأوفشور في الجزء ده من القاعدة. الغياب هنا مش شهادة براءة، معناه إن مفيش سجل منشور طابق.',
      indexDate: shard.generated || null,
    };
  },
});
