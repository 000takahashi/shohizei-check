// AI の答えから、人が同じ条件を画面で開いて直せること（2026-11-30）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL } from '../functions/_lib/tools.mjs';
import SCALC from '../site/calc.js';

const SAMPLE = { preset: 'restaurant', eatIn: 30000000, foodSales: 8000000, foodBuy: 9000000, otherBuy: 6000000, baseSales: 38000000, current: 'general' };
const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const list = (name) => JSON.parse(html.match(new RegExp('var ' + name + ' = (\\[[^\\]]+\\])'))[1].replace(/'/g, '"'));
const FIELDS = list('MONEY').concat(['kind', 'current', 'who', 'endMonth', 'per', 'tax', 'foodKubun', 'eatInKubun', 'otherKubun', 'deliveryKubun', 'foodPass', 'noInvoiceFoodPct', 'noInvoiceOtherPct', 'highAssetDate']).concat(list('CHECKS'));

// 3割特例が一番少ない時は届出を勧めない。簡易課税の届出の話は filing.ifSimplifiedInstead に入る
const fl = (r) => r.filing.ifSimplifiedInstead || r.filing;

test('答えに画面で開くリンクと使った条件が付き、リンクは画面が読む欄の名前だけを使う', () => {
  for (const [name, hash] of [['compare_tax_methods', ''], ['compare_normal_year', '#year']]) {
    const r = TOOL[name].run({ ...SAMPLE, amountsIncludeTax: true });
    const u = new URL(r.openInBrowser);
    assert.equal(u.origin, 'https://shohizei-check.com');
    assert.equal(u.hash, hash);
    for (const k of u.searchParams.keys()) assert.ok(FIELDS.includes(k), k);
    assert.equal(u.searchParams.get('kind'), 'restaurant');
    assert.equal(u.searchParams.get('tax'), 'incl');
    assert.equal(u.searchParams.get('per'), 'year');
    assert.equal(u.searchParams.get('eatIn'), '30000000');
    assert.equal(u.searchParams.get('otherSales'), '');
    assert.equal(u.searchParams.get('foodKubun'), String(r.inputsUsed.foodKubun));
    assert.equal(r.inputsUsed.amountsIncludeTax, true);
    assert.ok(r.inputsUsed.defaulted.includes('who'));
    assert.ok(!r.inputsUsed.defaulted.includes('current'));
  }
});

test('2年前の売上を渡さない時は、リンクでも空欄（画面も同じく免税を選べない扱い）', () => {
  const { baseSales, ...rest } = SAMPLE;
  const r = TOOL.compare_tax_methods.run(rest);
  assert.equal(new URL(r.openInBrowser).searchParams.get('baseSales'), '');
  assert.ok(r.inputsUsed.defaulted.includes('baseSales'));
});

// ---- 案の残り（2026-11-30）：リンクを戻す・ここが変わったら・帳簿のCSV・自動で見つける案内 ----
import B from '../site/bulk.js';
import { fromScreenLink } from '../functions/_lib/tools.mjs';
import { onCard } from '../functions/mcp.mjs';

test('答えのリンクを screenLink で戻すと、同じ答えになる（月ごと・税込のリンクも1年分・税抜に直して読む）', () => {
  for (const name of ['compare_tax_methods', 'compare_normal_year']) {
    const r = TOOL[name].run({ ...SAMPLE, amountsIncludeTax: true, who: 'corporate', endMonth: 9 });
    const back = TOOL[name].run({ screenLink: r.openInBrowser });
    assert.deepEqual(back.methods, r.methods);
    assert.deepEqual(back.best, r.best);
    assert.deepEqual(back.fromScreenLink.ignored, []);
  }
  const m = fromScreenLink('https://shohizei-check.com/?eatIn=1000000&foodSales=&per=month&tax=excl&tokurei=1');
  assert.equal(m.args.eatIn, 12000000);
  assert.equal(m.args.foodSales, undefined);
  assert.ok(m.ignored.some((x) => x.startsWith('tokurei')));
  // 渡した欄はリンクより強い
  const o = TOOL.compare_tax_methods.run({ screenLink: TOOL.compare_tax_methods.run(SAMPLE).openInBrowser, foodSales: 20000000 });
  assert.equal(o.inputsUsed.foodSales, 20000000);
  assert.deepEqual(o.fromScreenLink.overriddenByArguments, ['foodSales']);
  // よそのサイトのリンクは受け取らない
  assert.equal(TOOL.compare_tax_methods.run({ screenLink: 'https://example.com/?eatIn=1' }).code, 'invalid_link');
});

test('ここが変わったら：1つの欄だけ動かし、行ごとに同じ計算とリンク', () => {
  const w = TOOL.what_if_tax_methods.run({ ...SAMPLE, vary: 'foodSales', changePct: [-50, 50] });
  assert.equal(w.baseValue, 8000000);
  assert.deepEqual(w.rows.map((r) => r.value), [4000000, 12000000]);
  for (const row of w.rows) {
    const one = TOOL.compare_tax_methods.run({ ...SAMPLE, foodSales: row.value });
    assert.equal(row.bestTaxYen, one.best.taxYen);
    assert.equal(new URL(row.openInBrowser).searchParams.get('foodSales'), String(row.value));
  }
  const v = TOOL.what_if_tax_methods.run({ ...SAMPLE, vary: 'otherBuy', values: '1000000,2000000' });
  assert.deepEqual(v.rows.map((r) => r.value), [1000000, 2000000]);
  assert.equal(TOOL.what_if_tax_methods.run({ ...SAMPLE, vary: 'eatIn', values: [1], changePct: [1] }).error, 'invalid_input');
  assert.equal(TOOL.what_if_tax_methods.run({ ...SAMPLE, vary: 'eatIn', values: Array(16).fill(1) }).error, 'invalid_input');
});

test('帳簿のCSV：画面の読み方と同じ合計で比べ、リンクで合計を開ける', () => {
  const c = TOOL.summarize_ledger_csv.run({ csv: B.SAMPLE, preset: 'restaurant' });
  const res = B.run(B.SAMPLE, { included: 'auto' });
  assert.deepEqual(c.annualAmounts, B.toForm(res, 'eatIn', 12));
  assert.equal(c.read.used, 5);
  assert.equal(c.comparison.best.taxYen, TOOL.compare_tax_methods.run({ preset: 'restaurant', ...B.toForm(res, 'eatIn', 12) }).best.taxYen);
  assert.equal(new URL(c.openInBrowser).searchParams.get('eatIn'), String(c.annualAmounts.eatIn));
  assert.equal(TOOL.summarize_ledger_csv.run({ csv: 'a,b\n1,2' }).code, 'no_rows');
});

test('帳簿のCSV：日付の読めない行があれば1年分に直さず、annualScale も 1 にする（弥生の形式）', () => {
  const csv = '2110,,,2026/04/03,現金,,,対象外,11000,1000,売上高,,,課税売上込10%,11000,1000,,,,0,,,0,0,no\r\n'
    + '2101,,,,現金,,,対象外,22000,2000,売上高,,,課税売上込10%,22000,2000,,,,0,,,0,0,no\r\n'
    + '2000,,,,現金,,,対象外,5500,500,売上高,,,課税売上込10%,5500,500,,,,0,,,0,0,no\r\n';
  const c = TOOL.summarize_ledger_csv.run({ csv, preset: 'restaurant' });
  assert.equal(c.read.yayoiFormat, true);
  assert.equal(c.annualScale, 1);
  assert.equal(c.read.undatedRows, 1);
  assert.equal(c.annualAmounts.eatIn, 35000);
  assert.deepEqual(c.read.heldLines, []);
});

test('帳簿のCSV：弥生の伝票の2行目の別の日付は1行目に合わせ、倍率も1か月分で出す', () => {
  const csv = '2110,,,2026/04/01,仕入高,,,課対仕入込10%,110000,10000,買掛金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2101,,,2026/05/01,仕入高,,,課対仕入込10%,110000,10000,買掛金,,,対象外,110000,0,,,,0,,,0,0,true\r\n'
    + '2000,,,2026/04/02,仕入高,,,課対仕入込10%,110000,1000000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n';
  const c = TOOL.summarize_ledger_csv.run({ csv, preset: 'restaurant' });
  assert.equal(c.annualScale, 12);
  assert.equal(c.annualAmounts.otherBuy, 2400000);
  assert.deepEqual(c.read.dateMovedLines, [2]);
  assert.deepEqual(c.read.heldLines, [3]);
});

test('帳簿のCSV：全部の行が確認待ちの弥生の表でも、理由と行番号を返す', () => {
  const c = TOOL.summarize_ledger_csv.run({ csv: '2000,,,2026/04/02,仕入高,,,課対仕入込10%,110000,1000000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n' });
  assert.equal(c.code, 'no_rows');
  assert.equal(c.yayoiFormat, true);
  assert.deepEqual(c.heldLines, [1]);
  assert.equal(c.skipped['確認待ち（消費税額が金額より大きい）'], 1);
});

test('帳簿のCSV：源泉徴収税額の列は使わず、理由の混ざった弥生の表でも行番号を返す', () => {
  const c = TOOL.summarize_ledger_csv.run({ csv: '日付,収支区分,勘定科目,税区分,金額,源泉徴収税額\r\n2026/04/01,支出,外注費,課対仕入10%,110000,0\r\n2026/04/02,支出,外注費,課対仕入10%,-11000,-3000\r\n', annualize: false });
  assert.equal(c.totalsExcludingTax.purchases10, 90000);
  assert.equal(c.read.taxColumnIgnored, null);
  const d = TOOL.summarize_ledger_csv.run({ csv: '日付,税区分,金額,預り税額\r\n2026/04/01,課対仕入10%,110000,3000\r\n', amountsIncludeTax: 'yes', annualize: false });
  assert.equal(d.read.taxColumnIgnored, '預り税額');
  assert.equal(d.totalsExcludingTax.purchases10, 100000);
  const e = TOOL.summarize_ledger_csv.run({ csv: '日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,10800,900\r\n', annualize: false });
  assert.equal(e.totalsExcludingTax.purchases10, 9900);
  assert.equal(e.read.taxMismatchCount, 1);
  assert.deepEqual(e.read.taxMismatchLines, [2]);
  const f = TOOL.summarize_ledger_csv.run({ csv: '日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,10800,900\r\n', annualize: false, taxFromRate: true });
  assert.equal(f.totalsExcludingTax.purchases10, 9818);
  const y = TOOL.summarize_ledger_csv.run({ csv: '2000,,,2026/04/02,仕入高,,,課対仕入込10%,110000,1000000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/03,仕入高,,,課対仕入込10%,110,000,10000,現金,,,対象外,110,000,0,,,,0,,,0,0,no\r\n' });
  assert.equal(y.code, 'no_rows');
  assert.deepEqual(y.heldLines, [1, 2]);
});

test('自動で見つける案内：/.well-known/mcp.json に窓口と道具と姉妹サイト', async () => {
  const res = await onCard({ request: new Request('https://shohizei-check.com/.well-known/mcp.json') });
  const card = await res.json();
  assert.equal(card.transport.url, 'https://shohizei-check.com/mcp');
  assert.deepEqual(card.tools.map((t) => t.name), Object.keys(TOOL));
  assert.ok(card.related.some((r) => r.mcp === 'https://menzei-check.com/mcp'));
  assert.equal(card.authentication.required, false);
});

test('画面に「AIに渡す」があり、リンクに今の条件を入れる', () => {
  assert.ok(html.includes('id="btnToAi"'));
  assert.ok(/btnToAi'\)\.addEventListener[\s\S]{0,400}FIELDS\.forEach/.test(html));
});

// 食材の仕入れ値が下がらなかったら（2026-12-03）：画面の選択を AI の窓口でも引き継ぐ
test('foodPass：リンクから読み、答えとリンクに戻し、計算は画面と同じ', () => {
  const m = fromScreenLink('https://shohizei-check.com/?eatIn=36000000&foodSales=4000000&foodBuy=12000000&otherBuy=9000000&tax=excl&per=year&foodPass=0');
  assert.equal(m.args.foodPass, '0');
  const base = { eatIn: 36e6, foodSales: 4e6, foodBuy: 12e6, otherBuy: 9e6, baseSales: 38e6, current: 'general' };
  const r0 = TOOL.compare_tax_methods.run({ ...base, foodPass: '0' });
  const r1 = TOOL.compare_tax_methods.run(base);
  assert.equal(r1.foodPurchasePrices.foodPass, '1');
  assert.ok(r1.inputsUsed.defaulted.includes('foodPass'));
  assert.equal(r1.foodPurchasePrices.cashChangeIfStayYen, 0);
  assert.ok(r0.foodPurchasePrices.cashChangeIfStayYen < -600000);
  assert.equal(new URL(r0.openInBrowser).searchParams.get('foodPass'), '0');
  const viaLink = TOOL.compare_tax_methods.run({ screenLink: r0.openInBrowser });
  assert.equal(viaLink.foodPurchasePrices.cashChangeIfStayYen, r0.foodPurchasePrices.cashChangeIfStayYen);
});

test('画面の説明：本則課税の納税が減るお店に「納税は増えます」と言い切らない', () => {
  assert.ok(!html.includes('メニューの値段がそのままなら納税は増えます'));
  assert.ok(html.includes('どちらが多く減るかで、納税は増えも減りもします'));
});

// Codex 2回目（2026-12-03）：2割特例の画面を AI に渡した時と、リンクの無効な値下げの割合
const TOKUREI_LINK = 'https://shohizei-check.com/?eatIn=6000000&foodSales=1000000&otherSales=&foodBuy=2000000&otherBuy=1000000&baseSales=9000000&tax=excl&per=year&current=tokurei&who=individual&tokurei=&invoice=&foodPass=0.5';
test('2割特例のリンク：AI の答えに、特例は計算していないと一番上の注意で書く', () => {
  const r = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK });
  assert.equal(r.nowMethod, 'general');
  assert.equal(r.foodPurchasePrices.foodPass, '0.5');
  assert.match(r.fromScreenLink.warning, /special rule/);
  assert.equal(r.notes[0], r.fromScreenLink.warning);
  assert.ok(r.fromScreenLink.ignored.some((x) => x.startsWith('current=tokurei')));
  const w = TOOL.what_if_tax_methods.run({ screenLink: TOKUREI_LINK, vary: 'foodSales', changePct: [10] });
  assert.match(w.fromScreenLink.warning, /special rule/);
  // 特例を見る案内は、特例が残った元のリンク（openInBrowser は本則で特例なし）
  assert.match(r.fromScreenLink.warning, /specialRuleLink/);
  const sp = new URL(r.fromScreenLink.specialRuleLink).searchParams;
  assert.equal(sp.get('current'), 'tokurei');
  assert.equal(sp.get('foodPass'), '0.5');
  assert.equal(new URL(w.fromScreenLink.specialRuleLink).searchParams.get('current'), 'tokurei');
  // 2割特例を使った方は、画面でも「今は2割特例」で開く（届出の期限が画面とそろう）
  assert.equal(new URL(r.openInBrowser).searchParams.get('current'), 'tokurei');
  const tk = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('current=tokurei', 'current=general').replace('tokurei=&', 'tokurei=1&') });
  assert.equal(new URL(tk.fromScreenLink.specialRuleLink).searchParams.get('tokurei'), '1');
  const plain = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('current=tokurei', 'current=general') });
  assert.equal(plain.fromScreenLink.warning, undefined);
  assert.equal(plain.fromScreenLink.specialRuleLink, undefined);
  const corp = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('who=individual', 'who=corporate') });
  assert.equal(corp.fromScreenLink.warning, undefined);
});

