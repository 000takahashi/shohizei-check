// 前年とくらべる見通し（site/yoy.js）と、帳簿の月ごとの集計（bulk.js の byMonth）
const test = require('node:test');
const assert = require('node:assert');
const S = require('../site/calc.js');
const B = require('../site/bulk.js');
const Y = require('../site/yoy.js');

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.5, `${msg}: ${a} と ${b}`);
const YEAR = { eatIn: 24_000_000, foodSales: 12_000_000, otherSales: 1_200_000, foodBuy: 9_600_000, otherBuy: 6_000_000 };
const KUBUN = { foodKubun: 3, eatInKubun: 4, otherKubun: 4, deliveryKubun: 4 };

test('帳簿の月ごとの集計を足すと、1年の合計と同じ', () => {
  const csv = '日付,収支区分,勘定科目,税区分,金額\n' +
    '2026/01/05,収入,売上高,課税売上8%（軽）,108000\n' +
    '2026/01/09,収入,売上高,課税売上10%,220000\n' +
    '2026/02/03,支出,仕入高,課対仕入8%（軽）,54000\n' +
    '2026/02/20,収入,売上高,課税売上8%（軽）,216000\n' +
    '2026/03/01,支出,消耗品費,課対仕入10%,11000\n';
  const r = B.run(csv, {});
  assert.deepStrictEqual(Object.keys(r.byMonth).sort(), ['2026-01', '2026-02', '2026-03']);
  for (const k of ['saleR', 'saleS', 'buyR', 'buyS']) {
    near(Object.values(r.byMonth).reduce((s, m) => s + m[k], 0), r.totals[k], k);
  }
  assert.strictEqual(r.byMonth['2026-02'].saleR, 200000);
});

test('日付の読めない行は月ごとに入れない（1年の合計には入る）', () => {
  const r = B.run('日付,収支区分,勘定科目,税区分,金額\n2026/01/05,収入,売上高,課税売上8%（軽）,108000\nあした,収入,売上高,課税売上8%（軽）,108000\n', {});
  assert.strictEqual(r.totals.saleR, 200000);
  assert.strictEqual(r.byMonth['2026-01'].saleR, 100000);
});

test('均した前年・量も値段もそのままなら、1年の差は calc.js の compare と同じ（本則・令和9年分）', () => {
  const base = Y.fromAnnual(YEAR);
  for (const foodPass of [1, 0.5, 0]) {
    const f = Y.forecast(base, { start: '2027-01', method: 'general', pricePass: 1, foodPass, kubun: KUBUN });
    const c = S.compare(Object.assign({}, YEAR, KUBUN, { share: 9 / 12, current: 'general', foodPass }));
    assert.strictEqual(f.cutMonths, 9);
    near(f.total.next.tax, c.options.find((o) => o.key === 'general').tax, '見通しの納税');
    near(f.total.prev.tax, c.nowTax, '前年の納税');
    near(f.diff.keep, c.handIfStay, '残る額の差 foodPass=' + foodPass);
  }
});

test('簡易課税も compare と同じ納税になる', () => {
  const f = Y.forecast(Y.fromAnnual(YEAR), { start: '2027-01', method: 'simple', kubun: KUBUN });
  const c = S.compare(Object.assign({}, YEAR, KUBUN, { share: 9 / 12, current: 'simple' }));
  near(f.total.next.tax, c.options.find((o) => o.key === 'simple').tax, '簡易');
  assert.strictEqual(f.other.method, 'general');
});

test('免税は消費税が0', () => {
  const f = Y.forecast(Y.fromAnnual(YEAR), { method: 'exempt' });
  assert.strictEqual(f.total.next.tax, 0);
  assert.strictEqual(f.other, null);
});

