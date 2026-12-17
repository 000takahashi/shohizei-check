// 仕入れ値の下がり方（foodPass）を、単年の「減税前と比べた2年分」と「2年間の通しの見通し」にそろえる（2026-12-17）
// 再現例：飲食店・個人・本則課税・税抜1年分。店内3,600万円・持ち帰り400万円・食材1,200万円・10%の経費900万円
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cleanPlan, plan, foodPassOf } from '../functions/_lib/plan.mjs';
const S = createRequire(import.meta.url)('../site/calc.js');

const SHOP = { eatIn: 36e6, foodSales: 4e6, otherSales: 0, foodBuy: 12e6, otherBuy: 9e6, baseSales: '', foodKubun: 3, eatInKubun: 4, otherKubun: 4, deliveryKubun: 4, current: 'general', who: 'individual', endMonth: 12 };
const ONE = { ...SHOP, start: '2027-01-01', end: '2027-12-31', share: 9 / 12 };
const man1 = (n) => Math.round(n / 1000) / 10; // 万円・小数1けた
const TODAY = '2026-12-17';

test('単年：減税前と比べた手元の差（全額・半分・下がらない）は2年分とも期待値どおり', () => {
  const want = { 1: [0, 0], 0.5: [-31.2, -41.6], 0: [-62.4, -83.2] };
  for (const fp of [1, 0.5, 0]) {
    const v = S.vsBase({ ...ONE, foodPass: fp });
    assert.equal(v.foodPass, fp);
    assert.deepEqual([v.base.start, v.base.cutMonths, man1(v.base.hand)], ['2026-01-01', 0, 1900]);
    assert.deepEqual(v.rows.map((r) => [r.start.slice(0, 4), r.cutMonths]), [['2027', 9], ['2028', 12]]);
    assert.deepEqual(v.rows.map((r) => man1(r.vsBase)), want[fp], 'foodPass=' + fp);
    // 1つめの期間は、今まで出していた単年の値（compare の handIfStay）と同じ
    assert.ok(Math.abs(v.rows[0].vsBase - S.compare({ ...ONE, foodPass: fp }).handIfStay) < 1e-6);
    // 前年との差は、丸める前の値どうしの差（表示の丸めを足し合わせない）
    assert.ok(Math.abs(v.rows[1].vsPrev - (v.rows[1].vsBase - v.rows[0].vsBase)) < 1e-6);
  }
  const z = S.vsBase({ ...ONE, foodPass: 0 });
  assert.deepEqual(z.rows.map((r) => man1(r.hand)), [1837.6, 1816.8]);
  assert.deepEqual(z.rows.map((r) => man1(r.vsPrev)), [-62.4, -20.8]);
});

test('単年：簡易課税の納税は、仕入れの値段だけを変えても変わらない', () => {
  const a = S.vsBase({ ...ONE, current: 'simple', foodPass: 1 }), b = S.vsBase({ ...ONE, current: 'simple', foodPass: 0 });
  a.rows.forEach((r, i) => assert.equal(Math.round(r.tax), Math.round(b.rows[i].tax)));
  assert.equal(Math.round(a.base.tax), Math.round(b.base.tax));
});

test('単年：法人は決算月で実際の期間と1%の月数を使う', () => {
  const cases = { 3: [['2027-04-01', 12], ['2028-04-01', 12]], 6: [['2026-07-01', 3], ['2027-07-01', 12]], 2: [['2027-03-01', 11], ['2028-03-01', 12]] };
  for (const [em, want] of Object.entries(cases)) {
    const pr = S.period('corporate', Number(em));
    const v = S.vsBase({ ...SHOP, who: 'corporate', endMonth: Number(em), start: pr.start, end: pr.end, foodPass: 0 });
    assert.deepEqual(v.rows.map((r) => [r.start, r.cutMonths]), want, '決算' + em + '月');
    assert.equal(v.rows[1].end, em === '2' ? '2029-02-28' : v.rows[1].end);
    // 1年まるごと1%なら、減税前との差は個人の12か月と同じ
    assert.equal(man1(v.rows[1].vsBase), -83.2);
  }
});