test('画面：2割・3割特例の時は「AIに渡す」の下と、コピーする文に注意を出す', () => {
  assert.ok(html.includes('id="aiTokureiNote"'));
  assert.ok(html.includes("$('aiTokureiNote').hidden = !tokureiOn;"));
  assert.ok(/btnToAi'\)\.addEventListener[\s\S]{0,1200}AI の窓口は特例を計算しない/.test(html));
});

test('リンクの値下げの割合が 1・0.5・0 以外なら、1 で計算したことを知らせる', () => {
  const r = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('foodPass=0.5', 'foodPass=0.3') });
  assert.equal(r.foodPurchasePrices.foodPass, '1');
  assert.ok(r.fromScreenLink.ignored.some((x) => x.startsWith('foodPass=0.3')));
  const ok = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('&foodPass=0.5', '') });
  assert.ok(!ok.fromScreenLink.ignored.some((x) => x.startsWith('foodPass')));
  assert.ok(html.includes('id="sharedPassNote"'));
  assert.ok(html.includes('は選べないので、「減税分すべて下がる」で計算しています'));
});

test('特例の案内先は、公式の https・ホスト名・ポートなしで組み直す（受け取った URL をそのまま返さない）', () => {
  const evil = TOKUREI_LINK.replace('https://shohizei-check.com/', 'http://user@shohizei-check.com:8443/evil') + '&x=<b>#frag';
  for (const name of ['compare_tax_methods', 'what_if_tax_methods']) {
    const r = TOOL[name].run({ screenLink: evil, ...(name === 'what_if_tax_methods' ? { vary: 'foodSales', changePct: [10] } : {}) });
    const u = new URL(r.fromScreenLink.specialRuleLink);
    assert.equal(u.origin, 'https://shohizei-check.com');
    assert.equal(u.port, '');
    assert.equal(u.username, '');
    assert.equal(u.pathname, '/');
    assert.equal(u.hash, '');
    assert.equal(u.searchParams.get('x'), null);
    assert.equal(u.searchParams.get('current'), 'tokurei');
    assert.equal(u.searchParams.get('foodPass'), '0.5');
    assert.equal(u.searchParams.get('eatIn'), '6000000');
  }
});

