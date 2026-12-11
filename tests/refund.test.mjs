// 返金・支払いの取り消しがあったパスを止める（2026-12-04）。Stripe は呼ばず、差し替えた返事で確かめる
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { onCheck, onClaim } from '../functions/api/pass.mjs';
import { signPass, verifyLivePass, paymentStopped, piOfPass, LIVE_OK_SEC } from '../functions/_lib/pass.mjs';
import { onPlan } from '../functions/api/paid.mjs';
import { SAMPLE as PLAN_SAMPLE } from '../functions/_lib/plan.mjs';
// 販売開始日を知らせた後の動き（4月1日からの 402・販売）を試す。知らせる前は日付を過ぎても無料のまま（pass.test の★のテスト）
createRequire(import.meta.url)('../site/shopinfo.js')._setSaleDateShown(true);
const Shop = createRequire(import.meta.url)('../site/shopinfo.js');

const env = { STRIPE_SECRET_KEY: 'sk_test_x', PASS_SIGNING_SECRET: 'test-secret-for-pass-signing' };
const now = 1_810_000_000_000;
const PI = 'pi_test1234567890';
const SID = 'cs_test_' + 'a'.repeat(30);
const D30 = Shop.PLANS[Shop.PLANS.length - 1];
const passFor = (id = `${D30.id}-${PI}`) => signPass(env.PASS_SIGNING_SECRET, now / 1000 + 86400 * 10, id);
const charge = (over = {}) => ({ receipt_url: 'https://pay.stripe.com/receipts/payment/abc', refunded: false, disputed: false, amount_refunded: 0, ...over });

// 支払いの状態を変えられる、にせの Stripe と、にせのキャッシュ
function fakeStripe(ch = {}, status = 'succeeded') {
  const st = { pi: { id: PI, status, metadata: {}, latest_charge: charge(ch) }, calls: 0, down: false };
  st.fetch = async (url) => {
    st.calls++;
    if (st.down) throw new Error('network');
    const u = new URL(String(url));
    if (u.pathname === `/v1/payment_intents/${PI}`) return new Response(JSON.stringify(st.pi), { status: 200 });
    if (u.pathname === `/v1/checkout/sessions/${SID}`) return new Response(JSON.stringify({ id: SID, payment_status: 'paid', currency: 'jpy', amount_total: D30.yen, created: now / 1000 - 60, metadata: { product: Shop.PRODUCT, plan: D30.id }, payment_intent: st.pi }), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  return st;
}
function fakeCache() {
  const m = new Map();
  return { m, match: async (k) => (m.has(k) ? new Response(m.get(k)) : undefined), put: async (k, res) => { m.set(k, await res.text()); } };
}
const post = (path, body, token) => new Request('https://shohizei-check.com' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body || {}) });

test('返金の見分け: 全額の返金・取り消しの申し立て・済んでいない支払いは止める。一部の返金は止めない', () => {
  assert.equal(paymentStopped({ status: 'succeeded', latest_charge: charge() }), false);
  assert.equal(paymentStopped({ status: 'succeeded', latest_charge: charge({ refunded: true, amount_refunded: D30.yen }) }), true);
  assert.equal(paymentStopped({ status: 'succeeded', latest_charge: charge({ disputed: true }) }), true);
  assert.equal(paymentStopped({ status: 'canceled', latest_charge: charge() }), true);
  assert.equal(paymentStopped({ status: 'succeeded', latest_charge: charge({ amount_refunded: 100 }) }), false);
  assert.equal(piOfPass(`${D30.id}-${PI}`), PI);
  assert.equal(piOfPass(PI), PI);
  assert.equal(piOfPass('abcdef123'), '');
});

test('★返金したパス: 期限の内でも、有料の入口で止まる。返金していなければ通る', async () => {
  const token = await passFor();
  const ok = fakeStripe();
  assert.equal((await verifyLivePass(env, token, { fetch: ok.fetch, now, cache: null })).ok, true);
  const refunded = fakeStripe({ refunded: true, amount_refunded: D30.yen });
  const v = await verifyLivePass(env, token, { fetch: refunded.fetch, now, cache: null });
  assert.deepEqual([v.ok, v.reason], [false, 'refunded']);
});