test('通しの見通し：「下がらない」を入れると、本則課税の年ごとの納税に反映される', () => {
  const want = { 1: [248, 262], 0.5: [247.7, 261.6], 0: [247.4, 261.2] };
  for (const fp of [1, 0.5, 0]) {
    const r = plan(cleanPlan({ ...SHOP, foodPass: fp, since: 'old', elected: 'unknown' }).input, TODAY);
    assert.equal(r.foodPass, fp);
    assert.deepEqual(r.periods.slice(0, 2).map((p) => man1(p.tax.general)), want[fp], 'foodPass=' + fp);
    assert.deepEqual(r.stay.taxes.slice(0, 2).map(man1), want[fp]);
    // 単年の試算・前年とくらべる見通しと同じ期間・同じ方式の額
    const v = S.vsBase({ ...ONE, foodPass: fp });
    assert.equal(Math.round(r.periods[0].tax.general), Math.round(v.rows[0].tax));
    assert.equal(Math.round(r.periods[1].tax.general), Math.round(v.rows[1].tax));
    // 簡易課税と免税は仕入れの値段で変わらない
    r.periods.forEach((p, i) => assert.equal(p.tax.simple, plan(cleanPlan({ ...SHOP, foodPass: 1 }).input, TODAY).periods[i].tax.simple));
  }
});

test('通しの見通し：2029年（1%は3か月）と2030年（0か月）も月数どおり。補正は1%の月だけ・一度だけ', () => {
  const one = plan(cleanPlan({ ...SHOP, foodPass: 1 }).input, TODAY), zero = plan(cleanPlan({ ...SHOP, foodPass: 0 }).input, TODAY);
  assert.deepEqual(zero.periods.map((p) => [p.start.slice(0, 4), p.cutMonths]), [['2027', 9], ['2028', 12], ['2029', 3], ['2030', 0]]);
  // 本則課税の差＝食材の仕入れの税の差（12,000,000 × (1.08/1.01 − 1) × 1%）× 1%の月数/12
  const perYear = 12e6 * (1.08 / 1.01 - 1) * 0.01;
  zero.periods.forEach((p, i) => assert.ok(Math.abs((one.periods[i].tax.general - p.tax.general) - perYear * p.cutMonths / 12) <= 1, p.start));
  assert.equal(zero.periods[3].tax.general, one.periods[3].tax.general);
  assert.equal(Math.round(zero.foodBuyCut * 1.01), Math.round(12e6 * 1.08));
});

test('通しの見通し：インボイスの無い仕入れ・法人の決算月でも、単年の試算と同じ額', () => {
  for (const extra of [{ noInvoiceFoodPct: 30, noInvoiceOtherPct: 20 }, { who: 'corporate', endMonth: 9 }, { who: 'corporate', endMonth: 3 }]) {
    const p = { ...SHOP, ...extra, foodPass: 0 };
    const r = plan(cleanPlan(p).input, TODAY);
    const pr = S.period(p.who, p.endMonth);
    const v = S.vsBase({ ...p, start: pr.start, end: pr.end });
    assert.equal(r.periods[0].start, v.rows[0].start);
    assert.equal(Math.round(r.periods[0].tax.general), Math.round(v.rows[0].tax), JSON.stringify(extra));
    assert.equal(Math.round(r.periods[1].tax.general), Math.round(v.rows[1].tax), JSON.stringify(extra));
  }
});

test('通しの見通し：仕入れ値の選択は 1・0.5・0 だけ。ほかや未指定は 1', () => {
  assert.equal(foodPassOf('0'), 0); assert.equal(foodPassOf(0.5), 0.5); assert.equal(foodPassOf('0.3'), 1); assert.equal(foodPassOf(undefined), 1);
  assert.equal(cleanPlan({ ...SHOP }).input.foodPass, 1);
  // 入力に foodPass が無い古い呼び出しも、今までと同じ額
  const r = plan({ ...cleanPlan(SHOP).input, foodPass: undefined }, TODAY);
  assert.equal(man1(r.periods[0].tax.general), 248);
});

test('単年：1つめの期間に簡易課税のまま高額特定資産を買っても、次の期間に本則課税へ切り替えない（通しの見通しと同じ）', () => {
  const p = { ...ONE, current: 'simple', foodPass: 0, highAsset: true, highAssetDate: '2027-06' };
  const v = S.vsBase(p);
  assert.deepEqual(v.rows.map((r) => r.method), ['simple', 'simple']);
  const r = plan(cleanPlan({ ...SHOP, current: 'simple', foodPass: 0, highAsset: true, highAssetDate: '2027-06' }).input, TODAY);
  assert.deepEqual(r.stay.taxes.slice(0, 2), v.rows.map((x) => Math.round(x.tax)));
  // 本則課税の期間に買った時は、次の期間から制限がかかる（本則課税のまま）
  const g = S.vsBase({ ...p, current: 'general' });
  assert.deepEqual(g.rows.map((x) => x.method), ['general', 'general']);
  // 1つめより前に買った時（方式が分からない）は、今までどおり制限あり＝本則課税で計算
  const before = S.vsBase({ ...p, highAssetDate: '2026-06' });
  assert.equal(before.rows[0].method, 'general');
});