// Codex 5回目（2026-12-03）：画面が自動で決める条件を、AI の窓口にも渡す
test('2割特例のリンク：インボイス登録を引き継ぎ、免税を一番安いと言わない（画面と同じ）', () => {
  const r = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK });
  assert.equal(r.inputsUsed.invoice, true);
  assert.equal(r.methods.find((m) => m.key === 'exempt').allowed, false);
  assert.notEqual(r.best.key, 'exempt');
  assert.equal(r.best.key, 'simple');
  assert.equal(r.best.taxYen, 246000);
  // 特例のチェックだけ（今は本則）でも、画面と同じく登録済み
  const chk = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('current=tokurei', 'current=general').replace('tokurei=&', 'tokurei=1&') });
  assert.equal(chk.inputsUsed.invoice, true);
  // 法人が「今は2割特例」＝前の事業年度に2割特例を使った：登録を受けている（3割特例は無い）
  const corp = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('who=individual', 'who=corporate') });
  assert.equal(corp.inputsUsed.invoice, true);
  assert.equal(corp.fromScreenLink.warning, undefined);
});

test('業種の無いリンクは、画面と同じく飲食店の区分で読む', () => {
  const r = TOOL.compare_tax_methods.run({ screenLink: 'https://shohizei-check.com/?eatIn=6000000&foodSales=1000000&foodBuy=2000000&otherBuy=1000000&baseSales=9000000' });
  assert.equal(r.inputsUsed.preset, 'restaurant');
  assert.equal(r.inputsUsed.foodKubun, 3);
  assert.equal(r.inputsUsed.otherKubun, 4);
  const k = TOOL.compare_tax_methods.run({ screenLink: 'https://shohizei-check.com/?eatIn=6000000&foodBuy=2000000&kind=restaurant&foodKubun=2&otherKubun=2' });
  assert.equal(k.inputsUsed.foodKubun, 2);
});

