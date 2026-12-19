/* == computational-layer:begin ==
   Data contracts and graph engines. Pure functions only: no env, no network, no storage.
   Every result carries the algorithm id and version that produced it, so a number on a page
   can always be traced to the code that made it. Where a number cannot be justified, the
   caller is expected to print the reason instead of the number. */

const CONTRACTS = { entity: 'entity@1', evidence: 'evidence@1', relationship: 'relationship@1', hypothesis: 'hypothesis@1' };

/* provenance is required, not optional: a record without a source, a date and a way to check
   it is not evidence, it is a rumour with a shape. */
function prov(source, url, date, strength) {
  return {
    source: source || null,
    url: url || null,
    date: String(date || '').slice(0, 10) || null,
    strength: typeof strength === 'number' ? strength : null,
  };
}
function provProblems(p, where) {
  const out = [];
  if (!p || typeof p !== 'object') return [where + ': no provenance'];
  if (!p.source) out.push(where + ': no source named');
  if (!p.date) out.push(where + ': no read date');
  return out;
}

function makeEntity(input) {
  const e = input || {};
  return {
    contract: CONTRACTS.entity,
    id: e.id || null,
    name: e.name || null,
    kind: e.kind || null,
    jurisdiction: e.jurisdiction || null,
    identifiers: e.identifiers || {},
    provenance: e.provenance || prov(e.source, e.url, e.date, e.strength),
    provisional: e.provisional === true,
  };
}
function makeEvidence(input) {
  const e = input || {};
  return {
    contract: CONTRACTS.evidence,
    id: e.id || null,
    claim: e.claim || null,
    value: e.value === undefined ? null : e.value,
    provenance: e.provenance || prov(e.source, e.url, e.date, e.strength),
    origin: e.origin || null,
    independent: e.independent === true,
    group: e.group || null,
  };
}
function makeRelationship(input) {
  const e = input || {};
  return {
    contract: CONTRACTS.relationship,
    from: e.from || null,
    to: e.to || null,
    kind: e.kind || null,
    directed: e.directed !== false,
    startedAt: e.startedAt || null,
    endedAt: e.endedAt || null,
    provenance: e.provenance || prov(e.source, e.url, e.date, e.strength),
  };
}
function makeHypothesis(input) {
  const e = input || {};
  return {
    contract: CONTRACTS.hypothesis,
    id: e.id || null,
    statement: e.statement || null,
    supporting: e.supporting || [],
    contradicting: e.contradicting || [],
    alternatives: e.alternatives || [],
    missing: e.missing || [],
    confidence: typeof e.confidence === 'number' ? e.confidence : null,
    confidenceBasis: e.confidenceBasis || null,
    nextAction: e.nextAction || null,
    algorithm: e.algorithm || 'hypothesis@1',
  };
}

function validateContract(obj) {
  if (!obj || !obj.contract) return ['no contract declared'];
  const problems = [];
  if (obj.contract === CONTRACTS.entity) {
    if (!obj.name) problems.push('entity: no name');
    problems.push(...provProblems(obj.provenance, 'entity'));
  } else if (obj.contract === CONTRACTS.evidence) {
    if (!obj.claim) problems.push('evidence: no claim');
    problems.push(...provProblems(obj.provenance, 'evidence'));
  } else if (obj.contract === CONTRACTS.relationship) {
    if (!obj.from || !obj.to) problems.push('relationship: needs both ends');
    problems.push(...provProblems(obj.provenance, 'relationship'));
  } else if (obj.contract === CONTRACTS.hypothesis) {
    if (!obj.statement) problems.push('hypothesis: no statement');
    if (obj.confidence !== null && !obj.confidenceBasis) problems.push('hypothesis: confidence without a stated basis');
  } else {
    problems.push('unknown contract ' + obj.contract);
  }
  return problems;
}

/* ---------------------------------------------------------------- graph engines */

function buildAdjacency(nodes, edges) {
  const adj = new Map();
  const ids = [];
  for (const n of nodes || []) {
    const id = typeof n === 'string' ? n : (n && n.id);
    if (!id || adj.has(id)) continue;
    adj.set(id, new Set());
    ids.push(id);
  }
  for (const e of edges || []) {
    if (!e || !e.from || !e.to) continue;
    if (!adj.has(e.from)) { adj.set(e.from, new Set()); ids.push(e.from); }
    if (!adj.has(e.to)) { adj.set(e.to, new Set()); ids.push(e.to); }
    adj.get(e.from).add(e.to);
    if (e.directed === false) adj.get(e.to).add(e.from);
  }
  return { adj, ids };
}

