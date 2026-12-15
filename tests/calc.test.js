// node --test tests/  （依存なし）
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../site/calc.js");

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test("国税庁パンフ p.6 の簡易課税の計算例（スーパー）は納付10万円", () => {
  const r = S.compute({ foodSales: 20_000_000, otherSales: 3_000_000, eatIn: 1_000_000,
    foodKubun: 2, otherKubun: 2, eatInKubun: 4 });
  close(r.salesTaxTotal, 600_000);
  close(r.deduct, 500_000);
  close(r.simple, 100_000);
});

test("国税庁パンフ p.7 の中間申告の例: 本則で8%なら140万円、1%なら70万円", () => {
  const p = { foodSales: 30_000_000, otherSales: 20_000_000, foodBuy: 20_000_000, otherBuy: 14_000_000 };
  close(S.compute({ ...p, foodRate: 0.08 }).general, 1_400_000);
  close(S.compute(p).general, 700_000);
});

test("店内飲食中心の飲食店は、本則のままだと納税が増える", () => {
  const c = S.compare({ eatIn: 40_000_000, foodBuy: 12_000_000, otherBuy: 10_000_000,
    eatInKubun: 4, foodKubun: 3, baseSales: 40_000_000, current: "general" });
  // 今: 400万 − (96万+100万) = 204万 / 1%: 400万 − (12万+100万) = 288万
  close(c.nowTax, 2_040_000);
  close(c.stayTax, 2_880_000);
  // 簡易: 400万 − 400万×60% = 160万 → 簡易が最少
  assert.equal(c.bestKey, "simple");
  close(c.bestTax, 1_600_000);
  assert.equal(c.shouldSwitch, true);
});

test("食品の卸は本則で還付になり、簡易より有利", () => {
  const c = S.compare({ foodSales: 80_000_000, foodBuy: 70_000_000, otherBuy: 5_000_000,
    foodKubun: 1, otherKubun: 1, baseSales: 80_000_000, current: "general" });
  close(c.cut.general, 800_000 - 700_000 - 500_000); // −40万 = 還付
  assert.equal(c.bestKey, "general");
  assert.equal(c.cut.canSimple, false); // 5千万超は簡易を選べない
});

test("基準期間が1千万円以下なら免税も比べる。還付が出るなら本則が勝つ", () => {
  const r = S.compute({ foodSales: 6_000_000, foodBuy: 3_000_000, otherBuy: 2_000_000, baseSales: 8_000_000 });
  assert.equal(r.canExempt, true);
  assert.equal(r.best.key, "general");
  assert.ok(r.general < 0);
});

test("基準期間を入れない時は免税を候補にしない", () => {
  const r = S.compute({ eatIn: 5_000_000 });
  assert.equal(r.canExempt, false);
  assert.equal(r.canSimple, true);
});

test("マイナスや文字は0として扱う", () => {
  const r = S.compute({ eatIn: -100, foodSales: "abc", otherSales: NaN });
  close(r.salesTaxTotal, 0);
});

test("令和9年4月1日を含む課税期間と届出の期限", () => {
  assert.deepEqual(S.period("individual"), { start: "2027-01-01", end: "2027-12-31", deadline: "2027-12-31" });
  assert.deepEqual(S.period("corporate", 3), { start: "2027-04-01", end: "2028-03-31", deadline: "2028-03-31" });
  assert.deepEqual(S.period("corporate", 12), { start: "2027-01-01", end: "2027-12-31", deadline: "2027-12-31" });
  assert.deepEqual(S.period("corporate", 4), { start: "2026-05-01", end: "2027-04-30", deadline: "2027-04-30" });
  assert.equal(S.period("corporate", 2).end, "2028-02-29");
});

test("届出: 簡易から本則は特例で課税期間の中、本則から簡易は始まる前の日", () => {
  const a = S.steps("simple", "general", "individual");
  assert.equal(a.form, "簡易課税制度選択不適用届出書");
  assert.equal(a.deadline, "2027-12-31");
  const b = S.steps("general", "simple", "corporate", 3);
  assert.equal(b.form, "簡易課税制度選択届出書");
  assert.equal(b.deadline, "2027-03-31");
  assert.equal(S.steps("exempt", "general", "corporate", 12).deadline, "2027-12-31");
  assert.equal(S.steps("general", "general", "individual").need, false);
});

