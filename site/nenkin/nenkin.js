// 年金の手取り（75歳以上・ひとり暮らし・収入は年金だけ）。定期便の年金額から、天引きされる
// 後期高齢者医療の保険料・介護保険料・住民税・所得税と、実際の振込額を出す。
// 画面に依存しない純粋関数（tests/nenkin.test.js）。入力はブラウザの中だけで計算し、どこにも送らない・保存しない。
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Nenkin = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // 令和8年度（2026年度）の料率。すべて各市・各広域連合の公式ページで確かめた値（2026-12-02）。
  // iryo: 後期高齢者医療（都道府県ごと・2年ごと）均等割と所得割率。kodomo: 子ども・子育て支援金の分。
  // kaigo: 介護保険料（市ごと・3年ごと）。本人に住民税がかかり、合計所得が120万円未満の段階の年額。
  // kintoAdd: 県民税の均等割の上乗せ（県の条例）。級地は住民税の均等割が0円になる所得の線に使う。
  const CITIES = {
    shinjuku: { name: "新宿区", pref: "東京都", iryo: { eq: 53300, rate: 0.0988 }, kodomo: { eq: 1300, rate: 0.0026 }, kaigo: 87120, kintoAdd: 0 },
    osaka: { name: "大阪市", pref: "大阪府", iryo: { eq: 64931, rate: 0.1151 }, kodomo: { eq: 1373, rate: 0.0024 }, kaigo: 122087, kintoAdd: 300 },
    sapporo: { name: "札幌市", pref: "北海道", iryo: { eq: 59963, rate: 0.1161 }, kodomo: { eq: 1364, rate: 0.0028 }, kaigo: 79661, kintoAdd: 0 },
    naha: { name: "那覇市", pref: "沖縄県", iryo: { eq: 61000, rate: 0.1081 }, kodomo: { eq: 1290, rate: 0.0026 }, kaigo: 92424, kintoAdd: 0 },
    morioka: { name: "盛岡市", pref: "岩手県", iryo: { eq: 48800, rate: 0.0850 }, kodomo: { eq: 1366, rate: 0.0026 }, kaigo: 90200, kintoAdd: 1000 },
  };
  // 市の表の介護保険料が使える年金額の範囲（本人課税・合計所得120万円未満＝年金156万〜229万円台）
  const KAIGO_RANGE = { min: 1560000, max: 2299999 };
  const PENSION = { min: 0, max: 4000000 };

  // 介護保険料の全国平均（65歳以上・月額）。厚生労働省の公表資料。3年ごとに市が決める。
  const KAIGO_HISTORY = [
    ["2000〜2002年度", 2911], ["2003〜2005年度", 3293], ["2006〜2008年度", 4090],
    ["2009〜2011年度", 4160], ["2012〜2014年度", 4972], ["2015〜2017年度", 5514],
    ["2018〜2020年度", 5869], ["2021〜2023年度", 6014], ["2024〜2026年度", 6225],
  ];
  // 後期高齢者医療の保険料の全国平均（月額）。厚生労働省（2026年4月10日）。
  const IRYO_AVG = { before: 7411, now: 7989 };

  const floor = (x, u) => Math.floor(x / u) * u;

  function num(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = typeof v === "number" ? v : Number(String(v).replace(/[,，\s円]/g, ""));
    return n;
  }

  // 公的年金等控除（65歳以上・年金以外の所得が1,000万円以下）
  function pensionIncome(p) {
    let ded;
    if (p <= 3300000) ded = 1100000;
    else if (p <= 4100000) ded = p * 0.25 + 275000;
    else if (p <= 7700000) ded = p * 0.15 + 685000;
    else ded = p * 0.05 + 1455000;
    return Math.max(0, Math.floor(p - ded));
  }

  // 後期高齢者医療の保険料（ひとり暮らし）。均等割は世帯の所得で7割・5割・2割軽くなる（令和8年度の線）
  function iryoPremium(income, c) {
    const kei = Math.max(0, income - 150000); // 65歳以上は年金の所得から15万円を引いて判定する
    let cut = 1;
    if (kei <= 430000) cut = 0.3;
    else if (kei <= 430000 + 310000) cut = 0.5;
    else if (kei <= 430000 + 570000) cut = 0.8;
    const base = Math.max(0, income - 430000);
    const eq = Math.floor(c.iryo.eq * cut) + Math.floor(c.kodomo.eq * cut);
    const wari = Math.floor(base * c.iryo.rate) + Math.floor(base * c.kodomo.rate);
    return { total: floor(eq + wari, 100), cut };
  }

  // 住民税。kintoAdd は県の上乗せ。均等割5,000円には国の森林環境税1,000円を含む。
  function juminTax(income, premiums, kintoAdd) {
    if (income <= 380000) return { total: 0, status: "none" };
    const taxable = floor(Math.max(0, income - 430000 - premiums), 1000);
    const adj = taxable <= 2000000 ? Math.min(50000, taxable) * 0.05 : 2500;
    const wari = income <= 450000 ? 0 : floor(Math.max(0, taxable * 0.10 - adj), 100);
    const kinto = 5000 + kintoAdd;
    // 所得38万円超〜45万円以下は、住む市の区分（級地）で均等割がかかるかどうかが変わる
    if (income <= 450000) return { total: kinto, status: "depends", kinto, wari: 0 };
    return { total: wari + kinto, status: "taxed", kinto, wari };
  }

  // 所得税（令和8年分。基礎控除は所得132万円以下95万円・336万円以下88万円）＋復興特別所得税
  function incomeTax(income, premiums) {
    const basic = income <= 1320000 ? 950000 : income <= 3360000 ? 880000 : 680000;
    const t = floor(Math.max(0, income - basic - premiums), 1000);
    let tax;
    if (t <= 1950000) tax = t * 0.05;
    else if (t <= 3300000) tax = t * 0.10 - 97500;
    else tax = t * 0.20 - 427500;
    return floor(tax * 1.021, 100);
  }

  // in: pension（年金の年額・円）, city（CITIES のキー か "other"）,
  //     kaigo / iryo（決定通知書の年額・任意。入れるとその額を使う）, raise（介護が次に上がる割合 0〜1・任意）
  function calc(input) {
    const i = input || {};
    const errors = [];
    const pension = num(i.pension);
    if (pension === null || !Number.isFinite(pension) || pension < PENSION.min || pension > PENSION.max) errors.push("pension");
    const city = i.city in CITIES || i.city === "other" ? i.city : null;
    if (!city) errors.push("city");
    const kIn = num(i.kaigo), mIn = num(i.iryo);
    if (kIn !== null && (!Number.isFinite(kIn) || kIn < 0 || kIn > 1000000)) errors.push("kaigo");
    if (mIn !== null && (!Number.isFinite(mIn) || mIn < 0 || mIn > 1000000)) errors.push("iryo");
    let raise = i.raise === undefined || i.raise === "" ? 0 : Number(i.raise);
    if (!Number.isFinite(raise) || raise < 0 || raise > 1) errors.push("raise");
    if (errors.length) return { ok: false, errors };

    const c = city === "other" ? null : CITIES[city];
    const income = pensionIncome(pension);
    const need = [];

    let iryo, cut = null;
    if (mIn !== null) iryo = mIn;
    else if (c) { const r = iryoPremium(income, c); iryo = r.total; cut = r.cut; }
    else { iryo = null; need.push("iryo"); }

    let kaigo;
    if (kIn !== null) kaigo = kIn;
    else if (c && pension >= KAIGO_RANGE.min && pension <= KAIGO_RANGE.max) kaigo = c.kaigo;
    else { kaigo = null; need.push("kaigo"); }

    if (need.length) return { ok: true, complete: false, need, income, iryo, kaigo, cut };

    const premiums = iryo + kaigo;
    const jm = juminTax(income, premiums, c ? c.kintoAdd : 0);
    const it = incomeTax(income, premiums);
    const deduct = iryo + kaigo + jm.total + it;
    const net = pension - deduct;
    const kaigoNext = Math.round(kaigo * raise);
    return {
      ok: true, complete: true, pension, income, cut,
      iryo, kaigo, jumin: jm.total, juminStatus: jm.status, shotoku: it,
      deduct, net,
      perPay: Math.floor(net / 6), // 年金は2か月に1回、年6回振り込まれる
      perMonth: Math.round(net / 12),
      share: pension > 0 ? deduct / pension : 0,
      kaigoAuto: kIn === null, iryoAuto: mIn === null,
      next: { raise, kaigoUp: kaigoNext, netAfter: net - kaigoNext },
    };
  }

  // 介護保険料の全国平均の伸び（最初の期から今の期まで）
  function kaigoGrowth() {
    const first = KAIGO_HISTORY[0][1], last = KAIGO_HISTORY[KAIGO_HISTORY.length - 1][1];
    const prev = KAIGO_HISTORY[KAIGO_HISTORY.length - 2][1];
    return { times: last / first, lastRaise: last / prev - 1 };
  }

  return { calc, CITIES, KAIGO_RANGE, KAIGO_HISTORY, IRYO_AVG, kaigoGrowth, pensionIncome, iryoPremium, juminTax, incomeTax };
});
