// すべて無料（2026-11-29 運営者の決定・site/shopinfo.js の ALL_FREE）の時の動き。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Shop from '../site/shopinfo.js';
import { onStatus, onCheckout } from '../functions/api/pass.mjs';

const years = ['2026-11-29T00:00:00Z', '2027-01-01T00:00:00Z', '2030-06-01T00:00:00Z'].map(Date.parse);
const post = (url, body) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('すべて無料が既定。どの日付でも無料の扱い', () => {
  assert.equal(Shop.allFree(), true);
  for (const now of years) assert.equal(Shop.freeOpen(now), true);
});

test('パスは売らない：状態は売り出し中でなく、買う窓口は断る（鍵がそろっていても）', async () => {
  const env = { STRIPE_SECRET_KEY: 'sk_test_x', PASS_SIGNING_SECRET: 's' };
  const st = await (await onStatus({ request: new Request('https://shohizei-check.com/api/v1/pass/status'), env }, { now: years[2] })).json();
  assert.equal(st.onSale, false);
  const co = await onCheckout({ request: post('https://shohizei-check.com/api/v1/pass/checkout', { plan: 'd7' }), env }, { now: years[2], fetch: async () => { throw new Error('Stripe を呼んではいけない'); } });
  assert.notEqual(co.status, 200);
});

test('特定商取引法の表は出さない（何も売っていないため）', () => {
  assert.deepEqual(Shop.legalRows(), []);
});

test('画面：有料の印・有料パスの入口・特商法の足もとのリンクを出さない', () => {
  const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.ok(!/<small class="nav-paid">有料<\/small>/.test(html));
  assert.match(html, /<a class="nav-item" href="#pass" data-view="pass" hidden>/);
  assert.ok(!html.includes('<a href="#legal">特定商取引法に基づく表記</a>'));
  assert.ok(html.includes('すべての機能を無料にしました'));
  assert.ok(!readFileSync(new URL('../site/llms.txt', import.meta.url), 'utf8').includes('（有料）'));
});
