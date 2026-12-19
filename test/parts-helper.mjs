/* Parts are numbered against what exists, so no test hard-codes a part path. A test names the
   marker block it needs and this finds the part that carries it. */
import fs from 'node:fs';
import path from 'node:path';

export function blockFrom(marker) {
  const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'parts');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const b = src.indexOf('/* == ' + marker + ':begin ==');
    const e = src.indexOf('/* == ' + marker + ':end == */');
    if (b >= 0 && e >= 0) return { file: f, body: src.slice(b, e) };
  }
  return null;
}