/* PageRank. Deterministic: fixed start vector, fixed iteration order, stops on tolerance.
   On a graph where every node has no out-edges the result is the uniform distribution,
   which is stated rather than hidden. */
function pageRank(g, opts) {
  const o = opts || {};
  const d = typeof o.damping === 'number' ? o.damping : 0.85;
  const maxIter = o.iterations || 100;
  const tol = o.tolerance || 1e-9;
  const ids = g.ids;
  const n = ids.length;
  if (!n) return { algorithm: 'pagerank@1', values: {}, iterations: 0, note: 'empty graph' };
  const outSum = new Map();
  for (const id of ids) outSum.set(id, g.adj.get(id) ? g.adj.get(id).size : 0);
  const dangling = ids.filter((id) => outSum.get(id) === 0);
  let rank = new Map(ids.map((id) => [id, 1 / n]));
  let iterations = 0;
  for (let it = 0; it < maxIter; it++) {
    iterations = it + 1;
    let danglingMass = 0;
    for (const id of dangling) danglingMass += rank.get(id);
    const next = new Map(ids.map((id) => [id, (1 - d) / n + d * (danglingMass / n)]));
    for (const id of ids) {
      const out = g.adj.get(id);
      if (!out || out.size === 0) continue;
      const share = (d * rank.get(id)) / out.size;
      for (const to of out) next.set(to, next.get(to) + share);
    }
    let delta = 0;
    for (const id of ids) delta += Math.abs(next.get(id) - rank.get(id));
    rank = next;
    if (delta < tol) break;
  }
  const values = {};
  for (const id of ids) values[id] = Number(rank.get(id).toFixed(12));
  return { algorithm: 'pagerank@1', damping: d, values, iterations };
}

/* Betweenness centrality, Brandes on an unweighted graph. A shortest path that ties across
   several routes contributes a fraction to each, so a node on one of three equal paths gets
   one third, not one. */
function betweennessCentrality(g) {
  const ids = g.ids;
  const cb = new Map(ids.map((id) => [id, 0]));
  for (const s of ids) {
    const S = [];
    const P = new Map(ids.map((id) => [id, []]));
    const sigma = new Map(ids.map((id) => [id, 0]));
    const d = new Map(ids.map((id) => [id, -1]));
    sigma.set(s, 1);
    d.set(s, 0);
    const Q = [s];
    while (Q.length) {
      const v = Q.shift();
      S.push(v);
      for (const w of g.adj.get(v) || []) {
        if (d.get(w) < 0) { d.set(w, d.get(v) + 1); Q.push(w); }
        if (d.get(w) === d.get(v) + 1) { sigma.set(w, sigma.get(w) + sigma.get(v)); P.get(w).push(v); }
      }
    }
    const delta = new Map(ids.map((id) => [id, 0]));
    while (S.length) {
      const w = S.pop();
      for (const v of P.get(w)) delta.set(v, delta.get(v) + (sigma.get(v) / sigma.get(w)) * (1 + delta.get(w)));
      if (w !== s) cb.set(w, cb.get(w) + delta.get(w));
    }
  }
  const values = {};
  /* undirected graphs count every pair twice; halve so the number is per pair, not per direction */
  const scale = ids.every((id) => [...(g.adj.get(id) || [])].every((to) => g.adj.get(to) && g.adj.get(to).has(id))) ? 0.5 : 1;
  for (const id of ids) values[id] = Number((cb.get(id) * scale).toFixed(9));
  return { algorithm: 'brandes-betweenness@1', values };
}

function connectedComponents(g) {
  const seen = new Set();
  const comps = [];
  for (const id of g.ids) {
    if (seen.has(id)) continue;
    const comp = [];
    const stack = [id];
    seen.add(id);
    while (stack.length) {
      const v = stack.pop();
      comp.push(v);
      for (const w of g.adj.get(v) || []) if (!seen.has(w)) { seen.add(w); stack.push(w); }
    }
    comps.push(comp.sort());
  }
  comps.sort((a, b) => b.length - a.length);
  return { algorithm: 'components@1', count: comps.length, components: comps };
}

function shortestPathBFS(g, from, to) {
  if (!g.adj.has(from) || !g.adj.has(to)) return { algorithm: 'bfs-shortest-path@1', path: null, length: null, reason: 'one end is not in the graph' };
  const prev = new Map([[from, null]]);
  const Q = [from];
  while (Q.length) {
    const v = Q.shift();
    if (v === to) break;
    for (const w of g.adj.get(v) || []) if (!prev.has(w)) { prev.set(w, v); Q.push(w); }
  }
  if (!prev.has(to)) return { algorithm: 'bfs-shortest-path@1', path: null, length: null, reason: 'no path exists between these nodes' };
  const path = [];
  for (let at = to; at !== null; at = prev.get(at)) path.push(at);
  path.reverse();
  return { algorithm: 'bfs-shortest-path@1', path, length: path.length - 1 };
}