test("インボイス登録や特定期間の超過があると、免税は選べない", () => {
  const base = { eatIn: 5_000_000, foodSales: 1_000_000, foodBuy: 2_000_000, otherBuy: 1_000_000, baseSales: 6_000_000 };
  assert.equal(S.compute(base).canExempt, true);
  assert.equal(S.compute(Object.assign({}, base, { invoice: true })).canExempt, false);
  assert.equal(S.compute(Object.assign({}, base, { specifiedOver: "1" })).canExempt, false);
  assert.notEqual(S.compute(Object.assign({}, base, { invoice: true })).best.key, "exempt");
});

test("令和9年4月1日を含む課税期間の、1%になる月の数", () => {
  const m = (who, e) => { const pr = S.period(who, e); return S.cutMonths(pr.start, pr.end); };
  assert.equal(m("individual"), 9);   // 1〜3月は8%
  assert.equal(m("corporate", 3), 12);
  assert.equal(m("corporate", 4), 1); // 令和8年5月〜令和9年4月は11か月が8%
  assert.equal(S.cutMonths("2028-04-01", "2029-03-31"), 12);
  assert.equal(S.cutMonths("2029-01-01", "2029-12-31"), 3);
});

test("8%と1%が混ざる期間は、月で按分して比べる", () => {
  const p = { eatIn: 30_000_000, foodSales: 10_000_000, foodBuy: 12_000_000, otherBuy: 6_000_000, current: "general" };
  const full = S.compare(p);
  const mix = S.compare(Object.assign({}, p, { share: 0.75 }));
  const g = (r, k) => r.options.find((o) => o.key === k).tax;
  const now = g(full.now, "general"), cut = g(full.cut, "general");
  assert.equal(Math.round(g(mix, "general")), Math.round(0.75 * cut + 0.25 * now));
  assert.equal(Math.round(mix.stayTax), Math.round(0.75 * cut + 0.25 * now));
  assert.equal(full.full.bestKey, full.bestKey);
});

test("飲食料品を売っていないと、届出の特例は使えない", () => {
  const a = S.steps("simple", "general", "individual", undefined, false);
  assert.equal(a.special, false);
  assert.equal(a.deadline, "2026-12-31");
  const b = S.steps("exempt", "general", "corporate", 3, false);
  assert.equal(b.deadline, "2027-03-31");
  assert.equal(S.steps("simple", "general", "individual", undefined, true).deadline, "2027-12-31");
});

test("注意の文は、8%と1%を混ぜた結果から作る", () => {
  const p = { foodSales: 6_000_000, foodBuy: 2_000_000, otherBuy: 800_000, baseSales: 8_000_000, current: "exempt" };
  const full = S.compare(p);
  const mix = S.compare(Object.assign({}, p, { share: 0.75 }));
  const g = mix.options.find((o) => o.key === "general").tax;
  assert.ok(g > 0, "混ぜた本則課税は納付");
  assert.ok(full.cut.general < 0, "丸1年1%なら還付");
  assert.ok(!mix.notes.some((n) => n.includes("還付")), "混ぜた期間で還付と言わない");
  assert.ok(full.notes.some((n) => n.includes("還付")));
});

test("今の方式が条件に合わない時は、本則課税を今として比べる", () => {
  const c = S.compare({ eatIn: 30_000_000, foodSales: 4_000_000, foodBuy: 10_000_000, otherBuy: 8_000_000,
    baseSales: 38_000_000, current: "exempt", foodKubun: 3, eatInKubun: 4, otherKubun: 4 });
  assert.equal(c.currentAllowed, false);
  assert.equal(c.current, "general");
  assert.notEqual(c.bestKey, "exempt");
  assert.ok(c.stayTax > 0);
  assert.ok(c.notes[0].includes("免税事業者になれません"));
  const d = S.compare({ eatIn: 60_000_000, foodBuy: 20_000_000, baseSales: 60_000_000, current: "simple" });
  assert.equal(d.currentAllowed, false);
  assert.equal(d.current, "general");
  assert.equal(d.bestKey, "general");
});