test('画面の説明：「半分だけ」の時は「値下げしないと」と言わない', () => {
  assert.ok(html.includes("c.foodPass === 0.5"));
  assert.ok(html.includes('仕入れ先が半分しか値下げしないと'));
});

// Codex 6回目（2026-12-03）：簡易課税の届出の期限と、業種だけのリンクの区分
test('令和8年分に2割特例を使った個人：簡易課税の届出は令和10年3月31日まで（画面と同じ）', () => {
  const r = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK });
  assert.equal(r.best.key, 'simple');
  assert.equal(fl(r).form, '簡易課税制度選択届出書');
  assert.equal(fl(r).deadline, '2028-03-31');
  assert.equal(r.inputsUsed.usedTwentyPercentRuleLastPeriod, true);
  // 「2027年は3割特例の対象外」（前年前半の売上と給与が1,000万円超）を足しても同じ
  const so = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('invoice=', 'specifiedOver=1&invoice=') });
  assert.equal(fl(so).deadline, '2028-03-31');
  // 特例のチェックだけ（令和8年分は本則）・法人・直接指定なし は、ふつうの期限（始まる前日）
  const chk = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('current=tokurei', 'current=general').replace('tokurei=&', 'tokurei=1&') });
  assert.equal(fl(chk).deadline, '2026-12-31');
  const corp = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('who=individual', 'who=corporate') });
  assert.equal(corp.inputsUsed.usedTwentyPercentRuleLastPeriod, true);
  assert.equal(fl(corp).deadline, '2028-05-31');
  const base = { eatIn: 6e6, foodSales: 1e6, foodBuy: 2e6, otherBuy: 1e6, baseSales: 9e6, invoice: true, preset: 'restaurant' };
  assert.equal(fl(TOOL.compare_tax_methods.run(base)).deadline, '2026-12-31');
  assert.equal(fl(TOOL.compare_tax_methods.run({ ...base, usedTwentyPercentRuleLastPeriod: true })).deadline, '2028-03-31');
  // 本則が一番安い時は、届出は要らない（2割特例は申告の時に選ぶもの）
  const gen = TOOL.compare_tax_methods.run({ eatIn: 1e6, foodSales: 1e6, foodBuy: 9e6, otherBuy: 5e6, baseSales: 9e6, invoice: true, usedTwentyPercentRuleLastPeriod: true });
  if (gen.best.key === 'general') assert.equal(gen.filing.needed, false);
});

