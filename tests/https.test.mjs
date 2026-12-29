import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';

const host = 'shohizei-check.com';
const env = { ASSETS: { fetch: async () => new Response('asset') } };
const fetchPage = (url, method = 'GET') =>
  worker.fetch(new Request(url, { method }), env, { waitUntil() {} });

test('サイトマップの HTTP URL は www の有無にかかわらず直接 HTTPS へ', async () => {
  const xml = readFileSync(new URL('../site/sitemap.xml', import.meta.url), 'utf8');
  const urls = [...xml.matchAll(/<loc>(.*?)<[/]loc>/g)];
  assert.ok(urls.length > 1);
  for (const [, loc] of urls) {
    const target = new URL(loc);
    assert.equal(target.origin, 'https://' + host);
    for (const prefix of ['', 'www.']) {
      const res = await fetchPage('http://' + prefix + host + target.pathname);
      assert.equal(res.status, 301, loc);
      assert.equal(res.headers.get('location'), loc);
    }
  }
});

test('HEAD、クエリ、HTTPS の www、転送ループの防止', async () => {
  const path = '/guide/?a=1%20a&b=2&a=%2F';
  for (const origin of ['http://' + host, 'http://www.' + host, 'https://www.' + host]) {
    const res = await fetchPage(origin + path, 'HEAD');
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), 'https://' + host + path);
  }
  assert.equal((await fetchPage('https://' + host + path)).status, 200);
});

test('開発環境、API 等と閲覧以外の処理を変えない', async () => {
  for (const path of ['/api/probe', '/mcp/probe', '/.well-known/probe', '/cdn-cgi/probe', '/data/probe']) {
    assert.equal((await fetchPage('http://' + host + path)).status, 200);
  }
  for (const method of ['POST', 'OPTIONS']) {
    assert.equal((await fetchPage('http://' + host + '/', method)).status, 200);
  }
  for (const origin of ['http://localhost:8787', 'http://preview.workers.dev', 'http://' + host + '.example']) {
    assert.equal((await fetchPage(origin + '/')).status, 200);
  }
});
