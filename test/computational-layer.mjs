/* Known-answer tests for the contracts and the graph engines. The functions are read out of
   the shipped source (parts/11.js, which is concatenated into the worker), not a copy, so a
   change that breaks an algorithm fails here. */
import fs from 'node:fs';
import path from 'node:path';
import { blockFrom } from './parts-helper.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = fs.readFileSync(path.join(root, 'parts/25.js'), 'utf8');
const begin = src.indexOf('/* == computational-layer:begin ==');
const end = src.indexOf('/* == computational-layer:end == */');
if (begin < 0 || end < 0) { console.error('FAIL: markers missing from parts/11.js'); process.exit(1); }
const api = new Function(src.slice(begin, end) + `
  return { prov, makeEntity, makeEvidence, makeRelationship, makeHypothesis, validateContract,
           buildAdjacency, pageRank, betweennessCentrality, connectedComponents, shortestPathBFS, louvain, graphMetrics, CONTRACTS };`)();

let failed = 0;
function check(name, cond, detail) {
  if (cond) { console.log('ok: ' + name); return; }
  failed += 1; console.error('FAIL: ' + name + (detail === undefined ? '' : ' — ' + JSON.stringify(detail)));
}
const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

/* ---- contracts ---- */
check('entity without provenance is rejected',
  api.validateContract(api.makeEntity({ name: 'Acme' })).length > 0);
check('entity with source and date passes',
  api.validateContract(api.makeEntity({ name: 'Acme', source: 'GLEIF', url: 'https://x', date: '2026-12-18' })).length === 0);
check('relationship needs both ends',
  api.validateContract(api.makeRelationship({ from: 'a', source: 's', date: '2026-12-18' })).length > 0);
check('hypothesis confidence without a basis is rejected',
  api.validateContract(api.makeHypothesis({ statement: 'x', confidence: 0.8 })).length > 0);
check('hypothesis with a basis passes',
  api.validateContract(api.makeHypothesis({ statement: 'x', confidence: 0.8, confidenceBasis: 'two independent origins' })).length === 0);
check('evidence carries its origin', api.makeEvidence({ claim: 'c', source: 's', date: '2026-12-18', origin: 'Reuters' }).origin === 'Reuters');

/* ---- PageRank: star graph, the centre must rank highest and the vector must sum to 1 ---- */
const star = api.buildAdjacency(['c', 'a', 'b', 'd'], [
  { from: 'a', to: 'c', directed: false }, { from: 'b', to: 'c', directed: false }, { from: 'd', to: 'c', directed: false },
]);
const pr = api.pageRank(star);
const sum = Object.values(pr.values).reduce((x, y) => x + y, 0);
check('pagerank sums to 1', close(sum, 1, 1e-6), sum);
check('pagerank ranks the star centre highest', Object.entries(pr.values).sort((x, y) => y[1] - x[1])[0][0] === 'c', pr.values);
check('pagerank names its algorithm and version', pr.algorithm === 'pagerank@1');

/* ---- betweenness: a node in the middle of a path carries all of it ---- */
const path3 = api.buildAdjacency(['A', 'B', 'C'], [{ from: 'A', to: 'B', directed: false }, { from: 'B', to: 'C', directed: false }]);
const bc = api.betweennessCentrality(path3);
check('betweenness of the middle of a path is 1', close(bc.values.B, 1, 1e-9), bc.values);
check('betweenness of the ends of a path is 0', close(bc.values.A, 0) && close(bc.values.C, 0), bc.values);

/* ---- betweenness: nobody sits between anybody in a triangle ---- */
const tri = api.buildAdjacency(['A', 'B', 'C'], [
  { from: 'A', to: 'B', directed: false }, { from: 'B', to: 'C', directed: false }, { from: 'C', to: 'A', directed: false },
]);
check('betweenness in a triangle is 0 for every node', Object.values(api.betweennessCentrality(tri).values).every((v) => close(v, 0)), api.betweennessCentrality(tri).values);

/* ---- components ---- */
const split = api.buildAdjacency(['a', 'b', 'c', 'd'], [{ from: 'a', to: 'b', directed: false }, { from: 'c', to: 'd', directed: false }]);
check('two disconnected pairs are two components', api.connectedComponents(split).count === 2, api.connectedComponents(split));

/* ---- shortest path ---- */
const chain = api.buildAdjacency(['a', 'b', 'c', 'd'], [
  { from: 'a', to: 'b', directed: false }, { from: 'b', to: 'c', directed: false }, { from: 'c', to: 'd', directed: false },
]);
const sp = api.shortestPathBFS(chain, 'a', 'd');
check('shortest path length across a chain of four is 3', sp.length === 3, sp);
check('shortest path returns the route', sp.path.join('>') === 'a>b>c>d', sp.path);
check('no path is reported as no path, not as length 0', api.shortestPathBFS(api.buildAdjacency(['a', 'b'], []), 'a', 'b').length === null);

/* ---- Louvain: two triangles joined by one edge are two communities ---- */
const twoTri = api.buildAdjacency(['a1', 'a2', 'a3', 'b1', 'b2', 'b3'], [
  { from: 'a1', to: 'a2', directed: false }, { from: 'a2', to: 'a3', directed: false }, { from: 'a3', to: 'a1', directed: false },
  { from: 'b1', to: 'b2', directed: false }, { from: 'b2', to: 'b3', directed: false }, { from: 'b3', to: 'b1', directed: false },
  { from: 'a1', to: 'b1', directed: false },
]);
const lv = api.louvain(twoTri);
check('louvain finds two communities in two joined triangles', Object.keys(lv.communities).length === 2, lv.communities);
check('louvain modularity is positive', lv.modularity > 0.3, lv.modularity);
const same = api.louvain(twoTri);
check('louvain is deterministic', JSON.stringify(same.communities) === JSON.stringify(lv.communities));

/* ---- the wrapper carries every algorithm id ---- */
const gm = api.graphMetrics(['a', 'b', 'c'], [{ from: 'a', to: 'b', directed: false }, { from: 'b', to: 'c', directed: false }]);
check('graph metrics names all four algorithms',
  gm.pageRank.algorithm === 'pagerank@1' && gm.betweenness.algorithm === 'brandes-betweenness@1'
  && gm.components.algorithm === 'components@1' && gm.communities.algorithm === 'louvain@1');

console.log(failed ? '\ncomputational-layer: ' + failed + ' FAILED' : '\ncomputational-layer: passed');
process.exit(failed ? 1 : 0);