test('業種だけで区分の無いリンク：画面もその業種の区分で読む（AI の窓口とそろう）', () => {
  assert.ok(html.includes('var pk = S.PRESETS[params.get(\'kind\')];'));
  const r = TOOL.compare_tax_methods.run({ screenLink: 'https://shohizei-check.com/?eatIn=36000000&foodSales=4000000&foodBuy=12000000&otherBuy=9000000&baseSales=38000000&kind=retail&current=simple' });
  assert.equal(r.inputsUsed.foodKubun, 2);
  assert.equal(r.inputsUsed.otherKubun, 2);
  assert.equal(r.inputsUsed.eatInKubun, 4);
});

// Codex 7回目（2026-12-03）：法人の期限・直接入力の登録・3割特例との食い違い
test('法人が前の事業年度に2割特例を使った：簡易課税の届出はこの事業年度の申告期限まで（国税庁の例）', () => {
  const B = 'https://shohizei-check.com/?eatIn=6000000&foodSales=1000000&foodBuy=2000000&otherBuy=1000000&baseSales=9000000&foodPass=0.5&current=tokurei&who=corporate';
  const m3 = TOOL.compare_tax_methods.run({ screenLink: B + '&endMonth=3' });
  assert.equal(m3.best.key, 'simple');
  assert.equal(fl(m3).deadline, '2028-05-31');
  assert.equal(fl(TOOL.compare_tax_methods.run({ screenLink: B + '&endMonth=12' })).deadline, '2028-02-29');
  // 使っていない法人は、これまでどおり始まる前日
  assert.equal(fl(TOOL.compare_tax_methods.run({ screenLink: B.replace('current=tokurei', 'current=general') + '&invoice=1&endMonth=3' })).deadline, '2027-03-31');
  // 申告期限（末日の翌日から2か月）・休日は次の平日
  const S = SCALC;
  assert.equal(S.corporateReturnDeadline('2028-03-31'), '2028-05-31');
  assert.equal(S.corporateReturnDeadline('2027-12-31'), '2028-02-29');
  assert.equal(S.corporateReturnDeadline('2028-02-29'), '2028-05-01'); // 4/30 は日曜
  assert.equal(S.corporateReturnDeadline('2027-10-31'), '2028-01-04'); // 12/31〜1/3 は休み
  assert.equal(S.corporateReturnDeadline('2027-05-31'), '2027-08-02'); // 7/31 は土曜
  // 2年間の見通しなど、決算月を渡さない呼び出しは、これまでどおり延長なし
  assert.equal(S.simpleDeadlineAfterTokurei('tokurei', 'corporate'), null);
  // 画面も、法人の「今は2割特例」を期限の判定に渡す
  assert.ok(html.includes("usedTk ? 'tokurei' : c.currentInput"));
  assert.ok(html.includes('invoice: v.invoice === \'1\' || tokureiOn || usedTk'));
});

