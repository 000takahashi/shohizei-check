// ホーム画面に置くとアプリのように開く形（manifest・sw.js・pwa.js）と、3つの入口（/checkers/）を見張る
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SITE = new URL('../site/', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(SITE, p), 'utf8');

test('manifest に名前・開き方・アイコンがあり、アイコンの絵が実在する', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.ok(m.name && m.short_name);
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, '/');
  assert.ok(m.icons.some((i) => i.sizes === '512x512'));
  assert.ok(m.icons.some((i) => i.sizes === '192x192'));
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(SITE, i.src)), i.src);
});

test('すべてのページが manifest と pwa.js を読む', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.html') ? [path.join(d, e.name)] : []);
  for (const f of walk(SITE)) {
    const h = fs.readFileSync(f, 'utf8');
    assert.ok(h.includes('<link rel="manifest" href="/manifest.webmanifest">'), f);
    assert.ok(h.includes('<script src="/pwa.js" defer></script>'), f);
  }
});

test('sw.js の先取りの一覧は実在し、トップの画面の部品をすべて含む（HTML は先取りしない）', () => {
  const sw = read('sw.js');
  const list = JSON.parse(sw.match(/const PRECACHE = (\[[\s\S]*?\]);/)[1]);
  for (const u of list) {
    assert.ok(fs.existsSync(path.join(SITE, u)), u);
    assert.ok(!u.endsWith('/') && !u.endsWith('.html'), 'HTML を先取りすると見られた数が増える: ' + u);
  }
  const idx = read('index.html');
  for (const m of idx.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+\.(?:js|css))"/g)) {
    const u = m[1];
    if (/^(https?:)?\/\//.test(u)) continue;
    assert.ok(list.includes(u.startsWith('/') ? u : '/' + u), 'PRECACHE に無い: ' + u);
  }
});

test('sw.js はお金・AI の窓口と、? の付いたアドレスを控えない', () => {
  const sw = read('sw.js');
  assert.match(sw, /url\.pathname === '\/mcp'/);
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(sw, /req\.method !== 'GET'/);
  assert.match(sw, /!url\.search/);
  // つながる時は必ずネットから取る（控えはつながらない時だけ）
  assert.ok(sw.indexOf('await fetch(req)') < sw.indexOf('caches.match(req'));
});

test('3つの入口のページが3つのサイトへつながり、トップから行ける', () => {
  const h = read('checkers/index.html');
  for (const host of ['yunyu-rieki.com', 'shohizei-check.com', 'menzei-check.com']) assert.ok(h.includes(`https://${host}/`), host);
  assert.ok(h.includes('ホーム画面に追加'));
  assert.ok(read('index.html').includes('href="/checkers/"'));
});
