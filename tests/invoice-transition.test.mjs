// インボイスの無い仕入れの割合の時期による変化（80%→70%→50%→30%）、食材と経費の割合の分離、
// 高額特定資産の制限を期間ごとに判定すること（Codex 36回目の指摘・2026-12-15）
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { plan, cleanPlan } from '../functions/_lib/plan.mjs';
import { TOOL } from '../functions/_lib/tools.mjs';
const require = createRequire(import.meta.url);
const S = require('../site/calc.js');

// Codex の再現条件：店内飲食1,000万円・10%の経費120万円・インボイスなし100%・本則課税
const CASE = { eatIn: 10000000, otherBuy: 1200000, noInvoiceOtherPct: 100, current: 'general' };
const r0 = (n) => Math.round(n);

test('経過措置の割合は仕入れの月で決まる（国税庁 令和8年度改正）', () => {
  assert.equal(S.noInvoiceRateAt(202609), 0.8);
  assert.equal(S.noInvoiceRateAt(202610), 0.7);
  assert.equal(S.noInvoiceRateAt(202809), 0.7);
  assert.equal(S.noInvoiceRateAt(202810), 0.5);
  assert.equal(S.noInvoiceRateAt(203010), 0.3);
  assert.equal(S.noInvoiceRateAt(203110), 0);
  assert.ok(Math.abs(S.noInvoiceRateAvg('2026-01-01', '2026-12-31') - 0.775) < 1e-9);
});

test('個人：令和8年分（今の納税）は907,000円、令和9年分は916,000円', () => {
  const c = S.compare({ ...CASE, who: 'individual', share: 9 / 12 });
  assert.equal(r0(c.nowTax), 907000);
  assert.equal(r0(c.stayTax), 916000);
});

test('法人・4月決算：令和9年4月期は80%の月を含み911,000円', () => {
  const pr = S.period('corporate', 4);
  const c = S.compare({ ...CASE, who: 'corporate', endMonth: 4, share: S.cutMonths(pr.start, pr.end) / 12 });
  assert.equal(pr.start, '2026-05-01');
  assert.equal(r0(c.stayTax), 911000);
});

test('通しの見通しは、期間ごとの割合で本則課税が変わる（2027〜2030年）', () => {
  const { input } = cleanPlan({ ...CASE, who: 'individual' });
  const r = plan(input, '2026-12-15');
  assert.deepEqual(r.periods.map((p) => p.tax.general), [916000, 922000, 940000, 946000]);
  assert.ok(r.notes.some((n) => n.includes('仕入れの時期の割合')));
});

test('食材と10%の経費で、インボイスの無い割合を別々に計算する', () => {
  const base = { foodBuy: 1000000, otherBuy: 1000000, eatIn: 5000000, foodRate: S.RATE.foodCut, noInvoiceRate: 0.7 };
  assert.equal(r0(S.compute({ ...base, noInvoiceFoodPct: 100, noInvoiceOtherPct: 0 }).noInvoiceLost), 3000);
  // 古い1つの欄は、両方に同じ割合として使う（金額全体で50%でも、税額はずれる）
  assert.equal(r0(S.compute({ ...base, noInvoicePct: 50 }).noInvoiceLost), 16500);
});

test('AI の窓口も同じ計算（今の納税・期間ごとの割合・画面のリンク）', () => {
  const r = TOOL.compare_tax_methods.run({ eatIn: 10000000, otherBuy: 1200000, noInvoiceOtherPct: 100, baseSales: 10000000, invoice: true });
  assert.equal(r.nowTaxYen, 907000);
  assert.equal(r.stayTaxYen, 916000);
  assert.equal(r.inputsUsed.noInvoiceOtherPct, 100);
  assert.ok(r.assumptions.some((a) => a.includes('by the month of purchase')));
  assert.ok(!r.assumptions.some((a) => a.includes('full consumption tax')));
  assert.equal(new URL(r.openInBrowser).searchParams.get('noInvoiceOtherPct'), '100');
});

// 簡易課税の方がずっと少ない飲食店
const SHOP = { eatIn: 30000000, otherBuy: 3000000, baseSales: 30000000, eatInKubun: 4, current: 'general', who: 'individual', highAsset: true };

test('高額特定資産：2025年に買った個人は、2028年分から簡易課税も選べる', () => {
  assert.equal(S.highAssetLimit('2025-06', 'individual'), '2027-12-31');
  const { input } = cleanPlan({ ...SHOP, highAssetDate: '2025-06' });
  const r = plan(input, '2026-12-15');
  assert.deepEqual(r.periods.map((p) => p.highAssetBound), [true, false, false, false]);
  assert.equal(r.best.path[0], 'general');
  assert.equal(r.best.path[1], 'simple');
  const f = r.best.filings.find((x) => x.to === 'simple');
  assert.equal(f.deadline, '2027-12-31');
  assert.equal(f.notBefore, '2027-01-01');
});