test('税込の値段そのまま（pricePass 0）なら、持ち帰りの税込の売上は前年と同じ', () => {
  const f = Y.forecast(Y.fromAnnual({ foodSales: 1_200_000 }), { start: '2027-01', pricePass: 0 });
  near(f.total.next.sales, f.total.prev.sales, '税込の売上');
  const g = Y.forecast(Y.fromAnnual({ foodSales: 1_200_000 }), { start: '2027-01', pricePass: 1 });
  near(g.total.next.sales - g.total.prev.sales, 9 * 100_000 * (0.01 - 0.08), '本体の値段そのまま');
});

test('量の増減は1%の月だけ・食材の仕入れも売れる量に合わせて動く', () => {
  const f = Y.forecast(Y.fromAnnual({ foodSales: 1_200_000, foodBuy: 600_000 }), { start: '2027-01', custFood: 10, pricePass: 1, foodPass: 1 });
  const jan = f.rows[0], apr = f.rows[3];
  assert.strictEqual(jan.cut, false); assert.strictEqual(apr.cut, true);
  near(jan.diff.sales, 0, '1月は前年と同じ');
  near(apr.next.salesEx, 110_000, '4月の税抜の売上は1割増え');
  near(apr.next.costs, 55_000 * 1.01, '4月の食材も1割増え');
});

test('月ごとの帳簿では、同じ暦の月どうしを比べ、無い月は知らせる', () => {
  const res = { byMonth: { '2026-04': { saleR: 100, saleS: 0, buyR: 0, buyS: 0 }, '2026-12': { saleR: 300, saleS: 0, buyR: 0, buyS: 0 } } };
  const base = Y.fromBulk(res, 'eatIn');
  assert.deepStrictEqual(base.have, [4, 12]);
  const f = Y.forecast(base, { start: '2027-01', pricePass: 0 });
  assert.strictEqual(f.missing.length, 10);
  near(f.rows[3].prev.salesEx, 100, '4月');
  near(f.rows[11].prev.salesEx, 300, '12月');
});

test('13か月以上の帳簿は新しい12か月を使う', () => {
  const byMonth = {};
  for (let i = 0; i < 14; i++) { const ym = Y.ymAdd('2025-01', i); byMonth[ym] = { saleR: i, saleS: 0, buyR: 0, buyS: 0 }; }
  const base = Y.fromBulk({ byMonth }, 'eatIn');
  assert.strictEqual(base.from, '2025-03');
  assert.strictEqual(base.months[1].foodSales, 12); // 2026-01
});

test('比べる年の候補：個人は令和9年から3年、法人は決算月の翌月から', () => {
  assert.deepStrictEqual(Y.periods('individual').map((p) => [p.start, p.cutMonths]), [['2027-01', 9], ['2028-01', 12], ['2029-01', 3]]);
  assert.strictEqual(Y.periods('corporate', 3)[0].start, '2027-04');
});

test('変な数字は丸める（量は±90%まで・割合は0〜1）', () => {
  const f = Y.forecast(Y.fromAnnual(YEAR), { custFood: 500, custEat: 'x', pricePass: 3, start: 'abc' });
  assert.strictEqual(f.custFood, 90); assert.strictEqual(f.custEat, 0); assert.strictEqual(f.pricePass, 1); assert.strictEqual(f.start, '2027-01');
});

test('CSV の行に合計と注意が入る', () => {
  const rows = Y.csvRows(Y.forecast(Y.fromAnnual(YEAR), {}), '2026-12-12');
  assert.ok(rows.some((r) => r[0] === '合計'));
  assert.ok(rows[rows.length - 1][0].includes('対象外'));
  assert.strictEqual(rows.filter((r) => /^\d{4}年\d{2}月$/.test(r[0])).length, 12);
});

