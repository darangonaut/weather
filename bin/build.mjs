#!/usr/bin/env node
// Skopíruje web/ do cieľového priečinka a každý odkaz na asset doplní o ?v=<hash obsahu>
// (prvých 8 znakov sha256). Repo ostáva čisté a web/ funguje lokálne tak, ako je.
//   node bin/build.mjs <cieľ>     (volá ho deploy.sh do dočasného priečinka)
//
// Poradie je dôležité: súbor sa hashuje až po tom, čo sa v ňom prepíšu odkazy na iné súbory,
// takže zmena i18n.js zmení aj hash app.js, zmena fontu zmení hash app.css atď.
// sw.js sa neverzuje (prehliadač ho kontroluje sám, nginx ho necachuje); zmení sa mu však
// zoznam CORE a názov cache, takže sa nainštaluje nový service worker.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const OUT = process.argv[2];
if (!OUT) { console.error('Použitie: node bin/build.mjs <cieľový priečinok>'); process.exit(1); }

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(SRC, OUT, { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });

const hash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);
const versions = new Map(); // '/app.css' → 'a1b2c3d4'
const NOT_VERSIONED = new Set(['/index.html', '/sw.js']);

const walk = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

// Odkaz "/x.css", "/x.css?v=1", "./x.js?v=1" alebo url(/fonts/x.woff2) → s hashom.
const REF = /(["'(])(\.?\/)([\w./-]+\.(?:css|js|woff2|png|svg|webmanifest))(?:\?v=[^"')\s]*)?(?=["')])/g;
function stamp(file) {
  const path = join(OUT, file);
  const text = readFileSync(path, 'utf8').replace(REF, (all, q, prefix, p) => {
    const v = versions.get('/' + p);
    return v ? `${q}${prefix}${p}?v=${v}` : all;
  });
  writeFileSync(path, text);
  return text;
}

// 1) Listy (bez odkazov na iné súbory): fonty, ikony, manifest, i18n.js.
const TEXT_WITH_REFS = ['app.css', 'app.js', 'index.html', 'sw.js'];
for (const f of walk(OUT)) {
  const rel = '/' + relative(OUT, f).split('\\').join('/');
  if (NOT_VERSIONED.has(rel) || TEXT_WITH_REFS.includes(rel.slice(1))) continue;
  versions.set(rel, hash(readFileSync(f)));
}
// 2) Súbory s odkazmi, v poradí závislostí.
for (const f of ['app.css', 'app.js']) versions.set('/' + f, hash(stamp(f)));
const index = stamp('index.html');

// 3) Service worker: CORE s hashmi a názov cache podľa obsahu toho, čo cachuje.
let sw = stamp('sw.js');
const core = sw.match(/const CORE = \[([\s\S]*?)\];/);
const cacheName = sw.match(/const CACHE = '([\w-]+?)(?:-v\d+)?';/);
if (!core || !cacheName) { console.error('sw.js: nenašiel som CORE alebo CACHE'); process.exit(1); }
sw = sw.replace(cacheName[0], `const CACHE = '${cacheName[1]}-${hash(core[1] + index)}';`);
writeFileSync(join(OUT, 'sw.js'), sw);

// Kontrola: žiadny lokálny odkaz nesmie ostať so starou ručnou verziou.
for (const f of TEXT_WITH_REFS) {
  const left = readFileSync(join(OUT, f), 'utf8').match(/\?v=(?![0-9a-f]{8}(?![\w]))[^"')\s]*/g);
  if (left) { console.error(`${f}: neprepísaná verzia ${left.join(', ')}`); process.exit(1); }
}
if (!existsSync(join(OUT, 'index.html'))) process.exit(1);
console.log(`build → ${OUT} (${versions.size} súborov s hashom, cache ${sw.match(/const CACHE = '([^']+)'/)[1]})`);