test('高額特定資産：買った月が無い時は、どの期間も本則だけで、言い切らない', () => {
  const { input } = cleanPlan(SHOP);
  const r = plan(input, '2026-12-15');
  assert.ok(r.best.path.every((m) => m === 'general'));
  assert.ok(r.notes.some((n) => n.includes('取得の月が分からない')));
});

test('高額特定資産：法人は事業年度の初日から数える', () => {
  // 3月決算・2024年5月に取得 → 2024年4月期首から3年 → 2027-03-31 まで
  assert.equal(S.highAssetLimit('2024-05', 'corporate', 3), '2027-03-31');
  const pr = S.period('corporate', 3); // 2027-04-01〜2028-03-31
  assert.equal(S.highAssetBound({ highAsset: true, highAssetDate: '2024-05', who: 'corporate', endMonth: 3 }, pr.start, pr.end), false);
  assert.equal(S.highAssetBound({ highAsset: true, highAssetDate: '2024-04', who: 'corporate', endMonth: 3 }, pr.start, pr.end), false);
  assert.equal(S.highAssetBound({ highAsset: true, highAssetDate: '2025-03', who: 'corporate', endMonth: 3 }, pr.start, pr.end), false); // 2025年3月は2024年4月期首の年度
  assert.equal(S.highAssetBound({ highAsset: true, highAssetDate: '2025-04', who: 'corporate', endMonth: 3 }, pr.start, pr.end), true);
});

test('単年の比べ：制限が明けた期間は簡易課税も選べ、3割特例の案内の判定にも使う', () => {
  const c = S.compare({ ...SHOP, highAssetDate: '2024-03', share: 9 / 12 });
  assert.equal(c.highAsset, false);
  assert.ok(c.options.find((o) => o.key === 'simple').allowed);
  const c2 = S.compare({ ...SHOP, highAssetDate: '2026-03', share: 9 / 12 });
  assert.equal(c2.highAsset, true);
  assert.ok(!c2.options.find((o) => o.key === 'simple').allowed);
});

// Codex 37回目：制限が明けた後の、課税事業者の選択と届出（国税庁 No.6502・No.6501・No.6629）
const SMALL = { eatIn: 8000000, baseSales: 5000000, current: 'general', who: 'individual', highAsset: true, highAssetDate: '2025-07', invoice: false };

test('制限が明けて免税になる人（選択届なし）には、選択不適用届ではなく「なくなった旨の届出書」を出す', () => {
  const { input } = cleanPlan({ ...SMALL, elected: 'no' });
  const r = plan(input, '2026-12-15');
  assert.deepEqual(r.best.path, ['general', 'exempt', 'exempt', 'exempt']);
  assert.ok(!r.best.filings.some((f) => f.form === '課税事業者選択不適用届出書'));
  const f = r.best.filings.find((x) => x.index === 1);
  assert.equal(f.form, '消費税の納税義務者でなくなった旨の届出書');
  assert.equal(f.info, true);
  assert.equal(r.ifElected, null);
});

test('制限が明けても還付のため本則を続ける人には、課税事業者選択届出書を案内する', () => {
  const { input } = cleanPlan({ ...SMALL, eatIn: 1000000, otherBuy: 2000000, elected: 'no' });
  const r = plan(input, '2026-12-15');
  assert.ok(r.best.path.every((m) => m === 'general'));
  const f = r.best.filings.find((x) => x.form === '課税事業者選択届出書');
  assert.ok(f, '選択届の案内がある');
  assert.equal(f.index, 1);
  assert.equal(f.deadline, '2027-12-31');
  assert.ok(r.notes.some((n) => n.includes('課税事業者選択届出書を出していなければ')));
});

test('選択届を出したか分からない人には、両方の場合を出す', () => {
  const { input } = cleanPlan({ ...SMALL, elected: 'unknown' });
  const r = plan(input, '2026-12-15');
  assert.equal(r.best.filings.find((x) => x.index === 1).form, '消費税の納税義務者でなくなった旨の届出書');
  assert.ok(r.ifElected);
  assert.equal(r.ifElected.filings.find((x) => x.index === 1).form, '課税事業者選択不適用届出書');
});

test('選択届を出している人は、これまでどおり選択不適用届', () => {
  const { input } = cleanPlan({ ...SMALL, elected: 'yes' });
  const r = plan(input, '2026-12-15');
  assert.equal(r.best.filings.find((x) => x.index === 1).form, '課税事業者選択不適用届出書');
});

test('古い noInvoicePct から引き継いだ2つの欄は、既定の値の一覧に入れない', () => {
  const r = TOOL.compare_tax_methods.run({ eatIn: 10000000, otherBuy: 1200000, noInvoicePct: 55 });
  assert.equal(r.inputsUsed.noInvoiceFoodPct, 55);
  assert.equal(r.inputsUsed.noInvoiceOtherPct, 55);
  assert.ok(!r.inputsUsed.defaulted.includes('noInvoiceFoodPct'));
  assert.ok(!r.inputsUsed.defaulted.includes('noInvoiceOtherPct'));
});