test('インボイスの無い仕入れの割合を入れても、compare と同じ（引ける割合は月ごと）', () => {
  const opt = { noInvoiceFoodPct: 30, noInvoiceOtherPct: 20 };
  const f = Y.forecast(Y.fromAnnual(YEAR), Object.assign({ start: '2027-01', method: 'general', kubun: KUBUN }, opt));
  const c = S.compare(Object.assign({}, YEAR, KUBUN, opt, { share: 9 / 12, current: 'general' }));
  near(f.total.next.tax, c.options.find((o) => o.key === 'general').tax, '見通しの納税');
  near(f.total.prev.tax, c.nowTax, '前年の納税');
  const g = Y.forecast(Y.fromAnnual(YEAR), { start: '2027-01', method: 'general', kubun: KUBUN });
  assert.ok(f.total.next.tax > g.total.next.tax, '引けない分だけ納税が増える');
});

// ---- Codex 依頼文56 の指摘（A-1〜A-5）----
const SIMPLE3 = { foodKubun: 3, eatInKubun: 3, otherKubun: 3, deliveryKubun: 3 };
const FOOD12 = { eatIn: 0, foodSales: 12_000_000, otherSales: 0, foodBuy: 0, otherBuy: 0 };

test('前年の側も、その月が1%の期間なら1%で計算する（令和10年・11年。Codex の再現表と同じ）', () => {
  const base = Y.fromAnnual(FOOD12);
  const want = {
    '2027-01': { prev: 288_000, next: 72_000, keep: -414_000 },
    '2028-01': { prev: 72_000, next: 0, keep: -138_000 },
    '2029-01': { prev: 0, next: 216_000, keep: 414_000 },
  };
  for (const start of Object.keys(want)) {
    const f = Y.forecast(base, { start, method: 'simple', pricePass: 1, foodPass: 1, kubun: SIMPLE3 });
    near(f.total.prev.tax, want[start].prev, start + ' 前年の納税');
    near(f.total.next.tax, want[start].next, start + ' 見通しの納税');
    near(f.diff.keep, want[start].keep, start + ' 残る額の差');
  }
});

test('前年も1%の月には、値段と量の変化を重ねてかけない', () => {
  const base = Y.fromAnnual(FOOD12);
  const f = Y.forecast(base, { start: '2028-01', method: 'general', pricePass: 0, foodPass: 1, custFood: 10, custEat: 0, kubun: KUBUN });
  for (const r of f.rows) {
    if (r.prevCut && r.cut) {
      near(r.next.sales, r.prev.sales, r.ym + ' 両方1%なら売上は同じ');
      near(r.diff.keep, 0, r.ym + ' 両方1%なら残る額も同じ');
    }
  }
  // 2028年1〜3月は前年8%→1%なので変化がある
  assert.ok(f.rows[0].diff.sales > 0);
  // 2029年4月以降（1%→8%）は、2028年（1%）から1%になる前の売上に戻る
  const g = Y.forecast(base, { start: '2029-01', method: 'general', pricePass: 0, foodPass: 1, custFood: 10, kubun: KUBUN });
  const apr = g.rows.find((r) => r.ym === '2029-04');
  assert.ok(apr.prevCut && !apr.cut);
  near(apr.next.salesEx, 1_000_000, '8%に戻った月の税抜き売上');
});

test('帳簿が1%の時期の物なら、1%の月に重ねてかけず、8%の月は戻す', () => {
  const byMonth = {};
  for (let m = 1; m <= 12; m++) byMonth['2028-' + String(m).padStart(2, '0')] = { saleR: 1_100_000, saleS: 0, buyR: 0, buyS: 0 };
  const base = Y.fromBulk({ byMonth }, 'eatIn');
  const f = Y.forecast(base, { start: '2028-01', method: 'general', pricePass: 1, foodPass: 1, custFood: 10, kubun: KUBUN });
  // 前年1%・比べる月1%の月は、帳簿の数字そのまま
  near(f.rows[5].prev.salesEx, 1_100_000, '6月の前年');
  near(f.rows[5].next.salesEx, 1_100_000, '6月の見通し');
  // 前年8%（2027年1月）は、帳簿の1%の数字から量を戻す
  near(f.rows[0].prev.salesEx, 1_000_000, '1月の前年');
});

