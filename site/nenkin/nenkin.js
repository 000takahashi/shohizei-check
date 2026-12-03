// 年金の手取り（75歳以上・ひとり暮らし・収入は年金だけ）。定期便の年金額から、天引きされる
// 後期高齢者医療の保険料・介護保険料・住民税・所得税と、実際の振込額を出す。
// 画面に依存しない純粋関数（tests/nenkin.test.js）。入力はブラウザの中だけで計算し、どこにも送らない・保存しない。
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Nenkin = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // 令和8年度（2026年度）の料率。すべて各市・各広域連合の公式ページで確かめた値（2026-12-02）。
  // iryo: 後期高齢者医療（都道府県ごと・2年ごと）均等割と所得割率。kodomo: 子ども・子育て支援金の分。
  // kaigo: 介護保険料（市ごと・3年ごと）。本人に住民税がかかる段階のうち、いちばん下の段階の年額。
  //   kaigoMax: その段階の合計所得の上限（円）、kaigoMaxIn: 上限ちょうどを含むか（大阪市は「以下」）。
  // kintoAdd: 県民税の均等割の上乗せ（県の条例）。
  // kintoFree: 住民税の均等割がかからない合計所得の線（ひとり暮らし。市の区分で違う）。
  // iryoLow: 都の独自の軽減（所得割を、もとの所得15万円以下は5割・20万円以下は2.5割軽く）。東京都だけ。
  // round: 後期高齢者医療の保険料の端数（広域連合ごと）。省略＝医療分・子ども分それぞれ100円未満切り捨て（東京都・北海道・岩手県）。
  //   1＝均等割と所得割をそれぞれ1円未満で切り捨てて足すだけ（大阪府・沖縄県）。
  const CITIES = {
    shinjuku: { name: "新宿区", pref: "東京都", iryo: { eq: 53300, rate: 0.0988 }, kodomo: { eq: 1300, rate: 0.0026 }, kaigo: 87120, kaigoMax: 1250000, kaigoMaxIn: false, kintoAdd: 0, kintoFree: 450000, iryoLow: true },
    osaka: { name: "大阪市", pref: "大阪府", iryo: { eq: 64931, rate: 0.1151 }, kodomo: { eq: 1373, rate: 0.0024 }, kaigo: 122087, kaigoMax: 1250000, kaigoMaxIn: true, kintoAdd: 300, kintoFree: 450000, round: 1 },
    sapporo: { name: "札幌市", pref: "北海道", iryo: { eq: 59963, rate: 0.1161 }, kodomo: { eq: 1364, rate: 0.0028 }, kaigo: 79661, kaigoMax: 1350000, kaigoMaxIn: false, kintoAdd: 0, kintoFree: 450000 },
    naha: { name: "那覇市", pref: "沖縄県", iryo: { eq: 61000, rate: 0.1081 }, kodomo: { eq: 1290, rate: 0.0026 }, kaigo: 92424, kaigoMax: 1200000, kaigoMaxIn: false, kintoAdd: 0, kintoFree: 420000, round: 1 },
    morioka: { name: "盛岡市", pref: "岩手県", iryo: { eq: 48800, rate: 0.0850 }, kodomo: { eq: 1366, rate: 0.0026 }, kaigo: 90200, kaigoMax: 1200000, kaigoMaxIn: false, kintoAdd: 1000, kintoFree: 415000 },
  };
  const PENSION = { min: 0, max: 4000000 };

  // 介護保険料の全国平均（65歳以上・月額）。厚生労働省の公表資料。3年ごとに市が決める。
  const KAIGO_HISTORY = [
    ["2000〜2002年度", 2911], ["2003〜2005年度", 3293], ["2006〜2008年度", 4090],
    ["2009〜2011年度", 4160], ["2012〜2014年度", 4972], ["2015〜2017年度", 5514],
    ["2018〜2020年度", 5869], ["2021〜2023年度", 6014], ["2024〜2026年度", 6225],
  ];
  // 後期高齢者医療の保険料の全国平均（月額の見込み）。厚生労働省（2026年4月10日）。
  const IRYO_AVG = { before: 7411, now: 7989 };

  const floor = (x, u) => Math.floor(x / u) * u;

  function num(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = typeof v === "number" ? v : Number(String(v).normalize("NFKC").replace(/[,\s円]/g, ""));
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

  // 後期高齢者医療の保険料（ひとり暮らし）。均等割は世帯の所得で7割・5割・2割軽くなる（令和8年度の線）。
  // 令和8・9年度は、7割の区分の医療分だけ7.2割軽くなる（国が用意した仕組みを、各県の広域連合が採用した。対象の5地域はすべて採用）。
  // 医療分と子ども分をそれぞれ計算して足す。端数の扱いは広域連合ごと（CITIES の round）。
  function iryoPremium(income, c) {
    const kei = Math.max(0, income - 150000); // 65歳以上は年金の所得から15万円を引いて判定する
    let cut = 1, cutIryo = 1;
    if (kei <= 430000) { cut = 0.3; cutIryo = 0.28; }
    else if (kei <= 430000 + 310000) cut = cutIryo = 0.5;
    else if (kei <= 430000 + 570000) cut = cutIryo = 0.8;
    const base = Math.max(0, income - 430000);
    let low = 1;
    if (c.iryoLow && base > 0) low = base <= 150000 ? 0.5 : base <= 200000 ? 0.75 : 1;
    // 軽減後の均等割は1円未満を切り捨てる（岩手県の計算例・北海道の試算）。
    // round 100 の地域は、均等割と所得割を足してから100円未満を切り捨てる（東京都・北海道・岩手県の公式の試算と同じ）。
    // round 1 の地域は、所得割も1円未満を切り捨てて足すだけ（大阪府の試算・沖縄県のモデルケース）。
    const part = (eq, rate, k) => {
      const e = Math.floor(eq * k + 1e-6), w = base * rate * low;
      return c.round === 1 ? e + Math.floor(w + 1e-6) : floor(e + w + 1e-6, 100);
    };
    const iryo = part(c.iryo.eq, c.iryo.rate, cutIryo);
    const kodomo = part(c.kodomo.eq, c.kodomo.rate, cut);
    return { total: iryo + kodomo, iryo, kodomo, cut, low };
  }

  // 住民税。kintoAdd は県の上乗せ。均等割5,000円には国の森林環境税1,000円を含む。
  // kintoFree は均等割がかからない所得の線（市の区分で41.5万〜45万円）。分からない時は null。
  // 所得割は、所得45万円以下ならどの市でもかからない（ひとり暮らし）。
  function juminTax(income, premiums, kintoAdd, kintoFree) {
    const free = kintoFree === undefined ? null : kintoFree;
    if (income <= 380000 || (free !== null && income <= free)) return { total: 0, status: "none" };
    const kinto = 5000 + kintoAdd;
    if (income <= 450000) return { total: kinto, status: free === null ? "depends" : "taxed", kinto, wari: 0 };
    const taxable = floor(Math.max(0, income - 430000 - premiums), 1000);
    const adj = taxable <= 2000000 ? Math.min(50000, taxable) * 0.05 : 2500;
    const wari = floor(Math.max(0, taxable * 0.10 - adj), 100);
    return { total: wari + kinto, status: "taxed", kinto, wari };
  }

  // 所得税（令和8年分。令和8年12月1日施行の改正後の基礎控除：所得489万円以下104万円・655万円以下67万円・それより上62万円）
  // ＋復興特別所得税。国税庁タックスアンサー No.1199。
  function incomeTax(income, premiums) {
    const basic = income <= 4890000 ? 1040000 : income <= 6550000 ? 670000 : 620000;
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
    else if (c && kaigoAuto(income, c)) kaigo = c.kaigo;
    else { kaigo = null; need.push("kaigo"); }

    if (need.length) return { ok: true, complete: false, need, income, iryo, kaigo, cut };

    const premiums = iryo + kaigo;
    const jm = juminTax(income, premiums, c ? c.kintoAdd : 0, c ? c.kintoFree : null);
    const it = incomeTax(income, premiums);
    const deduct = iryo + kaigo + jm.total + it;
    const net = pension - deduct;
    const kaigoNext = Math.round(kaigo * raise);
    return {
      ok: true, complete: true, pension, income, cut,
      iryo, kaigo, jumin: jm.total, juminStatus: jm.status, shotoku: it,
      deduct, net,
      perPay: Math.floor(net / 6), // 年6回で割った平均の目安（各回の額は通知書でちがうことがある）
      perMonth: Math.round(net / 12),
      share: pension > 0 ? deduct / pension : 0,
      kaigoAuto: kIn === null, iryoAuto: mIn === null,
      next: { raise, kaigoUp: kaigoNext, netAfter: net - kaigoNext },
    };
  }

  // 市の表の介護保険料が使えるか：本人に住民税がかかり（均等割の線を超える）、段階の上限より下
  function kaigoAuto(income, c) {
    if (income <= c.kintoFree) return false;
    return c.kaigoMaxIn ? income <= c.kaigoMax : income < c.kaigoMax;
  }
  // 市の表の介護保険料が使える年金額の範囲（画面の案内用）
  function kaigoPensionRange(c) {
    const toPension = (inc) => inc + 1100000; // 年金330万円まで（控除110万円）
    return { min: toPension(c.kintoFree) + 1, max: c.kaigoMaxIn ? toPension(c.kaigoMax) : toPension(c.kaigoMax) - 1 };
  }

  // 介護保険料の全国平均の伸び（最初の期から今の期まで）
  function kaigoGrowth() {
    const first = KAIGO_HISTORY[0][1], last = KAIGO_HISTORY[KAIGO_HISTORY.length - 1][1];
    const prev = KAIGO_HISTORY[KAIGO_HISTORY.length - 2][1];
    return { times: last / first, lastRaise: last / prev - 1 };
  }

  return { calc, CITIES, kaigoAuto, kaigoPensionRange, KAIGO_HISTORY, IRYO_AVG, kaigoGrowth, pensionIncome, iryoPremium, juminTax, incomeTax };
});