// Codex 38回目：選択届を出していない人には、始めた時期による2年の決まりを掛けない
test('選択届なし・本則：始めた時期を変えても見通しは変わらない（80万円のまま）', () => {
  const totals = ['old', 'last', 'this'].map((since) => {
    const { input } = cleanPlan({ ...SMALL, elected: 'no', since });
    const r = plan(input, '2026-12-15');
    assert.deepEqual(r.best.path, ['general', 'exempt', 'exempt', 'exempt']);
    return r.best.total;
  });
  assert.deepEqual(totals, [800000, 800000, 800000]);
});

test('選択届を出している人は、始めた時期の2年の決まりが残る', () => {
  const { input } = cleanPlan({ ...SMALL, elected: 'yes', since: 'this' });
  const r = plan(input, '2026-12-15');
  assert.notEqual(r.best.path[1], 'exempt');
});

test('これから買う（見通しの中の期間に買う）時、その期間を本則にしない道には制限がかからない', () => {
  const { input } = cleanPlan({ eatIn: 30000000, otherBuy: 3000000, baseSales: 30000000, eatInKubun: 4, current: 'simple', since: 'this', highAsset: true, highAssetDate: '2028-06' });
  const r = plan(input, '2026-12-15'); // 以前は道が1つも無く止まっていた
  assert.deepEqual(r.best.path.slice(0, 2), ['simple', 'simple']);
  assert.ok(r.best.bound.every((b) => !b));
});

test('CSV に「提出できる最初の日」が出る', async () => {
  const { createRequire } = await import('node:module');
  const PC = createRequire(import.meta.url)('../site/plancsv.js');
  const { input } = cleanPlan({ ...SHOP, highAssetDate: '2025-06' });
  const rows = PC.rows(plan(input, '2026-12-15'), '2026-12-15');
  const head = rows.find((x) => x[0] && String(x[0]).startsWith('要る届出'));
  assert.equal(head[6], '提出できる最初の日');
  assert.ok(rows.some((x) => x[0] === '簡易課税制度選択届出書' && x[6] === '2027-01-01'));
});

test('Codex 39回目: これから買う資産の制限の期間を、実際の年月で書く', () => {
  const { input } = cleanPlan({ otherSales: 1000000, otherBuy: 2000000, baseSales: 5000000, otherKubun: 4, highAsset: true, highAssetDate: '2028-06', current: 'general', who: 'individual', endMonth: 12, elected: 'no' });
  const r = plan(input, '2026-12-15');
  const n = r.notes.find((x) => x.includes('高額特定資産'));
  assert.ok(n.includes('2028年6月に本則課税で取得する場合'));
  assert.ok(n.includes('2029年1月から2030年12月までの期間は、本則課税だけ'));
  assert.ok(!n.includes('はじめの'));
});

test('Codex 39回目: 選択届が「わからない」時は、出していない場合と出している場合を、それぞれの答えと同じ計算で出す', () => {
  const base = { eatIn: 0, foodSales: 9000000, foodBuy: 2000000, otherBuy: 1000000, baseSales: 9000000, current: 'general', foodKubun: 2, who: 'individual', endMonth: 12, since: 'this' };
  const get = (el) => plan(cleanPlan({ ...base, elected: el }).input, '2026-12-15');
  const un = get('unknown'); const no = get('no'); const yes = get('yes');
  assert.deepEqual(un.best.path, no.best.path);
  assert.equal(Math.round(un.best.total), Math.round(no.best.total));
  assert.deepEqual(un.ifElected.path, yes.best.path);
  assert.equal(Math.round(un.ifElected.total), Math.round(yes.best.total));
  assert.deepEqual(un.ifElected.filings.map((f) => f.form), yes.best.filings.map((f) => f.form));
  assert.ok(!un.notes.some((x) => x.includes('始めた時期の欄は計算に使っておりません')));
});

test('Codex 39回目: 2つ目の欄の見出しは「すでに課税事業者選択届出書を提出している場合」（2年を過ぎている、と限らない）', () => {
  const fs = require('node:fs');
  for (const f of ['site/planui.js', 'site/plancsv.js', 'functions/_lib/plan.mjs']) {
    const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.ok(!src.includes('2年を過ぎている場合'), f);
  }
  const PC = require('../site/plancsv.js');
  const { input } = cleanPlan({ eatIn: 0, foodSales: 9000000, foodBuy: 2000000, otherBuy: 1000000, baseSales: 9000000, current: 'general', foodKubun: 2, since: 'this' });
  const rows = PC.rows(plan(input, '2026-12-15'), '2026-12-15');
  assert.ok(rows.some((x) => x[0] === 'すでに課税事業者選択届出書を提出している場合'));
});