test('返品が上回った月のマイナスを消さない（帳簿から見通しへ）', () => {
  const csv = '日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方税区分,貸方金額\n' +
    '2026/05/10,現金,,108000,売上高,課税売上8%（軽）,108000\n' +
    '2026/06/10,売上高,課税売上8%（軽）,10800,現金,,10800\n';
  const r = B.run(csv, {});
  assert.strictEqual(r.byMonth['2026-06'].saleR, -10000);
  const base = Y.fromBulk(r, 'eatIn');
  assert.deepStrictEqual(base.neg, ['2026-06']);
  const f = Y.forecast(base, { start: '2027-01', method: 'general', kubun: KUBUN });
  near(f.total.prev.sales, 97_200, '売上（税込）');
  near(f.total.prev.tax, 7_200, '消費税');
  near(f.total.prev.keep, 90_000, '残る額');
  const jun = f.rows.find((x) => x.month === 6);
  near(jun.prev.tax, -800, '6月の消費税');
});

test('仕入れの返品が上回った月も、マイナスのまま', () => {
  const base = Y.fromBulk({ byMonth: { '2026-03': { saleR: 0, saleS: 0, buyR: -100_000, buyS: 0 } } }, 'eatIn');
  const f = Y.forecast(base, { start: '2027-01', method: 'general', kubun: KUBUN });
  const mar = f.rows.find((x) => x.month === 3);
  near(mar.prev.tax, 8_000, '仕入れが戻った分だけ納税が増える');
  near(mar.prev.costs, -108_000, '経費はマイナス');
});

test('欠けた月があっても、古い年の数字を混ぜない（新しい月から12か月だけ）', () => {
  const byMonth = { '2024-02': { saleR: 900_000, saleS: 0, buyR: 0, buyS: 0 } };
  for (let i = 0; i < 11; i++) {
    const ym = Y.ymAdd('2025-03', i);
    byMonth[ym] = { saleR: 100_000, saleS: 0, buyR: 0, buyS: 0 };
  }
  const base = Y.fromBulk({ byMonth }, 'eatIn');
  assert.strictEqual(base.from, '2025-02');
  assert.strictEqual(base.to, '2026-01');
  assert.deepStrictEqual(base.lack, ['2025-02']);
  assert.strictEqual(base.old, 1);
  assert.ok(!base.months[2], '2月は無い月として扱う');
  const f = Y.forecast(base, { start: '2027-01', method: 'general', kubun: KUBUN });
  assert.deepStrictEqual(f.missing, [2]);
});

test('1%の食料品の行を、1%で税抜きに戻す（「軽」が無くても読む）', () => {
  const r = B.run('日付,収支区分,勘定科目,税区分,金額\n2027/04/01,収入,売上高,課税売上1%（軽）,101000\n2027/04/02,収入,売上高,課税売上1%,101000\n2027/04/03,支出,仕入高,課対仕入1%（軽）,50500\n2027/04/04,収入,売上高,課税売上10%,110000\n', {});
  assert.strictEqual(r.totals.saleR, 200000);
  assert.strictEqual(r.totals.buyR, 50000);
  assert.strictEqual(r.totals.saleS, 100000);
  assert.strictEqual(r.cut, 3);
  assert.deepStrictEqual(r.skipped, {});
  assert.strictEqual(B.classify('課税売上10%', '', '').rate, 's');
  assert.strictEqual(B.classify('課税売上8%（軽）', '', '').rate, 'r');
  assert.strictEqual(B.classify('課税売上10% 1種', '', '').rate, 's');
});

test('CSV の見出しは「試算・目安」で、成立前の言い方をしない', () => {
  const f = Y.forecast(Y.fromAnnual(YEAR), { start: '2027-01', kubun: KUBUN });
  const rows = Y.csvRows(f, '2026-12-16');
  assert.strictEqual(rows[0][0], '消費税1%チェッカー 前年とくらべる見通し（試算・目安）');
  assert.ok(!JSON.stringify(rows).includes('法案'));
});