test("インボイスの登録で課税になった個人：令和9年分は3割特例、令和8年分は2割特例（Codex の例）", () => {
  const p = { eatIn: 5_000_000, otherBuy: 1_000_000, eatInKubun: 4, baseSales: 0, invoice: true, tokurei: true, current: "tokurei", share: 9 / 12 };
  const c = S.compare(p);
  close(c.options.find((o) => o.key === "general").tax, 400_000);
  close(c.options.find((o) => o.key === "simple").tax, 200_000);
  close(c.options.find((o) => o.key === "tokurei").tax, 150_000);
  close(c.nowTax, 100_000); // 令和8年分の2割特例
  assert.equal(c.bestKey, "tokurei");
  const st = S.steps(c.current, c.bestKey, "individual", 12, false, c.cut.canExempt);
  assert.equal(st.need, false);
  assert.match(st.text, /届出は要りません/);
});

test("3割特例でも、1%の食品の売上の税は全額差し引く（法律の第7条）", () => {
  const p = { foodSales: 5_000_000, eatIn: 2_000_000, baseSales: 0, invoice: true, tokurei: true };
  const cut = S.compute({ ...p, foodRate: S.RATE.foodCut, tokureiRate: 0.3 });
  // 食品の1%（5万円）は差し引き切り、店内飲食の10%（20万円）の3割だけ
  close(cut.options.find((o) => o.key === "tokurei").tax, 60_000);
  // 8%の時は、食品の税も含めて3割（(40万円＋20万円)×0.3）
  const now = S.compute({ ...p, foodRate: S.RATE.foodNow, tokureiRate: 0.3 });
  close(now.options.find((o) => o.key === "tokurei").tax, 180_000);
  // 食品だけのお店は、3割特例でも1%の期間の納税は0円
  close(S.compute({ foodSales: 5_000_000, baseSales: 0, invoice: true, tokurei: true, foodRate: S.RATE.foodCut }).options.find((o) => o.key === "tokurei").tax, 0);
});

test("2割特例から令和9年分に簡易課税へ移る届出は、令和10年3月31日まで", () => {
  const st = S.steps("tokurei", "simple", "individual", 12, true, false);
  assert.equal(st.form, "簡易課税制度選択届出書");
  assert.equal(st.deadline, "2028-03-31");
  // 特例を使わない人は、これまでどおり前の日まで
  assert.equal(S.steps("general", "simple", "individual", 12, true, false).deadline, "2026-12-31");
});

test("3割特例は、登録あり・2年前1,000万円以下・本人が確かめた時だけ選べる", () => {
  const base = { eatIn: 5_000_000, otherBuy: 1_000_000, eatInKubun: 4, tokurei: true };
  assert.equal(S.compute({ ...base, invoice: true, baseSales: 9_000_000 }).options.find((o) => o.key === "tokurei").allowed, true);
  assert.equal(S.compute({ ...base, invoice: false, baseSales: 9_000_000 }).options.find((o) => o.key === "tokurei").allowed, false);
  assert.equal(S.compute({ ...base, invoice: true, baseSales: 11_000_000 }).options.find((o) => o.key === "tokurei").allowed, false);
  assert.equal(S.compute({ ...base, invoice: true }).options.find((o) => o.key === "tokurei").allowed, false);
  assert.equal(S.compute({ eatIn: 5_000_000 }).options.some((o) => o.key === "tokurei"), false); // 確かめていなければ出さない
});

test("2割・3割特例: 前年1〜6月の売上と給与がどちらも1,000万円超の年は使えない", () => {
  const p = { eatIn: 5_000_000, otherBuy: 1_000_000, eatInKubun: 4, tokurei: true, invoice: true, baseSales: 9_000_000 };
  assert.equal(S.compute({ ...p, specifiedOver: true }).options.find((o) => o.key === "tokurei").allowed, false);
  assert.equal(S.compute({ ...p, specifiedOver: false }).options.find((o) => o.key === "tokurei").allowed, true);
});