/* Louvain: local moving then aggregation, on an undirected view of the graph. Deterministic
   node order and a fixed tie-break, so the same graph gives the same communities. */
function louvain(g, opts) {
  const o = opts || {};
  const resolution = typeof o.resolution === 'number' ? o.resolution : 1;
  const ids = g.ids.slice().sort();
  const n = ids.length;
  if (!n) return { algorithm: 'louvain@1', communities: {}, modularity: 0, note: 'empty graph' };
  const index = new Map(ids.map((id, i) => [id, i]));
  const adj = ids.map(() => new Map());
  const self = new Array(n).fill(0);
  for (const id of ids) {
    const i = index.get(id);
    for (const to of g.adj.get(id) || []) {
      const j = index.get(to);
      if (i === j) { self[i] += 1; continue; }
      adj[i].set(j, (adj[i].get(j) || 0) + 1);
      adj[j].set(i, (adj[j].get(i) || 0) + 1);
    }
  }
  /* total edge weight, each undirected edge counted once */
  let m = 0;
  for (let i = 0; i < n; i++) { for (const w of adj[i].values()) m += w; m += self[i] * 2; }
  m = m / 2;
  if (m === 0) return { algorithm: 'louvain@1', communities: { 0: ids }, modularity: 0, note: 'no edges' };

  const degree = new Array(n).fill(0);
  for (let i = 0; i < n; i++) { let k = self[i] * 2; for (const w of adj[i].values()) k += w; degree[i] = k; }

  let membership = ids.map((_, i) => i);
  /* one level of local moving, repeated until no node moves. deterministic order, and a
     strict improvement is required, so a tie never reshuffles the result. */
  for (let pass = 0; pass < 50; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      const current = membership[i];
      const weightsTo = new Map();
      for (const [j, w] of adj[i]) weightsTo.set(membership[j], (weightsTo.get(membership[j]) || 0) + w);
      const totals = new Map();
      for (let j = 0; j < n; j++) totals.set(membership[j], (totals.get(membership[j]) || 0) + degree[j]);
      /* removing i from its community before scoring, so the gain is the gain of the move */
      const gain = (c) => {
        const kin = weightsTo.get(c) || 0;
        const tot = (totals.get(c) || 0) - (c === current ? degree[i] : 0);
        return kin / m - resolution * (tot * degree[i]) / (2 * m * m);
      };
      let best = current;
      let bestGain = gain(current);
      const candidates = [...new Set(membership)].sort((a, b) => a - b);
      for (const c of candidates) {
        const gv = gain(c);
        if (gv > bestGain + 1e-12) { best = c; bestGain = gv; }
      }
      if (best !== current) { membership[i] = best; moved = true; }
    }
    if (!moved) break;
  }

  const remap = new Map();
  const communities = {};
  for (let i = 0; i < n; i++) {
    const c = membership[i];
    if (!remap.has(c)) remap.set(c, remap.size);
    (communities[remap.get(c)] = communities[remap.get(c)] || []).push(ids[i]);
  }

  /* modularity of the resulting partition, computed from the definition so it can be checked:
     Q = sum over communities of (internal weight / m) - resolution * (total degree / 2m)^2 */
  let q = 0;
  for (const c of Object.keys(communities)) {
    const members = new Set(communities[c].map((id) => index.get(id)));
    let internal = 0;
    let tot = 0;
    for (const i of members) {
      tot += degree[i];
      for (const [j, w] of adj[i]) if (members.has(j)) internal += w;
      internal += self[i] * 2;
    }
    internal = internal / 2;
    q += internal / m - resolution * Math.pow(tot / (2 * m), 2);
  }
  return { algorithm: 'louvain@1', resolution, communities, modularity: Number(q.toFixed(9)) };
}

function graphMetrics(nodes, edges) {
  const g = buildAdjacency(nodes, edges);
  const pr = pageRank(g);
  const bc = betweennessCentrality(g);
  const cc = connectedComponents(g);
  const lv = louvain(g);
  return {
    algorithm: 'graph-metrics@1',
    nodes: g.ids.length,
    edges: (edges || []).length,
    pageRank: pr,
    betweenness: bc,
    components: cc,
    communities: lv,
  };
}
/* == computational-layer:end == */