test('直接入力：前の期に2割特例を使ったなら、登録欄を省いても登録済みとして読む（免税をすすめない）', () => {
  const d = TOOL.compare_tax_methods.run({ eatIn: 6e6, foodSales: 1e6, foodBuy: 2e6, otherBuy: 1e6, baseSales: 9e6, usedTwentyPercentRuleLastPeriod: true });
  assert.equal(d.inputsUsed.invoice, true);
  assert.notEqual(d.best.key, 'exempt');
  assert.equal(d.methods.find((m) => m.key === 'exempt').allowed, false);
  assert.equal(fl(d).deadline, '2028-03-31');
});

test('個人で3割特例の方が少ない時：画面は「届出不要」なので、答えにも3割特例が一番少ないと添える', () => {
  const r = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK });
  assert.equal(r.thirtyPercentRule2027.cheapestOnSite, true);
  assert.equal(r.thirtyPercentRule2027.taxYen, 186000); // 1%の食料品の売上の税は全額引ける（法律の第7条・2026-12-14）
  assert.equal(r.notes[0], r.fromScreenLink.warning);
  assert.equal(r.notes[1], r.thirtyPercentRule2027.note);
  const so = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('invoice=', 'specifiedOver=1&invoice=') });
  assert.equal(so.thirtyPercentRule2027.allowed, false);
  assert.equal(so.thirtyPercentRule2027.cheapestOnSite, false);
  const corp = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('who=individual', 'who=corporate') });
  assert.equal(corp.thirtyPercentRule2027, undefined);
});

// Codex 8回目（2026-12-03）：比較用のチェックだけ（令和8年分は本則）でも、3割特例が一番少ない時は添える
test('3割特例の比較：チェックだけの個人にも、画面と同じ条件で添える（令和8年分の2割適用とは分けて判定）', () => {
  const L = TOKUREI_LINK.replace('current=tokurei', 'current=general').replace('tokurei=&', 'tokurei=1&');
  const r = TOOL.compare_tax_methods.run({ screenLink: L });
  assert.equal(r.inputsUsed.becameTaxableByInvoice, true);
  assert.equal(r.inputsUsed.usedTwentyPercentRuleLastPeriod, false);
  assert.equal(fl(r).deadline, '2026-12-31'); // 令和8年分に2割特例を使っていないので延びない
  assert.equal(r.thirtyPercentRule2027.cheapestOnSite, true);
  assert.ok(r.notes.includes(r.thirtyPercentRule2027.note));
  assert.equal(new URL(r.openInBrowser).searchParams.get('tokurei'), '1');
  // 直接入力でも同じ。登録欄を省いても登録済み
  const d = TOOL.compare_tax_methods.run({ eatIn: 6e6, foodSales: 1e6, foodBuy: 2e6, otherBuy: 1e6, baseSales: 9e6, preset: 'restaurant', becameTaxableByInvoice: true });
  assert.equal(d.inputsUsed.invoice, true);
  assert.equal(d.thirtyPercentRule2027.cheapestOnSite, true);
  // チェックも適用歴も無い個人・法人には出さない
  assert.equal(TOOL.compare_tax_methods.run({ eatIn: 6e6, foodSales: 1e6, foodBuy: 2e6, otherBuy: 1e6, baseSales: 9e6, invoice: true }).thirtyPercentRule2027, undefined);
  assert.equal(TOOL.compare_tax_methods.run({ eatIn: 6e6, foodSales: 1e6, foodBuy: 2e6, otherBuy: 1e6, baseSales: 9e6, who: 'corporate', becameTaxableByInvoice: true }).thirtyPercentRule2027, undefined);
});