test('Stripe に聞けない時は、払った方を止めない。支払いの番号が無い古い形のパスは聞かない', async () => {
  const st = fakeStripe({ refunded: true });
  st.down = true;
  assert.equal((await verifyLivePass(env, await passFor(), { fetch: st.fetch, now, cache: null })).ok, true);
  const st2 = fakeStripe({ refunded: true });
  assert.equal((await verifyLivePass(env, await passFor('abcdefgh12345678'), { fetch: st2.fetch, now, cache: null })).ok, true);
  assert.equal(st2.calls, 0);
});

test('Stripe に毎回は聞かない: 答えはキャッシュに置く（使える答えは短く、止める答えは長く）', async () => {
  const token = await passFor();
  const cache = fakeCache();
  const st = fakeStripe();
  await verifyLivePass(env, token, { fetch: st.fetch, now, cache });
  await verifyLivePass(env, token, { fetch: st.fetch, now, cache });
  assert.equal(st.calls, 1);
  assert.ok(LIVE_OK_SEC <= 900, '返金してから止まるまでが長すぎない');
  const cache2 = fakeCache();
  const bad = fakeStripe({ disputed: true });
  assert.equal((await verifyLivePass(env, token, { fetch: bad.fetch, now, cache: cache2 })).reason, 'refunded');
  assert.equal((await verifyLivePass(env, token, { fetch: bad.fetch, now, cache: cache2 })).reason, 'refunded');
  assert.equal(bad.calls, 1);
});

test('控えから戻す・確かめる: 返金したパスは 402 で断る（端末を数える時も、数えない時も）', async () => {
  const token = await passFor();
  const bad = fakeStripe({ refunded: true });
  const withDev = await onCheck({ request: post('/api/v1/pass/check', { device: 'device000001' }, token), env }, { fetch: bad.fetch, now, cache: null });
  assert.equal(withDev.status, 402);
  assert.equal(bad.pi.metadata.devices, undefined); // 返金した支払いには端末を足さない
  const noDev = await onCheck({ request: post('/api/v1/pass/check', {}, token), env }, { fetch: bad.fetch, now, cache: null });
  assert.equal(noDev.status, 402);
  assert.equal((await noDev.json()).reason, 'refunded');
  const good = fakeStripe();
  assert.equal((await onCheck({ request: post('/api/v1/pass/check', {}, token), env }, { fetch: good.fetch, now, cache: null })).status, 200);
});

test('受け取り直し: 返金した支払いからは、パスを渡さない', async () => {
  const bad = fakeStripe({ refunded: true });
  const r = await onClaim({ request: post('/api/v1/pass/claim', { session_id: SID, device: 'device000001' }), env }, { fetch: bad.fetch, now });
  assert.equal(r.status, 402);
  assert.equal((await r.json()).error, 'refunded');
  const good = fakeStripe();
  assert.equal((await onClaim({ request: post('/api/v1/pass/claim', { session_id: SID, device: 'device000001' }), env }, { fetch: good.fetch, now })).status, 200);
});

test("★有料の計算: 返金したパスでは 402。すべて無料に切り替えた時は、パスが無くても通る", async () => {
  const token = await passFor();
  const bad = fakeStripe({ refunded: true });
  Shop._setAllFree(false);
  try {
    const r = await onPlan({ request: post('/api/v1/plan', PLAN_SAMPLE, token), env }, { fetch: bad.fetch, now, cache: null });
    assert.equal(r.status, 402);
    assert.equal((await r.json()).error, "refunded");
    const good = fakeStripe();
    assert.equal((await onPlan({ request: post('/api/v1/plan', PLAN_SAMPLE, token), env }, { fetch: good.fetch, now, cache: null })).status, 200);
  } finally { Shop._setAllFree(false); }
  Shop._setAllFree(true);
  try { assert.equal((await onPlan({ request: post('/api/v1/plan', PLAN_SAMPLE), env }, { now })).status, 200); }
  finally { Shop._setAllFree(false); }
});
