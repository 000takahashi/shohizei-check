// 減ったお金を取り戻すには？（site/recover.js）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const R = require('../site/recover.js');
const S = require('../site/calc.js');

const EX = { kind: 'restaurant', current: 'general', who: 'individual', endMonth: 3, baseSales: 38000000, eatIn: 36000000, foodSales: 4000000, otherSales: 0, foodBuy: 12000000, otherBuy: 9000000, foodKubun: 3, eatInKubun: 4, otherKubun: 4, deliveryKubun: 4, start: '2027-01-01', end: '2027-12-31', share: 0.75, foodPass: 1 };

test('記事の例：83.2万円・300日・100人・600円', () => {
  const r = R.plan({ loss: 832000, days: 300, guests: 100, perGuest: 600 });
  assert.equal(Math.round(r.perDay), 2773);
  assert.equal(Math.round(r.perMonth), 69333);
  assert.equal(r.extraGuests, 5);
  assert.equal(Math.round(r.rate * 10) / 10, 4.6);
  assert.equal(Math.round(r.perGuestUp), 28);
});

test('1人増えると残る金額ごとの人数（切り上げ）', () => {
  const n = (g) => R.plan({ loss: 832000, days: 300, perGuest: g }).extraGuests;
  assert.deepEqual([400, 600, 800, 1000, 1500].map(n), [7, 5, 4, 3, 2]);
  assert.equal(R.plan({ loss: 300000, days: 300, perGuest: 1000 }).extraGuests, 1); // ちょうど割り切れる時は足さない
});

test('客数や1人あたりが無い時は、その行を出さない・減る額や日数が無い時は計算しない', () => {
  const r = R.plan({ loss: 832000, days: 300 });
  assert.equal(r.extraGuests, undefined); assert.equal(r.rate, undefined); assert.equal(r.perGuestUp, undefined);
  assert.equal(R.plan({ loss: 0, days: 300 }).ok, false);
  assert.equal(R.plan({ loss: 1000, days: 0 }).ok, false);
  assert.equal(R.plan({ loss: 1000, days: 400 }).ok, false);
  assert.equal(R.plan({ loss: 1000, days: 366 }).ok, true);
  assert.equal(R.plan({ loss: 1000, days: 366.9 }).ok, false); // 小数は切り捨てずに止める
  assert.equal(R.plan({ loss: 1000, days: 300.9 }).ok, false);
  assert.equal(R.plan({ loss: -5, days: 300 }).ok, false);
});

// 上の表（vsBase）の、1%が12か月の期間の行
const fullRow = (a) => S.vsBase(a).rows.find((r) => r.cutMonths === 12);

test('減る額は上の表の12か月の期間の「減税前との差」と同じ', () => {
  const a = R.lossFrom(S, EX); // 全部下がる時は減らないので「下がらない」場合の額
  assert.equal(a.worst, true);
  assert.equal(a.loss, -fullRow({ ...EX, foodPass: 0 }).vsBase);
  assert.equal(a.start, '2028-01-01');
  assert.equal(Math.round(a.loss / 1000), 832); // note 記事の約83万円
  const b = R.lossFrom(S, { ...EX, foodPass: 0.5 });
  assert.equal(b.worst, false);
  assert.equal(b.loss, -fullRow({ ...EX, foodPass: 0.5 }).vsBase);
});

test('インボイスの無い仕入れの割合が年で変わっても、表と一致する（Codex 依頼文100 A-1）', () => {
  const a = { ...EX, foodPass: 0, noInvoiceOtherPct: 100 };
  assert.equal(Math.round(R.lossFrom(S, a).loss), 944183);
  for (let m = 1; m <= 12; m++) {
    const c = { ...a, who: 'corporate', endMonth: m };
    const p = S.period('corporate', m); c.start = p.start; c.end = p.end;
    c.share = S.cutMonths(p.start, p.end) / 12;
    assert.equal(R.lossFrom(S, c).loss, -fullRow(c).vsBase, '決算' + m + '月');
  }
});

test('高額特定資産の制限が終わる期間も、表と一致する', () => {
  const a = { ...EX, current: 'simple', highAsset: true, highAssetDate: '2025-09', foodPass: 0 };
  const r = R.lossFrom(S, a);
  assert.equal(r.loss, -fullRow(a).vsBase);
  assert.equal(Math.round(r.loss), 184000);
});

test('選んだ下がり方で減らない時は「下がらない」場合の同じ期間の額、それでも減らない時は0', () => {
  const a = R.lossFrom(S, { ...EX, current: 'simple' });
  assert.equal(a.worst, true);
  assert.equal(a.loss, Math.max(0, -fullRow({ ...EX, current: 'simple', foodPass: 0 }).vsBase));
  const z = R.lossFrom(S, { ...EX, foodBuy: 0, foodSales: 0 });
  assert.equal(z.loss, 0);
});

test('画面が部品を読み、欄がある', () => {
  const h = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.ok(h.includes('<script src="recover.js"></script>'));
  assert.ok(h.includes('href="recover.css"'));
  ['recoverBox', 'recLoss', 'recDays', 'recGuests', 'recPerGuest', 'recOut'].forEach((id) => assert.ok(h.includes('id="' + id + '"'), id));
});