// Codex 12回目（2026-12-09）：3割特例が一番少ない時に、答えの結論（shouldSwitch・届出）が画面と食い違わない
test('3割特例が一番少ない時：shouldSwitch は false、届出は要らない（簡易課税の届出は参考に残す）', () => {
  const d = TOOL.compare_tax_methods.run({ preset: 'restaurant', current: 'general', who: 'individual', baseSales: 5e6, eatIn: 5e6, foodBuy: 1e6, becameTaxableByInvoice: true });
  assert.equal(d.thirtyPercentRule2027.cheapestOnSite, true);
  assert.equal(d.shouldSwitch, false);
  assert.equal(d.filing.needed, false);
  assert.equal(d.filing.form, null);
  assert.equal(d.cheapestOnSite.key, 'tokurei');
  assert.equal(d.cheapestOnSite.taxYen, d.thirtyPercentRule2027.taxYen);
  assert.equal(d.filing.ifSimplifiedInstead.form, '簡易課税制度選択届出書');
  // 3割特例が使えない時は、今までどおり切り替えを示す
  const so = TOOL.compare_tax_methods.run({ preset: 'restaurant', current: 'general', who: 'individual', baseSales: 5e6, eatIn: 5e6, foodBuy: 1e6, becameTaxableByInvoice: true, specifiedOver: true });
  assert.equal(so.cheapestOnSite, undefined);
  assert.equal(so.filing.ifSimplifiedInstead, undefined);
});

// Codex 27回目（2026-12-14）：what_if でも3割特例を引き継ぐ。3割特例の結果が無い答えで「別に計算している」と言わない
test('what_if_tax_methods：3割特例の 186,000円と「一番少ない」を各行に引き継ぐ', () => {
  const w = TOOL.what_if_tax_methods.run({ eatIn: 6e6, foodSales: 1e6, foodBuy: 2e6, otherBuy: 1e6, baseSales: 9e6, usedTwentyPercentRuleLastPeriod: true, vary: 'foodSales', values: [1e6] });
  const c = TOOL.compare_tax_methods.run({ eatIn: 6e6, foodSales: 1e6, foodBuy: 2e6, otherBuy: 1e6, baseSales: 9e6, usedTwentyPercentRuleLastPeriod: true });
  assert.equal(w.baseline.thirtyPercentRule2027.taxYen, 186000);
  assert.equal(w.baseline.cheapestOnSite.taxYen, 186000);
  assert.equal(w.rows[0].thirtyPercentRule2027.taxYen, c.thirtyPercentRule2027.taxYen);
  assert.deepEqual(w.rows[0].cheapestOnSite, c.cheapestOnSite);
  const l = TOOL.what_if_tax_methods.run({ screenLink: TOKUREI_LINK, vary: 'foodSales', changePct: [10] });
  assert.match(l.fromScreenLink.warning, /thirtyPercentRule2027/);
});

test('法人と8%の年の答えでは、無い3割特例の結果を案内しない', () => {
  const corp = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('who=individual', 'who=corporate') });
  assert.equal(corp.thirtyPercentRule2027, undefined);
  assert.ok(!JSON.stringify(corp).includes('thirtyPercentRule2027'));
  const cy = corp.fromScreenLink.ignored.find((x) => x.startsWith('current=tokurei'));
  assert.match(cy, /corporation/);
  const ny = TOOL.compare_normal_year.run({ screenLink: TOKUREI_LINK });
  assert.equal(ny.thirtyPercentRule2027, undefined);
  assert.ok(!ny.fromScreenLink.warning.includes('thirtyPercentRule2027'));
  assert.match(ny.fromScreenLink.warning, /does not include the 30% special rule/);
});