// ---- Codex 依頼文57 の指摘 ----
const allFinite = (f) => {
  const nums = [];
  for (const r of f.rows) for (const side of ['prev', 'next']) for (const k of Object.keys(r[side])) nums.push(r[side][k]);
  for (const k of ['sales', 'tax', 'keep']) nums.push(f.diff[k]);
  // CSV の行は、文字にする前の配列をそのまま見る（JSON にすると Infinity・NaN が null になり見逃すため）
  for (const row of Y.csvRows(f, 'x')) for (const cell of row) if (typeof cell === 'number') nums.push(cell);
  return nums.every(Number.isFinite);
};

test('返品が上回った月と量の変化を重ねても、仕入れがマイナスや無限大にならない', () => {
  const cases = [
    { saleR: 100_000, saleS: -90_000 }, { saleR: -90_000, saleS: 100_000 },
    { saleR: 50_000, saleS: -50_000 }, { saleR: -30_000, saleS: -20_000 }, { saleR: 0, saleS: 0 },
  ];
  for (const c of cases) {
    for (const year of ['2027', '2028']) { // 2027 は帳簿8%→1%、2028 は帳簿1%（2028年の帳簿）→ 2029 で1%→8%
      const ym = year + '-04';
      const base = Y.fromBulk({ byMonth: { [ym]: { saleR: c.saleR, saleS: c.saleS, buyR: 50_000, buyS: 0 } } }, 'eatIn');
      for (const custFood of [-30, 0, 30]) for (const method of ['general', 'simple']) {
        const start = year === '2027' ? '2027-01' : '2029-01';
        const f = Y.forecast(base, { start, method, pricePass: 0.5, foodPass: 0.5, custFood, custEat: 0, kubun: KUBUN });
        assert.ok(allFinite(f), JSON.stringify({ c, year, custFood, method }));
        for (const r of f.rows) {
          assert.ok(r.next.costs >= 0 && r.prev.costs >= 0, '仕入れの返品が無いのに仕入れがマイナス ' + JSON.stringify({ c, year, custFood, ym: r.ym }));
        }
      }
    }
  }
});

test('allFinite は CSV の中の無限大も見つける', () => {
  const f = Y.forecast(Y.fromAnnual(YEAR), { start: '2027-01', kubun: KUBUN });
  assert.ok(allFinite(f));
  const bad = Object.assign({}, f, { total: Object.assign({}, f.total, { prev: Object.assign({}, f.total.prev, { sales: Infinity }) }) });
  assert.ok(!allFinite(bad));
});

test('Codex の再現例：8%→1%で店内飲食の返品が上回っても、仕入れは持ち帰りの量で動く', () => {
  const base = Y.fromBulk({ byMonth: { '2026-04': { saleR: 100_000, saleS: -90_000, buyR: 50_000, buyS: 0 } } }, 'eatIn');
  const f = Y.forecast(base, { start: '2027-01', method: 'general', pricePass: 0, foodPass: 1, custFood: -30, custEat: 0, kubun: KUBUN });
  const apr = f.rows.find((r) => r.month === 4);
  near(apr.next.costs, 50_000 * 0.7 * 1.01, '仕入れ（税込）は 3割減の 1% 込み');
});

test('帳簿の税率がその月のふつうの税率と違う月を知らせる', () => {
  const r = B.run('日付,収支区分,勘定科目,税区分,金額\n2028/04/01,収入,売上高,課税売上8%（軽）,108000\n2026/04/01,収入,売上高,課税売上1%,101000\n2027/05/01,収入,売上高,課税売上1%,101000\n2026/05/01,収入,売上高,課税売上10%,110000\n', {});
  assert.deepStrictEqual(Object.keys(r.rateOdd).sort(), ['2026-04', '2028-04']);
  const base = Y.fromBulk(r, 'eatIn');
  assert.deepStrictEqual(base.odd, ['2028-04']); // 新しい12か月（2027-05〜2028-04）の中だけ
});