test("2割特例を令和8年分に使い、令和9年分は特定期間で3割特例の対象外でも、簡易課税の届出の期限は令和10年3月31日", () => {
  const p = { eatIn: 8_000_000, otherBuy: 1_000_000, eatInKubun: 4, baseSales: 9_000_000, invoice: true, tokurei: true, current: "tokurei", specifiedOver: true, share: 9 / 12 };
  const c = S.compare(p);
  assert.equal(c.currentAllowed, false);
  assert.equal(c.current, "general");
  assert.equal(c.bestKey, "simple");
  const st = S.steps(c.current, c.bestKey, "individual", 12, false, c.cut.canExempt, c.currentInput);
  assert.equal(st.deadline, "2028-03-31");
  // 令和8年分を本則で申告した人は、ふつうの期限
  const g = S.compare({ ...p, current: "general" });
  assert.equal(S.steps(g.current, g.bestKey, "individual", 12, false, g.cut.canExempt, g.currentInput).deadline, "2026-12-31");
});

test("今の納税（令和8年分）は、令和9年分に3割特例の対象外でも、令和8年分に使った2割特例で計算する", () => {
  const p = { foodSales: 20_000_000, foodBuy: 5_000_000, foodKubun: 2, baseSales: 9_000_000, invoice: true, tokurei: true, current: "tokurei", specifiedOver: true, share: 9 / 12 };
  const c = S.compare(p);
  assert.equal(c.currentAllowed, false);
  assert.equal(c.nowKey, "tokurei");
  close(c.nowTax, 320_000);
  assert.equal(c.changeIfStay, c.stayTax - 320_000);
  const st = S.steps(c.current, c.bestKey, "individual", 12, true, c.cut.canExempt, c.currentInput);
  if (c.bestKey === "simple") assert.equal(st.deadline, "2028-03-31");
  // 対象外にならない時は、今までどおり
  const ok = S.compare({ ...p, specifiedOver: false });
  close(ok.nowTax, 320_000);
});

// 食材の仕入れ値が下がらなかったら（2026-12-02）
// 1%分の値下げがされない時に、手元に残るお金がどう変わるかを試せるようにした
test('仕入れ値の下がり方：省略時は今までと同じ（1%分すべて下がる）', () => {
  const b = { eatIn: 36e6, foodSales: 4e6, foodBuy: 12e6, otherBuy: 9e6, baseSales: 38e6, current: 'general', foodKubun: 3, eatInKubun: 4, otherKubun: 4 };
  const a = S.compare(b), one = S.compare({ ...b, foodPass: 1 });
  assert.equal(Math.round(a.stayTax), Math.round(one.stayTax));
  assert.equal(Math.round(one.foodBuyCut), 12e6);
  // すべて下がれば、本則課税で増える納税は、安くなった食材と持ち帰りの値下げで差し引きゼロ
  assert.equal(Math.round(one.handIfStay), 0);
});

test('仕入れ値が下がらないと、本則課税の飲食店は食材の仕入れの約7%分の手元のお金が減る', () => {
  const b = { eatIn: 36e6, foodSales: 4e6, foodBuy: 12e6, otherBuy: 9e6, baseSales: 38e6, current: 'general', foodKubun: 3, eatInKubun: 4, otherKubun: 4, foodPass: 0 };
  const c = S.compare(b);
  assert.equal(Math.round(c.foodCostChange), 0);               // 税込は今と同じ
  assert.equal(Math.round(c.foodBuyCut * 1.01), 12e6 * 1.08); // 税抜は上がる
  // 減るのは食材の仕入れ1,200万円の約7%（目安で約83万円）
  assert.ok(c.handIfStay < -800000 && c.handIfStay > -850000, String(c.handIfStay));
  const half = S.compare({ ...b, foodPass: 0.5 });
  assert.ok(half.handIfStay < 0 && half.handIfStay > c.handIfStay);
});

test('簡易課税は仕入れ値で納税が変わらない（下がった分だけ手元に残る）', () => {
  const b = { eatIn: 36e6, foodSales: 4e6, foodBuy: 12e6, otherBuy: 9e6, baseSales: 38e6, current: 'simple', foodKubun: 3, eatInKubun: 4, otherKubun: 4 };
  const one = S.compare({ ...b, foodPass: 1 }), zero = S.compare({ ...b, foodPass: 0 });
  assert.equal(Math.round(one.stayTax), Math.round(zero.stayTax));
  assert.equal(Math.round(one.handIfStay - zero.handIfStay), 840000);
});