// Codex 28回目（2026-12-14）：8%の年の比較で届出の期限が食い違わない。法人に「2割特例も個人だけ」と言わない
test('compare_normal_year：2割特例を使った個人は、簡易課税へ移る期限と注意文がそろう。使っていない人は通常の期限', () => {
  const RealNow = Date.now; Date.now = () => Date.parse('2026-12-14T00:00:00Z');
  try {
    const base = { eatIn: 2e6, foodSales: 1e6, foodBuy: 2e5, otherBuy: 2e5, baseSales: 3e6 };
    const t = TOOL.compare_normal_year.run({ ...base, usedTwentyPercentRuleLastPeriod: true });
    assert.equal(t.nextTaxablePeriod.start, '2027-01-01');
    assert.equal(t.nextTaxablePeriod.deadlineToSwitchToSimplified, '2028-03-31');
    assert.equal(t.nextTaxablePeriod.usualDeadline, '2026-12-31');
    assert.equal(t.best.key, 'simple'); assert.equal(t.shouldSwitch, true);
    assert.equal(t.nextTaxablePeriod.deadlineToChange, '2028-03-31');
    assert.ok(t.notes.some((n) => n.includes('2028-03-31')));
    const n = TOOL.compare_normal_year.run(base);
    assert.equal(n.nextTaxablePeriod.deadlineToChange, '2026-12-31');
    assert.equal(n.nextTaxablePeriod.deadlineToSwitchToSimplified, undefined);
    assert.ok(!n.notes.some((x) => x.includes('2028-03-31')));
  } finally { Date.now = RealNow; }
});

test('法人の答えに「2割特例も個人だけ」と書かない（3割特例だけが個人の対象）', () => {
  const corp = TOOL.compare_tax_methods.run({ screenLink: TOKUREI_LINK.replace('who=individual', 'who=corporate') });
  const text = JSON.stringify(corp);
  assert.ok(!text.includes('for individuals only'));
  assert.match(text, /30% special rule is available only to eligible individual/);
});

test('依頼文94：列が決まらない時、AI 向けの答えは数字・比較・リンクを返さない', () => {
  const csv = '日付,税区分,金額,消費税,内消費税\r\n2026/04/01,課対仕入10%,11000,1000,1000\r\n2026/04/02,課対仕入10%,11000,1000,1000\r\n';
  const c = TOOL.summarize_ledger_csv.run({ csv });
  assert.equal(c.read.provisional, true);
  assert.deepEqual(c.read.columnsUndecided, ['税額']);
  assert.equal(c.comparison, null);
  assert.equal(c.openInBrowser, null);
  assert.equal(c.annualAmounts, null);
  assert.equal(c.totalsExcludingTax, null);
  assert.ok(!JSON.stringify(c).includes('10000'));
  // 税率から計算すると決めれば、確定して比較も返る
  const d = TOOL.summarize_ledger_csv.run({ csv, taxFromRate: true });
  assert.equal(d.read.provisional, false);
  assert.ok(d.comparison && d.openInBrowser);
});

test('依頼文95：税抜きの帳簿は AI 向けの答えでも数字が返る', () => {
  const c = TOOL.summarize_ledger_csv.run({ csv: '日付,税区分,税抜金額,消費税,内消費税\r\n2026/04/01,課対仕入10%,10800,900,980\r\n', annualize: false });
  assert.equal(c.read.provisional, false);
  assert.equal(c.totalsExcludingTax.purchases10, 10800);
});

test('依頼文96：貸方の金額の列が無い仕訳は、AI 向けの答えでも数字・比較・リンクを返さない', () => {
  const c = TOOL.summarize_ledger_csv.run({ csv: '日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方税区分\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,対象外\r\n2026/04/02,現金,対象外,22000,売上高,課税売上10%\r\n' });
  assert.equal(c.read.provisional, true);
  assert.deepEqual(c.read.columnsUndecided, ['貸方の金額']);
  assert.equal(c.comparison, null);
  assert.equal(c.openInBrowser, null);
});

test('依頼文97：AI 向けの答えの案内は、足りない列に合わせて分ける', () => {
  const amt = TOOL.summarize_ledger_csv.run({ csv: '日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方税区分\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,対象外\r\n2026/04/02,現金,対象外,22000,売上高,課税売上10%\r\n' });
  assert.match(amt.note, /re-export/);
  assert.doesNotMatch(amt.note, /taxFromRate: true/);
  const cat = TOOL.summarize_ledger_csv.run({ csv: '日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方金額\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,11000\r\n2026/04/02,現金,対象外,22000,売上高,22000\r\n' });
  assert.equal(cat.read.provisional, true);
  assert.deepEqual(cat.read.columnsUndecided, ['貸方の税区分']);
  assert.match(cat.note, /貸方税区分/);
  assert.doesNotMatch(cat.note, /taxFromRate: true/);
  assert.equal(cat.comparison, null);
  const tax = TOOL.summarize_ledger_csv.run({ csv: '日付,税区分,金額,消費税,内消費税\r\n2026/04/01,課対仕入10%,11000,1000,1000\r\n2026/04/02,課対仕入10%,11000,1000,1000\r\n' });
  assert.match(tax.note, /taxFromRate: true/);
});