test('1%の月が一部の期間は、食材と売上の増減もその月の分だけ', () => {
  const b = { eatIn: 36e6, foodSales: 4e6, foodBuy: 12e6, otherBuy: 9e6, current: 'general', foodPass: 1, share: 9 / 12 };
  const c = S.compare(b);
  assert.equal(Math.round(c.foodCostChange), -630000);
  assert.equal(Math.round(c.foodSalesCashChange), -210000);
  assert.equal(Math.round(c.handIfStay), 0);
});

test('持ち帰りが多く食材が少ないお店は、本則課税の納税が減る（説明はそれに合わせて出し分ける）', () => {
  const c = S.compare({ eatIn: 36e6, foodSales: 12e6, foodBuy: 4e6, otherBuy: 9e6, current: 'general', share: 9 / 12, foodPass: 1 });
  assert.equal(Math.round(c.changeIfStay), -420000);
  assert.ok(Math.abs(c.handIfStay) < 1);
});

test("出前アプリの手数料は本則課税でだけ引ける。出前が多い店は本則の方が約21万円少ない", () => {
  // 出前の売上1,000万円・アプリの手数料350万円・食材350万円（税抜・1%が丸1年）
  const p = { foodSales: 10_000_000, foodBuy: 3_500_000, appFee: 3_500_000, baseSales: 12_000_000, invoice: true, foodKubun: 3, foodRate: 0.01 };
  const r = S.compute(p);
  close(r.appFeeTax, 350_000);
  close(r.general, 100_000 - 35_000 - 350_000); // 還付 28.5万円
  close(r.simple, 0);                            // 食料品だけなら簡易は0（売上の税と同じ額を引く）
  // 手数料を10%の経費に入れた時と同じ答え
  const same = S.compute({ ...p, appFee: 0, otherBuy: 3_500_000 });
  close(same.general, r.general);
  assert.ok(r.notes.some((n) => n.includes("出前アプリの手数料")));
  // 簡易課税は手数料の額で変わらない
  close(S.compute({ ...p, appFee: 0 }).simple, r.simple);
});

test("店の配達料は10%の売上。簡易課税の区分は配達料の区分（既定 第4種）で、その他の売上の区分に連動しない", () => {
  const p = { foodSales: 5_000_000, deliveryFee: 1_000_000, otherKubun: 2, foodRate: 0.01 };
  const r = S.compute(p);
  close(r.salesTax.delivery, 100_000);
  close(r.salesTax.other, 0);
  close(r.simple, 100_000 * (1 - 0.6));              // 第4種 60%
  close(S.compute({ ...p, deliveryKubun: 5 }).simple, 50_000);
  close(S.compute({ ...p, otherKubun: 5 }).simple, r.simple);
});

test("インボイスの無い仕入れは、本則課税で70%しか引けない（簡易課税は変わらない）", () => {
  const base = { eatIn: 30000000, foodBuy: 0, otherBuy: 10000000, baseSales: 38000000, foodRate: 0.1 };
  const a = S.compute(base);
  const b = S.compute(Object.assign({}, base, { noInvoicePct: 50 }));
  // 1,000万円 × 10% × 50% × 30% = 15万円 引けない
  assert.equal(Math.round(b.noInvoiceLost), 150000);
  assert.equal(Math.round(b.general - a.general), 150000);
  assert.equal(b.simple, a.simple);
  assert.ok(b.notes.some((x) => x.includes("インボイスの無い")));
});

test("高額特定資産の3年しばりの間は、本則課税だけ", () => {
  const r = S.compute({ eatIn: 5000000, foodBuy: 1000000, otherBuy: 1000000, baseSales: 5000000, highAsset: true, tokurei: true, invoice: true });
  assert.deepEqual(r.options.filter((o) => o.allowed).map((o) => o.key), ["general"]);
  assert.equal(r.best.key, "general");
});
